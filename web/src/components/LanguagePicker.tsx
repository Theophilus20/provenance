import { useEffect } from "react";
import { LANGS, prefetchLang, setLang, useI18n } from "../lib/i18n";

/** Language picker: popular languages first, then every language, each in its own script. */
export default function LanguagePicker() {
  const open = useI18n((s) => s.picker);
  const setOpen = useI18n((s) => s.setPicker);
  const lang = useI18n((s) => s.lang);
  useEffect(() => {
    if (!open) return;
    const h = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    window.addEventListener("keydown", h);
    return () => window.removeEventListener("keydown", h);
  }, [open, setOpen]);
  if (!open) return null;
  const pick = (code: string) => {
    setLang(code);
    setOpen(false);
  };
  const Item = ({ code, name }: { code: string; name: string }) => (
    <button className={`lang-item ${lang === code ? "on" : ""}`} onClick={() => pick(code)} onMouseEnter={() => prefetchLang(code)} onFocus={() => prefetchLang(code)} data-notranslate>
      <span className="lang-code">{code.toUpperCase()}</span>
      <span className="lang-name">{name}</span>
      {lang === code && (
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" className="lang-check"><path d="M5 12l5 5L20 7" /></svg>
      )}
    </button>
  );
  return (
    <>
      <div className="drawer-back" onClick={() => setOpen(false)} />
      <div className="lang-modal" role="dialog" aria-label="Choose a language">
        <div className="wallet-head">
          <div>
            <h3 style={{ fontSize: 18 }}>Language</h3>
            <div className="muted" style={{ fontSize: 13, marginTop: 2 }}>The whole app switches, including agent messages and research memos.</div>
          </div>
          <button className="icon-btn" onClick={() => setOpen(false)} aria-label="Close">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M6 6l12 12M18 6L6 18" /></svg>
          </button>
        </div>
        <div className="lang-section">Popular languages</div>
        <div className="lang-grid">{LANGS.filter((l) => l.popular).map((l) => <Item key={l.code} code={l.code} name={l.name} />)}</div>
        <div className="lang-section">All languages</div>
        <div className="lang-grid">{LANGS.filter((l) => !l.popular).map((l) => <Item key={l.code} code={l.code} name={l.name} />)}</div>
      </div>
    </>
  );
}

/** Small progress chip while a new language is being translated for the first time. */
export function TranslatingChip() {
  const p = useI18n((s) => s.progress);
  if (!p || p.total < 8) return null;
  return (
    <div className="translating">
      <span className="spin dark" /> Translating {Math.round((p.done / Math.max(1, p.total)) * 100)}%
    </div>
  );
}
