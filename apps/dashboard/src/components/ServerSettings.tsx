import { useEffect, useState } from "react";
import { getServerUrl, isNativeApp, probeServer, saveServerUrl } from "../lib/server";

/**
 * Server address screen.
 *
 * The bots run through coding CLIs installed on a computer, so the phone (and this app)
 * has to talk to that computer's Finance Bots server over the network. Nothing runs on
 * the phone itself. First launch on a phone shows this before anything else.
 */
export function ServerSettings({ firstRun, onDone, onClose }: { firstRun?: boolean; onDone?: (url: string) => void; onClose?: () => void }) {
  const [url, setUrl] = useState(getServerUrl() || "");
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; detail: string } | null>(null);

  useEffect(() => {
    if (!url) setResult(null);
  }, [url]);

  const test = async () => {
    setBusy(true);
    const r = await probeServer(url);
    setResult({ ok: r.ok, detail: r.detail });
    setBusy(false);
    return r;
  };

  const save = async () => {
    setBusy(true);
    const r = await probeServer(url);
    setBusy(false);
    setResult({ ok: r.ok, detail: r.detail });
    // Save even when the test fails: the server may be off right now. The app shows the
    // address on screen so a wrong one is easy to spot and fix.
    const saved = saveServerUrl(url);
    if (onDone) onDone(saved);
    else if (onClose) onClose();
  };

  const native = isNativeApp();

  return (
    <div className={`fb ${firstRun ? "flex min-h-[100dvh] items-center justify-center bg-white p-4" : "fixed inset-0 z-40 flex items-center justify-center bg-slate-900/30 p-4"}`}>
      <div className="w-full max-w-[480px] rounded-2xl bg-white p-5 shadow-2xl sm:p-6">
        <div className="flex items-start justify-between">
          <div>
            <h2 className="text-[17px] font-semibold text-slate-900">{firstRun ? "Connect to your server" : "Server address"}</h2>
            <p className="mt-1 text-[12.5px] leading-relaxed text-slate-500">
              Finance Bots runs on a computer, where your coding CLIs (Claude Code, OpenCode, Gemini CLI) are installed. This app is a
              client: it needs that computer's server address.
            </p>
          </div>
          {!firstRun && onClose && (
            <button onClick={onClose} className="rounded-full px-2 text-[18px] text-slate-400 hover:bg-slate-100" aria-label="Close">
              ×
            </button>
          )}
        </div>

        <label className="mt-4 block text-[11px] font-medium uppercase tracking-wider text-slate-400" htmlFor="server-url">
          Server address
        </label>
        <input
          id="server-url"
          value={url}
          onChange={(e) => setUrl(e.target.value)}
          inputMode="url"
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          placeholder="http://192.168.1.20:4132"
          className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2.5 text-[14px] outline-none focus:border-blue-500"
        />
        <p className="mt-1.5 text-[11.5px] text-slate-400">
          Include the port. Examples: <span className="font-mono">http://192.168.1.20:4132</span> (same Wi-Fi),{" "}
          <span className="font-mono">http://100.x.y.z:4132</span> (Tailscale), or your VPS.
        </p>

        {result && (
          <div className={`mt-3 rounded-lg px-3 py-2 text-[12px] ${result.ok ? "bg-emerald-50 text-emerald-700" : "bg-amber-50 text-amber-700"}`}>
            {result.detail}
          </div>
        )}

        <div className="mt-4 flex flex-wrap items-center gap-2">
          <button onClick={() => void test()} disabled={busy || !url.trim()} className="rounded-full border border-slate-200 px-4 py-2 text-[13px] text-slate-700 hover:bg-slate-50 disabled:opacity-40">
            {busy ? "Checking…" : "Test"}
          </button>
          <button onClick={() => void save()} disabled={busy || !url.trim()} className="rounded-full bg-slate-900 px-5 py-2 text-[13px] font-medium text-white disabled:opacity-40">
            Save and open
          </button>
          {!firstRun && (
            <button
              onClick={() => {
                saveServerUrl("");
                onClose?.();
              }}
              className="text-[12px] text-slate-500 hover:underline"
            >
              Use default
            </button>
          )}
        </div>

        <div className="mt-4 rounded-xl bg-slate-50 p-3 text-[11.5px] leading-relaxed text-slate-500">
          On the computer, start the server so this phone can reach it:
          <div className="mt-1 break-all font-mono text-[11px] text-slate-600">
            HOST=0.0.0.0 ALLOWED_HOSTS=&lt;address&gt; ALLOWED_ORIGINS=https://localhost pnpm start
          </div>
          <div className="mt-2">
            Reach it over Tailscale or your own Wi-Fi. Do not open it to the public internet: whoever reaches it can run your CLIs.
          </div>
          {native && <div className="mt-2">Chat works from the phone. Choosing a CLI and saving keys stay on the computer, by design.</div>}
        </div>
      </div>
    </div>
  );
}
