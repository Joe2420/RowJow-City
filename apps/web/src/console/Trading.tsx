import {
  AreaSeries, CandlestickSeries, ColorType, createChart, createSeriesMarkers, CrosshairMode, LineSeries, LineStyle,
  type IChartApi, type IPriceLine, type ISeriesApi, type ISeriesMarkersPluginApi, type SeriesMarker, type Time, type UTCTimestamp,
} from "lightweight-charts";
import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api, type BtBatch, type BtList, type BtRun, type BtStats, type BtVerdict, type LibStatus, type LibStrategy, type LibraryView, type TradingDesk, type DeskTrade, type VillageBoard } from "../api";
import { useTown } from "../store";
import { activity, equityCurve, fmtPrice, intervalLabel, replayAt, runGroup, type Candle } from "./replay";
import "./trading.css";

/**
 * The Trading village's trading screen. Watch the backtest agent trade a
 * market candle by candle: its open position, its orders, its equity and how
 * it did on data it never saw. Everything is simulated on public candles;
 * nothing here can reach a broker.
 */

const UP = "#26d07c";
const DOWN = "#ff4d6a";
const BLUE = "#4da3ff";
const AMBER = "#f5b942";
const LINE_COLORS = ["#f5b942", "#b28cff", "#4dd8e6", "#ff9f5a"];
const SPEEDS = [1, 4, 16, 64] as const;

const VERDICT: Record<BtVerdict, { label: string; tone: string }> = {
  promising: { label: "Promising", tone: "up" },
  mixed: { label: "Mixed", tone: "warn" },
  overfit: { label: "Overfit", tone: "warn" },
  losing: { label: "Losing", tone: "down" },
  too_few_trades: { label: "Too few trades", tone: "muted" },
};

const sgn = (x: number, d = 2) => `${x >= 0 ? "+" : ""}${x.toFixed(d)}`;
const usd = (x: number) => `${x < 0 ? "-" : ""}$${Math.abs(x).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const tone = (x: number) => (x > 0 ? "up" : x < 0 ? "down" : "");
const pct = (x: number, d = 1) => `${(x * 100).toFixed(d)}%`;

/** Lightweight Charts plots UTC seconds; shift by the browser's offset so the axis reads in local time. */
const shift = () => -new Date().getTimezoneOffset() * 60;
const toTime = (ms: number) => (Math.floor(ms / 1000) + shift()) as UTCTimestamp;
const fmtTime = (ms: number) => new Date(ms).toLocaleString([], { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });

export function Trading() {
  const [tab, setTab] = useState<"desk" | "terminal" | "library" | "village">("desk");
  return (
    <div className="term">
      <div className="term-tabs" role="tablist" aria-label="Trading village">
        <button role="tab" aria-selected={tab === "desk"} onClick={() => setTab("desk")}>Live desk</button>
        <button role="tab" aria-selected={tab === "terminal"} onClick={() => setTab("terminal")}>Backtest terminal</button>
        <button role="tab" aria-selected={tab === "library"} onClick={() => setTab("library")}>Strategy library</button>
        <button role="tab" aria-selected={tab === "village"} onClick={() => setTab("village")}>Village board</button>
        <span className="term-sim">{tab === "desk" ? "READ ONLY · your bots trade in your app · the Town places no orders" : "SIMULATED · public candles · no broker, no orders"}</span>
      </div>
      {tab === "desk" ? <LiveDesk /> : tab === "terminal" ? <Terminal /> : tab === "library" ? <Library /> : <VillageBoardView />}
    </div>
  );
}

function Terminal() {
  const [list, setList] = useState<BtList | null | undefined>(undefined);
  const [batchId, setBatchId] = useState<string | null>(null);
  const [batch, setBatch] = useState<BtBatch | null>(null);
  const [runId, setRunId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const setError = useTown((s) => s.setError);

  const loadList = useCallback(() => api.backtests().then((x) => {
    if (!x || !Array.isArray(x.batches)) { setList(null); return; }
    setList(x);
    setBatchId((cur) => cur ?? x.batches[0]?.id ?? null);
  }, () => setList(null)), []);
  useEffect(() => { void loadList(); const t = setInterval(() => void loadList(), 60_000); return () => clearInterval(t); }, [loadList]);
  useEffect(() => {
    if (!batchId) return;
    let live = true;
    api.backtest(batchId).then((b) => { if (live) { setBatch(b); setRunId(b.runs[0]?.id ?? null); } }, (e) => setError((e as Error).message));
    return () => { live = false; };
  }, [batchId, setError]);

  // Latest batch per market for the watchlist, newest first.
  const markets = useMemo(() => {
    const seen = new Set<string>();
    return (list?.batches ?? []).filter((b) => { const k = `${b.symbol}|${b.interval_min}`; if (seen.has(k)) return false; seen.add(k); return true; });
  }, [list]);

  if (list === undefined) return <p className="term-empty">Loading the trading screen…</p>;
  if (list === null) return <p className="term-empty">The trading screen is not available yet. Update the Town (migration 0048).</p>;

  const runAgent = async () => {
    setBusy(true);
    try { const r = await api.runBacktestAgent(); if (r.failed.length) setError(`Some markets failed: ${r.failed.join("; ")}`); await loadList(); if (r.batches[0]) setBatchId(r.batches[0].batchId); }
    catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  };
  const run = batch?.runs.find((r) => r.id === runId) ?? batch?.runs[0] ?? null;

  return (
    <div className="term-grid">
      <aside className="term-watch" aria-label="Markets the agent tested">
        <header>
          <h2>Backtest agent</h2>
          <p className="term-dim">{list.everyHours ? `Tests the Lab's coins every ${list.everyHours}h` : "Automatic runs are off; runs when you ask"} on {list.agent.bars} candles, no model calls.</p>
          <button className="term-btn primary" disabled={busy || !list.enabled} onClick={() => void runAgent()}>{busy ? "Testing…" : "Run the agent now"}</button>
          {!list.enabled ? <p className="term-dim">Market data is off (PAPER=off).</p> : null}
        </header>
        <ul>
          {markets.map((b) => {
            const best = b.runs[0];
            return (
              <li key={b.id}>
                <button aria-pressed={b.id === batchId} onClick={() => setBatchId(b.id)}>
                  <span className="sym">{b.symbol}<small>{intervalLabel(b.interval_min)}</small></span>
                  {best ? <span className={`chip ${VERDICT[best.verdict].tone}`}>{VERDICT[best.verdict].label}</span> : null}
                  {best ? <span className="watch-line"><span>{best.name}</span><b className={tone(best.outOfSample.netR)}>{sgn(best.outOfSample.netR, 1)}R</b></span> : null}
                  <span className="term-dim">{fmtTime(new Date(b.created_at).getTime())}{b.source === "owner" ? " · by you" : ""}</span>
                </button>
              </li>
            );
          })}
        </ul>
        {!markets.length ? <p className="term-dim pad">No backtests yet. The agent starts a few minutes after the Town starts, or run it now.</p> : null}
        <MarketForm disabled={busy || !list.enabled} onRun={async (s, i) => {
          setBusy(true);
          try { const r = await api.runBacktest(s, i); await loadList(); setBatchId(r.batchId); } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
        }} />
      </aside>
      {batch && run ? <Session key={`${batch.id}:${run.id}`} batch={batch} run={run} onRun={setRunId} /> : (
        <section className="term-main term-empty">{markets.length ? "Loading the market…" : "Pick a market, or run the agent."}</section>
      )}
    </div>
  );
}

function MarketForm({ disabled, onRun }: { disabled: boolean; onRun: (symbol: string, intervalMin: number) => void }) {
  const [symbol, setSymbol] = useState("BTCUSDT");
  const [interval, setInterval] = useState(15);
  return (
    <form className="term-form" onSubmit={(e) => { e.preventDefault(); onRun(symbol.trim().toUpperCase(), interval); }}>
      <label>Test another market
        <span className="row">
          <input value={symbol} onChange={(e) => setSymbol(e.target.value)} aria-label="Pair, e.g. BTCUSDT" maxLength={30} />
          <select value={interval} onChange={(e) => setInterval(Number(e.target.value))} aria-label="Candle length">
            {[5, 15, 30, 60, 240].map((m) => <option key={m} value={m}>{intervalLabel(m)}</option>)}
          </select>
        </span>
      </label>
      <button className="term-btn" disabled={disabled}>Backtest it</button>
    </form>
  );
}

/** One strategy on one market: chart, replay, position, orders and results. */
function Session({ batch, run, onRun }: { batch: BtBatch; run: BtRun; onRun: (id: string) => void }) {
  const candles = batch.candles as Candle[];
  const last = candles.length - 1;
  const split = Math.floor(candles.length * 0.7);
  const [cursor, setCursor] = useState(last);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState<(typeof SPEEDS)[number]>(4);
  const [bottom, setBottom] = useState<"trades" | "log" | "params">("trades");
  const equity = useMemo(() => equityCurve(run.trades, run.equity, candles), [run, candles]);
  const state = useMemo(() => replayAt(run.trades, equity, candles, cursor), [run, equity, candles, cursor]);
  const group = runGroup(run.strategy);

  useEffect(() => {
    if (!playing) return;
    const t = setInterval(() => setCursor((c) => { if (c >= last) { setPlaying(false); return last; } return Math.min(last, c + speed); }), 80);
    return () => clearInterval(t);
  }, [playing, speed, last]);

  const now = candles[state.cursor]!;
  const o = state.open;
  return (
    <>
      <section className="term-main">
        <div className="term-bar">
          <div className="term-title">
            <h2>{batch.symbol} <small>{intervalLabel(batch.interval_min)} · Bybit perpetual</small></h2>
            <span className="term-quote">
              <b>{fmtPrice(now[4])}</b>
              <span className={tone(now[4] - now[1])}>{sgn(((now[4] - now[1]) / now[1]) * 100)}%</span>
              <span className="term-dim">O {fmtPrice(now[1])} H {fmtPrice(now[2])} L {fmtPrice(now[3])}</span>
            </span>
          </div>
          <StrategyPicker runs={batch.runs} run={run} onRun={onRun} />
        </div>
        <Chart candles={candles} run={run} equity={equity} cursor={state.cursor} split={split} openTrade={o?.trade ?? null} />
        <div className="term-replay" aria-label="Replay">
          <button className="term-btn" onClick={() => { setCursor(Math.max(1, split - 200)); setPlaying(true); }} title="Replay from shortly before the unseen part">⟲ Replay</button>
          <button className="term-btn primary" onClick={() => { if (cursor >= last) setCursor(0); setPlaying((p) => !p); }}>{playing ? "❚❚ Pause" : "▶ Play"}</button>
          <button className="term-btn" onClick={() => { setPlaying(false); setCursor((c) => Math.max(0, c - 1)); }} aria-label="One candle back">◀</button>
          <button className="term-btn" onClick={() => { setPlaying(false); setCursor((c) => Math.min(last, c + 1)); }} aria-label="One candle forward">▶|</button>
          <span className="term-speed" role="group" aria-label="Speed">
            {SPEEDS.map((s) => <button key={s} aria-pressed={s === speed} onClick={() => setSpeed(s)}>{s}×</button>)}
          </span>
          <input type="range" min={0} max={last} value={state.cursor} onChange={(e) => { setPlaying(false); setCursor(Number(e.target.value)); }} aria-label="Replay position" />
          <span className="term-dim mono">{fmtTime(now[0])}</span>
          <button className="term-btn" onClick={() => { setPlaying(false); setCursor(last); }}>Live end</button>
        </div>
        <div className="term-bottom">
          <div className="term-tabs small" role="tablist">
            <button role="tab" aria-selected={bottom === "trades"} onClick={() => setBottom("trades")}>Trades ({state.closed.length + (o ? 1 : 0)})</button>
            <button role="tab" aria-selected={bottom === "log"} onClick={() => setBottom("log")}>Order log</button>
            <button role="tab" aria-selected={bottom === "params"} onClick={() => setBottom("params")}>{group === "standard" ? "How it chose" : "Rules"}</button>
          </div>
          {bottom === "trades" ? <TradeTable run={run} state={state} onJump={(bar) => { setPlaying(false); setCursor(bar); }} /> :
            bottom === "log" ? <OrderLog run={run} cursor={state.cursor} onJump={(bar) => { setPlaying(false); setCursor(bar); }} /> :
              <ParamsView run={run} batch={batch} />}
        </div>
      </section>
      <aside className="term-side" aria-label="Position and results">
        <section className="term-card">
          <h3>Position</h3>
          {o ? (
            <>
              <p className="pos-head"><span className={`side ${o.trade.side}`}>{o.trade.side === "long" ? "LONG" : "SHORT"}</span> <b>{fmtPrice(o.trade.qty)}</b> {batch.symbol.replace(/USD[TC]$/, "")} <span className="term-dim">#{o.trade.n}</span></p>
              <dl className="kv">
                <dt>Entry</dt><dd>{fmtPrice(o.trade.entry)}</dd>
                <dt>Mark</dt><dd>{fmtPrice(now[4])}</dd>
                <dt>Stop</dt><dd className="down">{fmtPrice(o.trade.stop)}</dd>
                <dt>Target</dt><dd className="up">{fmtPrice(o.trade.target)}</dd>
                <dt>Unrealised</dt><dd className={tone(o.r)}>{sgn(o.r)}R · {usd(o.usd)}</dd>
                <dt>Risk (1R)</dt><dd>{usd(o.trade.riskUsd)}</dd>
                <dt>Held</dt><dd>{o.barsHeld} candles</dd>
                <dt>Worst / best</dt><dd><span className="down">{sgn(o.maeR)}R</span> / <span className="up">{sgn(o.mfeR)}R</span></dd>
              </dl>
              <RangeBar entry={o.trade.entry} stop={o.trade.stop} target={o.trade.target} mark={now[4]} />
            </>
          ) : <p className="term-dim">Flat. Waiting for a signal{state.cursor >= last ? " (end of the test)" : ""}.</p>}
        </section>
        <section className="term-card">
          <h3>Account <span className="term-dim">paper, starts at $10,000</span></h3>
          <dl className="kv big">
            <dt>Equity</dt><dd className={tone(state.equity - 10_000)}>{usd(state.equity)}</dd>
            <dt>Return</dt><dd className={tone(state.equity - 10_000)}>{sgn(((state.equity - 10_000) / 10_000) * 100)}%</dd>
            <dt>Closed</dt><dd>{state.closed.length} · {pct(state.winRate, 0)} won</dd>
            <dt>Net</dt><dd className={tone(state.netR)}>{sgn(state.netR)}R</dd>
            <dt>Drawdown</dt><dd className={state.drawdownPct > 0.05 ? "down" : ""}>{state.drawdownPct.toFixed(2)}%</dd>
          </dl>
        </section>
        <section className="term-card">
          <h3>Verdict <span className={`chip ${VERDICT[run.verdict].tone}`}>{VERDICT[run.verdict].label}</span></h3>
          <p className="term-text">{run.reason}</p>
          <StatsTable ins={run.inSample} oos={run.outOfSample} all={run.stats} />
          <p className="term-dim">{group === "standard"
            ? "Parameters picked on the first 70% of the candles only, then judged on the last 30% (shaded on the chart)."
            : group === "yours"
              ? "Your indicator's rules from the journal app, replayed by the Town with limit entries, its stop, trail and partials. Learned = first 70%, unseen = last 30%."
              : "A fixed recipe from the strategy library: the same settings on both parts, nothing tuned. Learned = first 70%, unseen = last 30%."} Fees and slippage on every fill; when a candle touches both stop and target, the stop counts.</p>
        </section>
      </aside>
    </>
  );
}

const GROUPS: Array<[ReturnType<typeof runGroup>, string]> = [["yours", "Your indicators"], ["library", "Strategy library"], ["standard", "Standard strategies (tuned)"]];

/** Every strategy tested on this market, grouped, best first within each group. */
function StrategyPicker({ runs, run, onRun }: { runs: BtRun[]; run: BtRun; onRun: (id: string) => void }) {
  return (
    <label className="term-pick">
      <span className="sr-only">Strategy</span>
      <select value={run.id} onChange={(e) => onRun(e.target.value)} aria-label="Strategy">
        {GROUPS.map(([g, label]) => {
          const rs = runs.filter((r) => runGroup(r.strategy) === g);
          return rs.length ? (
            <optgroup key={g} label={`${label} (${rs.length})`}>
              {rs.map((r) => <option key={r.id} value={r.id}>{r.name} · {VERDICT[r.verdict].label} · {sgn(r.outOfSample.netR, 1)}R unseen</option>)}
            </optgroup>
          ) : null;
        })}
      </select>
      <span className={`chip ${VERDICT[run.verdict].tone}`}>{VERDICT[run.verdict].label}</span>
      <span className="term-dim">{runs.length} strategies on this market</span>
    </label>
  );
}

function RangeBar({ entry, stop, target, mark }: { entry: number; stop: number; target: number; mark: number }) {
  const lo = Math.min(stop, target);
  const hi = Math.max(stop, target);
  const at = (x: number) => Math.max(0, Math.min(100, ((x - lo) / (hi - lo)) * 100));
  const e = at(entry);
  const stopLeft = stop < target;
  return (
    <div className="range" aria-label="Where the price sits between stop and target">
      <div className="range-track">
        <span className={stopLeft ? "range-loss" : "range-win"} style={{ left: 0, width: `${e}%` }} />
        <span className={stopLeft ? "range-win" : "range-loss"} style={{ left: `${e}%`, width: `${100 - e}%` }} />
        <span className="range-entry" style={{ left: `${e}%` }} />
        <span className="range-mark" style={{ left: `${at(mark)}%` }} />
      </div>
      <div className="range-labels"><span>{stopLeft ? "stop" : "target"}</span><span>{stopLeft ? "target" : "stop"}</span></div>
    </div>
  );
}

function StatsTable({ ins, oos, all }: { ins: BtStats; oos: BtStats; all: BtStats }) {
  const rows: Array<[string, (s: BtStats) => string, (s: BtStats) => number]> = [
    ["Trades", (s) => String(s.trades), () => 0],
    ["Win rate", (s) => pct(s.winRate, 0), () => 0],
    ["Net R", (s) => sgn(s.netR, 1), (s) => s.netR],
    ["Avg R", (s) => sgn(s.avgR), (s) => s.avgR],
    ["Profit factor", (s) => (s.profitFactor === null ? "∞" : s.profitFactor.toFixed(2)), (s) => (s.profitFactor ?? 2) - 1],
    ["Return", (s) => `${sgn(s.returnPct, 1)}%`, (s) => s.returnPct],
    ["Max drawdown", (s) => `${s.maxDrawdownPct.toFixed(1)}%`, () => 0],
    ["Sharpe", (s) => (s.sharpe === null ? "—" : s.sharpe.toFixed(2)), (s) => s.sharpe ?? 0],
    ["Fees", (s) => usd(s.feesUsd), () => 0],
  ];
  return (
    <table className="term-table stats">
      <colgroup><col className="lbl" /><col /><col /><col /></colgroup>
      <thead><tr><th scope="col"><span className="sr-only">Measure</span></th><th scope="col">Learned</th><th scope="col">Unseen</th><th scope="col">All</th></tr></thead>
      <tbody>
        {rows.map(([name, f, t]) => (
          <tr key={name}><td className="lbl">{name}</td><td className={tone(t(ins))}>{f(ins)}</td><td className={`hl ${tone(t(oos))}`}>{f(oos)}</td><td className={tone(t(all))}>{f(all)}</td></tr>
        ))}
      </tbody>
    </table>
  );
}

function TradeTable({ run, state, onJump }: { run: BtRun; state: ReturnType<typeof replayAt>; onJump: (bar: number) => void }) {
  const rows = [...(state.open ? [state.open.trade] : []), ...state.closed];
  if (!rows.length) return <p className="term-dim pad">No trades yet at this point of the replay.</p>;
  return (
    <div className="term-scroll">
      <table className="term-table">
        <thead><tr><th>#</th><th>Side</th><th>Opened</th><th className="num">Entry</th><th className="num">Stop</th><th className="num">Target</th><th className="num">Exit</th><th>How</th><th className="num">Candles</th><th className="num">Result</th><th className="num">P&amp;L</th><th /></tr></thead>
        <tbody>
          {rows.map((t) => {
            const isOpen = state.open?.trade.n === t.n;
            const r = isOpen ? state.open!.r : t.r;
            return (
              <tr key={t.n} className={isOpen ? "live" : ""} onClick={() => onJump(t.entryBar)} title="Jump to this trade">
                <td>{t.n}</td>
                <td><span className={`side ${t.side}`}>{t.side === "long" ? "LONG" : "SHORT"}</span></td>
                <td className="mono">{fmtTime(t.entryT)}</td>
                <td className="num">{fmtPrice(t.entry)}</td><td className="num">{fmtPrice(t.stop)}</td><td className="num">{fmtPrice(t.target)}</td>
                <td className="num">{isOpen ? "open" : fmtPrice(t.exit)}</td>
                <td>{isOpen ? "running" : t.reason === "end" ? "test ended" : t.reason}</td>
                <td className="num">{isOpen ? state.open!.barsHeld : t.bars}</td>
                <td className={`num ${tone(r)}`}>{sgn(r)}R</td>
                <td className={`num ${tone(r)}`}>{isOpen ? usd(state.open!.usd) : usd(t.pnlUsd)}</td>
                <td>{t.oos ? <span className="chip muted" title="Opened on candles the agent never learned from">unseen</span> : null}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <p className="term-dim pad">{run.trades.length} trades over the whole test. Click a row to jump to it.</p>
    </div>
  );
}

function OrderLog({ run, cursor, onJump }: { run: BtRun; cursor: number; onJump: (bar: number) => void }) {
  const lines = activity(run.trades, cursor, fmtPrice).slice(0, 200);
  if (!lines.length) return <p className="term-dim pad">No orders yet at this point of the replay.</p>;
  return (
    <ol className="term-log term-scroll">
      {lines.map((l, i) => (
        <li key={`${l.bar}-${l.kind}-${i}`} className={l.tone} onClick={() => onJump(l.bar)}>
          <span className="mono term-dim">{fmtTime(l.t)}</span> <span className={`tag ${l.kind}`}>{l.kind === "open" ? "FILL" : "EXIT"}</span> {l.text}
        </li>
      ))}
    </ol>
  );
}

function ParamsView({ run, batch }: { run: BtRun; batch: BtBatch }) {
  const group = runGroup(run.strategy);
  if (group !== "standard") {
    const p = run.params as { entry?: { id: string; p: Record<string, number> }; filter?: { id: string; p: Record<string, number> } | null; stop?: number; rr?: number; maxBars?: number; indicator?: string; coin?: string };
    return (
      <div className="term-scroll pad">
        <p className="term-text"><b>{run.name}:</b> {run.description}</p>
        <p className="term-dim">Why this market: {batch.reason}</p>
        {p.entry ? (
          <dl className="kv recipe">
            <dt>Entry</dt><dd>{p.entry.id} ({Object.entries(p.entry.p).map(([k, v]) => `${k} ${v}`).join(", ")})</dd>
            <dt>Filter</dt><dd>{p.filter ? `${p.filter.id} (${Object.entries(p.filter.p).map(([k, v]) => `${k} ${v}`).join(", ")})` : "none"}</dd>
            <dt>Stop</dt><dd>{p.stop} ATR</dd><dt>Target</dt><dd>{p.rr}R</dd><dt>Time limit</dt><dd>{p.maxBars} candles</dd>
          </dl>
        ) : null}
        <p className="term-text">{run.reason}</p>
        <p className="term-dim">{group === "yours" ? "The journal app sends the names and settings of your conditions, not its code, so this is the Town's reading of them. The library tab shows how many of your bots' real entries the copy finds." : "Nothing is tuned for this market: if a recipe only works with hand-picked settings, it fails here."}</p>
      </div>
    );
  }
  const keys = Object.keys(run.params);
  return (
    <div className="term-scroll pad">
      <p className="term-text"><b>{run.name}:</b> {run.description}</p>
      <p className="term-dim">Why this market: {batch.reason}</p>
      <table className="term-table">
        <thead><tr>{keys.map((k) => <th key={k}>{k}</th>)}<th className="num">Trades</th><th className="num">Net R (learning part)</th><th /></tr></thead>
        <tbody>
          {run.tried.map((t, i) => {
            const picked = keys.every((k) => t.params[k] === run.params[k]);
            return (
              <tr key={i} className={picked ? "live" : ""}>
                {keys.map((k) => <td key={k}>{t.params[k]}</td>)}
                <td className="num">{t.trades}</td><td className={`num ${tone(t.netR)}`}>{sgn(t.netR, 1)}</td><td>{picked ? <span className="chip up">picked</span> : null}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

/** Candles, the strategy's lines, every fill, the open position's levels and the equity curve, up to the replay cursor. */
function Chart({ candles, run, equity, cursor, split, openTrade }: { candles: Candle[]; run: BtRun; equity: number[]; cursor: number; split: number; openTrade: BtRun["trades"][number] | null }) {
  const box = useRef<HTMLDivElement>(null);
  const refs = useRef<{
    chart: IChartApi; price: ISeriesApi<"Candlestick">; equity: ISeriesApi<"Area">; oos: ISeriesApi<"Area">;
    lines: Array<{ name: string; s: ISeriesApi<"Line"> }>; markers: ISeriesMarkersPluginApi<Time>; levels: IPriceLine[]; fitted: boolean;
  } | null>(null);
  const times = useMemo(() => candles.map((k) => toTime(k[0])), [candles]);

  useEffect(() => {
    const el = box.current;
    if (!el || typeof window.matchMedia !== "function") return;
    const decimals = Math.max(2, Math.min(8, Math.ceil(-Math.log10(candles[0]?.[4] || 1)) + 4));
    const chart = createChart(el, {
      autoSize: true,
      layout: { background: { type: ColorType.Solid, color: "#0b0f17" }, textColor: "#8b95a7", fontFamily: "Inter, system-ui, sans-serif", fontSize: 11, attributionLogo: true, panes: { separatorColor: "#1c2433" } },
      grid: { vertLines: { color: "#121a26" }, horzLines: { color: "#121a26" } },
      crosshair: { mode: CrosshairMode.Normal },
      timeScale: { timeVisible: true, secondsVisible: false, borderColor: "#1c2433", rightOffset: 6 },
      rightPriceScale: { borderColor: "#1c2433" },
    });
    const price = chart.addSeries(CandlestickSeries, {
      upColor: UP, downColor: DOWN, borderVisible: false, wickUpColor: UP, wickDownColor: DOWN,
      priceFormat: { type: "price", precision: decimals, minMove: 10 ** -decimals },
    });
    // The unseen part of the window, shaded behind the candles.
    const oos = chart.addSeries(AreaSeries, { priceScaleId: "oos", lineVisible: false, topColor: "rgba(77,163,255,0.07)", bottomColor: "rgba(77,163,255,0.07)", lastValueVisible: false, priceLineVisible: false, crosshairMarkerVisible: false });
    chart.priceScale("oos").applyOptions({ visible: false, scaleMargins: { top: 0, bottom: 0 } });
    const lines = Object.keys(run.overlays).filter((n) => n !== "RSI").map((name, i) => ({
      name, s: chart.addSeries(LineSeries, { color: LINE_COLORS[i % LINE_COLORS.length], lineWidth: 1, priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false, title: name }),
    }));
    const equity = chart.addSeries(AreaSeries, {
      lineColor: BLUE, topColor: "rgba(77,163,255,0.28)", bottomColor: "rgba(77,163,255,0.02)", lineWidth: 2,
      priceFormat: { type: "price", precision: 0, minMove: 1 }, title: "equity",
    }, 1);
    chart.panes()[1]?.setHeight(130);
    refs.current = { chart, price, equity, oos, lines, markers: createSeriesMarkers(price, []), levels: [], fitted: false };
    return () => { refs.current = null; chart.remove(); };
  }, [candles, run]);

  // Everything up to the cursor.
  useEffect(() => {
    const r = refs.current;
    if (!r) return;
    const n = cursor + 1;
    r.price.setData(candles.slice(0, n).map((k, i) => ({ time: times[i]!, open: k[1], high: k[2], low: k[3], close: k[4] })));
    r.oos.setData(times.slice(split, n).map((time) => ({ time, value: 1 })));
    for (const { name, s } of r.lines) {
      const v = run.overlays[name]!;
      s.setData(times.slice(0, n).map((time, i) => (v[i] == null ? { time } : { time, value: v[i]! })));
    }
    r.equity.setData(times.slice(0, n).map((time, i) => ({ time, value: equity[i] ?? 10_000 })));
    const marks: SeriesMarker<Time>[] = [];
    for (const t of run.trades) {
      if (t.entryBar < n) marks.push({ time: times[t.entryBar]!, position: t.side === "long" ? "belowBar" : "aboveBar", shape: t.side === "long" ? "arrowUp" : "arrowDown", color: t.side === "long" ? UP : DOWN });
      if (t.exitBar < n) marks.push({ time: times[t.exitBar]!, position: t.side === "long" ? "aboveBar" : "belowBar", shape: "circle", color: t.r > 0 ? UP : AMBER, text: `${t.r >= 0 ? "+" : ""}${t.r.toFixed(1)}R` });
    }
    r.markers.setMarkers(marks.sort((a, b) => (a.time as number) - (b.time as number)));
    // At the end show the whole test; during a replay follow the cursor like a live chart.
    if (n >= candles.length) { if (!r.fitted) { r.chart.timeScale().fitContent(); r.fitted = true; } }
    else { r.chart.timeScale().setVisibleLogicalRange({ from: n - 160, to: n + 8 }); r.fitted = false; }
  }, [cursor, candles, times, run, equity, split]);

  // The open position's entry, stop and target across the chart.
  useEffect(() => {
    const r = refs.current;
    if (!r) return;
    for (const l of r.levels) r.price.removePriceLine(l);
    r.levels = openTrade ? [
      r.price.createPriceLine({ price: openTrade.target, color: UP, title: "target", lineWidth: 1, lineStyle: LineStyle.Dashed, axisLabelVisible: true }),
      r.price.createPriceLine({ price: openTrade.entry, color: BLUE, title: `${openTrade.side} #${openTrade.n}`, lineWidth: 1, lineStyle: LineStyle.Solid, axisLabelVisible: true }),
      r.price.createPriceLine({ price: openTrade.stop, color: DOWN, title: "stop", lineWidth: 1, lineStyle: LineStyle.Dashed, axisLabelVisible: true }),
    ] : [];
  }, [openTrade, candles, run]);

  return (
    <figure className="term-chart" aria-label="Price chart with the agent's trades">
      <div ref={box} className="term-chart-box" />
      <figcaption className="term-legend">
        {Object.keys(run.overlays).filter((n) => n !== "RSI").map((n, i) => <span key={n}><i style={{ background: LINE_COLORS[i % LINE_COLORS.length] }} />{n}</span>)}
        <span><i style={{ background: "rgba(77,163,255,0.35)" }} />unseen part</span>
        <span><i style={{ background: BLUE }} />equity</span>
        <span className="term-dim">Chart by <a href="https://www.tradingview.com/" target="_blank" rel="noreferrer">TradingView</a></span>
      </figcaption>
    </figure>
  );
}

const STATUS: Record<LibStatus, { label: string; tone: string }> = {
  approved: { label: "Approved", tone: "up" },
  testing: { label: "Testing", tone: "muted" },
  rejected: { label: "Rejected", tone: "down" },
  retired: { label: "Retired", tone: "warn" },
};
const YOURS: Record<LibStatus, { label: string; tone: string }> = {
  approved: { label: "Worth including", tone: "up" },
  testing: { label: "Undecided", tone: "muted" },
  rejected: { label: "Not worth it", tone: "down" },
  retired: { label: "Stopped working", tone: "warn" },
};
const ORIGIN: Record<string, string> = { catalog: "classic", generated: "invented", mutation: "variation", joe: "yours", builtin: "built in" };

/** Every strategy the agent has tried: approved, still testing, rejected, and your own indicators. */
function Library() {
  const [v, setV] = useState<LibraryView | null | undefined>(undefined);
  const [open, setOpen] = useState<string | null>(null);
  const [showRejected, setShowRejected] = useState(false);
  useEffect(() => {
    const load = () => api.strategyLibrary().then((x) => setV(x && Array.isArray(x.strategies) ? x : null), () => setV(null));
    void load();
    const t = setInterval(load, 60_000);
    return () => clearInterval(t);
  }, []);
  if (v === undefined) return <p className="term-empty">Loading the strategy library…</p>;
  if (!v) return <p className="term-empty">The strategy library is not available yet. Update the Town (migration 0049).</p>;
  const yours = v.strategies.filter((x) => x.kind === "indicator");
  const recipes = v.strategies.filter((x) => x.kind === "recipe");
  const byStatus = (st: LibStatus[]) => recipes.filter((x) => st.includes(x.status)).sort((a, b) => (b.evidence?.selection?.unseenR ?? 0) - (a.evidence?.selection?.unseenR ?? 0));
  return (
    <div className="lib">
      <header className="lib-head">
        <div>
          <h2>Strategy library</h2>
          <p className="term-dim">Each pass the agent re-checks every approved strategy on fresh candles, keeps testing the undecided ones, and adds {v.catalogSize ? "new candidates: classic strategies from trading books, variations of the best ones, and new combinations it invents" : "new candidates"}. Approved means it made money on candles it never saw, on most markets, and again on hold-out coins nothing was picked on. It stays approved only while it keeps working. {v.lastPass ? `Last pass ${fmtTime(new Date(v.lastPass).getTime())}.` : "No pass yet."}</p>
        </div>
        <div className="lib-counts">
          {(["approved", "testing", "rejected", "retired"] as LibStatus[]).map((st) => <span key={st} className={`chip ${STATUS[st].tone}`}>{v.counts[st]} {STATUS[st].label.toLowerCase()}</span>)}
        </div>
      </header>
      <LibTable title="Your indicators" hint="Replayed from the rules your journal app sends. A verdict only counts when the copy finds most of your bots' real entries." rows={yours} labels={YOURS} open={open} onOpen={setOpen} />
      <LibTable title="Approved" hint="In use: tested again every pass." rows={byStatus(["approved"])} labels={STATUS} open={open} onOpen={setOpen} />
      <LibTable title="Testing" hint="Not enough evidence yet. Decided within 3 passes." rows={byStatus(["testing"])} labels={STATUS} open={open} onOpen={setOpen} />
      <section className="lib-sec">
        <button className="term-btn" onClick={() => setShowRejected((x) => !x)}>{showRejected ? "Hide" : "Show"} rejected and retired ({v.counts.rejected + v.counts.retired - yours.filter((x) => x.status === "rejected" || x.status === "retired").length})</button>
        {showRejected ? <LibTable title="Rejected and retired" hint="Kept with the reason, so the agent never tries the same recipe twice." rows={byStatus(["rejected", "retired"])} labels={STATUS} open={open} onOpen={setOpen} /> : null}
      </section>
    </div>
  );
}

function LibTable({ title, hint, rows, labels, open, onOpen }: { title: string; hint: string; rows: LibStrategy[]; labels: Record<LibStatus, { label: string; tone: string }>; open: string | null; onOpen: (k: string | null) => void }) {
  return (
    <section className="lib-sec">
      <h3>{title} <span className="term-dim">{rows.length}</span></h3>
      <p className="term-dim">{hint}</p>
      {!rows.length ? <p className="term-dim pad">Nothing here yet.</p> : (
        <div className="term-scroll">
          <table className="term-table lib-table">
            <thead><tr><th>Strategy</th><th>From</th><th>Status</th><th className="num">Learned</th><th className="num">Unseen</th><th className="num">PF</th><th className="num">Markets</th><th className="num">Hold-out</th><th className="num">Copy match</th><th className="num" title="What your bots really made on the same coins">Bots (real)</th><th className="num">Checks</th></tr></thead>
            <tbody>
              {rows.map((x) => {
                const sel = x.evidence?.selection;
                const hold = x.evidence?.holdout;
                const m = x.evidence?.match;
                const isOpen = open === x.key;
                return (
                  <Fragment key={x.key}>
                    <tr className={isOpen ? "live" : ""} onClick={() => onOpen(isOpen ? null : x.key)} title="Show why">
                      <td><b>{x.name}</b></td>
                      <td className="term-dim">{ORIGIN[x.origin] ?? x.origin}</td>
                      <td><span className={`chip ${labels[x.status].tone}`}>{labels[x.status].label}</span></td>
                      <td className={`num ${tone(sel?.learnR ?? 0)}`}>{sel ? `${sgn(sel.learnR, 1)}R · ${sel.learnTrades}` : "—"}</td>
                      <td className={`num ${tone(sel?.unseenR ?? 0)}`}>{sel ? `${sgn(sel.unseenR, 1)}R · ${sel.unseenTrades}` : "—"}</td>
                      <td className="num">{sel ? (sel.unseenPf === null ? "∞" : sel.unseenPf.toFixed(2)) : "—"}</td>
                      <td className="num">{sel ? `${sel.profitableMarkets}/${sel.markets}` : "—"}</td>
                      <td className={`num ${tone(hold ? hold.learnR + hold.unseenR : 0)}`}>{hold ? `${sgn(hold.learnR + hold.unseenR, 1)}R` : "—"}</td>
                      <td className="num" title="Real bot entries the copy also found, and how many trades the copy takes per real one over the same days">{m ? (m.rate === null ? "no entries" : `${m.matched}/${m.real}${m.copyInSpan && m.real ? ` · ${(m.copyInSpan / m.real).toFixed(1)}×` : ""}`) : "—"}</td>
                      <td className={`num ${tone(x.evidence?.real?.netR ?? 0)}`}>{x.evidence?.real?.trades ? `${sgn(x.evidence.real.netR, 1)}R · ${x.evidence.real.trades}` : "—"}</td>
                      <td className="num">{x.checks}</td>
                    </tr>
                    {isOpen ? (
                      <tr className="lib-why"><td colSpan={11}>
                        <p className="term-text">{x.reason ?? "Not checked yet."}</p>
                        <p className="term-dim">{x.description}</p>
                        {x.source ? <p className="term-dim">Source: {x.source}</p> : null}
                        {x.evidence?.untested?.length ? <p className="term-dim">Could not test: {x.evidence.untested.join(", ")}.</p> : null}
                        {x.evidence?.markets?.length ? (
                          <table className="term-table">
                            <thead><tr><th>Market</th><th className="num">Learned</th><th className="num">Unseen</th><th className="num">PF</th>{x.kind === "indicator" ? <><th className="num">Real entries found</th><th className="num">Bots (real)</th></> : null}</tr></thead>
                            <tbody>
                              {x.evidence.markets.map((mk) => (
                                <tr key={`${mk.symbol}-${mk.intervalMin}`}>
                                  <td>{mk.symbol} {intervalLabel(mk.intervalMin)}</td>
                                  <td className={`num ${tone(mk.learn.netR)}`}>{sgn(mk.learn.netR, 1)}R · {mk.learn.trades}</td>
                                  <td className={`num ${tone(mk.unseen.netR)}`}>{sgn(mk.unseen.netR, 1)}R · {mk.unseen.trades}</td>
                                  <td className="num">{mk.unseen.profitFactor === null ? "∞" : mk.unseen.profitFactor.toFixed(2)}</td>
                                  {x.kind === "indicator" ? <>
                                    <td className="num">{mk.match ? `${mk.match.matched} of ${mk.match.real}` : "—"}</td>
                                    <td className={`num ${tone(mk.real?.netR ?? 0)}`}>{mk.real?.trades ? `${sgn(mk.real.netR, 1)}R · ${mk.real.trades}` : "—"}</td>
                                  </> : null}
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        ) : null}
                        <p className="term-dim">{x.status === "approved" && x.since ? `Approved since ${fmtTime(new Date(x.since).getTime())}. ` : ""}Open the backtest terminal to watch it trade each market.</p>
                      </td></tr>
                    ) : null}
                  </Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

/** The village board: every house, what it's doing, and what it hands to the next. */
export function VillageBoardView() {
  const [v, setV] = useState<VillageBoard | null | undefined>(undefined);
  useEffect(() => {
    const load = () => api.village().then((b) => setV(b && Array.isArray(b.houses) ? b : null), () => setV(null));
    void load();
    const t = setInterval(load, 30_000);
    return () => clearInterval(t);
  }, []);
  if (v === undefined) return <p className="term-empty">Loading the village…</p>;
  if (!v) return <p className="term-empty">The village board is not available yet.</p>;
  return (
    <div className="village-board">
      <div className="houses">
        {v.houses.map((h) => (
          <section key={h.name} className={`house-card ${h.status}`}>
            <header><span className={`dot ${h.status}`} aria-hidden /> <h3>{h.name}</h3> <span className="term-dim">{h.status}</span></header>
            <p className="headline">{h.headline}</p>
            <ul>{h.lines.map((l, i) => <li key={i}>{l}</li>)}</ul>
          </section>
        ))}
      </div>
      <section className="flow">
        <h3>How the work flows</h3>
        <ol>
          {v.flow.map((f, i) => <li key={i}><b>{f.from}</b> <span className="arrow">→</span> <b>{f.to}</b><span className="term-dim">: {f.what}</span></li>)}
        </ol>
      </section>
    </div>
  );
}

/** "now", "4 min ago", "3 h ago", "2 d ago"; or "in 40 min" for a time ahead. */
export function relTime(at: string, now = Date.now()): string {
  const m = Math.round((new Date(at).getTime() - now) / 60_000);
  const a = Math.abs(m);
  const t = a < 1 ? "" : a < 60 ? `${a} min` : a < 48 * 60 ? `${Math.round(a / 60)} h` : `${Math.round(a / 1440)} d`;
  if (!t) return "now";
  return m > 0 ? `in ${t}` : `${t} ago`;
}

const DESK_STATUS: Record<TradingDesk["agents"][number]["status"], string> = { working: "working", watching: "watching", waiting: "waiting", idle: "idle", off: "off" };

/** The live desk: every village agent and what it is doing, beside one trade log and the activity feed. */
export function LiveDesk() {
  const [d, setD] = useState<TradingDesk | null | undefined>(undefined);
  const [filter, setFilter] = useState<"all" | DeskTrade["source"]>("all");
  const [, tick] = useState(0);
  useEffect(() => {
    const load = () => api.tradingDesk().then((x) => setD(x && Array.isArray(x.agents) ? x : null), () => setD(null));
    void load();
    const t = setInterval(load, 20_000);
    const clock = setInterval(() => tick((n) => n + 1), 30_000);
    return () => { clearInterval(t); clearInterval(clock); };
  }, []);
  if (d === undefined) return <p className="term-empty">Loading the desk…</p>;
  if (!d) return <p className="term-empty">The live desk is not available yet.</p>;
  const trades = d.trades.filter((t) => filter === "all" || t.source === filter);
  const openN = d.trades.filter((t) => t.open).length;
  const closed = d.trades.filter((t) => !t.open && t.r !== null);
  const netR = closed.reduce((a, t) => a + (t.r ?? 0), 0);
  return (
    <div className="desk">
      <section className="desk-agents" aria-label="Agents">
        <header><h3>Agents</h3><span className="term-dim">{d.agents.filter((a) => a.status === "working" || a.status === "watching").length} busy of {d.agents.length}</span></header>
        <ul>
          {d.agents.map((a) => (
            <li key={a.key} className={`desk-agent ${a.status}`}>
              <div className="who"><span className={`pulse ${a.status}`} aria-hidden /><b>{a.name}</b><span className="chip">{a.kind === "code" ? "runs on its own" : a.house}</span><span className={`state ${a.status}`}>{DESK_STATUS[a.status]}</span></div>
              <p className="doing">{a.doing}</p>
              {a.last ? <p className="last term-dim">Last: {a.last.text} <time dateTime={a.last.at}>· {relTime(a.last.at)}</time></p> : null}
              {a.next ? <p className="next term-dim">Next run <time dateTime={a.next}>{relTime(a.next)}</time></p> : null}
            </li>
          ))}
        </ul>
      </section>
      <section className="desk-log" aria-label="Trade log">
        <header>
          <h3>Trade log</h3>
          <span className="term-dim">{openN} open · last {closed.length} closed <b className={netR >= 0 ? "up" : "down"}>{netR >= 0 ? "+" : ""}{netR.toFixed(2)}R</b></span>
          <div className="seg" role="group" aria-label="Show">
            {(["all", "bot", "paper"] as const).map((f) => <button key={f} className="term-btn" aria-pressed={filter === f} onClick={() => setFilter(f)}>{f === "all" ? "All" : f === "bot" ? "Your bots" : "Paper desk"}</button>)}
          </div>
        </header>
        <div className="desk-scroll">
          <table className="term-table">
            <thead><tr><th>Time</th><th>Who</th><th>Pair</th><th>Side</th><th className="num">Result</th><th>Detail</th></tr></thead>
            <tbody>
              {trades.map((t, i) => (
                <tr key={`${t.at}-${t.asset}-${i}`} className={t.open ? "open" : ""}>
                  <td className="term-dim" title={new Date(t.at).toLocaleString()}>{relTime(t.at)}</td>
                  <td><span className={`chip ${t.source === "paper" ? "warn" : ""}`}>{t.source === "paper" ? "paper" : "bot"}</span> {t.by}</td>
                  <td>{t.asset}</td>
                  <td className={t.side === "long" ? "up" : "down"}>{t.side}</td>
                  <td className="num">{t.open ? <span className="chip warn">open</span> : t.r === null ? "—" : <b className={t.r >= 0 ? "up" : "down"}>{t.r >= 0 ? "+" : ""}{t.r.toFixed(2)}R</b>}</td>
                  <td className="term-dim">{t.detail}</td>
                </tr>
              ))}
              {!trades.length ? <tr><td colSpan={6} className="term-dim pad">No trades yet.</td></tr> : null}
            </tbody>
          </table>
        </div>
      </section>
      <section className="desk-feed" aria-label="Activity">
        <header><h3>Activity</h3><span className="term-dim">updates every 20 s</span></header>
        <ol>
          {d.activity.map((e, i) => (
            <li key={`${e.at}-${i}`} className={e.tone}>
              <time dateTime={e.at} className="term-dim">{relTime(e.at)}</time>
              <b>{e.agent}</b>
              <span>{e.text}</span>
            </li>
          ))}
          {!d.activity.length ? <li className="term-dim">Nothing has happened yet.</li> : null}
        </ol>
      </section>
    </div>
  );
}
