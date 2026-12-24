-- Trading village: the Backtesting house (joe, 24 Dec 2026: "make the backtest
-- agent use an interface where I can see what he trades, what position he is in").
-- The backtest agent replays public market candles through fixed strategies,
-- picks parameters on the first 70% of the window and judges them on the last
-- 30%. No model, no broker, no order: everything here is simulated.
--
-- A batch is one market and window (its candles are stored once); a run is
-- one strategy tested on that batch. Both are append-only.

CREATE TABLE backtest_batches (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  created_at   timestamptz NOT NULL DEFAULT now(),
  source       text NOT NULL CHECK (source IN ('agent', 'owner')),
  symbol       text NOT NULL CHECK (symbol ~ '^[A-Z0-9]{2,30}$'),
  interval_min integer NOT NULL CHECK (interval_min > 0),
  -- Why the agent picked this market, e.g. the Lab setup it checks.
  reason       text NOT NULL CHECK (length(reason) BETWEEN 1 AND 400),
  family       text,
  from_t       timestamptz NOT NULL,
  to_t         timestamptz NOT NULL,
  bars         integer NOT NULL CHECK (bars > 0),
  -- [[t, o, h, l, c], ...] oldest first.
  candles      jsonb NOT NULL
);
CREATE INDEX backtest_batches_created ON backtest_batches (created_at DESC);
CREATE TRIGGER backtest_batches_no_update BEFORE UPDATE OR DELETE ON backtest_batches
  FOR EACH ROW EXECUTE FUNCTION audit_events_reject_change();

CREATE TABLE backtest_runs (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  batch_id    uuid NOT NULL REFERENCES backtest_batches(id),
  rank        integer NOT NULL,
  strategy    text NOT NULL,
  name        text NOT NULL,
  params      jsonb NOT NULL,
  description text NOT NULL,
  verdict     text NOT NULL CHECK (verdict IN ('promising', 'overfit', 'losing', 'too_few_trades')),
  reason      text NOT NULL,
  in_sample   jsonb NOT NULL,
  out_sample  jsonb NOT NULL,
  stats       jsonb NOT NULL,
  trades      jsonb NOT NULL,
  equity      jsonb NOT NULL,
  overlays    jsonb NOT NULL,
  tried       jsonb NOT NULL
);
CREATE INDEX backtest_runs_batch ON backtest_runs (batch_id, rank);
CREATE TRIGGER backtest_runs_no_update BEFORE UPDATE OR DELETE ON backtest_runs
  FOR EACH ROW EXECUTE FUNCTION audit_events_reject_change();

GRANT SELECT, INSERT ON backtest_batches, backtest_runs TO rowjow_app;
