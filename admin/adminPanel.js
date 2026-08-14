// ========================================
// WhatsApp Admin Panel
// ========================================

function createAdminPanel({
    botStateService,
    config,
    logger,
    memoryService,
    databaseService,
    aiService,
}) {

    // ========================================
    // Normalize Number
    // ========================================

    function normalizeNumber(value) {

        if (!value) {
            return "";
        }

        return String(value)
            .replace(/\D/g, "");
    }

    // ========================================
    // Extract Number From JID
    // ========================================

    function getJidNumber(jid) {

        if (!jid) {
            return "";
        }

        return String(jid)
            .split("@")[0]
            .split(":")[0]
            .replace(/\D/g, "");
    }

    // ========================================
    // Get JID Type
    // ========================================

    function getJidType(jid) {

        if (!jid) {
            return "UNKNOWN";
        }

        if (jid.includes("@lid")) {
            return "LID";
        }

        if (jid.includes("@s.whatsapp.net")) {
            return "PHONE";
        }

        if (jid.includes("@g.us")) {
            return "GROUP";
        }

        if (jid.includes("@broadcast")) {
            return "BROADCAST";
        }

        return "OTHER";
    }

    // ========================================
    // Get Phone Number From Message
    // ========================================

    function getPhoneNumber(jid, msg) {

        const candidates = [

            msg?.key?.remoteJidAlt,

            msg?.key?.senderPn,

            msg?.key?.participantPn,

            msg?.key?.senderLid,

            msg?.key?.participant,

            msg?.participant,

            msg?.senderPn,

            msg?.participantPn,

            msg?.remoteJidAlt,

            jid,
        ];

        for (const candidate of candidates) {

            if (!candidate) {
                continue;
            }

            const value = String(candidate);

            // Ignore LID
            if (value.includes("@lid")) {
                continue;
            }

            const number =
                getJidNumber(value);

            if (number) {
                return number;
            }
        }

        return "";
    }

    // ========================================
    // Get Allowed Numbers
    // ========================================

    function getAllowedNumbers() {

        const owner =
            normalizeNumber(
                config?.ownerNumber ||
                process.env.OWNER_NUMBER
            );

        const admin =
            normalizeNumber(
                config?.adminNumber ||
                process.env.ADMIN_NUMBER
            );

        return {
            owner,
            admin,
        };
    }

    // ========================================
    // Check Admin
    // ========================================

    function isAdmin(jid, msg) {

        if (!jid) {
            return false;
        }

        const {
            owner,
            admin,
        } = getAllowedNumbers();

        const jidNumber =
            getJidNumber(jid);

        const jidType =
            getJidType(jid);

        const phoneNumber =
            getPhoneNumber(
                jid,
                msg
            );

        const directMatch =
            jidNumber === owner ||
            jidNumber === admin;

        const phoneMatch =
            phoneNumber === owner ||
            phoneNumber === admin;

        const allowed =
            directMatch ||
            phoneMatch;

        logger.info(
            {
                jid,
                jidType,
                jidNumber,
                phoneNumber,

                remoteJidAlt:
                    msg?.key?.remoteJidAlt || "",

                senderPn:
                    msg?.key?.senderPn || "",

                participantPn:
                    msg?.key?.participantPn || "",

                participant:
                    msg?.key?.participant || "",

                owner,
                admin,

                directMatch,
                phoneMatch,
                allowed,
            },

            allowed
                ? "👑 Admin access granted"
                : "🚫 Admin access denied"
        );

        return allowed;
    }

    // ========================================
    // Help Menu
    // ========================================

    function getHelpMenu() {

        return `
╔════════════════════════════╗
       🤖 عبداللهBot
       لوحة الإدارة
╚════════════════════════════╝

📊 الحالة

/admin status
عرض حالة البوت

/admin on
تشغيل البوت

/admin off
إيقاف البوت

━━━━━━━━━━━━━━━━━━━━

🧠 الذكاء الاصطناعي

/admin ai on
تشغيل الذكاء الاصطناعي

/admin ai off
إيقاف الذكاء الاصطناعي

/admin model
عرض موديل الذكاء الاصطناعي

/admin reset
إعادة ضبط إعدادات AI

━━━━━━━━━━━━━━━━━━━━

👥 المستخدمين

/admin users
عرض المستخدمين

/admin user 201xxxxxxxxx
عرض معلومات مستخدم

/admin ban 201xxxxxxxxx
حظر مستخدم

/admin unban 201xxxxxxxxx
إلغاء حظر مستخدم

━━━━━━━━━━━━━━━━━━━━

💾 الذاكرة

/admin memory
عرض حالة الذاكرة

/admin clear-memory
مسح الذاكرة بالكامل

/admin clear-memory 201xxxxxxxxx
مسح ذاكرة مستخدم

━━━━━━━━━━━━━━━━━━━━

📢 الرسائل

/admin broadcast
إرسال رسالة جماعية

/admin announce
إعلان للمستخدمين

━━━━━━━━━━━━━━━━━━━━

📈 الإحصائيات

/admin stats
إحصائيات البوت

━━━━━━━━━━━━━━━━━━━━

⚙️ النظام

/admin logs
معلومات السجلات

/admin uptime
مدة تشغيل البوت

/admin restart
إعادة تشغيل البوت

━━━━━━━━━━━━━━━━━━━━

📋 /admin help
عرض القائمة

👑 Owner / Admin Only
`.trim();
    }

    // ========================================
    // Status
    // ========================================

    function getStatus() {

        const enabled =
            botStateService &&
                typeof botStateService.isEnabled === "function"
                ? botStateService.isEnabled()
                : false;

        return `
🤖 حالة عبداللهBot

الحالة:
${enabled ? "🟢 شغال" : "🔴 متوقف"}

👑 الصلاحية:
Owner / Admin
`.trim();
    }

    // ========================================
    // AI Status
    // ========================================

    function getAIStatus() {

        const model =
            process.env.AI_MODEL ||
            "غير محدد";

        const temperature =
            process.env.AI_TEMPERATURE ||
            "غير محدد";

        const maxTokens =
            process.env.AI_MAX_TOKENS ||
            "غير محدد";

        return `
🧠 حالة الذكاء الاصطناعي

الحالة:
🟢 متاح

🤖 Model:
${model}

🌡️ Temperature:
${temperature}

🎯 Max Tokens:
${maxTokens}
`.trim();
    }

    // ========================================
    // Model
    // ========================================

    function getModelInfo() {

        return `
🤖 موديل الذكاء الاصطناعي

${process.env.AI_MODEL || "غير محدد"}
`.trim();
    }

    // ========================================
    // Uptime
    // ========================================

    function getUptime() {

        const seconds =
            Math.floor(
                process.uptime()
            );

        const days =
            Math.floor(
                seconds / 86400
            );

        const hours =
            Math.floor(
                (seconds % 86400) / 3600
            );

        const minutes =
            Math.floor(
                (seconds % 3600) / 60
            );

        const secs =
            seconds % 60;

        return `
⏱️ مدة تشغيل عبداللهBot

${days} يوم
${hours} ساعة
${minutes} دقيقة
${secs} ثانية
`.trim();
    }

    // ========================================
    // Config Info
    // ========================================

    function getSystemInfo() {

        return `
⚙️ معلومات النظام

🤖 Bot:
${config?.botName || process.env.BOT_NAME || "عبداللهBot"}

🧠 AI Model:
${process.env.AI_MODEL || "غير محدد"}

💾 Memory Limit:
${process.env.MEMORY_LIMIT || "غير محدد"}

🟢 Node:
${process.version}

💻 Platform:
${process.platform}

📦 PID:
${process.pid}
`.trim();
    }

    // ========================================
    // Memory Status
    // ========================================

    function getMemoryStatus() {

        if (!memoryService) {

            return `
💾 الذاكرة

⚠️ memoryService غير متصل.
`.trim();
        }

        return `
💾 حالة الذاكرة

🟢 memoryService متصل

📦 الحد:
${process.env.MEMORY_LIMIT || "غير محدد"}
`.trim();
    }

    // ========================================
    // Stats
    // ========================================

    function getStats() {

        const memory =
            process.memoryUsage();

        return `
📈 إحصائيات عبداللهBot

⏱️ Uptime:
${Math.floor(process.uptime())} ثانية

🧠 AI Model:
${process.env.AI_MODEL || "غير محدد"}

💾 Memory RSS:
${Math.round(
            memory.rss / 1024 / 1024
        )} MB

📦 Heap Used:
${Math.round(
            memory.heapUsed / 1024 / 1024
        )} MB

📦 Heap Total:
${Math.round(
            memory.heapTotal / 1024 / 1024
        )} MB

🟢 Node:
${process.version}
`.trim();
    }

    // ========================================
    // Handle Command
    // ========================================

    async function handleCommand(
        text,
        jid,
        msg
    ) {

        if (!text || !jid) {
            return null;
        }

        const command =
            text
                .trim()
                .toLowerCase();

        // ====================================
        // Only Admin Commands
        // ====================================

        if (
            command !== "/admin" &&
            !command.startsWith("/admin ")
        ) {
            return null;
        }

        // ====================================
        // Admin Check
        // ====================================

        if (
            !isAdmin(
                jid,
                msg
            )
        ) {

            logger.warn(
                {
                    jid,
                    command,

                    jidType:
                        getJidType(jid),

                    jidNumber:
                        getJidNumber(jid),

                    phoneNumber:
                        getPhoneNumber(
                            jid,
                            msg
                        ),

                    owner:
                        getAllowedNumbers().owner,

                    admin:
                        getAllowedNumbers().admin,
                },

                "🚫 Unauthorized admin command"
            );

            return null;
        }

        // ====================================
        // HELP
        // ====================================

        if (
            command === "/admin" ||
            command === "/admin help"
        ) {

            return getHelpMenu();
        }

        // ====================================
        // STATUS
        // ====================================

        if (
            command === "/admin status"
        ) {

            return getStatus();
        }

        // ====================================
        // ON
        // ====================================

        if (
            command === "/admin on"
        ) {

            if (
                botStateService &&
                typeof botStateService.setEnabled === "function"
            ) {

                botStateService.setEnabled(
                    true
                );
            }

            logger.info(
                {
                    jid,
                },

                "🟢 Admin enabled bot"
            );

            return `
🟢 تم تشغيل البوت بنجاح.

🤖 البوت الآن يستطيع الرد على الرسائل.
`.trim();
        }

        // ====================================
        // OFF
        // ====================================

        if (
            command === "/admin off"
        ) {

            if (
                botStateService &&
                typeof botStateService.setEnabled === "function"
            ) {

                botStateService.setEnabled(
                    false
                );
            }

            logger.info(
                {
                    jid,
                },

                "🔴 Admin disabled bot"
            );

            return `
🔴 تم إيقاف البوت بنجاح.

🤖 البوت لن يرد على الرسائل الآن.
`.trim();
        }

        // ====================================
        // AI ON
        // ====================================

        if (
            command === "/admin ai on"
        ) {

            if (
                botStateService &&
                typeof botStateService.setAIEnabled === "function"
            ) {

                botStateService.setAIEnabled(
                    true
                );
            }

            return `
🧠 تم تشغيل الذكاء الاصطناعي.

🟢 AI Enabled
`.trim();
        }

        // ====================================
        // AI OFF
        // ====================================

        if (
            command === "/admin ai off"
        ) {

            if (
                botStateService &&
                typeof botStateService.setAIEnabled === "function"
            ) {

                botStateService.setAIEnabled(
                    false
                );
            }

            return `
🧠 تم إيقاف الذكاء الاصطناعي.

🔴 AI Disabled
`.trim();
        }

        // ====================================
        // AI STATUS
        // ====================================

        if (
            command === "/admin ai"
        ) {

            return getAIStatus();
        }

        // ====================================
        // MODEL
        // ====================================

        if (
            command === "/admin model"
        ) {

            return getModelInfo();
        }

        // ====================================
        // RESET
        // ====================================

        if (
            command === "/admin reset"
        ) {

            logger.info(
                {
                    jid,
                },

                "🔄 Admin requested AI reset"
            );

            return `
🔄 تم تنفيذ طلب إعادة ضبط AI.

ℹ️ الإعدادات الحالية من ملف البيئة.
`.trim();
        }

        // ====================================
        // MEMORY
        // ====================================

        if (
            command === "/admin memory"
        ) {

            return getMemoryStatus();
        }

        // ====================================
        // USERS
        // ====================================

        if (
            command === "/admin users"
        ) {

            if (
                databaseService &&
                typeof databaseService.getUsersCount === "function"
            ) {

                const count =
                    await databaseService.getUsersCount();

                return `
👥 المستخدمين

📊 العدد:
${count}
`.trim();
            }

            return `
👥 المستخدمين

⚠️ databaseService غير متصل حاليًا.
`.trim();
        }

        // ====================================
        // USER
        // ====================================

        if (
            command.startsWith(
                "/admin user "
            )
        ) {

            const number =
                normalizeNumber(
                    command.substring(
                        "/admin user ".length
                    )
                );

            if (!number) {

                return `
❌ اكتب رقم المستخدم.

مثال:
/admin user 201xxxxxxxxx
`.trim();
            }

            if (
                databaseService &&
                (
                    typeof databaseService.getUserByPhone === "function" ||
                    typeof databaseService.getUser === "function"
                )
            ) {

                const user =
                    typeof databaseService.getUserByPhone === "function"
                        ? await databaseService.getUserByPhone(
                            number,
                            1
                        )
                        : await databaseService.getUser(
                            number
                        );

                if (!user) {

                    return `
❌ المستخدم غير موجود.
📱 ${number}
`.trim();
                }

                return `
👤 معلومات المستخدم

📱 الرقم:
${number}

📊 البيانات:
${JSON.stringify(
                    user,
                    null,
                    2
                )}
`.trim();
            }

            return `
👤 المستخدم:
${number}

⚠️ databaseService غير متصل حاليًا.
`.trim();
        }

        // ====================================
        // BAN
        // ====================================

        if (
            command.startsWith(
                "/admin ban "
            )
        ) {

            const number =
                normalizeNumber(
                    command.substring(
                        "/admin ban ".length
                    )
                );

            if (!number) {

                return `
❌ اكتب رقم المستخدم.

مثال:
/admin ban 201xxxxxxxxx
`.trim();
            }

            if (
                databaseService &&
                typeof databaseService.banUser === "function"
            ) {

                await databaseService.banUser(
                    number
                );

                return `
🚫 تم حظر المستخدم.

📱 ${number}
`.trim();
            }

            return `
🚫 المستخدم:
${number}

⚠️ databaseService غير متصل حاليًا.
`.trim();
        }

        // ====================================
        // UNBAN
        // ====================================

        if (
            command.startsWith(
                "/admin unban "
            )
        ) {

            const number =
                normalizeNumber(
                    command.substring(
                        "/admin unban ".length
                    )
                );

            if (!number) {

                return `
❌ اكتب رقم المستخدم.

مثال:
/admin unban 201xxxxxxxxx
`.trim();
            }

            if (
                databaseService &&
                typeof databaseService.unbanUser === "function"
            ) {

                await databaseService.unbanUser(
                    number
                );

                return `
🟢 تم إلغاء حظر المستخدم.

📱 ${number}
`.trim();
            }

            return `
🟢 المستخدم:
${number}

⚠️ databaseService غير متصل حاليًا.
`.trim();
        }

        // ====================================
        // CLEAR MEMORY
        // ====================================

        if (
            command === "/admin clear-memory"
        ) {

            if (
                memoryService &&
                typeof memoryService.clearAll === "function"
            ) {

                await memoryService.clearAll();

                return `
🧹 تم مسح ذاكرة جميع المستخدمين بنجاح.
`.trim();
            }

            return `
💾 memoryService غير متصل أو لا يدعم clearAll().
`.trim();
        }

        // ====================================
        // CLEAR USER MEMORY
        // ====================================

        if (
            command.startsWith(
                "/admin clear-memory "
            )
        ) {

            const number =
                normalizeNumber(
                    command.substring(
                        "/admin clear-memory ".length
                    )
                );

            if (!number) {

                return `
❌ اكتب رقم المستخدم.

مثال:
/admin clear-memory 201xxxxxxxxx
`.trim();
            }

            if (
                memoryService &&
                typeof memoryService.clear === "function"
            ) {

                await memoryService.clear(
                    number
                );

                return `
🧹 تم مسح ذاكرة المستخدم.

📱 ${number}
`.trim();
            }

            return `
💾 memoryService لا يدعم مسح ذاكرة المستخدم حاليًا.
`.trim();
        }

        // ====================================
        // STATS
        // ====================================

        if (
            command === "/admin stats"
        ) {

            return getStats();
        }

        // ====================================
        // UPTIME
        // ====================================

        if (
            command === "/admin uptime"
        ) {

            return getUptime();
        }

        // ====================================
        // LOGS
        // ====================================

        if (
            command === "/admin logs"
        ) {

            return `
📋 Logs

🟢 نظام التسجيل يعمل.

📦 Logger:
${logger ? "متصل" : "غير متصل"}

ℹ️ راجع Console / Hosting Logs لمشاهدة السجلات الكاملة.
`.trim();
        }

        // ====================================
        // BROADCAST
        // ====================================

        if (
            command === "/admin broadcast"
        ) {

            return `
📢 Broadcast

لازم تستخدم الأمر بالشكل ده:

/admin broadcast رسالتك هنا

مثال:

/admin broadcast مساء الخير يا شباب ❤️
`.trim();
        }

        // ====================================
        // ANNOUNCE
        // ====================================

        if (
            command === "/admin announce"
        ) {

            return `
📢 Announce

استخدم:

/admin announce رسالتك هنا
`.trim();
        }

        // ====================================
        // RESTART
        // ====================================

        if (
            command === "/admin restart"
        ) {

            logger.warn(
                {
                    jid,
                },

                "🔄 Admin requested restart"
            );

            setTimeout(
                () => {

                    process.exit(0);

                },
                1000
            );

            return `
🔄 جاري إعادة تشغيل عبداللهBot...

⏳ انتظر لحظات.
`.trim();
        }

        // ====================================
        // UNKNOWN
        // ====================================

        return `
❌ الأمر غير معروف.

اكتب:

/admin help
`.trim();
    }

    // ========================================
    // Public API
    // ========================================

    return {
        isAdmin,
        handleCommand,
        getHelpMenu,
        getJidNumber,
        getJidType,
        getPhoneNumber,
        getAllowedNumbers,
    };
}

// ========================================
// Export
// ========================================

module.exports = {
    createAdminPanel,
};