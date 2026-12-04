#!/bin/bash
# Записывает ключ ИИ в server/.env. Ключ вводится скрыто и не показывается на экране.
#   Google Gemini (бесплатно): https://aistudio.google.com → Get API key   (ключ начинается на AIza или AQ.)
#   Claude (платно):           https://console.anthropic.com → API Keys    (ключ начинается на sk-ant-)
cd "$(dirname "$0")" || exit 1
[ -f .env ] || cp .env.example .env

echo "🌱 Цветочный друг — подключение ИИ"
echo
echo "Бесплатный ключ Google Gemini:"
echo "  1. Откройте https://aistudio.google.com и войдите в Google-аккаунт"
echo "  2. Нажмите «Get API key» → «Create API key» → скопируйте ключ (начинается на AIza)"
echo
# Ждём, пока в буфере обмена появится ключ: достаточно нажать «Copy» рядом с ключом на сайте
echo "⏳ Жду ключ: нажмите кнопку копирования рядом с ключом (или выделите ключ и нажмите Cmd+C)."
echo "   Окно увидит его само, вставлять ничего не нужно. Отмена — Ctrl+C."
KEY=""
for _ in $(seq 1 600); do
  CLIP="$(pbpaste 2>/dev/null | tr -d '[:space:]')"
  if [[ "$CLIP" == AIza* || "$CLIP" == AQ.* || "$CLIP" == sk-ant-* ]]; then
    KEY="$CLIP"
    echo "📋 Ключ найден в буфере обмена (…${KEY: -4})."
    break
  fi
  sleep 1
done
printf '' | pbcopy   # очищаем буфер обмена, чтобы ключ случайно никуда не вставили

if [[ "$KEY" == AIza* || "$KEY" == AQ.* ]]; then
  VAR=GEMINI_API_KEY
elif [[ "$KEY" == sk-ant-* ]]; then
  VAR=ANTHROPIC_API_KEY
else
  echo "❌ Это не похоже на ключ (Gemini начинается на AIza или AQ., Claude — на sk-ant-). Ничего не изменено."
  exit 1
fi

TMP="$(mktemp)"
grep -v "^$VAR=" .env > "$TMP"
{ echo "$VAR=$KEY"; cat "$TMP"; } > .env
rm -f "$TMP"
chmod 600 .env
echo "✅ Ключ сохранён в server/.env как $VAR (…${KEY: -4}). Окно можно закрыть — Claude перезапустит сайт."
