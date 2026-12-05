/**
 * Desk agent loop: model call -> tool calls -> observe -> repeat, until the model answers.
 * Talks to any OpenAI-compatible chat API with function calling (Groq, OpenRouter, Ollama, OpenAI).
 * Tools are read-only market data. There is no order placement here.
 */

export interface LlmConfig {
  provider: string;
  baseUrl: string;
  apiKey: string;
  model: string;
}

export interface ChatMessage {
  role: "system" | "user" | "assistant" | "tool";
  content: string | null;
  tool_calls?: Array<{ id: string; type: "function"; function: { name: string; arguments: string } }>;
  tool_call_id?: string;
}

export interface Step {
  tool: string;
  summary: string;
}

export interface DeskTool {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
  run(args: Record<string, unknown>): Promise<unknown>;
}

const MARKET_API = process.env.DESK_MARKET_API ?? "https://data-api.binance.vision/api/v3";

type Fetch = typeof fetch;

export function buildTools(fetchImpl: Fetch = fetch): DeskTool[] {
  const get = async (path: string) => {
    const res = await fetchImpl(`${MARKET_API}${path}`);
    if (!res.ok) throw new Error(`market data ${res.status}`);
    return res.json();
  };
  const sym = (v: unknown) => {
    const s = String(v ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "");
    if (!s) throw new Error("symbol required");
    return s.endsWith("USDT") ? s : `${s}USDT`;
  };
  return [
    {
      name: "get_price",
      description: "Latest spot price of a crypto pair, e.g. BTC or BTCUSDT.",
      parameters: { type: "object", properties: { symbol: { type: "string" } }, required: ["symbol"] },
      run: async (a) => get(`/ticker/price?symbol=${sym(a.symbol)}`),
    },
    {
      name: "get_24h_stats",
      description: "24 hour change percent, high, low and volume for a crypto pair.",
      parameters: { type: "object", properties: { symbol: { type: "string" } }, required: ["symbol"] },
      run: async (a) => {
        const t = (await get(`/ticker/24hr?symbol=${sym(a.symbol)}`)) as Record<string, string>;
        return {
          symbol: t.symbol,
          last: t.lastPrice,
          changePercent: t.priceChangePercent,
          high: t.highPrice,
          low: t.lowPrice,
          quoteVolume: t.quoteVolume,
        };
      },
    },
    {
      name: "get_candles",
      description: "Recent OHLC candles. interval is one of 15m, 1h, 4h, 1d. Returns the last `limit` (max 60).",
      parameters: {
        type: "object",
        properties: { symbol: { type: "string" }, interval: { type: "string" }, limit: { type: "number" } },
        required: ["symbol"],
      },
      run: async (a) => {
        const interval = ["15m", "1h", "4h", "1d"].includes(String(a.interval)) ? String(a.interval) : "1h";
        const limit = Math.min(60, Math.max(1, Number(a.limit) || 24));
        const rows = (await get(`/klines?symbol=${sym(a.symbol)}&interval=${interval}&limit=${limit}`)) as string[][];
        return rows.map((r) => ({ t: new Date(Number(r[0])).toISOString(), o: r[1], h: r[2], l: r[3], c: r[4] }));
      },
    },
    {
      name: "top_by_volume",
      description: "Top 10 USDT pairs by 24h quote volume, with change percent.",
      parameters: { type: "object", properties: {} },
      run: async () => {
        const all = (await get("/ticker/24hr")) as Array<Record<string, string>>;
        return all
          .filter((t) => t.symbol.endsWith("USDT"))
          .sort((x, y) => Number(y.quoteVolume) - Number(x.quoteVolume))
          .slice(0, 10)
          .map((t) => ({ symbol: t.symbol, last: t.lastPrice, changePercent: t.priceChangePercent, quoteVolume: t.quoteVolume }));
      },
    },
  ];
}

export const SYSTEM_PROMPT =
  "You are the Finance Desk agent for crypto markets. Use the tools to get live data before stating any price or move. " +
  "Never invent numbers. You cannot place orders or move money; say so if asked. This is information, not financial advice. " +
  "Reply in the language the user writes in (Hindi if they write Hindi), in short plain sentences.";

/** Pick a model backend from the environment. Free options first. */
export function resolveLlmConfig(env: NodeJS.ProcessEnv = process.env): LlmConfig | null {
  if (env.DESK_LLM_BASE_URL && env.DESK_LLM_MODEL) {
    return { provider: "custom", baseUrl: env.DESK_LLM_BASE_URL, apiKey: env.DESK_LLM_API_KEY ?? "", model: env.DESK_LLM_MODEL };
  }
  if (env.GROQ_API_KEY) {
    return { provider: "groq", baseUrl: "https://api.groq.com/openai/v1", apiKey: env.GROQ_API_KEY, model: env.DESK_LLM_MODEL ?? "llama-3.3-70b-versatile" };
  }
  if (env.OPENROUTER_API_KEY) {
    return { provider: "openrouter", baseUrl: "https://openrouter.ai/api/v1", apiKey: env.OPENROUTER_API_KEY, model: env.DESK_LLM_MODEL ?? "meta-llama/llama-3.3-70b-instruct:free" };
  }
  if (env.OLLAMA_MODEL) {
    return { provider: "ollama", baseUrl: env.OLLAMA_URL ?? "http://localhost:11434/v1", apiKey: "ollama", model: env.OLLAMA_MODEL };
  }
  return null;
}

export const SETUP_HINT =
  "Press Connect apps in the sidebar and add a free Groq or OpenRouter key, or run Ollama. You can also set GROQ_API_KEY in the environment.";

export interface RunOptions {
  config: LlmConfig;
  tools: DeskTool[];
  fetchImpl?: Fetch;
  maxSteps?: number;
  signal?: AbortSignal;
  /** Per-bot role and rules, appended to the system prompt. */
  botInstructions?: string;
  botName?: string;
}

export async function runAgent(history: Array<{ role: string; text: string }>, opts: RunOptions): Promise<{ reply: string; steps: Step[] }> {
  const f = opts.fetchImpl ?? fetch;
  const maxSteps = opts.maxSteps ?? 6;
  const messages: ChatMessage[] = [
    { role: "system", content: opts.botInstructions ? `${SYSTEM_PROMPT}\n\nYou are ${opts.botName ?? "a bot"}. ${opts.botInstructions.slice(0, 2000)}` : SYSTEM_PROMPT },
    ...history
      .filter((m) => m.role === "user" || m.role === "assistant")
      .slice(-20)
      .map((m) => ({ role: m.role as "user" | "assistant", content: m.text })),
  ];
  const toolDefs = opts.tools.map((t) => ({ type: "function", function: { name: t.name, description: t.description, parameters: t.parameters } }));
  const steps: Step[] = [];

  for (let i = 0; i < maxSteps; i++) {
    const res = await f(`${opts.config.baseUrl.replace(/\/+$/, "")}/chat/completions`, {
      method: "POST",
      headers: { "content-type": "application/json", ...(opts.config.apiKey ? { authorization: `Bearer ${opts.config.apiKey}` } : {}) },
      body: JSON.stringify({ model: opts.config.model, messages, tools: toolDefs, tool_choice: "auto", temperature: 0.2 }),
      ...(opts.signal ? { signal: opts.signal } : {}),
    });
    if (!res.ok) {
      const body = (await res.text().catch(() => "")).slice(0, 300);
      throw new Error(`model call failed (${res.status}) ${body}`);
    }
    const data = (await res.json()) as { choices?: Array<{ message?: ChatMessage }> };
    const msg = data.choices?.[0]?.message;
    if (!msg) throw new Error("model returned no message");
    const calls = msg.tool_calls ?? [];
    if (!calls.length) return { reply: (msg.content ?? "").trim() || "(no answer)", steps };

    messages.push({ role: "assistant", content: msg.content ?? null, tool_calls: calls });
    for (const call of calls) {
      const tool = opts.tools.find((t) => t.name === call.function.name);
      let out: unknown;
      let summary: string;
      try {
        if (!tool) throw new Error(`unknown tool ${call.function.name}`);
        const args = JSON.parse(call.function.arguments || "{}") as Record<string, unknown>;
        out = await tool.run(args);
        summary = `${call.function.name}(${Object.values(args).join(", ")}) ok`;
      } catch (e) {
        out = { error: e instanceof Error ? e.message : String(e) };
        summary = `${call.function.name} failed: ${(out as { error: string }).error}`;
      }
      steps.push({ tool: call.function.name, summary });
      messages.push({ role: "tool", tool_call_id: call.id, content: JSON.stringify(out).slice(0, 8000) });
    }
  }
  return { reply: "I hit the step limit before finishing. Ask again with a narrower question.", steps };
}
