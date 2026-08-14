// Live API audit script — uses the REAL running backend on port 3001.
const BASE = "http://127.0.0.1:3001";
const results = [];
function authHeader(token) {
  return token ? { "Content-Type": "application/json", Authorization: `Bearer ${token}` } : { "Content-Type": "application/json" };
}
async function req(method, path, body, token) {
  const res = await fetch(BASE + path, {
    method, headers: authHeader(token),
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  let data = null; try { data = await res.json(); } catch { data = await res.text(); }
  return { status: res.status, data };
}
function check(name, cond, extra) {
  results.push({ name, pass: !!cond, extra: extra || "" });
  console.log(`${cond ? "PASS" : "FAIL"}  ${name}${extra ? "  :: " + extra : ""}`);
}
async function run() {
  let r = await req("GET", "/api/bot/settings");
  check("GET /bot/settings without token -> 401", r.status === 401, "status=" + r.status);

  const tsA = Date.now();
  r = await req("POST", "/api/auth/register", { name: "AuditA", phone: "2010000000" + (tsA % 1000), password: "AuditPass123" });
  check("Register User A -> 200 + token", r.status === 200 && !!r.data.token, "status=" + r.status);
  const tokenA = r.data.token;
  r = await req("POST", "/api/auth/register", { name: "AuditA2", phone: "2010000000" + (tsA % 1000), password: "AuditPass123" });
  check("Duplicate register -> 400/error", r.status === 400 || r.status === 409 || (r.data && r.data.error), "status=" + r.status);
  r = await req("POST", "/api/auth/register", { name: "X" });
  check("Register missing fields -> 400", r.status === 400, "status=" + r.status);

  r = await req("POST", "/api/auth/login", { phone: "2010000000" + (tsA % 1000), password: "AuditPass123" });
  check("Login A valid -> 200 token", r.status === 200 && !!r.data.token, "status=" + r.status);
  const tokenA2 = r.data.token || tokenA;
  r = await req("POST", "/api/auth/login", { phone: "2010000000" + (tsA % 1000), password: "wrongpass" });
  check("Login A wrong password -> 401", r.status === 401, "status=" + r.status);
  r = await req("POST", "/api/auth/login", { phone: "9999999999", password: "whatever" });
  check("Login unknown phone -> 401", r.status === 401, "status=" + r.status);

  r = await req("GET", "/api/auth/me", null, tokenA2);
  check("GET /auth/me with token -> 200 + user", r.status === 200 && r.data.user && r.data.user.id, "status=" + r.status);
  const userAId = r.data.user.id;
  r = await req("GET", "/api/auth/me");
  check("GET /auth/me without token -> 401", r.status === 401, "status=" + r.status);

  r = await req("GET", "/api/bot/settings", null, tokenA2);
  check("GET /bot/settings A -> 200 enabled default=1", r.status === 200 && r.data.settings && r.data.settings.enabled === true, "enabled=" + (r.data.settings && r.data.settings.enabled));
  r = await req("PUT", "/api/bot/settings", { enabled: false, response_style: "egyptian", reply_delay: 1500 }, tokenA2);
  check("PUT /bot/settings A -> 200 updated", r.status === 200 && r.data.settings.enabled === false && r.data.settings.response_style === "egyptian", "extra=" + JSON.stringify(r.data.settings && { e: r.data.settings.enabled, s: r.data.settings.response_style, d: r.data.settings.reply_delay }));
  r = await req("GET", "/api/bot/settings", null, tokenA2);
  check("GET settings A after update -> persisted", r.data.settings.enabled === false && r.data.settings.response_style === "egyptian", "enabled=" + r.data.settings.enabled);

  const tsB = Date.now();
  r = await req("POST", "/api/auth/register", { name: "AuditB", phone: "2010000000" + (tsB % 1000), password: "AuditPass123" });
  check("Register User B -> 200", r.status === 200 && !!r.data.token, "status=" + r.status);
  const tokenB = r.data.token;
  const userBId = r.data.user.id;
  r = await req("GET", "/api/bot/settings", null, tokenB);
  check("B settings isolated (enabled=true default, NOT A's false)", r.data.settings.enabled === true, "B.enabled=" + r.data.settings.enabled);
  check("B id != A id", userBId !== userAId, `A=${userAId} B=${userBId}`);

  r = await req("GET", "/api/bot/settings", null, tokenB);
  check("B cannot see A's disabled settings", r.data.settings.enabled === true, "B.enabled=" + r.data.settings.enabled);

  r = await req("GET", "/api/sessions/status", null, tokenA2);
  check("GET /sessions/status A -> 200", r.status === 200, "status=" + r.status + " userId=" + (r.data.userId));
  r = await req("GET", "/api/sessions/status", null, tokenB);
  check("GET /sessions/status B -> 200 (own only)", r.status === 200, "status=" + r.status + " userId=" + (r.data.userId));
  check("Session status userId matches token (no cross-tenant)", r.data.userId === userBId, `returned=${r.data.userId} expected=${userBId}`);

  r = await req("GET", "/api/bot/settings", null, tokenA2 + "TAMPER");
  check("Tampered token -> 401", r.status === 401, "status=" + r.status);

  r = await req("POST", "/api/bot/settings/reset", null, tokenA2);
  check("Reset A -> 200 + enabled default", r.status === 200 && r.data.settings.enabled === true, "enabled=" + (r.data.settings && r.data.settings.enabled));

  const failed = results.filter(x => !x.pass);
  console.log(`\n=== SUMMARY: ${results.length - failed.length}/${results.length} passed, ${failed.length} failed ===`);
  if (failed.length) { console.log("FAILED:"); failed.forEach(f => console.log(" - " + f.name + " :: " + f.extra)); }
}
run().catch(e => { console.error("SCRIPT ERROR", e); process.exit(1); });
