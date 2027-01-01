@echo off
cd /d "%~dp0"
where node >nul 2>nul || (echo Install Node.js 22.12+ from https://nodejs.org & pause & exit /b 1)
echo Open http://127.0.0.1:5185 in your browser. Ctrl+C stops DevLaunch.
node src\server.js
pause
