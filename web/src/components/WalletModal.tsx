import { useEffect, useState } from "react";
import { useStore } from "../lib/store";
import { connect, isMobile, listWallets, onWalletsChanged, type WalletEntry } from "../lib/wallet";

export default function WalletModal() {
  const open = useStore((s) => s.walletModal);
  const setOpen = useStore((s) => s.setWalletModal);
  const setWallet = useStore((s) => s.setWallet);
  const notify = useStore((s) => s.notify);
  const [list, setList] = useState<WalletEntry[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const mobile = isMobile();
  useEffect(() => {
    if (!open) return;
    const refresh = () => setList(listWallets());
    refresh();
    const off = onWalletsChanged(refresh);
    const h = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    window.addEventListener("keydown", h);
    return () => {
      off();
      window.removeEventListener("keydown", h);
    };
  }, [open, setOpen]);
  if (!open) return null;
  const detected = list.filter((w) => w.detected);
  const others = list.filter((w) => !w.detected);
  const pick = async (w: WalletEntry) => {
    setBusy(w.name);
    try {
      const addr = await connect(w);
      if (addr) {
        setWallet(addr);
        setOpen(false);
        notify(`${w.name} connected`);
      }
    } catch (e: any) {
      notify(e?.message ?? "Connection cancelled");
    } finally {
      setBusy(null);
    }
  };
  const Row = ({ w }: { w: WalletEntry }) => (
    <button className="wallet-row" onClick={() => pick(w)} disabled={busy !== null}>
      {w.icon ? <img src={w.icon} alt="" /> : <span className="wallet-mono" style={{ background: w.color }}>{w.name[0]}</span>}
      <span className="wallet-name">{w.name}</span>
      <span className="wallet-meta">{busy === w.name ? "Connecting…" : w.detected ? "Detected" : mobile && w.deepLink ? "Open in app" : "Install"}</span>
    </button>
  );
  return (
    <>
      <div className="drawer-back" onClick={() => setOpen(false)} />
      <div className="wallet-modal" role="dialog" aria-label="Connect a wallet">
        <div className="wallet-head">
          <div>
            <div style={{ fontWeight: 700, fontSize: 17 }}>Connect a wallet</div>
            <div className="muted" style={{ fontSize: 13, marginTop: 2 }}>Provenance never holds keys. You approve every transaction in your wallet.</div>
          </div>
          <button className="icon-btn" onClick={() => setOpen(false)} aria-label="Close">✕</button>
        </div>
        {detected.length > 0 && (
          <>
            <div className="wallet-group">On this device</div>
            {detected.map((w) => <Row key={w.name} w={w} />)}
          </>
        )}
        <div className="wallet-group">{mobile ? "Open Provenance in your wallet app" : detected.length ? "More wallets" : "Popular Solana wallets"}</div>
        {others.map((w) => <Row key={w.name} w={w} />)}
        <div className="muted" style={{ fontSize: 12, padding: "12px 4px 0", lineHeight: 1.5 }}>
          {mobile
            ? "On your phone, tapping a wallet reopens this page inside that wallet's browser, where you can connect and sign safely."
            : "Any Solana wallet that supports the Wallet Standard appears automatically once installed."}
        </div>
      </div>
    </>
  );
}
