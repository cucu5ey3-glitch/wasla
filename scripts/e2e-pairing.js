// Real E2E test against the LIVE server (index.js on :3001).
// Walks the real pairing flow and asserts:
//   1) user can register/login
//   2) session can start
//   3) a REAL 8-char alphanumeric pairing code is returned verbatim
//   4) GET /api/sessions/status returns the real status (same session)
//   5) the dashboard proxy (:3000) serves the page + proxies the API
const assert = require("assert");
const http = require("http");

const API = "http://127.0.0.1:3001";
const PHONE = "201093369464";
const PASSWORD = "e2etestpass123";

function req(method, path, body, token) {
    return new Promise((resolve, reject) => {
        const data = body ? JSON.stringify(body) : null;
        const r = http.request(
            API + path,
            {
                method,
                headers: {
                    "Content-Type": "application/json",
                    ...(token ? { Authorization: "Bearer " + token } : {}),
                    ...(data ? { "Content-Length": Buffer.byteLength(data) } : {}),
                },
            },
            (res) => {
                let buf = "";
                res.on("data", (c) => (buf += c));
                res.on("end", () => {
                    let json;
                    try { json = JSON.parse(buf); } catch { json = buf; }
                    resolve({ status: res.statusCode, json });
                });
            }
        );
        r.on("error", reject);
        if (data) r.write(data);
        r.end();
    });
}

(async () => {
    // 1) Ensure a user exists (register, ignore if already registered).
    let reg = await req("POST", "/api/auth/register", {
        name: "E2E Tester",
        phone: PHONE,
        password: PASSWORD,
    });
    if (!reg.json.success && reg.status !== 409) {
        console.log("register response:", reg.status, JSON.stringify(reg.json));
    }
    // 2) Login -> real token.
    const login = await req("POST", "/api/auth/login", {
        phone: PHONE,
        password: PASSWORD,
    });
    assert.ok(login.json.success, "login must succeed: " + JSON.stringify(login.json));
    const token = login.json.token;
    assert.ok(token, "token must be returned");
    console.log("✅ Logged in, token received");

    // 3) Start session (real Baileys socket).
    const start = await req("POST", "/api/sessions/start", {}, token);
    console.log("start session status:", start.status, start.json.status || "");
    assert.ok(start.json.success !== false, "start session should not fail: " + JSON.stringify(start.json));

    // 4) Request a REAL pairing code.
    const pairing = await req("POST", "/api/sessions/pairing-code", { phone: PHONE }, token);
    assert.ok(pairing.json.success, "pairing-code must succeed: " + JSON.stringify(pairing.json));
    const code = pairing.json.pairingCode;
    console.log("✅ Pairing code returned:", code);
    assert.strictEqual(typeof code, "string", "code must be a string");
    assert.strictEqual(code.length, 8, "code must be exactly 8 chars (Baileys), got: " + code);
    assert.ok(/^[A-Z0-9]{8}$/.test(code), "code must be 8 uppercase alphanumeric chars: " + code);
    assert.strictEqual(pairing.json.status, "pairing", "status must be 'pairing'");

    // 5) GET status returns the REAL state from the same session.
    const status = await req("GET", "/api/sessions/status", null, token);
    console.log("✅ GET /status:", JSON.stringify(status.json));
    assert.ok(status.json.session, "status must include session");
    assert.strictEqual(status.json.session.status, "pairing", "live status must be 'pairing'");
    assert.strictEqual(status.json.session.phone, PHONE, "phone must be persisted");

    // 6) Dashboard proxy serves the page and proxies the API.
    const dash = await new Promise((resolve, reject) => {
        http.get("http://127.0.0.1:3000/dashboard.html", (res) => {
            let buf = "";
            res.on("data", (c) => (buf += c));
            res.on("end", () => resolve({ status: res.statusCode, len: buf.length }));
        }).on("error", reject);
    });
    console.log("✅ Dashboard /dashboard.html ->", dash.status, "(" + dash.len + " bytes)");
    assert.strictEqual(dash.status, 200, "dashboard must serve 200");

    const proxied = await new Promise((resolve, reject) => {
        http.get(
            "http://127.0.0.1:3000/api/sessions/status",
            { headers: { Authorization: "Bearer " + token } },
            (res) => {
                let buf = "";
                res.on("data", (c) => (buf += c));
                res.on("end", () => {
                    let j;
                    try { j = JSON.parse(buf); } catch { j = buf; }
                    resolve({ status: res.statusCode, json: j });
                });
            }
        ).on("error", reject);
    });
    console.log("✅ Dashboard proxy /api/sessions/status ->", proxied.status, JSON.stringify(proxied.json).slice(0, 120));
    assert.strictEqual(proxied.status, 200, "proxy must return 200");

    console.log("\n✅ REAL E2E PAIRING FLOW PASSED (register -> login -> start -> pairing-code -> status -> dashboard proxy)");
    process.exit(0);
})().catch((e) => {
    console.error("❌ E2E FAILED:", e && e.stack ? e.stack : e);
    process.exit(1);
});
