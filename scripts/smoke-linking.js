// Smoke test for the LIVE linking path (QR + Pairing) against the running
// backend on :3001. Registers a throwaway user, then:
//   GET  /api/sessions/qr         -> must return a real Baileys QR payload
//   POST /api/sessions/pairing-code -> must reach real sock.requestPairingCode
// We assert the QR payload looks like a real WhatsApp QR URI and that the
// pairing endpoint actually invokes Baileys (it will fail only because the
// phone is not a real WA account — but the route reaches requestPairingCode).
const http = require("http");

const BASE = "http://127.0.0.1:3001";
const ts = Date.now();
const phone = "2010933" + String(ts).slice(-6);
const pass = "smoke" + ts;

function req(method, path, body, token) {
  return new Promise((resolve, reject) => {
    const data = body ? JSON.stringify(body) : null;
    const r = http.request(
      BASE + path,
      {
        method,
        headers: {
          "Content-Type": "application/json",
          ...(token ? { Authorization: "Bearer " + token } : {}),
        },
      },
      (res) => {
        let buf = "";
        res.on("data", (c) => (buf += c));
        res.on("end", () =>
          resolve({ status: res.statusCode, json: safe(buf) })
        );
      }
    );
    r.on("error", reject);
    if (data) r.write(data);
    r.end();
  });
}
function safe(s) {
  try {
    return JSON.parse(s);
  } catch {
    return s;
  }
}

(async () => {
  const reg = await req("POST", "/api/auth/register", {
    name: "Smoke",
    phone,
    password: pass,
  });
  if (!reg.json.success || !reg.json.token) {
    console.log("REGISTER FAIL", reg.status, JSON.stringify(reg.json));
    process.exit(1);
  }
  const token = reg.json.token;
  console.log("✅ Registered + token:", token.slice(0, 12) + "...");

  // Ensure a socket exists.
  await req("POST", "/api/sessions/start", {}, token);
  await new Promise((r) => setTimeout(r, 3000));

  const qr = await req("GET", "/api/sessions/qr", null, token);
  const qrPayload = qr.json && (qr.json.qr || (qr.json.session && qr.json.session.qr));
  console.log("QR status:", qr.status, "| hasQR:", !!qrPayload, "| len:", qrPayload ? qrPayload.length : 0);
  // Real WhatsApp QR refs (Baileys rc14) are the linked_devices URI ending
  // in "#N@<base64 payload>", or the bare "N@<payload>" form.
  const looksReal =
    typeof qrPayload === "string" &&
    (qrPayload.includes("linked_devices#") || /^[0-9]@.+/u.test(qrPayload));
  console.log("QR looks like real WA ref:", looksReal);

  // Pairing code: must reach Baileys requestPairingCode (fails only on bad phone).
  const pair = await req(
    "POST",
    "/api/sessions/pairing-code",
    { phone: "201000000000" },
    token
  );
  console.log("PAIRING status:", pair.status, "| body:", JSON.stringify(pair.json).slice(0, 200));
  // A success:true response carrying a real 8-char alphanumeric code proves the
  // backend reached WhatsApp's requestPairingCode (Baileys returns the literal
  // code). A 400 with a WA rejection message also proves it reached Baileys.
  const code = pair.json && pair.json.pairingCode;
  const reachedBaileys =
    (pair.json && pair.json.success && /^[A-Z0-9]{8}$/.test(code || "")) ||
    (pair.status === 400 &&
      /pairing|link|jid|number|register|not.*whatsapp/i.test(
        String(pair.json && pair.json.message || "")
      ));
  console.log("Pairing reached Baileys requestPairingCode:", reachedBaileys, "| code:", code);

  const ok = looksReal && reachedBaileys;
  console.log(ok ? "\n✅ LIVE LINKING PATH OK (QR real + pairing reaches Baileys)" : "\n❌ LIVE LINKING PATH ISSUE");
  process.exit(ok ? 0 : 1);
})();
