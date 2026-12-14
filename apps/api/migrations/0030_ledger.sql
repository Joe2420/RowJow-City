-- Income stage E1: a money ledger per department (plan: "Department income
-- and gate-loosening plan", approved by joe 14 Dec 2026, "Approve e1").
--
-- Records money in and out per department. It has no effect outside the
-- Town: nothing here pays, charges or moves money.
--
--   * Append-only: rows can never be changed or deleted. A mistake is fixed
--     by a reversing row (negative amount, pointing at the row it reverses).
--   * An "actual" row must cite where it came from (payout id, statement
--     line, invoice), and the same external reference can never be booked
--     twice.
--   * Internal credits and debits between departments always come as a pair
--     of equal amounts, so across the Town they sum to zero.
--   * Model and other costs already in cost_entries are not copied here; the
--     department_money view reads both, so the two can never drift apart.

CREATE TABLE ledger_entries (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  seq_no        bigserial UNIQUE,
  -- NULL = the Town as a whole (for example a Townhall meeting).
  department_id uuid REFERENCES departments(id),
  kind          text NOT NULL CHECK (kind IN (
                  'revenue',          -- money earned from outside
                  'cost',             -- money spent outside (not model calls; those are in cost_entries)
                  'internal_credit',  -- paid by another department for work done
                  'internal_debit',   -- paid to another department for work done
                  'avoided_cost',     -- savings found; shown, never counted as income
                  'owner_transfer'    -- money joe puts in; shown, never counted as income
                )),
  status        text NOT NULL CHECK (status IN ('forecast', 'pending', 'actual')),
  amount        numeric(14,4) NOT NULL CHECK (amount <> 0),
  currency      text NOT NULL CHECK (currency IN ('EUR', 'USD')),
  source        text CHECK (source IS NULL OR length(source) BETWEEN 1 AND 300),
  external_ref  text CHECK (external_ref IS NULL OR length(external_ref) BETWEEN 1 AND 300),
  product       text CHECK (product IS NULL OR length(product) BETWEEN 1 AND 200),
  note          text NOT NULL DEFAULT '' CHECK (length(note) <= 2000),
  task_id       uuid REFERENCES tasks(id),
  pair_id       uuid,
  reverses_id   uuid UNIQUE REFERENCES ledger_entries(id),
  recorded_by   text NOT NULL CHECK (length(recorded_by) BETWEEN 1 AND 100),
  occurred_at   timestamptz NOT NULL DEFAULT now(),
  created_at    timestamptz NOT NULL DEFAULT now(),
  -- An actual amount must say where it came from.
  CHECK (status <> 'actual' OR source IS NOT NULL),
  -- Only a reversal may be negative, and a reversal is never part of a pair.
  CHECK ((reverses_id IS NULL AND amount > 0) OR (reverses_id IS NOT NULL AND amount < 0 AND pair_id IS NULL)),
  -- Internal lines, and only internal lines, belong to a pair.
  CHECK ((kind IN ('internal_credit', 'internal_debit')) = (pair_id IS NOT NULL) OR reverses_id IS NOT NULL),
  -- Internal lines always belong to a department.
  CHECK (kind NOT IN ('internal_credit', 'internal_debit') OR department_id IS NOT NULL)
);
-- The same payout or invoice can never be booked twice (reversals reuse no reference).
CREATE UNIQUE INDEX ledger_entries_external_ref ON ledger_entries (external_ref) WHERE external_ref IS NOT NULL;
CREATE INDEX ledger_entries_dept_time ON ledger_entries (department_id, occurred_at);
CREATE INDEX ledger_entries_pair ON ledger_entries (pair_id) WHERE pair_id IS NOT NULL;

CREATE FUNCTION ledger_entries_reject_change() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'ledger_entries is append-only (% refused); book a reversal instead', TG_OP USING ERRCODE = 'insufficient_privilege';
END $$;
CREATE TRIGGER ledger_entries_no_update BEFORE UPDATE OR DELETE ON ledger_entries
  FOR EACH ROW EXECUTE FUNCTION ledger_entries_reject_change();
CREATE TRIGGER ledger_entries_no_truncate BEFORE TRUNCATE ON ledger_entries
  FOR EACH STATEMENT EXECUTE FUNCTION ledger_entries_reject_change();

-- A reversal must mirror the row it reverses exactly (same department, kind,
-- status, currency, opposite amount), and a reversal cannot itself be reversed.
CREATE FUNCTION ledger_entries_check_reversal() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE orig ledger_entries%ROWTYPE;
BEGIN
  IF NEW.reverses_id IS NULL THEN RETURN NEW; END IF;
  SELECT * INTO orig FROM ledger_entries WHERE id = NEW.reverses_id;
  IF orig.reverses_id IS NOT NULL THEN
    RAISE EXCEPTION 'a reversal cannot be reversed' USING ERRCODE = 'check_violation';
  END IF;
  IF orig.pair_id IS NOT NULL THEN
    RAISE EXCEPTION 'internal pairs are corrected with an opposite pair, not a reversal' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.department_id IS DISTINCT FROM orig.department_id OR NEW.kind <> orig.kind OR NEW.status <> orig.status
     OR NEW.currency <> orig.currency OR NEW.amount <> -orig.amount THEN
    RAISE EXCEPTION 'a reversal must mirror the row it reverses' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER ledger_entries_reversal BEFORE INSERT ON ledger_entries
  FOR EACH ROW EXECUTE FUNCTION ledger_entries_check_reversal();

-- At commit, every pair must be exactly one credit and one debit, in two
-- different departments, with the same amount, currency and status.
CREATE FUNCTION ledger_entries_check_pair() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE n int; credits int; debits int; depts int; amounts int; currencies int; statuses int;
BEGIN
  IF NEW.pair_id IS NULL THEN RETURN NULL; END IF;
  SELECT count(*), count(*) FILTER (WHERE kind = 'internal_credit'), count(*) FILTER (WHERE kind = 'internal_debit'),
         count(DISTINCT department_id), count(DISTINCT amount), count(DISTINCT currency), count(DISTINCT status)
    INTO n, credits, debits, depts, amounts, currencies, statuses
    FROM ledger_entries WHERE pair_id = NEW.pair_id;
  IF n <> 2 OR credits <> 1 OR debits <> 1 OR depts <> 2 OR amounts <> 1 OR currencies <> 1 OR statuses <> 1 THEN
    RAISE EXCEPTION 'internal pair % must be one credit and one debit of the same amount between two departments', NEW.pair_id
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER ledger_entries_pair AFTER INSERT ON ledger_entries
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION ledger_entries_check_pair();

-- Every money line per department in one place: ledger rows plus the costs
-- already recorded in cost_entries (model calls and so on). A cost is charged
-- to its task's department, else its agent's department, else the Town.
CREATE VIEW department_money AS
  SELECT l.id, 'ledger'::text AS origin, l.department_id, l.kind, l.status, l.amount, l.currency,
         l.source, l.external_ref, l.product, l.note, l.task_id, l.recorded_by, l.occurred_at
    FROM ledger_entries l
  UNION ALL
  SELECT c.id, 'cost_entries'::text, COALESCE(t.department_id, a.department_id), 'cost',
         CASE c.kind WHEN 'actual' THEN 'actual' WHEN 'committed' THEN 'pending' ELSE 'forecast' END,
         c.amount, c.currency, c.source, NULL, c.model, '', c.task_id, 'system:cost_entries', c.occurred_at
    FROM cost_entries c
    LEFT JOIN tasks t ON t.id = c.task_id
    LEFT JOIN agents a ON a.id = c.agent_id
   WHERE c.amount <> 0;

GRANT SELECT, INSERT ON ledger_entries TO rowjow_app;
GRANT USAGE ON SEQUENCE ledger_entries_seq_no_seq TO rowjow_app;
GRANT SELECT ON department_money TO rowjow_app;
