// ========================================
// AbdullahBot Dashboard — Multi-Tenant WhatsApp Controls
// ========================================
document.addEventListener("DOMContentLoaded", () => {
    const API = window.WhatsAppBotAPI;
    let authToken = localStorage.getItem("dash_token") || "";
    let currentUser = null;
    let reconnectInterval = null;
    let isConnecting = false;
    let statusPollInterval = null;
    let wasConnected = false; // tracks real Baileys "open" transition

    // ========================================
    // Chat Presence (Auto-Pause / Auto-Resume)
    // ========================================
    let activeChatJid = null;   // JID currently being viewed
    let chatHeartbeatTimer = null;

    function startChatHeartbeat(jid) {
        if (chatHeartbeatTimer) clearInterval(chatHeartbeatTimer);
        activeChatJid = jid;
        // Send first signal immediately
        API.setChatActive(jid).catch(() => {});
        // Refresh every 15s so TTL (60s) never expires while viewing
        chatHeartbeatTimer = setInterval(() => {
            if (activeChatJid === jid) API.setChatActive(jid).catch(() => {});
        }, 15000);
        updateChatStatusUI(jid, true);
    }

    function closeChat() {
        if (chatHeartbeatTimer) { clearInterval(chatHeartbeatTimer); chatHeartbeatTimer = null; }
        const jid = activeChatJid;
        activeChatJid = null;
        // Remove from backend immediately — no TTL wait
        if (jid) {
            API.clearChatActive(jid).catch(() => {});
        }
        updateChatStatusUI(null, false);
    }

    function updateChatStatusUI(jid, isActive) {
        var statusEl = document.getElementById("chatPresenceStatus");
        if (!statusEl) return;
        if (isActive && jid) {
            var phone = String(jid).split("@")[0];
            statusEl.textContent = "⏸️ المحادثة مفتوحة — البوت متوقف لـ " + phone;
            statusEl.style.color = "#f39c12";
        } else {
            statusEl.textContent = "";
        }
    }

    async function openChat(jid, name) {
        closeChat(); // close any previously open chat first
        try {
            await API.setChatActive(jid);
            startChatHeartbeat(jid);
        } catch (e) { console.error("openChat error", e); }
        // Load and display recent messages for this user
        renderMessagesView(jid, name);
    }

    function renderMessagesView(jid, name) {
        var tbody = document.getElementById("usersBody");
        if (!tbody) return;
        tbody.innerHTML = '<tr><td colspan="5" style="text-align:center;color:var(--muted)">جارٍ تحميل الرسائل...</td></tr>';

        API.getUserMessages(jid, 80).then(function(res) {
            var msgList = res.messages || [];
            var html = '';
            if (msgList.length === 0) {
                html = '<tr><td colspan="5" style="text-align:center;color:var(--muted);padding:20px">لا توجد رسائل بعد</td></tr>';
            } else {
                msgList.slice().reverse().forEach(function(m) {
                    var cls = m.direction === 'outgoing' ? 'msg-out' : 'msg-in';
                    var label = m.direction === 'outgoing' ? '🤖 Bot' : (name || 'مستخدم');
                    html += '<tr class="' + cls + '"><td colspan="5" style="padding:10px 14px">'
                        + '<span class="msg-label">' + label + '</span>'
                        + '<span class="msg-time">' + fmtDate(m.created_at) + '</span>'
                        + '<p class="msg-text">' + escHtml(String(m.content || '')) + '</p>'
                        + '</td></tr>';
                });
            }
            // Back button row at top
            var backRow = '<tr><td colspan="5" style="padding:8px 14px;border-bottom:1px solid var(--border)">'
                + '<button class="button small" onclick="backToUsers()">⟵ عودة للقائمة</button>'
                + ' <strong style="margin-right:10px">' + escHtml(name || '') + '</strong>'
                + ' <span style="color:var(--muted);font-size:12px;font-family:monospace">' + escHtml(jid) + '</span>'
                + '</td></tr>';
            tbody.innerHTML = backRow + html;
            // Show status indicator
            var statusEl = document.getElementById("chatPresenceStatus");
            if (statusEl) {
                statusEl.style.display = 'block';
                updateChatStatusUI(jid, true);
            }
        }).catch(function(e) {
            tbody.innerHTML = '<tr><td colspan="5" style="text-align:center;color:red;padding:20px">فشل تحميل الرسائل</td></tr>';
        });
    }

    function backToUsers() {
        closeChat();
        // Reload the users table — the <thead> is still intact in the DOM
        loadUsers();
    }

    function escHtml(s) {
        return String(s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
    }
    function escJs(s) {
        return String(s).replace(/\\/g,'\\\\').replace(/'/g,"\\'").replace(/\n/g,'\\n');
    }

    // Navigation
    const navItems = document.querySelectorAll(".nav-item[data-page]");
    const pages = document.querySelectorAll(".page");
    navItems.forEach(item => {
        item.addEventListener("click", () => {
            const page = item.dataset.page;
            navItems.forEach(n => n.classList.remove("active"));
            item.classList.add("active");
            pages.forEach(p => p.classList.remove("active-page"));
            const target = document.getElementById(page);
            if (target) target.classList.add("active-page");
            // Close active chat whenever navigating to another page
            if (page !== "users") closeChat();
        });
    });

    function showToast(msg, type) {
        type = type || "info";
        const t = document.getElementById("toast");
        if (!t) return;
        t.textContent = msg;
        t.className = "toast " + (type === "error" ? "error" : type === "success" ? "success" : "");
        t.classList.add("show");
        setTimeout(function() { t.classList.remove("show"); }, 3500);
    }

    function formatUptime(sec) {
        sec = Number(sec) || 0;
        var d = Math.floor(sec / 86400);
        var h = Math.floor((sec % 86400) / 3600);
        var m = Math.floor((sec % 3600) / 60);
        return d > 0 ? d + "d " + String(h).padStart(2,"0") + "h " + m + "m" : h + "h " + m + "m";
    }

    function fmtDate(d) {
        if (!d) return "--";
        try { return new Date(d).toLocaleString("ar-EG", { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" }); }
        catch(e) { return d; }
    }

    async function initAuth() {
        if (!authToken) { window.location.href = "./login.html"; return false; }
        try {
            const res = await API.me();
            if (res.error || !res.user) { localStorage.clear(); window.location.href = "./login.html"; return false; }
            currentUser = res.user;
            localStorage.setItem("user", JSON.stringify(currentUser));
            const badge = document.getElementById("userBadge");
            if (badge) {
                badge.textContent = currentUser.name + " (" + (currentUser.isAdmin ? "مدير" : "مستخدم") + ")";
                badge.style.borderColor = currentUser.isAdmin ? "var(--purple)" : "var(--blue)";
            }
            const role = document.getElementById("userRole");
            if (role) role.textContent = currentUser.isAdmin ? "Admin Panel" : "User Panel";
            const adminBtn = document.getElementById("adminBtn");
            if (adminBtn) adminBtn.style.display = currentUser.isAdmin ? "flex" : "none";
            return true;
        } catch(e) { localStorage.clear(); window.location.href = "./login.html"; return false; }
    }

    async function loadDashboard() {
        try {
            const data = await API.getDashboard();
            if (data.stats) {
                var s = data.stats;
                var msgEl = document.getElementById("statMsgs");
                var aiEl = document.getElementById("statAI");
                var upEl = document.getElementById("statUptime");
                if (msgEl) msgEl.textContent = s.messagesReceived || 0;
                if (aiEl) aiEl.textContent = s.aiReplies || 0;
                if (upEl) upEl.textContent = formatUptime(s.uptime || 0);
            }
            const dot = document.getElementById("connDot");
            const txt = document.getElementById("connText");
            if (dot && txt) {
                const connected = data.bot && data.bot.connected;
                dot.className = "status-dot" + (connected ? " connected" : "");
                txt.textContent = connected ? "متصل" : "غير متصل";
            }
            const statStatus = document.getElementById("statStatus");
            if (statStatus) {
                const bc = data.bot && data.bot.connected;
                const bs = data.bot && data.bot.starting;
                statStatus.textContent = bc ? "متصل" : bs ? "جاري..." : "غير متصل";
                statStatus.style.color = bc ? "var(--success)" : bs ? "var(--warning)" : "var(--danger)";
            }
            const actList = await API.getActivities(20);
            const actEl = document.getElementById("activityList");
            if (actEl && actList.activities) {
                if (actList.activities.length === 0) {
                    actEl.innerHTML = '<div style="color:var(--muted)">لا توجد نشاطات بعد</div>';
                } else {
                    actEl.innerHTML = actList.activities.map(function(a) {
                        return '<div class="log ' + (a.type === "error" ? "error" : a.type === "success" ? "success" : "") + '" style="margin-bottom:8px;padding:8px 12px;border-radius:8px;background:rgba(255,255,255,0.02)">'
                            + '<span style="font-size:10px;color:var(--muted)">' + fmtDate(a.created_at) + '</span>'
                            + '<strong style="margin:0 8px">' + a.title + '</strong>'
                            + '<p style="font-size:11px;color:var(--muted);margin:0">' + (a.description || "") + '</p>'
                            + '</div>';
                    }).join("");
                }
            }
        } catch(e) { console.error("loadDashboard error", e); }
    }

    // =============================================
    // REAL STATUS POLLING (single source of truth)
    // Backend status derives from Baileys' connection.update.
    // "connected" == connection "open". 200 != connected.
    // =============================================

    function mapStatus(rawStatus) {
        const map = {
            idle:          { t: "🔴 غير متصل",           c: "gray" },
            starting:      { t: "🟡 جاري البدء",           c: "qr-badge is-on" },
            connecting:    { t: "🟡 جاري الاتصال",         c: "qr-badge is-on" },
            qr:            { t: "📷 QR جاهز",             c: "qr-badge is-on" },
            pairing:       { t: "🟡 في انتظار إكمال الربط",  c: "qr-badge is-on" },
            connected:     { t: "🟢 متصل",                c: "online" },
            disconnected:  { t: "🔴 غير متصل",            c: "gray" },
            logged_out:    { t: "🔴 يحتاج تسجيل دخول",     c: "gray" },
            error:         { t: "⛔ خطأ",                 c: "gray" },
        };
        return map[rawStatus] || { t: rawStatus, c: "gray" };
    }

    function safeSetText(id, val) {
        const el = document.getElementById(id);
        if (el) el.textContent = val;
    }

    function showSuccessCard(sess) {
        const sc = document.getElementById("successCard");
        if (!sc) return;
        sc.classList.remove("hidden");
        const phoneEl = document.getElementById("successPhone");
        if (phoneEl && sess.phone) phoneEl.textContent = "+" + sess.phone;
    }
    function hideSuccessCard() {
        const sc = document.getElementById("successCard");
        if (sc) sc.classList.add("hidden");
    }
    function hidePairingSubSections() {
        const r = document.getElementById("pairingResultSection");
        const s = document.getElementById("pairingSuccessSection");
        if (r) r.style.display = "none";
        if (s) s.style.display = "none";
    }

    async function refreshQR() {
        try {
            // Always read the REAL status from the dedicated endpoint.
            const statusRes = await API.getSessionStatus();
            const sess = (statusRes && statusRes.session) || {};
            const rawStatus = sess.status || "idle";
            const isConnected = rawStatus === "connected";
            const isInOperation = !!sess.operation;

            // --- Success detection (real connection only) ---
            if (isConnected) {
                if (!wasConnected) {
                    wasConnected = true;
                    showToast("✅ تم ربط واتساب بنجاح!", "success");
                }
                stopPairingPoll();
                showSuccessCard(sess);
                hidePairingSubSections();
            } else {
                wasConnected = false;
                hideSuccessCard();
            }

            // --- Badge / status text ---
            const m = mapStatus(rawStatus);
            const sessionStatus = document.getElementById("sessionStatus");
            const sessionBadge = document.getElementById("sessionBadge");
            if (sessionStatus) sessionStatus.textContent = m.t;
            if (sessionBadge) { sessionBadge.textContent = m.t; sessionBadge.className = "badge " + m.c; }
            safeSetText("reconnectAttempts", sess.reconnectAttempts || 0);
            safeSetText("lastConnected", fmtDate(sess.lastConnectedAt));

            // --- QR image (real, rendered from backend payload) ---
            if (!isConnected) {
                const qrBox = document.getElementById("qrBox");
                if (qrBox) {
                    if (rawStatus === "qr") {
                        try {
                            const qrData = await API.getQR();
                            const qr = qrData && (qrData.qr || (qrData.session && qrData.session.qr));
                            const qrDataUrl = qrData && qrData.qrDataUrl;
                            if (qrDataUrl) {
                                // Server-rendered PNG data-URL (primary path,
                                // no external CDN dependency).
                                qrBox.innerHTML =
                                    '<img src="' + qrDataUrl +
                                    '" alt="WhatsApp QR" ' +
                                    'style="width:240px;height:240px;background:#fff;border-radius:8px;padding:8px;" />';
                            } else if (qr && typeof QRCode !== "undefined") {
                                // Fallback: in-browser render if a QR lib is present.
                                qrBox.innerHTML = "";
                                QRCode.toCanvas(qrBox, qr, { width: 240, margin: 1 }, function (e) {
                                    if (e) console.error("QR render error", e);
                                });
                            } else if (qr) {
                                qrBox.innerHTML = '<div class="qr-placeholder"><span>📱</span><p>QR متاح — اضغط ريفريش</p></div>';
                            } else {
                                qrBox.innerHTML = '<div class="qr-placeholder"><span>⏳</span><p>جاري توليد QR...</p></div>';
                            }
                        } catch (e) {
                            qrBox.innerHTML = '<div class="qr-placeholder"><span>⏳</span><p>جاري توليد QR...</p></div>';
                        }
                    } else {
                        let icon = "📷", msg = 'اضغط "ربط واتساب" لعرض QR Code';
                        if (rawStatus === "connecting" || rawStatus === "starting") { icon = "⏳"; msg = "جاري إنشاء الاتصال..."; }
                        else if (sess.isLoggedOut || rawStatus === "logged_out") { icon = "🚪"; msg = "تم الفصل — اختر طريقة الربط أدناه"; }
                        else if (rawStatus === "pairing") { icon = "🔢"; msg = "كود الربط جاهر — أدخله في هاتفك الآن"; }
                        else if (isInOperation) { icon = "⏳"; msg = "جاري معالجة العملية..."; }
                        qrBox.innerHTML = '<div class="qr-placeholder"><span>' + icon + '</span><p>' + msg + '</p></div>';
                    }
                }
            }

            // --- Buttons state ---
            const connectBtn = document.getElementById("connectBtn");
            const restartBtn = document.getElementById("restartBtn");
            const disconnectBtn = document.getElementById("disconnectBtn");
            const isConnNow = rawStatus === "connecting" || rawStatus === "starting" || isConnecting || isInOperation;
            if (connectBtn) connectBtn.disabled = isConnNow || isConnected;
            if (restartBtn) restartBtn.disabled = !isConnected;
            if (disconnectBtn) disconnectBtn.disabled = !isConnected;

            // --- Enhanced (wa*) buttons ---
            const waRestart = document.getElementById("waRestartBtn");
            const waStop = document.getElementById("waStopBtn");
            const waLogout = document.getElementById("waLogoutBtn");
            if (waRestart) waRestart.disabled = !isConnected;
            if (waStop) waStop.disabled = !isConnected;
            if (waLogout) waLogout.disabled = !isConnected;

            // --- Stats ---
            safeSetText("waStatsMessagesReceived", sess.messagesReceived || 0);
            safeSetText("waStatsMessagesSent", sess.messagesSent || 0);
            safeSetText("waStatsConnectCount", sess.connectCount || 0);
            safeSetText("waStatsDisconnectCount", sess.disconnectCount || 0);
        } catch (e) { console.error("refreshQR error", e); }
    }

    async function loadUsers() {
        try {
            const res = await API.getUsers(500);
            const tbody = document.getElementById("usersBody");
            if (!tbody || !res.users) {
                tbody.innerHTML = '<tr><td colspan="5" style="text-align:center;color:var(--muted)">لا يوجد مستخدمين</td></tr>';
                return;
            }
            if (res.users.length === 0) {
                tbody.innerHTML = '<tr><td colspan="5" style="text-align:center;color:var(--muted)">لا يوجد مستخدمين بعد</td></tr>';
                return;
            }
            tbody.innerHTML = res.users.map(function(u) {
                var blockBtn = u.blocked
                    ? '<button class="button small success" onclick="unblockUser(\'' + u.jid + '\')">✅ فك الحظر</button>'
                    : '<button class="button small danger" onclick="blockUser(\'' + u.jid + '\')">🚫 حظر</button>';
                return '<tr><td>' + (u.name || "--") + '</td>'
                    + '<td dir="ltr" style="text-align:right">' + (u.phone || "--") + '</td>'
                    + '<td>' + (u.message_count || 0) + '</td>'
                    + '<td>' + fmtDate(u.last_interaction) + '</td>'
                    + '<td>'
                        + '<button class="button small" onclick="openChat(\'' + u.jid + '\',\'' + escJs(u.name) + '\')" style="margin-left:4px">💬 عرض المحادثة</button>'
                        + ' ' + blockBtn
                    + '</td></tr>';
            }).join("");
        } catch(e) { console.error("loadUsers error", e); }
    }

    async function loadLogs() {
        try {
            const res = await API.getActivities(100);
            const el = document.getElementById("logsList");
            if (!el || !res.activities || res.activities.length === 0) {
                if (el) el.innerHTML = '<div style="color:var(--muted)">لا توجد سجلات</div>';
                return;
            }
            el.innerHTML = res.activities.map(function(a) {
                return '<div class="log ' + (a.type === "error" ? "error" : a.type === "success" ? "success" : "") + '" style="margin-bottom:6px;padding:8px 12px;border-radius:8px;background:rgba(255,255,255,0.02)">'
                    + '<span style="font-size:10px;color:var(--muted)">' + fmtDate(a.created_at) + '</span>'
                    + '<strong style="margin:0 8px">' + a.title + '</strong>'
                    + '<p style="font-size:11px;color:var(--muted);margin:0">' + (a.description || "") + '</p>'
                    + '</div>';
            }).join("");
        } catch(e) { console.error("loadLogs error", e); }
    }

    window.blockUser = async function(jid) {
        var r = await API.blockUser(jid);
        showToast(r.changed ? "تم حظر المستخدم" : "فشل الحظر", r.changed ? "success" : "error");
        loadUsers();
    };
    window.unblockUser = async function(jid) {
        var r = await API.unblockUser(jid);
        showToast(r.changed ? "تم فك الحظر" : "فشل العملية", r.changed ? "success" : "error");
        loadUsers();
    };

    var connectBtn = document.getElementById("connectBtn");
    if (connectBtn) {
        connectBtn.addEventListener("click", async function() {
            if (isConnecting) return;
            isConnecting = true;
            connectBtn.disabled = true;
            connectBtn.textContent = "⏳ جاري إنشاء الجلسة...";
            startPairingPoll(); // begin real status polling (every 2s)
            try {
                const statusRes = await API.getSessionStatus();
                const sess = (statusRes && statusRes.session) || {};
                const rawSt = sess.status || "idle";

                // Only start a fresh socket if not already connecting/QR-ing.
                if (sess.exists && (rawSt === "connecting" || rawSt === "starting" || rawSt === "qr")) {
                    showToast("📱 الجلسة قيد الإنشاء بالفعل — اعرض QR", "info");
                } else {
                    await API.startSession();
                    showToast("📱 جاري إنشاء جلسة واتساب جديدة...", "info");
                }

                await refreshQR();
            } catch (err) {
                console.error("connect error", err);
                showToast("❌ فشل بدء جلسة واتساب", "error");
            } finally {
                isConnecting = false;
                connectBtn.textContent = "📱 ربط واتساب";
                await refreshQR();
            }
        });
    }

    var restartBtn = document.getElementById("restartBtn");
    if (restartBtn) {
        restartBtn.addEventListener("click", async function() {
            try {
                await API.restartSession();
                showToast("🔄 جاري إعادة التشغيل...", "info");
                isConnecting = true;
                restartBtn.disabled = true;
                await refreshQR();
                setTimeout(function() { isConnecting = false; restartBtn.disabled = false; }, 15000);
            } catch(e) {
                showToast("❌ فشل إعادة التشغيل", "error");
                isConnecting = false;
                restartBtn.disabled = false;
            }
        });
    }

    var disconnectBtn = document.getElementById("disconnectBtn");
    if (disconnectBtn) {
        disconnectBtn.addEventListener("click", async function() {
            if (!confirm("متأكد إنك عايز تفصل واتساب مؤقتاً؟ (مش هيتحذف الربط)")) return;
            try {
                await API.stopSession();
                showToast("⏸️ تم فصل واتساب مؤقتاً", "success");
                await refreshQR();
                await loadDashboard();
            } catch(e) {
                showToast("❌ فشل قطع الاتصال", "error");
            }
        });
    }

    var adminBtn = document.getElementById("adminBtn");
    if (adminBtn) adminBtn.addEventListener("click", function() { window.location.href = "./admin.html"; });

    var logoutBtn = document.getElementById("logoutBtn");
    if (logoutBtn) {
        logoutBtn.addEventListener("click", async function() {
            try { await API.logout(); } catch(e) {}
            localStorage.clear();
            window.location.href = "./login.html";
        });
    }

    // Real status polling — single source of truth.
    // The backend status endpoint is polled every 2.5s so the UI reacts
    // to genuine Baileys connection state changes (connected/disconnected/
    // logged_out) without any fake success.
    function startPairingPoll() {
        if (statusPollInterval) { clearInterval(statusPollInterval); statusPollInterval = null; }
        statusPollInterval = setInterval(function() {
            refreshQR();
        }, 2500);
    }
    function stopPairingPoll() {
        if (statusPollInterval) { clearInterval(statusPollInterval); statusPollInterval = null; }
        // Light heartbeat so UI stays fresh even when idle.
        if (!reconnectInterval) {
            reconnectInterval = setInterval(function() { loadDashboard(); refreshQR(); }, 3000);
        }
    }

    function startAutoRefresh() {
        loadDashboard();
        refreshQR();
        clearInterval(reconnectInterval);
        reconnectInterval = setInterval(function() { loadDashboard(); refreshQR(); }, 3000);
    }

    // =============================================
    // Tab Switching (QR / Pairing Code)
    // =============================================
    var tabButtons = document.querySelectorAll(".auth-tab");
    tabButtons.forEach(function(btn) {
        btn.addEventListener("click", function() {
            var tab = this.dataset.tab;
            tabButtons.forEach(function(b) { b.classList.remove("active"); });
            this.classList.add("active");
            var qrPanel = document.getElementById("qrPanel");
            var pairingPanel = document.getElementById("pairingPanel");
            if (tab === "qr") {
                qrPanel.style.display = "block";
                pairingPanel.style.display = "none";
            } else {
                qrPanel.style.display = "none";
                pairingPanel.style.display = "block";
            }
        });
    });

    // =============================================
    // Pairing Code Flow
    // =============================================
    var pairingActive = false;
    var pairedPhoneNumber = "";
    var pairingTimeout = null;
    var pairingPollInterval = null;
    var pairingFinished = false;

    var requestPairingBtn = document.getElementById("requestPairingBtn");
    if (requestPairingBtn) {
        requestPairingBtn.addEventListener("click", async function() {
            var phoneInput = document.getElementById("phoneNumber");
            var phone = phoneInput ? phoneInput.value.trim() : "";
            if (!phone) {
                showToast("❌ الرجاء إدخال رقم الهاتف", "error");
                return;
            }
            var cleanPhone = phone.replace(/[\s\-\+]/g, "").replace(/^00/, "");
            if (!/^\d{8,15}$/.test(cleanPhone)) {
                showToast("❌ رقم الهاتف غير صالح (8-15 رقم)", "error");
                return;
            }
            requestPairingBtn.disabled = true;
            requestPairingBtn.textContent = "⏳ جاري الطلب...";
            pairingFinished = false;
            if (pairingPollInterval) { clearInterval(pairingPollInterval); pairingPollInterval = null; }
            try {
                // 15 second timeout
                var timeoutPromise = new Promise(function(_, reject) {
                    pairingTimeout = setTimeout(function() {
                        reject(new Error("timeout"));
                    }, 15000);
                });
                var racePromise = Promise.race([
                    API.requestPairingCode(cleanPhone),
                    timeoutPromise
                ]);
                var res = await racePromise;
                if (pairingTimeout) { clearTimeout(pairingTimeout); pairingTimeout = null; }

                // Backend may return success:false with error in message field
                if (!res.success) {
                    showToast("❌ " + (res.error || res.message || "فشل طلب كود الربط"), "error");
                    return;
                }
                // Some backends use "message" as error text even on success path
                if (res.status === "connected") {
                    showPairingSuccess(res.phone || cleanPhone);
                } else if (res.pairingCode) {
                    pairedPhoneNumber = res.phone || cleanPhone;
                    showPairingCode(res.pairingCode, res.phone || cleanPhone);
                    // Start faster polling while waiting for connection
                    startPairingPolling();
                } else {
                    showToast("❌ " + (res.message || "لم يتم استلام كود الربط"), "error");
                }
            } catch(e) {
                if (e.message === "timeout") {
                    showToast("❌ انتهت مهلة الطلب (15 ثانية) — تأكد من اتصال الإنترنت", "error");
                } else {
                    showToast("❌ فشل في الحصول على كود الربط", "error");
                }
            } finally {
                if (pairingTimeout) { clearTimeout(pairingTimeout); pairingTimeout = null; }
                requestPairingBtn.disabled = false;
                requestPairingBtn.textContent = "🔢 الحصول على كود الربط";
            }
        });
    }

    // Poll the REAL status endpoint every 2s during pairing until the
    // backend reports a genuine Baileys "connected" (open) state, a real
    // failure (error/logged_out), or a soft timeout that lets the user
    // request a fresh code without creating duplicate sessions.
    function startPairingPolling() {
        if (pairingPollInterval) { clearInterval(pairingPollInterval); pairingPollInterval = null; }
        var elapsed = 0;
        var MAX_WAIT = 60; // WhatsApp rejects pairing quickly; don't make the
        // user wait the full 90s for a code that will never confirm.
        pairingPollInterval = setInterval(function() {
            elapsed += 2;
            var statusEl = document.getElementById("pairingStatus");
            if (statusEl && elapsed < MAX_WAIT && !pairingFinished) {
                statusEl.textContent = "⏳ في انتظار إتمام الربط... (" + Math.min(elapsed, MAX_WAIT) + "s)";
            }
            API.getSessionStatus().then(function(res) {
                var sess = (res && res.session) || {};
                // ONLY a real Baileys "open" counts as success.
                if (sess.status === "connected") {
                    pairingFinished = true;
                    if (pairingPollInterval) { clearInterval(pairingPollInterval); pairingPollInterval = null; }
                    stopPairingPoll();
                    showPairingSuccess(sess.phone || pairedPhoneNumber);
                    return;
                }
                // Real, terminal failures — show a clear message instead of
                // "جارٍ تسجيل الدخول" forever. The user can request a new code.
                if (sess.status === "error" || sess.isLoggedOut || sess.status === "logged_out") {
                    pairingFinished = true;
                    if (pairingPollInterval) { clearInterval(pairingPollInterval); pairingPollInterval = null; }
                    if (statusEl) {
                        statusEl.textContent = sess.isLoggedOut
                            ? "🚪 تم تسجيل الخروج — اطلب كوداً جديداً"
                            : "⛔ حدث خطأ أثناء الربط — اطلب كوداً جديداً";
                    }
                    requestPairingBtn.disabled = false;
                    requestPairingBtn.textContent = "🔢 الحصول على كود الربط";
                    showToast(
                        sess.isLoggedOut
                            ? "🚪 تم تسجيل الخروج من واتساب — اطلب كوداً جديداً"
                            : "⛔ فشل الربط — يمكنك طلب كود جديد",
                        "error"
                    );
                }
                // If the backend recorded a pairing rejection reason, surface it.
                if (sess.pairingError && statusEl && !pairingFinished) {
                    statusEl.textContent = "⚠️ " + sess.pairingError + " — اطلب كوداً جديداً";
                    requestPairingBtn.disabled = false;
                    requestPairingBtn.textContent = "🔢 الحصول على كود الربط";
                }
            }).catch(function(){});
            if (elapsed >= MAX_WAIT) {
                if (pairingPollInterval) { clearInterval(pairingPollInterval); pairingPollInterval = null; }
                var statusEl2 = document.getElementById("pairingStatus");
                if (statusEl2 && !pairingFinished) {
                    statusEl2.textContent = "⚠️ لم يُؤكَّد الربط. أسباب شائعة: رقم غير مسجّل على واتساب، أو حظر مؤقت من واتساب بسبب تكرار الطلبات — اطلب كوداً جديداً بعد قليل.";
                }
                requestPairingBtn.disabled = false;
                requestPairingBtn.textContent = "🔢 الحصول على كود الربط";
            }
        }, 2000);
    }

    function showPairingCode(code, phone) {
        var formEl = document.getElementById("pairingFormSection");
        var resultEl = document.getElementById("pairingResultSection");
        var successEl = document.getElementById("pairingSuccessSection");
        if (formEl) formEl.style.display = "none";
        if (resultEl) resultEl.style.display = "block";
        if (successEl) successEl.style.display = "none";
        var display = document.getElementById("pairingCodeDisplay");
        if (display) {
            // Baileys returns the REAL pairing code as a String of exactly
            // 8 characters (uppercase letters + digits), e.g. "P6XW3HEB".
            // NEVER strip letters/format it as digits only — that was the bug
            // that turned the real 8-char code into a 4-digit number.
            // Treat it strictly as an opaque alphanumeric string and show it
            // verbatim, LTR, in a monospace block.
            var raw = String(code == null ? "" : code).trim().toUpperCase();
            display.textContent = raw;
        }
        pairingActive = true;
        showToast("✅ تم إرسال كود الربط — أدخله في واتساب", "success");
    }

    function showPairingSuccess(phone) {
        if (pairingPollInterval) { clearInterval(pairingPollInterval); pairingPollInterval = null; }
        document.getElementById("pairingFormSection").style.display = "none";
        document.getElementById("pairingResultSection").style.display = "none";
        document.getElementById("pairingSuccessSection").style.display = "block";
        var phEl = document.getElementById("pairedPhone");
        if (phEl) phEl.textContent = "+" + phone;
        pairingActive = false;
        showToast("✅ تم ربط WhatsApp بنجاح!", "success");
    }

    var copyPairingBtn = document.getElementById("copyPairingBtn");
    if (copyPairingBtn) {
        copyPairingBtn.addEventListener("click", function() {
            var codeEl = document.getElementById("pairingCodeDisplay");
            if (codeEl) {
                navigator.clipboard.writeText(codeEl.textContent.replace(/-/g, "")).then(function() {
                    showToast("✅ تم نسخ الكود", "success");
                });
            }
        });
    }

    var cancelPairingBtn = document.getElementById("cancelPairingBtn");
    if (cancelPairingBtn) {
        cancelPairingBtn.addEventListener("click", function() {
            if (pairingPollInterval) { clearInterval(pairingPollInterval); pairingPollInterval = null; }
            document.getElementById("pairingFormSection").style.display = "block";
            document.getElementById("pairingResultSection").style.display = "none";
            document.getElementById("pairingSuccessSection").style.display = "none";
            pairingActive = false;
        });
    }

    // =============================================
    // Enhanced (wa*) action buttons — single owner of
    // control now that whatsapp-enhanced.js is removed.
    // =============================================

    var waRestartBtn = document.getElementById("waRestartBtn");
    if (waRestartBtn) {
        waRestartBtn.addEventListener("click", async function() {
            try {
                await API.restartSession();
                showToast("🔄 جاري إعادة الاتصال...", "success");
                setTimeout(refreshQR, 2000);
            } catch (e) { showToast("❌ فشل إعادة الاتصال", "error"); }
        });
    }

    var waStopBtn = document.getElementById("waStopBtn");
    if (waStopBtn) {
        waStopBtn.addEventListener("click", async function() {
            if (!confirm("فصل الاتصال مؤقتاً (يحتفظ بالربط)؟")) return;
            try {
                await API.stopSession();
                showToast("⏸️ تم فصل الاتصال مؤقتاً", "success");
                setTimeout(refreshQR, 1000);
            } catch (e) { showToast("❌ فشل فصل الاتصال", "error"); }
        });
    }

    var waLogoutBtn = document.getElementById("waLogoutBtn");
    if (waLogoutBtn) {
        waLogoutBtn.addEventListener("click", function() {
            // Open the confirmation modal instead of a bare confirm().
            var modal = document.getElementById("cancelSessionModal");
            if (modal) modal.style.display = "flex";
        });
    }

    // Cancel Session modal wiring (Logout == delete this user's session only).
    var cancelModal = document.getElementById("cancelSessionModal");
    if (cancelModal) {
        var cancelNo = document.getElementById("cancelSessionNo");
        var cancelYes = document.getElementById("cancelSessionYes");
        if (cancelNo) cancelNo.addEventListener("click", function() { cancelModal.style.display = "none"; });
        if (cancelYes) cancelYes.addEventListener("click", async function() {
            cancelModal.style.display = "none";
            try {
                await API.logoutSession();
                showToast("🚪 تم إلغاء الجلسة وحذف بيانات الربط", "success");
                setTimeout(refreshQR, 1000);
            } catch (e) { showToast("❌ فشل إلغاء الجلسة", "error"); }
        });
        cancelModal.addEventListener("click", function(e) {
            if (e.target === cancelModal) cancelModal.style.display = "none";
        });
    }

    // =============================================
    // Bot Settings Module (integrated, no separate page)
    // Single source of truth: DB -> API -> Message Handler
    // =============================================
    (function initBotSettingsModule() {
        var currentSettings = null;
        var dirty = false;
        var statsInterval = null;

        function $(id) { return document.getElementById(id); }

        function setDirty(v) {
            dirty = !!v;
            var badge = $("botSettingsUnsavedBadge");
            if (badge) badge.style.display = dirty ? "inline-block" : "none";
        }

        function renderTagList(listEl, items, onRemove) {
            if (!listEl) return;
            listEl.textContent = "";
            (items || []).forEach(function(item) {
                var tag = document.createElement("div");
                tag.className = "tag";
                var span = document.createElement("span");
                span.textContent = item;
                span.title = item;
                var rm = document.createElement("span");
                rm.className = "tag-remove";
                rm.textContent = "✕";
                rm.addEventListener("click", function() { onRemove(item); });
                tag.appendChild(span);
                tag.appendChild(rm);
                listEl.appendChild(tag);
            });
        }

        function addToList(arr, value) {
            value = (value || "").trim();
            if (!value) return arr;
            var lower = value.toLowerCase();
            if (!(arr || []).some(function(x) { return x.toLowerCase() === lower; })) {
                arr = (arr || []).concat([value]);
            }
            return arr;
        }

        function updateStatusIndicator(enabled) {
            var ind = $("bsStatusIndicator");
            if (!ind) return;
            if (enabled) ind.innerHTML = '<span class="status-online">🟢 البوت يعمل</span>';
            else ind.innerHTML = '<span class="status-offline">🔴 البوت متوقف</span>';
        }

        function updateGroupModeUI() {
            var gm = document.querySelector('input[name="bsGroupMode"]:checked');
            var mode = gm ? gm.value : "all";
            $("bsAllowedGroupsSection").classList.toggle("hidden", mode !== "allowed");
            $("bsBlockedGroupsSection").classList.toggle("hidden", mode !== "blocked");
        }

        function collectSettings() {
            var groupMode = "all";
            var gm = document.querySelector('input[name="bsGroupMode"]:checked');
            if (gm) groupMode = gm.value;
            return {
                enabled: $("bsEnabled").checked,
                reply_private: $("bsReplyPrivate").checked,
                reply_groups: $("bsReplyGroups").checked,
                reply_mentions: $("bsReplyMentions").checked,
                reply_commands: $("bsReplyCommands").checked,
                response_style: $("bsResponseStyle").value,
                system_prompt: $("bsSystemPrompt").value.trim(),
                reply_delay: parseInt($("bsReplyDelay").value, 10) || 0,
                group_mode: groupMode,
                allowed_groups: currentSettings.allowed_groups,
                blocked_groups: currentSettings.blocked_groups,
                blocked_users: currentSettings.blocked_users,
                trigger_keywords: currentSettings.trigger_keywords,
                ignore_keywords: currentSettings.ignore_keywords
            };
        }

        function populateSettings(s) {
            if (!s) return;
            currentSettings = JSON.parse(JSON.stringify(s));
            $("bsEnabled").checked = !!s.enabled;
            $("bsReplyPrivate").checked = !!s.reply_private;
            $("bsReplyGroups").checked = !!s.reply_groups;
            $("bsReplyMentions").checked = !!s.reply_mentions;
            $("bsReplyCommands").checked = !!s.reply_commands;
            $("bsResponseStyle").value = s.response_style || "balanced";
            $("bsSystemPrompt").value = s.system_prompt || "";
            $("bsSystemPromptCount").textContent = $("bsSystemPrompt").value.length;
            $("bsReplyDelay").value = s.reply_delay || 0;
            $("bsDelayValue").textContent = (s.reply_delay || 0) + " ms";
            var g = document.querySelector('input[name="bsGroupMode"][value="' + (s.group_mode || "all") + '"]');
            if (g) g.checked = true;
            updateGroupModeUI();
            renderTagList($("bsAllowedGroupsList"), s.allowed_groups, bindAllowedRemove);
            renderTagList($("bsBlockedGroupsList"), s.blocked_groups, bindBlockedGroupRemove);
            renderTagList($("bsBlockedUsersList"), s.blocked_users, bindBlockedUserRemove);
            renderTagList($("bsTriggerList"), s.trigger_keywords, bindTriggerRemove);
            renderTagList($("bsIgnoreList"), s.ignore_keywords, bindIgnoreRemove);
            updateStatusIndicator(s.enabled);
        }

        function bindAllowedRemove(item) {
            currentSettings.allowed_groups = currentSettings.allowed_groups.filter(function(x) { return x !== item; });
            renderTagList($("bsAllowedGroupsList"), currentSettings.allowed_groups, bindAllowedRemove);
            setDirty(true);
        }
        function bindBlockedGroupRemove(item) {
            currentSettings.blocked_groups = currentSettings.blocked_groups.filter(function(x) { return x !== item; });
            renderTagList($("bsBlockedGroupsList"), currentSettings.blocked_groups, bindBlockedGroupRemove);
            setDirty(true);
        }
        function bindBlockedUserRemove(item) {
            currentSettings.blocked_users = currentSettings.blocked_users.filter(function(x) { return x !== item; });
            renderTagList($("bsBlockedUsersList"), currentSettings.blocked_users, bindBlockedUserRemove);
            setDirty(true);
        }
        function bindTriggerRemove(item) {
            currentSettings.trigger_keywords = currentSettings.trigger_keywords.filter(function(x) { return x !== item; });
            renderTagList($("bsTriggerList"), currentSettings.trigger_keywords, bindTriggerRemove);
            setDirty(true);
        }
        function bindIgnoreRemove(item) {
            currentSettings.ignore_keywords = currentSettings.ignore_keywords.filter(function(x) { return x !== item; });
            renderTagList($("bsIgnoreList"), currentSettings.ignore_keywords, bindIgnoreRemove);
            setDirty(true);
        }

        function displayStats(stats) {
            var el = $("bsStats");
            if (!el || !stats) return;
            var boxes = [
                ["📩 الرسائل المستلمة", stats.messages_received],
                ["💬 الردود", stats.messages_replied],
                ["👤 الردود الخاصة", stats.private_replies],
                ["👥 ردود الجروبات", stats.group_replies],
                ["⏭️ المتجاهلة", stats.ignored_messages],
                ["❌ الردود الفاشلة", stats.failed_replies],
                ["🕐 آخر نشاط", stats.last_activity ? new Date(stats.last_activity).toLocaleString("ar-EG") : "--"]
            ];
            el.textContent = "";
            boxes.forEach(function(b) {
                var box = document.createElement("div");
                box.className = "stat-box";
                var v = document.createElement("div");
                v.className = "stat-val";
                v.textContent = b[1];
                var l = document.createElement("div");
                l.className = "stat-lbl";
                l.textContent = b[0];
                box.appendChild(v); box.appendChild(l);
                el.appendChild(box);
            });
        }

        async function loadBotStats() {
            try {
                var res = await API.request("/bot/stats");
                if (res && res.success && res.stats) displayStats(res.stats);
            } catch (e) { /* ignore */ }
        }

        async function loadBotSettings() {
            $("botSettingsLoading").style.display = "block";
            $("botSettingsContent").style.display = "none";
            try {
                var res = await API.request("/bot/settings");
                if (!res || res.success === false) {
                    showToast("❌ فشل تحميل إعدادات البوت" + (res && res.error ? ": " + res.error : ""), "error");
                    return;
                }
                populateSettings(res.settings);
                $("botSettingsLoading").style.display = "none";
                $("botSettingsContent").style.display = "block";
                setDirty(false);
                loadBotStats();
            } catch (e) {
                showToast("❌ فشل تحميل إعدادات البوت", "error");
            }
        }

        async function saveBotSettings() {
            var btn = $("bsSaveBtn");
            btn.disabled = true;
            btn.textContent = "⏳ جاري الحفظ...";
            try {
                var payload = collectSettings();
                var res = await API.request("/bot/settings", {
                    method: "PUT",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify(payload)
                });
                if (res && res.success) {
                    currentSettings = res.settings;
                    populateSettings(res.settings);
                    setDirty(false);
                    showToast("✅ تم حفظ إعدادات البوت بنجاح", "success");
                    loadBotStats();
                } else {
                    showToast("❌ فشل حفظ الإعدادات" + (res && res.error ? ": " + res.error : ""), "error");
                }
            } catch (e) {
                showToast("❌ حدث خطأ أثناء الحفظ", "error");
            } finally {
                btn.disabled = false;
                btn.textContent = "💾 حفظ الإعدادات";
            }
        }

        function showResetConfirm() {
            var overlay = document.createElement("div");
            overlay.className = "confirm-overlay";
            overlay.innerHTML = '<div class="confirm-modal"><h3>↩️ إعادة الإعدادات</h3>' +
                '<p>هل أنت متأكد من إعادة جميع إعدادات البوت للوضع الافتراضي؟</p>' +
                '<div class="confirm-actions"><button class="confirm-cancel">إلغاء</button>' +
                '<button class="confirm-ok">إعادة التعيين</button></div></div>';
            document.body.appendChild(overlay);
            overlay.querySelector(".confirm-cancel").addEventListener("click", function() {
                document.body.removeChild(overlay);
            });
            overlay.querySelector(".confirm-ok").addEventListener("click", function() {
                document.body.removeChild(overlay);
                resetBotSettings();
            });
        }

        async function resetBotSettings() {
            try {
                var res = await API.request("/bot/settings/reset", { method: "POST" });
                if (res && res.success) {
                    populateSettings(res.settings);
                    setDirty(false);
                    showToast("✅ تمت إعادة إعدادات البوت للوضع الافتراضي", "success");
                    loadBotStats();
                } else {
                    showToast("❌ فشل إعادة التعيين" + (res && res.error ? ": " + res.error : ""), "error");
                }
            } catch (e) {
                showToast("❌ فشل إعادة التعيين", "error");
            }
        }

        // --- Event wiring ---
        ["bsEnabled","bsReplyPrivate","bsReplyGroups","bsReplyMentions","bsReplyCommands","bsResponseStyle","bsSystemPrompt","bsReplyDelay"]
            .forEach(function(id) {
                var el = $(id);
                if (el) { el.addEventListener("change", function() { setDirty(true); }); el.addEventListener("input", function() { setDirty(true); }); }
            });
        document.querySelectorAll('input[name="bsGroupMode"]').forEach(function(r) {
            r.addEventListener("change", function() { updateGroupModeUI(); setDirty(true); });
        });
        var sp = $("bsSystemPrompt");
        if (sp) sp.addEventListener("input", function() { $("bsSystemPromptCount").textContent = sp.value.length; });
        var rd = $("bsReplyDelay");
        if (rd) rd.addEventListener("input", function() { $("bsDelayValue").textContent = rd.value + " ms"; });

        function wireTagAdd(inputId, btnId, targetArrKey, bindFn, listId) {
            var input = $(inputId), btn = $(btnId);
            if (!input || !btn) return;
            function doAdd() {
                currentSettings[targetArrKey] = addToList(currentSettings[targetArrKey], input.value);
                renderTagList($(listId), currentSettings[targetArrKey], bindFn);
                input.value = "";
                setDirty(true);
            }
            btn.addEventListener("click", doAdd);
            input.addEventListener("keydown", function(e) { if (e.key === "Enter") { e.preventDefault(); doAdd(); } });
        }
        wireTagAdd("bsAllowedGroupInput", "bsAddAllowedGroup", "allowed_groups", bindAllowedRemove, "bsAllowedGroupsList");
        wireTagAdd("bsBlockedGroupInput", "bsAddBlockedGroup", "blocked_groups", bindBlockedGroupRemove, "bsBlockedGroupsList");
        wireTagAdd("bsBlockedUserInput", "bsAddBlockedUser", "blocked_users", bindBlockedUserRemove, "bsBlockedUsersList");
        wireTagAdd("bsTriggerInput", "bsAddTrigger", "trigger_keywords", bindTriggerRemove, "bsTriggerList");
        wireTagAdd("bsIgnoreInput", "bsAddIgnore", "ignore_keywords", bindIgnoreRemove, "bsIgnoreList");

        if ($("bsSaveBtn")) $("bsSaveBtn").addEventListener("click", saveBotSettings);
        if ($("bsResetBtn")) $("bsResetBtn").addEventListener("click", showResetConfirm);

        // Explicit Bot ON / OFF buttons (functional, DB-backed, per-user).
        async function setBotEnabled(value) {
            try {
                var res = await API.request(value ? "/bot/on" : "/bot/off", { method: "POST" });
                if (res && res.success) {
                    if ($("bsEnabled")) $("bsEnabled").checked = !!value;
                    updateStatusIndicator(!!value);
                    showToast(value ? "🤖 تم تشغيل البوت" : "⏹️ تم إيقاف البوت", "success");
                } else {
                    showToast("❌ فشل تغيير حالة البوت" + (res && res.error ? ": " + res.error : ""), "error");
                }
            } catch (e) { showToast("❌ فشل تغيير حالة البوت", "error"); }
        }
        var botOnBtn = $("botOnBtn");
        var botOffBtn = $("botOffBtn");
        if (botOnBtn) botOnBtn.addEventListener("click", function() { setBotEnabled(true); });
        if (botOffBtn) botOffBtn.addEventListener("click", function() { setBotEnabled(false); });
        // Keep the toggle switch in sync with the explicit buttons.
        var bsEnabledToggle = $("bsEnabled");
        if (bsEnabledToggle) bsEnabledToggle.addEventListener("change", function() { setBotEnabled(bsEnabledToggle.checked); });

        var botTabOpened = false;
        document.querySelectorAll('.nav-item[data-page="bot-settings"], .bottom-nav-item[data-page="bot-settings"]').forEach(function(item) {
            item.addEventListener("click", function() {
                if (statsInterval) clearInterval(statsInterval);
                statsInterval = setInterval(function() {
                    if (document.getElementById("bot-settings").classList.contains("active-page")) loadBotStats();
                }, 8000);
                if (!botTabOpened) { botTabOpened = true; loadBotSettings(); }
            });
        });

        window.addEventListener("beforeunload", function(e) {
            closeChat();
            if (dirty) { e.preventDefault(); e.returnValue = ""; }
        });
    })();

    initAuth().then(function(ok) { if (ok) startAutoRefresh(); });
});