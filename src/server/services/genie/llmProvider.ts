/**
 * Optional live LLM tool-calling adapter supporting:
 * - Gemini (GEMINI_API_KEY / GOOGLE_API_KEY)
 * - OpenAI (OPENAI_API_KEY)
 * - Groq (GROQ_API_KEY)
 * - OpenRouter (OPENROUTER_API_KEY)
 *
 * Uses standard fetch against OpenAI-compatible chat/completions endpoints
 * (Gemini also exposes an official OpenAI-compatible endpoint!).
 * Zero extra SDK dependencies required.
 */

export interface LlmConfig {
  provider: 'gemini' | 'groq' | 'openrouter' | 'openai';
  apiKey: string;
  baseUrl: string;
  model: string;
  costPer1kInputUsd: number;
  costPer1kOutputUsd: number;
}

export interface LlmMessage {
  role: 'system' | 'user' | 'assistant' | 'tool';
  content: string | null;
  tool_call_id?: string;
  name?: string;
  tool_calls?: Array<{
    id: string;
    type: 'function';
    function: { name: string; arguments: string };
  }>;
}

export interface LlmToolDef {
  type: 'function';
  function: {
    name: string;
    description: string;
    parameters: Record<string, unknown>;
  };
}

export interface LlmTurnResult {
  message: LlmMessage;
  inputTokens: number;
  outputTokens: number;
  estimatedCostUsd: number;
}

export function detectLlmConfig(): LlmConfig | null {
  const geminiKey = process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY;
  if (geminiKey) {
    return {
      provider: 'gemini',
      apiKey: geminiKey,
      baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
      model: process.env.GEMINI_MODEL || 'gemini-3.5-flash-lite',
      costPer1kInputUsd: 0.0001,
      costPer1kOutputUsd: 0.0004,
    };
  }
  if (process.env.GROQ_API_KEY) {
    return {
      provider: 'groq',
      apiKey: process.env.GROQ_API_KEY,
      baseUrl: 'https://api.groq.com/openai/v1',
      model: process.env.GROQ_MODEL || 'llama-3.3-70b-versatile',
      costPer1kInputUsd: 0.00059,
      costPer1kOutputUsd: 0.00079,
    };
  }
  if (process.env.OPENROUTER_API_KEY) {
    return {
      provider: 'openrouter',
      apiKey: process.env.OPENROUTER_API_KEY,
      baseUrl: 'https://openrouter.ai/api/v1',
      model: process.env.OPENROUTER_MODEL || 'google/gemini-2.0-flash-001',
      costPer1kInputUsd: 0.0001,
      costPer1kOutputUsd: 0.0004,
    };
  }
  if (process.env.OPENAI_API_KEY) {
    return {
      provider: 'openai',
      apiKey: process.env.OPENAI_API_KEY,
      baseUrl: process.env.OPENAI_BASE_URL || 'https://api.openai.com/v1',
      model: process.env.OPENAI_MODEL || 'gpt-4o-mini',
      costPer1kInputUsd: 0.00015,
      costPer1kOutputUsd: 0.0006,
    };
  }
  return null;
}

// Remembered between messages, so a busy model is not retried on every step
let lastGoodGeminiModel: string | null = null;

export async function callLlm(
  cfg: LlmConfig,
  messages: LlmMessage[],
  tools: LlmToolDef[],
): Promise<LlmTurnResult> {
  // Busy or slow models are common: retry, then try a backup Gemini model
  const models =
    cfg.provider === 'gemini'
      ? [...new Set([lastGoodGeminiModel ?? cfg.model, cfg.model, 'gemini-3.6-flash', 'gemini-3.8-flash'])]
      : [cfg.model, cfg.model];
  let res!: Response;
  let failure = '';
  for (const [attempt, model] of models.entries()) {
    if (attempt > 0) await new Promise((r) => setTimeout(r, 300));
    const started = Date.now();
    try {
      res = await fetch(`${cfg.baseUrl.replace(/\/$/, '')}/chat/completions`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${cfg.apiKey}`,
        },
        body: JSON.stringify({ model, messages, tools, tool_choice: 'auto', temperature: 0.15, max_tokens: 2000, ...(cfg.provider === 'gemini' ? { reasoning_effort: 'low' } : {}) }),
        signal: AbortSignal.timeout(15_000),
      });
      console.log(`[ai] ${model}: HTTP ${res.status} in ${((Date.now() - started) / 1000).toFixed(1)}s`);
    } catch (err) {
      console.log(`[ai] ${model}: no reply after ${((Date.now() - started) / 1000).toFixed(1)}s`);
      failure = `LLM (${cfg.provider}) no reply from ${model}: ${(err as Error).message}`;
      continue;
    }
    if (res.ok) {
      cfg.model = model;
      if (cfg.provider === 'gemini') lastGoodGeminiModel = model;
      break;
    }
    const body = await res.text().catch(() => '');
    failure = `LLM (${cfg.provider}) HTTP ${res.status}: ${body.slice(0, 240)}`;
    if (![404, 429, 500, 502, 503, 504].includes(res.status)) break;
  }
  if (!res?.ok) throw new Error(failure);

  const json = (await res.json()) as {
    choices?: Array<{ message?: LlmMessage }>;
    usage?: { prompt_tokens?: number; completion_tokens?: number };
  };

  const msg = json.choices?.[0]?.message;
  if (!msg) {
    throw new Error(`LLM (${cfg.provider}) returned no message choices.`);
  }

  const inputTokens = json.usage?.prompt_tokens ?? 0;
  const outputTokens = json.usage?.completion_tokens ?? 0;
  const estimatedCostUsd =
    (inputTokens / 1000) * cfg.costPer1kInputUsd + (outputTokens / 1000) * cfg.costPer1kOutputUsd;

  return {
    message: msg,
    inputTokens,
    outputTokens,
    estimatedCostUsd,
  };
}
