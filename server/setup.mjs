// Первая настройка «Цветочного друга» (Windows, Mac, Linux): записывает ключ ИИ и адрес сайта в server/.env.
//   node setup.mjs          — спросить, чего не хватает
//   node setup.mjs --all    — спросить всё заново
import fs from "node:fs";
import path from "node:path";
import readline from "node:readline/promises";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const ENV = path.join(here, ".env");
if (!fs.existsSync(ENV)) fs.copyFileSync(path.join(here, ".env.example"), ENV);

const lines = fs.readFileSync(ENV, "utf8").split(/\r?\n/);
const get = (k) => (lines.find((l) => l.startsWith(k + "=")) || "").slice(k.length + 1).trim();
const set = (k, v) => {
  const i = lines.findIndex((l) => l.startsWith(k + "="));
  if (i >= 0) lines[i] = `${k}=${v}`;
  else lines.unshift(`${k}=${v}`);
};
const all = process.argv.includes("--all");
const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
let changed = false;

console.log("🌱 Цветочный друг — настройка\n");

if (all || !get("GEMINI_API_KEY")) {
  console.log("1) Ключ ИИ Google Gemini (бесплатно): https://aistudio.google.com/apikey");
  console.log("   Ключ начинается на AQ. или AIza. Нет ключа — просто нажмите Enter (будут заготовленные советы).");
  const key = (await rl.question("   Вставьте ключ (правая кнопка мыши или Ctrl+V) и нажмите Enter: ")).trim();
  if (key) {
    if (/^(AQ\.|AIza)[\w.\-]{20,}$/.test(key)) {
      set("GEMINI_API_KEY", key);
      changed = true;
      console.log(`   ✅ Ключ сохранён (…${key.slice(-4)})\n`);
    } else {
      console.log("   ❌ Это не похоже на ключ Gemini — пропускаю.\n");
    }
  }
}

if (all) { // адрес второго сайта нужен редко — только с --all
  console.log("2) Адрес сайта в интернете (например https://flower-friend.onrender.com).");
  console.log("   Тогда данные с платы пойдут и на этот компьютер, и в интернет. Нет адреса — нажмите Enter.");
  const url = (await rl.question("   Адрес: ")).trim().replace(/\/+$/, "");
  if (/^https:\/\/[\w.\-]+/.test(url)) {
    set("SERVER_URL", `http://localhost:${get("PORT") || 3001},${url}`);
    console.log("   Код устройства (DEVICE_TOKEN) — в Render: сайт → Environment → DEVICE_TOKEN.");
    const token = (await rl.question("   Вставьте код устройства (или Enter): ")).trim();
    if (token) set("DEVICE_TOKEN", token);
    changed = true;
    console.log("   ✅ Адрес сохранён\n");
  }
}

rl.close();
if (changed) fs.writeFileSync(ENV, lines.join("\n"));
console.log(changed ? "Готово! Настройки сохранены в server/.env" : "Всё уже настроено.");
