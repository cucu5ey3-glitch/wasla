const { handleError } = require("./errorHandler");

function asyncHandler(fn) {
    return async function wrapped(...args) {
        try {
            return await fn(...args);
        } catch (error) {
            handleError(error, { module: "asyncHandler" });
            throw error;
        }
    };
}

async function runAsync(promise) {
    try {
        const result = await promise;
        return [null, result];
    } catch (error) {
        handleError(error, { module: "runAsync" });
        return [error, null];
    }
}

module.exports = {
    asyncHandler,
    runAsync,
};
