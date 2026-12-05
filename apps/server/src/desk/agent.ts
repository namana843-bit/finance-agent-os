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
  /** Set when provider === "cli": run through a local CLI engine instead of an HTTP API. */
  command?: string;
  args?: string[];
  engineId?: string;
  engineName?: string;
  engineInstall?: string;
  engineLogin?: string;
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
  "Press Connect apps. If Claude Code, OpenCode or Gemini CLI is installed and logged in on this computer, press Use this under Local CLIs. Otherwise add a free Groq or OpenRouter key, or run Ollama.";

export interface RunOptions {
  config: LlmConfig;
  tools: DeskTool[];
  fetchImpl?: Fetch;
  maxSteps?: number;
  signal?: AbortSignal;
  /** Per-bot role and rules, appended to the system prompt. */
  botInstructions?: string;
  botName?: string;
  /** Test hook: replaces the local-CLI invocation. */
  cliComplete?: (prompt: string) => Promise<string>;
}

const COIN_WORDS: Record<string, string> = {
  bitcoin: "BTC", btc: "BTC", ethereum: "ETH", eth: "ETH", solana: "SOL", sol: "SOL", bnb: "BNB", xrp: "XRP", ripple: "XRP",
  dogecoin: "DOGE", doge: "DOGE", cardano: "ADA", ada: "ADA", avax: "AVAX", avalanche: "AVAX", dot: "DOT", polkadot: "DOT",
  link: "LINK", chainlink: "LINK", ltc: "LTC", litecoin: "LTC", trx: "TRX", tron: "TRX", shib: "SHIB", pepe: "PEPE", ton: "TON", sui: "SUI", near: "NEAR",
};

/** Symbols mentioned in a message: known coin names plus anything like ABCUSDT. Max 3. */
export function mentionedSymbols(text: string): string[] {
  const out: string[] = [];
  for (const w of text.toLowerCase().match(/[a-z0-9]+/g) ?? []) {
    const sym = COIN_WORDS[w] ?? (/^[a-z0-9]{2,10}usdt$/.test(w) ? w.toUpperCase().replace(/USDT$/, "") : undefined);
    if (sym && !out.includes(sym)) out.push(sym);
    if (out.length >= 3) break;
  }
  return out;
}

/** CLIs cannot call tools, so the server fetches live data first and puts it in the prompt. Never throws. */
export async function liveMarketContext(userText: string, tools: DeskTool[]): Promise<string> {
  const run = async (name: string, args: Record<string, unknown>) => {
    const t = tools.find((x) => x.name === name);
    if (!t) return null;
    try {
      return await t.run(args);
    } catch {
      return null;
    }
  };
  const lines: string[] = [];
  for (const sym of mentionedSymbols(userText)) {
    const stats = await run("get_24h_stats", { symbol: sym });
    if (stats) lines.push(`${sym}: ${JSON.stringify(stats)}`);
  }
  const top = await run("top_by_volume", {});
  if (top) lines.push(`Top USDT pairs by 24h volume: ${JSON.stringify(top)}`);
  if (!lines.length) return "Live market data could not be fetched right now. Say so instead of guessing prices.";
  return `Live market data (Binance, fetched just now). Use only these numbers for prices and moves:\n${lines.join("\n")}`;
}

/** Local CLIs do not support tool calling, so they get one composed prompt with live market data fetched by the server. */
export async function runAgentViaCli(history: Array<{ role: string; text: string }>, opts: RunOptions): Promise<{ reply: string; steps: Step[] }> {
  const { CliDriver } = await import("../llm/cli-driver.js");
  const { friendlyCliError, DESK_ENGINE_DEFS } = await import("./engines.js");
  const engine = DESK_ENGINE_DEFS.find((e) => e.id === opts.config.engineId);
  const sys = opts.botInstructions ? `${SYSTEM_PROMPT}\n\nYou are ${opts.botName ?? "a bot"}. ${opts.botInstructions.slice(0, 2000)}` : SYSTEM_PROMPT;
  const convo = history
    .filter((m) => m.role === "user" || m.role === "assistant")
    .slice(-20)
    .map((m) => `${m.role === "user" ? "User" : "You"}: ${m.text}`)
    .join("\n");
  const lastUser = [...history].reverse().find((m) => m.role === "user")?.text ?? "";
  const live = await liveMarketContext(lastUser, opts.tools);
  const prompt = `${sys}\n\n${live ? `${live}\n\n` : ""}${convo}\n\nYou:`;
  try {
    const text = opts.cliComplete
      ? await opts.cliComplete(prompt)
      : await new CliDriver({ command: opts.config.command ?? "", args: opts.config.args, timeoutMs: 120_000, ...(opts.config.model ? { model: opts.config.model } : {}) }).complete(prompt);
    return { reply: text.trim() || "(no answer)", steps: live ? [{ tool: "live_market_data", summary: "fetched live prices for the prompt" }] : [] };
  } catch (e) {
    if (engine) throw new Error(friendlyCliError(engine, e instanceof Error ? e.message : String(e)));
    throw e;
  }
}

export async function runAgent(history: Array<{ role: string; text: string }>, opts: RunOptions): Promise<{ reply: string; steps: Step[] }> {
  if (opts.config.provider === "cli") return runAgentViaCli(history, opts);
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
