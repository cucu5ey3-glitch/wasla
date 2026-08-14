function createMessageFilter({ config, logger }) {
    const ownerJid = `${config.ownerNumber}@s.whatsapp.net`;

    function isGroupMessage(msg) {
        const jid = msg?.key?.remoteJid;
        return typeof jid === "string" && jid.endsWith("@g.us");
    }

    function isChannelMessage(msg) {
        const jid = msg?.key?.remoteJid;
        return typeof jid === "string" && jid.endsWith("@newsletter");
    }

    function isOwnerMessage(msg) {
        const senderJid = msg?.key?.participant || msg?.key?.remoteJid;
        return senderJid === ownerJid;
    }

    function isBotMessage(msg) {
        return Boolean(msg?.key?.fromMe);
    }

    function shouldProcessMessage(msg) {
        if (!msg) return false;
        if (isBotMessage(msg)) return false;
        if (isOwnerMessage(msg)) return false;
        if (isGroupMessage(msg)) return false;
        if (isChannelMessage(msg)) return false;
        return true;
    }

    return {
        shouldProcessMessage,
    };
}

module.exports = {
    createMessageFilter,
};