const express = require("express");
const path = require("path");
const http = require("http");

const app = express();
const PORT = process.env.DASHBOARD_PORT || 3000;
const API_PORT = process.env.API_PORT || 3001;

// ========================================
// Middleware
// ========================================
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

// Serve static files from dashboard folder
app.use(express.static(__dirname));

// ========================================
// Proxy API requests to backend (port 3001)
// ========================================
app.use("/api", (req, res) => {
    const bodyString = req.body && Object.keys(req.body).length > 0
        ? JSON.stringify(req.body)
        : "";

    const options = {
        hostname: "127.0.0.1",
        port: API_PORT,
        path: req.originalUrl,
        method: req.method,
        headers: {
            ...req.headers,
            host: `127.0.0.1:${API_PORT}`,
            "content-length": Buffer.byteLength(bodyString),
        }
    };

    const proxyReq = http.request(options, (proxyRes) => {
        res.statusCode = proxyRes.statusCode;
        proxyRes.pipe(res, { end: true });
    });

    proxyReq.on("error", (err) => {
        console.error("Proxy error:", err.message);
        // Return a consistent `error` field (not just `message`) so the
        // frontend never falls back to a misleading generic message.
        res.status(502).json({
            success: false,
            error: "تعذر الاتصال بالخادم. تأكد أن خدمة البوت (Backend) تعمل.",
            message: "Backend unavailable",
        });
    });

    if (bodyString.length > 0) proxyReq.write(bodyString);
    proxyReq.end();
});

// ========================================
// Serve known pages explicitly
// ========================================
app.get("/dashboard.html", (req, res) => {
    res.sendFile(path.join(__dirname, "dashboard.html"));
});
app.get("/admin.html", (req, res) => {
    res.sendFile(path.join(__dirname, "admin.html"));
});
app.get("/login.html", (req, res) => {
    res.sendFile(path.join(__dirname, "login.html"));
});
app.get("/register.html", (req, res) => {
    res.sendFile(path.join(__dirname, "register.html"));
});

// ========================================
// Catch-all fallback
// ========================================
app.use((req, res, next) => {
    if (req.path === "/" || (!req.path.includes(".") && !req.path.startsWith("/api"))) {
        res.sendFile(path.join(__dirname, "index.html"));
    } else {
        next();
    }
});

// ========================================
// Start Server
// ========================================
app.listen(PORT, () => {
    console.log(`Dashboard running on http://localhost:${PORT}`);
    console.log(`API proxy -> http://localhost:${API_PORT}`);
});