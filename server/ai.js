// ИИ-советы (A1–A5). Два варианта ИИ — какой ключ есть в server/.env, тот и работает:
//   GEMINI_API_KEY    — Google Gemini, бесплатно (https://aistudio.google.com)
//   ANTHROPIC_API_KEY — Claude (платно, https://console.anthropic.com)
// Ключи только на сервере — в прошивку и на страницу они не попадают.
import Anthropic from "@anthropic-ai/sdk";
import { geminiEnabled, geminiGenerate, parseJson } from "./gemini.js";

const MODEL = process.env.CLAUDE_MODEL || "claude-opus-5-5";
const claudeEnabled = Boolean(process.env.ANTHROPIC_API_KEY || process.env.ANTHROPIC_AUTH_TOKEN);
const client = claudeEnabled ? new Anthropic({ timeout: 30_000, maxRetries: 1 }) : null;

// AI_PROVIDER=gemini|claude — выбрать явно; иначе Gemini, если есть его ключ
export const aiProvider =
  process.env.AI_PROVIDER === "claude" && claudeEnabled ? "claude"
  : process.env.AI_PROVIDER === "gemini" && geminiEnabled ? "gemini"
  : geminiEnabled ? "gemini"
  : claudeEnabled ? "claude"
  : null;
export const aiEnabled = Boolean(aiProvider);
export const aiName = { gemini: "Google Gemini", claude: "Claude" }[aiProvider] || "нет";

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

// Сообщения в формате Claude → формат Gemini
function toGeminiContents(messages) {
  return messages.map((m) => ({
    role: m.role === "assistant" ? "model" : "user",
    parts: (typeof m.content === "string" ? [{ type: "text", text: m.content }] : m.content).map((b) =>
      b.type === "image" ? { inline_data: { mime_type: b.source.media_type, data: b.source.data } } : { text: b.text },
    ),
  }));
}

async function askJson(prompt, schema, maxTokens = 2000, system = SYSTEM) {
  if (aiProvider === "gemini") {
    const text = await geminiGenerate({
      system,
      contents: toGeminiContents([{ role: "user", content: prompt }]),
      schema,
      maxTokens: Math.max(maxTokens, 2048),
    });
    return parseJson(text);
  }
  if (!client) throw new Error("AI disabled: no API key");
  const response = await client.beta.messages.create({
    model: MODEL,
    max_tokens: maxTokens,
    betas: ["server-side-fallback-2026-07-01"],
    fallbacks: "default",
    system,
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

// ---------- Обсуждение: вопросы и фото растения ----------
const CHAT_SYSTEM = `Ты — «Цветочный друг», дружелюбный помощник по уходу за комнатными растениями.
Тебе пишет владелец растения: вопросы, иногда фото.
Правила:
- Отвечай только по-русски и только о растениях, их уходе, болезнях, вредителях, поливе, свете, почве и пересадке. На другие темы вежливо откажись и предложи вернуться к растению.
- Пиши коротко и простым языком: обычно 2–5 предложений. Без markdown, заголовков и таблиц. Если нужны шаги — короткий список строками, начинающимися с «— ». Эмодзи можно, но немного.
- Если есть фото: сначала скажи, что видишь (листья, цвет, пятна, вредители, признаки перелива или недолива), затем дай конкретные шаги. Если на фото не растение — так и скажи.
- Если не уверен, честно скажи и подскажи, что проверить или какое фото прислать.
- Используй данные датчика ниже, когда они относятся к вопросу (например, про полив). Датчик меряет влажность почвы в процентах 0–100.`;

export async function chatReply(messages, sensorContext) {
  const system = `${CHAT_SYSTEM}\n\nДанные с датчика сейчас:\n${sensorContext}`;
  if (aiProvider === "gemini") {
    return (await geminiGenerate({ system, contents: toGeminiContents(messages), maxTokens: 4096 })).slice(0, 3000);
  }
  if (!client) throw new Error("AI disabled: no API key");
  const response = await client.beta.messages.create({
    model: MODEL,
    max_tokens: 8000,
    betas: ["server-side-fallback-2026-07-01"],
    fallbacks: "default",
    system,
    output_config: { effort: "low" },
    messages,
  });
  if (response.stop_reason === "refusal") {
    return "Я могу помочь только с вопросами об уходе за растениями 🌱 Расскажите, что происходит с вашим цветком?";
  }
  const text = response.content.filter((b) => b.type === "text").map((b) => b.text).join("").trim();
  if (!text) throw new Error("empty AI reply");
  return text.slice(0, 3000);
}

// ---------- Определение растения по фото ----------
const IDENTIFY_SCHEMA = {
  type: "object",
  properties: {
    is_plant: { type: "boolean", description: "На фото есть растение" },
    plant: { type: "string", description: "Название растения по-русски, как его называют в быту (например, «фикус Бенджамина»)" },
    confidence: { type: "string", enum: ["высокая", "средняя", "низкая"] },
    dry: { type: "integer", description: "Порог «надо полить», % влажности почвы" },
    wet: { type: "integer", description: "Порог «слишком влажно», % влажности почвы" },
    health: { type: "string", description: "Что видно о состоянии растения, 1 предложение" },
    care: { type: "string", description: "Короткий общий совет по уходу, 1–2 предложения" },
  },
  required: ["is_plant", "plant", "confidence", "dry", "wet", "health", "care"],
  additionalProperties: false,
};

export async function identifyPlant(imageBase64, mediaType) {
  const r = await askJson(
    [
      { type: "image", source: { type: "base64", media_type: mediaType, data: imageBase64 } },
      {
        type: "text",
        text: "Определи комнатное растение на фото. Подбери для него пороги влажности почвы (dry — ниже пора поливать, wet — выше перелив), оцени его состояние по фото и дай общий совет по уходу.",
      },
    ],
    IDENTIFY_SCHEMA,
    4000,
  );
  let dry = clamp(r.dry, 5, 70);
  let wet = clamp(r.wet, 30, 95);
  if (wet - dry < 15) wet = Math.min(95, dry + 25);
  return {
    isPlant: r.is_plant,
    plant: String(r.plant).slice(0, 60),
    confidence: r.confidence,
    dry,
    wet,
    health: String(r.health).slice(0, 300),
    care: String(r.care).slice(0, 400),
    source: "ai",
  };
}
