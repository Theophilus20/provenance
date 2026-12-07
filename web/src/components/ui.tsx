import { pct, tone } from "../lib/format";

export const Chg = ({ v, d = 1 }: { v: number | null | undefined; d?: number }) => (
  <span className={`chg ${tone(v)}`}>
    {v !== null && v !== undefined && Number.isFinite(v) && v !== 0 && (
      <svg width="9" height="9" viewBox="0 0 10 10" style={{ transform: v < 0 ? "rotate(180deg)" : undefined }}>
        <path d="M5 1.5 9 8H1z" fill="currentColor" />
      </svg>
    )}
    {pct(v === null || v === undefined ? v : Math.abs(v), d, false)}
  </span>
);

export function TokenCell({ img, symbol, sub }: { img?: string; symbol: string; sub?: string }) {
  return (
    <div className="tok">
      {img ? <img src={img} alt="" loading="lazy" /> : <span className="ph" />}
      <div>
        <b>{symbol}</b>
        {sub && <div className="s">{sub}</div>}
      </div>
    </div>
  );
}

