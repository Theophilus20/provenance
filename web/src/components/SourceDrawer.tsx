import { useEffect, useState } from "react";
import { api, useStore } from "../lib/store";
import { PROVIDER_META, describeCallTitle, plainMethod } from "../lib/format";

function highlightJson(body: unknown, path?: string) {
  const text = JSON.stringify(body, null, 2) ?? "null";
  if (!path) return [{ t: text, hl: false }];
  const last = path.replace(/\[(\d+)\]/g, ".$1").split(".").pop()!;
  const isIdx = /^\d+$/.test(last);
  if (isIdx) return [{ t: text, hl: false }];
  const re = new RegExp(`("${last.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}":\\s*[^,\\n]+)`);
  const m = text.match(re);
  if (!m || m.index === undefined) return [{ t: text, hl: false }];
  return [
    { t: text.slice(0, m.index), hl: false },
    { t: m[0], hl: true },
    { t: text.slice(m.index + m[0].length), hl: false },
  ];
}

export default function SourceDrawer() {
  const drawer = useStore((s) => s.drawer);
  const close = useStore((s) => s.closeDrawer);
  const signal = useStore((s) => s.signal);
  const [data, setData] = useState<any>(null);
  const [ev, setEv] = useState<any>(null);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    if (!drawer) return;
    setData(null);
    setEv(null);
    setErr(null);
    (async () => {
      try {
        let sourceId = drawer.id;
        let path = drawer.path;
        if (drawer.kind === "evidence") {
          const local = (signal?.evidence ?? []).find((e: any) => e.id === drawer.id);
          const e = local ?? (await api(`/api/evidence/${drawer.id}`)).evidence;
          setEv(e);
          sourceId = e.sourceId;
          path = e.path;
        }
        const s = await api(`/api/sources/${sourceId}${path ? `?path=${encodeURIComponent(path)}` : ""}`);
        setData({ ...s, path });
      } catch {
        setErr("This record is no longer available. Run the research again to refresh it.");
      }
    })();
  }, [drawer, signal]);

  useEffect(() => {
    const h = (e: KeyboardEvent) => e.key === "Escape" && close();
    window.addEventListener("keydown", h);
    return () => window.removeEventListener("keydown", h);
  }, [close]);

  if (!drawer) return null;
  const prov = data ? PROVIDER_META[data.provider] : null;
  const action = data ? describeCallTitle(data.endpoint, data.provider, data.url) : null;
  const how = plainMethod(ev?.method);
  const isCg = data && (data.provider === "coingecko" || data.provider === "geckoterminal" || data.provider === "coingecko-ws");
  return (
    <>
      <div className="drawer-back" onClick={close} />
      <aside className="drawer">
        <div className="panel-h" style={{ padding: "14px 16px", alignItems: "flex-start" }}>
          <div style={{ minWidth: 0 }}>
            <div className="eyebrow">{ev ? "Where this number comes from" : "What the agents checked"}</div>
            <h3 style={{ fontSize: 15, marginTop: 4 }}>{ev?.label ?? action ?? "…"}</h3>
            {ev && (
              <div style={{ marginTop: 6, fontSize: 22 }} className="num">
                {ev.display}
              </div>
            )}
          </div>
          <div className="right">
            <button className="btn sm ghost" onClick={close}>
              Close <span className="kbd">Esc</span>
            </button>
          </div>
        </div>
        <div style={{ overflow: "auto" }}>
          {err && <div className="empty">{err}</div>}
          {data && (
            <div style={{ padding: 16, display: "grid", gap: 16 }}>
              <div className="explain">
                <div className="row">
                  <span className="k">Source</span>
                  <span>
                    <span className="dot" style={{ background: prov?.color, marginRight: 7 }} />
                    {prov ? `${prov.label}, ${prov.sub}` : "Provenance"}
                  </span>
                </div>
                {ev && (
                  <div className="row">
                    <span className="k">What was done</span>
                    <span>{action}</span>
                  </div>
                )}
                {how && (
                  <div className="row">
                    <span className="k">How it is worked out</span>
                    <span>{how}</span>
                  </div>
                )}
                <div className="row">
                  <span className="k">Checked</span>
                  <span>{new Date(data.fetchedAt).toLocaleString()}</span>
                </div>
              </div>
              <div className="muted" style={{ fontSize: 12.5, lineHeight: 1.55 }}>
                {ev
                  ? "The agents read this value straight from the source and cite it in their reasoning. Nothing here is estimated."
                  : "Every number the agents use from this check is cited in the verdict, so you can always trace it back here."}
              </div>
              {data.viewUrl && (
                <a className="btn sm" href={data.viewUrl} target="_blank" rel="noreferrer" style={{ justifySelf: "start", textDecoration: "none" }}>
                  View on {data.viewUrl.includes("geckoterminal") ? "GeckoTerminal" : data.viewUrl.includes("solscan") ? "Solscan" : "CoinGecko"} ↗
                </a>
              )}
              <details className="tech">
                <summary>Technical details for auditors</summary>
                <div className="inner">
                  <dl className="kv">
                    <dt>Request</dt>
                    <dd className="mono" style={{ fontSize: 11, wordBreak: "break-all", textAlign: "left" }}>{data.url}</dd>
                    {data.path && (
                      <>
                        <dt>Field</dt>
                        <dd className="mono" style={{ color: "var(--accent)" }}>{data.path}</dd>
                      </>
                    )}
                    {ev?.method && !how && (
                      <>
                        <dt>Method</dt>
                        <dd style={{ textAlign: "left" }}>{ev.method}</dd>
                      </>
                    )}
                    <dt>Record</dt>
                    <dd className="mono">{data.id}</dd>
                  </dl>
                  <pre className="json" style={{ maxHeight: "50vh", overflow: "auto", margin: 0 }}>
                    {highlightJson(data.body, data.path).map((p, i) => (p.hl ? <span key={i} className="hl">{p.t}</span> : <span key={i}>{p.t}</span>))}
                  </pre>
                </div>
              </details>
              {isCg && (
                <div className="faint" style={{ fontSize: 11 }}>
                  Data provided by{" "}
                  <a href="https://www.coingecko.com" target="_blank" rel="noreferrer" style={{ color: "#8dc63f" }}>
                    CoinGecko
                  </a>
                </div>
              )}
            </div>
          )}
          {!data && !err && (
            <div style={{ padding: 16, display: "grid", gap: 8 }}>
              {[...Array(6)].map((_, i) => (
                <div key={i} className="skeleton" style={{ height: 16 }} />
              ))}
            </div>
          )}
        </div>
      </aside>
    </>
  );
}
