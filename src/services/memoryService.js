function createMemoryService({ limit = 20, logger }) {
    const history = new Map();

    function getMemoryKey(arg1, arg2) {
        if (!arg1) return "";
        if (arg2) return `${String(arg1).trim()}:${String(arg2).trim()}`;
        return String(arg1).trim();
    }

    function addMessage(arg1, arg2, arg3) {
        let memoryKey = arg3 !== undefined ? getMemoryKey(arg1, arg2) : getMemoryKey(arg1);
        let message = arg3 !== undefined ? arg3 : arg2;
        if (!memoryKey || !message) return;

        const userHistory = history.get(memoryKey) || [];
        const newMessage = { timestamp: Date.now(), ...message };
        history.set(memoryKey, [...userHistory, newMessage].slice(-limit));
    }

    function getConversation(arg1, arg2) {
        const memoryKey = getMemoryKey(arg1, arg2);
        if (!memoryKey) return [];
        return history.get(memoryKey) || [];
    }

    function clearConversation(arg1, arg2) {
        const memoryKey = getMemoryKey(arg1, arg2);
        if (!memoryKey) return false;
        const existed = history.has(memoryKey);
        history.delete(memoryKey);
        return existed;
    }

    function clearUserMemory(userId) {
        if (!userId) return 0;
        const prefix = `${String(userId).trim()}:`;
        let count = 0;
        for (const key of history.keys()) {
            if (key.startsWith(prefix)) { history.delete(key); count++; }
        }
        return count;
    }

    function clearAll() {
        const count = history.size;
        history.clear();
        return count;
    }

    return {
        getMemoryKey, addMessage, getConversation, clearConversation, clearUserMemory, clearAll, reset: clearAll,
        getUserCount: () => history.size,
        getMessageCount: (a, b) => getConversation(a, b).length,
        hasUser: (a, b) => history.has(getMemoryKey(a, b)),
        getUsers: () => Array.from(history.keys()),
        getUserInfo: (a, b) => {
            const memoryKey = getMemoryKey(a, b);
            if (!memoryKey) return null;
            const messages = history.get(memoryKey);
            if (!messages) return null;
            return { memoryKey, messageCount: messages.length, firstMessage: messages[0] || null, lastMessage: messages[messages.length - 1] || null, messages };
        },
        getUsersInfo: () => {
            const users = [];
            for (const key of history.keys()) {
                const info = getUserInfo(key);
                if (info) users.push(info);
            }
            return users;
        },
        getStats: () => {
            let totalMessages = 0, usersWithMessages = 0, oldestMessage = null, newestMessage = null;
            for (const [memoryKey, messages] of history.entries()) {
                totalMessages += messages.length;
                if (messages.length > 0) {
                    usersWithMessages++;
                    const first = messages[0], last = messages[messages.length - 1];
                    if (!oldestMessage || first.timestamp < oldestMessage.timestamp) oldestMessage = { memoryKey, ...first };
                    if (!newestMessage || last.timestamp > newestMessage.timestamp) newestMessage = { memoryKey, ...last };
                }
            }
            return { users: history.size, usersWithMessages, messages: totalMessages, limit, oldestMessage, newestMessage };
        },
    };
}

module.exports = { createMemoryService };