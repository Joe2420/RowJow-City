-- Phase 7, Trading OS: the paper trading desk (joe chose it on 14 Dec 2026).
-- The Paper Trader opens simulated trades on the Trading Lab's kept or
-- promising setups, priced from public market data. The Town closes them at
-- the stop, the target or after 48 hours. Paper only: there is no broker, no
-- key and no order; trade.place stays blocked by gate G6.
--
-- Both tables are append-only. A position is open until it has a close row.

CREATE TABLE paper_positions (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  task_id     uuid NOT NULL REFERENCES tasks(id),
  agent_id    uuid NOT NULL REFERENCES agents(id),
  asset       text NOT NULL CHECK (length(asset) BETWEEN 2 AND 40),
  symbol      text NOT NULL CHECK (symbol ~ '^[A-Z0-9]{2,30}$'),
  direction   text NOT NULL CHECK (direction IN ('long', 'short')),
  indicators  text NOT NULL CHECK (length(indicators) BETWEEN 1 AND 400),
  entry       numeric NOT NULL CHECK (entry > 0),
  stop        numeric NOT NULL CHECK (stop > 0),
  target      numeric NOT NULL CHECK (target > 0),
  risk_usd    numeric NOT NULL CHECK (risk_usd > 0),
  thesis      text NOT NULL CHECK (length(thesis) BETWEEN 1 AND 1000),
  opened_at   timestamptz NOT NULL DEFAULT now(),
  hold_until  timestamptz NOT NULL
);
CREATE INDEX paper_positions_task ON paper_positions (task_id);
CREATE TRIGGER paper_positions_no_update BEFORE UPDATE OR DELETE ON paper_positions
  FOR EACH ROW EXECUTE FUNCTION audit_events_reject_change();

CREATE TABLE paper_closes (
  position_id uuid PRIMARY KEY REFERENCES paper_positions(id),
  closed_at   timestamptz NOT NULL,
  exit_price  numeric NOT NULL CHECK (exit_price > 0),
  reason      text NOT NULL CHECK (reason IN ('stop', 'target', 'time', 'owner')),
  r           numeric NOT NULL,
  pnl_usd     numeric NOT NULL,
  recorded_at timestamptz NOT NULL DEFAULT now()
);
CREATE TRIGGER paper_closes_no_update BEFORE UPDATE OR DELETE ON paper_closes
  FOR EACH ROW EXECUTE FUNCTION audit_events_reject_change();

GRANT SELECT, INSERT ON paper_positions, paper_closes TO rowjow_app;
