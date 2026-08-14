const path = require("path");
const fs = require("fs");
const crypto = require("crypto");
const Database = require("better-sqlite3");

// ========================================
// Database Path
// ========================================

function getDatabaseFile(customPath) {
    if (customPath) {
        return path.resolve(
            process.cwd(),
            customPath
        );
    }

    return path.resolve(
        process.cwd(),
        "data",
        "bot.sqlite"
    );
}

// ========================================
// Ensure Database Folder
// ========================================

function ensureDatabaseFolder(file) {
    const folder = path.dirname(file);

    if (!fs.existsSync(folder)) {
        fs.mkdirSync(folder, {
            recursive: true,
        });
    }

    return folder;
}

// ========================================
// Database Instance
// ========================================

let db = null;

// ========================================
// Default Owner User ID
// ========================================
// Used for backward compatibility:
// existing rows without user_id are bound to this account.

const DEFAULT_OWNER_USER_ID = 1;

// ========================================
// Initialize Database
// ========================================

function initializeDatabase(options = {}) {
    const sqliteFile = getDatabaseFile(
        options.file ||
        options.databaseFile
    );

    ensureDatabaseFolder(sqliteFile);

    if (!db) {
        db = new Database(sqliteFile);

        db.pragma("journal_mode = WAL");
        db.pragma("foreign_keys = ON");

        createTables();
        runMigrations();
    }

    return {
        file: sqliteFile,
        initialized: true,
        exists: true,
        size: getDatabaseSize(sqliteFile),
    };
}

// ========================================
// Create Tables
// ========================================

function createTables() {
    if (!db) {
        throw new Error(
            "Database is not initialized"
        );
    }

    // ========================================
    // Step 1: Create Tables ONLY
    // ========================================
    // Separate table creation from index creation.
    // Old databases may lack columns like user_id,
    // so indexes must be created AFTER ensureColumn().
    db.exec(`
        CREATE TABLE IF NOT EXISTS app_users (
            id INTEGER PRIMARY KEY AUTOINCREMENT,

            name TEXT DEFAULT '',

            phone TEXT DEFAULT '',

            plan TEXT DEFAULT 'free',

            status TEXT DEFAULT 'active',

            created_at DATETIME DEFAULT CURRENT_TIMESTAMP,

            updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
        );

        CREATE TABLE IF NOT EXISTS whatsapp_sessions (
            id INTEGER PRIMARY KEY AUTOINCREMENT,

            user_id INTEGER NOT NULL UNIQUE,

            status TEXT DEFAULT 'idle',

            qr TEXT,

            last_connected_at DATETIME,

            last_disconnected_at DATETIME,

            reconnect_attempts INTEGER DEFAULT 0,

            is_logged_out INTEGER DEFAULT 0,

            created_at DATETIME DEFAULT CURRENT_TIMESTAMP,

            updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
        );

        CREATE TABLE IF NOT EXISTS users (
            id INTEGER PRIMARY KEY AUTOINCREMENT,

            user_id INTEGER DEFAULT 1,

            jid TEXT NOT NULL,

            phone TEXT DEFAULT '',

            name TEXT DEFAULT 'مستخدم',

            message_count INTEGER DEFAULT 0,

            last_message TEXT DEFAULT '',

            last_interaction DATETIME,

            blocked INTEGER DEFAULT 0,

            created_at DATETIME DEFAULT CURRENT_TIMESTAMP,

            updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,

            UNIQUE(user_id, jid)
        );

        CREATE TABLE IF NOT EXISTS messages (
            id INTEGER PRIMARY KEY AUTOINCREMENT,

            user_id INTEGER DEFAULT 1,

            message_id TEXT,

            jid TEXT NOT NULL,

            direction TEXT NOT NULL,

            type TEXT DEFAULT 'text',

            content TEXT DEFAULT '',

            created_at DATETIME DEFAULT CURRENT_TIMESTAMP
        );

        CREATE TABLE IF NOT EXISTS activities (
            id INTEGER PRIMARY KEY AUTOINCREMENT,

            user_id INTEGER DEFAULT 1,

            type TEXT NOT NULL,

            title TEXT NOT NULL,

            description TEXT DEFAULT '',

            jid TEXT,

            created_at DATETIME DEFAULT CURRENT_TIMESTAMP
        );

        CREATE TABLE IF NOT EXISTS bot_settings (
            id INTEGER PRIMARY KEY AUTOINCREMENT,

            user_id INTEGER NOT NULL UNIQUE,

            enabled INTEGER DEFAULT 1,

            reply_private INTEGER DEFAULT 1,

            reply_groups INTEGER DEFAULT 0,

            reply_mentions INTEGER DEFAULT 1,

            reply_commands INTEGER DEFAULT 1,

            response_style TEXT DEFAULT 'balanced',

            system_prompt TEXT DEFAULT '',

            reply_delay INTEGER DEFAULT 0,

            group_mode TEXT DEFAULT 'all',

            allowed_groups TEXT DEFAULT '[]',

            blocked_groups TEXT DEFAULT '[]',

            blocked_users TEXT DEFAULT '[]',

            trigger_keywords TEXT DEFAULT '[]',

            ignore_keywords TEXT DEFAULT '[]',

            created_at DATETIME DEFAULT CURRENT_TIMESTAMP,

            updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,

            FOREIGN KEY (user_id) REFERENCES app_users(id) ON DELETE CASCADE
        );

        CREATE TABLE IF NOT EXISTS verification_codes (
            id INTEGER PRIMARY KEY AUTOINCREMENT,

            user_id INTEGER NOT NULL,

            -- Stored HASHED (scrypt). Raw code is never persisted.
            code_hash TEXT NOT NULL,

            -- Opaque single-use token returned to the client to scope the
            -- /api/auth/verify + /api/auth/resend-verification calls.
            verify_token TEXT NOT NULL,

            attempts INTEGER DEFAULT 0,

            expires_at DATETIME NOT NULL,

            created_at DATETIME DEFAULT CURRENT_TIMESTAMP,

            FOREIGN KEY (user_id) REFERENCES app_users(id) ON DELETE CASCADE
        );
    `);

    // ========================================
    // Step 2: Migration Protection
    // ========================================
    // Ensure required columns exist on OLD databases.
    // ALTER TABLE ADD COLUMN preserves existing data.

    ensureColumn(
        "users",
        "user_id",
        "INTEGER DEFAULT 1"
    );

    ensureColumn(
        "users",
        "jid",
        "TEXT"
    );

    ensureColumn(
        "users",
        "phone",
        "TEXT DEFAULT ''"
    );

    ensureColumn(
        "users",
        "name",
        "TEXT DEFAULT 'مستخدم'"
    );

    ensureColumn(
        "users",
        "message_count",
        "INTEGER DEFAULT 0"
    );

    ensureColumn(
        "users",
        "last_message",
        "TEXT DEFAULT ''"
    );

    ensureColumn(
        "users",
        "last_interaction",
        "DATETIME"
    );

    ensureColumn(
        "users",
        "blocked",
        "INTEGER DEFAULT 0"
    );

    ensureColumn(
        "users",
        "created_at",
        "DATETIME DEFAULT CURRENT_TIMESTAMP"
    );

    ensureColumn(
        "users",
        "updated_at",
        "DATETIME DEFAULT CURRENT_TIMESTAMP"
    );

    ensureColumn(
        "messages",
        "user_id",
        "INTEGER DEFAULT 1"
    );

    ensureColumn(
        "activities",
        "user_id",
        "INTEGER DEFAULT 1"
    );

    ensureColumn(
        "app_users",
        "password",
        "TEXT DEFAULT ''"
    );

    ensureColumn(
        "app_users",
        "is_admin",
        "INTEGER DEFAULT 0"
    );

    ensureColumn(
        "app_users",
        "last_login_at",
        "DATETIME"
    );

    ensureColumn(
        "app_users",
        "is_verified",
        "INTEGER DEFAULT 0"
    );

    // ========================================
    // Step 3: Create Indexes
    // ========================================
    // MUST run after ensureColumn(): on old databases
    // the columns did not exist yet when the tables
    // were originally created, so CREATE INDEX would
    // have failed. Now the columns are guaranteed.

    db.exec(`
        CREATE INDEX IF NOT EXISTS idx_app_users_phone
        ON app_users(phone);

        CREATE INDEX IF NOT EXISTS idx_app_users_status
        ON app_users(status);

        CREATE INDEX IF NOT EXISTS idx_whatsapp_sessions_user_id
        ON whatsapp_sessions(user_id);

        CREATE INDEX IF NOT EXISTS idx_whatsapp_sessions_status
        ON whatsapp_sessions(status);

        CREATE INDEX IF NOT EXISTS idx_users_jid
        ON users(jid);

        CREATE INDEX IF NOT EXISTS idx_users_user_id
        ON users(user_id);

        CREATE INDEX IF NOT EXISTS idx_users_phone
        ON users(phone);

        CREATE INDEX IF NOT EXISTS idx_users_updated_at
        ON users(updated_at);

        CREATE INDEX IF NOT EXISTS idx_users_last_interaction
        ON users(last_interaction);

        CREATE INDEX IF NOT EXISTS idx_messages_jid
        ON messages(jid);

        CREATE INDEX IF NOT EXISTS idx_messages_user_id
        ON messages(user_id);

        CREATE INDEX IF NOT EXISTS idx_messages_created_at
        ON messages(created_at);

        CREATE INDEX IF NOT EXISTS idx_messages_direction
        ON messages(direction);

        CREATE INDEX IF NOT EXISTS idx_messages_message_id
        ON messages(message_id);

        CREATE INDEX IF NOT EXISTS idx_activities_created_at
        ON activities(created_at);

        CREATE INDEX IF NOT EXISTS idx_activities_user_id
        ON activities(user_id);

        CREATE INDEX IF NOT EXISTS idx_activities_type
        ON activities(type);

        CREATE INDEX IF NOT EXISTS idx_activities_jid
        ON activities(jid);

        CREATE INDEX IF NOT EXISTS idx_bot_settings_user_id
        ON bot_settings(user_id);
    `);
}

// ========================================
// Run Migrations
// ========================================
// Safe migrations that preserve existing data.
// Existing rows without user_id are bound to the
// default owner account (user_id = 1).

function runMigrations() {
    if (!db) {
        return;
    }

    // 1. Ensure default owner app_user exists
    const ownerExists =
        db.prepare(`
            SELECT id FROM app_users WHERE id = ?
        `).get(DEFAULT_OWNER_USER_ID);

    if (!ownerExists) {
        db.prepare(`
            INSERT OR IGNORE INTO app_users (
                id,
                name,
                phone,
                plan,
                status
            )
            VALUES (
                ?,
                'Owner',
                '',
                'owner',
                'active'
            )
        `).run(DEFAULT_OWNER_USER_ID);
    }

    // 2. Bind existing users rows to default owner
    db.prepare(`
        UPDATE users
        SET user_id = ?
        WHERE user_id IS NULL OR user_id = 0
    `).run(DEFAULT_OWNER_USER_ID);

    // 3. Bind existing messages rows to default owner
    db.prepare(`
        UPDATE messages
        SET user_id = ?
        WHERE user_id IS NULL OR user_id = 0
    `).run(DEFAULT_OWNER_USER_ID);

    // 4. Bind existing activities rows to default owner
    db.prepare(`
        UPDATE activities
        SET user_id = ?
        WHERE user_id IS NULL OR user_id = 0
    `).run(DEFAULT_OWNER_USER_ID);

    // 5. Remove duplicate users rows that may exist
    //    from before the UNIQUE(user_id, jid) constraint.
    //    Keep the row with the highest id (most recent).
    db.exec(`
        DELETE FROM users
        WHERE id NOT IN (
            SELECT MAX(id)
            FROM users
            GROUP BY user_id, jid
        )
    `);
}

// ========================================
// Ensure Column
// ========================================

function ensureColumn(
    table,
    column,
    definition
) {
    if (!db) {
        return;
    }

    const columns =
        db.prepare(
            `PRAGMA table_info(${table})`
        ).all();

    const exists =
        columns.some(
            item =>
                item.name === column
        );

    if (!exists) {
        try {
            db.exec(`
                ALTER TABLE ${table}
                ADD COLUMN ${column}
                ${definition}
            `);
        } catch (error) {
            // Ignore migration errors
        }
    }
}

// ========================================
// Get Database
// ========================================

function getDatabase() {
    if (!db) {
        throw new Error(
            "Database has not been initialized"
        );
    }

    return db;
}

// ========================================
// Normalize Phone
// ========================================

function normalizePhone(jid) {
    if (!jid) {
        return "";
    }

    return String(jid)
        .split("@")[0]
        .split(":")[0]
        .replace(/\D/g, "");
}

// ========================================
// Normalize User ID
// ========================================
// Backward compatible: if userId is missing,
// fall back to the default owner account.

function normalizeUserId(userId) {
    const parsed =
        Number(userId);

    if (
        Number.isInteger(parsed) &&
        parsed > 0
    ) {
        return parsed;
    }

    return DEFAULT_OWNER_USER_ID;
}

// ========================================
// Normalize Phone For Storage / Lookup
// ========================================
// The single source of truth for how a phone number is stored and
// looked up. Without this, the SAME person could register twice: once
// with the local Egyptian format ("01xxxxxxxxx") and once with the
// international format ("201xxxxxxxxx" / "+20..."). findAppUserByPhone
// matched literally, so it failed to detect the duplicate and allowed a
// second account to be created.
//
// Rules (best-effort, never throws and never returns empty for a
// non-empty input — falls back to raw digits so existing rows still
// match):
//   - strip everything except digits
//   - a leading "20" already present => keep as-is (international, no +)
//   - a leading "0" (local Egyptian) => replace with "20"
//   - otherwise (no country code) => prefix "20"
// This guarantees "01093369464" and "201093369464" collapse to the
// SAME canonical key.

function normalizePhoneForStorage(input) {
    const digits = String(input || "")
        .replace(/[^\d]/g, "")
        .trim();

    if (!digits) {
        return "";
    }

    if (digits.startsWith("20")) {
        return digits;
    }

    if (digits.startsWith("0")) {
        return "20" + digits.slice(1);
    }

    // No country code at all — assume Egypt (+20).
    return "20" + digits;
}

// ========================================
// App Users
// ========================================

function createAppUser({
    name = "",
    phone = "",
    password = "",
    plan = "free",
    status = "active",
    isAdmin = 0,
}) {
    const database =
        getDatabase();

    const result =
        database.prepare(`
            INSERT INTO app_users (
                name,
                phone,
                password,
                plan,
                status,
                is_admin
            )
            VALUES (
                @name,
                @phone,
                @password,
                @plan,
                @status,
                @isAdmin
            )
        `).run({
            name: String(name || "").trim(),
            phone: normalizePhoneForStorage(phone),
            password: String(password || ""),
            plan: String(plan || "free").trim(),
            status: String(status || "active").trim(),
            isAdmin: isAdmin ? 1 : 0,
        });

    return Number(result.lastInsertRowid);
}

function getAppUser(userId) {
    const database =
        getDatabase();

    const normalizedUserId =
        normalizeUserId(userId);

    return database.prepare(`
        SELECT
            id,
            name,
            phone,
            plan,
            status,
            is_admin,
            last_login_at,
            created_at,
            updated_at
        FROM app_users
        WHERE id = ?
    `).get(normalizedUserId) || null;
}

function getAppUsers() {
    const database =
        getDatabase();

    return database.prepare(`
        SELECT
            id,
            name,
            phone,
            plan,
            status,
            is_admin,
            last_login_at,
            created_at,
            updated_at
        FROM app_users
        ORDER BY id ASC
    `).all();
}

function updateAppUser(
    userId,
    updates = {}
) {
    const database =
        getDatabase();

    const normalizedUserId =
        normalizeUserId(userId);

    const allowedFields = [
        "name",
        "phone",
        "password",
        "plan",
        "status",
        "is_admin",
    ];

    const sets = [];
    const params = {
        userId: normalizedUserId,
    };

    for (const field of allowedFields) {
        if (
            updates[field] !== undefined &&
            updates[field] !== null
        ) {
            sets.push(
                `${field} = @${field}`
            );

            if (field === "is_admin") {
                params[field] =
                    updates[field] ? 1 : 0;
            } else {
                params[field] =
                    String(updates[field]).trim();
            }
        }
    }

    if (sets.length === 0) {
        return false;
    }

    sets.push(
        "updated_at = CURRENT_TIMESTAMP"
    );

    const result =
        database.prepare(`
            UPDATE app_users
            SET ${sets.join(", ")}
            WHERE id = @userId
        `).run(params);

    return result.changes > 0;
}

function deleteAppUser(userId) {
    const database =
        getDatabase();

    const normalizedUserId =
        normalizeUserId(userId);

    if (normalizedUserId === DEFAULT_OWNER_USER_ID) {
        return false;
    }

    const result =
        database.prepare(`
            DELETE FROM app_users
            WHERE id = ?
        `).run(normalizedUserId);

    return result.changes > 0;
}

// ========================================
// Auth (Dashboard Login)
// ========================================
// Passwords are stored as scrypt hashes:
//   "scrypt$<salt_hex>$<hash_hex>"
// No plaintext is ever stored.

function hashPassword(password, keylen = 64) {
    return new Promise((resolve, reject) => {
        try {
            const salt =
                crypto.randomBytes(16).toString("hex");

            crypto.scrypt(
                String(password || ""),
                salt,
                keylen,
                (error, derivedKey) => {
                    if (error) {
                        reject(error);
                        return;
                    }

                    resolve(
                        `scrypt$${salt}$${derivedKey.toString("hex")}`
                    );
                }
            );
        } catch (error) {
            reject(error);
        }
    });
}

function verifyPassword(password, storedHash) {
    return new Promise((resolve) => {
        try {
            if (!storedHash) {
                resolve(false);
                return;
            }

            const parts =
                String(storedHash).split("$");

            if (
                parts.length !== 3 ||
                parts[0] !== "scrypt"
            ) {
                resolve(false);
                return;
            }

            const salt = parts[1];
            const expected =
                Buffer.from(parts[2], "hex");

            crypto.scrypt(
                String(password || ""),
                salt,
                expected.length,
                (error, derivedKey) => {
                    if (error) {
                        resolve(false);
                        return;
                    }

                    resolve(
                        expected.length ===
                        derivedKey.length &&
                        crypto.timingSafeEqual(
                            expected,
                            derivedKey
                        )
                    );
                }
            );
        } catch {
            resolve(false);
        }
    });
}

function findAppUserByPhone(phone) {
    const database =
        getDatabase();

    if (!phone) {
        return null;
    }

    const normalizedPhone =
        normalizePhoneForStorage(phone);

    if (!normalizedPhone) {
        return null;
    }

    // Includes the password hash so the
    // login flow can verify credentials.
    return database.prepare(`
        SELECT
            id,
            name,
            phone,
            password,
            plan,
            status,
            is_admin,
            last_login_at,
            created_at,
            updated_at
        FROM app_users
        WHERE phone = ?
        ORDER BY id ASC
        LIMIT 1
    `).get(normalizedPhone) || null;
}

function updateAppUserLogin(userId) {
    const database =
        getDatabase();

    const normalizedUserId =
        normalizeUserId(userId);

    const result =
        database.prepare(`
            UPDATE app_users
            SET
                last_login_at = CURRENT_TIMESTAMP,
                updated_at = CURRENT_TIMESTAMP
            WHERE id = ?
        `).run(normalizedUserId);

    return result.changes > 0;
}

// ========================================
// Verification Codes (account verification)
// ========================================

const VERIFICATION = require("../services/verificationService");

function setIsVerified(userId, value) {
    const database = getDatabase();
    const normalizedUserId = normalizeUserId(userId);
    database.prepare(`
        UPDATE app_users
        SET is_verified = ?, updated_at = CURRENT_TIMESTAMP
        WHERE id = ?
    `).run(value ? 1 : 0, normalizedUserId);
    return database.prepare(`SELECT is_verified FROM app_users WHERE id = ?`).get(normalizedUserId)?.is_verified === 1;
}

function getIsVerified(userId) {
    const database = getDatabase();
    const normalizedUserId = normalizeUserId(userId);
    const row = database.prepare(`SELECT is_verified FROM app_users WHERE id = ?`).get(normalizedUserId);
    return !!row?.is_verified;
}

// Invalidate any prior codes for this user (single active code at a time).
function createVerificationCode(userId) {
    const database = getDatabase();
    const normalizedUserId = normalizeUserId(userId);
    const rawCode = VERIFICATION.generateCode();
    const codeHash = VERIFICATION.hashCode(rawCode);
    const verifyToken = require("crypto").randomBytes(24).toString("hex");
    const expiresAt = new Date(Date.now() + VERIFICATION.CODE_TTL_MS).toISOString();

    database.prepare(`DELETE FROM verification_codes WHERE user_id = ?`).run(normalizedUserId);
    database.prepare(`
        INSERT INTO verification_codes (user_id, code_hash, verify_token, attempts, expires_at)
        VALUES (?, ?, ?, 0, ?)
    `).run(normalizedUserId, codeHash, verifyToken, expiresAt);

    return { rawCode, verifyToken, expiresAt };
}

// Returns the active (non-expired) code row for a verify_token, or null.
function getVerificationCodeByToken(verifyToken) {
    const database = getDatabase();
    if (!verifyToken) return null;
    const row = database.prepare(`
        SELECT * FROM verification_codes WHERE verify_token = ?
    `).get(verifyToken);
    if (!row) return null;
    if (new Date(row.expires_at).getTime() < Date.now()) return null;
    return row;
}

// Constant-time verify. Returns { ok, locked }.
function verifyVerificationCode(verifyToken, rawCode) {
    const database = getDatabase();
    const row = getVerificationCodeByToken(verifyToken);
    if (!row) return { ok: false, locked: false, reason: "not_found" };

    if (row.attempts >= VERIFICATION.MAX_ATTEMPTS) {
        // Lock: invalidate the code so it cannot be brute-forced.
        database.prepare(`DELETE FROM verification_codes WHERE id = ?`).run(row.id);
        return { ok: false, locked: true, reason: "locked" };
    }

    const expected = Buffer.from(row.code_hash, "hex");
    const candidate = VERIFICATION.hashCode(rawCode);
    // Re-hash candidate to a buffer for timing-safe compare.
    const candBuf = (() => {
        try { return require("crypto").scryptSync(String(rawCode || ""), "verification-code", 32); }
        catch { return Buffer.alloc(0); }
    })();

    const match = expected.length === candBuf.length && require("crypto").timingSafeEqual(expected, candBuf);

    if (match) {
        database.prepare(`DELETE FROM verification_codes WHERE id = ?`).run(row.id);
        return { ok: true, locked: false };
    }

    database.prepare(`
        UPDATE verification_codes SET attempts = attempts + 1 WHERE id = ?
    `).run(row.id);

    const updated = database.prepare(`SELECT attempts FROM verification_codes WHERE id = ?`).get(row.id);
    if (updated && updated.attempts >= VERIFICATION.MAX_ATTEMPTS) {
        database.prepare(`DELETE FROM verification_codes WHERE id = ?`).run(row.id);
        return { ok: false, locked: true, reason: "locked" };
    }
    return { ok: false, locked: false, reason: "invalid" };
}

function getLastVerificationCreatedAt(userId) {
    const database = getDatabase();
    const normalizedUserId = normalizeUserId(userId);
    const row = database.prepare(`
        SELECT created_at FROM verification_codes WHERE user_id = ? ORDER BY id DESC LIMIT 1
    `).get(normalizedUserId);
    return row ? new Date(row.created_at).getTime() : 0;
}

// Returns the active (non-expired) code token for a user, or null.
// Used so login/verify handoff reuses the SAME code the client already has.
function getActiveVerificationToken(userId) {
    const database = getDatabase();
    const normalizedUserId = normalizeUserId(userId);
    const rows = database.prepare(`
        SELECT * FROM verification_codes WHERE user_id = ?
    `).all(normalizedUserId);
    for (const row of rows) {
        if (new Date(row.expires_at).getTime() >= Date.now()) return row.verify_token;
    }
    return null;
}

// ========================================
// WhatsApp Sessions
// ========================================

function upsertSession({
    userId,
    status = "idle",
    qr = null,
    reconnectAttempts = 0,
    isLoggedOut = false,
}) {
    const database =
        getDatabase();

    const normalizedUserId =
        normalizeUserId(userId);

    const existing =
        database.prepare(`
            SELECT id
            FROM whatsapp_sessions
            WHERE user_id = ?
        `).get(normalizedUserId);

    if (!existing) {
        const result =
            database.prepare(`
                INSERT INTO whatsapp_sessions (
                    user_id,
                    status,
                    qr,
                    reconnect_attempts,
                    is_logged_out
                )
                VALUES (
                    @userId,
                    @status,
                    @qr,
                    @reconnectAttempts,
                    @isLoggedOut
                )
            `).run({
                userId: normalizedUserId,
                status,
                qr,
                reconnectAttempts,
                isLoggedOut: isLoggedOut ? 1 : 0,
            });

        return Number(result.lastInsertRowid);
    }

    database.prepare(`
        UPDATE whatsapp_sessions
        SET
            status = @status,
            qr = @qr,
            reconnect_attempts = @reconnectAttempts,
            is_logged_out = @isLoggedOut,
            updated_at = CURRENT_TIMESTAMP
        WHERE user_id = @userId
    `).run({
        userId: normalizedUserId,
        status,
        qr,
        reconnectAttempts,
        isLoggedOut: isLoggedOut ? 1 : 0,
    });

    return existing.id;
}

function getSession(userId) {
    const database =
        getDatabase();

    const normalizedUserId =
        normalizeUserId(userId);

    return database.prepare(`
        SELECT
            id,
            user_id,
            status,
            qr,
            last_connected_at,
            last_disconnected_at,
            reconnect_attempts,
            is_logged_out,
            created_at,
            updated_at
        FROM whatsapp_sessions
        WHERE user_id = ?
    `).get(normalizedUserId) || null;
}

function getAllSessions() {
    const database =
        getDatabase();

    return database.prepare(`
        SELECT
            id,
            user_id,
            status,
            qr,
            last_connected_at,
            last_disconnected_at,
            reconnect_attempts,
            is_logged_out,
            created_at,
            updated_at
        FROM whatsapp_sessions
        ORDER BY user_id ASC
    `).all();
}

function updateSessionStatus(
    userId,
    status
) {
    const database =
        getDatabase();

    const normalizedUserId =
        normalizeUserId(userId);

    const existing =
        database.prepare(`
            SELECT id
            FROM whatsapp_sessions
            WHERE user_id = ?
        `).get(normalizedUserId);

    if (!existing) {
        // Create the session row if it doesn't exist yet.
        const result =
            database.prepare(`
                INSERT INTO whatsapp_sessions (
                    user_id,
                    status,
                    reconnect_attempts,
                    is_logged_out
                )
                VALUES (
                    @userId,
                    @status,
                    0,
                    0
                )
            `).run({
                userId: normalizedUserId,
                status,
            });

        return Number(result.lastInsertRowid) > 0;
    }

    const result =
        database.prepare(`
            UPDATE whatsapp_sessions
            SET
                status = ?,
                updated_at = CURRENT_TIMESTAMP
            WHERE user_id = ?
        `).run(
            status,
            normalizedUserId
        );

    return result.changes > 0;
}

function updateSessionConnectedAt(
    userId
) {
    const database =
        getDatabase();

    const normalizedUserId =
        normalizeUserId(userId);

    const result =
        database.prepare(`
            UPDATE whatsapp_sessions
            SET
                status = 'connected',
                last_connected_at = CURRENT_TIMESTAMP,
                reconnect_attempts = 0,
                is_logged_out = 0,
                updated_at = CURRENT_TIMESTAMP
            WHERE user_id = ?
        `).run(normalizedUserId);

    return result.changes > 0;
}

function updateSessionPhone(
    userId,
    phone
) {
    const database =
        getDatabase();

    const normalizedUserId =
        normalizeUserId(userId);

    const normalizedPhone =
        String(phone || "")
            .replace(/\D/g, "");

    if (!normalizedPhone) {
        return false;
    }

    const result =
        database.prepare(`
            UPDATE whatsapp_sessions
            SET
                phone = ?,
                updated_at = CURRENT_TIMESTAMP
            WHERE user_id = ?
        `).run(normalizedPhone, normalizedUserId);

    return result.changes > 0;
}

function updateSessionDisconnectedAt(
    userId
) {
    const database =
        getDatabase();

    const normalizedUserId =
        normalizeUserId(userId);

    const result =
        database.prepare(`
            UPDATE whatsapp_sessions
            SET
                status = 'disconnected',
                last_disconnected_at = CURRENT_TIMESTAMP,
                updated_at = CURRENT_TIMESTAMP
            WHERE user_id = ?
        `).run(normalizedUserId);

    return result.changes > 0;
}

function markSessionLoggedOut(
    userId
) {
    const database =
        getDatabase();

    const normalizedUserId =
        normalizeUserId(userId);

    const result =
        database.prepare(`
            UPDATE whatsapp_sessions
            SET
                status = 'logged_out',
                is_logged_out = 1,
                last_disconnected_at = CURRENT_TIMESTAMP,
                updated_at = CURRENT_TIMESTAMP
            WHERE user_id = ?
        `).run(normalizedUserId);

    return result.changes > 0;
}

function deleteSession(userId) {
    const database =
        getDatabase();

    const normalizedUserId =
        normalizeUserId(userId);

    const result =
        database.prepare(`
            DELETE FROM whatsapp_sessions
            WHERE user_id = ?
        `).run(normalizedUserId);

    return result.changes > 0;
}

// ========================================
// Save / Update User
// ========================================

function upsertUser({
    userId,
    jid,
    phone = "",
    name = "مستخدم",
    lastMessage = "",
}) {
    const database =
        getDatabase();

    if (!jid) {
        throw new Error(
            "upsertUser(): jid is required"
        );
    }

    const normalizedUserId =
        normalizeUserId(userId);

    const normalizedPhone =
        phone ||
        normalizePhone(jid);

    const normalizedName =
        String(name || "").trim() ||
        "مستخدم";

    const existing =
        database.prepare(`
            SELECT
                id,
                message_count,
                blocked
            FROM users
            WHERE user_id = ? AND jid = ?
        `).get(
            normalizedUserId,
            jid
        );

    const SELECT_USER = `
        SELECT
            id,
            user_id,
            jid,
            phone,
            name,
            message_count,
            last_message,
            last_interaction,
            blocked,
            created_at,
            updated_at
        FROM users
        WHERE id = ?
    `;

    if (!existing) {
        const result =
            database.prepare(`
                INSERT INTO users (
                    user_id,
                    jid,
                    phone,
                    name,
                    message_count,
                    last_message,
                    last_interaction,
                    blocked,
                    created_at,
                    updated_at
                )
                VALUES (
                    @userId,
                    @jid,
                    @phone,
                    @name,
                    0,
                    @lastMessage,
                    CURRENT_TIMESTAMP,
                    0,
                    CURRENT_TIMESTAMP,
                    CURRENT_TIMESTAMP
                )
            `).run({
                userId: normalizedUserId,
                jid,
                phone: normalizedPhone,
                name: normalizedName,
                lastMessage,
            });

        return database.prepare(SELECT_USER)
            .get(result.lastInsertRowid);
    }

    database.prepare(`
        UPDATE users
        SET
            phone = CASE
                WHEN @phone != ''
                THEN @phone
                ELSE phone
            END,

            name = CASE
                WHEN @name != ''
                AND @name != 'مستخدم'
                THEN @name
                ELSE name
            END,

            last_message = @lastMessage,

            last_interaction =
                CURRENT_TIMESTAMP,

            updated_at =
                CURRENT_TIMESTAMP

        WHERE user_id = @userId AND jid = @jid
    `).run({
        userId: normalizedUserId,
        jid,
        phone: normalizedPhone,
        name: normalizedName,
        lastMessage,
    });

    return database.prepare(SELECT_USER)
        .get(existing.id);
}

// ========================================
// Register User Message
// ========================================

function registerUserMessage({
    userId,
    jid,
    phone = "",
    name = "مستخدم",
    message = "",
}) {
    const database =
        getDatabase();

    if (!jid) {
        throw new Error(
            "registerUserMessage(): jid is required"
        );
    }

    const normalizedUserId =
        normalizeUserId(userId);

    const normalizedPhone =
        phone ||
        normalizePhone(jid);

    const normalizedName =
        String(name || "").trim() ||
        "مستخدم";

    const existing =
        database.prepare(`
            SELECT
                id,
                message_count
            FROM users
            WHERE user_id = ? AND jid = ?
        `).get(
            normalizedUserId,
            jid
        );

    if (!existing) {
        const result =
            database.prepare(`
                INSERT INTO users (
                    user_id,
                    jid,
                    phone,
                    name,
                    message_count,
                    last_message,
                    last_interaction,
                    blocked,
                    created_at,
                    updated_at
                )
                VALUES (
                    @userId,
                    @jid,
                    @phone,
                    @name,
                    1,
                    @message,
                    CURRENT_TIMESTAMP,
                    0,
                    CURRENT_TIMESTAMP,
                    CURRENT_TIMESTAMP
                )
            `).run({
                userId: normalizedUserId,
                jid,
                phone: normalizedPhone,
                name: normalizedName,
                message,
            });

        return result.lastInsertRowid;
    }

    database.prepare(`
        UPDATE users
        SET
            phone = CASE
                WHEN @phone != ''
                THEN @phone
                ELSE phone
            END,

            name = CASE
                WHEN @name != ''
                AND @name != 'مستخدم'
                THEN @name
                ELSE name
            END,

            message_count =
                COALESCE(message_count, 0) + 1,

            last_message =
                @message,

            last_interaction =
                CURRENT_TIMESTAMP,

            updated_at =
                CURRENT_TIMESTAMP

        WHERE user_id = @userId AND jid = @jid
    `).run({
        userId: normalizedUserId,
        jid,
        phone: normalizedPhone,
        name: normalizedName,
        message,
    });

    return existing.id;
}

// ========================================
// Get Users
// ========================================

function getUsers(
    userId,
    limit = 500
) {
    const database =
        getDatabase();

    const normalizedUserId =
        normalizeUserId(userId);

    const safeLimit =
        Math.min(
            Math.max(
                Number(limit) || 500,
                1
            ),
            2000
        );

    return database.prepare(`
        SELECT
            id,
            user_id,
            jid,
            phone,
            name,
            message_count,
            last_message,
            last_interaction,
            blocked,
            created_at,
            updated_at
        FROM users
        WHERE user_id = ?
        ORDER BY
            COALESCE(
                last_interaction,
                updated_at,
                created_at
            ) DESC
        LIMIT ?
    `).all(
        normalizedUserId,
        safeLimit
    );
}

// ========================================
// Get User
// ========================================

function getUser(
    userId,
    jid
) {
    const database =
        getDatabase();

    if (!jid) {
        return null;
    }

    const normalizedUserId =
        normalizeUserId(userId);

    return database.prepare(`
        SELECT
            id,
            user_id,
            jid,
            phone,
            name,
            message_count,
            last_message,
            last_interaction,
            blocked,
            created_at,
            updated_at
        FROM users
        WHERE user_id = ? AND jid = ?
    `).get(
        normalizedUserId,
        jid
    );
}

// ========================================
// Get User By Phone
// ========================================
// adminPanel calls getUser(number) with a phone number.
// This looks up a user by phone for a given tenant.

function getUserByPhone(
    phone,
    userId
) {
    const database =
        getDatabase();

    if (!phone) {
        return null;
    }

    const normalizedUserId =
        normalizeUserId(userId);

    const normalizedPhone =
        normalizePhone(phone);

    if (!normalizedPhone) {
        return null;
    }

    return database.prepare(`
        SELECT
            id,
            user_id,
            jid,
            phone,
            name,
            message_count,
            last_message,
            last_interaction,
            blocked,
            created_at,
            updated_at
        FROM users
        WHERE user_id = ? AND phone = ?
        ORDER BY updated_at DESC
        LIMIT 1
    `).get(
        normalizedUserId,
        normalizedPhone
    ) || null;
}

// ========================================
// Count Users
// ========================================

function getUserCount(
    userId
) {
    const database =
        getDatabase();

    const normalizedUserId =
        normalizeUserId(userId);

    const result =
        database.prepare(`
            SELECT COUNT(*) AS count
            FROM users
            WHERE user_id = ?
        `).get(normalizedUserId);

    return Number(
        result?.count || 0
    );
}

// ========================================
// Count Users (Backward Compatible Alias)
// ========================================
// adminPanel calls getUsersCount() without args.
// Falls back to default owner account.

function getUsersCount(
    userId
) {
    return getUserCount(
        userId
    );
}

// ========================================
// Ban User By Phone
// ========================================
// adminPanel calls banUser(number) without userId.
// Falls back to default owner account.

function banUser(
    phone,
    userId
) {
    const database =
        getDatabase();

    const normalizedUserId =
        normalizeUserId(userId);

    const normalizedPhone =
        normalizePhone(phone);

    if (!normalizedPhone) {
        return false;
    }

    const result =
        database.prepare(`
            UPDATE users
            SET
                blocked = 1,
                updated_at =
                    CURRENT_TIMESTAMP
            WHERE user_id = ?
            AND phone = ?
        `).run(
            normalizedUserId,
            normalizedPhone
        );

    return result.changes > 0;
}

// ========================================
// Unban User By Phone
// ========================================
// adminPanel calls unbanUser(number) without userId.
// Falls back to default owner account.

function unbanUser(
    phone,
    userId
) {
    const database =
        getDatabase();

    const normalizedUserId =
        normalizeUserId(userId);

    const normalizedPhone =
        normalizePhone(phone);

    if (!normalizedPhone) {
        return false;
    }

    const result =
        database.prepare(`
            UPDATE users
            SET
                blocked = 0,
                updated_at =
                    CURRENT_TIMESTAMP
            WHERE user_id = ?
            AND phone = ?
        `).run(
            normalizedUserId,
            normalizedPhone
        );

    return result.changes > 0;
}

// ========================================
// Count Blocked Users
// ========================================

function getBlockedUserCount(
    userId
) {
    const database =
        getDatabase();

    const normalizedUserId =
        normalizeUserId(userId);

    const result =
        database.prepare(`
            SELECT COUNT(*) AS count
            FROM users
            WHERE user_id = ? AND blocked = 1
        `).get(normalizedUserId);

    return Number(
        result?.count || 0
    );
}

// ========================================
// Set User Blocked
// ========================================

function setUserBlocked(
    userId,
    jid,
    blocked = true
) {
    const database =
        getDatabase();

    if (!jid) {
        return false;
    }

    const normalizedUserId =
        normalizeUserId(userId);

    const result =
        database.prepare(`
            UPDATE users
            SET
                blocked = ?,
                updated_at =
                    CURRENT_TIMESTAMP
            WHERE user_id = ? AND jid = ?
        `).run(
            blocked ? 1 : 0,
            normalizedUserId,
            jid
        );

    return result.changes > 0;
}

// ========================================
// Is User Blocked
// ========================================

function isUserBlocked(
    userId,
    jid
) {
    const database =
        getDatabase();

    if (!jid) {
        return false;
    }

    const normalizedUserId =
        normalizeUserId(userId);

    const result =
        database.prepare(`
            SELECT blocked
            FROM users
            WHERE user_id = ? AND jid = ?
        `).get(
            normalizedUserId,
            jid
        );

    return Boolean(
        result?.blocked
    );
}

// ========================================
// Save Message
// ========================================

function saveMessage({
    userId,
    messageId = null,
    jid,
    direction,
    type = "text",
    content = "",
}) {
    const database =
        getDatabase();

    if (!jid) {
        throw new Error(
            "saveMessage(): jid is required"
        );
    }

    const normalizedUserId =
        normalizeUserId(userId);

    const statement =
        database.prepare(`
            INSERT INTO messages (
                user_id,
                message_id,
                jid,
                direction,
                type,
                content
            )
            VALUES (
                @userId,
                @messageId,
                @jid,
                @direction,
                @type,
                @content
            )
        `);

    const result =
        statement.run({
            userId: normalizedUserId,
            messageId,
            jid,
            direction,
            type,
            content,
        });

    return result.lastInsertRowid;
}

// ========================================
// Get Messages
// ========================================

function getMessages(
    userId,
    limit = 100
) {
    const database =
        getDatabase();

    const normalizedUserId =
        normalizeUserId(userId);

    const safeLimit =
        Math.min(
            Math.max(
                Number(limit) || 100,
                1
            ),
            500
        );

    return database.prepare(`
        SELECT
            id,
            user_id,
            message_id,
            jid,
            direction,
            type,
            content,
            created_at
        FROM messages
        WHERE user_id = ?
        ORDER BY id DESC
        LIMIT ?
    `).all(
        normalizedUserId,
        safeLimit
    );
}

// ========================================
// Get Messages By User
// ========================================

function getMessagesByJid(
    userId,
    jid,
    limit = 100
) {
    const database =
        getDatabase();

    if (!jid) {
        return [];
    }

    const normalizedUserId =
        normalizeUserId(userId);

    const safeLimit =
        Math.min(
            Math.max(
                Number(limit) || 100,
                1
            ),
            500
        );

    return database.prepare(`
        SELECT
            id,
            user_id,
            message_id,
            jid,
            direction,
            type,
            content,
            created_at
        FROM messages
        WHERE user_id = ? AND jid = ?
        ORDER BY id DESC
        LIMIT ?
    `).all(
        normalizedUserId,
        jid,
        safeLimit
    );
}

// ========================================
// Recent Messages
// ========================================

function getRecentMessages(
    userId,
    limit = 20
) {
    return getMessages(
        userId,
        limit
    );
}

// ========================================
// Count Messages
// ========================================

function getMessageCount(
    userId
) {
    const database =
        getDatabase();

    const normalizedUserId =
        normalizeUserId(userId);

    const result =
        database.prepare(`
            SELECT COUNT(*) AS count
            FROM messages
            WHERE user_id = ?
        `).get(normalizedUserId);

    return Number(
        result?.count || 0
    );
}

// ========================================
// Count Incoming
// ========================================

function getIncomingMessageCount(
    userId
) {
    const database =
        getDatabase();

    const normalizedUserId =
        normalizeUserId(userId);

    const result =
        database.prepare(`
            SELECT COUNT(*) AS count
            FROM messages
            WHERE user_id = ? AND direction = 'incoming'
        `).get(normalizedUserId);

    return Number(
        result?.count || 0
    );
}

// ========================================
// Count Outgoing
// ========================================

function getOutgoingMessageCount(
    userId
) {
    const database =
        getDatabase();

    const normalizedUserId =
        normalizeUserId(userId);

    const result =
        database.prepare(`
            SELECT COUNT(*) AS count
            FROM messages
            WHERE user_id = ? AND direction = 'outgoing'
        `).get(normalizedUserId);

    return Number(
        result?.count || 0
    );
}

// ========================================
// Save Activity
// ========================================

function saveActivity({
    userId,
    type,
    title = "",
    description = "",
    jid = null,
}) {
    const database =
        getDatabase();

    if (!type) {
        throw new Error(
            "saveActivity(): type is required"
        );
    }

    const safeTitle =
        String(title || "").trim() ||
        type;

    const normalizedUserId =
        normalizeUserId(userId);

    const statement =
        database.prepare(`
            INSERT INTO activities (
                user_id,
                type,
                title,
                description,
                jid
            )
            VALUES (
                @userId,
                @type,
                @title,
                @description,
                @jid
            )
        `);

    const result =
        statement.run({
            userId: normalizedUserId,
            type,
            title: safeTitle,
            description,
            jid,
        });

    return result.lastInsertRowid;
}

// ========================================
// Get Activities
// ========================================

function getActivities(
    userId,
    limit = 50
) {
    const database =
        getDatabase();

    const normalizedUserId =
        normalizeUserId(userId);

    const safeLimit =
        Math.min(
            Math.max(
                Number(limit) || 50,
                1
            ),
            200
        );

    return database.prepare(`
        SELECT
            id,
            user_id,
            type,
            title,
            description,
            jid,
            created_at
        FROM activities
        WHERE user_id = ?
        ORDER BY id DESC
        LIMIT ?
    `).all(
        normalizedUserId,
        safeLimit
    );
}

// ========================================
// Recent Activities
// ========================================

function getRecentActivities(
    userId,
    limit = 20
) {
    return getActivities(
        userId,
        limit
    );
}

// ========================================
// Clear Activities
// ========================================

function clearActivities(
    userId
) {
    const database =
        getDatabase();

    const normalizedUserId =
        normalizeUserId(userId);

    const result =
        database.prepare(`
            DELETE FROM activities
            WHERE user_id = ?
        `).run(normalizedUserId);

    return result.changes;
}

// ========================================
// Database Size
// ========================================

function getDatabaseSize(
    customPath
) {
    const file =
        getDatabaseFile(customPath);

    if (!fs.existsSync(file)) {
        return 0;
    }

    try {
        return fs.statSync(file).size;
    } catch {
        return 0;
    }
}

// ========================================
// Format Database Size
// ========================================

function formatDatabaseSize(bytes) {
    if (!bytes || bytes <= 0) {
        return "0 B";
    }

    const units = [
        "B",
        "KB",
        "MB",
        "GB",
    ];

    const index =
        Math.floor(
            Math.log(bytes) /
            Math.log(1024)
        );

    const safeIndex =
        Math.min(
            index,
            units.length - 1
        );

    const size =
        bytes /
        Math.pow(
            1024,
            safeIndex
        );

    return `${size.toFixed(
        safeIndex === 0
            ? 0
            : 2
    )} ${units[safeIndex]}`;
}

// ========================================
// Database Information
// ========================================

function getDatabaseInfo(
    customPath
) {
    const file =
        getDatabaseFile(customPath);

    const exists =
        fs.existsSync(file);

    const size =
        getDatabaseSize(customPath);

    let modifiedAt = null;

    if (exists) {
        try {
            modifiedAt =
                fs.statSync(file).mtime;
        } catch {
            modifiedAt = null;
        }
    }

    return {
        file,
        exists,
        initialized:
            Boolean(db),
        size,
        formattedSize:
            formatDatabaseSize(size),
        modifiedAt,
    };
}

// ========================================
// Database Exists
// ========================================

function databaseExists(
    customPath
) {
    return fs.existsSync(
        getDatabaseFile(customPath)
    );
}

// ========================================
// Validate Database
// ========================================

function validateDatabase(
    customPath
) {
    const file =
        getDatabaseFile(customPath);

    if (!fs.existsSync(file)) {
        return {
            valid: false,
            reason:
                "Database file does not exist",
        };
    }

    try {
        const stats =
            fs.statSync(file);

        if (!stats.isFile()) {
            return {
                valid: false,
                reason:
                    "Database path is not a file",
            };
        }

        return {
            valid: true,
            reason: null,
        };
    } catch (error) {
        return {
            valid: false,
            reason:
                error?.message ||
                "Unable to validate database",
        };
    }
}

// ========================================
// Delete Database
// ========================================

function deleteDatabase(
    customPath
) {
    const file =
        getDatabaseFile(customPath);

    if (!fs.existsSync(file)) {
        return false;
    }

    if (db) {
        try {
            db.close();
        } catch { }

        db = null;
    }

    fs.unlinkSync(file);

    return true;
}

// ========================================
// Reset Database
// ========================================

function resetDatabase(
    customPath
) {
    const file =
        getDatabaseFile(customPath);

    if (db) {
        try {
            db.close();
        } catch { }

        db = null;
    }

    if (fs.existsSync(file)) {
        fs.unlinkSync(file);
    }

    ensureDatabaseFolder(file);

    initializeDatabase({
        file,
    });

    return {
        file,
        initialized: true,
    };
}

// ========================================
// Close Database
// ========================================

function closeDatabase() {
    if (!db) {
        return;
    }

    try {
        db.close();
    } catch { }

    db = null;
}

// ========================================
// Public API
// ========================================

module.exports = {
    initializeDatabase,

    getDatabase,

    databaseExists,

    getDatabaseSize,

    formatDatabaseSize,

    getDatabaseInfo,

    validateDatabase,

    deleteDatabase,

    resetDatabase,

    closeDatabase,

    // App Users
    createAppUser,
    getAppUser,
    getAppUsers,
    updateAppUser,
    deleteAppUser,
    setIsVerified,
    getIsVerified,

    // Auth (Dashboard Login)
    hashPassword,
    verifyPassword,
    findAppUserByPhone,
    updateAppUserLogin,
    createVerificationCode,
    getVerificationCodeByToken,
    verifyVerificationCode,
    getLastVerificationCreatedAt,
    getActiveVerificationToken,

    // WhatsApp Sessions
    upsertSession,
    getSession,
    getAllSessions,
    updateSessionStatus,
    updateSessionConnectedAt,
    updateSessionPhone,
    updateSessionDisconnectedAt,
    markSessionLoggedOut,
    deleteSession,

    // Users
    upsertUser,
    registerUserMessage,
    getUsers,
    getUser,
    getUserByPhone,
    getUserCount,
    getUsersCount,
    getBlockedUserCount,
    setUserBlocked,
    isUserBlocked,
    banUser,
    unbanUser,

    // Messages
    saveMessage,
    getMessages,
    getMessagesByJid,
    getRecentMessages,
    getMessageCount,
    getIncomingMessageCount,
    getOutgoingMessageCount,

    // Activities
    saveActivity,
    getActivities,
    getRecentActivities,
    clearActivities,

    // Bot Settings
    getBotSettings,
    createDefaultBotSettings,
    updateBotSettings,
    resetBotSettings,
    getBotStats,

    getDatabaseFile,
};

// ========================================
// Bot Settings
// ========================================

function getBotSettings(userId) {
    const database = getDatabase();
    const normalizedUserId = normalizeUserId(userId);
    let settings = database.prepare(`SELECT * FROM bot_settings WHERE user_id = ?`).get(normalizedUserId);
    if (!settings) settings = createDefaultBotSettings(normalizedUserId);
    try {
        settings.allowed_groups = JSON.parse(settings.allowed_groups || '[]');
        settings.blocked_groups = JSON.parse(settings.blocked_groups || '[]');
        settings.blocked_users = JSON.parse(settings.blocked_users || '[]');
        settings.trigger_keywords = JSON.parse(settings.trigger_keywords || '[]');
        settings.ignore_keywords = JSON.parse(settings.ignore_keywords || '[]');
    } catch (error) {
        settings.allowed_groups = []; settings.blocked_groups = []; settings.blocked_users = [];
        settings.trigger_keywords = []; settings.ignore_keywords = [];
    }
    settings.enabled = Boolean(settings.enabled);
    settings.reply_private = Boolean(settings.reply_private);
    settings.reply_groups = Boolean(settings.reply_groups);
    settings.reply_mentions = Boolean(settings.reply_mentions);
    settings.reply_commands = Boolean(settings.reply_commands);
    return settings;
}

function createDefaultBotSettings(userId) {
    const database = getDatabase();
    const normalizedUserId = normalizeUserId(userId);
    // Insert explicit defaults (don't rely solely on column DEFAULTs, which
    // may be absent on rows created before a migration). Bot starts ENABLED.
    database.prepare(`INSERT INTO bot_settings (
        user_id, enabled, reply_private, reply_groups, reply_mentions,
        reply_commands, response_style, system_prompt, reply_delay, group_mode,
        allowed_groups, blocked_groups, blocked_users, trigger_keywords, ignore_keywords
    ) VALUES (?, 1, 1, 0, 1, 1, 'balanced', '', 0, 'all', '[]', '[]', '[]', '[]', '[]')`)
        .run(normalizedUserId);
    return getBotSettings(normalizedUserId);
}

function updateBotSettings(userId, settings) {
    const database = getDatabase();
    const normalizedUserId = normalizeUserId(userId);
    const enabled = settings.enabled ? 1 : 0;
    const reply_private = settings.reply_private !== false ? 1 : 0;
    const reply_groups = settings.reply_groups ? 1 : 0;
    const reply_mentions = settings.reply_mentions !== false ? 1 : 0;
    const reply_commands = settings.reply_commands !== false ? 1 : 0;
    const validStyles = ['balanced', 'formal', 'egyptian', 'funny', 'short', 'custom'];
    const response_style = validStyles.includes(settings.response_style) ? settings.response_style : 'balanced';
    const system_prompt = String(settings.system_prompt || '').trim().slice(0, 5000);
    const reply_delay = Math.max(0, Math.min(Number(settings.reply_delay) || 0, 60000));
    const validGroupModes = ['all', 'allowed', 'blocked'];
    const group_mode = validGroupModes.includes(settings.group_mode) ? settings.group_mode : 'all';
    const allowed_groups = JSON.stringify(Array.isArray(settings.allowed_groups) ? settings.allowed_groups : []);
    const blocked_groups = JSON.stringify(Array.isArray(settings.blocked_groups) ? settings.blocked_groups : []);
    const blocked_users = JSON.stringify(Array.isArray(settings.blocked_users) ? settings.blocked_users : []);
    const trigger_keywords = JSON.stringify(Array.isArray(settings.trigger_keywords) ? settings.trigger_keywords : []);
    const ignore_keywords = JSON.stringify(Array.isArray(settings.ignore_keywords) ? settings.ignore_keywords : []);
    const exists = database.prepare(`SELECT id FROM bot_settings WHERE user_id = ?`).get(normalizedUserId);
    if (!exists) createDefaultBotSettings(normalizedUserId);
    database.prepare(`UPDATE bot_settings SET enabled=?, reply_private=?, reply_groups=?, reply_mentions=?, reply_commands=?, response_style=?, system_prompt=?, reply_delay=?, group_mode=?, allowed_groups=?, blocked_groups=?, blocked_users=?, trigger_keywords=?, ignore_keywords=?, updated_at=CURRENT_TIMESTAMP WHERE user_id=?`).run(enabled, reply_private, reply_groups, reply_mentions, reply_commands, response_style, system_prompt, reply_delay, group_mode, allowed_groups, blocked_groups, blocked_users, trigger_keywords, ignore_keywords, normalizedUserId);
    return getBotSettings(normalizedUserId);
}

function resetBotSettings(userId) {
    const database = getDatabase();
    const normalizedUserId = normalizeUserId(userId);
    database.prepare(`DELETE FROM bot_settings WHERE user_id = ?`).run(normalizedUserId);
    return createDefaultBotSettings(normalizedUserId);
}

function getBotStats(userId) {
    const database = getDatabase();
    const normalizedUserId = normalizeUserId(userId);
    const received = getIncomingMessageCount(normalizedUserId);
    const replied = getOutgoingMessageCount(normalizedUserId);
    const privateCount = database.prepare(`SELECT COUNT(*) AS count FROM messages WHERE user_id=? AND direction='outgoing' AND jid NOT LIKE '%@g.us'`).get(normalizedUserId);
    const groupCount = database.prepare(`SELECT COUNT(*) AS count FROM messages WHERE user_id=? AND direction='outgoing' AND jid LIKE '%@g.us'`).get(normalizedUserId);
    const ignoredCount = database.prepare(`SELECT COUNT(*) AS count FROM activities WHERE user_id=? AND type='message_skipped'`).get(normalizedUserId);
    const failedCount = database.prepare(`SELECT COUNT(*) AS count FROM activities WHERE user_id=? AND (type='error' OR type='reply_failed')`).get(normalizedUserId);
    const lastActivity = database.prepare(`SELECT created_at FROM activities WHERE user_id=? ORDER BY id DESC LIMIT 1`).get(normalizedUserId);
    return {
        messages_received: received,
        messages_replied: replied,
        private_replies: Number(privateCount?.count || 0),
        group_replies: Number(groupCount?.count || 0),
        ignored_messages: Number(ignoredCount?.count || 0),
        failed_replies: Number(failedCount?.count || 0),
        last_activity: lastActivity?.created_at || null,
    };
}

// ========================================
// Close Database
// ========================================

function closeDatabase() {
    if (!db) {
        return;
    }

    try {
        db.close();
    } catch { }

    db = null;
}
