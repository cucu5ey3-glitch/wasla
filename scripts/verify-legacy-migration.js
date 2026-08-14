// ========================================
// Simulate a LEGACY (old) database and verify
// the migration path end-to-end from scratch.
// ========================================
// Builds an old-style DB (users/messages/activities
// WITHOUT user_id), fills it with data, then runs
// initializeDatabase() and asserts everything is
// migrated + preserved. Uses a temp file only.

const path = require("path");
const fs = require("fs");
const Database = require("better-sqlite3");

const TEMP_DB = path.resolve(process.cwd(), "data", "test-legacy-migration.sqlite");
for (const f of [TEMP_DB, TEMP_DB + "-wal", TEMP_DB + "-shm"]) {
    if (fs.existsSync(f)) fs.unlinkSync(f);
}

// ---- Step 1: create a LEGACY DB (old schema, no user_id) ----
const legacy = new Database(TEMP_DB);
legacy.exec(`
    CREATE TABLE users (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        jid TEXT NOT NULL,
        phone TEXT DEFAULT '',
        name TEXT DEFAULT 'مستخدم',
        message_count INTEGER DEFAULT 0,
        last_message TEXT DEFAULT '',
        last_interaction DATETIME,
        blocked INTEGER DEFAULT 0,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );
    CREATE TABLE messages (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        message_id TEXT,
        jid TEXT NOT NULL,
        direction TEXT NOT NULL,
        type TEXT DEFAULT 'text',
        content TEXT DEFAULT '',
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );
    CREATE TABLE activities (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        type TEXT NOT NULL,
        title TEXT NOT NULL,
        description TEXT DEFAULT '',
        jid TEXT,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );
`);
// seed legacy data
legacy.prepare("INSERT INTO users (jid, phone, name, message_count, last_message) VALUES (?, ?, ?, ?, ?)")
    .run("123456789@s.whatsapp.net", "123456789", "Ali", 5, "hello");
legacy.prepare("INSERT INTO users (jid, phone, name, message_count, last_message) VALUES (?, ?, ?, ?, ?)")
    .run("987654321@s.whatsapp.net", "987654321", "Omar", 2, "مرحبا");
legacy.prepare("INSERT INTO messages (jid, direction, content) VALUES (?, ?, ?)")
    .run("123456789@s.whatsapp.net", "incoming", "hello bot");
legacy.prepare("INSERT INTO messages (jid, direction, content) VALUES (?, ?, ?)")
    .run("987654321@s.whatsapp.net", "outgoing", "bye");
legacy.prepare("INSERT INTO activities (type, title, description, jid) VALUES (?, ?, ?, ?)")
    .run("login", "تم تسجيل الدخول", "owner logged in", null);
legacy.close();

const legacyCountsReadonly = new Database(TEMP_DB, { readonly: true });
const legacyCounts = {
    users: legacyCountsReadonly.prepare("SELECT COUNT(*) c FROM users").get().c,
};
legacyCountsReadonly.close();
console.log("Legacy DB seeded. users rows:", legacyCounts.users);

// ---- Step 2: run migration through the real service ----
const sqlite = require("../src/database/sqliteClient");
sqlite.initializeDatabase({ file: TEMP_DB });

const db = sqlite.getDatabase();

// ---- Step 3: assertions ----
let ok = true;
const assert = (cond, msg) => {
    console.log((cond ? "PASS" : "FAIL") + " — " + msg);
    if (!cond) ok = false;
};

for (const t of ["users", "messages", "activities"]) {
    const cols = db.prepare(`PRAGMA table_info(${t})`).all().map(c => c.name);
    assert(cols.includes("user_id"), `${t} has user_id column`);
    assert(
        db.prepare(`SELECT COUNT(*) c FROM ${t}`).get().c ===
        db.prepare(`SELECT COUNT(*) c FROM ${t} WHERE user_id = 1`).get().c,
        `${t} all rows bound to user_id=1`
    );
}

assert(db.prepare("SELECT COUNT(*) c FROM users").get().c === 2, "all 2 users preserved");
assert(db.prepare("SELECT COUNT(*) c FROM messages").get().c === 2, "all 2 messages preserved");
assert(db.prepare("SELECT COUNT(*) c FROM activities").get().c === 1, "all 1 activity preserved");

// owner exists
assert(Boolean(db.prepare("SELECT id FROM app_users WHERE id = 1").get()), "owner app_user id=1 exists");

// indexes exist
const idx = db.prepare("SELECT name FROM sqlite_master WHERE type='index' AND name IN ('idx_users_user_id','idx_messages_user_id','idx_activities_user_id')").all().map(r => r.name);
assert(idx.length === 3, `user_id indexes created: ${idx.join(",")}`);

// user_id defaults on new inserts
const newId = sqlite.upsertUser({ jid: "555@s.whatsapp.net", name: "New" });
assert(newId.user_id === 1, "new insert defaults user_id=1 (backward compat)");

// isolation: user 2 insert stays separate
sqlite.upsertUser({ userId: 2, jid: "555@s.whatsapp.net", name: "New2" });
assert(db.prepare("SELECT COUNT(*) c FROM users WHERE user_id=1 AND jid='555@s.whatsapp.net'").get().c === 1, "user1 row exists");
assert(db.prepare("SELECT COUNT(*) c FROM users WHERE user_id=2 AND jid='555@s.whatsapp.net'").get().c === 1, "user2 row exists");

// cleanup
sqlite.closeDatabase();
const cleanupFiles = [TEMP_DB, TEMP_DB + "-wal", TEMP_DB + "-shm"];
for (const f of cleanupFiles) {
    try {
        if (fs.existsSync(f)) fs.unlinkSync(f);
    } catch (e) {
        console.log("cleanup skipped:", f, e.code);
    }
}

console.log("\n" + (ok ? "LEGACY_MIGRATION_OK" : "LEGACY_MIGRATION_FAILED"));
process.exit(ok ? 0 : 1);
