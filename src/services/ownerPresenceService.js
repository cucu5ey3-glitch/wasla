const OWNER_ACTIVE_TTL_MS = 1000 * 60; // دقيقة واحدة

function createOwnerPresenceService({ ownerNumber, logger }) {
    // Map: userId -> Map(chatId -> expiresAt)
    const activeChatsByUser = new Map();

    function getChatsForUser(userId) {
        const normalizedUserId = String(userId ?? 1);

        if (!activeChatsByUser.has(normalizedUserId)) {
            activeChatsByUser.set(normalizedUserId, new Map());
        }

        return activeChatsByUser.get(normalizedUserId);
    }

    function setOwnerActive(userId, chatId) {
        if (!chatId) return;

        const chats = getChatsForUser(userId);

        const expiresAt = Date.now() + OWNER_ACTIVE_TTL_MS;

        chats.set(chatId, expiresAt);

        logger.info(
            {
                userId,
                chatId,
                ownerNumber,
                expiresAt,
            },
            "👤 Owner active - bot paused for this chat"
        );
    }

    function isOwnerActive(userId, chatId) {
        if (!chatId) return false;

        const chats = getChatsForUser(userId);

        const expiresAt = chats.get(chatId);

        if (!expiresAt) {
            return false;
        }

        // لسه المالك نشط
        if (Date.now() < expiresAt) {
            return true;
        }

        // الدقيقة خلصت
        chats.delete(chatId);

        logger.info(
            { userId, chatId },
            "🟢 Owner inactive - bot can reply again"
        );

        return false;
    }

    function cleanExpired() {
        const now = Date.now();

        for (const [userId, chats] of activeChatsByUser.entries()) {
            for (const [chatId, expiresAt] of chats.entries()) {
                if (expiresAt <= now) {
                    chats.delete(chatId);
                }
            }

            if (chats.size === 0) {
                activeChatsByUser.delete(userId);
            }
        }
    }

    // تنظيف كل 10 ثواني
    const cleanupInterval = setInterval(cleanExpired, 10000);

    // لا يمنع Node.js من الإغلاق
    if (cleanupInterval.unref) {
        cleanupInterval.unref();
    }

    function getActiveChats(userId) {
        const chats = getChatsForUser(userId);
        return Array.from(chats.keys());
    }

    function clearOwnerActive(userId, chatId) {
        if (!chatId) return;
        const chats = getChatsForUser(userId);
        const removed = chats.delete(chatId);
        if (removed) {
            logger.info({ userId, chatId }, "🟢 Owner active cleared — bot can reply again");
        }
    }

    return {
        setOwnerActive,
        isOwnerActive,
        getActiveChats,
        clearOwnerActive,
        cleanExpired,
    };
}

module.exports = {
    createOwnerPresenceService,
};