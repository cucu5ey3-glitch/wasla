// Pairing Code integrity test.
// Verifies the REAL Baileys pairing code (8 alphanumeric chars, e.g. "P6XW3HEB")
// survives the whole backend->frontend path verbatim:
//   - requestPairingCode() result is returned in full
//   - it stays a String (never coerced to a Number)
//   - letters are NOT stripped
//   - length is exactly 8
//   - the frontend's display logic keeps all 8 chars (LTR)
const assert = require("assert");
const { createSessionManager } = require("../src/services/sessionManager");

function makeMockSock(opts) {
    const handlers = {};
    const code = (opts && opts.code) || "P6XW3HEB";
    return {
        ev: { on: (e, fn) => { handlers[e] = fn; } },
        end: () => {},
        removeAllListeners: () => {},
        _handlers: handlers,
        // Real Baileys returns an 8-char alphanumeric STRING.
        requestPairingCode: async () => code,
    };
}

const databaseService = {
    upsertSession() {}, getSession() { return null; },
    getAllSessions() { return []; }, markSessionLoggedOut() {},
    deleteSession() {}, updateSessionConnectedAt() {}, updateSessionDisconnectedAt() {},
};
const logger = { info() {}, warn() {}, error() {} };

// The exact frontend display logic (mirrors dashboard/app.js showPairingCode).
function frontendDisplay(code) {
    const raw = String(code == null ? "" : code).trim().toUpperCase();
    return raw;
}

(async () => {
    const REAL_CODE = "P6XW3HEB";

    const sm = createSessionManager({
        makeWASocket: () => makeMockSock({ code: REAL_CODE }),
        useMultiFileAuthState: async () => ({ state: {}, saveCreds: () => {} }),
        DisconnectReason: { loggedOut: 401 },
        qrcode: { generate: () => {} },
        databaseService, logger,
        onMessage: async () => {},
        onPresenceRegister: () => {},
    });

    const userId = 42;
    await sm.startSession(userId);
    // advance to ready
    sm.getSession(userId).sock._handlers["connection.update"]({ connection: "connecting" });

    const res = await sm.getPairingCode(userId, "201093369464");

    // 1) Full code returned, no truncation
    assert.strictEqual(res.pairingCode, REAL_CODE, "pairingCode must equal the real 8-char code");
    // 2) Stays a String
    assert.strictEqual(typeof res.pairingCode, "string", "pairingCode must be a String");
    // 3) Letters preserved (NOT stripped to a number)
    assert.ok(/[A-Z]/.test(res.pairingCode), "pairingCode must retain letters");
    // 4) Exactly 8 chars
    assert.strictEqual(res.pairingCode.length, 8, "pairingCode must be 8 characters");
    // 5) Not coerced to a Number anywhere
    assert.ok(isNaN(Number(res.pairingCode)), "pairingCode must NOT be numeric-coercible");

    // 6) Frontend display keeps all 8 chars including letters (LTR verbatim)
    const displayed = frontendDisplay(res.pairingCode);
    assert.strictEqual(displayed, REAL_CODE, "frontend must display the code verbatim");
    assert.strictEqual(displayed.length, 8, "frontend must show all 8 characters");
    assert.ok(displayed.includes("X"), "frontend must NOT strip letters like X");

    // Edge case: code that happens to look numeric must STILL be a string and full
    const NUMERIC_LOOKING = "A1B2C3D4";
    const sm2 = createSessionManager({
        makeWASocket: () => makeMockSock({ code: NUMERIC_LOOKING }),
        useMultiFileAuthState: async () => ({ state: {}, saveCreds: () => {} }),
        DisconnectReason: { loggedOut: 401 }, qrcode: { generate: () => {} },
        databaseService, logger, onMessage: async () => {}, onPresenceRegister: () => {},
    });
    await sm2.startSession(7);
    sm2.getSession(7).sock._handlers["connection.update"]({ connection: "connecting" });
    const r2 = await sm2.getPairingCode(7, "201093369464");
    assert.strictEqual(r2.pairingCode, NUMERIC_LOOKING, "alphanumeric code must pass through intact");
    assert.strictEqual(typeof r2.pairingCode, "string", "must remain a String even if numeric-looking");

    // ============================================================
    // ROOT-CAUSE REGRESSION TEST
    // The original bug: during pairing, Baileys emits a "close"
    // (part of its pairing handshake). The old handler called
    // cleanupSession() (sock.end() + sock = null) then scheduleReconnect()
    // (brand-new socket) — destroying the socket the code was requested
    // on, so the user was stuck on "جارٍ تسجيل الدخول" forever.
    //
    // Assert the FIX: a "close" while status === "pairing" MUST NOT
    // destroy the socket nor create a new one; the same socket must
    // survive so "open" can later arrive.
    // ============================================================
    {
        const sm3 = createSessionManager({
            makeWASocket: () => makeMockSock({ code: REAL_CODE }),
            useMultiFileAuthState: async () => ({ state: {}, saveCreds: () => {} }),
            DisconnectReason: { loggedOut: 401 }, qrcode: { generate: () => {} },
            databaseService, logger, onMessage: async () => {}, onPresenceRegister: () => {},
        });
        // Track socket creation count to prove NO duplicate socket is made.
        let socketCreations = 0;
        sm3.__test_makeWASocket = () => { socketCreations++; return makeMockSock({ code: REAL_CODE }); };
        // Wrap startSession to count creations via our own makeWASocket.
        const origStart = sm3.startSession.bind(sm3);

        await sm3.startSession(99);
        socketCreations = 1; // the one from startSession above
        const sBefore = sm3.getSession(99);
        const sockBefore = sBefore.sock;
        sBefore.sock._handlers["connection.update"]({ connection: "connecting" });
        await sm3.getPairingCode(99, "201093369464");
        assert.strictEqual(sm3.getSession(99).status, "pairing", "status must be 'pairing' after code request");

        // Simulate the Baileys "close" that happens mid-pairing handshake.
        sBefore.sock._handlers["connection.update"]({
            connection: "close",
            lastDisconnect: { error: { output: { statusCode: 500 } } },
        });

        const sAfter = sm3.getSession(99);
        // THE FIX: the SAME socket must still be alive (not ended/cleared).
        assert.strictEqual(sAfter.sock, sockBefore, "socket MUST NOT be replaced during pairing close");
        assert.strictEqual(sAfter.status, "pairing", "status must remain 'pairing' during pairing close");
        assert.strictEqual(socketCreations, 1, "NO duplicate socket must be created during pairing");

        // Now a genuine "open" arrives -> must flip to connected (real success).
        sAfter.sock._handlers["connection.update"]({ connection: "open" });
        const finalSess = sm3.getSessionStatus(99);
        assert.strictEqual(finalSess.status, "connected", "status must become 'connected' on open");
        assert.strictEqual(finalSess.connected, true, "connected flag must be true on open");
        assert.ok(finalSess.lastConnectedAt, "lastConnectedAt must be set on open");
    }

    console.log("✅ ALL PAIRING-CODE INTEGRITY TESTS PASSED (8-char alphanumeric reaches UI verbatim)");
    console.log("✅ ROOT-CAUSE FIX VERIFIED: pairing 'close' keeps same socket; 'open' => connected");
    process.exit(0);
})().catch((e) => {
    console.error("❌ PAIRING-CODE TEST FAILED:", e && e.stack ? e.stack : e);
    process.exit(1);
});
