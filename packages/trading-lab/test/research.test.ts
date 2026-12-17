import { describe, expect, it } from "vitest";
import { buildPlaybook, outOfSample, readiness, readinessChanges, riskStats, sessionOf, splitLearnCheck, testFilters, type Trade } from "../src/index.js";

let n = 0;
/** One bot trade an hour from 1 Nov 2026; opened an hour before it closes. */
const T = (r: number, over: Partial<Trade> = {}, ind = "BTCUSDT 30min ROWJOW · AI v1", asset = "BTCUSDT"): Trade => {
  n++;
  const closed = Date.UTC(2026, 10, 1) + n * 3600_000;
  return {
    id: `r${n}`, asset, direction: "long", openedAt: new Date(closed - 3600_000).toISOString(), closedAt: new Date(closed).toISOString(),
    pnl: r * 10, r, outcome: r > 0 ? "win" : r < 0 ? "loss" : "breakeven", indicators: [ind], timeframe: "30m", session: null, account: "demo", source: "bot", ...over,
  };
};
const many = (k: number, f: (i: number) => Trade) => [...Array(k).keys()].map(f);

describe("risk numbers", () => {
  it("measures drawdown from a high that starts at 0, losing runs by outcome, and profit factor", () => {
    const s = riskStats([T(-1), T(-1), T(2), T(1), T(-1), T(-1), T(-1), T(0), T(-1), T(3)]);
    expect(s).toMatchObject({ trades: 10, totalR: 0, maxDrawdownR: 4, worstLosingRun: 3, profitFactor: 1 });
    expect(riskStats([T(1, { r: null })]).trades).toBe(0);
  });
});

describe("out-of-sample", () => {
  it("learns on the older 70% and checks on the newest 30% it never saw", () => {
    const good = many(40, (i) => T(i % 3 ? 1 : -1));
    const faded = [...many(28, (i) => T(i % 4 ? 1 : -1, {}, "SOLUSDT 30min ROWJOW · v2", "SOLUSDT")), ...many(12, (i) => T(i % 4 ? -1 : 1, {}, "SOLUSDT 30min ROWJOW · v2", "SOLUSDT"))];
    const { learn, check } = splitLearnCheck(good);
    expect([learn.length, check.length]).toEqual([28, 12]);
    expect(Date.parse(learn.at(-1)!.closedAt)).toBeLessThan(Date.parse(check[0]!.closedAt));
    const o = outOfSample([...good, ...faded]);
    expect(o.find((x) => x.bot === "ROWJOW 30min AI v1" && x.asset === "ALL")!.holds).toBe(true);
    // Looked great on what it learned from, loses on the newest trades: it does not hold.
    expect(o.find((x) => x.bot === "ROWJOW 30min v2" && x.asset === "SOLUSDT")).toMatchObject({ holds: false });
    expect(outOfSample(many(10, () => T(1, {}, "X 5min Y · v9", "XUSDT")))[0]!.holds).toBeNull();
  });
});

describe("filter tester", () => {
  it("keeps a filter only when it also helps on unseen trades", () => {
    // Shorts lose all along: "longs only" helps on the older trades and on the newest ones too.
    const trades = many(60, (i) => (i % 2 ? T(i % 5 ? 1 : -1, { direction: "long" }) : T(i % 7 ? -1 : 1, { direction: "short" })));
    const f = testFilters(trades);
    const longs = f.find((x) => x.filter === "longs only")!;
    expect(longs).toMatchObject({ family: "ROWJOW 30min", result: "helps" });
    expect(longs.checkExp).toBeGreaterThan(longs.checkExpWithout);
    expect(f.find((x) => x.filter === "shorts only")).toBeUndefined();
  });

  it("calls a filter that only worked on the learn part no help", () => {
    // Longs win early and lose late: the in-sample filter is curve fitting.
    const ind = "ETHUSDT 15min BB · v1";
    const early = many(42, (i) => (i % 2 ? T(1, { direction: "long" }, ind, "ETHUSDT") : T(-1, { direction: "short" }, ind, "ETHUSDT")));
    const late = many(18, (i) => (i % 2 ? T(-1, { direction: "long" }, ind, "ETHUSDT") : T(1, { direction: "short" }, ind, "ETHUSDT")));
    expect(testFilters([...early, ...late]).find((x) => x.filter === "longs only")!.result).toBe("no_help");
  });

  it("names sessions from the time a trade opened when the app sends none", () => {
    expect(sessionOf(T(1, { openedAt: "2026-11-02T03:00:00Z" }))).toBe("Asia");
    expect(sessionOf(T(1, { openedAt: "2026-11-02T15:00:00Z" }))).toBe("New York");
    expect(sessionOf(T(1, { session: "London" }))).toBe("London");
  });
});

describe("ready for a tiny real account", () => {
  const steady = (k: number, ind = "BTCUSDT 30min ROWJOW · AI v1", asset = "BTCUSDT") => many(k, (i) => T(i % 3 ? 1 : -1, {}, ind, asset));

  it("needs the backtest bars, then a forward test it keeps winning", () => {
    const r = readiness(steady(70)).find((x) => x.asset === "ALL")!;
    expect(r.status).toBe("ready");
    expect(r.qualifiedAt).toBeTruthy();
    expect(r.forwardTrades).toBeGreaterThanOrEqual(20);
    expect(r.reasons.join(" ")).toMatch(/kept winning after it qualified/);

    const fresh = readiness(steady(45)).find((x) => x.asset === "ALL")!;
    expect(fresh.status).toBe("forward_testing");
    expect(fresh.reasons.join(" ")).toMatch(/forward test: \d+ of 20 trades/);
  });

  it("fails a bot that loses after it qualified, and never qualifies one with a deep drawdown", () => {
    const ind = "SOLUSDT 30min ROWJOW · v3";
    const broke = [...steady(42, ind, "SOLUSDT"), ...many(25, (i) => T(i % 4 ? -1 : 1, {}, ind, "SOLUSDT"))];
    expect(readiness(broke).find((x) => x.asset === "ALL")!.status).toBe("failed_forward");

    const ind2 = "XRPUSDT 5min Z · v1";
    const swings = [...many(12, () => T(-1, {}, ind2, "XRPUSDT")), ...many(60, (i) => T(i % 2 ? 2 : -1, {}, ind2, "XRPUSDT"))];
    const s = readiness(swings).find((x) => x.asset === "ALL")!;
    expect(s.status).toBe("not_yet");
    expect(s.reasons.join(" ")).toMatch(/worst drawdown 13\.0 R.*13 losses in a row/);
  });

  it("ignores manual trades and says what is missing", () => {
    expect(readiness(many(50, () => T(1, { source: "manual" })))).toEqual([]);
    const few = readiness(steady(15)).find((x) => x.asset === "ALL")!;
    expect(few).toMatchObject({ status: "not_yet" });
    expect(few.reasons[0]).toBe("15 of 40 trades");
  });

  it("goes into the playbook, with plain-language changes between playbooks", () => {
    const trades = steady(70);
    const before = buildPlaybook(trades.slice(0, 30), new Date());
    const after = buildPlaybook(trades, new Date());
    expect(after.research!.readiness.length).toBeGreaterThan(0);
    expect(readinessChanges(before, after)).toContain("ROWJOW 30min AI v1 (all coins): ready for a tiny real account (was not ready)");
    expect(readinessChanges(after, after)).toEqual([]);
  });
});
