@echo off
chcp 65001 >nul
title Цветочный друг - стенд
cd /d "%~dp0server"

echo 🌱 Цветочный друг - запускаю стенд...
echo.

where node >nul 2>nul
if errorlevel 1 goto nonode

if exist node_modules goto deps_ok
echo Первый запуск: устанавливаю нужные программы. Нужен интернет, 1-2 минуты...
call npm install --omit=dev
if errorlevel 1 goto npmfail
:deps_ok

if not exist .env copy .env.example .env >nul
findstr /b /c:"GEMINI_API_KEY=A" .env >nul
if errorlevel 1 node setup.mjs

echo Запускаю сайт...
start "Цветочный друг - сайт" /min cmd /c "node --env-file-if-exists=.env server.js"
timeout /t 3 /nobreak >nul
start "" "http://localhost:3001/stand.html"

echo.
echo 👉 Экран стенда открыт в браузере. Нажмите F11 - на весь экран.
echo 👉 Если Windows спросит про доступ к сети для Node.js - нажмите «Разрешить доступ».
echo 👉 Ниже идут данные с платы. Если плата не подключена - вставьте USB-кабель.
echo 👉 Чтобы всё остановить - закройте это окно и свёрнутое окно «сайт».
echo.
node --env-file-if-exists=.env usb-bridge.js
pause
exit /b

:nonode
echo ❌ Не установлен Node.js.
echo Сейчас откроется сайт nodejs.org - скачайте версию LTS, установите
echo (везде «Next»), потом снова дважды щёлкните этот файл.
start "" "https://nodejs.org/ru/download"
pause
exit /b

:npmfail
echo ❌ Не получилось установить программы. Проверьте интернет и запустите файл снова.
pause
exit /b
