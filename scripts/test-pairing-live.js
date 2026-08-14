// MINIMAL ISOLATED LIVE PAIRING TEST
// No Express, no DB, no dashboard, no frontend.
// Pure Baileys protocol test against a REAL WhatsApp account.
// Usage: node scripts/test-pairing-live.js [INTERNATIONAL_PHONE]
// Does NOT touch any credentials content — only metadata is logged.

const fs = require("fs");
const path = require("path");
const {
    default: makeWASocket,
    useMultiFileAuthState,
    DisconnectReason,
} = require("@whiskeysockets/baileys");

const PHONE = process.argv[2] || "201093369464";
const CLEAN_PHONE = String(PHONE).replace(/[\s\-+().]/g, "");

const AUTH = path.join(__dirname, "..", "sessions", "live_pairing_test", "auth");
fs.mkdirSync(AUTH, { recursive: true });

function log(...a) {
    console.log("[" + new Date().toISOString() + "] " + a.join(" "));
}
function isSocketOpen(sock) {
    return !!(sock && sock.ws && sock.ws.isOpen);
}

(async () => {
    log("=== LIVE PAIRING TEST (isolated, no UI) ===");
    log("Baileys version:", require("@whiskeysockets/baileys/package.json").version);
    log("Input phone:", PHONE, "| cleaned:", CLEAN_PHONE, "| len:", CLEAN_PHONE.length);

    if (!/^\d{8,15}$/.test(CLEAN_PHONE)) {
        log("ERROR: phone not digits-only international:", CLEAN_PHONE);
        process.exit(1);
    }

    const { state, saveCreds } = await useMultiFileAuthState(AUTH);
    log("auth state loaded. creds keys:", Object.keys(state.creds || {}).length);

    const sock = makeWASocket({
        auth: state,
        printQRInTerminal: false,
        syncFullHistory: false,
        browser: ["Windows", "Chrome", "14.4.1"],
        connectTimeoutMs: 60000,
        defaultQueryTimeoutMs: 60000,
        keepAliveIntervalMs: 25000,
        retryRequestDelayMs: 2000,
    });
