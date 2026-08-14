const MESSAGE_TYPES = {
    TEXT: "text",
    IMAGE: "image",
    AUDIO: "audio",
    VOICE: "voice",
    DOCUMENT: "document",
    STICKER: "sticker",
    VIDEO: "video",
};

// ========================================
// Events
// ========================================

const EVENTS = {
    MESSAGE_RECEIVED: "message.received",
    MESSAGE_PROCESSED: "message.processed",
    AI_RESPONSE_READY: "ai.response.ready",
    ERROR_OCCURRED: "error.occurred",

    ADMIN_COMMAND:
        "admin.command",

    BOT_STATE_CHANGED:
        "bot.state.changed",

    MEMORY_CLEARED:
        "memory.cleared",

    USER_BANNED:
        "user.banned",

    USER_UNBANNED:
        "user.unbanned",
};

// ========================================
// Normal Commands
// ========================================

const COMMANDS = {
    HELP: "/help",
    RESET: "/reset",
    HISTORY: "/history",
    PING: "/ping",
    MENU: "/menu",
    ID: "/id",
    ABOUT: "/about",
};

// ========================================
// Admin Commands
// ========================================

const ADMIN_COMMANDS = {
    ROOT: "/admin",

    HELP: "/admin help",
    STATUS: "/admin status",

    ON: "/admin on",
    OFF: "/admin off",

    AI_ON: "/admin ai on",
    AI_OFF: "/admin ai off",
    AI_MODEL: "/admin model",
    AI_RESET: "/admin reset",

    USERS: "/admin users",
    USER: "/admin user",

    BAN: "/admin ban",
    UNBAN: "/admin unban",

    MEMORY: "/admin memory",
    CLEAR_MEMORY: "/admin clear-memory",

    BROADCAST: "/admin broadcast",
    ANNOUNCE: "/admin announce",

    STATS: "/admin stats",

    LOGS: "/admin logs",
    UPTIME: "/admin uptime",
    RESTART: "/admin restart",
};

// ========================================
// Admin Roles
// ========================================

const ADMIN_ROLES = {
    OWNER: "owner",
    ADMIN: "admin",
};

// ========================================
// Environment Keys
// ========================================

const ENV_KEYS = {

    // ==============================
    // NaraRouter
    // ==============================

    NARA_API_KEY:
        "NARA_API_KEY",

    // ==============================
    // Bot
    // ==============================

    BOT_NAME:
        "BOT_NAME",

    // ==============================
    // AI
    // ==============================

    AI_MODEL:
        "AI_MODEL",

    AI_TEMPERATURE:
        "AI_TEMPERATURE",

    AI_MAX_TOKENS:
        "AI_MAX_TOKENS",

    AI_RETRY_ATTEMPTS:
        "AI_RETRY_ATTEMPTS",

    // ==============================
    // Owner / Admin
    // ==============================

    OWNER_NUMBER:
        "OWNER_NUMBER",

    ADMIN_NUMBER:
        "ADMIN_NUMBER",

    // ==============================
    // Memory
    // ==============================

    MEMORY_LIMIT:
        "MEMORY_LIMIT",

    // ==============================
    // Server
    // ==============================

    PORT:
        "PORT",

    // ==============================
    // Database
    // ==============================

    SQLITE_FILE:
        "SQLITE_FILE",
};

// ========================================
// Response Templates
// ========================================

const RESPONSE_TEMPLATES = {

    GENERIC_ERROR:
        "حدث خطأ أثناء الاتصال بالذكاء الاصطناعي.",

    ADMIN_ACCESS_DENIED:
        "🚫 الأمر ده متاح للـOwner / Admin فقط.",

    ADMIN_UNKNOWN_COMMAND:
        "❌ الأمر غير معروف.\n\nاكتب:\n/admin help",

    BOT_ENABLED:
        "🟢 تم تشغيل البوت بنجاح.",

    BOT_DISABLED:
        "🔴 تم إيقاف البوت بنجاح.",

    MEMORY_CLEARED:
        "🧹 تم مسح الذاكرة بنجاح.",

    USER_NOT_FOUND:
        "❌ المستخدم غير موجود.",

    INVALID_NUMBER:
        "❌ رقم الهاتف غير صحيح.",

    USER_BANNED:
        "🚫 تم حظر المستخدم.",

    USER_UNBANNED:
        "✅ تم إلغاء حظر المستخدم.",
};

// ========================================
// Admin Menu Sections
// ========================================

const ADMIN_MENU_SECTIONS = {
    STATUS: "status",
    AI: "ai",
    USERS: "users",
    MEMORY: "memory",
    MESSAGES: "messages",
    STATS: "stats",
    SYSTEM: "system",
};

// ========================================
// Export
// ========================================

module.exports = {
    MESSAGE_TYPES,
    EVENTS,
    COMMANDS,
    ADMIN_COMMANDS,
    ADMIN_ROLES,
    ENV_KEYS,
    RESPONSE_TEMPLATES,
    ADMIN_MENU_SECTIONS,
};