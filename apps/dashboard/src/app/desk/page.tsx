import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { apiBase, getServerUrl } from "../../lib/server";
import { ServerSettings } from "../../components/ServerSettings";

/**
 * Finance Bots: a DuskBot-style workspace for crypto. Make as many bots as you want, give each a job,
 * chat with one, or put several in a room. Bots are stored in this browser; replies come from the
 * server's agent loop (POST /api/desk/chat), which reads live market data.
 */

const MARKET_API = "https://data-api.binance.vision/api/v3";

type Bot = { id: string; name: string; role: string; instructions: string; color: string; model: string };
type Room = { id: string; name: string; botIds: string[] };
type Msg = { id: string; from: "you" | string; text: string; tools?: string[]; ts: number };
type Chat = { kind: "bot" | "room"; id: string };

const COLORS = ["#2563eb", "#7c3aed", "#059669", "#db2777", "#ea580c", "#475569", "#b45309", "#0891b2"];

const PRESETS: Array<{ role: string; blurb: string; instructions: string }> = [
  { role: "Market Watcher", blurb: "Tracks prices and flags big moves", instructions: "You watch crypto prices. Check live prices and 24h stats before answering, point out the biggest movers, and keep answers to a few lines." },
  { role: "Risk Checker", blurb: "Challenges any trade idea", instructions: "You review trade ideas. Ask for entry, stop and size if missing. Check volatility from candles, state the worst case in plain numbers, and say what would make the idea wrong." },
  { role: "News Explainer", blurb: "Explains crypto news in simple Hindi", instructions: "You explain crypto and market news in very simple Hindi, short sentences, no jargon. Use live prices when they help." },
  { role: "Chart Reader", blurb: "Reads candles and trend", instructions: "You read candles. Fetch candles on the interval the user wants, describe trend, support and resistance with real numbers, and never promise direction." },
  { role: "Portfolio Tracker", blurb: "Tracks holdings and P&L", instructions: "You track a paper portfolio the user describes. Use live prices to compute value and profit or loss. Show a small table." },
  { role: "Arbitrage Scout", blurb: "Looks for price gaps", instructions: "You look for price gaps between pairs and venues using the tools you have. Say clearly when fees and transfer time would erase a gap." },
];

const MODELS = ["Groq Llama 3.3 70B (free)", "OpenRouter free model", "Ollama local (free)", "Custom endpoint"];

const uid = () => Math.random().toString(36).slice(2, 10);
const NAMES = ["Nova", "Quill", "Rivet", "Echo", "Tally", "Juno", "Basil", "Moss", "Pip", "Ember"];

/** Deterministic 8x8 symmetric pixel face, in the spirit of DuskBot's pixel avatars. */
function Pixel({ seed, color, size = 36 }: { seed: string; color: string; size?: number }) {
  const cells = useMemo(() => {
    let h = 2166136261;
    for (const ch of seed) h = Math.imul(h ^ ch.charCodeAt(0), 16777619);
    const rnd = () => ((h = Math.imul(h ^ (h >>> 15), 2246822507) >>> 0) / 4294967296);
    const out: Array<[number, number]> = [];
    for (let y = 1; y < 7; y++) for (let x = 0; x < 4; x++) if (rnd() > 0.42 || (y > 1 && y < 6 && x > 0 && x < 3 && rnd() > 0.2)) { out.push([x, y]); out.push([7 - x, y]); }
    return out;
  }, [seed]);
  return (
    <svg width={size} height={size} viewBox="0 0 8 8" shapeRendering="crispEdges" aria-hidden>
      {cells.map(([x, y], i) => <rect key={i} x={x} y={y} width={1} height={1} fill={color} />)}
      <rect x={2} y={3} width={1} height={1} fill="#fff" />
      <rect x={5} y={3} width={1} height={1} fill="#fff" />
    </svg>
  );
}

function load<T>(key: string, fallback: T): T {
  try {
    const v = localStorage.getItem(key);
    return v ? (JSON.parse(v) as T) : fallback;
  } catch {
    return fallback;
  }
}

function useStored<T>(key: string, initial: T) {
  const [v, setV] = useState<T>(() => load(key, initial));
  useEffect(() => { localStorage.setItem(key, JSON.stringify(v)); }, [key, v]);
  return [v, setV] as const;
}

function Ticker() {
  const [rows, setRows] = useState<Array<{ s: string; p: number; c: number }>>([]);
  useEffect(() => {
    let live = true;
    const go = () =>
      fetch(`${MARKET_API}/ticker/24hr?symbols=${encodeURIComponent(JSON.stringify(["BTCUSDT", "ETHUSDT", "SOLUSDT", "BNBUSDT"]))}`)
        .then((r) => r.json())
        .then((j: Array<{ symbol: string; lastPrice: string; priceChangePercent: string }>) => live && setRows(j.map((t) => ({ s: t.symbol.replace("USDT", ""), p: +t.lastPrice, c: +t.priceChangePercent }))))
        .catch(() => undefined);
    go();
    const id = setInterval(go, 15000);
    return () => { live = false; clearInterval(id); };
  }, []);
  return (
    <div className="flex gap-4 px-1 text-[11px] text-slate-500">
      {rows.map((r) => (
        <span key={r.s}>{r.s} <b className="font-medium text-slate-700">{r.p.toLocaleString("en-US", { maximumFractionDigits: 2 })}</b> <span className={r.c >= 0 ? "text-emerald-600" : "text-rose-600"}>{r.c >= 0 ? "+" : ""}{r.c.toFixed(1)}%</span></span>
      ))}
    </div>
  );
}

function CreateBotDialog({ onClose, onCreate }: { onClose: () => void; onCreate: (b: Omit<Bot, "id" | "color">) => void }) {
  const [name, setName] = useState(NAMES[Math.floor(Math.random() * NAMES.length)]);
  const [preset, setPreset] = useState(0);
  const [custom, setCustom] = useState("");
  const [model, setModel] = useState(MODELS[0]);
  const p = PRESETS[preset];
  return (
    <div className="fixed inset-0 z-40 flex items-center justify-center overflow-y-auto bg-slate-900/30 p-4" onClick={onClose}>
      <div className="my-auto w-full max-w-[560px] rounded-2xl bg-white p-5 shadow-2xl sm:p-6" onClick={(e) => e.stopPropagation()}>
        <h2 className="text-[17px] font-semibold text-slate-900">Make a new bot</h2>
        <p className="mt-0.5 text-[12.5px] text-slate-500">Give it a name and a job. You can make as many as you want.</p>
        <div className="mt-4 flex flex-wrap items-center gap-3">
          <div className="rounded-xl bg-slate-100 p-1"><Pixel seed={name} color={COLORS[preset % COLORS.length]} size={44} /></div>
          <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Bot name" className="min-w-0 flex-1 rounded-lg border border-slate-200 px-3 py-2 text-[14px] outline-none focus:border-blue-500" />
          <button onClick={() => setName(NAMES[Math.floor(Math.random() * NAMES.length)] + Math.floor(Math.random() * 90 + 10))} className="shrink-0 rounded-lg border border-slate-200 px-3 py-2 text-[12px] text-slate-600 hover:bg-slate-50">Random</button>
        </div>
        <div className="mt-4 text-[11px] font-medium uppercase tracking-wider text-slate-400">Starting role</div>
        <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-2">
          {PRESETS.map((x, i) => (
            <button key={x.role} onClick={() => setPreset(i)} className={`rounded-xl border px-3 py-2 text-left ${i === preset ? "border-blue-500 bg-blue-50" : "border-slate-200 hover:bg-slate-50"}`}>
              <div className="text-[13px] font-medium text-slate-800">{x.role}</div>
              <div className="text-[11.5px] text-slate-500">{x.blurb}</div>
            </button>
          ))}
        </div>
        <textarea value={custom} onChange={(e) => setCustom(e.target.value)} rows={2} placeholder="Or describe a different job in plain words (optional, replaces the role above)" className="mt-3 w-full resize-none rounded-lg border border-slate-200 px-3 py-2 text-[13px] outline-none focus:border-blue-500" />
        <div className="mt-3 flex flex-wrap items-center gap-2 text-[12.5px] text-slate-600">
          Model
          <select value={model} onChange={(e) => setModel(e.target.value)} className="rounded-lg border border-slate-200 px-2 py-1.5 text-[12.5px]">{MODELS.map((m) => <option key={m}>{m}</option>)}</select>
        </div>
        <div className="mt-5 flex justify-end gap-2">
          <button onClick={onClose} className="rounded-full px-4 py-2 text-[13px] text-slate-600 hover:bg-slate-100">Cancel</button>
          <button
            disabled={!name.trim()}
            onClick={() => onCreate({ name: name.trim(), role: custom.trim() ? "Custom" : p.role, instructions: custom.trim() || p.instructions, model })}
            className="rounded-full bg-slate-900 px-5 py-2 text-[13px] font-medium text-white disabled:opacity-40"
          >
            Create bot
          </button>
        </div>
      </div>
    </div>
  );
}

function RoomDialog({ bots, onClose, onCreate }: { bots: Bot[]; onClose: () => void; onCreate: (name: string, ids: string[]) => void }) {
  const [name, setName] = useState("Market standup");
  const [sel, setSel] = useState<string[]>(bots.slice(0, 3).map((b) => b.id));
  return (
    <div className="fixed inset-0 z-40 flex items-center justify-center overflow-y-auto bg-slate-900/30 p-4" onClick={onClose}>
      <div className="my-auto w-full max-w-[420px] rounded-2xl bg-white p-5 shadow-2xl sm:p-6" onClick={(e) => e.stopPropagation()}>
        <h2 className="text-[17px] font-semibold text-slate-900">New room</h2>
        <input value={name} onChange={(e) => setName(e.target.value)} className="mt-3 w-full rounded-lg border border-slate-200 px-3 py-2 text-[14px] outline-none focus:border-blue-500" />
        <div className="mt-3 max-h-56 space-y-1 overflow-y-auto">
          {bots.map((b) => (
            <label key={b.id} className="flex cursor-pointer items-center gap-3 rounded-lg px-2 py-1.5 hover:bg-slate-50">
              <input type="checkbox" checked={sel.includes(b.id)} onChange={() => setSel((s) => (s.includes(b.id) ? s.filter((x) => x !== b.id) : [...s, b.id]))} />
              <Pixel seed={b.name} color={b.color} size={26} /><span className="text-[13px] text-slate-800">{b.name}</span><span className="text-[11.5px] text-slate-400">{b.role}</span>
            </label>
          ))}
        </div>
        <div className="mt-4 flex justify-end gap-2">
          <button onClick={onClose} className="rounded-full px-4 py-2 text-[13px] text-slate-600 hover:bg-slate-100">Cancel</button>
          <button disabled={sel.length < 2 || !name.trim()} onClick={() => onCreate(name.trim(), sel)} className="rounded-full bg-slate-900 px-5 py-2 text-[13px] font-medium text-white disabled:opacity-40">Create room</button>
        </div>
      </div>
    </div>
  );
}


type ConnectorInfo = { id: string; name: string; group: string; description: string; status: "live" | "setup" | "planned"; note: string | null; fields: Array<{ key: string; label: string; secret: boolean }>; configured: boolean };

type DeskEngine = { id: string; name: string; installed: boolean; path?: string; install: string; login: string };

function CliEngines({ onChanged }: { onChanged: () => void }) {
  const [engines, setEngines] = useState<DeskEngine[] | null>(null);
  const [active, setActive] = useState<{ engine: string; model?: string } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const reload = useCallback(() => {
    fetch(`${apiBase()}/api/desk/engines`).then((r) => r.json()).then((j) => { setEngines(j.engines); setActive(j.active); }).catch(() => setMsg("Server not reachable. Start it with pnpm start."));
  }, []);
  useEffect(() => { reload(); }, [reload]);
  const use = async (id: string) => {
    setBusy(id); setMsg(null);
    const res = await fetch(`${apiBase()}/api/desk/engines/${id}/use`, { method: "POST", headers: { "content-type": "application/json" }, body: "{}" });
    const j = await res.json().catch(() => ({}));
    setBusy(null);
    if (!res.ok) return setMsg(j.error ?? "Could not use this CLI");
    reload(); onChanged();
  };
  const backToAuto = async () => {
    setBusy("auto"); setMsg(null);
    await fetch(`${apiBase()}/api/desk/model`, { method: "DELETE" });
    setBusy(null); reload(); onChanged();
  };
  return (
    <div className="mt-4">
      <div className="text-[11px] font-medium uppercase tracking-wider text-slate-400">Local CLIs, no API key</div>
      <p className="mt-0.5 text-[11.5px] text-slate-400">Run bots through a CLI you already logged into on this computer.</p>
      {msg && <div className="mt-2 rounded-lg bg-rose-50 px-3 py-2 text-[12px] text-rose-700">{msg}</div>}
      <div className="mt-1 divide-y divide-slate-100 rounded-xl border border-slate-100">
        {(engines ?? []).map((e) => (
          <div key={e.id} className="flex items-center gap-3 px-4 py-3">
            <div className="min-w-0 flex-1">
              <div className="text-[13.5px] font-medium text-slate-800">{e.name}</div>
              <div className="text-[12px] text-slate-500">{e.installed ? e.login : `Install: ${e.install}`}</div>
            </div>
            <span className={`whitespace-nowrap rounded-full px-2.5 py-0.5 text-[11px] ${active?.engine === e.id ? "bg-emerald-100 text-emerald-700" : e.installed ? "bg-blue-100 text-blue-700" : "bg-slate-100 text-slate-500"}`}>
              {active?.engine === e.id ? "In use" : e.installed ? "Installed" : "Not installed"}
            </span>
            {e.installed && active?.engine !== e.id && (
              <button disabled={busy !== null} onClick={() => use(e.id)} className="rounded-full border border-slate-200 px-3 py-1 text-[12px] hover:bg-slate-50 disabled:opacity-50">
                {busy === e.id ? "Testing…" : "Use this"}
              </button>
            )}
          </div>
        ))}
        {!engines && <div className="px-4 py-3 text-[12.5px] text-slate-400">Loading</div>}
      </div>
      {active && (
        <button disabled={busy !== null} onClick={backToAuto} className="mt-2 text-[12px] text-slate-500 hover:underline disabled:opacity-50">
          {busy === "auto" ? "Switching…" : "Back to automatic (keys above)"}
        </button>
      )}
    </div>
  );
}

function ConnectorsDialog({ onClose, onChanged }: { onClose: () => void; onChanged: () => void }) {
  const [list, setList] = useState<ConnectorInfo[] | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [vals, setVals] = useState<Record<string, string>>({});
  const [err, setErr] = useState<string | null>(null);
  const reload = useCallback(() => {
    fetch(`${apiBase()}/api/desk/connectors`).then((r) => r.json()).then((j) => setList(j.connectors)).catch(() => setErr("Server not reachable. Start it with pnpm start."));
  }, []);
  useEffect(() => { reload(); }, [reload]);
  const save = async (c: ConnectorInfo) => {
    setErr(null);
    const res = await fetch(`${apiBase()}/api/desk/connectors/${c.id}`, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify(vals) });
    const j = await res.json().catch(() => ({}));
    if (!res.ok) return setErr(j.error ?? "Could not save");
    setVals({}); setOpen(null); reload(); onChanged();
  };
  const remove = async (c: ConnectorInfo) => {
    await fetch(`${apiBase()}/api/desk/connectors/${c.id}`, { method: "DELETE" });
    reload(); onChanged();
  };
  const groups = ["Market data", "AI model", "Broker", "Apps"];
  const badge = (c: ConnectorInfo) =>
    c.status === "live" ? ["Connected", "bg-emerald-100 text-emerald-700"] : c.status === "setup" ? (c.configured ? ["Connected", "bg-emerald-100 text-emerald-700"] : ["Set up", "bg-blue-100 text-blue-700"]) : c.configured ? ["Key saved, not used yet", "bg-amber-100 text-amber-700"] : ["Planned", "bg-slate-100 text-slate-500"];
  return (
    <div className="fixed inset-0 z-40 flex items-center justify-center overflow-y-auto bg-slate-900/30 p-4" onClick={onClose}>
      <div className="max-h-[88vh] w-full max-w-[620px] overflow-y-auto rounded-2xl bg-white p-5 shadow-2xl sm:p-6" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-start justify-between">
          <div>
            <h2 className="text-[17px] font-semibold text-slate-900">Connect apps</h2>
            <p className="mt-0.5 text-[12.5px] text-slate-500">Keys are typed here, saved only on this computer, and never shown again or sent to chat.</p>
          </div>
          <button onClick={onClose} className="rounded-full px-2 text-[18px] text-slate-400 hover:bg-slate-100">×</button>
        </div>
        {err && <div className="mt-3 rounded-lg bg-rose-50 px-3 py-2 text-[12px] text-rose-700">{err}</div>}
        {groups.map((g) => (
          <div key={g} className="mt-4">
            <div className="text-[11px] font-medium uppercase tracking-wider text-slate-400">{g}</div>
            <div className="mt-1 divide-y divide-slate-100 rounded-xl border border-slate-100">
              {(list ?? []).filter((c) => c.group === g).map((c) => {
                const [label, cls] = badge(c);
                return (
                  <div key={c.id} className="px-4 py-3">
                    <div className="flex items-center gap-3">
                      <div className="min-w-0 flex-1">
                        <div className="text-[13.5px] font-medium text-slate-800">{c.name}</div>
                        <div className="text-[12px] text-slate-500">{c.description}</div>
                      </div>
                      <span className={`whitespace-nowrap rounded-full px-2.5 py-0.5 text-[11px] ${cls}`}>{label}</span>
                      {c.fields.length > 0 && (
                        c.configured ? <button onClick={() => remove(c)} className="text-[12px] text-rose-600 hover:underline">Remove</button>
                          : <button onClick={() => { setOpen(open === c.id ? null : c.id); setVals({}); }} className="rounded-full border border-slate-200 px-3 py-1 text-[12px] hover:bg-slate-50">Add</button>
                      )}
                    </div>
                    {open === c.id && (
                      <div className="mt-3 space-y-2">
                        {c.fields.map((f) => (
                          <input key={f.key} type={f.secret ? "password" : "text"} autoComplete="off" placeholder={f.label} value={vals[f.key] ?? ""} onChange={(e) => setVals((v) => ({ ...v, [f.key]: e.target.value }))} className="w-full rounded-lg border border-slate-200 px-3 py-2 text-[13px] outline-none focus:border-blue-500" />
                        ))}
                        {c.note && <div className="text-[11.5px] text-slate-400">{c.note}</div>}
                        <button onClick={() => save(c)} className="rounded-full bg-slate-900 px-4 py-1.5 text-[12.5px] font-medium text-white">Save on this computer</button>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        ))}
        <CliEngines onChanged={onChanged} />
        {!list && !err && <div className="mt-6 text-center text-[12.5px] text-slate-400">Loading</div>}
      </div>
    </div>
  );
}

export default function DeskPage() {
  const [bots, setBots] = useStored<Bot[]>("fb.bots", []);
  const [rooms, setRooms] = useStored<Room[]>("fb.rooms", []);
  const [chats, setChats] = useStored<Record<string, Msg[]>>("fb.chats", {});
  const [active, setActive] = useStored<Chat | null>("fb.active", null);
  const [dialog, setDialog] = useState<"bot" | "room" | "apps" | "server" | null>(null);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  // On a phone the side panel is a drawer; start it closed so the chat has the screen.
  const [panel, setPanel] = useState(() => typeof window !== "undefined" && window.innerWidth >= 768);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [status, setStatus] = useState<{ ready: boolean; provider?: string; model?: string; hint?: string } | null>(null);
  const endRef = useRef<HTMLDivElement>(null);

  const refreshStatus = useCallback(() => {
    fetch(`${apiBase()}/api/desk/status`).then((r) => r.json()).then(setStatus).catch(() => setStatus({ ready: false, hint: "Server not reachable. Start it with pnpm start." }));
  }, []);
  useEffect(() => { refreshStatus(); }, [refreshStatus]);

  const key = active ? `${active.kind}:${active.id}` : "";
  const msgs = chats[key] ?? [];
  useEffect(() => { endRef.current?.scrollIntoView({ behavior: "smooth" }); }, [msgs.length, busy]);

  const bot = active?.kind === "bot" ? bots.find((b) => b.id === active.id) : undefined;
  const room = active?.kind === "room" ? rooms.find((r) => r.id === active.id) : undefined;
  const members = room ? room.botIds.map((id) => bots.find((b) => b.id === id)).filter(Boolean) as Bot[] : bot ? [bot] : [];

  const createBot = (b: Omit<Bot, "id" | "color">) => {
    const nb: Bot = { ...b, id: uid(), color: COLORS[bots.length % COLORS.length] };
    setBots((x) => [nb, ...x]);
    setActive({ kind: "bot", id: nb.id });
    setDialog(null);
  };

  const send = useCallback(async (text: string) => {
    if (!text.trim() || !active || busy || !members.length) return;
    const k = `${active.kind}:${active.id}`;
    let thread: Msg[] = [...(chats[k] ?? []), { id: uid(), from: "you", text, ts: Date.now() }];
    setChats((c) => ({ ...c, [k]: thread }));
    setInput("");
    for (const m of members) {
      setBusy(m.name);
      try {
        const history = thread.map((x) => ({ role: x.from === "you" ? "user" : "assistant", text: x.from === "you" || x.from === m.id ? x.text : `${bots.find((b) => b.id === x.from)?.name ?? "Bot"}: ${x.text}` }));
        const res = await fetch(`${apiBase()}/api/desk/chat`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ messages: history, bot: { name: m.name, instructions: m.instructions } }) });
        const json = await res.json();
        if (!res.ok) throw new Error(json.error ?? `chat ${res.status}`);
        thread = [...thread, { id: uid(), from: m.id, text: json.reply, tools: (json.steps ?? []).map((s: { summary: string }) => s.summary), ts: Date.now() }];
      } catch (e) {
        thread = [...thread, { id: uid(), from: m.id, text: `Could not answer: ${e instanceof Error ? e.message : e}`, ts: Date.now() }];
      }
      setChats((c) => ({ ...c, [k]: thread }));
    }
    setBusy(null);
  }, [active, busy, members, chats, bots, setChats]);

  const title = room?.name ?? bot?.name ?? "";
  const botById = (id: string) => bots.find((b) => b.id === id);

  return (
    <div className="fb flex w-full overflow-hidden bg-white text-slate-800" style={{ fontFamily: "Inter, system-ui, sans-serif", height: "100dvh" }}>
      {sidebarOpen && <div className="fixed inset-0 z-20 bg-slate-900/30 md:hidden" onClick={() => setSidebarOpen(false)} />}
      <aside className={`fixed inset-y-0 left-0 z-30 flex w-[290px] shrink-0 flex-col border-r border-slate-100 bg-slate-50 transition-transform md:static md:z-auto md:translate-x-0 ${sidebarOpen ? "translate-x-0" : "-translate-x-full"}`}>
        <div className="flex items-center justify-between px-4 pb-2 pt-4">
          <div className="text-[13px] font-semibold text-slate-900">Finance Bots</div>
          <div className="flex gap-1">
            <button onClick={() => bots.length > 1 && setDialog("room")} title="New room" className="rounded-full px-2.5 py-1 text-[12px] text-slate-500 hover:bg-slate-200">Room</button>
            <button onClick={() => setDialog("bot")} title="New bot" className="flex h-7 w-7 items-center justify-center rounded-full bg-slate-900 text-[16px] leading-none text-white">+</button>
          </div>
        </div>
        <div className="flex-1 overflow-y-auto px-2 pb-2">
          {rooms.length > 0 && <div className="px-2 pb-1 pt-2 text-[11px] text-slate-400">Rooms</div>}
          {rooms.map((r) => {
            const last = (chats[`room:${r.id}`] ?? []).slice(-1)[0];
            return (
              <button key={r.id} onClick={() => { setActive({ kind: "room", id: r.id }); setSidebarOpen(false); }} className={`flex w-full items-center gap-3 rounded-xl px-2.5 py-2 text-left ${active?.kind === "room" && active.id === r.id ? "bg-slate-200/70" : "hover:bg-slate-100"}`}>
                <div className="grid grid-cols-2 gap-0">{r.botIds.slice(0, 4).map((id) => { const b = botById(id); return b ? <Pixel key={id} seed={b.name} color={b.color} size={18} /> : null; })}</div>
                <div className="min-w-0"><div className="truncate text-[13px] font-medium">{r.name}</div><div className="truncate text-[11.5px] text-slate-400">{last?.text ?? `${r.botIds.length} bots`}</div></div>
              </button>
            );
          })}
          <div className="px-2 pb-1 pt-2 text-[11px] text-slate-400">Bots</div>
          {bots.map((b) => {
            const last = (chats[`bot:${b.id}`] ?? []).slice(-1)[0];
            return (
              <button key={b.id} onClick={() => { setActive({ kind: "bot", id: b.id }); setSidebarOpen(false); }} className={`flex w-full items-center gap-3 rounded-xl px-2.5 py-2 text-left ${active?.kind === "bot" && active.id === b.id ? "bg-slate-200/70" : "hover:bg-slate-100"}`}>
                <Pixel seed={b.name} color={b.color} size={36} />
                <div className="min-w-0"><div className="truncate text-[13px] font-medium">{b.name}</div><div className="truncate text-[11.5px] text-slate-400">{last?.text ?? b.role}</div></div>
              </button>
            );
          })}
          {!bots.length && <div className="px-3 py-6 text-[12.5px] text-slate-400">No bots yet. Press + to make your first one.</div>}
        </div>
        <div className="space-y-2 border-t border-slate-100 p-3">
          <button onClick={() => setDialog("server")} className="flex w-full items-center justify-between gap-2 rounded-full bg-white px-4 py-2 text-[12px] text-slate-600 shadow-sm ring-1 ring-slate-200 hover:bg-slate-50">
            <span className="shrink-0">Server</span>
            <span className="truncate font-mono text-[10.5px] text-slate-400">{(getServerUrl() || apiBase()).replace(/^https?:\/\//, "")}</span>
          </button>
          <button onClick={() => setDialog("apps")} className="flex w-full items-center justify-between rounded-full bg-white px-4 py-2 text-[13px] font-medium shadow-sm ring-1 ring-slate-200 hover:bg-slate-50">
            <span>Connect apps</span>
            <span className={`h-2 w-2 rounded-full ${status?.ready ? "bg-emerald-500" : "bg-amber-500"}`} title={status?.ready ? "Model connected" : "No model connected"} />
          </button>
          <Ticker />
        </div>
      </aside>

      <main className="flex min-w-0 flex-1 flex-col">
        {!active || (!bot && !room) ? (
          <div className="flex flex-1 flex-col items-center justify-center px-6 text-center">
            <div className="rounded-2xl bg-violet-100 p-3"><Pixel seed="finance-bots" color="#8b5cf6" size={64} /></div>
            <h1 className="mt-5 text-[26px] font-semibold text-slate-900">Meet Finance Bots</h1>
            <p className="mt-1 text-[14px] text-slate-500">A team of crypto bots. Make as many as you want.</p>
            <button onClick={() => setDialog("bot")} className="mt-6 rounded-full bg-slate-900 px-7 py-3 text-[14px] font-medium text-white">Make your first bot</button>
            {status && !status.ready && <p className="mt-4 max-w-sm text-[12px] text-amber-600">No model connected yet. {status.hint}</p>}
          </div>
        ) : (
          <div className="flex min-h-0 flex-1">
            <div className="flex min-w-0 flex-1 flex-col">
              <div className="relative flex items-center justify-center gap-2 px-14 py-3">
                <button onClick={() => setSidebarOpen(true)} className="absolute left-2 flex h-8 w-8 items-center justify-center rounded-full text-[16px] leading-none text-slate-500 hover:bg-slate-100 md:hidden" aria-label="Bots and rooms">☰</button>
                <div className="flex items-center gap-2 truncate rounded-full bg-white px-4 py-1.5 text-[13px] font-medium shadow-sm ring-1 ring-slate-100">
                  {bot && <Pixel seed={bot.name} color={bot.color} size={20} />}{title}
                </div>
                <button onClick={() => setPanel((p) => !p)} className="absolute right-2 rounded-full px-3 py-1 text-[12px] text-slate-500 hover:bg-slate-100">{panel ? "Hide" : "Info"}</button>
              </div>
              <div className="flex-1 space-y-3 overflow-y-auto px-4 py-3 md:px-8">
                {!msgs.length && <p className="mt-16 text-center text-[13px] text-slate-400">{bot ? `Say hi to ${bot.name}. It reads live prices before it answers.` : "Say something to the room. Each bot replies in turn."}</p>}
                {msgs.map((m) => {
                  const b = m.from === "you" ? null : botById(m.from);
                  return m.from === "you" ? (
                    <div key={m.id} className="flex justify-end"><div className="max-w-[70%] rounded-full bg-slate-900 px-4 py-2 text-[13.5px] text-white">{m.text}</div></div>
                  ) : (
                    <div key={m.id} className="max-w-[78%]">
                      {room && b && <div className="mb-0.5 flex items-center gap-1.5 text-[11.5px] font-medium" style={{ color: b.color }}><Pixel seed={b.name} color={b.color} size={14} />{b.name}</div>}
                      {m.tools?.map((t, i) => <div key={i} className="mb-1 font-mono text-[10.5px] text-slate-400">used {t}</div>)}
                      <div className="whitespace-pre-wrap rounded-2xl bg-slate-100 px-4 py-2.5 text-[13.5px] leading-relaxed text-slate-800">{m.text}</div>
                    </div>
                  );
                })}
                {busy && <div className="text-[12px] text-slate-400">{busy} is working</div>}
                <div ref={endRef} />
              </div>
              <form onSubmit={(e) => { e.preventDefault(); void send(input); }} className="px-3 md:px-8" style={{ paddingBottom: "calc(0.75rem + env(safe-area-inset-bottom))" }}>
                <div className="flex items-center gap-2 rounded-full border border-slate-200 bg-white px-4 py-2 shadow-sm">
                  <input value={input} onChange={(e) => setInput(e.target.value)} placeholder={`Message ${title}`} className="flex-1 text-[14px] outline-none" />
                  <button disabled={!!busy} className="flex h-8 w-8 items-center justify-center rounded-full bg-blue-600 text-white disabled:opacity-40" aria-label="Send">↑</button>
                </div>
              </form>
            </div>
            {panel && (
              <>
              <div className="fixed inset-0 z-20 bg-slate-900/30 md:hidden" onClick={() => setPanel(false)} />
              <aside className="fixed inset-y-0 right-0 z-30 w-[300px] max-w-[86vw] overflow-y-auto border-l border-slate-100 bg-white p-5 md:static md:z-auto md:bg-transparent">
                {bot ? (
                  <div className="flex flex-col items-center text-center">
                    <div className="rounded-2xl bg-slate-50 p-3"><Pixel seed={bot.name} color={bot.color} size={72} /></div>
                    <div className="mt-2 text-[17px] font-semibold">{bot.name}</div>
                    <div className="text-[12px] text-slate-400">{bot.role}</div>
                    <div className="mt-5 w-full space-y-3 text-left">
                      <div className="rounded-xl border border-slate-100 p-3">
                        <div className="text-[11px] uppercase tracking-wider text-slate-400">Instructions</div>
                        <textarea value={bot.instructions} onChange={(e) => setBots((x) => x.map((y) => (y.id === bot.id ? { ...y, instructions: e.target.value } : y)))} rows={6} className="mt-1 w-full resize-none text-[12.5px] leading-relaxed text-slate-700 outline-none" />
                      </div>
                      <div className="rounded-xl border border-slate-100 p-3 text-[12.5px]">
                        <div className="flex justify-between"><span className="text-slate-500">Model</span><span>{status?.ready ? `${status.provider} ${status.model}` : bot.model}</span></div>
                        <div className="mt-2 flex justify-between"><span className="text-slate-500">Can do alone</span><span>Read markets</span></div>
                        <div className="mt-2 flex justify-between"><span className="text-slate-500">Place orders</span><span className="text-emerald-600">Never</span></div>
                      </div>
                      <button onClick={() => { setBots((x) => x.filter((y) => y.id !== bot.id)); setActive(null); }} className="w-full rounded-lg py-2 text-[12px] text-rose-600 hover:bg-rose-50">Delete bot</button>
                    </div>
                  </div>
                ) : room ? (
                  <div>
                    <div className="text-[17px] font-semibold">{room.name}</div>
                    <div className="mt-3 space-y-2">{members.map((m) => <div key={m.id} className="flex items-center gap-3"><Pixel seed={m.name} color={m.color} size={28} /><div><div className="text-[13px] font-medium">{m.name}</div><div className="text-[11.5px] text-slate-400">{m.role}</div></div></div>)}</div>
                  </div>
                ) : null}
              </aside>
              </>
            )}
          </div>
        )}
      </main>
      {dialog === "server" && <ServerSettings onClose={() => setDialog(null)} onDone={() => { setDialog(null); refreshStatus(); }} />}
      {dialog === "apps" && <ConnectorsDialog onClose={() => setDialog(null)} onChanged={refreshStatus} />}
      {dialog === "bot" && <CreateBotDialog onClose={() => setDialog(null)} onCreate={createBot} />}
      {dialog === "room" && <RoomDialog bots={bots} onClose={() => setDialog(null)} onCreate={(name, ids) => { const r = { id: uid(), name, botIds: ids }; setRooms((x) => [r, ...x]); setActive({ kind: "room", id: r.id }); setDialog(null); }} />}
    </div>
  );
}
