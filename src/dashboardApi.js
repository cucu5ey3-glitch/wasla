const express = require("express");
const http = require("http");

function startDashboardApi({ sessionManager, botStateService, databaseService, memoryService, aiService, logger, port = 3001 }) {
    const app = express();

    app.use(express.json());
    app.use((req, res, next) => {
        res.setHeader("Access-Control-Allow-Origin", "*");
        res.setHeader("Access-Control-Allow-Methods", "GET, POST, PUT, DELETE, OPTIONS");
        res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization, x-user-id");
        if (req.method === "OPTIONS") return res.sendStatus(204);
        next();
    });

    function authenticateUser(req, res, next) {
        let userId = req.headers["x-user-id"];
        const authHeader = req.headers.authorization;
        if (authHeader && authHeader.startsWith("Bearer ")) {
            const token = authHeader.substring(7);
            if (token && token.startsWith("user_")) userId = token.replace("user_", "");
            else if (token) userId = token;
        }

        const numericUserId = Number(userId) || 1;
        let user = databaseService.getAppUserById(numericUserId);

        if (!user) {
            if (databaseService.getAppUsersCount() === 0) {
                databaseService.createAppUser({ name: "مستخدم رئيسي", email: "admin@example.com", role: "admin" });
            }
            user = databaseService.getAppUserById(1) || { id: 1, name: "Default User", role: "user" };
        }

        req.user = user;
        next();
    }

    // Auth Routes
    app.post("/api/auth/register", (req, res) => {
        try {
            const { name, email, password, role = "user" } = req.body;
            if (!name || !email) return res.status(400).json({ success: false, message: "اسم المستخدم والبريد المطلوبين" });
            if (databaseService.getAppUserByEmail(email)) return res.status(400).json({ success: false, message: "البريد مستخدم بالفعل" });

            const newUserId = databaseService.createAppUser({ name, email, passwordHash: password || "", role });
            return res.json({ success: true, user: databaseService.getAppUserById(newUserId), token: `user_${newUserId}` });
        } catch (error) {
            return res.status(500).json({ success: false, message: error?.message || "خطأ في التسجيل" });
        }
    });

    app.post("/api/auth/login", (req, res) => {
        try {
            const { email } = req.body;
            if (!email) return res.status(400).json({ success: false, message: "البريد مطلوب" });
            const user = databaseService.getAppUserByEmail(email);
            if (!user) return res.status(404).json({ success: false, message: "المستخدم غير موجود" });
            return res.json({ success: true, user: { id: user.id, name: user.name, email: user.email, role: user.role }, token: `user_${user.id}` });
        } catch (error) {
            return res.status(500).json({ success: false, message: error?.message || "خطأ في تسجيل الدخول" });
        }
    });

    // Pairing Routes
    app.post("/api/pair", authenticateUser, async (req, res) => {
        try {
            const userId = req.user.id;
            const { phone } = req.body;
            if (!phone) return res.status(400).json({ success: false, message: "رقم الواتساب مطلوب" });

            const result = await sessionManager.requestPairingCode(userId, phone);
            return res.json(result);
        } catch (error) {
            return res.status(500).json({ success: false, status: "error", message: error?.message || "فشل طلب كود الاقتران" });
        }
    });

    app.get("/api/pair/status", authenticateUser, (req, res) => {
        try {
            return res.json(sessionManager.getPairingStatus(req.user.id));
        } catch (error) {
            return res.status(500).json({ success: false, message: error?.message || "فشل جلب حالة الاقتران" });
        }
    });

    // Logout & Session Controls
    app.post("/api/logout", authenticateUser, async (req, res) => {
        try {
            await sessionManager.logoutSession(req.user.id);
            return res.json({ success: true, message: "تم تسجيل خروج جلسة الواتساب بنجاح" });
        } catch (error) {
            return res.status(500).json({ success: false, message: error?.message || "فشل تسجيل الخروج" });
        }
    });

    app.post("/api/session/logout", authenticateUser, async (req, res) => {
        try {
            await sessionManager.logoutSession(req.user.id);
            return res.json({ success: true, message: "تم تسجيل خروج جلسة الواتساب بنجاح" });
        } catch (error) {
            return res.status(500).json({ success: false, message: error?.message || "فشل تسجيل الخروج" });
        }
    });

    app.post("/api/session/restart", authenticateUser, async (req, res) => {
        try {
            await sessionManager.restartSession(req.user.id);
            return res.json({ success: true, message: "تم إعادة تشغيل الجلسة بنجاح" });
        } catch (error) {
            return res.status(500).json({ success: false, message: error?.message || "فشل إعادة التشغيل" });
        }
    });

    // User Dashboard APIs
    app.get("/api/status", authenticateUser, (req, res) => {
        const userId = req.user.id;
        const session = sessionManager.getSession(userId);
        const botState = botStateService ? botStateService.getState(userId) : { enabled: true, aiEnabled: true };

        return res.json({
            success: true,
            bot: { enabled: botState.enabled, connected: session?.connected || false, starting: session?.isStarting || false, loggedOut: session?.isLoggedOut || false },
            whatsapp: { connected: session?.connected || false, phone: session?.phone || "" },
            ai: { enabled: botState.aiEnabled, model: process.env.AI_MODEL || "Nara / OpenAI" },
            stats: {
                messagesReceived: databaseService.getIncomingMessageCount(userId),
                aiReplies: databaseService.getOutgoingMessageCount(userId),
                users: databaseService.getUserCount(userId),
            },
        });
    });

    app.post("/api/bot/toggle", authenticateUser, (req, res) => {
        const userId = req.user.id;
        const { enabled } = req.body;
        const isEnabled = typeof enabled === "boolean" ? enabled : !botStateService.isEnabled(userId);
        botStateService.setEnabled(userId, isEnabled);
        return res.json({ success: true, enabled: isEnabled, message: isEnabled ? "تم تشغيل البوت" : "تم إيقاف البوت" });
    });

    app.post("/api/ai/toggle", authenticateUser, (req, res) => {
        const userId = req.user.id;
        const { enabled } = req.body;
        const isEnabled = typeof enabled === "boolean" ? enabled : !botStateService.isAIEnabled(userId);
        botStateService.setAIEnabled(userId, isEnabled);
        return res.json({ success: true, aiEnabled: isEnabled, message: isEnabled ? "تم تشغيل الذكاء الاصطناعي" : "تم إيقاف الذكاء الاصطناعي" });
    });

    app.get("/api/messages", authenticateUser, (req, res) => {
        const userId = req.user.id;
        const limit = Number(req.query.limit) || 100;
        const jid = req.query.jid;
        const messages = jid ? databaseService.getMessagesByJid(userId, jid, limit) : databaseService.getMessages(userId, limit);
        return res.json({ success: true, messages });
    });

    app.get("/api/users", authenticateUser, (req, res) => {
        const userId = req.user.id;
        const limit = Number(req.query.limit) || 500;
        return res.json({ success: true, contacts: databaseService.getUsers(userId, limit) });
    });

    app.get("/api/activities", authenticateUser, (req, res) => {
        const userId = req.user.id;
        const limit = Number(req.query.limit) || 50;
        return res.json({ success: true, activities: databaseService.getActivities(userId, limit) });
    });

    app.get("/api/stats", authenticateUser, (req, res) => {
        const userId = req.user.id;
        return res.json({
            success: true,
            stats: {
                messageCount: databaseService.getMessageCount(userId),
                incomingCount: databaseService.getIncomingMessageCount(userId),
                outgoingCount: databaseService.getOutgoingMessageCount(userId),
                contactCount: databaseService.getUserCount(userId),
                blockedCount: databaseService.getBlockedUserCount(userId),
            },
        });
    });

    // Admin APIs
    function requireAdmin(req, res, next) {
        if (req.user?.role !== "admin") return res.status(403).json({ success: false, message: "🚫 خاص بـ Admin المنصة فقط" });
        next();
    }

    app.get("/api/admin/stats", authenticateUser, requireAdmin, (req, res) => {
        const allSessions = sessionManager.getAllSessions();
        return res.json({
            success: true,
            stats: {
                totalUsers: databaseService.getAppUsersCount(),
                totalSessions: allSessions.length,
                connectedSessions: allSessions.filter((s) => s.connected).length,
                offlineSessions: allSessions.filter((s) => !s.connected).length,
                totalMessages: databaseService.getMessageCount(),
            },
        });
    });

    app.get("/api/admin/overview", authenticateUser, requireAdmin, (req, res) => {
        const allSessions = sessionManager.getAllSessions();
        return res.json({
            success: true,
            overview: {
                totalUsers: databaseService.getAppUsersCount(),
                totalSessions: allSessions.length,
                connectedSessions: allSessions.filter((s) => s.connected).length,
                offlineSessions: allSessions.filter((s) => !s.connected).length,
                totalMessages: databaseService.getMessageCount(),
            },
        });
    });

    app.get("/api/admin/sessions", authenticateUser, requireAdmin, (req, res) => {
        return res.json({ success: true, sessions: sessionManager.getAllSessions() });
    });

    app.get("/api/admin/users", authenticateUser, requireAdmin, (req, res) => {
        return res.json({ success: true, users: databaseService.getAllAppUsers() });
    });

    const server = http.createServer(app);
    server.listen(port, () => {
        if (logger) logger.info({ port }, "🌐 Multi-Tenant Dashboard API running");
    });

    return server;
}

module.exports = { startDashboardApi };