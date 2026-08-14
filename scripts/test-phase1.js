// ========================================
// Phase 1 Tests — Multi-Tenant WhatsApp SaaS
// ========================================
// Tests:
//   1. Database operations (user_id isolation)
//   2. Create User 1 and User 2
//   3. Create Session for each User
//   4. Session isolation (User 1 independent from User 2)
//   5. Reconnect isolation
// ========================================

const path = require("path");
const fs = require("fs");
const assert = require("assert");

// Use a temporary test database — never touch production data.
const TEST_DB_FILE = path.resolve(
    process.cwd(),
    "data",
    "test-phase1.sqlite"
);

// Clean up any previous test database
if (fs.existsSync(TEST_DB_FILE)) {
    fs.unlinkSync(TEST_DB_FILE);
}

// WAL/SHM files
for (const suffix of ["-wal", "-shm"]) {
    const f = TEST_DB_FILE + suffix;
    if (fs.existsSync(f)) {
        fs.unlinkSync(f);
    }
}

const databaseService = require("../src/database/sqliteClient");

// Initialize with test database
databaseService.initializeDatabase({
    file: TEST_DB_FILE,
});

// ========================================
// Test Helpers
// ========================================

let passed = 0;
let failed = 0;
const failures = [];

function test(name, fn) {
    try {
        fn();
        passed++;
        console.log(`✅ ${name}`);
    } catch (err) {
        failed++;
        failures.push({ name, error: err });
        console.error(`❌ ${name}`);
        console.error(`   ${err.message}`);
    }
}

async function testAsync(name, fn) {
    try {
        await fn();
        passed++;
        console.log(`✅ ${name}`);
    } catch (err) {
        failed++;
        failures.push({ name, error: err });
        console.error(`❌ ${name}`);
        console.error(`   ${err.message}`);
    }
}

// ========================================
// 1. Database Operations
// ========================================

console.log("\n━━━ 1. Database Operations ━━━\n");

test("upsertUser creates User 1", () => {
    const user = databaseService.upsertUser({
        userId: 1,
        jid: "201000000001@s.whatsapp.net",
        phone: "201000000001",
        name: "User One",
    });

    assert.ok(user, "upsertUser should return a user");
    assert.strictEqual(user.user_id, 1, "user_id should be 1");
    assert.strictEqual(user.jid, "201000000001@s.whatsapp.net");
});

test("upsertUser creates User 2", () => {
    const user = databaseService.upsertUser({
        userId: 2,
        jid: "201000000002@s.whatsapp.net",
        phone: "201000000002",
        name: "User Two",
    });

    assert.ok(user, "upsertUser should return a user");
    assert.strictEqual(user.user_id, 2, "user_id should be 2");
    assert.strictEqual(user.jid, "201000000002@s.whatsapp.net");
});

test("upsertUser updates existing user (same userId + jid)", () => {
    const user = databaseService.upsertUser({
        userId: 1,
        jid: "201000000001@s.whatsapp.net",
        phone: "201000000001",
        name: "User One Updated",
    });

    assert.strictEqual(user.name, "User One Updated");
});

test("registerUserMessage increments message_count for User 1", () => {
    const result = databaseService.registerUserMessage({
        userId: 1,
        jid: "201000000001@s.whatsapp.net",
        phone: "201000000001",
        name: "User One",
        message: "Hello from User 1",
    });

    assert.ok(result, "registerUserMessage should return a result");
});

test("getUsers(1) returns only User 1's users", () => {
    const users = databaseService.getUsers(1);

    assert.ok(Array.isArray(users), "getUsers should return an array");
    assert.ok(users.length >= 1, "should have at least 1 user");

    for (const u of users) {
        assert.strictEqual(u.user_id, 1, "all users should belong to user_id 1");
    }
});

test("getUsers(2) returns only User 2's users", () => {
    const users = databaseService.getUsers(2);

    assert.ok(Array.isArray(users), "getUsers should return an array");
    assert.ok(users.length >= 1, "should have at least 1 user");

    for (const u of users) {
        assert.strictEqual(u.user_id, 2, "all users should belong to user_id 2");
    }
});

test("getUser(1, jid) returns User 1's contact", () => {
    const user = databaseService.getUser(
        1,
        "201000000001@s.whatsapp.net"
    );

    assert.ok(user, "getUser should return a user");
    assert.strictEqual(user.user_id, 1);
    assert.strictEqual(user.jid, "201000000001@s.whatsapp.net");
});

test("getUser(2, jid) returns User 2's contact", () => {
    const user = databaseService.getUser(
        2,
        "201000000002@s.whatsapp.net"
    );

    assert.ok(user, "getUser should return a user");
    assert.strictEqual(user.user_id, 2);
    assert.strictEqual(user.jid, "201000000002@s.whatsapp.net");
});

test("getUserByPhone(phone, 1) returns User 1's contact", () => {
    const user = databaseService.getUserByPhone(
        "201000000001",
        1
    );

    assert.ok(user, "getUserByPhone should return a user");
    assert.strictEqual(user.user_id, 1);
});

test("getUserByPhone(phone, 2) returns User 2's contact", () => {
    const user = databaseService.getUserByPhone(
        "201000000002",
        2
    );

    assert.ok(user, "getUserByPhone should return a user");
    assert.strictEqual(user.user_id, 2);
});

test("saveMessage saves message for User 1", () => {
    const result = databaseService.saveMessage({
        userId: 1,
        messageId: "msg-1-1",
        jid: "201000000001@s.whatsapp.net",
        direction: "incoming",
        content: "Test message from User 1",
    });

    assert.ok(result, "saveMessage should return a result");
});

test("saveMessage saves message for User 2", () => {
    const result = databaseService.saveMessage({
        userId: 2,
        messageId: "msg-2-1",
        jid: "201000000002@s.whatsapp.net",
        direction: "incoming",
        content: "Test message from User 2",
    });

    assert.ok(result, "saveMessage should return a result");
});

test("getMessages(1) returns only User 1's messages", () => {
    const messages = databaseService.getMessages(1);

    assert.ok(Array.isArray(messages), "getMessages should return an array");
    assert.ok(messages.length >= 1, "should have at least 1 message");

    for (const m of messages) {
        assert.strictEqual(m.user_id, 1, "all messages should belong to user_id 1");
    }
});

test("getMessages(2) returns only User 2's messages", () => {
    const messages = databaseService.getMessages(2);

    assert.ok(Array.isArray(messages), "getMessages should return an array");
    assert.ok(messages.length >= 1, "should have at least 1 message");

    for (const m of messages) {
        assert.strictEqual(m.user_id, 2, "all messages should belong to user_id 2");
    }
});

test("getMessagesByJid(1, jid) returns User 1's messages for that jid", () => {
    const messages = databaseService.getMessagesByJid(
        1,
        "201000000001@s.whatsapp.net"
    );

    assert.ok(Array.isArray(messages), "getMessagesByJid should return an array");
    assert.ok(messages.length >= 1, "should have at least 1 message");

    for (const m of messages) {
        assert.strictEqual(m.user_id, 1);
        assert.strictEqual(m.jid, "201000000001@s.whatsapp.net");
    }
});

test("getMessagesByJid(2, jid) returns User 2's messages for that jid", () => {
    const messages = databaseService.getMessagesByJid(
        2,
        "201000000002@s.whatsapp.net"
    );

    assert.ok(Array.isArray(messages), "getMessagesByJid should return an array");
    assert.ok(messages.length >= 1, "should have at least 1 message");

    for (const m of messages) {
        assert.strictEqual(m.user_id, 2);
        assert.strictEqual(m.jid, "201000000002@s.whatsapp.net");
    }
});

test("saveActivity saves activity for User 1", () => {
    const result = databaseService.saveActivity({
        userId: 1,
        type: "message",
        description: "User 1 activity",
    });

    assert.ok(result, "saveActivity should return a result");
});

test("saveActivity saves activity for User 2", () => {
    const result = databaseService.saveActivity({
        userId: 2,
        type: "message",
        description: "User 2 activity",
    });

    assert.ok(result, "saveActivity should return a result");
});

test("getActivities(1) returns only User 1's activities", () => {
    const activities = databaseService.getActivities(1);

    assert.ok(Array.isArray(activities), "getActivities should return an array");
    assert.ok(activities.length >= 1, "should have at least 1 activity");

    for (const a of activities) {
        assert.strictEqual(a.user_id, 1, "all activities should belong to user_id 1");
    }
});

test("getActivities(2) returns only User 2's activities", () => {
    const activities = databaseService.getActivities(2);

    assert.ok(Array.isArray(activities), "getActivities should return an array");
    assert.ok(activities.length >= 1, "should have at least 1 activity");

    for (const a of activities) {
        assert.strictEqual(a.user_id, 2, "all activities should belong to user_id 2");
    }
});

test("getBlockedUserCount(1) works", () => {
    const count = databaseService.getBlockedUserCount(1);
    assert.strictEqual(typeof count, "number");
});

test("getBlockedUserCount(2) works", () => {
    const count = databaseService.getBlockedUserCount(2);
    assert.strictEqual(typeof count, "number");
});

test("getIncomingMessageCount(1) works", () => {
    const count = databaseService.getIncomingMessageCount(1);
    assert.strictEqual(typeof count, "number");
    assert.ok(count >= 1, "User 1 should have at least 1 incoming message");
});

test("getIncomingMessageCount(2) works", () => {
    const count = databaseService.getIncomingMessageCount(2);
    assert.strictEqual(typeof count, "number");
    assert.ok(count >= 1, "User 2 should have at least 1 incoming message");
});

test("getOutgoingMessageCount(1) works", () => {
    const count = databaseService.getOutgoingMessageCount(1);
    assert.strictEqual(typeof count, "number");
});

test("getOutgoingMessageCount(2) works", () => {
    const count = databaseService.getOutgoingMessageCount(2);
    assert.strictEqual(typeof count, "number");
});

// ========================================
// 2-6. Session Management, Isolation,
//      Reconnect, DB Status, Auth Paths
// ========================================

async function main() {
    console.log("\n━━━ 2. Session Management ━━━\n");

    // Create a session manager with mocked Baileys
    const { createSessionManager } = require("../src/services/sessionManager");

    // Mock Baileys functions
    // Each call returns a NEW sock instance so every
    // session has an isolated socket (no shared state).
    const mockMakeWASocket = () => ({
        end: () => { },
        removeAllListeners: () => { },
        on: () => { },
        ev: {
            on: () => { },
        },
        user: {
            id: "201000000001@s.whatsapp.net",
        },
    });
    const mockUseMultiFileAuthState = async () => ({
        state: { creds: {}, keys: {} },
        saveCreds: () => { },
    });
    const mockDisconnectReason = {
        loggedOut: "loggedOut",
        connectionClosed: "connectionClosed",
        connectionLost: "connectionLost",
        restartRequired: "restartRequired",
    };

    const sessionManager = createSessionManager({
        makeWASocket: mockMakeWASocket,
        useMultiFileAuthState: mockUseMultiFileAuthState,
        DisconnectReason: mockDisconnectReason,
        databaseService,
        logger: {
            info: () => { },
            warn: () => { },
            error: () => { },
            debug: () => { },
        },
        qrcode: {
            generate: () => { },
        },
        onMessage: () => { },
    });

    await testAsync("startSession(1) creates a session for User 1", async () => {
        await sessionManager.startSession(1);
        const session = sessionManager.getSession(1);
        assert.ok(session, "session should exist");
        assert.strictEqual(session.userId, 1);
        assert.ok(session.sock, "session 1 should have an active sock");
    });

    await testAsync("startSession(2) creates a session for User 2", async () => {
        await sessionManager.startSession(2);
        const session = sessionManager.getSession(2);
        assert.ok(session, "session should exist");
        assert.strictEqual(session.userId, 2);
        assert.ok(session.sock, "session 2 should have an active sock");
    });

    test("getAllSessions() returns 2 sessions", () => {
        const sessions = sessionManager.getAllSessions();
        assert.ok(Array.isArray(sessions), "getAllSessions should return an array");
        assert.strictEqual(sessions.length, 2, "should have 2 sessions");
    });

    test("hasSession(1) is true", () => {
        assert.strictEqual(sessionManager.hasSession(1), true);
    });

    test("hasSession(2) is true", () => {
        assert.strictEqual(sessionManager.hasSession(2), true);
    });

    test("hasSession(3) is false", () => {
        assert.strictEqual(sessionManager.hasSession(3), false);
    });

    test("getSessionStatus(1) returns a status", () => {
        const status = sessionManager.getSessionStatus(1);
        assert.ok(status, "status should exist");
        assert.ok(status.status, "status should have a status field");
    });

    test("getSessionStatus(2) returns a status", () => {
        const status = sessionManager.getSessionStatus(2);
        assert.ok(status, "status should exist");
        assert.ok(status.status, "status should have a status field");
    });

    // ========================================
    // 3. Session Isolation
    // ========================================

    console.log("\n━━━ 3. Session Isolation ━━━\n");

    test("Session 1 and Session 2 are different objects", () => {
        const s1 = sessionManager.getSession(1);
        const s2 = sessionManager.getSession(2);

        assert.notStrictEqual(s1, s2, "sessions should be different objects");
        assert.notStrictEqual(s1.sock, s2.sock, "socks should be different");
        assert.notStrictEqual(s1.authPath, s2.authPath, "authPaths should be different");
    });

    await testAsync("Stopping Session 1 does not affect Session 2", async () => {
        await sessionManager.stopSession(1);

        const s1 = sessionManager.getSession(1);
        const s2 = sessionManager.getSession(2);

        assert.ok(s1, "session 1 should still exist");
        assert.strictEqual(s1.sock, null, "session 1 sock should be null");
        assert.ok(s2.sock, "session 2 sock should still exist");
    });

    await testAsync("Restarting Session 1 does not affect Session 2", async () => {
        await sessionManager.restartSession(1);

        const s1 = sessionManager.getSession(1);
        const s2 = sessionManager.getSession(2);

        assert.ok(s1.sock, "session 1 sock should exist after restart");
        assert.ok(s2.sock, "session 2 sock should still exist");
    });

    // ========================================
    // 4. Reconnect Isolation
    // ========================================

    console.log("\n━━━ 4. Reconnect Isolation ━━━\n");

    test("scheduleReconnect(1) only schedules for User 1", () => {
        // Reset attempts
        const s1 = sessionManager.getSession(1);
        const s2 = sessionManager.getSession(2);

        s1.reconnectAttempts = 0;
        s2.reconnectAttempts = 0;

        sessionManager.scheduleReconnect(1);

        assert.ok(s1.reconnectTimer, "session 1 should have a reconnect timer");
        assert.strictEqual(s2.reconnectTimer, null, "session 2 should NOT have a reconnect timer");
        assert.strictEqual(s2.reconnectAttempts, 0, "session 2 attempts should be 0");
    });

    test("Exponential backoff: 3000 → 6000 → 12000 → 24000 → 30000 max", () => {
        assert.strictEqual(sessionManager.getReconnectDelay(0), 3000);
        assert.strictEqual(sessionManager.getReconnectDelay(1), 6000);
        assert.strictEqual(sessionManager.getReconnectDelay(2), 12000);
        assert.strictEqual(sessionManager.getReconnectDelay(3), 24000);
        assert.strictEqual(sessionManager.getReconnectDelay(4), 30000);
        assert.strictEqual(sessionManager.getReconnectDelay(5), 30000);
        assert.strictEqual(sessionManager.getReconnectDelay(10), 30000);
    });

    test("Logged out session does NOT reconnect", () => {
        const s1 = sessionManager.getSession(1);
        s1.isLoggedOut = true;

        sessionManager.scheduleReconnect(1);

        assert.strictEqual(s1.reconnectTimer, null, "logged out session should not have a reconnect timer");

        // Reset
        s1.isLoggedOut = false;
    });

    test("Session statuses include all required values", () => {
        const statuses = sessionManager.getSessionStatuses();
        const required = [
            "idle",
            "starting",
            "qr",
            "pairing",
            "connected",
            "connecting",
            "disconnected",
            "logged_out",
            "error",
        ];

        for (const s of required) {
            assert.ok(
                statuses.includes(s),
                `status "${s}" should be in session statuses`
            );
        }
    });

    // ========================================
    // 5. Database Session Status
    // ========================================

    console.log("\n━━━ 5. Database Session Status ━━━\n");

    test("updateSessionStatus(1, 'connected') persists to database", () => {
        databaseService.updateSessionStatus(1, "connected");

        const session = databaseService.getSession(1);
        assert.ok(session, "session should exist in database");
        assert.strictEqual(session.status, "connected");
    });

    test("updateSessionStatus(2, 'connected') persists to database", () => {
        databaseService.updateSessionStatus(2, "connected");

        const session = databaseService.getSession(2);
        assert.ok(session, "session should exist in database");
        assert.strictEqual(session.status, "connected");
    });

    test("Session 1 status in DB is independent from Session 2", () => {
        databaseService.updateSessionStatus(1, "disconnected");

        const s1 = databaseService.getSession(1);
        const s2 = databaseService.getSession(2);

        assert.strictEqual(s1.status, "disconnected");
        assert.strictEqual(s2.status, "connected", "session 2 should still be connected");
    });

    test("markSessionLoggedOut(1) only marks User 1", () => {
        databaseService.markSessionLoggedOut(1);

        const s1 = databaseService.getSession(1);
        const s2 = databaseService.getSession(2);

        assert.strictEqual(s1.is_logged_out, 1);
        assert.strictEqual(s2.is_logged_out, 0, "session 2 should not be logged out");
    });

    // ========================================
    // 6. Auth Path Isolation
    // ========================================

    console.log("\n━━━ 6. Auth Path Isolation ━━━\n");

    test("Session 1 authPath is sessions/user_1/auth", () => {
        const s1 = sessionManager.getSession(1);
        assert.ok(
            s1.authPath.includes("user_1"),
            `authPath should include user_1, got: ${s1.authPath}`
        );
    });

    test("Session 2 authPath is sessions/user_2/auth", () => {
        const s2 = sessionManager.getSession(2);
        assert.ok(
            s2.authPath.includes("user_2"),
            `authPath should include user_2, got: ${s2.authPath}`
        );
    });

    test("Session 1 and Session 2 have different authPaths", () => {
        const s1 = sessionManager.getSession(1);
        const s2 = sessionManager.getSession(2);

        assert.notStrictEqual(s1.authPath, s2.authPath);
    });

    // ========================================
    // Cleanup
    // ========================================

    console.log("\n━━━ Cleanup ━━━\n");

    // Stop all sessions
    await sessionManager.stopSession(1);
    await sessionManager.stopSession(2);

    // Clean up test database
    try {
        databaseService.closeDatabase?.();
    } catch { }

    try {
        fs.unlinkSync(TEST_DB_FILE);
    } catch { }

    for (const suffix of ["-wal", "-shm"]) {
        const f = TEST_DB_FILE + suffix;
        try {
            fs.unlinkSync(f);
        } catch { }
    }

    // ========================================
    // Summary
    // ========================================

    console.log("\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━");
    console.log("📊 Phase 1 Test Results");
    console.log("━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━");
    console.log(`✅ Passed: ${passed}`);
    console.log(`❌ Failed: ${failed}`);

    if (failures.length > 0) {
        console.log("\n❌ Failures:");
        for (const f of failures) {
            console.log(`  - ${f.name}: ${f.error.message}`);
        }
        process.exit(1);
    } else {
        console.log("\n🎉 All Phase 1 tests passed!");
        process.exit(0);
    }
}

main();