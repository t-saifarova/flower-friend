// «Цветочный друг» — логика страницы.
const $ = (id) => document.getElementById(id);
const POLL_MS = 3_000;

const STATUS = {
  dry: { text: "Полейте меня", face: "🥀" },
  ok: { text: "Мне хорошо", face: "🌿" },
  wet: { text: "Слишком влажно", face: "💧" },
  unknown: { text: "Жду датчик…", face: "🌱" },
};

let current = null;
let range = 1;
let lastAdviceKey = "";

async function api(path, opts) {
  const r = await fetch(path, opts);
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || "Ошибка сервера");
  return j;
}

function timeAgo(t) {
  if (!t) return "нет данных";
  const s = Math.round((Date.now() - t) / 1000);
  if (s < 60) return "обновлено только что";
  if (s < 3600) return `обновлено ${Math.round(s / 60)} мин назад`;
  if (s < 86400) return `обновлено ${Math.round(s / 3600)} ч назад`;
  return `обновлено ${Math.round(s / 86400)} дн назад`;
}

function render(s) {
  current = s;
  const st = STATUS[s.status] || STATUS.unknown;
  document.body.dataset.status = s.status;
  $("statusText").textContent = st.text;
  $("face").textContent = st.face;
  $("updated").textContent = timeAgo(s.updatedAt);

  const m = s.moisture;
  $("moisture").textContent = m == null ? "—%" : `${m}%`;
  $("fill").style.width = `${m ?? 0}%`;
  $("mark").style.left = `calc(${m ?? 0}% - 1px)`;
  $("zone").style.left = `${s.thresholds.dry}%`;
  $("zone").style.width = `${s.thresholds.wet - s.thresholds.dry}%`;

  const parts = [];
  if (s.plant) parts.push(s.plant.name);
  parts.push(`норма ${s.thresholds.dry}–${s.thresholds.wet}%`);
  if (s.daysSinceWatering != null) parts.push(s.daysSinceWatering === 0 ? "полито сегодня" : `полито ${s.daysSinceWatering} дн. назад`);
  $("plantLine").textContent = parts.join(" · ");

  const card = $("plantCard");
  if (s.plant) {
    card.classList.add("saved");
    $("plantTitle").textContent = `Моё растение: ${s.plant.name}`;
    $("plantHint").innerHTML = "";
    const btn = document.createElement("button");
    btn.className = "change";
    btn.textContent = "Сменить растение";
    btn.onclick = () => {
      card.classList.remove("saved");
      $("plantInput").value = s.plant.name;
      $("plantInput").focus();
    };
    $("plantHint").appendChild(btn);
    $("careText").textContent = s.plant.care || "";
  } else {
    card.classList.remove("saved");
    $("plantTitle").textContent = "Какое у вас растение?";
    $("careText").textContent = "";
  }

  drawChart(s.history, s.thresholds);

  if (s.chatVersion !== chatVersion && !chatSending) loadChat();

  const key = `${s.status}|${s.plant?.name || ""}`;
  if (key !== lastAdviceKey) {
    lastAdviceKey = key;
    loadAdvice();
  }
}

async function loadAdvice(refresh = false) {
  const btn = $("refreshAdvice");
  btn.classList.add("spin");
  try {
    const a = await api(`/api/advice${refresh ? "?refresh=1" : ""}`);
    $("adviceText").textContent = a.text;
    $("adviceSource").textContent = a.source === "ai" ? "✨ совет от ИИ" : "📒 заготовленный совет";
  } catch {
    $("adviceText").textContent = "Не удалось загрузить совет. Проверьте интернет.";
  } finally {
    btn.classList.remove("spin");
  }
}

async function refresh() {
  try {
    render(await api("/api/state"));
  } catch {
    $("updated").textContent = "нет связи с сервером";
  }
}

// ---------- график (W4) ----------
function drawChart(history, th) {
  const el = $("chart");
  const now = Date.now();
  const from = now - range * 86_400_000;
  const pts = history.filter((r) => r.t >= from);
  if (pts.length < 2) {
    el.innerHTML = '<div class="empty">Пока мало данных для графика</div>';
    return;
  }
  const W = 520, H = 200, L = 30, R = 8, T = 8, B = 24;
  const t0 = Math.min(pts[0].t, now - 60_000), t1 = now;
  const x = (t) => L + ((t - t0) / (t1 - t0)) * (W - L - R);
  const y = (m) => T + (1 - m / 100) * (H - T - B);

  const line = pts.map((p, i) => `${i ? "L" : "M"}${x(p.t).toFixed(1)},${y(p.m).toFixed(1)}`).join("");
  const area = `${line}L${x(pts[pts.length - 1].t).toFixed(1)},${y(0)}L${x(pts[0].t).toFixed(1)},${y(0)}Z`;

  const ticks = [];
  const n = 4;
  for (let i = 0; i <= n; i++) {
    const t = t0 + ((t1 - t0) * i) / n;
    const d = new Date(t);
    const label = range === 1
      ? d.toLocaleTimeString("ru", { hour: "2-digit", minute: "2-digit" })
      : d.toLocaleDateString("ru", { day: "numeric", month: "short" });
    ticks.push(`<text x="${x(t)}" y="${H - 6}" text-anchor="${i === 0 ? "start" : i === n ? "end" : "middle"}">${label}</text>`);
  }

  el.innerHTML = `
  <svg viewBox="0 0 ${W} ${H}" role="img" aria-label="График влажности">
    <style>text{font-size:11px;fill:#8a6f60;font-family:inherit}</style>
    <rect x="${L}" y="${y(th.wet)}" width="${W - L - R}" height="${y(th.dry) - y(th.wet)}" fill="#6f9a4f" opacity=".12"/>
    <line x1="${L}" x2="${W - R}" y1="${y(th.dry)}" y2="${y(th.dry)}" stroke="#c65d3b" stroke-dasharray="4 4" opacity=".6"/>
    <line x1="${L}" x2="${W - R}" y1="${y(th.wet)}" y2="${y(th.wet)}" stroke="#4f8fb8" stroke-dasharray="4 4" opacity=".6"/>
    ${[0, 50, 100].map((v) => `<text x="${L - 6}" y="${y(v) + 4}" text-anchor="end">${v}</text>`).join("")}
    <path d="${area}" fill="#f08a3c" opacity=".15"/>
    <path d="${line}" fill="none" stroke="#f08a3c" stroke-width="2.5" stroke-linejoin="round" stroke-linecap="round"/>
    <circle cx="${x(pts[pts.length - 1].t)}" cy="${y(pts[pts.length - 1].m)}" r="4.5" fill="#f08a3c" stroke="#fff" stroke-width="2"/>
    ${ticks.join("")}
  </svg>`;
}

// ---------- обсуждение с ИИ ----------
let chatVersion = -1;
let chatSending = false;
let pendingImage = null; // dataURL уменьшенного фото

function fmtTime(t) {
  const d = new Date(t);
  const today = new Date().toDateString() === d.toDateString();
  return today
    ? d.toLocaleTimeString("ru", { hour: "2-digit", minute: "2-digit" })
    : d.toLocaleString("ru", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
}

function msgEl(c) {
  const el = document.createElement("div");
  el.className = `msg ${c.role}${c.source === "fallback" ? " fallback" : ""}`;
  if (c.image) {
    const img = document.createElement("img");
    img.src = c.image;
    img.alt = "Фото растения";
    img.loading = "lazy";
    img.onclick = () => openLightbox(c.image);
    el.appendChild(img);
  }
  if (c.text) el.appendChild(document.createTextNode(c.text));
  const time = document.createElement("span");
  time.className = "time";
  time.textContent = (c.auto ? "датчик · " : "") + (c.role === "assistant" && c.source === "ai" ? "✨ ИИ · " : "") + fmtTime(c.t);
  el.appendChild(time);
  return el;
}

function renderChat(chat, typing = false) {
  const log = $("chatLog");
  const atBottom = log.scrollHeight - log.scrollTop - log.clientHeight < 40;
  log.replaceChildren(...chat.map(msgEl));
  if (typing) {
    const t = document.createElement("div");
    t.className = "msg assistant typing";
    t.innerHTML = "ИИ думает<span>.</span><span>.</span><span>.</span>";
    log.appendChild(t);
  }
  $("chatSuggest").hidden = chat.length > 0;
  if (atBottom || typing) log.scrollTop = log.scrollHeight;
}

let chatCache = [];
async function loadChat() {
  try {
    const r = await api("/api/chat");
    chatVersion = r.chatVersion;
    chatCache = r.chat;
    renderChat(chatCache, r.busy);
  } catch { /* повторим при следующем опросе */ }
}

// Уменьшаем фото до 1280 px перед отправкой: быстрее загрузка и дешевле для ИИ
function shrinkImage(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      const max = 1280;
      const k = Math.min(1, max / Math.max(img.width, img.height));
      const c = document.createElement("canvas");
      c.width = Math.round(img.width * k);
      c.height = Math.round(img.height * k);
      c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
      URL.revokeObjectURL(url);
      resolve(c.toDataURL("image/jpeg", 0.85));
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error("Не удалось открыть фото"));
    };
    img.src = url;
  });
}

function setPendingImage(dataUrl) {
  pendingImage = dataUrl;
  $("chatPreview").hidden = !dataUrl;
  $("chatPreviewImg").src = dataUrl || "";
}

async function sendChat(text) {
  text = text.trim();
  if ((!text && !pendingImage) || chatSending) return;
  chatSending = true;
  $("chatSend").disabled = true;
  const image = pendingImage;
  // сразу показываем своё сообщение, пока ИИ думает
  renderChat([...chatCache, { role: "user", text, image, t: Date.now() }], true);
  $("chatInput").value = "";
  autoGrow();
  setPendingImage(null);
  try {
    const r = await api("/api/chat", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text, image }),
    });
    chatVersion = r.chatVersion;
    chatCache = r.chat;
    renderChat(chatCache);
  } catch (err) {
    renderChat([...chatCache, { role: "assistant", source: "fallback", text: err.message, t: Date.now() }]);
    $("chatInput").value = text;
    setPendingImage(image);
  } finally {
    chatSending = false;
    $("chatSend").disabled = false;
  }
}

function autoGrow() {
  const ta = $("chatInput");
  ta.style.height = "auto";
  ta.style.height = Math.min(ta.scrollHeight, 140) + "px";
}

function openLightbox(src) {
  const box = document.createElement("div");
  box.className = "lightbox";
  const img = document.createElement("img");
  img.src = src;
  box.appendChild(img);
  box.onclick = () => box.remove();
  document.body.appendChild(box);
}

$("chatForm").addEventListener("submit", (e) => {
  e.preventDefault();
  sendChat($("chatInput").value);
});
$("chatInput").addEventListener("input", autoGrow);
$("chatInput").addEventListener("keydown", (e) => {
  if (e.key === "Enter" && !e.shiftKey && !e.isComposing) {
    e.preventDefault();
    sendChat($("chatInput").value);
  }
});
$("chatFile").addEventListener("change", async (e) => {
  const file = e.target.files[0];
  e.target.value = "";
  if (!file) return;
  try {
    setPendingImage(await shrinkImage(file));
    $("chatInput").focus();
  } catch (err) {
    alert(err.message);
  }
});
$("chatPreviewX").addEventListener("click", () => setPendingImage(null));
$("chatSuggest").querySelectorAll("button").forEach((b) => b.addEventListener("click", () => sendChat(b.textContent)));
$("chatClear").addEventListener("click", async () => {
  if (!confirm("Очистить всё обсуждение вместе с фото?")) return;
  const r = await api("/api/chat", { method: "DELETE" });
  chatVersion = r.chatVersion;
  chatCache = [];
  renderChat([]);
});

// ---------- события ----------
$("plantForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const name = $("plantInput").value.trim();
  if (!name) return;
  const btn = $("plantBtn");
  btn.disabled = true;
  btn.textContent = "Думаю…";
  $("plantHint").className = "hint";
  $("plantHint").textContent = "ИИ подбирает норму влажности…";
  try {
    lastAdviceKey = "";
    render(await api("/api/plant", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name }) }));
  } catch (err) {
    $("plantHint").className = "hint err";
    $("plantHint").textContent = err.message;
  } finally {
    btn.disabled = false;
    btn.textContent = "Сохранить";
  }
});

$("refreshAdvice").addEventListener("click", () => loadAdvice(true));

$("identifyFile").addEventListener("change", async (e) => {
  const file = e.target.files[0];
  e.target.value = "";
  if (!file) return;
  const btn = $("identifyBtn");
  btn.classList.add("busy");
  $("plantHint").className = "hint";
  $("plantHint").textContent = "ИИ рассматривает фото…";
  try {
    const image = await shrinkImage(file);
    lastAdviceKey = "";
    render(await api("/api/plant/identify", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ image }) }));
    loadChat();
    $("chatCard").scrollIntoView({ behavior: "smooth", block: "start" });
  } catch (err) {
    $("plantHint").className = "hint err";
    $("plantHint").textContent = err.message;
    loadChat();
  } finally {
    btn.classList.remove("busy");
  }
});

document.querySelectorAll(".tabs button").forEach((b) =>
  b.addEventListener("click", () => {
    document.querySelectorAll(".tabs button").forEach((x) => x.classList.toggle("active", x === b));
    range = Number(b.dataset.range);
    if (current) drawChart(current.history, current.thresholds);
  }),
);

refresh();
setInterval(refresh, POLL_MS);
document.addEventListener("visibilitychange", () => !document.hidden && refresh());
