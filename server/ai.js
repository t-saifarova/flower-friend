// ИИ-советы через Claude API (A1–A5). Ключ берётся только из переменной окружения
// ANTHROPIC_API_KEY на сервере — в прошивку и на страницу он не попадает.
import Anthropic from "@anthropic-ai/sdk";

const MODEL = process.env.CLAUDE_MODEL || "claude-opus-5-5";
const enabled = Boolean(process.env.ANTHROPIC_API_KEY || process.env.ANTHROPIC_AUTH_TOKEN);
const client = enabled ? new Anthropic({ timeout: 30_000, maxRetries: 1 }) : null;

export const aiEnabled = enabled;

const SYSTEM = `Ты — «Цветочный друг», помощник по уходу за комнатными растениями.
Правила:
- Отвечай только по-русски и только на темы ухода за растениями.
- Если запрос не про растение, верни значения по умолчанию и нейтральный совет про полив.
- Пиши коротко, дружелюбно, по делу: 1–2 предложения, без списков и markdown.
- Влажность почвы измеряется резистивным датчиком в процентах 0–100 (0 — совсем сухо, 100 — вода).`;

const PROFILE_SCHEMA = {
  type: "object",
  properties: {
    plant: { type: "string", description: "Нормализованное название растения по-русски" },
    is_plant: { type: "boolean" },
    dry: { type: "integer", description: "Порог «надо полить», % влажности" },
    wet: { type: "integer", description: "Порог «слишком влажно», % влажности" },
    care: { type: "string", description: "Короткий общий совет по уходу, 1–2 предложения" },
  },
  required: ["plant", "is_plant", "dry", "wet", "care"],
  additionalProperties: false,
};

const ADVICE_SCHEMA = {
  type: "object",
  properties: { advice: { type: "string", description: "Совет, 1–2 предложения" } },
  required: ["advice"],
  additionalProperties: false,
};

async function askJson(prompt, schema, maxTokens = 2000) {
  if (!client) throw new Error("AI disabled: no ANTHROPIC_API_KEY");
  const response = await client.beta.messages.create({
    model: MODEL,
    max_tokens: maxTokens,
    betas: ["server-side-fallback-2026-07-01"],
    fallbacks: "default",
    system: SYSTEM,
    output_config: { effort: "low", format: { type: "json_schema", schema } },
    messages: [{ role: "user", content: prompt }],
  });
  if (response.stop_reason === "refusal") throw new Error("AI refused");
  const text = response.content.filter((b) => b.type === "text").map((b) => b.text).join("");
  return JSON.parse(text);
}

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, Math.round(v)));

// A1: диапазон влажности для растения
export async function plantProfile(name) {
  const r = await askJson(
    `Растение: «${name}». Подбери пороги влажности почвы для этого растения ` +
      `(dry — ниже этого значения пора поливать, wet — выше этого значения перелив) и общий совет по уходу.`,
    PROFILE_SCHEMA,
  );
  let dry = clamp(r.dry, 5, 70);
  let wet = clamp(r.wet, 30, 95);
  if (wet - dry < 15) wet = Math.min(95, dry + 25);
  return { plant: r.plant || name, isPlant: r.is_plant, dry, wet, care: String(r.care).slice(0, 400), source: "ai" };
}

// A2: совет с учётом текущей влажности и истории
export async function careAdvice({ plant, moisture, status, dry, wet, daysSinceWatering, trend }) {
  const statusRu = { dry: "сухо, нужно полить", ok: "норма", wet: "слишком влажно" }[status] || "нет данных";
  const r = await askJson(
    `Растение: «${plant}». Текущая влажность почвы: ${moisture}% (норма ${dry}–${wet}%). ` +
      `Состояние: ${statusRu}. ` +
      (daysSinceWatering != null ? `Последний полив был примерно ${daysSinceWatering} дн. назад. ` : "") +
      (trend ? `Динамика за сутки: ${trend}. ` : "") +
      `Дай один короткий практичный совет прямо сейчас.`,
    ADVICE_SCHEMA,
    1000,
  );
  return String(r.advice).slice(0, 400);
}
