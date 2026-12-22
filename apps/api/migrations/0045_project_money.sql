-- Income per project (master prompt, Phase 8). A ledger row can belong to a
-- project; model costs already do, through their task. The Town suggests a
-- higher or lower monthly budget from real results; the owner answers.
ALTER TABLE ledger_entries ADD COLUMN project_id uuid REFERENCES projects(id);
CREATE INDEX ledger_entries_project ON ledger_entries (project_id) WHERE project_id IS NOT NULL;
-- No new budget suggestion before this moment (set when the owner answers one).
ALTER TABLE projects ADD COLUMN reinvest_after timestamptz;

-- A reversal mirrors the project too, or a project's result could be moved.
CREATE OR REPLACE FUNCTION ledger_entries_check_reversal() RETURNS trigger LANGUAGE plpgsql AS $$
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
  IF NEW.department_id IS DISTINCT FROM orig.department_id OR NEW.project_id IS DISTINCT FROM orig.project_id OR NEW.kind <> orig.kind
     OR NEW.status <> orig.status OR NEW.currency <> orig.currency OR NEW.amount <> -orig.amount THEN
    RAISE EXCEPTION 'a reversal must mirror the row it reverses' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;

-- The same view with the project added: a row's own project, else its task's.
CREATE OR REPLACE VIEW department_money AS
  SELECT l.id, 'ledger'::text AS origin, l.department_id, l.kind, l.status, l.amount, l.currency,
         l.source, l.external_ref, l.product, l.note, l.task_id, l.recorded_by, l.occurred_at,
         COALESCE(l.project_id, t.project_id) AS project_id
    FROM ledger_entries l
    LEFT JOIN tasks t ON t.id = l.task_id
  UNION ALL
  SELECT c.id, 'cost_entries'::text, COALESCE(t.department_id, a.department_id), 'cost',
         CASE c.kind WHEN 'actual' THEN 'actual' WHEN 'committed' THEN 'pending' ELSE 'forecast' END,
         c.amount, c.currency, c.source, NULL, c.model, '', c.task_id, 'system:cost_entries', c.occurred_at,
         t.project_id
    FROM cost_entries c
    LEFT JOIN tasks t ON t.id = c.task_id
    LEFT JOIN agents a ON a.id = c.agent_id
   WHERE c.amount <> 0;
