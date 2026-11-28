// «Цветочный друг» — сервер сайта.
// Принимает влажность от ESP32, хранит историю, отдаёт сайт, пороги и ИИ-советы.
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { aiEnabled, plantProfile, careAdvice } from "./ai.js";
import { DEFAULT_THRESHOLDS, fallbackProfile, fallbackAdvice } from "./fallback.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT) || 3000;
const DEVICE_TOKEN = process.env.DEVICE_TOKEN || ""; // если задан — ESP32 должен присылать его в X-Device-Token
const DATA_DIR = process.env.DATA_DIR || path.join(here, "data");
const DATA_FILE = path.join(DATA_DIR, "state.json");
const PUBLIC_DIR = path.join(here, "public");

const HISTORY_DAYS = 7;
const MAX_READINGS = 5000;
const HYSTERESIS = 3; // % — чтобы статус не «мигал» на границе (D2)
const ADVICE_TTL_MS = 20 * 60 * 1000;
const WATERING_JUMP = 12; // рост влажности на столько % — считаем поливом

// ---------- хранилище ----------
let state = {
  plant: null, // { name, dry, wet, care, source }
  readings: [], // [{ t, m }]
  status: "unknown",
  lastWatered: null,
  advice: null, // { text, status, plant, t, source }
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
  return state.readings[state.readings.length - 1] || null;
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
  if (prev && m - prev.m >= WATERING_JUMP) state.lastWatered = now;
  state.readings.push({ t: now, m });
  const cutoff = now - HISTORY_DAYS * 86_400_000;
  while (state.readings.length && (state.readings[0].t < cutoff || state.readings.length > MAX_READINGS)) {
    state.readings.shift();
  }
  state.status = computeStatus(m, state.status);
  save();
}

let adviceInFlight = null;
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
      try {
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
      } catch (e) {
        if (aiEnabled) console.warn("AI advice failed:", e.message);
        text = fallbackAdvice(status);
        source = "fallback";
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
    history: state.readings,
  };
}

// ---------- HTTP ----------
function sendJson(res, code, obj) {
  res.writeHead(code, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
  res.end(JSON.stringify(obj));
}

function readBody(req, limit = 10_000) {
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
    if (p === "/api/plant" && req.method === "DELETE") {
      state.plant = null;
      state.advice = null;
      save();
      return sendJson(res, 200, publicState());
    }
    if (p === "/healthz") return sendJson(res, 200, { ok: true });

    if (req.method === "GET" && !p.startsWith("/api/")) return serveStatic(req, res, p);
    return sendJson(res, 404, { error: "not found" });
  } catch (e) {
    console.error(e);
    return sendJson(res, 500, { error: "server error" });
  }
});

server.listen(PORT, () => {
  console.log(`🌱 Цветочный друг: http://localhost:${PORT}`);
  console.log(aiEnabled ? "ИИ-советы: включены" : "ИИ-советы: выключены (нет ANTHROPIC_API_KEY) — показываются заготовленные советы");
  if (!DEVICE_TOKEN) console.log("DEVICE_TOKEN не задан — приём данных открыт для всех");
});
