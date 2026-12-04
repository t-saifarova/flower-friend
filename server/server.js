// «Цветочный друг» — сервер сайта.
// Принимает влажность от ESP32, хранит историю, отдаёт сайт, пороги и ИИ-советы.
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import crypto from "node:crypto";
import { aiEnabled, aiProvider, aiName, plantProfile, careAdvice, chatReply, identifyPlant } from "./ai.js";
import { DEFAULT_THRESHOLDS, fallbackProfile, fallbackAdvice } from "./fallback.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT) || 3000;
const DEVICE_TOKEN = process.env.DEVICE_TOKEN || ""; // если задан — ESP32 должен присылать его в X-Device-Token
const DATA_DIR = process.env.DATA_DIR || path.join(here, "data");
const DATA_FILE = path.join(DATA_DIR, "state.json");
const PUBLIC_DIR = path.join(here, "public");
const UPLOADS_DIR = path.join(DATA_DIR, "uploads");

const HISTORY_DAYS = 7;
const MAX_READINGS = 12000;
const HISTORY_STEP_MS = 60_000; // точка графика не чаще раза в минуту
const HYSTERESIS = 3; // % — чтобы статус не «мигал» на границе (D2)
const ADVICE_TTL_MS = 20 * 60 * 1000;
const WATERING_JUMP = 12; // рост влажности на столько % — считаем поливом
const CHAT_MAX = 100; // сколько сообщений обсуждения хранить
const CHAT_CONTEXT = 20; // сколько последних сообщений отправлять ИИ
const CHAT_IMAGES = 2; // сколько последних фото отправлять ИИ (фото дорогие)
const MAX_IMAGE_BYTES = 4 * 1024 * 1024;
const NOTIFY_COOLDOWN_MS = 90_000; // не чаще одного уведомления о том же статусе
const TELEGRAM_BOT_TOKEN = process.env.TELEGRAM_BOT_TOKEN || "";
const TELEGRAM_CHAT_ID = process.env.TELEGRAM_CHAT_ID || "";
// Живые данные для сайта на GitHub: адрес базы Firebase Realtime Database (без «/» в конце)
// По умолчанию — база проекта; FIREBASE_URL=off в .env выключает отправку.
const FIREBASE_URL = process.env.FIREBASE_URL === "off" ? "" : (process.env.FIREBASE_URL || "https://flower-friend-cryptoboss-default-rtdb.firebaseio.com").replace(/\/+$/, "");

// ---------- хранилище ----------
let state = {
  plant: null, // { name, dry, wet, care, source }
  readings: [], // [{ t, m }]
  status: "unknown",
  lastWatered: null,
  advice: null, // { text, status, plant, t, source }
  chat: [], // [{ id, role: "user"|"assistant", text, image, t, source }]
  chatVersion: 0,
};

function load() {
  try {
    state = { ...state, ...JSON.parse(fs.readFileSync(DATA_FILE, "utf8")) };
  } catch {
    /* первый запуск */
  }
}
let saveTimer = null;
function save() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    const tmp = DATA_FILE + ".tmp";
    fs.writeFileSync(tmp, JSON.stringify(state));
    fs.renameSync(tmp, DATA_FILE);
  }, 200);
}
load();

// ---------- логика ----------
const thresholds = () => (state.plant ? { dry: state.plant.dry, wet: state.plant.wet } : DEFAULT_THRESHOLDS);

function computeStatus(m, prev) {
  const { dry, wet } = thresholds();
  if (prev === "dry" && m < dry + HYSTERESIS) return "dry";
  if (prev === "wet" && m > wet - HYSTERESIS) return "wet";
  if (m < dry) return "dry";
  if (m > wet) return "wet";
  return "ok";
}

function latest() {
  return state.current || state.readings[state.readings.length - 1] || null;
}

function daysSinceWatering() {
  if (!state.lastWatered) return null;
  return Math.floor((Date.now() - state.lastWatered) / 86_400_000);
}

function trend24h() {
  const cur = latest();
  if (!cur) return null;
  const dayAgo = state.readings.find((r) => r.t >= cur.t - 86_400_000);
  if (!dayAgo || dayAgo === cur) return null;
  const d = cur.m - dayAgo.m;
  if (Math.abs(d) < 2) return "почти не менялась";
  return d > 0 ? `выросла на ${d}%` : `упала на ${-d}%`;
}

function addReading(m) {
  const now = Date.now();
  const prev = latest();
  // полив: резкий рост влажности относительно последних ~2 минут
  const recent = state.readings.filter((r) => r.t >= now - 120_000);
  const base = Math.min(prev ? prev.m : 100, ...recent.map((r) => r.m));
  if (prev && m - base >= WATERING_JUMP && (!state.lastWatered || now - state.lastWatered > 120_000)) {
    state.lastWatered = now;
  }
  state.current = { t: now, m };
  // в историю (график) — не чаще раза в минуту, иначе при живой связи по USB она быстро переполнится
  const lastHist = state.readings[state.readings.length - 1];
  const statusBefore = state.status;
  state.status = computeStatus(m, state.status);
  if (statusBefore !== state.status && statusBefore !== "unknown") onStatusChange(state.status);
  let histPoint = null;
  if (!lastHist || now - lastHist.t >= HISTORY_STEP_MS || state.status !== statusBefore) {
    state.readings.push((histPoint = { t: now, m }));
  }
  pushLive(histPoint, statusBefore !== state.status);
  const cutoff = now - HISTORY_DAYS * 86_400_000;
  while (state.readings.length && (state.readings[0].t < cutoff || state.readings.length > MAX_READINGS)) {
    state.readings.shift();
  }
  save();
}

let adviceInFlight = null;
// Кэш советов по (растение, статус): при частой смене статуса на стенде не тратим запросы к ИИ.
// У бесплатного Gemini дневной лимит запросов, поэтому совет живёт дольше.
const adviceCache = new Map();
const ADVICE_CACHE_MS = aiProvider === "gemini" ? 3 * 3600_000 : ADVICE_TTL_MS;
async function getAdvice(force = false) {
  const cur = latest();
  const status = cur ? state.status : "unknown";
  const plantName = state.plant?.name || "комнатное растение";
  const a = state.advice;
  const fresh = a && a.status === status && a.plant === plantName && Date.now() - a.t < ADVICE_TTL_MS;
  if (fresh && !force) return a;
  if (!cur) return { text: fallbackAdvice("unknown"), status, plant: plantName, t: Date.now(), source: "fallback" };

  if (!adviceInFlight) {
    adviceInFlight = (async () => {
      let text, source;
      const cacheKey = `${plantName}|${status}`;
      const cached = adviceCache.get(cacheKey);
      try {
        if (cached && !force && Date.now() - cached.t < ADVICE_CACHE_MS) {
          ({ text, source } = cached);
          throw "cached";
        }
        if (!aiEnabled) throw new Error("AI disabled");
        const { dry, wet } = thresholds();
        text = await careAdvice({
          plant: plantName,
          moisture: cur.m,
          status,
          dry,
          wet,
          daysSinceWatering: daysSinceWatering(),
          trend: trend24h(),
        });
        source = "ai";
        adviceCache.set(cacheKey, { text, source, t: Date.now() });
      } catch (e) {
        if (e !== "cached") {
          if (aiEnabled) console.warn("AI advice failed:", e.message);
          text = fallbackAdvice(status);
          source = "fallback";
        }
      }
      state.advice = { text, status, plant: plantName, t: Date.now(), source };
      save();
      return state.advice;
    })().finally(() => (adviceInFlight = null));
  }
  return adviceInFlight;
}

function publicState() {
  const cur = latest();
  return {
    plant: state.plant,
    thresholds: thresholds(),
    moisture: cur ? cur.m : null,
    updatedAt: cur ? cur.t : null,
    status: cur ? state.status : "unknown",
    daysSinceWatering: daysSinceWatering(),
    aiEnabled,
    chatVersion: state.chatVersion || 0,
    history: cur && cur !== state.readings[state.readings.length - 1] ? [...state.readings, cur] : state.readings,
  };
}

// ---------- обсуждение с ИИ ----------
const IMAGE_TYPES = { jpeg: "image/jpeg", png: "image/png", webp: "image/webp", gif: "image/gif" };

function saveImage(dataUrl) {
  const m = /^data:image\/(jpeg|png|webp|gif);base64,([A-Za-z0-9+/=]+)$/.exec(dataUrl || "");
  if (!m) throw new Error("Фото должно быть в формате JPEG, PNG, WebP или GIF");
  const buf = Buffer.from(m[2], "base64");
  if (buf.length > MAX_IMAGE_BYTES) throw new Error("Фото слишком большое");
  fs.mkdirSync(UPLOADS_DIR, { recursive: true });
  const file = `${crypto.randomUUID()}.${m[1] === "jpeg" ? "jpg" : m[1]}`;
  fs.writeFileSync(path.join(UPLOADS_DIR, file), buf);
  return `/uploads/${file}`;
}

function sensorContext() {
  const cur = latest();
  const { dry, wet } = thresholds();
  const statusRu = { dry: "сухо, нужен полив", ok: "норма", wet: "слишком влажно" }[state.status];
  const lines = [`Растение: ${state.plant?.name || "не указано"}. Норма влажности почвы: ${dry}–${wet}%.`];
  if (cur) {
    const ageMin = Math.round((Date.now() - cur.t) / 60000);
    lines.push(`Влажность почвы: ${cur.m}% (${statusRu}), замер ${ageMin < 1 ? "только что" : `${ageMin} мин назад`}.`);
  } else {
    lines.push("Данных с датчика пока нет.");
  }
  const d = daysSinceWatering();
  if (d != null) lines.push(`Последний полив: ${d === 0 ? "сегодня" : `${d} дн. назад`}.`);
  const tr = trend24h();
  if (tr) lines.push(`За сутки влажность ${tr}.`);
  return lines.join("\n");
}

// История обсуждения → сообщения для Claude: роли чередуются, первое — от пользователя,
// фото прикладываем только из последних сообщений.
function buildChatMessages() {
  const items = state.chat.filter((c) => c.role === "user" || c.source === "ai").slice(-CHAT_CONTEXT);
  const withImages = new Set(items.filter((c) => c.image).slice(-CHAT_IMAGES).map((c) => c.id));
  const out = [];
  for (const c of items) {
    const content = [];
    if (c.image && withImages.has(c.id)) {
      try {
        const file = path.join(UPLOADS_DIR, path.basename(c.image));
        const ext = path.extname(file).slice(1);
        content.push({
          type: "image",
          source: { type: "base64", media_type: IMAGE_TYPES[ext === "jpg" ? "jpeg" : ext], data: fs.readFileSync(file).toString("base64") },
        });
      } catch { /* файл удалён */ }
    } else if (c.image) {
      content.push({ type: "text", text: "[раньше было фото растения]" });
    }
    if (c.text) content.push({ type: "text", text: c.text });
    if (!content.length) continue;
    const last = out[out.length - 1];
    if (last && last.role === c.role) last.content.push(...content);
    else out.push({ role: c.role, content });
  }
  while (out.length && out[0].role !== "user") out.shift();
  return out;
}

function pushChat(entry) {
  state.chat.push({ id: crypto.randomUUID(), t: Date.now(), ...entry });
  while (state.chat.length > CHAT_MAX) {
    const old = state.chat.shift();
    if (old.image) fs.rm(path.join(UPLOADS_DIR, path.basename(old.image)), () => {});
  }
  state.chatVersion = (state.chatVersion || 0) + 1;
  save();
}

let chatBusy = false;
async function handleChat(body) {
  const text = String(body.text || "").trim().slice(0, 1000);
  if (!text && !body.image) throw Object.assign(new Error("Напишите вопрос или приложите фото"), { status: 400 });
  if (chatBusy) throw Object.assign(new Error("ИИ ещё отвечает на прошлый вопрос, подождите"), { status: 429 });
  let image = null;
  if (body.image) {
    try {
      image = saveImage(body.image);
    } catch (e) {
      throw Object.assign(e, { status: 400 });
    }
  }
  pushChat({ role: "user", text, image });

  chatBusy = true;
  try {
    if (!aiEnabled) throw new Error("AI disabled");
    const reply = await chatReply(buildChatMessages(), sensorContext());
    pushChat({ role: "assistant", text: reply, source: "ai" });
  } catch (e) {
    if (aiEnabled) console.warn("AI chat failed:", e.message);
    pushChat({
      role: "assistant",
      source: "fallback",
      text: aiEnabled
        ? "Не получилось связаться с ИИ 😔 Попробуйте ещё раз через минуту. А пока совет: " + fallbackAdvice(latest() ? state.status : "unknown")
        : "ИИ пока не подключён: на сервере нет ключа (GEMINI_API_KEY в server/.env). Ваш вопрос сохранён. Совет по датчику: " + fallbackAdvice(latest() ? state.status : "unknown"),
    });
  } finally {
    chatBusy = false;
  }
  return { chat: state.chat, chatVersion: state.chatVersion };
}

// ---------- живые данные в интернет (Firebase) для сайта на GitHub ----------
let lastLivePush = 0;
let liveWarned = false;
async function fbPut(path, value) {
  const r = await fetch(`${FIREBASE_URL}/${path}.json`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(value),
    signal: AbortSignal.timeout(8000),
  });
  if (!r.ok) throw new Error(`HTTP ${r.status} ${(await r.text()).slice(0, 120)}`);
}
let livePending = null;
function pushLive(histPoint, statusChanged) {
  if (!FIREBASE_URL) return;
  const now = Date.now();
  // не чаще раза в 2,5 с, но самый свежий замер всё равно уйдёт чуть позже
  if (!histPoint && !statusChanged && now - lastLivePush < 2500) {
    if (!livePending) livePending = setTimeout(() => { livePending = null; pushLive(null, true); }, 2500 - (now - lastLivePush));
    return;
  }
  if (livePending) { clearTimeout(livePending); livePending = null; }
  lastLivePush = now;
  (async () => {
    const cur = latest();
    const advice = state.advice && state.advice.status === state.status ? state.advice : await getAdvice();
    await fbPut("flower/live", {
      moisture: cur.m,
      status: state.status,
      thresholds: thresholds(),
      plant: state.plant ? { name: state.plant.name, care: state.plant.care || "" } : null,
      updatedAt: cur.t,
      daysSinceWatering: daysSinceWatering(),
      advice: advice ? { text: advice.text, source: advice.source } : null,
    });
    if (histPoint) await fbPut(`flower/history/${histPoint.t}`, histPoint.m);
    if (liveWarned) console.log("✅ Живые данные снова уходят в интернет");
    liveWarned = false;
  })().catch((e) => {
    if (!liveWarned) console.warn("⚠️  Не удалось отправить живые данные в интернет:", e.message);
    liveWarned = true;
  });
}

// ---------- уведомления при смене статуса ----------
const lastNotified = {}; // статус → время
const NOTIFY_TITLE = {
  dry: "🔔 Почва пересохла — пора полить!",
  ok: "✅ Спасибо! Влажность в норме, растению хорошо.",
  wet: "💧 Почва слишком мокрая — пока не поливайте.",
};

async function sendTelegram(text) {
  if (!TELEGRAM_BOT_TOKEN || !TELEGRAM_CHAT_ID) return;
  try {
    const r = await fetch(`https://api.telegram.org/bot${TELEGRAM_BOT_TOKEN}/sendMessage`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ chat_id: TELEGRAM_CHAT_ID, text }),
      signal: AbortSignal.timeout(8000),
    });
    if (!r.ok) console.warn("Telegram:", r.status, await r.text());
  } catch (e) {
    console.warn("Telegram недоступен:", e.message);
  }
}

function onStatusChange(status) {
  const now = Date.now();
  if (lastNotified[status] && now - lastNotified[status] < NOTIFY_COOLDOWN_MS) return;
  lastNotified[status] = now;
  (async () => {
    const advice = await getAdvice();
    const cur = latest();
    const text = `${NOTIFY_TITLE[status]} Влажность ${cur ? cur.m : "—"}%.\n${advice.text}`;
    pushChat({ role: "assistant", text, source: advice.source, auto: true });
    const plant = state.plant?.name ? `«${state.plant.name}»: ` : "";
    sendTelegram(`🌱 Цветочный друг\n${plant}${text}`);
  })().catch((e) => console.warn("notify failed:", e.message));
}

// ---------- определение растения по фото ----------
async function handleIdentify(body) {
  let image;
  try {
    image = saveImage(body.image);
  } catch (e) {
    throw Object.assign(e, { status: 400 });
  }
  pushChat({ role: "user", text: "Что это за растение?", image });
  if (!aiEnabled) {
    pushChat({ role: "assistant", source: "fallback", text: "Определить растение по фото может только ИИ, а он пока не подключён (нет ключа GEMINI_API_KEY). Введите название вручную." });
    throw Object.assign(new Error("ИИ не подключён — введите название вручную"), { status: 503 });
  }
  const file = path.join(UPLOADS_DIR, path.basename(image));
  const ext = path.extname(file).slice(1);
  let r;
  try {
    r = await identifyPlant(fs.readFileSync(file).toString("base64"), IMAGE_TYPES[ext === "jpg" ? "jpeg" : ext]);
  } catch (e) {
    console.warn("AI identify failed:", e.message);
    pushChat({ role: "assistant", source: "fallback", text: "Не получилось распознать фото 😔 Попробуйте ещё раз или введите название вручную." });
    throw Object.assign(new Error("Не получилось распознать фото, попробуйте ещё раз"), { status: 502 });
  }
  if (!r.isPlant) {
    pushChat({ role: "assistant", source: "ai", text: "Кажется, на фото нет растения 🤔 Сфотографируйте цветок целиком, при хорошем свете." });
    throw Object.assign(new Error("На фото не видно растения"), { status: 400 });
  }
  state.plant = { name: r.plant, dry: r.dry, wet: r.wet, care: r.care, source: "ai" };
  const cur = latest();
  if (cur) state.status = computeStatus(cur.m, "unknown");
  state.advice = null;
  pushChat({
    role: "assistant",
    source: "ai",
    text: `Это ${r.plant} (уверенность: ${r.confidence}). ${r.health}\nНорма влажности почвы: ${r.dry}–${r.wet}% — я передал её датчику.\n${r.care}`,
  });
  return publicState();
}

// ---------- HTTP ----------
function sendJson(res, code, obj) {
  res.writeHead(code, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
  res.end(JSON.stringify(obj));
}

function readBody(req, limit = 10_000) {
  // limit — в символах; для фото увеличивается
  return new Promise((resolve, reject) => {
    let data = "";
    req.on("data", (c) => {
      data += c;
      if (data.length > limit) reject(new Error("too large"));
    });
    req.on("end", () => {
      try {
        resolve(data ? JSON.parse(data) : {});
      } catch {
        reject(new Error("bad json"));
      }
    });
    req.on("error", reject);
  });
}

const MIME = { ".html": "text/html; charset=utf-8", ".css": "text/css", ".js": "text/javascript", ".svg": "image/svg+xml", ".png": "image/png", ".ico": "image/x-icon", ".webmanifest": "application/manifest+json" };

function serveStatic(req, res, pathname) {
  const rel = pathname === "/" ? "index.html" : decodeURIComponent(pathname).replace(/^\/+/, "");
  const file = path.normalize(path.join(PUBLIC_DIR, rel));
  if (!file.startsWith(PUBLIC_DIR)) return sendJson(res, 403, { error: "forbidden" });
  fs.readFile(file, (err, buf) => {
    if (err) return sendJson(res, 404, { error: "not found" });
    res.writeHead(200, { "Content-Type": MIME[path.extname(file)] || "application/octet-stream" });
    res.end(buf);
  });
}

const deviceAuthorized = (req) => !DEVICE_TOKEN || req.headers["x-device-token"] === DEVICE_TOKEN;

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, "http://x");
  const p = url.pathname;
  try {
    // --- устройство ---
    if (p === "/api/reading" && req.method === "POST") {
      if (!deviceAuthorized(req)) return sendJson(res, 401, { error: "bad device token" });
      const body = await readBody(req);
      const m = Number(body.moisture);
      if (!Number.isFinite(m) || m < 0 || m > 100) return sendJson(res, 400, { error: "moisture 0..100 required" });
      addReading(Math.round(m));
      return sendJson(res, 200, { ok: true, status: state.status, ...thresholds() });
    }
    if (p === "/api/config" && req.method === "GET") {
      return sendJson(res, 200, { plant: state.plant?.name || null, ...thresholds() });
    }

    // --- сайт ---
    if (p === "/api/state" && req.method === "GET") return sendJson(res, 200, publicState());
    if (p === "/api/advice" && req.method === "GET") {
      const a = await getAdvice(url.searchParams.has("refresh"));
      return sendJson(res, 200, a);
    }
    if (p === "/api/plant" && req.method === "POST") {
      const body = await readBody(req);
      const name = String(body.name || "").trim().slice(0, 60);
      if (!name) return sendJson(res, 400, { error: "Введите название растения" });
      let profile;
      try {
        if (!aiEnabled) throw new Error("AI disabled");
        profile = await plantProfile(name);
        if (!profile.isPlant) return sendJson(res, 400, { error: "Кажется, это не растение. Попробуйте ещё раз 🌱" });
      } catch (e) {
        if (aiEnabled) console.warn("AI profile failed:", e.message);
        profile = { plant: name, ...fallbackProfile(name) };
      }
      state.plant = { name: profile.plant, dry: profile.dry, wet: profile.wet, care: profile.care, source: profile.source };
      const cur = latest();
      if (cur) state.status = computeStatus(cur.m, "unknown");
      state.advice = null;
      save();
      return sendJson(res, 200, publicState());
    }
    if (p === "/api/plant/identify" && req.method === "POST") {
      const body = await readBody(req, 7_000_000);
      try {
        return sendJson(res, 200, await handleIdentify(body));
      } catch (e) {
        return sendJson(res, e.status || 500, { error: e.status ? e.message : "server error" });
      }
    }
    if (p === "/api/plant" && req.method === "DELETE") {
      state.plant = null;
      state.advice = null;
      save();
      return sendJson(res, 200, publicState());
    }
    if (p === "/api/chat" && req.method === "GET") {
      return sendJson(res, 200, { chat: state.chat, chatVersion: state.chatVersion || 0, busy: chatBusy });
    }
    if (p === "/api/chat" && req.method === "POST") {
      const body = await readBody(req, 7_000_000);
      try {
        return sendJson(res, 200, await handleChat(body));
      } catch (e) {
        return sendJson(res, e.status || 500, { error: e.status ? e.message : "server error" });
      }
    }
    if (p === "/api/chat" && req.method === "DELETE") {
      for (const c of state.chat) if (c.image) fs.rm(path.join(UPLOADS_DIR, path.basename(c.image)), () => {});
      state.chat = [];
      state.chatVersion = (state.chatVersion || 0) + 1;
      save();
      return sendJson(res, 200, { chat: [], chatVersion: state.chatVersion });
    }
    if (p.startsWith("/uploads/") && req.method === "GET") {
      const file = path.join(UPLOADS_DIR, path.basename(p));
      return fs.readFile(file, (err, buf) => {
        if (err) return sendJson(res, 404, { error: "not found" });
        const ext = path.extname(file).slice(1);
        res.writeHead(200, { "Content-Type": IMAGE_TYPES[ext === "jpg" ? "jpeg" : ext] || "application/octet-stream", "Cache-Control": "max-age=86400" });
        res.end(buf);
      });
    }
    if (p === "/healthz") return sendJson(res, 200, { ok: true });

    if (req.method === "GET" && !p.startsWith("/api/")) return serveStatic(req, res, p);
    return sendJson(res, 404, { error: "not found" });
  } catch (e) {
    console.error(e);
    return sendJson(res, 500, { error: "server error" });
  }
});

server.on("error", (e) => {
  if (e.code === "EADDRINUSE") {
    console.error(`\n⚠️  Порт ${PORT} уже занят — скорее всего, сайт УЖЕ запущен. Откройте http://localhost:${PORT}`);
    console.error("   Чтобы перезапустить: закройте другое окно с сайтом (Ctrl+C) и запустите снова.\n");
    process.exit(1);
  }
  throw e;
});

server.listen(PORT, () => {
  console.log(`🌱 Цветочный друг: http://localhost:${PORT}`);
  console.log(aiEnabled ? `ИИ-советы: включены (${aiName})` : "ИИ-советы: выключены (нет ключа GEMINI_API_KEY в server/.env) — показываются заготовленные советы");
  if (!DEVICE_TOKEN) console.log("DEVICE_TOKEN не задан — приём данных открыт для всех");
  if (TELEGRAM_BOT_TOKEN && TELEGRAM_CHAT_ID) console.log("Уведомления в Telegram: включены");
  console.log(FIREBASE_URL ? "🌐 Живые данные для сайта на GitHub: включены" : "ℹ️  Живые данные в интернет: выключены (нет FIREBASE_URL в .env)");
});
