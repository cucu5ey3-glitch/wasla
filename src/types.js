/**
 * @typedef {Object} Config
 * @property {string} botName
 * @property {string} ownerNumber
 * @property {string} adminNumber
 * @property {string} model
 * @property {number} temperature
 * @property {number} maxTokens
 * @property {number} retryAttempts
 * @property {number} memoryLimit
 * @property {number} port
 * @property {string} databaseFile
 * @property {{
 *   nara: string
 * }} apiKeys
 */

/**
 * @typedef {Object} IncomingMessage
 * @property {string} jid
 * @property {string} sender
 * @property {string} type
 * @property {string} content
 * @property {Object} [message]
 * @property {boolean} isGroup
 * @property {boolean} fromMe
 */

/**
 * @typedef {Object} AIInput
 * @property {string} text
 * @property {string} type
 * @property {Object} [message]
 */

/**
 * @typedef {Object} AIResponse
 * @property {string} text
 */

/**
 * Supported message types:
 *
 * text
 * image
 * audio
 * voice
 * sticker
 * video
 * document
 */