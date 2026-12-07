import { useCallback, useEffect, useLayoutEffect, useState } from "react";
import { go } from "../lib/store";

/** First run guided tour: a spotlight walks through every part of the app. */
interface Step {
  target?: string; // data-tour value; none means a centered card
  title: string;
  body: string;
  page?: "hq" | "missions" | "launches";
}

const STEPS: Step[] = [
  { title: "Welcome to Provenance", body: "A team of AI agents that researches Solana tokens before you trade them, with every number linked to its source. This quick tour shows you around in under a minute.", page: "hq" },
  { target: "search", title: "Research any token", body: "Type a symbol, a contract address or a pool. The agents start researching right away and open the token's page." },
  { target: "hq-room", title: "The Situation Room", body: "Watch the agents work live. Each one walks to the data source it is querying, and evidence lands on the verdict desk in the middle.", page: "hq" },
  { target: "composer", title: "Give the agents a mission", body: "Ask in plain words, for example “Find new launches from the last 24h” or “Compare WIF and POPCAT”. The Arbiter plans it and the team carries it out.", page: "hq" },
  { target: "nav-launches", title: "Launch Radar", body: "Newly launched tokens, each screened for scam patterns and graded A to F. A grade means look closer, never buy blindly." },
  { target: "nav-missions", title: "Missions and autonomous patrol", body: "Your missions and their reports live here, private to you. You can also switch on your own patrol that researches new pools on a schedule." },
  { target: "nav-record", title: "Track record", body: "Every call is scored against what really happened after 1 hour, 4 hours, 24 hours and 7 days. Nothing is hidden." },
  { target: "wallet", title: "Connect your wallet", body: "Provenance never holds keys. You approve every transaction in your own wallet, on desktop or mobile." },
  { target: "lang", title: "Your language", body: "Switch the whole app to your language at any time, including agent messages and reports." },
  { target: "settings", title: "Settings and risk limits", body: "Set your own position limits, minimum liquidity, minimum token age and patrol schedule. They apply only to you, and the agents follow them." },
  { target: "nav-docs", title: "Docs, at the bottom of every page", body: "The full guide lives in the footer: how verdicts are formed, the safety gate, the strategy desk and where every number comes from. Terms, privacy and the risk disclosure are there too." },
  { title: "One rule to remember", body: "Open any token and start with the Safety gate on its Risk tab. A token is only Actionable when every safety check is proven. You are ready to go.", page: "hq" },
];

const KEY = "pv-tour-v1";
const EVT = "pv-start-tour";
export const startTour = () => window.dispatchEvent(new Event(EVT));

/** the first visible element with this data-tour value (desktop and mobile navs both carry one) */
function findTarget(name?: string): HTMLElement | null {
  if (!name) return null;
  const all = [...document.querySelectorAll<HTMLElement>(`[data-tour="${name}"]`)];
  return all.find((el) => el.offsetParent !== null && el.getBoundingClientRect().width > 0) ?? null;
}

export default function Tour() {
  const [i, setI] = useState<number | null>(null);
  const [rect, setRect] = useState<DOMRect | null>(null);

  useEffect(() => {
    const on = () => setI(0);
    window.addEventListener(EVT, on);
    // first visit: start once the page has settled
    const t = !localStorage.getItem(KEY) ? setTimeout(on, 1600) : null;
    return () => {
      window.removeEventListener(EVT, on);
      if (t) clearTimeout(t);
    };
  }, []);

  const step = i === null ? null : STEPS[i];
  const measure = useCallback(() => {
    if (!step) return;
    const el = findTarget(step.target);
    setRect(el ? el.getBoundingClientRect() : null);
  }, [step]);

  useLayoutEffect(() => {
    if (!step) return;
    if (step.page) go(step.page);
    const el = findTarget(step.target);
    if (el) el.scrollIntoView({ block: "center", behavior: "smooth" });
    const t1 = setTimeout(measure, 60);
    const t2 = setTimeout(measure, 450);
    window.addEventListener("resize", measure);
    window.addEventListener("scroll", measure, true);
    return () => {
      clearTimeout(t1);
      clearTimeout(t2);
      window.removeEventListener("resize", measure);
      window.removeEventListener("scroll", measure, true);
    };
  }, [step, measure]);

  const close = useCallback(() => {
    localStorage.setItem(KEY, String(Date.now()));
    setI(null);
  }, []);
  const next = useCallback(() => setI((v) => (v === null ? null : v + 1 >= STEPS.length ? (close(), null) : v + 1)), [close]);
  const back = useCallback(() => setI((v) => (v === null || v === 0 ? v : v - 1)), []);

  useEffect(() => {
    if (i === null) return;
    const h = (e: KeyboardEvent) => {
      if (e.key === "Escape") close();
      if (e.key === "ArrowRight" || e.key === "Enter") next();
      if (e.key === "ArrowLeft") back();
    };
    window.addEventListener("keydown", h);
    return () => window.removeEventListener("keydown", h);
  }, [i, close, next, back]);

  if (i === null || !step) return null;
  const pad = 8;
  const hole = rect ? { top: rect.top - pad, left: rect.left - pad, width: rect.width + pad * 2, height: rect.height + pad * 2 } : null;
  // place the card below the target, or above it when there is no room
  const cardW = Math.min(360, window.innerWidth - 24);
  let cardStyle: React.CSSProperties;
  if (hole) {
    const below = hole.top + hole.height + 14;
    const fitsBelow = below + 220 < window.innerHeight;
    const top = fitsBelow ? below : Math.max(12, hole.top - 14 - 220);
    const left = Math.min(Math.max(12, hole.left + hole.width / 2 - cardW / 2), window.innerWidth - cardW - 12);
    cardStyle = { top, left, width: cardW };
  } else cardStyle = { top: "50%", left: "50%", transform: "translate(-50%, -50%)", width: Math.min(420, window.innerWidth - 24) };

  return (
    <div className="tour" role="dialog" aria-modal="true" aria-label={step.title}>
      {hole ? <div className="tour-hole" style={hole} /> : <div className="tour-dim" />}
      <div className="tour-card" style={cardStyle}>
        <div className="tour-top">
          <span className="tour-count">{i + 1} / {STEPS.length}</span>
          <button className="tour-skip" onClick={close}>Skip tour</button>
        </div>
        <h3>{step.title}</h3>
        <p>{step.body}</p>
        <div className="tour-dots">
          {STEPS.map((_, k) => <span key={k} className={k === i ? "on" : k < i ? "done" : ""} />)}
        </div>
        <div className="tour-actions">
          {i > 0 && <button className="btn sm" onClick={back}>Back</button>}
          <button className="btn primary sm" onClick={next}>{i === STEPS.length - 1 ? "Finish" : i === 0 ? "Show me around" : "Next"}</button>
        </div>
      </div>
    </div>
  );
}
