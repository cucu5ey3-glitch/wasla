require('dotenv').config();

// =====================================================================
// ARCHITECTURE — there is exactly ONE backend API server:
//   * index.js (this file) IS the backend. It listens on
//     DASHBOARD_API_PORT (default 3001) via the raw `http` dashboardServer
//     below and owns EVERY /api/* endpoint — including the WhatsApp
//     session / QR / pairing-code routes handled by handleSessionApiRequest
//     (single source of truth, backed by the shared sessionManager).
//   * dashboard/dashboard-server.js is a THIN reverse proxy + static
//     file server. It listens on DASHBOARD_PORT (default 3000), serves
//     the frontend HTML/JS, and forwards /api/* to API_PORT (3001).
//     It contains NO session logic.
//   * server/routes/{auth,bot,admin}.js were DELETED: they were dead,
//     conflicting Express routers that used a different (JWT) auth scheme
//     and were never started (no app.listen / no delegation to the raw
//     server). Their logic is owned entirely by the inline handlers here.
//
// SINGLE SOURCE OF TRUTH
//   WhatsApp Session : sessionManager
//   Bot Settings     : bot_settings table (per-user, no restart needed)
//   Authentication   : in-memory dashAuthTokens (createAuthToken)
//   Dashboard        : UI only — reflects backend state via polling
// =====================================================================

// NOTE: No Express app is used. All /api/* endpoints are handled inline by
// the raw `dashboardServer` below (single backend, single source of truth).

const {
    default: makeWASocket,
    useMultiFileAuthState,
    DisconnectReason,
} = require("@whiskeysockets/baileys");

const qrcode =
    require("qrcode-terminal");

// Data-URL-capable QR renderer (npm `qrcode`) for the dashboard. The raw
// Baileys QR payload is just text; this renders it to a PNG data-URL so the
// browser shows it as an <img> without any third-party CDN QR library.
const qrcodeLib =
    require("qrcode");

const http =
    require("http");

const crypto =
    require("crypto");

const config =
    require("./src/config/loader");

const logger =
    require("./src/utils/logger");

const eventBus =
    require("./src/utils/eventBus");

const {
    createAiService,
} = require("./src/services/aiService");

const {
    createMemoryService,
} = require("./src/services/memoryService");

const {
    createBotStateService,
} = require("./src/services/botStateService");

const {
    createOwnerPresenceService,
} = require("./src/services/ownerPresenceService");

const {
    createPresenceControl,
} = require("./src/middleware/presenceControl");

const {
    createMessageHandler,
} = require("./src/handlers/messageHandler");

const {
    createAdminPanel,
} = require("./admin/adminPanel");

const {
    EVENTS,
} = require("./src/constants");

const databaseService =
    require("./src/database/sqliteClient");

const {
    createSessionManager,
} = require("./src/services/sessionManager");

// ========================================
// Dashboard API
// ========================================

const PORT =
    Number(
        process.env.DASHBOARD_API_PORT ||
        3001
    );

// ========================================
// Bot Variables
// (Kept for backward compatibility.
//  SessionManager now owns per-user sessions.)
// ========================================

let sock = null;

let isStarting = false;

let reconnectTimer = null;

let reconnectAttempts = 0;

let isLoggedOut = false;

// ========================================
// Statistics
// ========================================

const stats = {

    messagesReceived: 0,

    aiReplies: 0,

    startedAt:
        Date.now(),
};

// ========================================
// Constants
// (Kept for backward compatibility.
//  SessionManager uses per-user auth folders.)
// ========================================

const AUTH_FOLDER =
    "auth";

const BASE_RECONNECT_DELAY =
    3000;

const MAX_RECONNECT_DELAY =
    30000;

// ========================================
// Database
// ========================================

let database = null;

try {

    database =
        databaseService.initializeDatabase({
            file:
                process.env.DATABASE_FILE ||
                "data/bot.sqlite",
        });

    logger.info(
        {
            file:
                database?.file,
        },
        "💾 Database initialized"
    );

} catch (error) {

    logger.error(
        {
            error:
                error?.message ||
                error,

            stack:
                error?.stack,
        },
        "❌ Database initialization failed"
    );

    process.exit(1);
}

// ========================================
// Services
// ========================================

const memoryService =
    createMemoryService({
        limit:
            config.memoryLimit,

        logger,
    });

const botStateService =
    createBotStateService({
        logger,
    });

const ownerPresenceService =
    createOwnerPresenceService({
        ownerNumber:
            config.ownerNumber,

        logger,
    });

const presenceControl =
    createPresenceControl({
        botStateService,

        ownerPresenceService,

        databaseService,

        config,

        logger,
    });

const aiService =
    createAiService({
        memoryService,
    });

// ========================================
// Helpers
// ========================================

function sleep(ms) {

    return new Promise(
        resolve =>
            setTimeout(
                resolve,
                ms
            )
    );
}

// ========================================
// Bot State
// ========================================

function isBotEnabled() {

    // The bot on/off switch is PER-USER and stored in the bot_settings
    // table (the single source of truth). The global in-memory flag
    // (botStateService) was shared across every user and would let one
    // user's OFF kill everyone's replies, so it is intentionally NOT
    // used as the gate here. We report the default-owner (1) status for
    // global dashboard/admin displays; per-user replies are gated in the
    // message handler via getBotSettings(userId).enabled directly.
    if (
        databaseService &&
        typeof databaseService.getBotSettings ===
        "function"
    ) {

        try {
            return Boolean(
                databaseService
                    .getBotSettings(1)
                    .enabled
            );
        } catch { }
    }

    return false;
}

function isAIEnabled() {

    if (
        botStateService &&
        typeof botStateService.isAIEnabled ===
        "function"
    ) {

        return botStateService.isAIEnabled();
    }

    return true;
}

// ========================================
// WhatsApp
// ========================================

function isWhatsAppConnected() {

    return Boolean(
        sessionManager
            ?.isConnected(1)
    );
}

// ========================================
// Uptime
// ========================================

function getUptimeSeconds() {

    return Math.floor(
        process.uptime()
    );
}

// ========================================
// Dashboard Data
// ========================================

function getDashboardData() {

    const memory =
        process.memoryUsage();

    let users = 0;

    let messagesReceived = 0;

    let messagesOutgoing = 0;

    let blockedUsers = 0;

    try {

        users =
            databaseService
                .getUserCount();

        messagesReceived =
            databaseService
                .getIncomingMessageCount();

        messagesOutgoing =
            databaseService
                .getOutgoingMessageCount();

        blockedUsers =
            databaseService
                .getBlockedUserCount();

    } catch (error) {

        logger.warn(
            {
                error:
                    error?.message ||
                    error,
            },
            "⚠️ Failed to read dashboard database stats"
        );
    }

    return {

        success: true,

        bot: {

            enabled:
                isBotEnabled(),

            connected:
                isWhatsAppConnected(),

            starting:
                sessionManager
                    ?.getSessionStatus(1)
                    ?.status ===
                "starting",

            loggedOut:
                sessionManager
                    ?.getSessionStatus(1)
                    ?.isLoggedOut ||
                false,
        },

        ai: {

            enabled:
                isAIEnabled(),

            model:
                process.env.AI_MODEL ||
                "غير محدد",

            temperature:
                process.env.AI_TEMPERATURE ||
                "غير محدد",

            maxTokens:
                process.env.AI_MAX_TOKENS ||
                "غير محدد",
        },

        stats: {

            messagesReceived,

            aiReplies:
                stats.aiReplies,

            users,

            blockedUsers,

            messages:
                messagesReceived +
                messagesOutgoing,

            uptime:
                getUptimeSeconds(),

            rss:
                Math.round(
                    memory.rss /
                    1024 /
                    1024
                ),

            heapUsed:
                Math.round(
                    memory.heapUsed /
                    1024 /
                    1024
                ),
        },

        system: {

            node:
                process.version,

            platform:
                process.platform,

            pid:
                process.pid,
        },
    };
}

// ========================================
// JSON Response
// ========================================

function sendJSON(
    response,
    statusCode,
    data
) {

    response.writeHead(
        statusCode,
        {
            "Content-Type":
                "application/json; charset=utf-8",

            "Access-Control-Allow-Origin":
                "http://localhost:3000",

            "Access-Control-Allow-Methods":
                "GET,POST,OPTIONS",

            "Access-Control-Allow-Headers":
                "Content-Type, Authorization",
        }
    );

    response.end(
        JSON.stringify(data)
    );
}

// ========================================
// Dashboard Authentication (Login)
// ========================================
// Token-based auth for the web dashboard.
// Tokens are random, stored in-memory,
// expire after 24 hours. Protected endpoints
// require an "Authorization: Bearer <token>"
// header (or a ?token= query param).

const DASHBOARD_TOKEN_TTL_MS =
    24 * 60 * 60 * 1000;

const dashAuthTokens =
    new Map(); // token -> session info

function createAuthToken(appUser) {

    const token =
        crypto.randomBytes(32).toString("hex");

    dashAuthTokens.set(token, {
        appUserId: appUser.id,
        phone: appUser.phone,
        name: appUser.name,
        isAdmin: !!appUser.is_admin,
        createdAt: Date.now(),
        expiresAt:
            Date.now() + DASHBOARD_TOKEN_TTL_MS,
    });

    return token;
}

function getRequestToken(request, url) {

    const header =
        request.headers?.["authorization"] || "";

    if (header.startsWith("Bearer ")) {
        return header.slice(7).trim();
    }

    return (url?.searchParams?.get?.("token") || "").trim();
}

function getAuthenticatedUser(request, url) {

    const token =
        getRequestToken(request, url);

    if (!token) {
        return null;
    }

    const session =
        dashAuthTokens.get(token);

    if (!session) {
        return null;
    }

    if (Date.now() > session.expiresAt) {
        dashAuthTokens.delete(token);
        return null;
    }

    return {
        ...session,
        token,
    };
}

function isRequestAuthorized(request, url) {
    return !!getAuthenticatedUser(request, url);
}

// Seeds / ensures the dashboard admin user on
// startup from env config. Uses the owner/agent
// phone number (OWNER_NUMBER / ADMIN_NUMBER) as
// the admin phone, or DASHBOARD_ADMIN_USER as a
// fallback environment override.
async function bootstrapDashboardAdmin() {

    const adminPhone =
        process.env.DASHBOARD_ADMIN_USER?.replace(/\D/g, "") ||
        config.adminNumber ||
        config.ownerNumber;

    const defaultPassword =
        process.env.DASHBOARD_ADMIN_PASSWORD ||
        "admin123";

    if (!adminPhone) {
        logger.warn?.(
            "⚠️ No OWNER_NUMBER / ADMIN_NUMBER — dashboard admin was not created."
        );
        return;
    }

    let appUser =
        databaseService
            .findAppUserByPhone(adminPhone);

    if (!appUser) {

        const passwordHash =
            await databaseService
                .hashPassword(defaultPassword);

        const id =
            databaseService.createAppUser({
                name: "Admin",
                phone: adminPhone,
                password: passwordHash,
                plan: "pro",
                status: "active",
                isAdmin: 1,
            });

        // The seeded admin is trusted — mark verified so it can log in.
        try { databaseService.setIsVerified(id, true); } catch { }

        appUser =
            databaseService.getAppUser(id) || null;

        logger.info?.(
            `🔐 Dashboard admin created for ${adminPhone}.`
        );
        logger.info?.(
            "🔐 Change the password via DASHBOARD_ADMIN_PASSWORD in .env"
        );

        return;
    }

    // Admin exists but has no password -> set one.
    if (!appUser.password) {

        const passwordHash =
            await databaseService
                .hashPassword(defaultPassword);

        databaseService.updateAppUser(
            appUser.id,
            {
                password: passwordHash,
                is_admin: 1,
            }
        );

        try { databaseService.setIsVerified(appUser.id, true); } catch { }

        logger.info?.(
            `🔐 Dashboard admin password set for ${adminPhone}.`
        );
        logger.info?.(
            "🔐 Change the password via DASHBOARD_ADMIN_PASSWORD in .env"
        );
    }
}

// ========================================
// Session Management API Helpers
// (Phase 2 - Multi-Tenant session control:
//  list / status / start / stop / restart /
//  logout-delete)
// ========================================

function readRequestBody(request) {

    return new Promise((resolve) => {

        let raw = "";

        request.on("data", (chunk) => {
            raw += chunk;
        });

        request.on("end", () => {

            if (!raw) {
                resolve({});
                return;
            }

            try {

                resolve(JSON.parse(raw));

            } catch {
                resolve({});
            }
        });

        request.on("error", () => resolve({}));
    });
}

function resolveSessionUserId(searchParams, body) {

    const raw =
        searchParams?.get?.("userId") ||
        body?.userId;

    const parsed = Number(raw);

    if (Number.isInteger(parsed) && parsed > 0) {
        return parsed;
    }

    return null;
}

function buildSessionsList(sessionManager, filterUserId) {

    const list =
        sessionManager?.getAllSessions?.() || [];

    const filtered =
        typeof filterUserId === "number"
            ? list.filter(
                  (session) =>
                      Number(session.userId) ===
                      Number(filterUserId)
              )
            : list;

    return filtered.map((session) => {

        const status =
            sessionManager?.getSessionStatus?.(
                session.userId
            ) || {};

        return {
            userId: session.userId,
            status:
                status.status ||
                session.status ||
                "idle",
            connected: !!status.connected,
            exists: !!status.exists,
            isLoggedOut: !!(
                status.isLoggedOut ||
                session.isLoggedOut
            ),
            reconnectAttempts:
                status.reconnectAttempts ??
                session.reconnectAttempts ??
                0,
            lastConnectedAt:
                status.lastConnectedAt || null,
            lastDisconnectedAt:
                status.lastDisconnectedAt || null,
            authPath:
                session.authPath || null,
            stats:
                session.stats || null,
        };
    });
}

function removeSessionAuthFolder(userId) {

    const session =
        sessionManager?.getSession?.(userId);

    const authPath =
        session?.authPath;

    if (!authPath) {
        return;
    }

    try {

        require("fs").rmSync(
            authPath,
            {
                recursive: true,
                force: true,
            }
        );

    } catch { }
}

async function handleSessionApiRequest(request, response, url) {

    const pathname =
        url.pathname;

    const method =
        request.method;

    if (!pathname.startsWith("/api/sessions")) {
        return false;
    }

    // Session APIs operate strictly on the authenticated
    // user. The userId is ALWAYS derived from the Bearer
    // token. Any userId supplied by the client (query
    // string / body / custom headers) is IGNORED, so a
    // User can never reach another tenant's session.
    const currentUser =
        getAuthenticatedUser(request, url);

    if (!currentUser) {

        sendJSON(
            response,
            401,
            {
                success: false,
                message:
                    "Unauthorized. Please login.",
                code: "AUTH_REQUIRED",
            }
        );

        return true;
    }

    const userId =
        currentUser.appUserId;

    // GET /api/sessions -> current user's own sessions only
    if (method === "GET" && pathname === "/api/sessions") {

        const sessions =
            buildSessionsList(
                sessionManager,
                userId
            );

        sendJSON(
            response,
            200,
            {
                success: true,
                count: sessions.length,
                sessions,
            }
        );

        return true;
    }

    // GET /api/sessions/status -> current user's session
    if (method === "GET" && pathname === "/api/sessions/status") {

        const status =
            sessionManager
                ?.getSessionStatus?.(userId) ||
            null;

        sendJSON(
            response,
            200,
            {
                success: true,
                // Always expose the *real* status object derived from
                // Baileys' connection.update. The frontend must treat
                // status === "connected" (i.e. connection "open") as the
                // ONLY proof of a successful link.
                session: status,
                status: status?.status || "idle",
                isLoggedOut: !!status?.isLoggedOut,
                userId: status?.userId || userId,
                phone: status?.phone || null,
                lastConnectedAt: status?.lastConnectedAt || null,
            }
        );

        return true;
    }

    // GET /api/sessions/qr -> current user's own QR only
    if (method === "GET" && pathname === "/api/sessions/qr") {

        const status =
            sessionManager
                ?.getSessionStatus?.(userId) || null;

        const rawSession =
            sessionManager
                ?.getSession?.(userId);

        // Render the QR payload to a PNG data-URL server-side so the browser
        // can display it as an <img> without any third-party QR JS library.
        let qrDataUrl = null;
        try {
            qrDataUrl =
                await sessionManager
                    ?.getQRDataURL?.(userId) || null;
        } catch { }

        sendJSON(
            response,
            200,
            {
                success: true,
                userId,
                qr:
                    sessionManager
                        ?.getQR?.(userId) || null,
                qrDataUrl,
                session:
                    status,
                status:
                    status?.status || "idle",
                pairingCode:
                    rawSession?.pairingCode || null,
                operation:
                    rawSession?.operation || null,
            }
        );

        return true;
    }

const body =
        await readRequestBody(request);

    try {

        // POST /api/sessions/start
        if (method === "POST" && pathname === "/api/sessions/start") {

            // No session may be created without an
            // authenticated app_user. Verify the current
            // token's app_user still exists and is active.
            let appUser = null;

            try {

                appUser =
                    databaseService
                        ?.getAppUser?.(userId) ||
                    null;

            } catch { }

            if (
                !appUser ||
                (
                    appUser.status &&
                    appUser.status !== "active"
                )
            ) {

                sendJSON(
                    response,
                    400,
                    {
                        success: false,
                        message:
                            "app_user not found or not active",
                        code:
                            "APP_USER_INVALID",
                    }
                );

                return true;
            }

            await sessionManager?.startSession?.(userId);

            sendJSON(
                response,
                200,
                {
                    success: true,
                    message: "Session started",
                    session:
                        sessionManager
                            ?.getSessionStatus?.(userId),
                }
            );

            return true;
        }

        // POST /api/sessions/stop
        if (method === "POST" && pathname === "/api/sessions/stop") {

            await sessionManager?.stopSession?.(userId);

            sendJSON(
                response,
                200,
                {
                    success: true,
                    message: "Session stopped",
                    session:
                        sessionManager
                            ?.getSessionStatus?.(userId),
                }
            );

            return true;
        }

        // POST /api/sessions/restart
        if (method === "POST" && pathname === "/api/sessions/restart") {

            await sessionManager?.restartSession?.(userId);

            sendJSON(
                response,
                200,
                {
                    success: true,
                    message: "Session restarted",
                    session:
                        sessionManager
                            ?.getSessionStatus?.(userId),
                }
            );

            return true;
        }

        // POST /api/sessions/logout -> delete session
        if (method === "POST" && pathname === "/api/sessions/logout") {

            await sessionManager?.logoutSession?.(userId);

            removeSessionAuthFolder(userId);

            try {

                databaseService
                    ?.deleteSession?.(userId);

            } catch { }

            sendJSON(
                response,
                200,
                {
                    success: true,
                    message: "Session deleted",
                    deletedUserId: userId,
                }
            );

            return true;
        }

        // POST /api/sessions/pairing-code -> request pairing code
        if (method === "POST" && pathname === "/api/sessions/pairing-code") {

            const phone = body?.phone;

            if (!phone) {
                sendJSON(
                    response,
                    400,
                    {
                        success: false,
                        message: "رقم الهاتف مطلوب",
                    }
                );
                return true;
            }

            try {
                const result = await sessionManager
                    ?.getPairingCode?.(userId, phone);

                sendJSON(
                    response,
                    200,
                    {
                        success: true,
                        ...result,
                    }
                );
            } catch (error) {
                sendJSON(
                    response,
                    400,
                    {
                        success: false,
                        message: error.message || "فشل طلب كود الربط",
                    }
                );
            }

            return true;
        }

    } catch (error) {

        sendJSON(
            response,
            500,
            {
                success: false,
                message:
                    error?.message || String(error),
            }
        );

        return true;
    }

    return false;
}

// ========================================
// Legacy Reconnect Helpers
// (Kept for backward compatibility.
//  SessionManager owns per-session reconnect
//  timers and exponential backoff now.)
// ========================================

function clearReconnectTimer() {

    if (reconnectTimer) {

        clearTimeout(
            reconnectTimer
        );

        reconnectTimer = null;
    }
}

async function cleanupSocket() {

    const session =
        sessionManager
            ?.getSession(1);

    const oldSock =
        session?.sock || sock;

    if (!oldSock) {
        return;
    }

    try {

        oldSock.ev
            .removeAllListeners();

    } catch (error) {

        logger.warn(
            {
                error:
                    error?.message ||
                    error,
            },
            "⚠️ Failed to remove socket listeners"
        );
    }

    try {

        if (
            typeof oldSock.ws?.close ===
            "function"
        ) {

            oldSock.ws.close();
        }

    } catch (error) {

        logger.warn(
            {
                error:
                    error?.message ||
                    error,
            },
            "⚠️ Socket cleanup warning"
        );
    }

    await sleep(500);
}

function getReconnectDelay() {

    const delay =
        BASE_RECONNECT_DELAY *
        Math.pow(
            2,
            Math.min(
                reconnectAttempts,
                4
            )
        );

    return Math.min(
        delay,
        MAX_RECONNECT_DELAY
    );
}

function scheduleReconnect() {

    if (isLoggedOut) {
        return;
    }

    if (reconnectTimer) {
        return;
    }

    reconnectAttempts++;

    const delay =
        getReconnectDelay();

    logger.warn(
        {
            attempt:
                reconnectAttempts,

            delay,
        },
        "🔄 Legacy reconnect scheduled (SessionManager owns per-session reconnects)"
    );

    reconnectTimer =
        setTimeout(
            async () => {

                reconnectTimer = null;

                try {

                    await startBot();

                } catch (error) {

                    logger.error(
                        {
                            error:
                                error?.message ||
                                error,
                        },
                        "❌ Reconnect attempt failed"
                    );

                    scheduleReconnect();
                }

            },
            delay
        );
}

// ========================================
// Admin Panel
// ========================================

const adminPanel =
    createAdminPanel({

        botStateService,

        memoryService,

        aiService,

        presenceControl,

        ownerPresenceService,

        config,

        logger,

        databaseService,

        getSocket:
            () =>
                sessionManager
                    ?.getSession(1)
                    ?.sock ||
                null,

        restartBot:
            async () => {

                logger.info(
                    "🔄 Admin requested bot restart"
                );

                return sessionManager
                    ?.restartSession(1);
            },
    });

// ========================================
// Message Handler
// ========================================

const messageHandler =
    createMessageHandler({

        aiService,

        memoryService,

        presenceControl,

        adminPanel,

        databaseService,
    });

// ========================================
// Session Manager (Multi-Tenant)
// ========================================

const sessionManager =
    createSessionManager({

        makeWASocket,

        useMultiFileAuthState,

        DisconnectReason,

        qrcode,

        qrcodeLib,

        databaseService,

        logger,

        onMessage:
            async (
                userId,
                msg,
                sock
            ) => {

                // Per-user gate: the bot on/off flag lives in bot_settings
                // (DB). One user toggling OFF must NOT affect others. The
                // message handler also enforces this, but we short-circuit
                // here for an early, cheap exit.
                let userBotEnabled = true;
                try {
                    if (
                        databaseService &&
                        typeof databaseService.getBotSettings ===
                        "function"
                    ) {
                        userBotEnabled = Boolean(
                            databaseService
                                .getBotSettings(userId)
                                .enabled
                        );
                    }
                } catch { }

                if (!userBotEnabled) {

                    logger.info(
                        {
                            userId,
                        },
                        "⏸️ Bot is disabled for this user - message ignored"
                    );

                    return;
                }

                await messageHandler
                    .handleMessage(
                        msg,
                        sock,
                        {
                            userId,
                            id: userId,
                        }
                    );
            },

        onPresenceRegister:
            (
                userId,
                sock
            ) => {

                try {

                    presenceControl
                        .registerOwnerActivity(
                            userId,
                            sock
                        );

                } catch { }
            },
    });

// ========================================
// Dashboard API Server
// ========================================

const dashboardServer =
    http.createServer(
        async (
            request,
            response
        ) => {

            // ====================================
            // CORS
            // ====================================

            if (
                request.method ===
                "OPTIONS"
            ) {

                response.writeHead(
                    204,
                    {
                        "Access-Control-Allow-Origin":
                            "http://localhost:3000",

                        "Access-Control-Allow-Methods":
                            "GET,POST,OPTIONS",

                        "Access-Control-Allow-Headers":
                            "Content-Type, Authorization",
                    }
                );

                response.end();

                return;
            }

            const url =
                new URL(
                    request.url,
                    `http://localhost:${PORT}`
                );

            const pathname =
                url.pathname;

            // ====================================
            // AUTH GUARD
            // ====================================

            const isPublicRoute =
                pathname === "/api/auth/login" ||
                pathname === "/api/auth/register";

            if (
                !isPublicRoute &&
                !isRequestAuthorized(request, url)
            ) {
                sendJSON(
                    response,
                    401,
                    {
                        success: false,
                        message:
                            "Unauthorized. Please login.",
                        code: "AUTH_REQUIRED",
                    }
                );
                return;
            }

            // Resolve the authenticated user ONCE from the
            // token. All user-scoped endpoints (users /
            // messages / activities / sessions / block) use
            // this id and NEVER trust a client-supplied one.
            const currentUser =
                getAuthenticatedUser(request, url);

            // ====================================
            // AUTH REGISTER
            // ====================================

            if (
                request.method === "POST" &&
                pathname === "/api/auth/register"
            ) {
                try {
                    const body = await readRequestBody(request);
                    const name = String(body.name || "").trim();
                    // Normalize early with the SAME logic the DB layer uses, so
                    // the duplicate check and the INSERT agree on the canonical
                    // phone. (databaseService.findAppUserByPhone /
                    // createAppUser also normalize internally, but normalizing
                    // here keeps the returned user.phone consistent too.)
                    const phoneDigits = String(body.phone || "")
                        .replace(/[^\d]/g, "");
                    const phone = phoneDigits.startsWith("20")
                        ? phoneDigits
                        : phoneDigits.startsWith("0")
                            ? "20" + phoneDigits.slice(1)
                            : "20" + phoneDigits;
                    const password = String(body.password || "");

                    if (!name || !phone || !password) {
                        sendJSON(response, 400, { success: false, error: "الرجاء إدخال جميع البيانات" });
                        return;
                    }
                    if (password.length < 8) {
                        sendJSON(response, 400, { success: false, error: "كلمة المرور يجب أن تكون 8 أحرف على الأقل" });
                        return;
                    }
                    const existing = databaseService.findAppUserByPhone(phone);
                    if (existing) {
                        sendJSON(response, 409, { success: false, error: "رقم الهاتف مسجل مسبقاُ" });
                        return;
                    }
                    const passwordHash = await databaseService.hashPassword(password);
                    const userId = databaseService.createAppUser({ name, phone, password: passwordHash, plan: "free", status: "active", isAdmin: 0 });
                    const appUser = databaseService.getAppUser(userId);

                    // Account is active immediately — no phone verification step.
                    const token = createAuthToken(appUser);
                    sendJSON(response, 201, {
                        success: true,
                        token,
                        user: { id: appUser.id, name: appUser.name, phone: appUser.phone, isAdmin: !!appUser.is_admin }
                    });
                } catch (error) {
                    // Surface the REAL reason to the server log (with stack) so
                    // the cause is diagnosable — the generic Arabic message alone
                    // used to hide it ("حدث خطأ أثناء التسجيل").
                    logger.error?.({
                        error: error?.message || error,
                        stack: error?.stack,
                    }, "❌ Dashboard register error");
                    sendJSON(response, 500, {
                        success: false,
                        error: "حدث خطأ أثناء التسجيل",
                        // Include the raw reason for client-side diagnostics
                        // (never sensitive — just the message string).
                        reason: error?.message || "unknown_error",
                    });
                }
                return;
            }

            // ====================================
            // AUTH VERIFY / RESEND VERIFICATION
            // ====================================
            // NOTE: OTP / phone / SMS verification has been REMOVED per
            // product requirements. Accounts are active immediately on
            // register (no verification step before the WhatsApp session).
            // These routes intentionally no longer exist.


            // ====================================
            // AUTH LOGIN
            // ====================================

            if (
                request.method === "POST" &&
                pathname === "/api/auth/login"
            ) {
                try {

                    const body =
                        await readRequestBody(request);

                    const phone =
                        String(body.phone || "")
                            .replace(/\D/g, "");

                    const password =
                        String(body.password || "");

                    const appUser =
                        databaseService
                            .findAppUserByPhone(phone) || null;

                    if (!appUser) {
                        sendJSON(
                            response,
                            401,
                            {
                                success: false,
                                message:
                                    "رقم الهاتف أو كلمة المرور غير صحيحة",
                            }
                        );
                        return;
                    }

                    const valid =
                        await databaseService
                            .verifyPassword(
                                password,
                                appUser.password
                            );

                    if (!valid) {
                        sendJSON(
                            response,
                            401,
                            {
                                success: false,
                                message:
                                    "رقم الهاتف أو كلمة المرور غير صحيحة",
                            }
                        );
                        return;
                    }

                    try {
                        databaseService
                            .updateAppUserLogin(appUser.id);
                    } catch { }

                    const token =
                        createAuthToken(appUser);

                    sendJSON(
                        response,
                        200,
                        {
                            success: true,
                            token,
                            user: {
                                id: appUser.id,
                                name: appUser.name,
                                phone: appUser.phone,
                                isAdmin:
                                    !!appUser.is_admin,
                            },
                        }
                    );

                } catch (error) {

                    logger.error?.(
                        { error: error?.message || error },
                        "❌ Dashboard login error"
                    );

                    sendJSON(
                        response,
                        500,
                        {
                            success: false,
                            message: "Login failed",
                        }
                    );
                }

                return;
            }

            // ====================================
            // AUTH LOGOUT
            // ====================================

            if (
                request.method === "POST" &&
                pathname === "/api/auth/logout"
            ) {

                const token =
                    getRequestToken(request, url);

                if (token) {
                    dashAuthTokens.delete(token);
                }

                sendJSON(
                    response,
                    200,
                    {
                        success: true,
                        message: "Logged out",
                    }
                );

                return;
            }

            // ====================================
            // AUTH ME
            // ====================================

            if (
                request.method === "GET" &&
                pathname === "/api/auth/me"
            ) {

                const auth =
                    getAuthenticatedUser(request, url);

                if (!auth) {
                    sendJSON(
                        response,
                        401,
                        {
                            success: false,
                            message: "Unauthorized",
                        }
                    );
                    return;
                }

                sendJSON(
                    response,
                    200,
                    {
                        success: true,
                        user: {
                            id: auth.appUserId,
                            name: auth.name,
                            phone: auth.phone,
                            isAdmin: auth.isAdmin,
                        },
                    }
                );

                return;
            }

            // ====================================
            // STATUS
            // ====================================

            if (
                request.method === "GET" &&
                pathname ===
                "/api/status"
            ) {

                sendJSON(
                    response,
                    200,
                    getDashboardData()
                );

                return;
            }

            // ====================================
            // STATS
            // ====================================

            if (
                request.method === "GET" &&
                pathname ===
                "/api/stats"
            ) {

                sendJSON(
                    response,
                    200,
                    {
                        success:
                            true,

                        stats:
                            getDashboardData()
                                .stats,
                    }
                );

                return;
            }

            // ====================================
            // USERS
            // ====================================

            if (
                request.method === "GET" &&
                pathname ===
                "/api/users"
            ) {

                try {

                    const limit =
                        Math.min(
                            Number(
                                url.searchParams.get(
                                    "limit"
                                ) || 500
                            ),
                            2000
                        );

                    // Contacts are scoped to the authenticated
                    // user only; never a client-provided id.
                    const users =
                        databaseService
                            .getUsers(
                                currentUser.appUserId,
                                limit
                            );

                    sendJSON(
                        response,
                        200,
                        {
                            success:
                                true,

                            users,
                        }
                    );

                } catch (error) {

                    logger.error(
                        {
                            error:
                                error?.message ||
                                error,
                        },
                        "❌ Failed to get users"
                    );

                    sendJSON(
                        response,
                        500,
                        {
                            success:
                                false,

                            message:
                                "Failed to get users",
                        }
                    );
                }

                return;
            }

            // ====================================
            // SINGLE USER
            // ====================================

            if (
                request.method === "GET" &&
                pathname ===
                "/api/user"
            ) {

                try {

                    const jid =
                        url.searchParams.get(
                            "jid"
                        );

                    if (!jid) {

                        sendJSON(
                            response,
                            400,
                            {
                                success:
                                    false,

                                message:
                                    "jid is required",
                            }
                        );

                        return;
                    }

                    const user =
                        databaseService
                            .getUser(
                                currentUser.appUserId,
                                jid
                            );

                    sendJSON(
                        response,
                        200,
                        {
                            success:
                                true,

                            user:
                                user ||
                                null,
                        }
                    );

                } catch (error) {

                    sendJSON(
                        response,
                        500,
                        {
                            success:
                                false,

                            message:
                                "Failed to get user",
                        }
                    );
                }

                return;
            }

            // ====================================
            // BLOCK USER
            // ====================================

            if (
                request.method === "POST" &&
                pathname ===
                "/api/users/block"
            ) {

                try {

                    const jid =
                        url.searchParams.get(
                            "jid"
                        );

                    if (!jid) {

                        sendJSON(
                            response,
                            400,
                            {
                                success:
                                    false,

                                message:
                                    "jid is required",
                            }
                        );

                        return;
                    }

                    const changed =
                        databaseService
                            .setUserBlocked(
                                currentUser.appUserId,
                                jid,
                                true
                            );

                    sendJSON(
                        response,
                        200,
                        {
                            success:
                                true,

                            blocked:
                                true,

                            changed,
                        }
                    );

                } catch (error) {

                    logger.error(
                        {
                            error:
                                error?.message ||
                                error,
                        },
                        "❌ Failed to block user"
                    );

                    sendJSON(
                        response,
                        500,
                        {
                            success:
                                false,

                            message:
                                "Failed to block user",
                        }
                    );
                }

                return;
            }

            // ====================================
            // UNBLOCK USER
            // ====================================

            if (
                request.method === "POST" &&
                pathname ===
                "/api/users/unblock"
            ) {

                try {

                    const jid =
                        url.searchParams.get(
                            "jid"
                        );

                    if (!jid) {

                        sendJSON(
                            response,
                            400,
                            {
                                success:
                                    false,

                                message:
                                    "jid is required",
                            }
                        );

                        return;
                    }

                    const changed =
                        databaseService
                            .setUserBlocked(
                                currentUser.appUserId,
                                jid,
                                false
                            );

                    sendJSON(
                        response,
                        200,
                        {
                            success:
                                true,

                            blocked:
                                false,

                            changed,
                        }
                    );

                } catch (error) {

                    logger.error(
                        {
                            error:
                                error?.message ||
                                error,
                        },
                        "❌ Failed to unblock user"
                    );

                    sendJSON(
                        response,
                        500,
                        {
                            success:
                                false,

                            message:
                                "Failed to unblock user",
                        }
                    );
                }

                return;
            }

            // ====================================
            // MESSAGES
            // ====================================

            if (
                request.method === "GET" &&
                pathname ===
                "/api/messages"
            ) {

                try {

                    const limit =
                        Math.min(
                            Number(
                                url.searchParams.get(
                                    "limit"
                                ) || 100
                            ),
                            500
                        );

                    const messages =
                        databaseService
                            .getMessages(
                                1,
                                limit
                            );

                    sendJSON(
                        response,
                        200,
                        {
                            success:
                                true,

                            messages,
                        }
                    );

                } catch (error) {

                    logger.error(
                        {
                            error:
                                error?.message ||
                                error,
                        },
                        "❌ Failed to get messages"
                    );

                    sendJSON(
                        response,
                        500,
                        {
                            success:
                                false,

                            message:
                                "Failed to get messages",
                        }
                    );
                }

                return;
            }

            // ====================================
            // USER MESSAGES
            // ====================================

            if (
                request.method === "GET" &&
                pathname ===
                "/api/user/messages"
            ) {

                try {

                    const jid =
                        url.searchParams.get(
                            "jid"
                        );

                    const limit =
                        Math.min(
                            Number(
                                url.searchParams.get(
                                    "limit"
                                ) || 100
                            ),
                            500
                        );

                    if (!jid) {

                        sendJSON(
                            response,
                            400,
                            {
                                success:
                                    false,

                                message:
                                    "jid is required",
                            }
                        );

                        return;
                    }

                    const messages =
                        databaseService
                            .getMessagesByJid(
                                currentUser.appUserId,
                                jid,
                                limit
                            );

                    sendJSON(
                        response,
                        200,
                        {
                            success:
                                true,

                            messages,
                        }
                    );

                } catch (error) {

                    sendJSON(
                        response,
                        500,
                        {
                            success:
                                false,

                            message:
                                "Failed to get user messages",
                        }
                    );
                }

                return;
            }

            // ====================================
            // CHAT PRESENCE — Auto-Pause / Auto-Resume
            // When dashboard opens a chat, frontend calls POST /api/chat/presence.
            // ownerPresenceService.setOwnerActive(userId, jid) sets a 60s TTL.
            // presenceControl.shouldSkipReply() already checks isOwnerActive().
            // GET  /api/chat/presence  → { activeJids: [...] }
            // POST /api/chat/presence  → body: { jid }
            // ====================================
            if (pathname === "/api/chat/presence") {
                if (request.method === "GET") {
                    const userId = currentUser?.appUserId;
                    try {
                        const activeJids = ownerPresenceService.getActiveChats?.(userId) || [];
                        sendJSON(response, 200, { success: true, activeJids });
                    } catch (e) {
                        logger.error({ error: e?.message || e }, "❌ GET /api/chat/presence error");
                        sendJSON(response, 500, { success: false, error: String(e?.message || e) });
                    }
                    return;
                }
                if (request.method === "POST") {
                    const userId = currentUser?.appUserId;
                    try {
                        const body = await readRequestBody(request);
                        const jid = body?.jid ? String(body.jid).trim() : null;
                        if (!jid) {
                            sendJSON(response, 400, { success: false, error: "jid is required" });
                            return;
                        }
                        ownerPresenceService.setOwnerActive(userId, jid);
                        logger.info({ userId, jid }, "👤 Chat opened → auto-reply paused");
                        sendJSON(response, 200, { success: true, jid });
                    } catch (e) {
                        logger.error({ error: e?.message || e }, "❌ POST /api/chat/presence error");
                        sendJSON(response, 500, { success: false, error: String(e?.message || e) });
                    }
                    return;
                }
                if (request.method === "DELETE") {
                    const userId = currentUser?.appUserId;
                    try {
                        const body = await readRequestBody(request);
                        const jid = body?.jid ? String(body.jid).trim() : null;
                        if (!jid) {
                            sendJSON(response, 400, { success: false, error: "jid is required" });
                            return;
                        }
                        presenceControl.clearOwnerActivity(userId, jid);
                        logger.info({ userId, jid }, "👤 Chat closed → auto-reply resumed immediately");
                        sendJSON(response, 200, { success: true, jid });
                    } catch (e) {
                        logger.error({ error: e?.message || e }, "❌ DELETE /api/chat/presence error");
                        sendJSON(response, 500, { success: false, error: String(e?.message || e) });
                    }
                    return;
                }
                sendJSON(response, 405, { success: false, error: "Method not allowed" });
                return;
            }

            // ====================================
            // ACTIVITIES
            // ====================================

            if (
                request.method === "GET" &&
                pathname ===
                "/api/activities"
            ) {

                try {

                    const limit =
                        Math.min(
                            Number(
                                url.searchParams.get(
                                    "limit"
                                ) || 50
                            ),
                            500
                        );

                    const activities =
                        databaseService
                            .getActivities(
                                currentUser.appUserId,
                                limit
                            );

                    sendJSON(
                        response,
                        200,
                        {
                            success:
                                true,

                            activities,
                        }
                    );

                } catch (error) {

                    logger.error(
                        {
                            error:
                                error?.message ||
                                error,
                        },
                        "❌ Failed to get activities"
                    );

                    sendJSON(
                        response,
                        500,
                        {
                            success:
                                false,

                            message:
                                "Failed to get activities",
                        }
                    );
                }

                return;
            }

            // ====================================
            // DATABASE
            // ====================================

            if (
                request.method === "GET" &&
                pathname ===
                "/api/database"
            ) {

                try {

                    sendJSON(
                        response,
                        200,
                        {
                            success:
                                true,

                            database:
                                databaseService
                                    .getDatabaseInfo(),
                        }
                    );

                } catch (error) {

                    sendJSON(
                        response,
                        500,
                        {
                            success:
                                false,

                            message:
                                "Database error",
                        }
                    );
                }

                return;
            }

            // ====================================
            // BOT SETTINGS — GET (single source of truth: DB)
            // ====================================

            if (
                request.method === "GET" &&
                pathname === "/api/bot/settings"
            ) {
                try {
                    const userId = currentUser?.appUserId;
                    const settings = databaseService.getBotSettings(userId);
                    sendJSON(response, 200, { success: true, settings });
                } catch (error) {
                    logger.error?.({ error: error?.message || error }, "❌ Get bot settings error");
                    sendJSON(response, 500, { success: false, error: "فشل تحميل إعدادات البوت" });
                }
                return;
            }

            // ====================================
            // BOT SETTINGS — PUT (update from dashboard)
            // ====================================

            if (
                request.method === "PUT" &&
                pathname === "/api/bot/settings"
            ) {
                try {
                    const userId = currentUser?.appUserId;
                    const body = await readRequestBody(request);
                    const settings = databaseService.updateBotSettings(userId, body || {});

                    try {
                        databaseService.saveActivity({
                            userId,
                            type: "bot_settings_updated",
                            title: "⚙️ تم تحديث إعدادات البوت",
                            description: `enabled=${settings.enabled}, reply_private=${settings.reply_private}, reply_groups=${settings.reply_groups}, group_mode=${settings.group_mode}, reply_delay=${settings.reply_delay}`,
                        });
                    } catch { }

                    sendJSON(response, 200, { success: true, settings, message: "تم حفظ إعدادات البوت بنجاح" });
                } catch (error) {
                    logger.error?.({ error: error?.message || error }, "❌ Update bot settings error");
                    sendJSON(response, 500, { success: false, error: "فشل حفظ إعدادات البوت" });
                }
                return;
            }

            // ====================================
            // BOT SETTINGS — RESET to defaults
            // ====================================

            if (
                request.method === "POST" &&
                pathname === "/api/bot/settings/reset"
            ) {
                try {
                    const userId = currentUser?.appUserId;
                    const settings = databaseService.resetBotSettings(userId);
                    try {
                        databaseService.saveActivity({
                            userId,
                            type: "bot_settings_reset",
                            title: "↩️ تمت إعادة إعدادات البوت للوضع الافتراضي",
                            description: "Reset bot settings to defaults",
                        });
                    } catch { }
                    sendJSON(response, 200, { success: true, settings, message: "تم إعادة تعيين إعدادات البوت" });
                } catch (error) {
                    logger.error?.({ error: error?.message || error }, "❌ Reset bot settings error");
                    sendJSON(response, 500, { success: false, error: "فشل إعادة تعيين إعدادات البوت" });
                }
                return;
            }

            // ====================================
            // BOT STATS — GET
            // ====================================

            if (
                request.method === "GET" &&
                pathname === "/api/bot/stats"
            ) {
                try {
                    const userId = currentUser?.appUserId;
                    const stats = databaseService.getBotStats(userId);
                    sendJSON(response, 200, { success: true, stats });
                } catch (error) {
                    logger.error?.({ error: error?.message || error }, "❌ Get bot stats error");
                    sendJSON(response, 500, { success: false, error: "فشل تحميل إحصائيات البوت" });
                }
                return;
            }

            // ====================================
            // BOT ON
            // ====================================

            if (
                request.method === "POST" &&
                pathname ===
                "/api/bot/on"
            ) {

                try {
                    // Single source of truth: per-user enabled flag in DB.
                    // No global/shared flag — this affects ONLY this user.
                    const s = databaseService.updateBotSettings(
                        currentUser?.appUserId,
                        { enabled: true }
                    );
                    if (botStateService && typeof botStateService.syncFromDb === "function") {
                        botStateService.syncFromDb(currentUser?.appUserId, s);
                    }
                } catch { }

                try {

                    databaseService
                        .saveActivity({
                            userId: currentUser?.appUserId || 1,

                            type:
                                "bot_enabled",

                            title:
                                "تم تشغيل البوت",

                            description:
                                "تم تشغيل البوت من Dashboard",
                        });

                } catch { }

                sendJSON(
                    response,
                    200,
                    {
                        success:
                            true,

                        enabled:
                            true,
                    }
                );

                return;
            }

            // ====================================
            // BOT OFF
            // ====================================

            if (
                request.method === "POST" &&
                pathname ===
                "/api/bot/off"
            ) {

                try {
                    // Persist the real enabled flag per-tenant in DB so the
                    // message handler applies it without a restart.
                    const s = databaseService.updateBotSettings(
                        currentUser?.appUserId,
                        { enabled: false }
                    );
                    if (botStateService && typeof botStateService.syncFromDb === "function") {
                        botStateService.syncFromDb(currentUser?.appUserId, s);
                    }
                } catch { }

                try {

                    databaseService
                        .saveActivity({
                            userId: currentUser?.appUserId || 1,

                            type:
                                "bot_disabled",

                            title:
                                "تم إيقاف البوت",

                            description:
                                "تم إيقاف البوت من Dashboard",
                        });

                } catch { }

                sendJSON(
                    response,
                    200,
                    {
                        success:
                            true,

                        enabled:
                            false,
                    }
                );

                return;
            }

            // ====================================
            // ADMIN — control ANY user's WhatsApp session
            // (requires admin role; userId comes from the request body/path and
            // is NOT derived from the JWT, which is intentional for admin ops).
            // ====================================

            async function requireAdmin() {
                const auth = getAuthenticatedUser(request, url);
                if (!auth || !auth.isAdmin) {
                    sendJSON(
                        response,
                        403,
                        {
                            success: false,
                            code: "ADMIN_REQUIRED",
                            message: "صلاحيات مدير مطلوبة",
                        }
                    );
                    return null;
                }
                return auth;
            }

            if (
                request.method === "POST" &&
                pathname.startsWith("/api/admin/sessions/")
            ) {
                const admin = await requireAdmin();
                if (!admin) return;

                const m = pathname.match(/\/api\/admin\/sessions\/(\d+)\/(start|stop|restart|logout)$/);
                const targetId = m ? Number(m[1]) : NaN;
                if (!Number.isInteger(targetId) || targetId <= 0) {
                    sendJSON(
                        response,
                        400,
                        { success: false, message: "معرّف المستخدم غير صالح" }
                    );
                    return;
                }

                try {
                    if (pathname.endsWith("/start")) {
                        await sessionManager?.startSession(targetId);
                    } else if (pathname.endsWith("/stop")) {
                        await sessionManager?.stopSession(targetId);
                    } else if (pathname.endsWith("/restart")) {
                        await sessionManager?.restartSession(targetId);
                    } else if (pathname.endsWith("/logout")) {
                        await sessionManager?.logoutSession(targetId);
                        try { databaseService?.deleteSession?.(targetId); } catch { }
                    } else {
                        sendJSON(
                            response,
                            404,
                            { success: false, message: "عملية غير معروفة" }
                        );
                        return;
                    }
                    sendJSON(
                        response,
                        200,
                        {
                            success: true,
                            message: "تم تنفيذ العملية",
                            session: sessionManager?.getSessionStatus?.(targetId),
                        }
                    );
                } catch (error) {
                    sendJSON(
                        response,
                        500,
                        {
                            success: false,
                            message: error?.message || "فشلت عملية الجلسة",
                        }
                    );
                }
                return;
            }

            // Admin: toggle a user's admin role.
            if (
                request.method === "POST" &&
                pathname === "/api/admin/users/toggle-admin"
            ) {
                const admin = await requireAdmin();
                if (!admin) return;

                try {
                    const body = await readRequestBody(request);
                    const targetId = Number(body.userId);
                    const makeAdmin = !!body.isAdmin;
                    if (!Number.isInteger(targetId) || targetId <= 0) {
                        sendJSON(
                            response,
                            400,
                            { success: false, message: "معرّف المستخدم غير صالح" }
                        );
                        return;
                    }
                    databaseService.updateAppUser(
                        targetId,
                        { is_admin: makeAdmin ? 1 : 0 }
                    );
                    sendJSON(
                        response,
                        200,
                        {
                            success: true,
                            message: makeAdmin
                                ? "تم منح صلاحيات المدير"
                                : "تم إزالة صلاحيات المدير",
                        }
                    );
                } catch (error) {
                    sendJSON(
                        response,
                        500,
                        { success: false, message: "فشل تحديث الصلاحيات" }
                    );
                }
                return;
            }

            // ====================================
            // AI ON
            // ====================================

            if (
                request.method === "POST" &&
                pathname ===
                "/api/ai/on"
            ) {

                botStateService
                    .setAIEnabled(true);

                sendJSON(
                    response,
                    200,
                    {
                        success:
                            true,

                        enabled:
                            true,
                    }
                );

                return;
            }

            // ====================================
            // AI OFF
            // ====================================

            if (
                request.method === "POST" &&
                pathname ===
                "/api/ai/off"
            ) {

                botStateService
                    .setAIEnabled(false);

                sendJSON(
                    response,
                    200,
                    {
                        success:
                            true,

                        enabled:
                            false,
                    }
                );

                return;
            }

            // ====================================
            // RESTART
            // ====================================

            if (
                request.method === "POST" &&
                pathname ===
                "/api/restart"
            ) {

                sendJSON(
                    response,
                    200,
                    {
                        success:
                            true,

                        message:
                            "Restarting bot...",
                    }
                );

                setTimeout(
                    async () => {

                        try {

                            await sessionManager
                                .restartSession(1);

                        } catch (error) {

                            logger.error(
                                {
                                    error:
                                        error?.message ||
                                        error,
                                },
                                "❌ Dashboard restart failed"
                            );
                        }

                    },
                    300
                );

                return;
            }

            // ====================================
            // HEALTH
            // ====================================

            if (
                request.method === "GET" &&
                pathname ===
                "/api/health"
            ) {

                sendJSON(
                    response,
                    200,
                    {
                        success:
                            true,

                        status:
                            "ok",

                        bot:
                            isBotEnabled(),

                        whatsapp:
                            isWhatsAppConnected(),

                        uptime:
                            getUptimeSeconds(),
                    }
                );

                return;
            }

            // ====================================
            // SESSIONS (Phase 2 - Multi-Tenant)
            // ====================================

            if (pathname.startsWith("/api/sessions")) {

                const sessionHandled =
                    await handleSessionApiRequest(
                        request,
                        response,
                        url
                    );

                if (sessionHandled) {
                    return;
                }
            }

            // ====================================
            // 404
            // ====================================

            sendJSON(
                response,
                404,
                {
                    success:
                        false,

                    message:
                        "API endpoint not found",
                }
            );
        }
    );

// ========================================
// Start Dashboard
// ========================================

dashboardServer.listen(
    PORT,
    "127.0.0.1",
    () => {

        logger.info(
            `🌐 Dashboard API running on http://localhost:${PORT}`
        );
    }
);

// ========================================
// Start Bot
// (Thin wrapper — SessionManager owns the
//  socket lifecycle per user.)
// ========================================

async function startBot() {

    if (
        sessionManager
            ?.getSessionStatus(1)
            ?.isLoggedOut
    ) {

        logger.error(
            {
                userId: 1,
            },
            "❌ Bot is logged out. Login required."
        );

        return;
    }

    if (isStarting) {

        logger.warn(
            {
                userId: 1,
            },
            "⚠️ Bot startup already in progress"
        );

        return;
    }

    isStarting = true;

    try {

        logger.info(
            {
                userId: 1,
            },
            "🚀 Starting WhatsApp bot..."
        );

        await sessionManager
            .startSession(1);

    } catch (error) {

        logger.error(
            {
                userId: 1,

                error:
                    error?.message ||
                    error,

                stack:
                    error?.stack,
            },
            "❌ Failed to start WhatsApp"
        );

        throw error;

    } finally {

        isStarting =
            false;
    }
}

// ========================================
// Events
// ========================================

eventBus.on(
    EVENTS.MESSAGE_RECEIVED,
    ({
        jid,
        phone,
        name,
        text,
        type,
    }) => {

        stats.messagesReceived++;

        logger.info(
            {
                jid,
                phone,
                name,
                text,
                type,
            },
            "📩 Message received event"
        );
    }
);

eventBus.on(
    EVENTS.MESSAGE_PROCESSED,
    ({
        jid,
        response,
        type,
    }) => {

        stats.aiReplies++;

        logger.info(
            {
                jid,
                type,

                responseLength:
                    response?.length ||
                    0,
            },
            "🤖 AI reply event"
        );
    }
);

// ========================================
// Global Error Protection
// ========================================

process.on(
    "uncaughtException",
    error => {

        logger.error(
            {
                error:
                    error?.message ||
                    error,

                stack:
                    error?.stack,
            },
            "🔥 Uncaught Exception"
        );
    }
);

process.on(
    "unhandledRejection",
    reason => {

        logger.error(
            {
                reason:
                    reason?.message ||
                    reason,

                stack:
                    reason?.stack,
            },
            "🔥 Unhandled Promise Rejection"
        );
    }
);

// ========================================
// Graceful Shutdown
// ========================================

async function shutdown(
    signal
) {

    logger.info(
        {
            signal,
        },
        "🛑 Shutting down bot..."
    );

    isLoggedOut =
        true;

    try {

        databaseService
            .saveActivity({
                userId: 1,

                type:
                    "system_shutdown",

                title:
                    "إيقاف البوت",

                description:
                    `تم إيقاف البوت بواسطة ${signal}`,
            });

    } catch { }

    try {

        dashboardServer.close();

    } catch { }

    // Stop all sessions (per-user).
    try {

        const sessions =
            sessionManager
                ?.getAllSessions() || [];

        for (
            const session
            of sessions
        ) {

            await sessionManager
                .stopSession(
                    session.userId
                );
        }

    } catch { }

    try {

        databaseService
            .closeDatabase();

    } catch { }

    process.exit(0);
}

process.once(
    "SIGINT",
    () =>
        shutdown("SIGINT")
);

process.once(
    "SIGTERM",
    () =>
        shutdown("SIGTERM")
);

// ========================================
// Run
// ========================================

bootstrapDashboardAdmin()
    .catch(
        error => {

            logger.error(
                {
                    error:
                        error?.message ||
                        error,
                },
                "❌ Failed to bootstrap dashboard admin"
            );
        }
    );

startBot()
    .catch(
        error => {

            logger.error(
                {
                    userId: 1,

                    error:
                        error?.message ||
                        error,

                    stack:
                        error?.stack,
                },
                "❌ Bot startup error"
            );

            scheduleReconnect();
        }
    );