-- Townhall that looks ahead (joe, 16 Dec 2026: "the townhall needs to think
-- ahead of what worked, what can be improved, make the necessary agents work
-- on it and self improve"). Master prompt section 6: project reviews against
-- expected vs actual value, decisions with traceable follow-up.
--
-- 1. Every Townhall stores a scorecard per department, built from records
--    only (no model): finished, sent back, rejected, blocked, spend.
-- 2. The agenda opens with "What worked, what didn't": each scorecard against
--    the last one, and a check of every decision approved earlier.
-- 3. A proposal can name the number it should move; the next Townhall checks it.

ALTER TABLE townhall_items DROP CONSTRAINT townhall_items_kind_check;
ALTER TABLE townhall_items ADD CONSTRAINT townhall_items_kind_check
  CHECK (kind IN ('review','department_report','finance','report'));

CREATE TABLE townhall_scorecards (
  meeting_id     uuid NOT NULL REFERENCES townhall_meetings(id),
  department_id  uuid NOT NULL REFERENCES departments(id),
  metrics        jsonb NOT NULL,
  created_at     timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (meeting_id, department_id)
);
-- A scorecard is evidence: never changed afterwards.
CREATE TRIGGER townhall_scorecards_no_update BEFORE UPDATE OR DELETE ON townhall_scorecards
  FOR EACH ROW EXECUTE FUNCTION audit_events_reject_change();

-- The number a proposal should move (NULL: only whether the work got done is checked).
ALTER TABLE townhall_proposals ADD COLUMN measure text
  CHECK (measure IS NULL OR measure IN ('finished','sentBack','rejected','blockedNow','costPerFinishedUsd'));

-- What a later Townhall found when it checked an approved decision. Append-only.
CREATE TABLE townhall_decision_checks (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  meeting_id   uuid NOT NULL REFERENCES townhall_meetings(id),
  proposal_id  uuid NOT NULL REFERENCES townhall_proposals(id),
  outcome      text NOT NULL CHECK (outcome IN ('worked','done','no_change','failed','stuck','too_early')),
  body         text NOT NULL,
  created_at   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (meeting_id, proposal_id)
);
CREATE TRIGGER townhall_decision_checks_no_update BEFORE UPDATE OR DELETE ON townhall_decision_checks
  FOR EACH ROW EXECUTE FUNCTION audit_events_reject_change();

GRANT SELECT, INSERT ON townhall_scorecards, townhall_decision_checks TO rowjow_app;
