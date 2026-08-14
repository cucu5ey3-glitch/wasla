// ========================================
// Verify Migration on the REAL database
// ========================================
// 1. Captures the "before" schema + row counts (read-only)
// 2. Runs initializeDatabase() (createTables + runMigrations)
// 3. Verifies user_id columns exist and all data is preserved

const fs = require("fs");
const Database = require("better-sqlite3");
const sqlite = require("../src/database/sqliteClient");

const DB_PATH = "./data/bot.sqlite";

function getSchema(db, table) {
    return db
        .prepare(`PRAGMA table_info(${table})`)
        .all()
        .map(c => c.name);
}

function getCounts(db) {
    const tables = ["app_users", "whatsapp_sessions", "users", "messages", "activities"];
    const counts = {};
    for (const t of tables) {
        const exists = db.prepare(
            "SELECT 1 FROM sqlite_master WHERE type='table' AND name=?"
        ).get(t);
        counts[t] = exists
            ? db.prepare(`SELECT COUNT(*) c FROM ${t}`).get().c
            : -1;
    }
    return counts;
}

// ---- Step 1: capture BEFORE state (read-only) ----
const beforeDb = new Database(DB_PATH, { readonly: true });
const before = {
    exists: fs.existsSync(DB_PATH),
    usersCols: getSchema(beforeDb, "users"),
    messagesCols: getSchema(beforeDb, "messages"),
    activitiesCols: getSchema(beforeDb, "activities"),
    counts: getCounts(beforeDb),
};
beforeDb.close();

console.log("=== BEFORE ===");
console.log("DB exists:", before.exists);
console.log("users cols:", JSON.stringify(before.usersCols));
console.log("messages cols:", JSON.stringify(before.messagesCols));
console.log("activities cols:", JSON.stringify(before.activitiesCols));
console.log("row counts:", JSON.stringify(before.counts));

// ---- Step 2: run the real migration path ----
console.log("\n=== RUNNING initializeDatabase() on real DB ===");
const info = sqlite.initializeDatabase();
console.log("init result:", JSON.stringify(info));

// ---- Step 3: verify AFTER state ----
const afterDb = sqlite.getDatabase();
const after = {
    usersCols: getSchema(afterDb, "users"),
    messagesCols: getSchema(afterDb, "messages"),
    activitiesCols: getSchema(afterDb, "activities"),
    counts: getCounts(afterDb),
};

console.log("\n=== AFTER ===");
console.log("users cols:", JSON.stringify(after.usersCols));
console.log("messages cols:", JSON.stringify(after.messagesCols));
console.log("activities cols:", JSON.stringify(after.activitiesCols));
console.log("row counts:", JSON.stringify(after.counts));

// ---- Step 4: assertions ----
let ok = true;
const assert = (cond, msg) => {
    console.log((cond ? "PASS" : "FAIL") + " — " + msg);
    if (!cond) ok = false;
};

assert(
    after.usersCols.includes("user_id"),
    "users table has user_id column"
);
assert(
    after.messagesCols.includes("user_id"),
    "messages table has user_id column"
);
assert(
    after.activitiesCols.includes("user_id"),
    "activities table has user_id column"
);

for (const t of Object.keys(before.counts)) {
    const beforeCount = before.counts[t];
    const afterCount = after.counts[t];
    if (beforeCount === -1) {
        // Table did not exist before; it should exist now (or be optional)
        assert(
            afterCount >= 0,
            `table ${t} created by migration (${afterCount} rows)`
        );
    } else if (t === "app_users") {
        // app_users migration is idempotent: it only ever creates
        // the default owner account (id=1) and never loses rows.
        assert(
            afterCount >= beforeCount,
            `table ${t} rows never lost (${beforeCount} -> ${afterCount})`
        );
    } else {
        assert(
            beforeCount === afterCount,
            `table ${t} preserved all rows (${beforeCount} -> ${afterCount})`
        );
    }
}

// Verify rows were bound to user_id = 1
const boundUsers = afterDb
    .prepare("SELECT COUNT(*) c FROM users WHERE user_id = 1")
    .get().c;
assert(
    boundUsers === after.counts.users,
    `all users rows bound to user_id=1 (${boundUsers}/${after.counts.users})`
);

// Verify owner app_user exists
const owner = afterDb
    .prepare("SELECT id FROM app_users WHERE id = 1")
    .get();
assert(Boolean(owner), "default owner app_user id=1 exists");

// Verify indexes were created
const indexes = afterDb
    .prepare("SELECT name FROM sqlite_master WHERE type='index' AND name LIKE 'idx_%'")
    .all()
    .map(r => r.name);
console.log("\nindexes:", JSON.stringify(indexes));
assert(
    indexes.includes("idx_users_user_id"),
    "idx_users_user_id index created"
);
assert(
    indexes.includes("idx_messages_user_id"),
    "idx_messages_user_id index created"
);

console.log("\n" + (ok ? "ALL_MIGRATION_CHECKS_PASSED" : "MIGRATION_CHECKS_FAILED"));
process.exit(ok ? 0 : 1);
