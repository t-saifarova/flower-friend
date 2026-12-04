// Мост «плата ESP32 по USB → сайт». Работает на Windows, Mac и Linux.
// Читает из USB-порта строки  DATA {"moisture":42,...}  и отправляет их на сайт,
// а плате отвечает строкой  TH <dry> <wet>  — порогами выбранного растения.
//
//   node usb-bridge.js                      — порт найдётся сам, сайт из SERVER_URL или http://localhost:3001
//   node usb-bridge.js COM3                 — указать порт вручную (Windows)
//   node usb-bridge.js /dev/cu.usbserial-0001 http://localhost:3001
// SERVER_URL может содержать несколько адресов через запятую — данные уйдут на все:
//   SERVER_URL=http://localhost:3001,https://flower-friend.onrender.com
import { SerialPort } from "serialport";

const SERVERS = (process.argv[3] || process.env.SERVER_URL || `http://localhost:${process.env.PORT || 3001}`)
  .split(",").map((s) => s.trim().replace(/\/+$/, "")).filter(Boolean);
const TOKEN = process.env.DEVICE_TOKEN || "";
const BAUD = 115200;
// USB-чипы плат ESP32: CP210x (Silicon Labs), CH340/CH9102 (WCH), FTDI, встроенный USB Espressif
const USB_VENDORS = ["10c4", "1a86", "0403", "303a"];

async function findPort() {
  if (process.argv[2]) return process.argv[2];
  const ports = await SerialPort.list();
  const byVendor = ports.find((p) => USB_VENDORS.includes((p.vendorId || "").toLowerCase()));
  if (byVendor) return byVendor.path;
  const byName = ports.find((p) =>
    /usbserial|SLAB_USBtoUART|wchusbserial|usbmodem|ttyUSB|ttyACM/i.test(p.path) ||
    /silicon labs|cp210|ch340|ch910|wch|ftdi|espressif|usb.?serial/i.test(`${p.manufacturer || ""} ${p.friendlyName || ""}`),
  );
  return byName ? byName.path : null;
}

async function postOne(server, data) {
  const r = await fetch(`${server}/api/reading`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...(TOKEN && { "X-Device-Token": TOKEN }) },
    body: JSON.stringify(data),
    signal: AbortSignal.timeout(10000),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || `HTTP ${r.status}`);
  return j;
}

// Отправляем на все адреса сразу; пороги растения берём из первого ответившего
const failed = new Set();
async function postReading(data) {
  const results = await Promise.allSettled(SERVERS.map((s) => postOne(s, data)));
  let ok = null;
  results.forEach((r, i) => {
    const s = SERVERS[i];
    if (r.status === "fulfilled") {
      if (failed.delete(s)) console.log(`✅ Снова есть связь с ${s}`);
      ok = ok || r.value;
    } else if (!failed.has(s)) {
      failed.add(s);
      console.log(`⚠️  ${s} недоступен (${r.reason?.message}) — продолжаю отправлять на остальные`);
    }
  });
  if (!ok) throw new Error("ни один сайт не ответил");
  return ok;
}

const STATUS_RU = { dry: "Полейте меня", ok: "Мне хорошо", wet: "Слишком влажно" };
let waitingShown = false;

async function run() {
  let path;
  try {
    path = await findPort();
  } catch (e) {
    console.log("Не удалось получить список портов:", e.message);
  }
  if (!path) {
    if (!waitingShown) console.log("Плата не найдена — подключите ESP32 USB-кабелем. Жду…");
    waitingShown = true;
    return setTimeout(run, 2000);
  }
  waitingShown = false;

  const port = new SerialPort({ path, baudRate: BAUD, autoOpen: false });
  let stopped = false;
  const restart = (why) => {
    if (stopped) return;
    stopped = true;
    try { if (port.isOpen) port.close(); } catch { /* уже закрыт */ }
    console.log(`Связь с платой потеряна (${why}). Переподключаюсь…`);
    setTimeout(run, 2000);
  };

  port.open((err) => {
    if (err) {
      console.log(`Не открыть ${path}: ${err.message}. Порт занят? Закройте Arduino IDE / Serial Monitor. Повтор через 3 с`);
      stopped = true;
      return setTimeout(run, 3000);
    }
    console.log(`🔌 Плата: ${path}  →  ${SERVERS.join("  и  ")}`);
  });

  let buf = "";
  let busy = false;
  port.on("data", (chunk) => {
    buf += chunk.toString("utf8");
    let i;
    while ((i = buf.indexOf("\n")) >= 0) {
      const raw = buf.slice(0, i);
      buf = buf.slice(i + 1);
      // после перезагрузки платы в порт попадает «мусор» — ищем DATA внутри строки
      const at = raw.indexOf("DATA {");
      if (at < 0) {
        const text = raw.replace(/[^\x20-\x7eЀ-ӿ]/g, "").trim();
        if (text) console.log(`   плата: ${text}`);
        continue;
      }
      let data;
      try {
        data = JSON.parse(raw.slice(at + 5).trim());
      } catch {
        continue;
      }
      if (busy) continue; // предыдущая отправка ещё идёт — этот замер пропускаем
      busy = true;
      postReading(data)
        .then((res) => {
          console.log(`${new Date().toLocaleTimeString("ru")}  влажность ${String(data.moisture).padStart(3)}%  raw ${String(data.raw).padStart(4)}  →  ${STATUS_RU[res.status] || res.status}`);
          if (port.isOpen) port.write(`TH ${res.dry} ${res.wet}\n`);
        })
        .catch((e) => console.log(`Сайт недоступен (${e.message}) — проверьте, что сайт запущен`))
        .finally(() => (busy = false));
    }
    if (buf.length > 4096) buf = "";
  });
  port.on("close", () => restart("порт закрыт"));
  port.on("error", (e) => restart(e.message));
}

console.log("Цветочный друг — USB-мост (Ctrl+C — стоп)");
run();
