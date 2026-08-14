@echo off
title WhatsApp Bot - Site Launcher
cd /d "%~dp0"

echo ============================================
echo  WhatsApp Bot - Site Launcher
echo ============================================
echo.
echo Starting Dashboard (http://localhost:3000) ...
start "WhatsApp Bot - Dashboard" cmd /k "node dashboard\dashboard-server.js"

echo Starting Backend + Bot API (http://localhost:3001) ...
start "WhatsApp Bot - Backend" cmd /k "node index.js"

echo.
echo Both servers are starting. Open in your browser:
echo     - Dashboard:  http://localhost:3000
echo     - Backend API: http://localhost:3001
echo.
echo Keep the two new windows open while you use the site.
echo To stop everything, run: stop-site.bat
echo.
pause
