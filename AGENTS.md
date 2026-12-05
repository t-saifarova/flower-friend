# AGENTS.md — «Цветочный друг» (Flower Friend)

Школьный проект для хакатона «Робо Зерде 2026» (AI Hardware Hackathon), команда CryptoBoss.
Умный датчик полива: ESP32 меряет влажность почвы, сайт показывает статус и график, ИИ даёт советы.
Требования — `PRD.md`, регламент и материалы конкурса — папка `конкурс/`.
Язык интерфейса и документации — русский (OLED на устройстве — английский: шрифт без кириллицы).

## Архитектура

```
Датчик → ESP32 ──USB (Serial)──► server/usb-bridge.js ──HTTP──► server/server.js ──► Firebase RTDB ──► GitHub Pages (docs/)
            │                                                        │
       OLED + LED (работают автономно)                         ИИ: Google Gemini (по умолчанию) или Claude
```

- **firmware/flower_friend/** — прошивка ESP32 (Arduino). `config.h`: `USE_WIFI 0` (USB, по умолчанию) или `1` (Wi-Fi), калибровка `RAW_DRY=0`, `RAW_WET=900`.
  Протокол USB: плата пишет `DATA {"moisture":42,"raw":1300,"status":"ok"}`, мост отвечает `TH <dry> <wet>`.
  Пины: датчик S→GPIO34, «+»→GPIO25 (питание только на время замера), OLED SDA→21/SCK→22, LED→GPIO4.
- **server/** — Node.js ≥ 22.9 (ESM, без фреймворков). Порт по умолчанию 3001 (`PORT` в `.env`).
  - `server.js` — HTTP-API, хранение истории в `data/state.json`, гистерезис статуса, уведомления, отправка живых данных в Firebase (`pushLive`).
  - `ai.js` — ИИ: `GEMINI_API_KEY` → Gemini (`gemini.js`, прямой REST), иначе `ANTHROPIC_API_KEY` → Claude (`@anthropic-ai/sdk`). Без ключей — заготовки из `fallback.js`.
  - `usb-bridge.js` — мост плата↔сайт через пакет `serialport` (Windows/Mac/Linux), может слать на несколько адресов (`SERVER_URL` через запятую).
  - `setup.mjs` — интерактивная запись ключа в `.env`. `simulate.js` — имитация датчика.
  - `public/` — страницы: `index.html` (сайт + чат с ИИ и фото), `stand.html` (экран стенда), `model.html` (3D WebGL), `pitch.html`, `poster.html`, `team.js` (данные команды), `live-config.js` (адрес Firebase).
- **docs/** — сборка для GitHub Pages (https://t-saifarova.github.io/flower-friend/). Генерируется `bash pages/build.sh` из `server/public` + `pages/index.html`. Не править вручную.
- **3d/** — `generate_model.py` генерирует STL корпуса (без зависимостей).
- **конкурс/** — подготовка к финалу (md + PDF), `печать/собрать_pdf.py` собирает PDF через Google Chrome.
- `firebase-rules.json` — правила Realtime Database (публичное чтение `/flower`, запись только валидных данных).

## API сервера

| Метод | Путь | Что |
|---|---|---|
| POST | `/api/reading` `{"moisture":42}` | замер от устройства → `{status, dry, wet}` |
| GET | `/api/config` | пороги растения |
| GET | `/api/state` | статус, влажность, растение, история |
| POST | `/api/plant` `{"name":"фикус"}` | выбрать растение (ИИ подбирает норму) |
| POST | `/api/plant/identify` `{"image":"data:..."}` | распознать растение по фото |
| GET | `/api/advice` | совет ИИ (`?refresh=1`) |
| GET/POST/DELETE | `/api/chat` | обсуждение с ИИ (текст + фото) |

## Команды

```bash
cd server && npm ci            # зависимости
npm start                      # сайт на http://localhost:3001 (читает server/.env)
npm run usb                    # мост с платой по USB
npm run simulate               # имитация датчика без платы
node --check server.js         # быстрая проверка синтаксиса (тестов нет)
bash pages/build.sh            # пересобрать docs/ для GitHub Pages
python3 3d/generate_model.py   # пересобрать STL
```

Запуск стенда двойным щелчком: `Запустить стенд.command` (Mac, сам ставит Node.js и зависимости) и `Запустить стенд (Windows).bat`.

## Секреты и данные

- `server/.env` НЕ в репозитории (см. `server/.env.example`): `GEMINI_API_KEY`, `ANTHROPIC_API_KEY`, `PORT`, `SERVER_URL`, `DEVICE_TOKEN`, `TELEGRAM_*`, `FIREBASE_URL` (пусто — база проекта, `off` — выключить).
- `server/data/` — локальная история и фото чата, не коммитить.
- Никогда не коммитить ключи; адрес Firebase публичный (в `live-config.js`), это нормально.

## Соглашения

- Без сборщиков и фреймворков: чистый Node.js ESM и ванильный JS/CSS на страницах.
- Комментарии и тексты интерфейса — по-русски, просто и понятно (пользователи — школьники 14 лет).
- После изменений в `server/public` — пересобрать `docs/` (`bash pages/build.sh`).
- Цвета интерфейса: кремовый, оранжевый `#f08a3c`, терракотовый `#c65d3b`, зелёный `#6f9a4f`.
