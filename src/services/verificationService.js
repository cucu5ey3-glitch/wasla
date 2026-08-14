// ============================================================
// Verification Service (DEPRECATED — OTP/phone verification was
// removed per product requirements: NO OTP / NO SMS / NO WhatsApp
// verification before a WhatsApp session).
//
// This module is kept ONLY because sqliteClient.js previously
// required it for the verification_codes table helpers. Those
// helpers are now dormant (the /api/auth/verify + /api/auth/
// resend-verification routes were deleted from index.js), but the
// require is retained so the database layer still loads. The
// functions here are no longer called by any live route.
// ============================================================

const crypto = require("crypto");

const CODE_TTL_MS = Number(process.env.VERIFICATION_CODE_TTL_MS || 10 * 60 * 1000); // 10 min
const RESEND_COOLDOWN_MS = Number(process.env.VERIFICATION_RESEND_COOLDOWN_MS || 30 * 1000); // 30 s
const MAX_ATTEMPTS = Number(process.env.VERIFICATION_MAX_ATTEMPTS || 5);

function generateCode() {
    // 6-digit numeric code
    return String(Math.floor(100000 + Math.random() * 900000));
}

function hashCode(rawCode) {
    return crypto
        .scryptSync(String(rawCode || ""), "verification-code", 32)
        .toString("hex");
}

function providerName() {
    const p = (process.env.VERIFICATION_PROVIDER || "none").trim().toLowerCase();
    return p && p !== "none" ? p : null;
}

// Returns { delivered, devCode } — delivered=true only when a real provider sent it.
async function sendVerificationCode(phone, code) {
    const provider = providerName();

    if (!provider) {
        // DEV mode: no provider configured. Log (non-secret) so tests can read it.
        logger?.info?.({
            phone,
            provider: "none",
        },
            "🔑 [DEV] Verification code NOT delivered to any provider — configure VERIFICATION_PROVIDER to enable real delivery."
        );
        // Expose only in non-production so tests/E2E can read it; never sent to client.
        if (process.env.NODE_ENV !== "production") {
            logger.info?.({ phone, code }, "🔑 [DEV] Verification code (dev only):");
        }
        return { delivered: false, devCode: code };
    }

    // ---- Wire a real provider here (branch by `provider`) ----
    // Example skeleton (do NOT enable without credentials in ENV):
    //   if (provider === "twilio") { ... http call with VERIFICATION_API_KEY ... }
    //   if (provider === "whatsapp-business") { ... }
    logger.warn?.(
        { provider },
        "🔑 Verification provider configured but no sender implemented yet — delivery skipped."
    );
    return { delivered: false, devCode: code };
}

module.exports = {
    CODE_TTL_MS,
    RESEND_COOLDOWN_MS,
    MAX_ATTEMPTS,
    generateCode,
    hashCode,
    sendVerificationCode,
    providerName,
};
