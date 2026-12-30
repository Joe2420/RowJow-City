import { Fragment, useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type MouseEvent as ReactMouseEvent } from "react";
import { api, type DeskAgent, type TradingFloor as Floor } from "../api";
import { relTime } from "./replay";

/**
 * The walk-in trading floor (joe, 30 Dec 2026): the Trading village's office as
 * a little pixel room. Every agent sits at a desk with a speech bubble saying
 * what it is doing right now; you walk around (arrow keys / WASD, or click the
 * floor) and look at a desk, the Trade of the Day whiteboard or the news wall.
 * Everything comes from GET /api/trading/floor. Read only: nothing here trades.
 */

export const W = 960, H = 600;
const WALL = 96;          // top wall height (ticker, whiteboard)
const SPEED = 190;        // px per second
const REACH = 80;         // how close you must be to look at something
const P = 4;              // one sprite pixel

export interface Box { x: number; y: number; w: number; h: number }
export type Spot = { kind: "desk"; key: string } | { kind: "board" } | { kind: "news" };
interface Thing { spot: Spot; box: Box; standAt: { x: number; y: number } }

/** Desk boxes for n agents: two rows in the middle of the room, up to 8 desks. */
export function deskLayout(n: number): Box[] {
  const k = Math.min(8, n);
  const perRow = k <= 4 ? k : Math.ceil(k / 2);
  const rows = k <= 4 ? 1 : 2;
  const out: Box[] = [];
  const dw = 120, dh = 44, gapX = 70;
  for (let r = 0; r < rows; r++) {
    const inRow = r === 0 ? Math.min(perRow, k) : k - perRow;
    const total = inRow * dw + (inRow - 1) * gapX;
    const x0 = (W - 140 - total) / 2; // leave the right wall free for the news screen
    const y = rows === 1 ? 300 : 230 + r * 180;
    for (let i = 0; i < inRow; i++) out.push({ x: x0 + i * (dw + gapX), y, w: dw, h: dh });
  }
  return out;
}

export function hits(b: Box, x: number, y: number, pad = 0): boolean {
  return x > b.x - pad && x < b.x + b.w + pad && y > b.y - pad && y < b.y + b.h + pad;
}

/** Keep the walker inside the room and out of the furniture. */
export function clampMove(from: { x: number; y: number }, to: { x: number; y: number }, solid: readonly Box[]): { x: number; y: number } {
  const inRoom = (p: { x: number; y: number }) => ({ x: Math.min(W - 24, Math.max(24, p.x)), y: Math.min(H - 20, Math.max(WALL + 26, p.y)) });
  const free = (p: { x: number; y: number }) => !solid.some((b) => hits(b, p.x, p.y, 10));
  const t = inRoom(to);
  if (free(t)) return t;
  const sx = inRoom({ x: t.x, y: from.y });
  if (free(sx)) return sx;
  const sy = inRoom({ x: from.x, y: t.y });
  if (free(sy)) return sy;
  return from;
}

const SKIN = ["#f1c7a5", "#d9a37c", "#a8724f", "#7a4e33"];
const SHIRT = ["#4da3ff", "#26d07c", "#f5b942", "#b28cff", "#ff9f5a", "#4dd8e6", "#ff6fa8", "#9fb3c8"];
const HAIR = ["#2b1d14", "#5a3a22", "#c9a35c", "#1b1b22", "#8a4a2a"];
const SPRITE = [
  "..hhhh..",
  ".hhhhhh.",
  ".hssssh.",
  ".sesses.",
  ".ssssss.",
  "..ssss..",
  ".cccccc.",
  "cccccccc",
  "sccccccs",
  "sccccccs",
  ".pppppp.",
  ".pp..pp.",
];

function Person({ x, y, i, you, working }: { x: number; y: number; i: number; you?: boolean; working?: boolean }) {
  const col: Record<string, string> = {
    h: you ? "#f5b942" : HAIR[i % HAIR.length]!, s: SKIN[(i * 3 + 1) % SKIN.length]!, e: "#141824",
    c: you ? "#ff4d6a" : SHIRT[i % SHIRT.length]!, p: "#2a3142",
  };
  const ox = x - 4 * P, oy = y - 12 * P;
  return (
    <g className={`px-person${working ? " typing" : ""}${you ? " you" : ""}`}>
      <ellipse cx={x} cy={y + 1} rx={14} ry={4} fill="rgba(0,0,0,0.35)" />
      {SPRITE.flatMap((row, r) => [...row].map((ch, c) => (ch === "." ? null : <rect key={`${r}-${c}`} x={ox + c * P} y={oy + r * P} width={P} height={P} fill={col[ch]} />)))}
    </g>
  );
}

function Desk({ b, glow, status }: { b: Box; glow: boolean; status: DeskAgent["status"] }) {
  const screen = status === "working" ? "#26d07c" : status === "watching" ? "#4da3ff" : status === "off" ? "#2a3142" : "#f5b942";
  return (
    <g>
      {glow ? <rect x={b.x - 6} y={b.y - 6} width={b.w + 12} height={b.h + 12} fill="none" stroke="#4da3ff" strokeWidth={2} strokeDasharray="6 4" /> : null}
      <rect x={b.x} y={b.y} width={b.w} height={b.h} fill="#5b3f2a" />
      <rect x={b.x} y={b.y} width={b.w} height={6} fill="#7a5638" />
      <rect x={b.x + 4} y={b.y + b.h} width={8} height={10} fill="#3d2a1c" />
      <rect x={b.x + b.w - 12} y={b.y + b.h} width={8} height={10} fill="#3d2a1c" />
      {[0, 1].map((m) => {
        const mx = b.x + 14 + m * 52;
        return (
          <g key={m}>
            <rect x={mx} y={b.y - 22} width={40} height={26} fill="#10151f" stroke="#2d3646" strokeWidth={2} />
            <polyline points={`${mx + 4},${b.y - 4} ${mx + 12},${b.y - 10} ${mx + 18},${b.y - 7} ${mx + 26},${b.y - 15} ${mx + 36},${b.y - 12}`} fill="none" stroke={screen} strokeWidth={2} className={status === "working" || status === "watching" ? "px-blink" : ""} />
            <rect x={mx + 16} y={b.y + 4} width={8} height={4} fill="#2d3646" />
          </g>
        );
      })}
      <rect x={b.x + 30} y={b.y + 14} width={46} height={10} fill="#1c2230" />
    </g>
  );
}

const fmt = (n: number) => (Math.abs(n) >= 1000 ? n.toLocaleString(undefined, { maximumFractionDigits: 1 }) : String(n));

export function TradingFloorView() {
  const [f, setF] = useState<Floor | null | undefined>(undefined);
  const [me, setMe] = useState({ x: 120, y: H - 60 });
  const [goal, setGoal] = useState<{ x: number; y: number } | null>(null);
  const [open, setOpen] = useState<Spot | null>(null);
  const keys = useRef(new Set<string>());
  const meRef = useRef(me);
  meRef.current = me;
  const roomRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const load = () => api.tradingFloor().then((x) => setF(x && Array.isArray(x.agents) ? x : null), () => setF(null));
    void load();
    const t = setInterval(load, 20_000);
    return () => clearInterval(t);
  }, []);

  const agents = useMemo(() => (f?.agents ?? []).slice(0, 8), [f]);
  const boxes = useMemo(() => deskLayout(agents.length), [agents.length]);
  const board: Box = { x: 60, y: 14, w: 250, h: 74 };
  const news: Box = { x: W - 112, y: WALL + 50, w: 92, h: 230 };
  const things: Thing[] = useMemo(() => [
    ...agents.map((a, i): Thing => ({ spot: { kind: "desk", key: a.key }, box: boxes[i]!, standAt: { x: boxes[i]!.x + boxes[i]!.w / 2, y: boxes[i]!.y + boxes[i]!.h + 78 } })),
    { spot: { kind: "board" }, box: board, standAt: { x: board.x + board.w / 2, y: WALL + 34 } },
    { spot: { kind: "news" }, box: news, standAt: { x: news.x - 34, y: news.y + news.h / 2 } },
  ], [agents, boxes]); // eslint-disable-line react-hooks/exhaustive-deps
  // Agents sit behind their desks, so desks plus the chair row behind them are solid.
  const solid = useMemo(() => [...boxes.map((b) => ({ x: b.x, y: b.y - 40, w: b.w, h: b.h + 50 })), { x: news.x, y: news.y, w: news.w + 20, h: news.h }], [boxes]); // eslint-disable-line react-hooks/exhaustive-deps

  const near = useMemo(() => {
    let best: Thing | null = null, bd = Infinity;
    for (const t of things) {
      const d = Math.hypot(t.standAt.x - me.x, t.standAt.y - me.y);
      if (d < bd) { bd = d; best = t; }
    }
    return best && bd <= REACH ? best : null;
  }, [things, me]);

  // Walking: keys move you; a click sets a goal you walk to.
  useEffect(() => {
    let raf = 0, last = performance.now();
    const step = (now: number) => {
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      const k = keys.current;
      let dx = (k.has("ArrowRight") || k.has("d") ? 1 : 0) - (k.has("ArrowLeft") || k.has("a") ? 1 : 0);
      let dy = (k.has("ArrowDown") || k.has("s") ? 1 : 0) - (k.has("ArrowUp") || k.has("w") ? 1 : 0);
      const cur = meRef.current;
      if (!dx && !dy && goal) {
        const gx = goal.x - cur.x, gy = goal.y - cur.y, d = Math.hypot(gx, gy);
        if (d < 4) setGoal(null);
        else { dx = gx / d; dy = gy / d; }
      } else if (dx || dy) {
        const d = Math.hypot(dx, dy); dx /= d; dy /= d;
        if (goal) setGoal(null);
      }
      if (dx || dy) {
        const next = clampMove(cur, { x: cur.x + dx * SPEED * dt, y: cur.y + dy * SPEED * dt }, solid);
        if (next.x === cur.x && next.y === cur.y) { if (goal) setGoal(null); }
        else setMe(next);
      }
      raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [goal, solid]);

  const onKey = useCallback((e: ReactKeyboardEvent, down: boolean) => {
    const k = e.key.length === 1 ? e.key.toLowerCase() : e.key;
    if (["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "w", "a", "s", "d"].includes(k)) {
      e.preventDefault();
      if (down) keys.current.add(k); else keys.current.delete(k);
    } else if (down && (k === "e" || k === "Enter" || k === " ") && near) {
      e.preventDefault();
      setOpen(near.spot);
    } else if (down && k === "Escape") setOpen(null);
  }, [near]);

  const toWorld = (e: ReactMouseEvent) => {
    const r = roomRef.current!.getBoundingClientRect();
    return { x: ((e.clientX - r.left) / r.width) * W, y: ((e.clientY - r.top) / r.height) * H };
  };
  const goTo = (t: Thing) => { setGoal(t.standAt); setOpen(t.spot); roomRef.current?.focus(); };

  if (f === undefined) return <p className="term-empty">Opening the trading floor…</p>;
  if (!f) return <p className="term-empty">The trading floor is not available yet.</p>;

  const sel = open?.kind === "desk" ? f.agents.find((a) => a.key === open.key) ?? null : null;
  const pct = (x: number, total: number) => `${(x / total) * 100}%`;
  const tod = f.tradeOfDay;

  return (
    <div className="floor">
      <div className="floor-room-wrap">
        <div
          ref={roomRef}
          className="floor-room"
          tabIndex={0}
          role="application"
          aria-label="Trading floor. Walk with the arrow keys or WASD, press E to look at what is in front of you."
          onKeyDown={(e) => onKey(e, true)}
          onKeyUp={(e) => onKey(e, false)}
          onBlur={() => keys.current.clear()}
          onClick={(e) => { const p = toWorld(e); setGoal(clampMove(me, p, solid)); }}
        >
          <svg viewBox={`0 0 ${W} ${H}`} shapeRendering="crispEdges" aria-hidden>
            <defs>
              <pattern id="floor-tiles" width="48" height="48" patternUnits="userSpaceOnUse">
                <rect width="48" height="48" fill="#1a2030" />
                <rect width="24" height="24" fill="#1d2436" />
                <rect x="24" y="24" width="24" height="24" fill="#1d2436" />
              </pattern>
            </defs>
            <rect x={0} y={WALL} width={W} height={H - WALL} fill="url(#floor-tiles)" />
            <rect x={0} y={0} width={W} height={WALL} fill="#232b3d" />
            <rect x={0} y={WALL - 8} width={W} height={8} fill="#121722" />
            {/* windows with a city skyline */}
            {[360, 520, 680].map((wx) => (
              <g key={wx}>
                <rect x={wx} y={14} width={120} height={58} fill="#0b1220" stroke="#3a4560" strokeWidth={4} />
                {[0, 1, 2, 3, 4, 5].map((b) => <rect key={b} x={wx + 6 + b * 19} y={72 - 14 - ((b * 37 + wx) % 30)} width={14} height={14 + ((b * 37 + wx) % 30)} fill="#18233a" />)}
                {[0, 1, 2, 3].map((l) => <rect key={l} x={wx + 12 + l * 26} y={40 + (l % 2) * 8} width={3} height={3} fill="#f5b942" className="px-blink-slow" />)}
              </g>
            ))}
            {/* whiteboard */}
            <rect x={board.x} y={board.y} width={board.w} height={board.h} fill="#e9edf3" stroke={near?.spot.kind === "board" ? "#4da3ff" : "#9aa6b8"} strokeWidth={4} />
            <rect x={board.x + board.w - 40} y={board.y + board.h - 2} width={30} height={5} fill="#ff4d6a" />
            {/* news wall */}
            <rect x={news.x} y={news.y} width={news.w} height={news.h} fill="#0b0f18" stroke={near?.spot.kind === "news" ? "#4da3ff" : "#3a4560"} strokeWidth={4} />
            {/* plants and the water cooler */}
            <rect x={22} y={WALL + 24} width={22} height={22} fill="#3d2a1c" /><rect x={16} y={WALL + 4} width={34} height={22} fill="#26a35f" />
            <rect x={W - 160} y={H - 70} width={26} height={44} fill="#c8d6e6" /><rect x={W - 156} y={H - 92} width={18} height={24} fill="#7fc4ff" />
            {/* door */}
            <rect x={90} y={H - 8} width={70} height={8} fill="#4da3ff" opacity={0.5} />
            {agents.map((a, i) => {
              const b = boxes[i]!;
              return (
                <g key={a.key}>
                  <Person x={b.x + b.w / 2} y={b.y - 2} i={i} working={a.status === "working" || a.status === "watching"} />
                  <Desk b={b} status={a.status} glow={near?.spot.kind === "desk" && near.spot.key === a.key} />
                </g>
              );
            })}
            <Person x={me.x} y={me.y} i={0} you />
            {goal ? <rect x={goal.x - 3} y={goal.y - 3} width={6} height={6} fill="#4da3ff" opacity={0.7} /> : null}
          </svg>

          {/* HTML overlays (text wraps here, and they are buttons) */}
          <div className="floor-ticker" style={{ top: pct(WALL - 30, H) }} aria-label="Prices from the backtest agent's latest candles">
            <div className="floor-ticker-run">
              {[...f.ticker, ...f.ticker].map((t, i) => (
                <span key={i}>{t.symbol.replace(/USDT$/, "")} <b>{fmt(t.last)}</b> <em className={t.changePct >= 0 ? "up" : "down"}>{t.changePct >= 0 ? "▲" : "▼"} {Math.abs(t.changePct).toFixed(2)}%</em></span>
              ))}
              {!f.ticker.length ? <span>No prices yet: the backtest agent hasn't fetched candles.</span> : null}
            </div>
          </div>
          <button type="button" className="floor-hit board" style={{ left: pct(board.x, W), top: pct(board.y, H), width: pct(board.w, W), height: pct(board.h, H) }} onClick={(e) => { e.stopPropagation(); goTo(things.find((t) => t.spot.kind === "board")!); }}>
            <span className="board-title">TRADE OF THE DAY</span>
            {tod ? <span className="board-line">{tod.asset.replace(/USDT$/, "")} <b className={tod.direction === "long" ? "up" : "down"}>{tod.direction.toUpperCase()}</b>{tod.plan ? ` @ ${fmt(tod.plan.entry)}` : ""}</span> : <span className="board-line">no setup good enough yet</span>}
          </button>
          <button type="button" className="floor-hit news" style={{ left: pct(news.x + 4, W), top: pct(news.y + 4, H), width: pct(news.w - 8, W), height: pct(news.h - 8, H) }} onClick={(e) => { e.stopPropagation(); goTo(things.find((t) => t.spot.kind === "news")!); }}>
            <span className="news-title">BREAKING</span>
            {f.news.slice(0, 3).map((n, i) => <span key={i} className={`news-line ${n.tone}`}>{n.text}</span>)}
          </button>
          {agents.map((a, i) => {
            const b = boxes[i]!;
            const t = things[i]!;
            return (
              <Fragment key={a.key}>
                <div className={`floor-bubble ${a.status}`} style={{ left: pct(b.x + b.w / 2, W), top: pct(b.y - 58, H) }}>
                  {a.doing.length > 70 ? `${a.doing.slice(0, 68)}…` : a.doing}
                </div>
                <button type="button" className="floor-hit desk" aria-label={`${a.name}: ${a.doing}`} style={{ left: pct(b.x, W), top: pct(b.y - 50, H), width: pct(b.w, W), height: pct(b.h + 50, H) }} onClick={(e) => { e.stopPropagation(); goTo(t); }}>
                  <span className="nameplate">{a.name}</span>
                </button>
              </Fragment>
            );
          })}
          {near && !open ? <div className="floor-hint" style={{ left: pct(me.x, W), top: pct(me.y - 64, H) }}>E to look</div> : null}
        </div>
        <p className="floor-help term-dim">Walk with the arrow keys or WASD (click the room first), or click anywhere to walk there. Press E at a desk, the whiteboard or the news wall, or just click it. Updates every 20 s.</p>
      </div>

      <aside className="floor-panel" aria-live="polite">
        {sel ? <AgentPanel a={sel} f={f} onClose={() => setOpen(null)} />
          : open?.kind === "board" ? <BoardPanel f={f} onClose={() => setOpen(null)} />
          : open?.kind === "news" ? <NewsPanel f={f} onClose={() => setOpen(null)} />
          : (
            <section>
              <h3>The trading floor</h3>
              <p>Every agent of the Trading village has a desk here. The bubble over each one says what it is doing right now, and its screens glow green while it works.</p>
              <ul className="floor-legend">
                <li><span className="dot working" /> working</li><li><span className="dot watching" /> watching trades</li>
                <li><span className="dot waiting" /> waiting for its next run</li><li><span className="dot off" /> off</li>
              </ul>
              <h4>Paper account</h4>
              <p className="big">${f.paperAccount.totalUsd.toLocaleString()} <span className={f.paperAccount.totalR >= 0 ? "up" : "down"}>{f.paperAccount.totalR >= 0 ? "+" : ""}{f.paperAccount.totalR}R</span></p>
              <p className="term-dim">Started at ${f.paperAccount.startUsd.toLocaleString()}, {f.paperAccount.closed} paper trades closed. Simulated: the Town never places orders.</p>
              {f.agents.length > 8 ? <p className="term-dim">{f.agents.length - 8} more agents work from the Live desk tab.</p> : null}
            </section>
          )}
      </aside>
    </div>
  );
}

function Close({ onClose }: { onClose: () => void }) {
  return <button type="button" className="term-btn floor-close" onClick={onClose} aria-label="Close">✕</button>;
}

function AgentPanel({ a, f, onClose }: { a: DeskAgent; f: Floor; onClose: () => void }) {
  const mine = f.activity.filter((e) => e.agent === a.name).slice(0, 6);
  const trades = a.key === "desk" ? f.trades.filter((t) => t.source === "paper").slice(0, 6) : a.key === "lab" ? f.trades.filter((t) => t.source === "bot").slice(0, 6) : [];
  return (
    <section>
      <Close onClose={onClose} />
      <h3>{a.name}</h3>
      <p className="term-dim">{a.kind === "code" ? "Runs on its own" : a.house} · <span className={`state ${a.status}`}>{a.status}</span></p>
      <p className="speech">“{a.doing}”</p>
      {a.last ? <p><b>Last:</b> {a.last.text} <span className="term-dim">· {relTime(a.last.at)}</span></p> : null}
      {a.next ? <p><b>Next run:</b> {relTime(a.next)}</p> : null}
      {mine.length ? <><h4>Recently</h4><ul className="floor-list">{mine.map((e, i) => <li key={i} className={e.tone}><span className="term-dim">{relTime(e.at)}</span> {e.text}</li>)}</ul></> : null}
      {trades.length ? <><h4>{a.key === "desk" ? "Its paper trades" : "Your bots' latest trades"}</h4><ul className="floor-list">{trades.map((t, i) => <li key={i}><span className="term-dim">{relTime(t.at)}</span> {t.asset} <span className={t.side === "long" ? "up" : "down"}>{t.side}</span> {t.open ? <span className="chip warn">open</span> : t.r !== null ? <b className={t.r >= 0 ? "up" : "down"}>{t.r >= 0 ? "+" : ""}{t.r.toFixed(2)}R</b> : null}</li>)}</ul></> : null}
    </section>
  );
}

function BoardPanel({ f, onClose }: { f: Floor; onClose: () => void }) {
  const t = f.tradeOfDay;
  return (
    <section>
      <Close onClose={onClose} />
      <h3>Trade of the Day</h3>
      {t ? (
        <>
          <p className="big">{t.asset} <span className={t.direction === "long" ? "up" : "down"}>{t.direction.toUpperCase()}</span></p>
          <p className="term-dim">{t.indicators}</p>
          {t.plan ? (
            <table className="term-table floor-plan">
              <tbody>
                <tr><th>Entry</th><td>{fmt(t.plan.entry)}</td></tr>
                <tr><th>Stop</th><td className="down">{fmt(t.plan.stop)}</td></tr>
                <tr><th>Target</th><td className="up">{fmt(t.plan.target)}</td></tr>
              </tbody>
            </table>
          ) : <p className="term-dim">No recent candles for this coin yet, so no levels.</p>}
          <p>Why this one: the Lab's best setup ({t.verdict}), {t.expectancy >= 0 ? "+" : ""}{t.expectancy.toFixed(2)}R a trade over {t.trades} of your bots' trades, {Math.round(t.winRate * 100)}% won.</p>
          <p className="term-dim">Levels: entry at the {t.plan?.from ?? "last close"}, stop 1.5 ATR away, target 2R. An idea to look at, not an order: the Town never trades.</p>
        </>
      ) : <p>No setup is good enough yet: the Lab needs one that made money over at least 10 of your bots' trades.</p>}
      <h4>Paper account</h4>
      <p className="big">${f.paperAccount.totalUsd.toLocaleString()} <span className={f.paperAccount.totalR >= 0 ? "up" : "down"}>{f.paperAccount.totalR >= 0 ? "+" : ""}{f.paperAccount.totalR}R</span></p>
    </section>
  );
}

function NewsPanel({ f, onClose }: { f: Floor; onClose: () => void }) {
  return (
    <section>
      <Close onClose={onClose} />
      <h3>News wall</h3>
      <p className="term-dim">Big moves in the markets the agents watch, and the village's big moments.</p>
      <ul className="floor-list">{f.news.map((n, i) => <li key={i} className={n.tone}><span className="term-dim">{relTime(n.at)} · {n.agent}</span><br />{n.text}</li>)}</ul>
      {!f.news.length ? <p className="term-dim">Quiet so far.</p> : null}
    </section>
  );
}

