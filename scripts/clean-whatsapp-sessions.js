// SAFE WhatsApp session cleanup.
// Deletes ONLY WhatsApp auth/session data (sessions/user_*/auth/).
// NEVER touches: app_users, bot_settings, users, dashboard data,
// DB schema, JWT, config, api data, or the database itself.
const fs = require("fs");
const path = require("path");

const ROOT = path.join(__dirname, "..");
const SESSIONS = path.join(ROOT, "sessions");

function safeDeleteSessions() {
    let deleted = 0;
    if (!fs.existsSync(SESSIONS)) {
        console.log("[cleanup] no sessions/ dir — nothing to remove");
        return deleted;
    }
    for (const entry of fs.readdirSync(SESSIONS)) {
        const full = path.join(SESSIONS, entry);
        // Only remove user_<id> folders (WhatsApp auth data).
        if (/^user_\d+$/.test(entry)) {
            fs.rmSync(full, { recursive: true, force: true });
            deleted++;
            console.log("[cleanup] removed WhatsApp session:", entry);
        } else {
            console.log("[cleanup] SKIP (not a WhatsApp user folder):", entry);
        }
    }
    return deleted;
}

// Also remove any stray pairing-debug / temp state files we created.
const tempFiles = ["logs/pairing-debug.log", "logs/debug-pairing.out"];
for (const f of tempFiles) {
    const p = path.join(ROOT, f);
    if (fs.existsSync(p)) {
        fs.rmSync(p, { force: true });
        console.log("[cleanup] removed temp file:", f);
    }
}

const n = safeDeleteSessions();
console.log(`[cleanup] done. removed ${n} WhatsApp session folder(s).`);
console.log("[cleanup] app_users / bot_settings / DB untouched.");
