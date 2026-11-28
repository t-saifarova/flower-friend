// «Цветочный друг» — логика страницы.
const $ = (id) => document.getElementById(id);
const POLL_MS = 10_000;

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
