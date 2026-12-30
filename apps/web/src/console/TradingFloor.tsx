import { useEffect, useState } from "react";
import { api, type DeskAgent, type TradingFloor as Floor } from "../api";
import { Office } from "./Office";
import { relTime } from "./replay";

export { clampMove, deskLayout, hits } from "./Office";

/** The Trading village's office: its agents, the trade log, a price ticker, the Trade of the Day and a news wall. */

const fmt = (n: number) => (Math.abs(n) >= 1000 ? n.toLocaleString(undefined, { maximumFractionDigits: 1 }) : String(n));

export function TradingFloorView() {
  const [f, setF] = useState<Floor | null | undefined>(undefined);
  useEffect(() => {
    const load = () => api.tradingFloor().then((x) => setF(x && Array.isArray(x.agents) ? x : null), () => setF(null));
    void load();
    const t = setInterval(load, 20_000);
    return () => clearInterval(t);
  }, []);
  if (f === undefined) return <p className="term-empty">Opening the trading floor…</p>;
  if (!f) return <p className="term-empty">The trading floor is not available yet.</p>;
  const tod = f.tradeOfDay;
  const tradesOf = (a: DeskAgent) => (a.key === "desk" ? f.trades.filter((t) => t.source === "paper") : a.key === "lab" ? f.trades.filter((t) => t.source === "bot") : []).slice(0, 6);
  return (
    <Office
      agents={f.agents}
      recent={(a) => f.activity.filter((e) => e.agent === a.name)}
      agentExtra={(a) => {
        const trades = tradesOf(a);
        return trades.length ? <><h4>{a.key === "desk" ? "Its paper trades" : "Your bots' latest trades"}</h4><ul className="floor-list">{trades.map((t, i) => <li key={i}><span className="term-dim">{relTime(t.at)}</span> {t.asset} <span className={t.side === "long" ? "up" : "down"}>{t.side}</span> {t.open ? <span className="chip warn">open</span> : t.r !== null ? <b className={t.r >= 0 ? "up" : "down"}>{t.r >= 0 ? "+" : ""}{t.r.toFixed(2)}R</b> : null}</li>)}</ul></> : null;
      }}
      ticker={f.ticker.map((t) => ({ key: t.symbol, label: t.symbol.replace(/USDT$/, ""), value: fmt(t.last), change: t.changePct }))}
      tickerEmpty="No prices yet: the backtest agent hasn't fetched candles."
      board={{
        title: "TRADE OF THE DAY",
        face: tod ? <span className="board-line">{tod.asset.replace(/USDT$/, "")} <b className={tod.direction === "long" ? "up" : "down"}>{tod.direction.toUpperCase()}</b>{tod.plan ? ` @ ${fmt(tod.plan.entry)}` : ""}</span> : <span className="board-line">no setup good enough yet</span>,
        panel: <BoardPanel f={f} />,
      }}
      news={{ items: f.news, intro: "Big moves in the markets the agents watch, and the village's big moments." }}
      intro={<>
        <h3>The trading floor</h3>
        <p>Every agent of the Trading village has a desk here. The bubble over each one says what it is doing right now, and its screens glow green while it works.</p>
        <h4>Paper account</h4>
        <p className="big">${f.paperAccount.totalUsd.toLocaleString()} <span className={f.paperAccount.totalR >= 0 ? "up" : "down"}>{f.paperAccount.totalR >= 0 ? "+" : ""}{f.paperAccount.totalR}R</span></p>
        <p className="term-dim">Started at ${f.paperAccount.startUsd.toLocaleString()}, {f.paperAccount.closed} paper trades closed. Simulated: the Town never places orders.</p>
      </>}
      overflowNote="agents work from the Trading screen's Live desk"
    />
  );
}

function BoardPanel({ f }: { f: Floor }) {
  const t = f.tradeOfDay;
  return (
    <>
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
    </>
  );
}

