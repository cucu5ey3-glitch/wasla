// LIVE pairing debug: request a REAL Baileys code, then tail the
// pairing-debug.log so we can see every handshake event in real time.
// Usage: node scripts/debug-pairing.js [phone]
const http = require("http");
const fs = require("fs");
const path = require("path");

const API = "http://127.0.0.1:3001";
const PHONE = process.argv[2] || "201093369464";
const DEBUG_LOG = path.join(__dirname, "..", "logs", "pairing-debug.log");

function req(method, p, body, token) {
    return new Promise((res, rej) => {
        const data = body ? JSON.stringify(body) : null;
        const r = http.request(
            API + p,
            {
                method,
                headers: {
                    "Content-Type": "application/json",
                    ...(token ? { Authorization: "Bearer " + token } : {}),
                    ...(data ? { "Content-Length": Buffer.byteLength(data) } : {}),
                },
            },
            (rs) => {
                let b = "";
                rs.on("data", (c) => (b += c));
                rs.on("end", () => {
                    try { res({ status: rs.statusCode, json: JSON.parse(b) }); }
                    catch { res({ status: rs.statusCode, json: b }); }
                });
            }
        );
        r.on("error", rej);
        if (data) r.write(data);
        r.end();
    });
}

function tailDebug(ms) {
    let lastSize = 0;
    try { lastSize = fs.statSync(DEBUG_LOG).size; } catch {}
    const start = Date.now();
    const iv = setInterval(() => {
        try {
            const sz = fs.statSync(DEBUG_LOG).size;
            if (sz > lastSize) {
                const buf = fs.readFileSync(DEBUG_LOG, "utf8");
                process.stdout.write(
                    buf.slice(lastSize).replace(/\n/g, "\n[DEBUG] ")
                );
                lastSize = sz;
            }
        } catch {}
        if (Date.now() - start > ms) clearInterval(iv);
    }, 1000);
    return iv;
}

(async () => {
    // fresh user with a UNIQUE phone so register always succeeds
    const ts = Date.now();
    const regPhone = "2010933" + String(ts).slice(-6); // unique intl-looking phone
    const pass = "dbgpass" + ts;
    const reg = await req("POST", "/api/auth/register", { name: "DBG", phone: regPhone, password: pass });
    if (!reg.json.success) { console.log("REGISTER FAIL", reg.json); process.exit(1); }
    console.log("[*] Registered new user with register-phone", regPhone);
    // Login with the SAME register phone (the linking phone can differ).
    const login = await req("POST", "/api/auth/login", { phone: regPhone, password: pass });
    if (!login.json.success) { console.log("LOGIN FAIL", login.json); process.exit(1); }
    const token = login.json.token;
    console.log("[*] Logged in. Now starting session...");
    await req("POST", "/api/sessions/start", {}, token);
    await new Promise((r) => setTimeout(r, 3000));

    console.log("[*] Requesting REAL pairing code for", PHONE, "...");
    const iv = tailDebug(120000); // monitor 2 min
    const pairing = await req("POST", "/api/sessions/pairing-code", { phone: PHONE }, token);
    console.log("[API] pairing response:", JSON.stringify(pairing.json).slice(0, 200));
    if (pairing.json.pairingCode) {
        console.log("\n========== 📱 ENTER THIS CODE IN WHATSAPP NOW ==========");
        console.log("           " + pairing.json.pairingCode);
        console.log("=======================================================\n");
        console.log("[*] Watching pairing-debug.log for 2 minutes. Enter the code in WhatsApp.");
    }
    setTimeout(() => { clearInterval(iv); process.exit(0); }, 120000);
})().catch((e) => { console.error("ERR", e); process.exit(1); });
