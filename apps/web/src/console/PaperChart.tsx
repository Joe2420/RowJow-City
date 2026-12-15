import { useEffect, useState } from "react";
import { api, type PaperPosition } from "../api";

/**
 * A live chart of one paper trade: five-minute candles from public market
 * data, with the entry, stop and target drawn across. Refreshes every 15
 * seconds while it is on screen. Plain SVG, no chart library.
 */

type Candle = [number, number, number, number, number];
const W = 560;
const H = 200;
const PAD = 44;

export function PaperChart({ p }: { p: PaperPosition }) {
  const [candles, setCandles] = useState<Candle[] | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let live = true;
    const load = () => api.paperCandles(p.id).then((x) => { if (live) { setCandles(x.candles); setFailed(false); } }, () => { if (live) setFailed(true); });
    void load();
    const t = p.closedAt ? null : setInterval(load, 15_000);
    return () => { live = false; if (t) clearInterval(t); };
  }, [p.id, p.closedAt]);
  if (failed && !candles) return <p className="muted">No live prices right now.</p>;
  if (!candles?.length) return null;

  const levels = [p.entry, p.stop, p.target];
  const lo = Math.min(...candles.map((c) => c[3]), ...levels);
  const hi = Math.max(...candles.map((c) => c[2]), ...levels);
  const span = hi - lo || hi * 0.01 || 1;
  const y = (v: number) => 8 + (H - 16) * (1 - (v - lo) / span);
  const step = (W - PAD) / candles.length;
  const opened = new Date(p.openedAt).getTime();
  const openIdx = candles.findIndex((c) => c[0] >= opened);
  const last = candles[candles.length - 1]![4];
  const line = (v: number, cls: string, label: string) => (
    <g className={cls}>
      <line x1={0} x2={W - PAD} y1={y(v)} y2={y(v)} />
      <text x={W - PAD + 4} y={y(v) + 4}>{label}</text>
    </g>
  );
  return (
    <figure className="paper-chart" aria-label={`${p.asset} live chart`}>
      <svg viewBox={`0 0 ${W} ${H}`} role="img">
        {openIdx >= 0 ? <line className="opened" x1={openIdx * step} x2={openIdx * step} y1={0} y2={H} /> : null}
        {candles.map((c, i) => {
          const up = c[4] >= c[1];
          const x = i * step + step / 2;
          return (
            <g key={c[0]} className={up ? "up" : "down"}>
              <line x1={x} x2={x} y1={y(c[2])} y2={y(c[3])} />
              <rect x={x - Math.max(1, step * 0.35)} width={Math.max(2, step * 0.7)} y={y(Math.max(c[1], c[4]))} height={Math.max(1, Math.abs(y(c[1]) - y(c[4])))} />
            </g>
          );
        })}
        {line(p.target, "target", "target")}
        {line(p.entry, "entry", "entry")}
        {line(p.stop, "stop", "stop")}
        {p.closedAt ? null : line(last, "now", String(last))}
      </svg>
      <figcaption className="muted">{p.asset} {p.direction}, 5-minute candles{p.closedAt ? "" : ", updates every 15 seconds"}. Paper only.</figcaption>
    </figure>
  );
}
