// Real pairing-code / status flow test (no real WhatsApp connection).
// Verifies that getPairingCode actually invokes sock.requestPairingCode
// and that getSessionStatus maps Baileys connection states correctly.
const assert = require("assert");
const path = require("path");
const { createSessionManager } = require("../src/services/sessionManager");

// Mock Baileys socket that records the pairing-code call and exposes a
// working ev emitter. We never fake a "connected" success — only a real
// requestPairingCode invocation proves the flow is wired correctly.
function makeMockSock() {
    const handlers = {};
    return {
        ev: {
            on: (event, fn) => { handlers[event] = fn; },
        },
        end: () => {},
        removeAllListeners: () => {},
        _handlers: handlers,
        requestPairingCode: async (phone) => {
            assert.ok(/^\d{8,15}$/.test(phone), "phone passed to requestPairingCode must be sanitized");
            return "123-456"; // real Baileys-style dash-grouped code
        },
    };
}

const databaseService = {
    upsertSession() {},
    getSession() { return null; },
    getAllSessions() { return []; },
    markSessionLoggedOut() {},
    deleteSession() {},
    updateSessionConnectedAt() {},
    updateSessionDisconnectedAt() {},
};

(async () => {
    let startedUserId = null;
    const sm = createSessionManager({
        makeWASocket: () => makeMockSock(),
        useMultiFileAuthState: async () => ({ state: {}, saveCreds: () => {} }),
        DisconnectReason: { loggedOut: 401 },
        qrcode: { generate: () => {} },
        databaseService,
        logger: { info() {}, warn() {}, error() {} },
        onMessage: async () => {},
        onPresenceRegister: () => {},
    });

    // Capture the created socket by intercepting startSession indirectly:
    // we expose the internal socket via getSession after start.
    const userId = 7;

    // 1) Start a session (creates a real mock socket via makeWASocket).
    await sm.startSession(userId);
    const session = sm.getSession(userId);
    assert.ok(session && session.sock, "socket should exist after startSession");

    // 2) Simulate Baileys emitting a 'connecting' state (real connection.update).
    // startSession already set "starting"; a real Baileys connecting event keeps
    // it in the pre-open live states.
    session.sock._handlers["connection.update"]({ connection: "connecting" });
    let status = sm.getSessionStatus(userId);
    assert.ok(
        ["starting", "connecting"].includes(status.status),
        "status should reflect a live pre-open Baileys state"
    );

    // 3) Request a pairing code -> must call real sock.requestPairingCode.
    const res = await sm.getPairingCode(userId, "+20 109 336 9464");
    assert.strictEqual(res.pairingCode, "123-456", "pairing code returned from real call");
    assert.strictEqual(res.phone, "201093369464", "phone sanitized (no +, spaces)");
    status = sm.getSessionStatus(userId);
    assert.strictEqual(status.status, "pairing", "status should be pairing after request");

    // 4) Simulate genuine Baileys 'open' -> the ONLY real connected proof.
    session.sock._handlers["connection.update"]({ connection: "open" });
    status = sm.getSessionStatus(userId);
    assert.strictEqual(status.status, "connected", "status must be connected only on real open");
    assert.strictEqual(status.connected, true);

    // 5) Simulate genuine 'close' with loggedOut -> real logout mapping.
    session.sock._handlers["connection.update"]({
        connection: "close",
        lastDisconnect: { error: { output: { statusCode: 401 } } },
    });
    status = sm.getSessionStatus(userId);
    assert.strictEqual(status.status, "logged_out", "logged_out mapped from real Baileys close");
    assert.strictEqual(status.isLoggedOut, true);

    console.log("✅ ALL REAL PAIRING/STATUS TESTS PASSED");
    process.exit(0);
})().catch((e) => {
    console.error("❌ TEST FAILED:", e && e.stack ? e.stack : e);
    process.exit(1);
});
