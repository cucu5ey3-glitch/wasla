// ========================================
// Session Manager — Multi-Tenant WhatsApp Sessions
// ========================================
//
// Phase 1: Replace single-session `let sock = null`
// with a Map of independent sessions, one per user.
//
// Each user gets:
//   - Own Baileys socket
//   - Own auth folder: sessions/user_<id>/auth/
//   - Own reconnect timer + exponential backoff
//   - Own status persisted in whatsapp_sessions table
//
// Example:
//   sessions/user_1/auth/
//   sessions/user_2/auth/
//   sessions/user_3/auth/
//
// ========================================

const fs = require("fs");
const path = require("path");
const EventEmitter = require("events");

// ========================================
// PAIRING DEBUG — structured trace of the full handshake
// (requestPairingCode -> connection.update -> open).
// Writes ONLY non-secret metadata to logs/pairing-debug.log.
// ========================================

const PAIRING_DEBUG_LOG =
    path.join(__dirname, "..", "..", "logs", "pairing-debug.log");

function dbgLog(userId, stage, data) {
    try {
        const line =
            new Date().toISOString() +
            " | user=" + userId +
            " | " + stage +
            " | " +
            JSON.stringify(data) +
            "\n";
        fs.appendFileSync(PAIRING_DEBUG_LOG, line);
    } catch {}
}

// ========================================
// Constants
// ========================================

const DEFAULT_RECONNECT_BASE_MS = 3000;
const MAX_RECONNECT_MS = 30000;
// How long a pairing code stays valid before the UI lets the user request
// a fresh one (Baileys pairing codes expire on the server side too).
const PAIRING_TIMEOUT_MS = 120000;

// Exponential backoff: 3000, 6000, 12000, 24000, 30000 (max)
const RECONNECT_BACKOFF = [3000, 6000, 12000, 24000, 30000];

const SESSION_STATUSES = {
    IDLE: "idle",
    STARTING: "starting",
    QR: "qr",
    PAIRING: "pairing",
    CONNECTED: "connected",
    CONNECTING: "connecting",
    DISCONNECTED: "disconnected",
    LOGGED_OUT: "logged_out",
    ERROR: "error",
};

// ========================================
// Helpers
// ========================================

function normalizeUserId(userId) {
    const parsed = Number(userId);

    if (!Number.isInteger(parsed) || parsed <= 0) {
        return 1; // backward-compatible default owner
    }

    return parsed;
}

function getSessionsRoot(customRoot) {
    return (
        customRoot ||
        path.join(process.cwd(), "sessions")
    );
}

function getSessionAuthPath(userId, sessionsRoot) {
    const id = normalizeUserId(userId);

    return path.join(
        getSessionsRoot(sessionsRoot),
        `user_${id}`,
        "auth"
    );
}

// ========================================
// Create Session Manager
// ========================================

function createSessionManager({
    makeWASocket,
    useMultiFileAuthState,
    DisconnectReason,
    qrcode,
    // `qrcodeLib` is the data-URL-capable QR renderer (npm `qrcode`). It is
    // used ONLY to render the QR payload to a PNG data-URL for the dashboard.
    // It is intentionally separate from `qrcode` (qrcode-terminal), which is
    // the ASCII-terminal renderer and has no toDataURL().
    qrcodeLib,
    databaseService,
    logger = console,
    sessionsRoot,
    socketOptions = {},
    onCredsUpdate,
    onMessage,
    onPresenceRegister,
}) {
    // ------------------------------------
    // State
    // ------------------------------------

    // sessions: Map<userId, session>
    // session = {
    //     userId,
    //     sock,
    //     isStarting,
    //     reconnectTimer,
    //     reconnectAttempts,
    //     isLoggedOut,
    //     authPath,
    //     stats,
    //     status,
    //     operation: null | "qr" | "pairing",
    // }
    const sessions = new Map();

    // ------------------------------------
    // Events
    // ------------------------------------

    const events = new EventEmitter();

    // ------------------------------------
    // Session Status Persistence
    // ------------------------------------

    function persistStatus(userId, status) {
        const id = normalizeUserId(userId);

        if (!databaseService ||
            typeof databaseService.updateSessionStatus !== "function") {
            return;
        }

        try {
            databaseService
                .updateSessionStatus(
                    id,
                    status
                );
        } catch (error) {
            logger?.error?.(
                {
                    userId: id,
                    error:
                        error?.message ||
                        error,
                },
                "❌ Failed to persist session status"
            );
        }
    }

    // ------------------------------------
    // Timer Helpers
    // ------------------------------------

    function clearReconnectTimer(
        userId
    ) {
        const session =
            sessions.get(normalizeUserId(userId));

        if (!session) {
            return;
        }

        if (session.reconnectTimer) {
            clearTimeout(
                session.reconnectTimer
            );

            session.reconnectTimer = null;
        }

        session.reconnectAttempts = 0;
    }

    // ------------------------------------
    // Cleanup Session
    // ------------------------------------

    async function cleanupSession(
        userId
    ) {
        const id =
            normalizeUserId(userId);

        const session =
            sessions.get(id);

        if (!session) {
            return;
        }

        clearReconnectTimer(id);

        if (session.sock) {
            try {
                session.sock.end(
                    new Error(
                        "Session cleanup"
                    )
                );

                session.sock.removeAllListeners?.(
                    "connection.update"
                );

                session.sock.removeAllListeners?.(
                    "messages.upsert"
                );

                session.sock.removeAllListeners?.(
                    "creds.update"
                );
            } catch { }
        }

        // NOTE: We deliberately KEEP `latestQR` / `lastGeneratedQR` here.
        // Baileys emits connection:close with statusCode 408 ("QR refs
        // attempts ended") every time the single server-issued QR ref expires
        // (~20s). That is a NORMAL, expected event — NOT a fatal error. If we
        // nulled the QR on every 408, the dashboard would flicker (QR appears
        // for ~20s, vanishes, reappears on the next socket) and the user could
        // easily miss the window to scan. We preserve the last valid QR so the
        // UI keeps showing it until a fresh one arrives or the session opens.
        session.sock = null;
        session.isStarting = false;
        // session.latestQR intentionally NOT cleared (see note above).
        session.operation = null;

        if (session.status !== SESSION_STATUSES.LOGGED_OUT) {
            session.status =
                SESSION_STATUSES.DISCONNECTED;

            persistStatus(
                id,
                SESSION_STATUSES.DISCONNECTED
            );

            updateDatabaseDisconnectedAt(id);
        }
    }

    // ------------------------------------
    // Database Timestamps
    // ------------------------------------

    function updateDatabaseConnectedAt(userId) {
        if (!databaseService ||
            typeof databaseService.updateSessionConnectedAt !== "function") {
            return;
        }

        try {
            databaseService
                .updateSessionConnectedAt(
                    normalizeUserId(userId)
                );
        } catch { }
    }

    function updateDatabasePhone(userId, phone) {
        if (!databaseService ||
            typeof databaseService.updateSessionPhone !== "function") {
            return;
        }

        try {
            databaseService
                .updateSessionPhone(
                    normalizeUserId(userId),
                    phone
                );
        } catch { }
    }

    function updateDatabaseDisconnectedAt(userId) {
        if (!databaseService ||
            typeof databaseService.updateSessionDisconnectedAt !== "function") {
            return;
        }

        try {
            databaseService
                .updateSessionDisconnectedAt(
                    normalizeUserId(userId)
                );
        } catch { }
    }

    function markDatabaseLoggedOut(userId) {
        if (!databaseService ||
            typeof databaseService.markSessionLoggedOut !== "function") {
            return;
        }

        try {
            databaseService
                .markSessionLoggedOut(
                    normalizeUserId(userId)
                );
        } catch { }
    }

    // ------------------------------------
    // Schedule Reconnect (exponential backoff)
    // ------------------------------------

    function scheduleReconnect(
        userId
    ) {
        const id =
            normalizeUserId(userId);

        const session =
            sessions.get(id);

        if (!session) {
            return;
        }

        // NEVER auto-reconnect a logged-out session. Logout is a PERMANENT
        // removal (user clicked "إلغاء الجلسة"), not a temporary disconnect.
        // If we cleared isLoggedOut here, an old socket's async close/error
        // event could resurrect itself after the user already moved on to a
        // new number — producing the "تم تسجيل الخروج" / "واتساب رفض الربط"
        // false messages. Only startSession() (triggered by an explicit user
        // action) is allowed to clear isLoggedOut.
        if (session.isLoggedOut) {
            logger?.info?.(
                {
                    userId: id,
                },
                `🚫 Session ${id} is logged out — skipping auto-reconnect`
            );

            return;
        }

        if (session.reconnectTimer) {
            // Already scheduled.
            return;
        }

        const attempt =
            Math.max(0, session.reconnectAttempts);

        const delayMs =
            RECONNECT_BACKOFF[
            Math.min(
                attempt,
                RECONNECT_BACKOFF.length - 1
            )
            ] ||
            MAX_RECONNECT_MS;

        session.status =
            SESSION_STATUSES.CONNECTING;

        persistStatus(
            id,
            SESSION_STATUSES.CONNECTING
        );

        logger?.info?.(
            {
                userId: id,
                attempt,
                delayMs,
            },
            `🔄 Session ${id} reconnect scheduled in ${delayMs}ms`
        );

        session.reconnectTimer =
            setTimeout(
                async () => {
                    session.reconnectTimer = null;
                    session.reconnectAttempts++;

                    try {
                        await startSession(id);
                    } catch (error) {
                        logger?.error?.(
                            {
                                userId: id,
                                error:
                                    error?.message ||
                                    error,
                            },
                            `❌ Session ${id} reconnect failed`
                        );

                        session.status =
                            SESSION_STATUSES.ERROR;

                        persistStatus(
                            id,
                            SESSION_STATUSES.ERROR
                        );

                        scheduleReconnect(id);
                    }
                },
                delayMs
            );

        // Do not keep the process alive because of a timer.
        if (session.reconnectTimer.unref) {
            session.reconnectTimer.unref();
        }
    }

    // ------------------------------------
    // Create Session (empty shell)
    // ------------------------------------

    function createSession(
        userId
    ) {
        const id =
            normalizeUserId(userId);

        if (sessions.has(id)) {
            return sessions.get(id);
        }

        const authPath =
            getSessionAuthPath(
                id,
                sessionsRoot
            );

        const session = {
            userId: id,
            // instanceId isolates each socket lifecycle. Every time a brand-new
            // socket is created (startSession) this counter increments; any
            // event emitted by a PREVIOUS socket is ignored via the
            // `instanceId` guards in the event handlers. This is what makes a
            // logged-out / replaced session unable to resurrect itself.
            instanceId: 0,
            sock: null,
            isStarting: false,
            reconnectTimer: null,
            reconnectAttempts: 0,
            isLoggedOut: false,
            latestQR: null,
            lastGeneratedQR: null,
            pairingCode: null,
            phone: null,
            authPath,
            status: SESSION_STATUSES.IDLE,
            operation: null,
            stats: {
                messagesReceived: 0,
                messagesSent: 0,
                connectCount: 0,
                disconnectCount: 0,
                lastConnectedAt: null,
                lastDisconnectedAt: null,
            },
        };

        sessions.set(id, session);

        logger?.info?.(
            {
                userId: id,
                authPath,
            },
            `📦 Session ${id} created`
        );

        persistStatus(
            id,
            SESSION_STATUSES.IDLE
        );

        return session;
    }

    // ------------------------------------
    // Start Session
    // ------------------------------------

    async function startSession(
        userId
    ) {
        const id =
            normalizeUserId(userId);

        const session =
            createSession(id);

        if (session.isLoggedOut) {
            logger?.warn?.(
                {
                    userId: id,
                },
                `⚠️ Session ${id} is logged out. Login required.`
            );

            return null;
        }

        if (session.isStarting) {
            logger?.warn?.(
                {
                    userId: id,
                },
                `⚠️ Session ${id} startup already in progress`
            );

            return null;
        }

        if (session.sock) {
            logger?.warn?.(
                {
                    userId: id,
                },
                `⚠️ Session ${id} socket already exists`
            );

            return session.sock;
        }

        session.isStarting = true;
        session.status = SESSION_STATUSES.STARTING;

        persistStatus(
            id,
            SESSION_STATUSES.STARTING
        );

        try {
            logger?.info?.(
                {
                    userId: id,
                },
                `🚀 Starting WhatsApp session for user ${id}...`
            );

            // ====================================
            // Per-user Auth (isolated)
            // ====================================

            fs.mkdirSync(
                session.authPath,
                {
                    recursive: true,
                }
            );

            const {
                state,
                saveCreds,
            } =
                await useMultiFileAuthState(
                    session.authPath
                );

            if (
                session.isStarting === false
            ) {
                // Session was stopped/cleaned while awaiting auth.
                return null;
            }

            // ====================================
            // Socket
            // ====================================

            // Bump instanceId for THIS brand-new socket. The connection.update
            // handler captures socketInstanceId at creation time; any later
            // logout/restart bumps session.instanceId, so events from this
            // socket become stale and are ignored (see STALE-SOCKET GUARD).
            session.instanceId = (session.instanceId || 0) + 1;
            const socketInstanceId = session.instanceId;

            const newSock =
                makeWASocket({
                    auth: state,

                    printQRInTerminal: false,

                    syncFullHistory: false,

                    markOnlineOnConnect: false,

                    connectTimeoutMs: 60000,

                    defaultQueryTimeoutMs: 60000,

                    keepAliveIntervalMs: 25000,

                    retryRequestDelayMs: 2000,

                    ...socketOptions,
                });

            session.sock = newSock;

            // ====================================
            // Credentials
            // ====================================

            newSock.ev.on(
                "creds.update",
                (creds) => {
                    // === PAIRING DEBUG: log creds writes WITHOUT any secret ===
                    try {
                        const keys = creds ? Object.keys(creds) : [];
                        dbgLog(id, "CREDS.UPDATE", {
                            keys,
                            hasMe: !!creds?.me,
                            meId: creds?.me?.id || null,
                            hasPairingCode: creds?.pairingCode != null,
                            hasAdvSecret: !!creds?.advSecretKey,
                            hasAccount: !!creds?.account,
                            hasSignalIdent: !!creds?.signalIdentities,
                        });
                        // touch a marker file so we know creds.update fired
                        try {
                            fs.writeFileSync(
                                path.join(session.authPath, ".creds_updated_at"),
                                new Date().toISOString()
                            );
                        } catch {}
                    } catch (e) {
                        dbgLog(id, "CREDS.UPDATE_LOG_ERR", String(e?.message || e));
                    }
                    saveCreds(creds);
                }
            );

            if (typeof onCredsUpdate === "function") {
                newSock.ev.on(
                    "creds.update",
                    creds =>
                        onCredsUpdate(id, creds, newSock)
                );
            }

            // ====================================
            // Connection
            // ====================================

            newSock.ev.on(
                "connection.update",
                async ({
                    connection,
                    qr,
                    lastDisconnect,
                }) => {
                    // === STALE-SOCKET GUARD ===
                    // socketInstanceId is captured at THIS socket's creation
                    // time (see startSession). If the session was later logged
                    // out / replaced, a NEW socket is created with a higher
                    // instanceId and the SAME shared `session` object is reused.
                    // Any late event arriving from THIS (old) socket — its
                    // socketInstanceId no longer matches session.instanceId —
                    // is ignored so it cannot overwrite the new session's state
                    // with "logged out" / "pairing rejected" from the previous
                    // number. This is what stops a stale socket from resurrecting
                    // itself after logout.
                    if (socketInstanceId !== session.instanceId) {
                        dbgLog(
                            id,
                            "STALE_CONN_UPDATE_IGNORED",
                            {
                                connection: connection || null,
                                socketInstanceId,
                                sessionInstanceId: session.instanceId,
                            }
                        );

                        return;
                    }

                    // statusCode is extracted once here (outer scope) so it is
                    // available both inside the `connection === "close"` block
                    // and to the QR-REFS-EXPIRED guard below. Previously it was
                    // declared with `const` *inside* the close block, which
                    // made it undefined (ReferenceError) when the guard ran,
                    // throwing an Unhandled Promise Rejection on every QR-ref
                    // rotation and breaking the no-flicker fix.
                    let statusCode =
                        lastDisconnect
                            ?.error
                            ?.output
                            ?.statusCode ?? null;

                    dbgLog(
                        id,
                        "CONN_UPDATE",
                        {
                            connection: connection || null,
                            status: session.status,
                            hasQR: !!qr,
                            lastDisconnectStatus:
                                lastDisconnect?.error?.output?.statusCode ?? null,
                            lastDisconnectMsg: lastDisconnect?.error?.message || null,
                        }
                    );

                    if (connection === "connecting") {
                        // Real Baileys pre-open state (socket alive,
                        // waiting for QR or pairing). Not "connected".
                        // IMPORTANT: do NOT downgrade an in-progress PAIRING
                        // back to "connecting" — the pairing code is still
                        // valid and we are waiting for the phone to confirm.
                        if (
                            session.status !==
                                SESSION_STATUSES.CONNECTED &&
                            session.status !==
                                SESSION_STATUSES.PAIRING
                        ) {
                            session.status =
                                SESSION_STATUSES.CONNECTING;
                            persistStatus(
                                id,
                                SESSION_STATUSES.CONNECTING
                            );
                        }
                    }

                    // While in PAIRING state, a stray QR event from Baileys
                    // (e.g. after an auto-reconnect post-stream-error) must
                    // NOT override the active pairing flow. Ignoring keeps the
                    // pairing code valid and lets the phone confirm normally.
                    if (
                        session.status !==
                            SESSION_STATUSES.PAIRING &&
                        qr
                    ) {
                        session.status = SESSION_STATUSES.QR;
                        session.latestQR = qr;
                        // Mirror the freshest QR so getQR()/the dashboard keep
                        // showing a valid code even across the ~20s "QR refs
                        // attempts ended" close/reconnect cycle.
                        session.lastGeneratedQR = qr;

                        persistStatus(
                            id,
                            SESSION_STATUSES.QR
                        );

                        logger?.info?.(
                            {
                                userId: id,
                            },
                            `📱 Session ${id}: scan QR Code from WhatsApp`
                        );

                        // Print QR to terminal (per-user).
                        // No credentials/auth state are logged.
                        if (typeof qrcode?.generate === "function") {
                            try {
                                qrcode.generate(
                                    qr,
                                    {
                                        small: true,
                                    },
                                    qrText => {
                                        logger?.info?.(
                                            {
                                                userId: id,
                                            },
                                            `\n${qrText}\n`
                                        );
                                    }
                                );
                            } catch (error) {
                                logger?.warn?.(
                                    {
                                        userId: id,
                                        error:
                                            error?.message ||
                                            error,
                                    },
                                    "⚠️ Failed to print QR code"
                                );
                            }
                        }
                    }

                    if (connection === "open") {
                        // === PAIRING DEBUG: success trace ===
                        let authFiles = [];
                        try {
                            authFiles = fs.readdirSync(session.authPath);
                        } catch {}
                        dbgLog(id, "CONN_OPEN", {
                            phone: session.phone || null,
                            authPath: session.authPath,
                            authFiles,
                            pairingCodeCleared: session.pairingCode == null,
                            isLoggedOut: session.isLoggedOut,
                        });

                        session.status = SESSION_STATUSES.CONNECTED;
                        session.isLoggedOut = false;
                        // Mark that this session has reached a real "open"
                        // state at least once. From now on, any future 401 is
                        // a genuine WhatsApp logout (not a pairing failure).
                        session.hasEverConnected = true;
                        session.reconnectAttempts = 0;
                        session.latestQR = null;
                        session.pairingCode = null;
                        // NOTE: we intentionally keep session.phone so the
                        // real connected number (resolved by Baileys from the
                        // pairing/creds) is exposed via getSessionStatus().
                        // It is NOT treated as proof of connection — only the
                        // "open" connection state is.

                        clearReconnectTimer(id);

                        // A real pairing/QR connection just succeeded — drop
                        // any pending pairing timeout and clear the code.
                        if (session.pairingTimeout) {
                            clearTimeout(session.pairingTimeout);
                            session.pairingTimeout = null;
                        }
                        session.pairingCode = null;
                        session.pairingStartedAt = null;
                        session.operation = null;

                        session.stats.connectCount++;
                        session.stats.lastConnectedAt =
                            new Date().toISOString();

                        persistStatus(
                            id,
                            SESSION_STATUSES.CONNECTED
                        );

                        // Persist the real linked phone and the connection
                        // timestamp to the database. session.phone was set
                        // from the pairing request (or cleared but kept for
                        // display); it is the user's own number, not proof
                        // of connection.
                        updateDatabasePhone(
                            id,
                            session.phone
                        );
                        updateDatabaseConnectedAt(id);

                        try {
                            databaseService
                                ?.saveActivity?.({
                                    userId: id,
                                    type: "whatsapp_connected",
                                    title: "WhatsApp متصل",
                                    description:
                                        `تم الاتصال بواتساب بنجاح (User ${id})`,
                                });
                        } catch { }

                        logger?.info?.(
                            {
                                userId: id,
                            },
                            `✅ Session ${id} WhatsApp Connected`
                        );

                        return;
                    }

                    if (connection === "close") {
                        statusCode =
                            lastDisconnect
                                ?.error
                                ?.output
                                ?.statusCode;

                        // === PAIRING DEBUG: full disconnect trace ===
                        dbgLog(id, "CONN_CLOSE", {
                            statusCode,
                            status: session.status,
                            isLoggedOut: session.isLoggedOut,
                            errorMsg:
                                lastDisconnect?.error?.message || null,
                            errorStack:
                                (lastDisconnect?.error?.stack || "")
                                    .split("\n")
                                    .slice(0, 3)
                                    .join(" | ") || null,
                            baileysData:
                                lastDisconnect?.error?.output?.data
                                    ? JSON.stringify(
                                          lastDisconnect.error.output.data
                                      ).slice(0, 300)
                                    : null,
                        });

                        session.stats.disconnectCount++;
                        session.stats.lastDisconnectedAt =
                            new Date().toISOString();

                        logger?.warn?.(
                            {
                                userId: id,
                                statusCode,
                                error:
                                    lastDisconnect
                                        ?.error
                                        ?.message ||
                                    lastDisconnect?.error,
                            },
                            `⚠️ Session ${id} WhatsApp connection closed`
                        );

                        // ============================================
                        // RESTART-REQUIRED HANDLER (statusCode 515)
                        // ============================================
                        // After the user accepts a pairing code on their
                        // phone, WhatsApp sends statusCode 515
                        // ("restartRequired") to tell the companion proxy
                        // to tear down and reopen the connection so the
                        // saved credentials can be used for a real link.
                        // This is NOT a rejection. If creds.json exists on
                        // disk the pairing already succeeded — we must
                        // restart immediately (no backoff) so the new
                        // socket loads those credentials and connects.
                        if (
                            session.status ===
                                SESSION_STATUSES.PAIRING &&
                            statusCode ===
                                DisconnectReason.restartRequired
                        ) {
                            const hasCreds = fs.existsSync(
                                session.authPath
                            );
                            dbgLog(id, "RESTART_REQUIRED_DURING_PAIRING", {
                                hasCreds,
                                authPath: session.authPath,
                            });
                            if (hasCreds) {
                                logger?.info?.(
                                    { userId: id },
                                    `🔁 Session ${id} got 515(restartRequired) during pairing with valid creds — soft-restarting to finalize link`
                                );
                                session.pairingError = null;
                                await restartSession(id);
                                return;
                            } else {
                                // Creds not written yet — this 515 is unexpected.
                                // Fall through to the generic guard below.
                                logger?.warn?.(
                                    { userId: id },
                                    `⚠️ Session ${id} got 515 without saved creds — falling through to generic handler`
                                );
                            }
                        }

                        // ============================================
                        // PAIRING-PRESERVING GUARD
                        // ============================================
                        // While a pairing code is in flight, Baileys
                        // legitimately emits "close" then reopens the SAME
                        // socket as part of its pairing handshake. We MUST
                        // NOT destroy the socket (cleanupSession) or start a
                        // brand-new socket (scheduleReconnect) here — doing
                        // so discards the pairing request and the user gets
                        // stuck forever on "جارٍ تسجيل الدخول". Keep the
                        // exact same socket alive and just wait for "open".
                        if (
                            session.status ===
                                SESSION_STATUSES.PAIRING &&
                            statusCode !==
                                DisconnectReason.loggedOut
                        ) {
                            // Record the rejection reason (if any) so the
                            // dashboard can tell the user WHY instead of
                            // waiting forever. We still keep the same socket
                            // alive — Baileys may reconnect and the user can
                            // request a fresh code. This is a soft signal, not
                            // a hard terminal state.
                            const waErr =
                                lastDisconnect?.error?.message ||
                                lastDisconnect?.error;
                            if (
                                waErr &&
                                !session.pairingError
                            ) {
                                session.pairingError =
                                    "واتساب رفض الربط. تأكد من صحة الرقم وأنه مسجّل على واتساب، وانتظر قليلاً إن تكرر الطلب.";
                                logger?.warn?.(
                                    { userId: id, waErr },
                                    `🔢 Session ${id} pairing rejected by WhatsApp`
                                );
                            }
                            logger?.info?.(
                                {
                                    userId: id,
                                },
                                `🔢 Session ${id} close during pairing — keeping same socket, awaiting phone confirmation`
                            );
                            return;
                        }

                        // ============================================
                        // CRITICAL FIX: 401 while NOT yet successfully
                        // connected is a PAIRING/QR FAILURE, NOT a real
                        // WhatsApp logout.
                        // ============================================
                        // Baileys emits connection:close with
                        // statusCode 401 ("Connection Failure") when a
                        // pairing/QR attempt fails (e.g. pairing code
                        // expired, wrong/unregistered number, or the user
                        // never confirmed on the phone). Treating that as
                        // a real "logged out" would permanently lock the
                        // session and prevent any retry — exactly the
                        // "code shows but linking always fails" symptom.
                        // Only treat 401 as a genuine logout when the
                        // session has previously reached "open".
                        if (
                            statusCode ===
                                DisconnectReason.loggedOut &&
                            !session.hasEverConnected
                        ) {
                            dbgLog(id, "PAIRING_FAIL_401", {
                                status: session.status,
                                wasPairing:
                                    session.status ===
                                    SESSION_STATUSES.PAIRING,
                                phone: session.phone || null,
                            });
                            logger?.warn?.(
                                {
                                    userId: id,
                                    status: session.status,
                                },
                                `🔢 Session ${id} pairing/QR attempt failed (401 before first connect) — keeping session alive for retry`
                            );
                            // Soft signal for the dashboard: explain WHY
                            // instead of a permanent "logged out".
                            if (
                                session.status ===
                                    SESSION_STATUSES.PAIRING &&
                                !session.pairingError
                            ) {
                                session.pairingError =
                                    "فشل الربط: تأكد أن الرقم مسجَّم على واتساب على هذا الهاتف، وأدخل الكود فور ظهوره (صلاحيته قصيرة). يمكنك طلب كود جديد.";
                            }
                            session.status =
                                SESSION_STATUSES.DISCONNECTED;
                            persistStatus(
                                id,
                                SESSION_STATUSES.DISCONNECTED
                            );
                            // Do NOT mark isLoggedOut. Do NOT cleanup the
                            // session. Allow the user to request a fresh
                            // code. Keep the socket (Baileys may reopen).
                            return;
                        }

                        if (
                            statusCode ===
                            DisconnectReason.loggedOut
                        ) {
                            // ============================
                            // Logged out — NO reconnect
                            // ============================

                            session.isLoggedOut = true;
                            session.status = SESSION_STATUSES.LOGGED_OUT;

                            clearReconnectTimer(id);

                            persistStatus(
                                id,
                                SESSION_STATUSES.LOGGED_OUT
                            );

                            markDatabaseLoggedOut(id);

                            try {
                                databaseService
                                    ?.saveActivity?.({
                                        userId: id,
                                        type: "whatsapp_logged_out",
                                        title: "WhatsApp تسجيل خروج",
                                        description:
                                            `تم تسجيل خروج Session ${id}`,
                                    });
                            } catch { }

                            logger?.error?.(
                                {
                                    userId: id,
                                },
                                `❌ Session ${id} logged out. Login required.`
                            );

                            await cleanupSession(id);

                            return;
                        }

                        session.status = SESSION_STATUSES.DISCONNECTED;

                        persistStatus(
                            id,
                            SESSION_STATUSES.DISCONNECTED
                        );

                        updateDatabaseDisconnectedAt(id);

                        await cleanupSession(id);

                        // Isolated reconnect — only this user.
                        scheduleReconnect(id);
                    }

                    // ============================================
                    // QR-REFS-EXPIRED GUARD (statusCode 408)
                    // ============================================
                    // Baileys sends exactly ONE QR ref. After ~20s it emits
                    // close(408, "QR refs attempts ended"). This is NORMAL —
                    // it is how Baileys rotates the QR when the single ref
                    // expires. We must NOT treat it as a real disconnect, and
                    // we must NOT let the socket stay dead (that strands the
                    // user on a stale QR forever). Instead: keep showing the
                    // last valid QR and reconnect immediately (short backoff)
                    // so a fresh QR is generated without the long backoff wait.
                    if (
                        statusCode ===
                            DisconnectReason.timedOut &&
                        !session.hasEverConnected &&
                        session.status ===
                            SESSION_STATUSES.QR
                    ) {
                        dbgLog(id, "QR_REFS_ENDED", {
                            status: session.status,
                            hadQR: !!session.lastGeneratedQR,
                        });
                        logger?.info?.(
                            {
                                userId: id,
                            },
                            `🔄 Session ${id} QR ref expired — regenerating fresh QR`
                        );
                        // Preserve the last QR so the UI does not blank out.
                        // Keep status as "qr" so the dashboard keeps the QR
                        // panel open and polls for the next code.
                        if (session.lastGeneratedQR) {
                            session.latestQR =
                                session.lastGeneratedQR;
                        }
                        session.status =
                            SESSION_STATUSES.QR;
                        // Fast reconnect (don't wait the full backoff ladder).
                        session.reconnectAttempts = 0;
                        clearReconnectTimer(id);
                        await cleanupSession(id);
                        scheduleReconnect(id);
                        return;
                    }
                }
            );

            // ====================================
            // Presence (per session)
            // ====================================

            if (typeof onPresenceRegister === "function") {
                try {
                    onPresenceRegister(id, newSock);
                } catch { }
            }

            // ====================================
            // Incoming Messages (per session)
            // ====================================

            newSock.ev.on(
                "messages.upsert",
                async ({
                    messages,
                    type,
                }) => {
                    if (type !== "notify") {
                        return;
                    }

                    session.stats.messagesReceived +=
                        (messages?.length || 0);

                    if (typeof onMessage === "function") {
                        for (const msg of messages || []) {
                            try {
                                await onMessage(id, msg, newSock);
                            } catch (error) {
                                logger?.error?.(
                                    {
                                        userId: id,
                                        error:
                                            error?.message ||
                                            error,
                                        stack:
                                            error?.stack,
                                    },
                                    "❌ Message handler crashed"
                                );
                            }
                        }
                    }

                    try {
                        databaseService
                            ?.saveActivity?.({
                                userId: id,
                                type: "whatsapp_message_batch",
                                title: "رسائل واتساب",
                                description:
                                    `استقبل Session ${id} ${messages?.length || 0} رسالة`,
                            });
                    } catch { }
                }
            );

            logger?.info?.(
                {
                    userId: id,
                    database:
                        databaseService?.getDatabaseInfo?.(),
                },
                `✅ Session ${id} socket initialized`
            );

            return newSock;

        } catch (error) {
            session.status = SESSION_STATUSES.ERROR;

            persistStatus(
                id,
                SESSION_STATUSES.ERROR
            );

            logger?.error?.(
                {
                    userId: id,
                    error:
                        error?.message ||
                        error,
                    stack:
                        error?.stack,
                },
                `❌ Failed to start WhatsApp session ${id}`
            );

            await cleanupSession(id);

            throw error;

        } finally {
            session.isStarting = false;
        }
    }

    // ------------------------------------
    // Stop Session
    // ------------------------------------

    async function stopSession(
        userId
    ) {
        const id =
            normalizeUserId(userId);

        const session =
            sessions.get(id);

        if (!session) {
            return;
        }

        clearReconnectTimer(id);

        session.isStarting = false;

        if (session.sock) {
            try {
                session.sock.end(
                    new Error(
                        "Session stopped"
                    )
                );
            } catch { }

            session.sock = null;
        }

        session.status = SESSION_STATUSES.DISCONNECTED;

        persistStatus(
            id,
            SESSION_STATUSES.DISCONNECTED
        );

        updateDatabaseDisconnectedAt(id);

        logger?.info?.(
            {
                userId: id,
            },
            `🛑 Session ${id} stopped`
        );
    }

    // ------------------------------------
    // Restart Session
    // ------------------------------------

    async function restartSession(
        userId
    ) {
        const id = normalizeUserId(userId);
        const session = createSession(id);

        // Full-cycle restart: the OLD socket is gone, a NEW socket + auth state
        // will be created by startSession. Bump instanceId so any late event
        // from the previous socket is ignored, and clear the logged-out flag
        // + cached pairing/QR state so the new cycle starts clean.
        session.instanceId = (session.instanceId || 0) + 1;
        session.isLoggedOut = false;
        session.status = SESSION_STATUSES.IDLE;
        session.latestQR = null;
        session.lastGeneratedQR = null;
        session.pairingCode = null;
        session.pairingError = null;
        session.phone = null;
        session.operation = null;
        session.hasEverConnected = false;

        await stopSession(userId);

        return startSession(userId);
    }

    // ------------------------------------
    // Logout Session
    // ------------------------------------

    async function logoutSession(
        userId
    ) {
        const id =
            normalizeUserId(userId);

        const session =
            createSession(id);

        // PERMANENT removal. Bump the instance id FIRST so any event still in
        // flight from the current (about-to-be-killed) socket — whose captured
        // socketInstanceId no longer matches — is ignored by the guarded
        // handlers instead of resurrecting the session state.
        session.instanceId = (session.instanceId || 0) + 1;

        session.isLoggedOut = true;
        session.status = SESSION_STATUSES.LOGGED_OUT;

        // Cancel any pending reconnect / pairing timers for this session.
        clearReconnectTimer(id);
        if (session.pairingTimeout) {
            clearTimeout(session.pairingTimeout);
            session.pairingTimeout = null;
        }

        // Wipe all cached pairing/QR state so the next start begins COMPLETELY
        // fresh (no stale QR / code / error leaking into the new number).
        session.latestQR = null;
        session.lastGeneratedQR = null;
        session.pairingCode = null;
        session.pairingError = null;
        session.phone = null;
        session.operation = null;
        session.hasEverConnected = false;

        persistStatus(
            id,
            SESSION_STATUSES.LOGGED_OUT
        );

        markDatabaseLoggedOut(id);

        await cleanupSession(id);

        logger?.info?.(
            {
                userId: id,
            },
            `🚪 Session ${id} logged out`
        );

        return true;
    }

    // ------------------------------------
    // Get Session
    // ------------------------------------

    function getSession(
        userId
    ) {
        const id =
            normalizeUserId(userId);

        return sessions.get(id) || null;
    }

    // ------------------------------------
    // Get All Sessions
    // ------------------------------------

    function getAllSessions() {
        return Array.from(
            sessions.values()
        );
    }

    // ------------------------------------
    // Has Session
    // ------------------------------------

    function hasSession(
        userId
    ) {
        const id =
            normalizeUserId(userId);

        return sessions.has(id);
    }

    // ------------------------------------
    // Is Connected
    // ------------------------------------

    function isConnected(
        userId
    ) {
        const id =
            normalizeUserId(userId);

        const session =
            sessions.get(id);

        return !!(
            session &&
            session.sock &&
            session.status === SESSION_STATUSES.CONNECTED
        );
    }

    // ------------------------------------
    // Session Status (snapshot)
    // ------------------------------------

    function getSessionStatus(
        userId
    ) {
        const id =
            normalizeUserId(userId);

        const session =
            sessions.get(id);

        if (!session) {
            return {
                userId: id,
                exists: false,
                status: SESSION_STATUSES.IDLE,
                connected: false,
                isLoggedOut: false,
                reconnectAttempts: 0,
            };
        }

        return {
            userId: id,
            exists: true,
            status: session.status,
            connected:
                session.status === SESSION_STATUSES.CONNECTED,
            isLoggedOut: session.isLoggedOut,
            reconnectAttempts: session.reconnectAttempts,
            lastConnectedAt:
                session.stats?.lastConnectedAt || null,
            lastDisconnectedAt:
                session.stats?.lastDisconnectedAt || null,
            // Real phone resolved by Baileys (NOT proof of connection).
            phone: session.phone || null,
            operation: session.operation || null,
            // If WhatsApp rejected the pairing (close during pairing with a
            // real error), surface the reason so the dashboard can tell the
            // user why instead of waiting forever.
            pairingError: session.pairingError || null,
        };
    }

    // ------------------------------------
    // Get QR (latest raw QR payload)
    // Used by the dashboard QR endpoint.
    // ------------------------------------

    function getQR(userId) {
        const id =
            normalizeUserId(userId);

        const session =
            sessions.get(id);

        // Return the live QR, falling back to the last generated one so the
        // dashboard never blanks out during the normal ~20s QR-ref rotation.
        return (
            session?.latestQR ||
            session?.lastGeneratedQR ||
            null
        );
    }

    // ------------------------------------
    // Get QR as a rendered PNG data-URL
    // ------------------------------------
    // The raw Baileys QR payload is just a text string (a `linked_devices#N@`
    // URI). Any standard QR encoder can render it — exactly like WhatsApp's
    // own web client does for its login QR. We render it server-side with the
    // `qrcode` library so the *browser* never needs a third-party QR JS lib
    // (the old dashboard relied on a CDN script that 404'd, so the QR never
    // rendered). The dashboard simply shows this as an <img>. This removes a
    // fragile external dependency and guarantees the QR renders offline.
    async function getQRDataURL(userId, opts = {}) {
        const payload = getQR(userId);
        if (!payload) return null;

        const width = opts.width || 240;
        const margin = opts.margin != null ? opts.margin : 1;

        // Prefer the dedicated data-URL renderer; fall back to the passed-in
        // `qrcode` if it happens to support toDataURL (defensive).
        const renderer =
            (qrcodeLib && typeof qrcodeLib.toDataURL === "function")
                ? qrcodeLib
                : (typeof qrcode?.toDataURL === "function" ? qrcode : null);

        if (!renderer) {
            logger?.error?.(
                { userId },
                "❌ No QR data-URL renderer available (qrcode lib missing)"
            );
            return null;
        }

        try {
            return await renderer.toDataURL(payload, {
                errorCorrectionLevel: "M",
                margin,
                width,
                color: { dark: "#000000", light: "#ffffff" },
            });
        } catch (e) {
            logger?.error?.(
                { userId, error: e?.message || e },
                "❌ Failed to render QR data-URL"
            );
            return null;
        }
    }

    // ------------------------------------
    // Get Pairing Code
    // ------------------------------------

    async function getPairingCode(userId, phone) {
        const id =
            normalizeUserId(userId);

        let session =
            sessions.get(id);

        if (!session) {
            session =
                createSession(id);
        }

        // Prevent concurrent operations
        if (session.operation) {
            throw new Error(
                "هناك عملية أخرى قيد التشغيل حالياً (" +
                    session.operation +
                    "). انتظر حتى تنتهي."
            );
        }

        // If already connected, return current info
        if (
            session.status ===
            SESSION_STATUSES.CONNECTED
        ) {
            return {
                pairingCode: null,
                phone: session.phone || null,
                status: "connected",
                message: "متصل بالفعل",
            };
        }

        // Validate & normalize phone number for Baileys.
        // Baileys builds the JID directly from this value, so it MUST be the
        // full international number WITHOUT "+", spaces, or leading "00".
        // We also handle common local formats the user may paste:
        //   - Egyptian local "01xxxxxxxxx"  -> "20xxxxxxxxxx"
        //   - "0020xxxxxxxxxx"              -> "20xxxxxxxxxx"
        //   - "+20 ..." / "20 ..."          -> digits only
        let cleanPhone = String(phone).replace(/[\s\-\+\(\)\.]/g, "");
        if (cleanPhone.startsWith("00")) {
            cleanPhone = cleanPhone.slice(2);
        }
        // Convert Egyptian local landline/mobile prefixes to intl format.
        if (/^0\d{9,10}$/.test(cleanPhone)) {
            cleanPhone = "20" + cleanPhone.slice(1);
        }

        if (!/^\d{8,15}$/.test(cleanPhone)) {
            throw new Error(
                "رقم الهاتف غير صالح. أدخل رقم واتساب الدولي كاملاً (مثال: 201093369464) بدون علامة +"
            );
        }

        session.phone = cleanPhone;

        // Clear any previous operation lock
        session.operation = "pairing";

        // Ensure socket exists. If the session is logged out (user previously
        // clicked "إلغاء الجلسة"), we must NOT reuse the old socket — we start
        // a brand-new socket + auth state from scratch. Clear the logged-out
        // flag (startSession refuses to run while it is set) and let startSession
        // build a fresh socket with a NEW instanceId, so no stale event from the
        // previous number can interfere with the new pairing.
        if (!session.sock || session.isLoggedOut) {
            if (session.isLoggedOut) {
                session.isLoggedOut = false;
                session.status = SESSION_STATUSES.IDLE;
                session.latestQR = null;
                session.lastGeneratedQR = null;
                session.pairingCode = null;
                session.pairingError = null;
                session.hasEverConnected = false;
                logger?.info?.(
                    { userId: id },
                    `🔄 Session ${id}: starting fresh socket after logout for pairing`
                );
            }
            try {
                await startSession(id);
            } catch (err) {
                session.operation = null;
                logger?.error?.(
                    { userId: id, error: err?.message },
                    "❌ Failed to start session for pairing"
                );
                throw new Error(
                    "فشل في بدء جلسة الواتساب: " +
                        (err?.message || String(err))
                );
            }
        }

        // Wait for socket to be ready (max 15 seconds)
        const sock = sessions.get(id)?.sock;
        if (!sock) {
            session.operation = null;
            throw new Error(
                "فشلت في إنشاء الاتصال — حاول مرة أخرى"
            );
        }

        // Socket is ready once it has begun connecting to WA servers.
        // startSession sets "starting"; Baileys then emits "connecting"/"qr".
        let ready = false;
        for (let i = 0; i < 30; i++) {
            await new Promise(r => setTimeout(r, 500));
            const s = sessions.get(id);
            if (s && ["starting", "connecting", "qr", "pairing", "connected"].includes(s.status)) {
                ready = true;
                break;
            }
        }

        if (!ready) {
            session.operation = null;
            throw new Error(
                "مهلة الاتصال — تأكد من اتصال الإنترنت وحاول مرة أخرى"
            );
        }

        try {
            dbgLog(id, "PAIRING_REQUEST_START", {
                inputPhone: String(phone),
                normalizedPhone: cleanPhone,
                phoneLen: cleanPhone.length,
                socketExists: !!sock,
                socketConnected: sock?.ws?.isOpen ?? null,
                socketState: sock?.state || null,
                currentStatus: session.status,
                isStarting: session.isStarting,
                authPath: session.authPath,
            });

            // Ensure the WebSocket is actually OPEN before requesting the
            // pairing code. Baileys only accepts link_code_companion_reg over
            // a live socket; calling requestPairingCode while the socket is
            // still handshaking (or mid QR-ref rotation) causes silent
            // failures. Wait up to ~10s for isOpen.
            let wsOpen = false;
            for (let i = 0; i < 20; i++) {
                if (sock && sock.ws && sock.ws.isOpen) {
                    wsOpen = true;
                    break;
                }
                await new Promise(r => setTimeout(r, 500));
            }
            if (!wsOpen) {
                dbgLog(id, "PAIRING_WS_NOT_OPEN", {
                    socketState: sock?.state || null,
                    isOpen: sock?.ws?.isOpen ?? null,
                });
                throw new Error(
                    "مهلة فتح اتصال واتساب — تأكد من اتصال الإنترنت وحاول مرة أخرى"
                );
            }

            const code =
                await sock.requestPairingCode(
                    cleanPhone
                );
            // Baileys returns the REAL pairing code: a String of exactly 8
            // characters (uppercase letters + digits), e.g. "P6XW3HEB".
            // Force it to a String so it can NEVER be coerced to a Number or
            // trimmed/truncated. The frontend displays it verbatim (LTR).
            const codeStr = String(code == null ? "" : code).trim();
            session.pairingCode = codeStr;
            session.status =
                SESSION_STATUSES.PAIRING;

            dbgLog(id, "PAIRING_CODE_GENERATED", {
                codeLen: codeStr.length,
                codeFormat: /^[A-Z0-9]{8}$/.test(codeStr),
                status: session.status,
                socketAlive: !!sock,
            });
            // Timestamp of the code issue — used by the pairing timeout
            // below so the user can request a fresh code instead of being
            // stuck forever.
            session.pairingStartedAt = Date.now();

            persistStatus(
                id,
                SESSION_STATUSES.PAIRING
            );

            logger?.info?.(
                { userId: id, phone: cleanPhone },
                `🔑 Pairing code generated for user ${id}`
            );

            // Persist the requested phone so the dashboard/DB always shows
            // which number this session is being linked to.
            updateDatabasePhone(id, cleanPhone);

            // Pairing timeout: if the phone never confirms (no "open" and
            // no terminal "close") within PAIRING_TIMEOUT_MS, release the
            // pairing state so the user can request a NEW code — WITHOUT
            // creating a duplicate socket/session. The existing socket (the
            // same one the code was requested on) stays alive.
            if (session.pairingTimeout) {
                clearTimeout(session.pairingTimeout);
                session.pairingTimeout = null;
            }
            session.pairingTimeout = setTimeout(() => {
                const cur = sessions.get(id);
                if (
                    cur &&
                    cur.status === SESSION_STATUSES.PAIRING &&
                    cur.sock
                ) {
                    logger?.warn?.(
                        { userId: id },
                        `⏱️ Session ${id} pairing code expired (no confirmation) — releasing state, same socket kept`
                    );
                    cur.pairingCode = null;
                    cur.pairingStartedAt = null;
                    cur.operation = null;
                    // Do NOT touch the socket. If Baileys reopened/closed as
                    // part of handshake, let it settle; otherwise it remains
                    // available for a fresh code request.
                    cur.status =
                        cur.sock && cur.isStarting
                            ? SESSION_STATUSES.STARTING
                            : SESSION_STATUSES.CONNECTING;
                    persistStatus(id, cur.status);
                }
            }, PAIRING_TIMEOUT_MS);

            session.operation = null;
            return {
                pairingCode: codeStr,
                phone: cleanPhone,
                status: "pairing",
                message: "أدخل هذا الكود في واتساب",
            };
        } catch (err) {
            dbgLog(id, "PAIRING_REQUEST_FAILED", {
                errorMsg: err?.message || String(err),
                statusCode: err?.output?.statusCode ?? null,
                baileysData: err?.output?.data
                    ? JSON.stringify(err.output.data).slice(0, 300)
                    : null,
            });
            session.operation = null;
            session.pairingCode = null;
            session.status =
                SESSION_STATUSES.ERROR;
            persistStatus(
                id,
                SESSION_STATUSES.ERROR
            );
            logger?.error?.(
                { userId: id, error: err?.message },
                "❌ Pairing code request failed"
            );
            const baileysMsg = String(err?.message || err || "");
            // Translate the most common Baileys/WhatsApp rejection reasons
            // into a clear Arabic message so the user knows what to do.
            let friendly =
                "تعذر إرسال كود الربط إلى واتساب.";
            if (
                /jid|invalid|phone|number|not.*registered|not.*on.*whatsapp/i.test(
                    baileysMsg
                )
            ) {
                friendly =
                    "واتساب رفض الرقم — تأكد أن الرقم مسجّل على واتساب بهذا الجهاز وبصيغة دولية كاملة (مثال: 201093369464).";
            } else if (
                /timeout|timed out|rate|limit|too many|throttl/i.test(
                    baileysMsg
                )
            ) {
                friendly =
                    "واتساب يرفض الطلبات مؤقتاً بسبب تكرارها — انتظر من 30 دقيقة إلى ساعة ثم اطلب كوداً جديداً.";
            }
            logger?.error?.(
                { userId: id, baileysMsg },
                "❌ Pairing code request failed"
            );
            throw new Error(friendly + " (" + baileysMsg + ")");
        }
    }

    // ------------------------------------
    // Init All Active Sessions
    // (read whatsapp_sessions where status != logged_out)
    // ------------------------------------

    async function initAllActiveSessions() {
        let rows = [];

        if (
            databaseService &&
            typeof databaseService.getAllSessions === "function"
        ) {
            try {
                rows =
                    await databaseService.getAllSessions() ||
                    [];
            } catch (error) {
                logger?.error?.(
                    {
                        error:
                            error?.message ||
                            error,
                    },
                    "❌ Failed to load sessions from database"
                );
            }
        }

        const activeRows = rows.filter(
            row =>
                row &&
                row.user_id &&
                String(row.status || "").toLowerCase() !==
                SESSION_STATUSES.LOGGED_OUT
        );

        for (const row of activeRows) {
            const id =
                normalizeUserId(
                    row.user_id
                );

            createSession(id);

            // Start in background; isolated failures don't block others.
            startSession(id)
                .catch(error => {
                    logger?.error?.(
                        {
                            userId: id,
                            error:
                                error?.message ||
                                error,
                        },
                        `❌ Failed to auto-start session ${id}`
                    );
                });
        }

        return {
            total: rows.length,
            active: activeRows.length,
        };
    }

    // ------------------------------------
    // Public API
    // ------------------------------------

    // ------------------------------------
    // Get Reconnect Delay (exponential backoff)
    // ------------------------------------

    function getReconnectDelay(
        attempt
    ) {
        const safeAttempt =
            Math.max(
                0,
                Math.floor(
                    Number(attempt) || 0
                )
            );

        return (
            RECONNECT_BACKOFF[
            Math.min(
                safeAttempt,
                RECONNECT_BACKOFF.length - 1
            )
            ] ||
            MAX_RECONNECT_MS
        );
    }

    // ------------------------------------
    // Get Session Statuses
    // ------------------------------------

    function getSessionStatuses() {
        return Object.values(
            SESSION_STATUSES
        );
    }

    return {
        createSession,
        startSession,
        stopSession,
        restartSession,
        logoutSession,
        getSession,
        getAllSessions,
        hasSession,
        isConnected,
        scheduleReconnect,
        cleanupSession,
        getSessionStatus,
        getQR,
        getQRDataURL,
        getPairingCode,
        getReconnectDelay,
        getSessionStatuses,
        initAllActiveSessions,
        getSessionsRoot,
        getSessionAuthPath,
        normalizeUserId,
        SESSION_STATUSES,
        events,
    };
}

module.exports = {
    createSessionManager,
    SESSION_STATUSES,
    normalizeUserId,
    getSessionsRoot,
    getSessionAuthPath,
    DEFAULT_RECONNECT_BASE_MS,
    MAX_RECONNECT_MS,
    RECONNECT_BACKOFF,
};