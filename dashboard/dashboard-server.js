const express = require("express");
const path = require("path");

const app = express();

const PORT = 3000;

// ========================================
// Serve Dashboard Files
// ========================================

app.use(express.static(__dirname));

// ========================================
// Dashboard
// ========================================

app.get("/", (req, res) => {
    res.sendFile(
        path.join(__dirname, "index.html")
    );
});

// ========================================
// Start Server
// ========================================

app.listen(PORT, () => {
    console.log(`🌐 Dashboard running on http://localhost:${PORT}`);
});