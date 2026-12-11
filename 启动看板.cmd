@echo off
chcp 65001 >nul
cd /d "%~dp0"
echo 正在启动 AI 大事记看板...
start "" http://127.0.0.1:8787/
node app\server.mjs
pause
