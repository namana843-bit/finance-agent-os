import { describe, expect, it } from "vitest";
import { buildTools, resolveLlmConfig, runAgent } from "../src/desk/agent.js";

const json = (v: unknown, status = 200) => new Response(JSON.stringify(v), { status });

describe("desk agent", () => {
  it("resolves free backends from env, none when unset", () => {
    expect(resolveLlmConfig({})).toBeNull();
    expect(resolveLlmConfig({ GROQ_API_KEY: "k" })?.provider).toBe("groq");
    expect(resolveLlmConfig({ OLLAMA_MODEL: "qwen2.5:7b" })?.provider).toBe("ollama");
  });

  it("calls a tool, feeds the result back, and returns the final answer", async () => {
    let modelCalls = 0;
    const fetchImpl = (async (url: string, init?: RequestInit) => {
      if (String(url).includes("/chat/completions")) {
        modelCalls++;
        const body = JSON.parse(String(init?.body));
        if (modelCalls === 1) {
          return json({ choices: [{ message: { role: "assistant", content: null, tool_calls: [{ id: "c1", type: "function", function: { name: "get_price", arguments: '{"symbol":"btc"}' } }] } }] });
        }
        const last = body.messages[body.messages.length - 1];
        expect(last.role).toBe("tool");
        expect(last.content).toContain("41000");
        return json({ choices: [{ message: { role: "assistant", content: "BTC is 41000." } }] });
      }
      expect(String(url)).toContain("symbol=BTCUSDT");
      return json({ symbol: "BTCUSDT", price: "41000" });
    }) as unknown as typeof fetch;

    const out = await runAgent([{ role: "user", text: "btc price?" }], {
      config: { provider: "t", baseUrl: "http://llm/v1", apiKey: "k", model: "m" },
      tools: buildTools(fetchImpl),
      fetchImpl,
    });
    expect(out.reply).toBe("BTC is 41000.");
    expect(out.steps).toHaveLength(1);
  });

  it("stops at the step limit and reports tool errors without crashing", async () => {
    const fetchImpl = (async (url: string) => {
      if (String(url).includes("/chat/completions")) {
        return json({ choices: [{ message: { role: "assistant", content: null, tool_calls: [{ id: "c", type: "function", function: { name: "nope", arguments: "{}" } }] } }] });
      }
      return json({});
    }) as unknown as typeof fetch;
    const out = await runAgent([{ role: "user", text: "x" }], {
      config: { provider: "t", baseUrl: "http://llm/v1", apiKey: "", model: "m" },
      tools: buildTools(fetchImpl),
      fetchImpl,
      maxSteps: 2,
    });
    expect(out.reply).toMatch(/step limit/);
    expect(out.steps[0]?.summary).toMatch(/unknown tool/);
  });
});
