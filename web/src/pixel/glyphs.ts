/** Agent identity: colour, name, role and a vector glyph drawn on canvas. Used by the Situation Room and the chart cursors. */

export type AgentKey = "scout" | "chartist" | "sentinel" | "flow" | "narrative" | "arbiter" | "executor" | "auditor";

export const AGENT: Record<AgentKey, { name: string; color: string; role: string }> = {
  scout: { name: "Scout", color: "#3b6cff", role: "Finds candidates across CoinGecko feeds" },
  chartist: { name: "Chartist", color: "#7c5cff", role: "Reads charts on six timeframes" },
  sentinel: { name: "Sentinel", color: "#e5484d", role: "Checks authorities, holders, honeypots" },
  flow: { name: "Flow", color: "#0fa968", role: "Watches trades and order flow" },
  narrative: { name: "Narrative", color: "#db2777", role: "Insights, news and category moves" },
  arbiter: { name: "Arbiter", color: "#d97706", role: "Weighs evidence, writes the verdict" },
  executor: { name: "Executor", color: "#0891b2", role: "Tests real execution on Jupiter" },
  auditor: { name: "Auditor", color: "#64748b", role: "Scores past calls against reality" },
};

/** Draw an agent glyph centred at (x, y) within a box of size r*2. */
export function drawGlyph(g: CanvasRenderingContext2D, id: AgentKey, x: number, y: number, r: number, color: string, t: number) {
  g.save();
  g.translate(x, y);
  g.strokeStyle = color;
  g.fillStyle = color;
  g.lineWidth = Math.max(1.4, r * 0.16);
  g.lineCap = "round";
  g.lineJoin = "round";
  const k = r;
  switch (id) {
    case "scout": {
      g.beginPath();
      g.arc(0, 0, k * 0.78, 0, Math.PI * 2);
      g.stroke();
      g.beginPath();
      g.arc(0, 0, k * 0.36, 0, Math.PI * 2);
      g.stroke();
      const a = t / 700;
      g.beginPath();
      g.moveTo(0, 0);
      g.lineTo(Math.cos(a) * k * 0.78, Math.sin(a) * k * 0.78);
      g.stroke();
      break;
    }
    case "chartist": {
      const bars = [[-0.55, -0.1, 0.45], [0, -0.55, 0.25], [0.55, -0.25, 0.6]];
      for (const [bx, top, bot] of bars) {
        g.beginPath();
        g.moveTo(bx * k, (top - 0.2) * k);
        g.lineTo(bx * k, (bot + 0.2) * k);
        g.stroke();
        g.fillRect(bx * k - k * 0.16, top * k, k * 0.32, (bot - top) * k);
      }
      break;
    }
    case "sentinel": {
      g.beginPath();
      g.moveTo(0, -k * 0.8);
      g.lineTo(k * 0.68, -k * 0.5);
      g.quadraticCurveTo(k * 0.62, k * 0.45, 0, k * 0.82);
      g.quadraticCurveTo(-k * 0.62, k * 0.45, -k * 0.68, -k * 0.5);
      g.closePath();
      g.stroke();
      g.beginPath();
      g.moveTo(-k * 0.25, 0);
      g.lineTo(-k * 0.02, k * 0.24);
      g.lineTo(k * 0.3, -k * 0.2);
      g.stroke();
      break;
    }
    case "flow": {
      for (const off of [-0.3, 0.3]) {
        g.beginPath();
        for (let i = 0; i <= 20; i++) {
          const xx = (-0.8 + (i / 20) * 1.6) * k;
          const yy = off * k + Math.sin(i / 3 + t / 300 + off * 5) * k * 0.16;
          i ? g.lineTo(xx, yy) : g.moveTo(xx, yy);
        }
        g.stroke();
      }
      break;
    }
    case "narrative": {
      g.beginPath();
      g.roundRect(-k * 0.62, -k * 0.75, k * 1.24, k * 1.5, k * 0.14);
      g.stroke();
      for (const [yy, w] of [[-0.35, 0.8], [0, 0.8], [0.35, 0.5]]) {
        g.beginPath();
        g.moveTo(-k * 0.38, yy * k);
        g.lineTo((-0.38 + w) * k, yy * k);
        g.stroke();
      }
      break;
    }
    case "arbiter": {
      g.beginPath();
      g.moveTo(0, -k * 0.75);
      g.lineTo(0, k * 0.7);
      g.moveTo(-k * 0.45, k * 0.7);
      g.lineTo(k * 0.45, k * 0.7);
      const tilt = Math.sin(t / 900) * 0.08;
      g.moveTo(-k * 0.75, -k * 0.45 + tilt * k);
      g.lineTo(k * 0.75, -k * 0.45 - tilt * k);
      g.stroke();
      for (const s of [-1, 1]) {
        g.beginPath();
        g.arc(s * k * 0.62, -k * 0.1 - s * tilt * k, k * 0.24, 0, Math.PI);
        g.stroke();
      }
      break;
    }
    case "executor": {
      g.beginPath();
      g.moveTo(k * 0.15, -k * 0.85);
      g.lineTo(-k * 0.45, k * 0.1);
      g.lineTo(-k * 0.02, k * 0.1);
      g.lineTo(-k * 0.15, k * 0.85);
      g.lineTo(k * 0.45, -k * 0.1);
      g.lineTo(k * 0.02, -k * 0.1);
      g.closePath();
      g.fill();
      break;
    }
    case "auditor": {
      g.beginPath();
      g.arc(0, 0, k * 0.78, -Math.PI / 2, Math.PI * 1.5);
      g.stroke();
      g.beginPath();
      g.moveTo(-k * 0.32, 0);
      g.lineTo(-k * 0.06, k * 0.27);
      g.lineTo(k * 0.36, -k * 0.24);
      g.stroke();
      break;
    }
  }
  g.restore();
}

export function rgba(hex: string, a: number) {
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
}
