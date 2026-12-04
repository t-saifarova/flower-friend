// Бесплатный ИИ: Google Gemini API (ключ из https://aistudio.google.com, переменная GEMINI_API_KEY).
// Без сторонних библиотек — прямой HTTP-запрос к generateContent.
const API = "https://generativelanguage.googleapis.com/v1beta";
const KEY = process.env.GEMINI_API_KEY || "";
// Основная модель и запасная. «lite» быстрее (1–2 с) и реже перегружена — для стенда это важнее.
const PRIMARY = process.env.GEMINI_MODEL || "gemini-flash-lite-latest";
const BACKUP = process.env.GEMINI_BACKUP_MODEL || "gemini-flash-latest";

export const geminiEnabled = Boolean(KEY);

let discovered = null; // модель, найденная через список моделей, если имена выше не подошли

async function listFlashModel(exclude = []) {
  if (discovered && !exclude.includes(discovered)) return discovered;
  const r = await fetch(`${API}/models?pageSize=200`, { headers: { "x-goog-api-key": KEY }, signal: AbortSignal.timeout(15000) });
  if (!r.ok) throw new Error(`Gemini models: HTTP ${r.status}`);
  const { models = [] } = await r.json();
  const ok = models
    .filter((m) => (m.supportedGenerationMethods || []).includes("generateContent"))
    .map((m) => m.name.replace(/^models\//, ""))
    .filter((n) => n.includes("flash") && !/tts|image|live|audio|embed|thinking/.test(n))
    .sort()
    .reverse();
  const fresh = ok.filter((n) => !exclude.includes(n));
  if (!fresh.length) throw new Error("Gemini: нет другой flash-модели");
  discovered = fresh[0];
  console.log("Gemini: использую модель", discovered);
  return discovered;
}

// JSON Schema → схема ответа Gemini (OpenAPI-подмножество: типы заглавными, без additionalProperties)
function toGeminiSchema(s) {
  const out = { type: String(s.type).toUpperCase() };
  if (s.description) out.description = s.description;
  if (s.enum) out.enum = s.enum;
  if (s.properties) {
    out.properties = Object.fromEntries(Object.entries(s.properties).map(([k, v]) => [k, toGeminiSchema(v)]));
    out.propertyOrdering = Object.keys(s.properties);
  }
  if (s.required) out.required = s.required;
  if (s.items) out.items = toGeminiSchema(s.items);
  return out;
}

async function call(model, body) {
  const r = await fetch(`${API}/models/${model}:generateContent`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-goog-api-key": KEY },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(20000),
  });
  if (!r.ok) {
    const err = new Error(`Gemini ${model}: HTTP ${r.status} ${(await r.text()).slice(0, 200)}`);
    err.status = r.status;
    throw err;
  }
  const j = await r.json();
  const cand = j.candidates?.[0];
  if (!cand) throw new Error(`Gemini: пустой ответ (${j.promptFeedback?.blockReason || "нет кандидатов"})`);
  const text = (cand.content?.parts || []).filter((p) => p.text && !p.thought).map((p) => p.text).join("").trim();
  if (!text) throw new Error(`Gemini: нет текста (${cand.finishReason})`);
  return text;
}

/**
 * system: строка; contents: [{ role: "user"|"model", parts: [{text}|{inline_data:{mime_type,data}}] }]
 * schema: JSON Schema для ответа в JSON (необязательно)
 */
export async function geminiGenerate({ system, contents, schema, maxTokens = 2048 }) {
  if (!KEY) throw new Error("AI disabled: no GEMINI_API_KEY");
  const body = {
    systemInstruction: { parts: [{ text: system }] },
    contents,
    generationConfig: {
      maxOutputTokens: maxTokens,
      temperature: 0.4,
      ...(schema && { responseMimeType: "application/json", responseSchema: toGeminiSchema(schema) }),
    },
  };
  // Порядок: основная → запасная → любая другая доступная flash-модель.
  // При перегрузке Google (503) или лимите (429) — короткая пауза и следующая попытка.
  const models = [...new Set([PRIMARY, BACKUP, discovered].filter(Boolean))];
  let lastErr;
  for (let round = 0; round < 2; round++) {
    for (const model of models) {
      try {
        return await call(model, body);
      } catch (e) {
        lastErr = e;
        if (![404, 429, 500, 502, 503, 504].includes(e.status)) throw e;
      }
    }
    // все известные модели не ответили — найдём другую flash-модель и подождём перед вторым кругом
    try {
      const other = await listFlashModel(models);
      if (!models.includes(other)) models.push(other);
    } catch { /* список моделей недоступен */ }
    await new Promise((r) => setTimeout(r, 1500));
  }
  throw lastErr;
}

// Разбор JSON, даже если модель обернула его в ```json ... ```
export function parseJson(text) {
  const m = text.match(/\{[\s\S]*\}/);
  return JSON.parse(m ? m[0] : text);
}
