/** One closed trade from joe's journal app (the read-only trades feed). */
export interface Trade {
  id: string;
  asset: string;
  direction: "long" | "short";
  openedAt: string;
  closedAt: string;
  /** Profit or loss in account currency. */
  pnl: number;
  /** Result in R (risk units). Preferred over pnl for scoring when present. */
  r: number | null;
  outcome: "win" | "loss" | "breakeven";
  /** Indicators that triggered the trade, with their settings as written by the app, e.g. "RSI(14)". */
  indicators: string[];
  timeframe: string | null;
  session: string | null;
  account: string | null;
  source: "bot" | "manual";
}

/** A setup the Lab scores: an indicator combination on one asset. */
export interface SetupKey {
  asset: string;
  indicators: string;
}

export type Verdict = "keep" | "testing" | "dump";

export interface SetupScore extends SetupKey {
  trades: number;
  wins: number;
  losses: number;
  winRate: number;
  /** Average result per trade (R when every trade has R, else pnl). */
  expectancy: number;
  /** Same, over the most recent trades only. */
  recentExpectancy: number;
  unit: "R" | "pnl";
  verdict: Verdict;
  reason: string;
}

/** A pattern of conditions that has lost repeatedly. The bot should skip signals that match it. */
export interface LossPattern {
  asset: string;
  indicators: string;
  direction: "long" | "short";
  timeframe: string | null;
  session: string | null;
  trades: number;
  losses: number;
  lastLossAt: string;
}

export interface Playbook {
  generatedAt: string;
  tradesSeen: number;
  keep: SetupScore[];
  testing: SetupScore[];
  dump: SetupScore[];
  avoid: LossPattern[];
  /** Each indicator family scored across all coins (asset "ALL"). */
  families?: SetupScore[];
  /** Each family version scored across all coins, to compare versions. */
  versions?: SetupScore[];
  /** Per indicator: its versions in order, each compared with the one before. */
  timeline?: Record<string, import("./score.js").VersionStep[]>;
  /** Checks on trades the Lab never learned from: out-of-sample, filters, readiness for a tiny real account. */
  research?: {
    outOfSample: import("./research.js").OutOfSample[];
    filters: import("./research.js").FilterFinding[];
    readiness: import("./research.js").Readiness[];
  };
}
