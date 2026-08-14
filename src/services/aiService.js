const { OpenAI } = require("openai");
const { ElevenLabsClient } = require("@elevenlabs/elevenlabs-js");
const config = require("../config/loader");
const systemPrompt = require("../prompts/systemPrompt");
const logger = require("../utils/logger");
const {
    downloadMediaMessage,
} = require("@whiskeysockets/baileys");
const sharp = require("sharp");
const fs = require("fs");
const path = require("path");
const os = require("os");
const { execFile } = require("child_process");
const ffmpegPath = require("ffmpeg-static");

// ========================================
// Settings
// ========================================

const CACHE_TTL_MS = 1000 * 60 * 5;
const MAX_HISTORY_MESSAGES = 8;

// ========================================
// AI Service
// ========================================

function createAiService({ memoryService }) {

    // ========================================
    // Runtime AI State
    // ========================================

    let aiEnabled = true;
    let currentModel = config.model;

    const cache = new Map();

    // ========================================
    // Nara Router
    // ========================================

    const client = new OpenAI({
        apiKey: config.apiKeys.nara,
        baseURL: "https://router.bynara.id/v1",
    });

    // ========================================
    // ElevenLabs
    // ========================================

    const elevenlabs = new ElevenLabsClient({
        apiKey: config.apiKeys.elevenlabs,
    });

    // ========================================
    // Helpers
    // ========================================

    function sleep(ms) {
        return new Promise((resolve) => {
            setTimeout(resolve, ms);
        });
    }

    function isRetryableError(error) {

        const message =
            error?.message?.toLowerCase() || "";

        return (
            message.includes("rate limit") ||
            message.includes("timeout") ||
            message.includes("429") ||
            message.includes("503") ||
            message.includes("502") ||
            message.includes("500") ||
            message.includes("fetch failed") ||
            error?.status === 429 ||
            error?.status === 503 ||
            error?.status === 502 ||
            error?.status === 500
        );
    }

    // ========================================
    // AI Enabled
    // ========================================

    function isEnabled() {
        return aiEnabled;
    }

    function setEnabled(value) {

        aiEnabled = Boolean(value);

        logger.info(
            {
                enabled: aiEnabled,
            },
            aiEnabled
                ? "🟢 AI enabled"
                : "🔴 AI disabled"
        );

        return aiEnabled;
    }

    // ========================================
    // Model
    // ========================================

    function getModel() {
        return currentModel;
    }

    function setModel(model) {

        const normalized =
            String(model || "").trim();

        if (!normalized) {
            return false;
        }

        currentModel = normalized;

        clearCache();

        logger.info(
            {
                model: currentModel,
            },
            "🤖 AI model changed"
        );

        return true;
    }

    // ========================================
    // Reset AI
    // ========================================

    function reset() {

        clearCache();

        logger.info(
            "♻️ AI service reset"
        );

        return true;
    }

    // ========================================
    // Cache
    // ========================================

    function clearCache() {

        const count = cache.size;

        cache.clear();

        logger.info(
            {
                count,
            },
            "🧹 AI cache cleared"
        );

        return count;
    }

    function getCacheSize() {
        return cache.size;
    }

    // ========================================
    // Conversation History
    // ========================================

    function getHistory(userId) {

        const conversation =
            memoryService.getConversation(userId) || [];

        return conversation
            .slice(-MAX_HISTORY_MESSAGES)
            .map((item) => ({
                role: item.role,
                content: item.content,
            }));
    }

    // ========================================
    // Extract AI Response
    // ========================================

    function extractAIText(response) {

        const content =
            response
                ?.choices?.[0]
                ?.message
                ?.content;

        if (typeof content === "string") {
            return content.trim();
        }

        if (Array.isArray(content)) {

            return content
                .map((part) => {

                    if (
                        typeof part === "string"
                    ) {
                        return part;
                    }

                    return part?.text || "";
                })
                .join("")
                .trim();
        }

        return "";
    }

    // ========================================
    // Send Request To AI
    // ========================================

    async function sendToAI(
        messages,
        userId,
        type
    ) {

        if (!aiEnabled) {

            return (
                "🔴 الذكاء الاصطناعي متوقف حاليًا."
            );
        }

        let attempt = 0;

        const maxAttempts =
            Number(config.retryAttempts) || 2;

        while (attempt < maxAttempts) {

            attempt++;

            const controller =
                new AbortController();

            const timeout =
                setTimeout(() => {
                    controller.abort();
                }, 20000);

            try {

                logger.info(
                    {
                        userId,
                        model: currentModel,
                        type,
                        attempt,
                    },
                    "🤖 AI Request"
                );

                const response =
                    await client.chat.completions.create({

                        model: currentModel,

                        messages,

                        temperature:
                            config.temperature ?? 0.7,

                        max_tokens:
                            config.maxTokens ?? 500,

                        signal:
                            controller.signal,
                    });

                clearTimeout(timeout);

                const result =
                    extractAIText(response);

                if (!result) {

                    throw new Error(
                        "AI returned empty response"
                    );
                }

                logger.info(
                    {
                        userId,
                        model: currentModel,
                        type,
                    },
                    "✅ AI Response"
                );

                return result;

            } catch (error) {

                clearTimeout(timeout);

                logger.error(
                    {
                        userId,
                        model: currentModel,
                        type,
                        attempt,
                        status: error?.status,
                        error:
                            error?.message || error,
                    },
                    "❌ AI Error"
                );

                if (
                    attempt < maxAttempts &&
                    isRetryableError(error)
                ) {

                    await sleep(500 * attempt);

                    continue;
                }

                throw error;
            }
        }

        throw new Error(
            "AI request failed"
        );
    }

    // ========================================
    // Text
    // ========================================

    async function handleText(
        text,
        userId
    ) {

        const finalText =
            text?.trim() || "";

        if (!finalText) {
            return "اكتبلي حاجة الأول 😂";
        }

        if (!aiEnabled) {

            return (
                "🔴 الذكاء الاصطناعي متوقف حاليًا."
            );
        }

        const cacheKey =
            `${currentModel}:${userId}:${finalText}`;

        const cached =
            cache.get(cacheKey);

        if (
            cached &&
            Date.now() - cached.timestamp <
            CACHE_TTL_MS
        ) {

            logger.info(
                { userId },
                "⚡ AI Cache hit"
            );

            return cached.response;
        }

        const messages = [

            {
                role: "system",
                content: systemPrompt,
            },

            ...getHistory(userId),

            {
                role: "user",
                content: finalText,
            },
        ];

        const result =
            await sendToAI(
                messages,
                userId,
                "text"
            );

        cache.set(
            cacheKey,
            {
                response: result,
                timestamp: Date.now(),
            }
        );

        if (cache.size > 200) {

            const firstKey =
                cache.keys()
                    .next()
                    .value;

            if (firstKey) {
                cache.delete(firstKey);
            }
        }

        return result;
    }

    // ========================================
    // Download WhatsApp Media
    // ========================================

    async function downloadMedia(
        message,
        type,
        sock
    ) {

        if (!message) {

            throw new Error(
                "WhatsApp media message is missing"
            );
        }

        if (!sock) {

            throw new Error(
                "WhatsApp socket is required for media download"
            );
        }

        let mediaMessage;

        switch (type) {

            case "image":
                mediaMessage =
                    message.imageMessage;
                break;

            case "sticker":
                mediaMessage =
                    message.stickerMessage;
                break;

            case "audio":
            case "voice":
                mediaMessage =
                    message.audioMessage;
                break;

            case "video":
                mediaMessage =
                    message.videoMessage;
                break;

            default:
                throw new Error(
                    `Unsupported media type: ${type}`
                );
        }

        if (!mediaMessage) {

            throw new Error(
                `Media payload not found for type: ${type}`
            );
        }

        const fullMessage = {
            key: message.key,
            message,
        };

        for (
            let attempt = 1;
            attempt <= 3;
            attempt++
        ) {

            try {

                logger.info(
                    {
                        type,
                        attempt,
                    },
                    "⬇️ Starting WhatsApp media download"
                );

                const buffer =
                    await downloadMediaMessage(
                        fullMessage,
                        "buffer",
                        {},
                        {
                            logger,

                            reuploadRequest:
                                async (msg) => {

                                    return await sock
                                        .updateMediaMessage(msg);
                                },
                        }
                    );

                if (
                    !buffer ||
                    !Buffer.isBuffer(buffer) ||
                    buffer.length === 0
                ) {

                    throw new Error(
                        `Downloaded ${type} is empty`
                    );
                }

                logger.info(
                    {
                        type,
                        attempt,
                        size: buffer.length,
                    },
                    "✅ WhatsApp media downloaded"
                );

                return buffer;

            } catch (error) {

                logger.error(
                    {
                        type,
                        attempt,
                        error:
                            error?.message || error,
                    },
                    "❌ WhatsApp media download failed"
                );

                if (attempt < 3) {

                    await sleep(
                        1000 * attempt
                    );

                } else {

                    throw error;
                }
            }
        }

        throw new Error(
            `Failed to download ${type}`
        );
    }

    // ========================================
    // Image Content
    // ========================================

    function createImageContent(
        buffer,
        mimeType = "image/png"
    ) {

        if (
            !buffer ||
            !buffer.length
        ) {

            throw new Error(
                "Image buffer is empty"
            );
        }

        return {

            type: "image_url",

            image_url: {

                url:
                    `data:${mimeType};base64,` +
                    buffer.toString("base64"),
            },
        };
    }

    // ========================================
    // Image
    // ========================================

    async function handleImage(
        message,
        text,
        userId,
        sock
    ) {

        logger.info(
            { userId },
            "🖼️ Processing image"
        );

        const imageBuffer =
            await downloadMedia(
                message,
                "image",
                sock
            );

        const mimeType =
            message
                ?.imageMessage
                ?.mimetype ||
            "image/jpeg";

        const imageContent =
            createImageContent(
                imageBuffer,
                mimeType
            );

        const userText =
            text?.trim() ||
            "إيه اللي في الصورة دي؟";

        const messages = [

            {
                role: "system",
                content: systemPrompt,
            },

            ...getHistory(userId),

            {
                role: "user",

                content: [

                    {
                        type: "text",
                        text: userText,
                    },

                    imageContent,
                ],
            },
        ];

        return await sendToAI(
            messages,
            userId,
            "image"
        );
    }

    // ========================================
    // Sticker
    // ========================================

    async function handleSticker(
        message,
        text,
        userId,
        sock
    ) {

        logger.info(
            { userId },
            "🏷️ Processing sticker"
        );

        const stickerBuffer =
            await downloadMedia(
                message,
                "sticker",
                sock
            );

        let pngBuffer;

        try {

            pngBuffer =
                await sharp(stickerBuffer)
                    .rotate()
                    .flatten({
                        background: "#FFFFFF",
                    })
                    .png({
                        compressionLevel: 6,
                    })
                    .toBuffer();

        } catch (error) {

            logger.error(
                {
                    userId,
                    error:
                        error?.message || error,
                },
                "❌ Sticker conversion failed"
            );

            throw new Error(
                "Failed to convert sticker image"
            );
        }

        const stickerContent =
            createImageContent(
                pngBuffer,
                "image/png"
            );

        const userText =
            text?.trim() ||
            "حلل الاستيكر ده وقولي إيه اللي ظاهر فيه بالظبط.";

        const messages = [

            {
                role: "system",
                content: systemPrompt,
            },

            ...getHistory(userId),

            {
                role: "user",

                content: [

                    {
                        type: "text",
                        text: userText,
                    },

                    stickerContent,
                ],
            },
        ];

        return await sendToAI(
            messages,
            userId,
            "sticker"
        );
    }

    // ========================================
    // Convert Audio → WAV
    // ========================================

    async function convertAudioToWav(
        audioBuffer,
        userId
    ) {

        const tempDirectory =
            fs.mkdtempSync(
                path.join(
                    os.tmpdir(),
                    "whatsapp-audio-"
                )
            );

        const inputPath =
            path.join(
                tempDirectory,
                "input.ogg"
            );

        const outputPath =
            path.join(
                tempDirectory,
                "output.wav"
            );

        try {

            fs.writeFileSync(
                inputPath,
                audioBuffer
            );

            await new Promise(
                (resolve, reject) => {

                    execFile(
                        ffmpegPath,
                        [
                            "-y",
                            "-i",
                            inputPath,
                            "-vn",
                            "-ac",
                            "1",
                            "-ar",
                            "16000",
                            "-sample_fmt",
                            "s16",
                            "-f",
                            "wav",
                            outputPath,
                        ],
                        {
                            windowsHide: true,
                        },
                        (
                            error,
                            stdout,
                            stderr
                        ) => {

                            if (error) {

                                logger.error(
                                    {
                                        userId,
                                        error:
                                            error.message,
                                        stderr,
                                    },
                                    "❌ FFmpeg audio conversion failed"
                                );

                                reject(error);
                                return;
                            }

                            resolve();
                        }
                    );
                }
            );

            if (
                !fs.existsSync(outputPath)
            ) {

                throw new Error(
                    "FFmpeg did not create WAV"
                );
            }

            return {

                wavBuffer:
                    fs.readFileSync(
                        outputPath
                    ),

                tempDirectory,
            };

        } catch (error) {

            try {

                fs.rmSync(
                    tempDirectory,
                    {
                        recursive: true,
                        force: true,
                    }
                );

            } catch { }

            throw error;
        }
    }

    // ========================================
    // Voice → Text
    // ========================================

    async function transcribeAudio(
        audioBuffer,
        userId
    ) {

        if (
            !audioBuffer ||
            !audioBuffer.length
        ) {

            throw new Error(
                "Audio buffer is empty"
            );
        }

        logger.info(
            {
                userId,
                size: audioBuffer.length,
            },
            "🎧 Starting ElevenLabs Speech-to-Text"
        );

        try {

            const audioBlob =
                new Blob(
                    [audioBuffer],
                    {
                        type: "audio/ogg",
                    }
                );

            const transcription =
                await elevenlabs
                    .speechToText
                    .convert({

                        file: audioBlob,

                        modelId: "scribe_v2",

                        languageCode: "ara",

                        tagAudioEvents: false,

                        diarize: false,

                        noVerbatim: true,
                    });

            const text =
                transcription?.text?.trim() || "";

            if (!text) {

                throw new Error(
                    "ElevenLabs returned empty transcription"
                );
            }

            logger.info(
                {
                    userId,
                    textLength: text.length,
                    language:
                        transcription?.languageCode,
                },
                "✅ ElevenLabs Speech-to-Text completed"
            );

            return text;

        } catch (error) {

            logger.error(
                {
                    userId,
                    error:
                        error?.message || error,
                },
                "❌ ElevenLabs Speech-to-Text failed"
            );

            throw error;
        }
    }

    // ========================================
    // Audio / Voice
    // ========================================

    async function handleAudio(
        message,
        userId,
        sock
    ) {

        logger.info(
            { userId },
            "🎤 Processing WhatsApp voice"
        );

        const audioBuffer =
            await downloadMedia(
                message,
                "audio",
                sock
            );

        const transcribedText =
            await transcribeAudio(
                audioBuffer,
                userId
            );

        if (!transcribedText) {

            throw new Error(
                "Voice transcription returned empty text"
            );
        }

        logger.info(
            {
                userId,
                transcribedText,
            },
            "📝 Voice converted to text"
        );

        return await handleText(
            transcribedText,
            userId
        );
    }

    // ========================================
    // Video
    // ========================================

    async function handleVideo(
        message,
        text,
        userId
    ) {

        return (
            "🎥 الفيديو وصلني ❤️\n\n" +
            "لكن تحليل الفيديو مش متفعل حاليًا."
        );
    }

    // ========================================
    // Main AI
    // ========================================

    async function askAI(
        input,
        userId,
        sock
    ) {

        if (
            !input ||
            !userId
        ) {

            throw new Error(
                "Invalid askAI arguments"
            );
        }

        const {
            text = "",
            type = "text",
            message,
        } = input;

        logger.info(
            {
                userId,
                type,
                model: currentModel,
                aiEnabled,
            },
            "📨 Processing AI message"
        );

        if (!aiEnabled) {

            return (
                "🔴 الذكاء الاصطناعي متوقف حاليًا."
            );
        }

        // ====================================
        // Text
        // ====================================

        if (type === "text") {

            return await handleText(
                text,
                userId
            );
        }

        // ====================================
        // Image
        // ====================================

        if (type === "image") {

            if (!message?.imageMessage) {

                throw new Error(
                    "Image message payload is missing"
                );
            }

            return await handleImage(
                message,
                text,
                userId,
                sock
            );
        }

        // ====================================
        // Sticker
        // ====================================

        if (type === "sticker") {

            if (!message?.stickerMessage) {

                throw new Error(
                    "Sticker message payload is missing"
                );
            }

            return await handleSticker(
                message,
                text,
                userId,
                sock
            );
        }

        // ====================================
        // Voice / Audio
        // ====================================

        if (
            type === "voice" ||
            type === "audio"
        ) {

            if (!message?.audioMessage) {

                throw new Error(
                    "Audio message payload is missing"
                );
            }

            return await handleAudio(
                message,
                userId,
                sock
            );
        }

        // ====================================
        // Video
        // ====================================

        if (type === "video") {

            return await handleVideo(
                message,
                text,
                userId
            );
        }

        return (
            "النوع ده مش مدعوم حاليًا 😅"
        );
    }

    // ========================================
    // Public API
    // ========================================

    return {
        askAI,

        isEnabled,
        setEnabled,

        getModel,
        setModel,

        reset,

        clearCache,
        getCacheSize,
    };
}

// ========================================
// Export
// ========================================

module.exports = {
    createAiService,
};