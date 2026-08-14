const path = require("path");
const dotenv = require("dotenv");
const Joi = require("joi");
const { ENV_KEYS } = require("../constants");

// ========================================
// Load .env
// ========================================

const envPath =
    process.env.DOTENV_PATH ||
    path.join(
        process.cwd(),
        ".env"
    );

dotenv.config({
    path: envPath,
});

// ========================================
// Environment Schema
// ========================================

const envSchema = Joi.object({

    // ======================================
    // NaraRouter
    // ======================================

    NARA_API_KEY: Joi.string()
        .trim()
        .required(),

    // ======================================
    // ElevenLabs
    // ======================================

    ELEVENLABS_API_KEY: Joi.string()
        .trim()
        .required(),

    ELEVENLABS_VOICE_ID: Joi.string()
        .trim()
        .required(),

    ELEVENLABS_MODEL: Joi.string()
        .trim()
        .default(
            "eleven_multilingual_v2"
        ),

    // ======================================
    // Bot
    // ======================================

    [ENV_KEYS.BOT_NAME]: Joi.string()
        .trim()
        .default("عبداللهBot"),

    [ENV_KEYS.AI_MODEL]: Joi.string()
        .trim()
        .default("agnes-2.0-flash"),

    [ENV_KEYS.AI_TEMPERATURE]: Joi.number()
        .min(0)
        .max(1)
        .default(0.7),

    [ENV_KEYS.AI_MAX_TOKENS]: Joi.number()
        .integer()
        .min(128)
        .max(2048)
        .default(512),

    [ENV_KEYS.AI_RETRY_ATTEMPTS]: Joi.number()
        .integer()
        .min(1)
        .max(5)
        .default(3),

    // ======================================
    // Owner
    // ======================================

    [ENV_KEYS.OWNER_NUMBER]: Joi.string()
        .trim()
        .required(),

    // ======================================
    // Admin
    // ======================================

    [ENV_KEYS.ADMIN_NUMBER]: Joi.string()
        .trim()
        .allow("")
        .default(""),

    // ======================================
    // Memory
    // ======================================

    [ENV_KEYS.MEMORY_LIMIT]: Joi.number()
        .integer()
        .min(1)
        .max(100)
        .default(20),

    // ======================================
    // Server
    // ======================================

    [ENV_KEYS.PORT]: Joi.number()
        .integer()
        .min(1024)
        .max(65535)
        .default(3000),

    // ======================================
    // Database
    // ======================================

    [ENV_KEYS.SQLITE_FILE]: Joi.string()
        .trim()
        .default("./data/bot.sqlite"),

})
    .unknown(true)
    .required();

// ========================================
// Validate Environment
// ========================================

const {
    error,
    value: validatedEnv,
} = envSchema.validate(
    process.env,
    {
        abortEarly: false,
        convert: true,
    }
);

// ========================================
// Validation Error
// ========================================

if (error) {

    console.error(
        "❌ خطأ في متغيرات البيئة:"
    );

    error.details.forEach(
        (detail) => {

            console.error(
                `- ${detail.message}`
            );

        }
    );

    process.exit(1);
}

// ========================================
// Normalize Phone Numbers
// ========================================

function normalizePhoneNumber(value) {

    if (!value) {
        return "";
    }

    return String(value)
        .replace(/\D/g, "");
}

// ========================================
// Config
// ========================================

const config = {

    // ======================================
    // Bot
    // ======================================

    botName:
        validatedEnv[
        ENV_KEYS.BOT_NAME
        ],

    // ======================================
    // Owner / Admin
    // ======================================

    ownerNumber:
        normalizePhoneNumber(
            validatedEnv[
            ENV_KEYS.OWNER_NUMBER
            ]
        ),

    adminNumber:
        normalizePhoneNumber(
            validatedEnv[
            ENV_KEYS.ADMIN_NUMBER
            ]
        ),

    // ======================================
    // AI
    // ======================================

    model:
        validatedEnv[
        ENV_KEYS.AI_MODEL
        ],

    temperature:
        validatedEnv[
        ENV_KEYS.AI_TEMPERATURE
        ],

    maxTokens:
        validatedEnv[
        ENV_KEYS.AI_MAX_TOKENS
        ],

    retryAttempts:
        validatedEnv[
        ENV_KEYS.AI_RETRY_ATTEMPTS
        ],

    // ======================================
    // Memory
    // ======================================

    memoryLimit:
        validatedEnv[
        ENV_KEYS.MEMORY_LIMIT
        ],

    // ======================================
    // Server
    // ======================================

    port:
        validatedEnv[
        ENV_KEYS.PORT
        ],

    // ======================================
    // Database
    // ======================================

    databaseFile:
        validatedEnv[
        ENV_KEYS.SQLITE_FILE
        ],

    // ======================================
    // API Keys
    // ======================================

    apiKeys: {

        // Nara
        nara:
            validatedEnv.NARA_API_KEY,

        // ElevenLabs
        elevenlabs:
            validatedEnv.ELEVENLABS_API_KEY,

        elevenlabsVoiceId:
            validatedEnv
                .ELEVENLABS_VOICE_ID,

        elevenlabsModel:
            validatedEnv
                .ELEVENLABS_MODEL,
    },
};

// ========================================
// Export
// ========================================

module.exports = config;