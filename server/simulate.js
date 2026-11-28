// Симулятор устройства для проверки сайта без ESP32.
// node simulate.js [url] — каждые 3 с шлёт влажность: почва сохнет → «Полейте меня»
// (держится несколько замеров) → «полив» → «Мне хорошо». Пороги берутся с сайта,
// поэтому цикл работает для любого выбранного растения.
const BASE = process.argv[2] || process.env.SERVER_URL || "http://localhost:3000";
const TOKEN = process.env.DEVICE_TOKEN || "";
const DRY_STEPS = 4; // сколько замеров показывать «Полейте меня» перед поливом

let th = { dry: 30, wet: 80 };
let m = null;
let dryCount = 0;

async function send(value) {
  const r = await fetch(`${BASE}/api/reading`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...(TOKEN && { "X-Device-Token": TOKEN }) },
    body: JSON.stringify({ moisture: value }),
  });
  const j = await r.json();
  if (j.dry != null) th = { dry: j.dry, wet: j.wet };
  console.log(`влажность ${String(value).padStart(3)}% → ${j.status ?? j.error}   (норма ${th.dry}–${th.wet}%)`);
  return j.status;
}

async function step() {
  if (m == null) m = th.wet - 5;
  const span = th.wet - th.dry;
  if (m < th.dry) {
    if (++dryCount > DRY_STEPS) {
      console.log("💧 полив!");
      m = th.wet - span * 0.15;
      dryCount = 0;
    } else {
      m = Math.max(0, m - 1);
    }
  } else {
    m -= Math.max(2, span / 6) * (0.8 + Math.random() * 0.4);
  }
  await send(Math.max(0, Math.round(m)));
}

const cfg = await fetch(`${BASE}/api/config`).then((r) => r.json()).catch(() => null);
if (cfg?.dry != null) th = { dry: cfg.dry, wet: cfg.wet };
console.log(`Шлю данные на ${BASE} (Ctrl+C — стоп)`);
await step();
setInterval(() => step().catch((e) => console.error(e.message)), 3000);
