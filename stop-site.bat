@echo off
title WhatsApp Bot - Stop Servers
setlocal

echo Stopping WhatsApp Bot servers (ports 3000 and 3001)...

for /f "tokens=5" %%a in ('netstat -ano ^| findstr ":3000" ^| findstr LISTENING') do (
    echo Killing PID %%a on port 3000
    taskkill /PID %%a /F 2>nul
)

for /f "tokens=5" %%a in ('netstat -ano ^| findstr ":3001" ^| findstr LISTENING') do (
    echo Killing PID %%a on port 3001
    taskkill /PID %%a /F 2>nul
)

echo.
echo Done. Servers stopped.
pause
