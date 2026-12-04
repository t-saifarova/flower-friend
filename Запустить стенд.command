#!/bin/bash
# 🌱 Цветочный друг — запуск стенда двойным щелчком.
# Запускает сайт, связь с платой по USB и открывает экран стенда в браузере.
# Чтобы всё остановить — закройте это окно.

cd "$(dirname "$0")/server" || { echo "Не найдена папка server"; read -r; exit 1; }
clear
echo "🌱 Цветочный друг — запускаю стенд…"
echo

PORT=$(grep -E '^PORT=' .env 2>/dev/null | cut -d= -f2)
PORT=${PORT:-3001}

if lsof -nP -iTCP:"$PORT" -sTCP:LISTEN >/dev/null 2>&1; then
  echo "✅ Сайт уже работает на порту $PORT"
else
  npm start > /tmp/flower-friend-site.log 2>&1 &
  SITE_PID=$!
  for _ in $(seq 1 20); do
    curl -s -o /dev/null "http://localhost:$PORT" && break
    sleep 0.5
  done
  if curl -s -o /dev/null "http://localhost:$PORT"; then
    echo "✅ Сайт запущен: http://localhost:$PORT"
  else
    echo "❌ Сайт не запустился. Что пошло не так:"
    tail -5 /tmp/flower-friend-site.log
    read -r -p "Нажмите Enter, чтобы закрыть"; exit 1
  fi
fi
grep -q "ИИ-советы: включены" /tmp/flower-friend-site.log 2>/dev/null && echo "✅ ИИ подключён" || echo "ℹ️  ИИ: смотрите подсказку на сайте (без интернета — заготовленные советы)"

pkill -f usb-bridge.js 2>/dev/null
node --env-file-if-exists=.env usb-bridge.js &
BRIDGE_PID=$!

sleep 2
open "http://localhost:$PORT/stand.html"

trap 'kill $BRIDGE_PID $SITE_PID 2>/dev/null; echo; echo "Стенд остановлен."' EXIT
echo
echo "👉 Экран стенда открыт в браузере. Нажмите в браузере Ctrl+Cmd+F — на весь экран."
NET_IP=$(ipconfig getifaddr en0 2>/dev/null || ipconfig getifaddr en1 2>/dev/null)
if [ -n "$NET_IP" ]; then
  echo "📱 С другого компьютера или телефона В ТОЙ ЖЕ сети Wi-Fi откройте:"
  echo "      http://$NET_IP:$PORT/stand.html   (стенд)"
  echo "      http://$NET_IP:$PORT              (сайт с чатом ИИ)"
fi
echo "👉 Ниже идут данные с платы. Если плата не подключена — вставьте USB-кабель."
echo "👉 Чтобы всё остановить — закройте это окно."
echo
wait $BRIDGE_PID
