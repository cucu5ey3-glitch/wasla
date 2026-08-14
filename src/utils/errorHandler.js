const logger = require("./logger");

class ApplicationError extends Error {
    constructor(message, statusCode = 500, details = {}) {
        super(message);
        this.name = "ApplicationError";
        this.statusCode = statusCode;
        this.details = details;
    }
}

function handleError(error, context = {}) {
    const payload = {
        message: error.message || "Unknown error",
        stack: error.stack,
        ...context,
    };
    logger.error(payload, "Application error");
}

module.exports = {
    ApplicationError,
    handleError,
};
