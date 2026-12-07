import { useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useStore } from "../lib/store";
import { PROVIDER_META, describeCall, plainMethod } from "../lib/format";

/** Finds evidence in the current signal by key or id. */
export function useEvidence() {
  const signal = useStore((s) => s.signal);
  const byKey = new Map<string, any>();
  const byId = new Map<string, any>();
  for (const e of signal?.evidence ?? []) {
    byKey.set(e.key, e);
    byId.set(e.id, e);
  }
  return { byKey, byId, sources: (signal?.sources ?? {}) as Record<string, any> };
}

/**
 * A grounded number. Hover → where it came from. Click → full lineage + raw response.
 * If the evidence is missing, renders "n/a" and says so, never a guess.
 */
export function Ev({ k, id, children, fallback = "n/a", className }: { k?: string; id?: string; children?: ReactNode; fallback?: string; className?: string }) {
  const { byKey, byId, sources } = useEvidence();
  const openEvidence = useStore((s) => s.openEvidence);
  const [tip, setTip] = useState<{ x: number; y: number } | null>(null);
  const e = id ? byId.get(id) : k ? byKey.get(k) : null;
  if (!e || e.value === null) return <span className={`ev missing ${className ?? ""}`} title={e ? "the source had no value for this" : "not available, so not estimated"}>{fallback}</span>;
  const src = sources[e.sourceId];
  const prov = src ? PROVIDER_META[src.provider] : null;
  return (
    <>
      <span className={`ev ${className ?? ""}`} onMouseEnter={(m) => setTip({ x: m.clientX, y: m.clientY })} onMouseMove={(m) => setTip({ x: m.clientX, y: m.clientY })} onMouseLeave={() => setTip(null)} onClick={() => openEvidence(e.id)}>
        {children ?? e.display}
      </span>
      {tip &&
        createPortal(
          <div className="tip" style={{ left: Math.min(tip.x + 14, window.innerWidth - 360), top: tip.y + 16 }}>
            <div className="t1">{e.label}</div>
            <div style={{ marginBottom: 4 }}>
              <span style={{ color: prov?.color }}>{prov ? `${prov.label} ${prov.sub}` : src?.provider ?? "derived"}</span>
              <span className="muted"> · {src ? new Date(src.fetchedAt).toLocaleTimeString() : ""}</span>
            </div>
            {src && <div className="t2">{describeCall(src.endpoint, src.provider, src.url)}</div>}
            {plainMethod(e.method) && <div style={{ marginTop: 4, color: "var(--text-2)" }}>{plainMethod(e.method)}</div>}
            <div className="faint" style={{ marginTop: 5, fontSize: 10.5 }}>click to see where this comes from</div>
          </div>,
          document.body,
        )}
    </>
  );
}

/** Inline citation chip for [ev_xxx] / [src_xxx] tokens in generated text. */
export function Cite({ id }: { id: string }) {
  const openEvidence = useStore((s) => s.openEvidence);
  const openSource = useStore((s) => s.openSource);
  return (
    <span className="cite" onClick={() => (id.startsWith("src_") ? openSource(id) : openEvidence(id))} title="open source">
      {id.replace(/^(ev|src)_/, "").slice(-5)}
    </span>
  );
}

/** Render text with [ev_..] / [src_..] citations turned into chips. */
export function Cited({ text }: { text: string }) {
  const parts = text.split(/(\[(?:ev|src)_[a-z0-9]+(?:\s*,\s*(?:ev|src)_[a-z0-9]+)*\])/gi);
  return (
    <>
      {parts.map((p, i) => {
        const m = p.match(/^\[((?:ev|src)_[a-z0-9]+(?:\s*,\s*(?:ev|src)_[a-z0-9]+)*)\]$/i);
        if (!m) return <span key={i}>{p}</span>;
        return (
          <span key={i}>
            {m[1].split(/\s*,\s*/).map((id) => (
              <Cite key={id} id={id} />
            ))}
          </span>
        );
      })}
    </>
  );
}
