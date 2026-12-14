-- Phase 6: Townhall and audit.
-- A meeting has an agenda (department reports, a financial summary and the
-- approved reports not yet discussed). The Chief of Staff proposes follow-ups
-- and routes each to a department; the Auditor agrees or records dissent; the
-- owner decides, and an approved proposal becomes a task in that department.

-- The Chief of Staff works for the whole Town from the Townhall, not inside a
-- department (owner rule, 13 Dec 2026).
ALTER TABLE agents ALTER COLUMN department_id DROP NOT NULL;
ALTER TABLE agents ADD CONSTRAINT agents_department_required
  CHECK (department_id IS NOT NULL OR role = 'chief_of_staff');

CREATE TABLE townhall_meetings (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  title           text NOT NULL,
  -- preparing: Chief of Staff drafts proposals; auditing: Auditor reviews;
  -- open: waiting for the owner's decisions; closed: minutes final.
  status          text NOT NULL DEFAULT 'preparing' CHECK (status IN ('preparing','auditing','open','closed','cancelled')),
  period_start    timestamptz NOT NULL,
  period_end      timestamptz NOT NULL DEFAULT now(),
  finance         jsonb NOT NULL DEFAULT '{}',
  chief_summary   text NOT NULL DEFAULT '',
  audit_notes     text NOT NULL DEFAULT '',
  minutes_md      text NOT NULL DEFAULT '',
  called_by       text NOT NULL,
  created_at      timestamptz NOT NULL DEFAULT now(),
  closed_at       timestamptz
);
-- At most one meeting in progress at a time.
CREATE UNIQUE INDEX townhall_one_live ON townhall_meetings ((true)) WHERE status IN ('preparing','auditing','open');

CREATE TABLE townhall_items (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  meeting_id      uuid NOT NULL REFERENCES townhall_meetings(id),
  position        integer NOT NULL,
  kind            text NOT NULL CHECK (kind IN ('department_report','finance','report')),
  department_id   uuid REFERENCES departments(id),
  source_task_id  uuid REFERENCES tasks(id),
  title           text NOT NULL,
  body_md         text NOT NULL DEFAULT '',
  UNIQUE (meeting_id, position)
);
-- An approved report is tabled once (again only if that meeting was cancelled).
CREATE INDEX townhall_items_source ON townhall_items (source_task_id) WHERE kind = 'report';

CREATE TABLE townhall_proposals (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  meeting_id        uuid NOT NULL REFERENCES townhall_meetings(id),
  item_id           uuid REFERENCES townhall_items(id),
  proposed_by       uuid NOT NULL REFERENCES agents(id),
  department_id     uuid NOT NULL REFERENCES departments(id),
  -- implement: the department does the work; decide: the owner must choose something first.
  kind              text NOT NULL CHECK (kind IN ('implement','decide')),
  title             text NOT NULL CHECK (length(title) BETWEEN 3 AND 200),
  purpose           text NOT NULL DEFAULT '',
  required_gates    text[] NOT NULL DEFAULT '{}' CHECK (required_gates <@ ARRAY['G1','G2','G3','G4','G5','G7']::text[]),
  auditor_stance    text CHECK (auditor_stance IN ('agree','dissent')),
  decision          text NOT NULL DEFAULT 'pending' CHECK (decision IN ('pending','approved','rejected','deferred')),
  decision_note     text NOT NULL DEFAULT '',
  decided_at        timestamptz,
  follow_up_task_id uuid REFERENCES tasks(id),
  created_at        timestamptz NOT NULL DEFAULT now()
);

-- Dissent is a record, never edited or removed (brief: "disagreement is a feature").
CREATE TABLE townhall_dissent (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  meeting_id   uuid NOT NULL REFERENCES townhall_meetings(id),
  proposal_id  uuid REFERENCES townhall_proposals(id),
  agent_id     uuid NOT NULL REFERENCES agents(id),
  body         text NOT NULL CHECK (length(body) BETWEEN 1 AND 2000),
  created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE TRIGGER townhall_dissent_no_update BEFORE UPDATE OR DELETE ON townhall_dissent
  FOR EACH ROW EXECUTE FUNCTION audit_events_reject_change();

GRANT SELECT, INSERT, UPDATE ON townhall_meetings, townhall_items, townhall_proposals TO rowjow_app;
GRANT SELECT, INSERT ON townhall_dissent TO rowjow_app;

-- Townhall model calls are booked against the meeting, not a task.
ALTER TABLE cost_entries ADD COLUMN meeting_id uuid REFERENCES townhall_meetings(id);
