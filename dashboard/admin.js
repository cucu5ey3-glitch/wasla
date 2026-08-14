// ========================================
// AbdullahBot Admin Panel
// ========================================
document.addEventListener("DOMContentLoaded", () => {
    const API = window.WhatsAppBotAPI;
    let authToken = localStorage.getItem("dash_token") || "";
    let currentUser = null;
    let reconnectInterval = null;

    // Nav
    document.querySelectorAll(".nav-item[data-page]").forEach(item => {
        item.addEventListener("click", () => {
            document.querySelectorAll(".nav-item").forEach(n => n.classList.remove("active"));
            item.classList.add("active");
            document.querySelectorAll(".page").forEach(p => p.classList.remove("active-page"));
            const target = document.getElementById(item.dataset.page);
            if (target) target.classList.add("active-page");
        });
    });

    function showToast(msg, type = "info") {
        const t = document.getElementById("toast");
        if (!t) return;
        t.textContent = msg;
        t.className = "toast " + (type === "error" ? "error" : type === "success" ? "success" : "");
        t.classList.add("show");
        setTimeout(() => t.classList.remove("show"), 3500);
    }

    function formatUptime(sec) {
        const d = Math.floor(sec / 86400), h = Math.floor((sec % 86400) / 3600), m = Math.floor((sec % 3600) / 60);
        return d > 0 ? `${d}d ${String(h).padStart(2,"0")}:${String(m).padStart(2,"0")}` : `${h}h ${m}m`;
    }

    function fmtDate(d) {
        if (!d) return "--";
        try { return new Date(d).toLocaleString("ar-EG", { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" }); } catch { return d; }
    }

    async function initAuth() {
        if (!authToken) { window.location.href = "./login.html"; return false; }
        try {
            const res = await API.me();
            if (res.error || !res.user || !res.user.isAdmin) { localStorage.clear(); window.location.href = "./login.html"; return false; }
            currentUser = res.user;
            localStorage.setItem("user", JSON.stringify(currentUser));
            const badge = document.getElementById("userBadge");
            if (badge) badge.textContent = `${currentUser.name} — مدير`;
            return true;
        } catch { localStorage.clear(); window.location.href = "./login.html"; return false; }
    }

    async function loadOverview() {
        try {
            const [data, actRes, usersRes] = await Promise.all([API.getDashboard(), API.getActivities(20), API.getUsers(500)]);
            if (data.stats) {
                document.getElementById("admUsers").textContent = usersRes.users ? usersRes.users.length : 0;
                document.getElementById("admActive").textContent = data.connected ? "1" : "0";
                document.getElementById("admMsgs").textContent = data.stats.messagesReceived || 0;
                document.getElementById("admUptime").textContent = formatUptime(data.stats.uptimeSeconds || 0);
            }
            const actEl = document.getElementById("admActivityList");
            if (actEl && actRes.activities) {
                if (actRes.activities.length === 0) actEl.innerHTML = '<div style="color:var(--muted)">لا توجد نشاطات</div>';
                else actEl.innerHTML = actRes.activities.map(a => `<div style="margin-bottom:6px;padding:8px 12px;border-radius:8px;background:rgba(255,255,255,0.02)"><span style="font-size:10px;color:var(--muted)">${fmtDate(a.created_at)}</span><strong style="margin:0 8px">${a.title}</strong><p style="font-size:11px;color:var(--muted);margin:0">${a.description || ""}</p></div>`).join("");
            }
        } catch (e) { console.error(e); }
    }

    async function loadUsers() {
        try {
            const res = await API.getUsers(500);
            const tbody = document.getElementById("admUsersBody");
            if (!tbody) return;
            if (!res.users || res.users.length === 0) { tbody.innerHTML = '<tr><td colspan="7" style="text-align:center;color:var(--muted)">لا يوجد مستخدمين</td></tr>'; return; }
            tbody.innerHTML = res.users.map(u => `<tr>
                <td>${u.id}</td>
                <td>${u.name || "--"}</td>
                <td dir="ltr" style="text-align:right">${u.phone || "--"}</td>
                <td><span class="badge ${u.plan === 'pro' ? 'purple' : 'gray'}">${u.plan || 'free'}</span></td>
                <td><span class="badge ${u.status === 'active' ? 'green' : 'red'}">${u.status || 'inactive'}</span></td>
                <td>${fmtDate(u.created_at)}</td>
                <td>
                    <button class="button small" onclick="toggleAdmin(${u.id}, ${!!u.is_admin})">${u.is_admin ? '👑 مدير' : '👤 مستخدم'}</button>
                </td>
            </tr>`).join("");
        } catch (e) { console.error(e); }
    }

    async function loadSessions() {
        try {
            const res = await API.getAllSessions();
            const tbody = document.getElementById("admSessionsBody");
            if (!tbody) return;
            if (!res.sessions || res.sessions.length === 0) { tbody.innerHTML = '<tr><td colspan="5" style="text-align:center;color:var(--muted)">لا توجد جلسات</td></tr>'; return; }
            tbody.innerHTML = res.sessions.map(s => `<tr>
                <td>${s.userId}</td>
                <td><span class="badge ${s.status === 'connected' ? 'green' : s.status === 'qr' || s.status === 'pairing' ? 'yellow' : 'gray'}">${s.status || 'idle'}</span></td>
                <td>${fmtDate(s.lastConnectedAt)}</td>
                <td>${s.reconnectAttempts || 0}</td>
                <td>
                    ${s.status !== 'connected' ? `<button class="button small" onclick="admStartSession(${s.userId})">🔗 ربط</button>` : ''}
                    ${s.status === 'connected' ? `<button class="button small danger" onclick="admStopSession(${s.userId})">⛔ فصل</button>` : ''}
                </td>
            </tr>`).join("");
        } catch (e) { console.error(e); }
    }

    async function loadLogs() {
        try {
            const res = await API.getActivities(100);
            const el = document.getElementById("admLogsList");
            if (!el) return;
            if (!res.activities || res.activities.length === 0) { el.innerHTML = '<div style="color:var(--muted)">لا توجد سجلات</div>'; return; }
            el.innerHTML = res.activities.map(a => `<div style="margin-bottom:6px;padding:8px 12px;border-radius:8px;background:rgba(255,255,255,0.02)"><span style="font-size:10px;color:var(--muted)">${fmtDate(a.created_at)}</span><strong style="margin:0 8px">${a.title}</strong><p style="font-size:11px;color:var(--muted);margin:0">${a.description || ""}</p></div>`).join("");
        } catch (e) { console.error(e); }
    }

    window.toggleAdmin = async function(uid, currentlyAdmin) {
        try {
            const res = await API.adminToggleAdmin(uid, !currentlyAdmin);
            const data = await res.json?.() || res;
            if (!res.ok && !data.success) throw new Error(data.message || "فشل");
            showToast(currentlyAdmin ? "تم إزالة صلاحيات المدير" : "تم منح صلاحيات المدير", "success");
        } catch (e) { showToast("فشل تحديث الصلاحيات", "error"); }
        loadUsers();
    };
    window.admStartSession = async function(uid) {
        try { await API.adminStartSession(uid); showToast("تم بدء الجلسة", "success"); } catch { showToast("فشل", "error"); }
        loadSessions();
    };
    window.admStopSession = async function(uid) {
        if (!confirm("فصل جلسة المستخدم " + uid + "؟")) return;
        try { await API.adminLogoutSession(uid); showToast("تم الفصل وحذف الجلسة", "success"); } catch { showToast("فشل", "error"); }
        loadSessions();
    };

    // Dashboard btn
    document.getElementById("dashBtn")?.addEventListener("click", () => { window.location.href = "./dashboard.html"; });

    // Logout
    document.getElementById("logoutBtn")?.addEventListener("click", async () => {
        try { await API.logout(); } catch {}
        localStorage.clear();
        window.location.href = "./login.html";
    });

    function startAutoRefresh() {
        loadOverview(); loadUsers(); loadSessions(); loadLogs();
        clearInterval(reconnectInterval);
        reconnectInterval = setInterval(() => { loadOverview(); loadUsers(); loadSessions(); loadLogs(); }, 5000);
    }

    initAuth().then(ok => { if (ok) startAutoRefresh(); });
});