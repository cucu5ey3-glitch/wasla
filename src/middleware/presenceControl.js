function createPresenceControl({ botStateService, ownerPresenceService, databaseService, logger }) {
    // Single source of truth for the enabled flag is the DB-backed
    // bot_settings table, so changes apply in real time (no restart).
    // botStateService (in-memory) is kept in sync but the DB wins.
    function isBotEnabled(userId) {
        try {
            if (databaseService && typeof databaseService.getBotSettings === "function") {
                const s = databaseService.getBotSettings(userId);
                if (s && typeof s.enabled === "boolean") return s.enabled;
            }
        } catch (e) { /* fall through to in-memory state */ }
        try {
            if (botStateService && typeof botStateService.isEnabled === "function") {
                return botStateService.isEnabled(userId);
            }
        } catch (e) { /* ignore */ }
        return true;
    }

    function handleCommand(userId, text, jid) {
        if (!text) return null;
        const value = text.trim().toLowerCase();
        if (value === "/bot on") {
            if (botStateService && typeof botStateService.setEnabled === "function") {
                botStateService.setEnabled(userId, true);
            }
            try {
                if (databaseService && typeof databaseService.updateBotSettings === "function") {
                    const s = databaseService.updateBotSettings(userId, { enabled: true });
                    if (botStateService && typeof botStateService.syncFromDb === "function") {
                        botStateService.syncFromDb(userId, s);
                    }
                }
            } catch (e) { /* ignore */ }
            return "🟢 الردود تعمل الآن.";
        }
        if (value === "/bot off") {
            if (botStateService && typeof botStateService.setEnabled === "function") {
                botStateService.setEnabled(userId, false);
            }
            try {
                if (databaseService && typeof databaseService.updateBotSettings === "function") {
                    databaseService.updateBotSettings(userId, { enabled: false });
                }
            } catch (e) { /* ignore */ }
            return "🔴 تم إيقاف الردود الآن.";
        }
        return null;
    }

    function shouldSkipReply(userId, msg) {
        if (!msg) return true;
        const remoteJid = msg.key?.remoteJid;
        // ignore own messages even when enabled (anti-loop)
        if (msg.key?.fromMe) return true;
        if (!isBotEnabled(userId)) {
            if (logger) logger.info({ userId, jid: remoteJid }, "🔴 Bot is disabled for user");
            return true;
        }
        if (ownerPresenceService && ownerPresenceService.isOwnerActive(userId, remoteJid)) {
            return true;
        }
        return false;
    }

    function registerOwnerActivity(userId, sock) { return true; }

    function clearOwnerActivity(userId, jid) {
        if (ownerPresenceService && typeof ownerPresenceService.clearOwnerActive === 'function') {
            ownerPresenceService.clearOwnerActive(userId, jid);
        }
    }

    return { handleCommand, shouldSkipReply, registerOwnerActivity, clearOwnerActivity };
}

module.exports = { createPresenceControl };