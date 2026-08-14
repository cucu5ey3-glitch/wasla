const { EVENTS, RESPONSE_TEMPLATES } = require("../constants");
const eventBus = require("../utils/eventBus");
const logger = require("../utils/logger");

function extractText(msg) {
    return (
        msg?.message?.conversation ||
        msg?.message?.extendedTextMessage?.text ||
        msg?.message?.imageMessage?.caption ||
        msg?.message?.videoMessage?.caption ||
        msg?.message?.documentMessage?.caption ||
        ""
    ).trim();
}

function getMessageType(msg) {
    const message = msg?.message;
    if (!message) return null;
    if (message.imageMessage) return "image";
    if (message.stickerMessage) return "sticker";
    if (message.audioMessage) return message.audioMessage.ptt ? "voice" : "audio";
    if (message.videoMessage) return "video";
    if (message.documentMessage) return "document";
    if (message.conversation || message.extendedTextMessage) return "text";
    return null;
}

function getDatabaseContent(msg, type, text) {
    if (text) return text;
    switch (type) {
        case "image": return "[صورة]";
        case "sticker": return "[ملصق]";
        case "voice": return "[رسالة صوتية]";
        case "audio": return "[ملف صوتي]";
        case "video": return "[فيديو]";
        case "document": return "[مستند]";
        default: return `[${type || "unknown"}]`;
    }
}

function getPhoneFromJid(jid) {
    if (!jid) return "";
    return String(jid).split("@")[0].split(":")[0].replace(/\D/g, "");
}

function getUserName(msg) {
    const name = msg?.pushName || msg?.verifiedBizName || msg?.message?.pushName || "";
    return String(name).trim() || "مستخدم";
}

function isIncomingMessageValid(msg) {
    if (!msg || !msg.message) return false;
    if (msg.key?.fromMe) return false;
    const jid = msg?.key?.remoteJid;
    if (!jid) return false;
    if (jid.endsWith("@broadcast")) return false;
    return Boolean(getMessageType(msg));
}

function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }
function formatAiResponse(text) {
    if (typeof text !== "string") return RESPONSE_TEMPLATES.GENERIC_ERROR;
    return text.trim() || RESPONSE_TEMPLATES.GENERIC_ERROR;
}

function saveDatabaseMessage(databaseService, data) {
    if (!databaseService || typeof databaseService.saveMessage !== "function") return null;
    try { return databaseService.saveMessage(data); } catch { return null; }
}

function saveDatabaseActivity(databaseService, data) {
    if (!databaseService || typeof databaseService.saveActivity !== "function") return null;
    try { return databaseService.saveActivity(data); } catch { return null; }
}

function registerUser(databaseService, { userId = 1, jid, name, phone, message }) {
    if (!databaseService || typeof databaseService.registerUserMessage !== "function") return null;
    try { return databaseService.registerUserMessage({ userId, jid, name, phone, message }); } catch { return null; }
}

function createMessageHandler({ aiService, memoryService, presenceControl, databaseService }) {
    async function handleMessage(msg, sock, session = null) {
        const userId = session?.userId || 1;
        const sessionId = session?.id || 0;

        if (!isIncomingMessageValid(msg) || !sock) return;

        const jid = msg.key.remoteJid;
        const messageId = msg.key?.id || null;
        const text = extractText(msg);
        const originalType = getMessageType(msg);
        const userContent = getDatabaseContent(msg, originalType, text);
        const phone = getPhoneFromJid(jid);
        const userName = getUserName(msg);
        const memoryKey = `${userId}:${jid}`;

        // Bot Settings Check
        const botSettings = databaseService.getBotSettings ? databaseService.getBotSettings(userId) : null;
        if (botSettings && !botSettings.enabled) {
            saveDatabaseActivity(databaseService, { userId, type: "message_skipped", title: "⏸️ Bot معطل", jid });
            return;
        }

        const isGroup = jid.endsWith('@g.us');
        const isPrivate = !isGroup;

        if (botSettings) {
            if (isPrivate && !botSettings.reply_private) return;
            if (isGroup && !botSettings.reply_groups) return;
            if (isGroup && botSettings.group_mode === 'allowed' && !botSettings.allowed_groups.includes(jid)) return;
            if (isGroup && botSettings.group_mode === 'blocked' && botSettings.blocked_groups.includes(jid)) return;
            if (botSettings.blocked_users.includes(jid)) return;
            if (botSettings.ignore_keywords.length > 0 && text) {
                const textLower = text.toLowerCase();
                if (botSettings.ignore_keywords.some(kw => textLower.includes(kw.toLowerCase()))) return;
            }
            if (botSettings.trigger_keywords.length > 0 && text) {
                const textLower = text.toLowerCase();
                if (!botSettings.trigger_keywords.some(kw => textLower.includes(kw.toLowerCase()))) return;
            }
        }

        registerUser(databaseService, { userId, jid, phone, name: userName, message: userContent });
        saveDatabaseMessage(databaseService, { userId, sessionId, messageId, jid, direction: "incoming", type: originalType, content: userContent });
        saveDatabaseActivity(databaseService, { userId, type: "message_received", title: "📩 رسالة جديدة", description: `${userName} (${phone})\n${userContent}`, jid });

        if (text) {
            try {
                const commandResponse = presenceControl.handleCommand(userId, text, jid);
                if (typeof commandResponse === "string" && commandResponse.trim()) {
                    const responseText = commandResponse.trim();
                    await sock.sendMessage(jid, { text: responseText });
                    saveDatabaseMessage(databaseService, { userId, sessionId, messageId: null, jid, direction: "outgoing", type: "text", content: responseText });
                    saveDatabaseActivity(databaseService, { userId, type: "bot_reply", title: "🤖 Bot رد على أمر", description: responseText, jid });
                    return;
                }
            } catch { }
        }

        if (presenceControl.shouldSkipReply(userId, msg)) {
            saveDatabaseActivity(databaseService, { userId, type: "message_skipped", title: "⏸️ Bot skipped message", description: userContent, jid });
            return;
        }

        try {
            if (botSettings && botSettings.reply_delay > 0) {
                await sleep(botSettings.reply_delay);
            }

            if (originalType === "voice" || originalType === "audio") {
                await sock.sendPresenceUpdate("recording", jid);
            } else {
                await sock.sendPresenceUpdate("composing", jid);
            }

            const aiResponse = await aiService.askAI({ text, type: originalType, message: msg.message }, memoryKey, sock);
            const formatted = formatAiResponse(aiResponse);

            if (memoryService && typeof memoryService.addMessage === "function") {
                memoryService.addMessage(userId, jid, { role: "user", content: userContent });
            }

            await sleep(500);

            if (presenceControl.shouldSkipReply(userId, msg)) {
                try { await sock.sendPresenceUpdate("paused", jid); } catch { }
                return;
            }

            if (memoryService && typeof memoryService.addMessage === "function") {
                memoryService.addMessage(userId, jid, { role: "assistant", content: formatted });
            }

            saveDatabaseMessage(databaseService, { userId, sessionId, messageId: null, jid, direction: "outgoing", type: "text", content: formatted });
            saveDatabaseActivity(databaseService, { userId, type: "ai_reply", title: "🧠 AI رد", description: formatted, jid });

            await sock.sendMessage(jid, { text: formatted });
        } catch (error) {
            logger.error({ userId, jid, error: error?.message || error }, "❌ Error handling message step");
            saveDatabaseActivity(databaseService, { userId, type: "reply_failed", title: "❌ فشل الرد", description: error?.message || "خطأ", jid });
        }
    }

    return { handleMessage };
}

module.exports = { createMessageHandler };