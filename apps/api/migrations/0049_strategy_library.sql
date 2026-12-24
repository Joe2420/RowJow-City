-- Trading village: the strategy library (joe, 24 Dec 2026: "make the agent
-- choose new strategies ... tests them and approves when good, rejects when
-- not, so we can continuously use what is working and remove what is not",
-- and "make the agent also include the indicators and see if they are worth
-- including"). DECISIONS/0024.
--
-- strategy_library holds every strategy the backtest agent has ever tried:
-- recipes (catalog, generated, mutated) and joe's own indicators. A recipe is
-- data, never code. strategy_checks is the decision log: one row per strategy
-- per agent pass, with the status before and after and the evidence. The
-- current status of a strategy is its latest check. Both are append-only.

CREATE TABLE strategy_library (
  key         text PRIMARY KEY CHECK (length(key) BETWEEN 1 AND 300),
  created_at  timestamptz NOT NULL DEFAULT now(),
  kind        text NOT NULL CHECK (kind IN ('recipe', 'indicator')),
  name        text NOT NULL CHECK (length(name) BETWEEN 1 AND 200),
  -- A Recipe (packages/trading-lab/src/library.ts) or, for an indicator, its name and rules.
  recipe      jsonb NOT NULL,
  origin      text NOT NULL CHECK (origin IN ('catalog', 'generated', 'mutation', 'builtin', 'joe')),
  source      text,
  parent_key  text REFERENCES strategy_library(key)
);
CREATE TRIGGER strategy_library_no_update BEFORE UPDATE OR DELETE ON strategy_library
  FOR EACH ROW EXECUTE FUNCTION audit_events_reject_change();

CREATE TABLE strategy_checks (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  created_at    timestamptz NOT NULL DEFAULT now(),
  pass_id       uuid NOT NULL,
  key           text NOT NULL REFERENCES strategy_library(key),
  status_before text NOT NULL CHECK (status_before IN ('testing', 'approved', 'rejected', 'retired')),
  status_after  text NOT NULL CHECK (status_after IN ('testing', 'approved', 'rejected', 'retired')),
  reason        text NOT NULL,
  -- Aggregates for selection and hold-out markets, per-market results, entry match for indicators.
  evidence      jsonb NOT NULL
);
CREATE INDEX strategy_checks_key ON strategy_checks (key, created_at DESC);
CREATE INDEX strategy_checks_pass ON strategy_checks (pass_id);
CREATE TRIGGER strategy_checks_no_update BEFORE UPDATE OR DELETE ON strategy_checks
  FOR EACH ROW EXECUTE FUNCTION audit_events_reject_change();

-- The rules the journal app sends with each bot trade (indicator.rules), by
-- indicator name. Refreshed by every Lab run, so this one may be updated.
CREATE TABLE trading_lab_indicators (
  name        text PRIMARY KEY CHECK (length(name) BETWEEN 1 AND 300),
  rules       jsonb NOT NULL,
  timeframe   text,
  first_seen  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now()
);

-- A run can now be "mixed": lost while learning, won on the unseen part.
ALTER TABLE backtest_runs DROP CONSTRAINT backtest_runs_verdict_check;
ALTER TABLE backtest_runs ADD CONSTRAINT backtest_runs_verdict_check
  CHECK (verdict IN ('promising', 'mixed', 'overfit', 'losing', 'too_few_trades'));

GRANT SELECT, INSERT ON strategy_library, strategy_checks TO rowjow_app;
GRANT SELECT, INSERT, UPDATE ON trading_lab_indicators TO rowjow_app;
