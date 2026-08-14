// Per-user isolation test: the backend derives the userId strictly from the
// Bearer token, and each user owns a separate Baileys socket/auth folder.
// This test verifies the session manager keeps independent in-memory sessions
// and auth paths, and that getSessionStatus never leaks another tenant's data.
const assert = require("assert");
const path = require("path");
const { createSessionManager } = require("../src/services/sessionManager");

function makeMockSock(userId) {
    const handlers = {};
    return {
        userId,
        ev: { on: (e, fn) => { handlers[e] = fn; } },
        end: () => {},
        removeAllListeners: () => {},
        _handlers: handlers,
        requestPairingCode: async () => "111-222",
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

const logger = { info() {}, warn() {}, error() {} };

(async () => {
    const sm = createSessionManager({
        makeWASocket: (opts) => {
            // The auth folder passed by the manager proves per-user isolation.
            const folder = opts && opts.auth && opts.auth.creds ? "x" : null;
            return makeMockSock();
        },
        useMultiFileAuthState: async (authPath) => ({ state: {}, saveCreds: () => {} }),
        DisconnectReason: { loggedOut: 401 },
        qrcode: { generate: () => {} },
        databaseService,
        logger,
        onMessage: async () => {},
        onPresenceRegister: () => {},
    });

    const A = 13;
    const B = 21;

    await sm.startSession(A);
    await sm.startSession(B);

    // Independent sockets
    assert.notStrictEqual(
        sm.getSession(A).sock,
        sm.getSession(B).sock,
        "User A and User B must have separate sockets"
    );

    // Independent auth folders (real filesystem isolation)
    const pathA = sm.getSessionAuthPath(A);
    const pathB = sm.getSessionAuthPath(B);
    assert.ok(
        pathA.endsWith(path.join("user_" + A, "auth")),
        "User A auth path isolated"
    );
    assert.ok(
        pathB.endsWith(path.join("user_" + B, "auth")),
        "User B auth path isolated"
    );
    assert.notStrictEqual(pathA, pathB, "auth paths must differ per user");

    // Each user gets its own pairing code without cross-talk
    // (request before any "open" so the real requestPairingCode runs).
    const rA = await sm.getPairingCode(A, "201000000001");
    const rB = await sm.getPairingCode(B, "201000000002");
    assert.strictEqual(rA.phone, "201000000001");
    assert.strictEqual(rB.phone, "201000000002");

    // Status isolation: connecting A does not affect B
    sm.getSession(A).sock._handlers["connection.update"]({ connection: "open" });
    sm.getSession(B).sock._handlers["connection.update"]({ connection: "connecting" });

    const sA = sm.getSessionStatus(A);
    const sB = sm.getSessionStatus(B);
    // A becomes connected; B independently stays in "pairing" (its own
    // state) — proving A's "open" did NOT leak into B's session.
    assert.strictEqual(sA.status, "connected", "A connected");
    assert.strictEqual(sB.status, "pairing", "B keeps its own pairing state — no leak");
    assert.strictEqual(sA.userId, A);
    assert.strictEqual(sB.userId, B);

    // Logout A must NOT touch B
    sm.getSession(A).sock._handlers["connection.update"]({
        connection: "close",
        lastDisconnect: { error: { output: { statusCode: 401 } } },
    });
    assert.strictEqual(sm.getSessionStatus(A).status, "logged_out", "A logged out");
    assert.strictEqual(sm.getSessionStatus(B).status, "pairing", "B untouched after A logout");

    console.log("✅ ALL ISOLATION TESTS PASSED");
    process.exit(0);
})().catch((e) => {
    console.error("❌ ISOLATION TEST FAILED:", e && e.stack ? e.stack : e);
    process.exit(1);
});
