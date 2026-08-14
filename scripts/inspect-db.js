const Database = require("better-sqlite3");
const db = new Database("data/bot.sqlite", { readonly: true });

const tables = db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all();
console.log("TABLES:", JSON.stringify(tables, null, 2));

for (const t of tables) {
    if (["app_users", "whatsapp_sessions", "users", "messages", "activities"].includes(t.name)) {
        const cols = db.prepare("PRAGMA table_info(" + t.name + ")").all();
        console.log("\n=== " + t.name + " ===");
        console.log(JSON.stringify(cols, null, 2));

        const count = db.prepare("SELECT COUNT(*) as c FROM " + t.name).get();
        console.log("ROW COUNT:", count.c);
    }
}

db.close();