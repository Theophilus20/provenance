/**
 * CoinGecko attribution, placed next to the data it credits, as the CoinGecko attribution guide asks
 * (https://brand.coingecko.com/resources/attribution-guide). Kept small so pages are not overloaded.
 */
const HREF = "https://www.coingecko.com/en/api?utm_source=provenance&utm_medium=referral";

export default function CgCredit({ label = "Data provided by", api = false, className = "" }: { label?: string; api?: boolean; className?: string }) {
  return (
    <a className={`cg-credit ${className}`} href={HREF} target="_blank" rel="noreferrer">
      {label} <b data-notranslate>CoinGecko{api ? " API" : ""}</b>
    </a>
  );
}
