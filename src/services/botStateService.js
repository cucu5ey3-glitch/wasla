// ========================================
// Bot State Service
// ========================================

function createBotStateService({ logger }) {
    // ============================================================
    // Single Source of Truth (SSOT) contract
    // ------------------------------------------------------------
    // The DB-backed `bot_settings` table is the ONLY source of
    // truth for the enabled / aiEnabled flags. This in-memory
    // layer is a *cache* that mirrors the DB so callers can read
    // synchronously without a DB round-trip. It NEVER makes the
    // authoritative decision on its own.
    //
    // Any caller that can reach the database MUST read from
    // `databaseService.getBotSettings(userId)` instead of this
    // service. This cache only exists to serve legacy/in-memory
    // callers and to keep the log line stable.
    // ============================================================

    const userStates = new Map();

    const DEFAULT_STATE = Object.freeze({
        enabled: true,
        aiEnabled: true,
    });

    function normalizeUserId(userId) {
        // Backward compatibility:
        // - If userId is omitted/undefined -> default owner (1)
        // - If userId is boolean (legacy callers like
        //   botStateService.setEnabled(true)) -> default owner (1)
        let id = userId;

        if (id === undefined || id === null || typeof id === "boolean") {
            id = 1;
        }

        return String(id);
    }

    function getCachedState(userId) {
        const normalizedUserId = normalizeUserId(userId);

        if (!userStates.has(normalizedUserId)) {
            userStates.set(normalizedUserId, { ...DEFAULT_STATE });
        }

        return userStates.get(normalizedUserId);
    }

    // ============================================================
    // Cache synchronization (called by the owner after a DB write)
    // ============================================================

    function syncFromDb(userId, settings) {
        if (!settings) return;
        const state = getCachedState(userId);
        if (typeof settings.enabled === "boolean") state.enabled = settings.enabled;
        if (typeof settings.aiEnabled === "boolean") state.aiEnabled = settings.aiEnabled;
    }

    // ============================================================
    // Read accessors (cache only — NOT authoritative)
    // ============================================================

    function isEnabled(userId) {
        return getCachedState(userId).enabled;
    }

    function isAIEnabled(userId) {
        return getCachedState(userId).aiEnabled;
    }

    function getState(userId) {
        return { ...getCachedState(userId) };
    }

    // ============================================================
    // Write accessors
    // ------------------------------------------------------------
    // These only update the cache. The authoritative persistence
    // happens in databaseService.updateBotSettings(), which callers
    // (e.g. presenceControl, index.js) MUST call as well. After a
    // successful DB write, syncFromDb() should be invoked so the
    // cache reflects reality.
    // ============================================================

    function setEnabled(userId, value) {
        const state = getCachedState(userId);
        state.enabled = Boolean(value);

        logger.info(
            { userId, enabled: state.enabled, note: "cache-only; DB is authoritative" },
            state.enabled ? "🟢 Bot enabled (cache)" : "🔴 Bot disabled (cache)"
        );

        return state.enabled;
    }

    function setAIEnabled(userId, value) {
        const state = getCachedState(userId);
        state.aiEnabled = Boolean(value);

        logger.info(
            { userId, aiEnabled: state.aiEnabled, note: "cache-only; DB is authoritative" },
            state.aiEnabled ? "🧠 AI enabled (cache)" : "🧠 AI disabled (cache)"
        );

        return state.aiEnabled;
    }

    function reset(userId) {
        const state = getCachedState(userId);
        state.enabled = DEFAULT_STATE.enabled;
        state.aiEnabled = DEFAULT_STATE.aiEnabled;

        logger.info(
            { userId, enabled: state.enabled, aiEnabled: state.aiEnabled, note: "cache-only" },
            "🔄 Bot state reset (cache)"
        );

        return getState(userId);
    }

    // ============================================================
    // Public API
    // ============================================================

    return {
        isEnabled,
        setEnabled,

        isAIEnabled,
        setAIEnabled,

        getState,
        reset,

        // Phase 1 addition: explicit cache sync so this service can
        // never disagree with the DB.
        syncFromDb,
    };
}

// ========================================
// Export
// ========================================

module.exports = {
    createBotStateService,
};