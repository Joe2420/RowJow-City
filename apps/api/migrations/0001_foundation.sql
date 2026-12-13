-- Rowjow City foundation schema (Phase 2).
-- Design source: "The Town: data model, permissions and threat model (v0.1)".
-- Money is numeric, never float. Budgets default to EUR (owner decision, 13 Dec 2026).

-- ---------------------------------------------------------------------------
-- Owner (the only human principal in v1) and sessions
-- ---------------------------------------------------------------------------
CREATE TABLE owners (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  username      text NOT NULL UNIQUE,
  password_hash text NOT NULL,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now()
);
-- v1 has exactly one owner: a second row is impossible.
CREATE UNIQUE INDEX owners_single_owner ON owners ((true));

CREATE TABLE owner_sessions (
  token_hash  text PRIMARY KEY,            -- sha256 of the cookie value; the raw token is never stored
  owner_id    uuid NOT NULL REFERENCES owners(id),
  created_at  timestamptz NOT NULL DEFAULT now(),
  expires_at  timestamptz NOT NULL,
  revoked_at  timestamptz
);

-- ---------------------------------------------------------------------------
-- Organisation
-- ---------------------------------------------------------------------------
CREATE TABLE departments (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name            text NOT NULL UNIQUE,
  purpose         text NOT NULL DEFAULT '',
  parent_id       uuid REFERENCES departments(id),
  head_agent_id   uuid,
  status          text NOT NULL DEFAULT 'proposed' CHECK (status IN ('proposed','active','paused','archived')),
  success_metrics jsonb NOT NULL DEFAULT '[]',
  operating_rules text NOT NULL DEFAULT '',
  risk_notes      text NOT NULL DEFAULT '',
  created_at      timestamptz NOT NULL DEFAULT now(),
  created_by      text NOT NULL,
  updated_at      timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE agents (
  id                     uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  display_name           text NOT NULL,
  department_id          uuid NOT NULL REFERENCES departments(id),
  role                   text NOT NULL CHECK (role IN ('chief_of_staff','department_head','project_lead','specialist','auditor')),
  manager_agent_id       uuid REFERENCES agents(id),   -- null means reports to the owner
  mission                text NOT NULL DEFAULT '',
  current_version_id     uuid,
  status                 text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','active','paused','retired')),
  data_scope             jsonb NOT NULL DEFAULT '{}',
  parent_agent_id        uuid REFERENCES agents(id),   -- clone lineage
  created_by_approval_id uuid,
  created_at             timestamptz NOT NULL DEFAULT now(),
  created_by             text NOT NULL,
  updated_at             timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE departments ADD CONSTRAINT departments_head_fk FOREIGN KEY (head_agent_id) REFERENCES agents(id);

CREATE TABLE agent_versions (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  agent_id            uuid NOT NULL REFERENCES agents(id),
  version_no          integer NOT NULL,
  system_instructions text NOT NULL,
  model               text NOT NULL,
  provider            text NOT NULL,
  tool_grants         jsonb NOT NULL DEFAULT '[]',
  skills              jsonb NOT NULL DEFAULT '[]',
  eval_results        jsonb,
  previous_version_id uuid REFERENCES agent_versions(id),
  approved_by         text,
  created_at          timestamptz NOT NULL DEFAULT now(),
  created_by          text NOT NULL,
  UNIQUE (agent_id, version_no)
);
ALTER TABLE agents ADD CONSTRAINT agents_version_fk FOREIGN KEY (current_version_id) REFERENCES agent_versions(id);

-- Agents authenticate to the Town API with a bearer token; only its hash is kept.
CREATE TABLE agent_tokens (
  token_hash text PRIMARY KEY,
  agent_id   uuid NOT NULL REFERENCES agents(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  revoked_at timestamptz
);

CREATE TABLE permission_grants (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  agent_id    uuid NOT NULL REFERENCES agents(id),
  capability  text NOT NULL,
  scope_type  text CHECK (scope_type IN ('global','department','project','agent','provider','repo','domain')),
  scope_id    text,
  expires_at  timestamptz,
  revoked_at  timestamptz,
  granted_by  text NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now(),
  CHECK ((scope_type IS NULL) = (scope_id IS NULL))
);
CREATE INDEX permission_grants_agent ON permission_grants (agent_id) WHERE revoked_at IS NULL;

CREATE TABLE projects (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  department_id   uuid NOT NULL REFERENCES departments(id),
  name            text NOT NULL,
  target_problem  text NOT NULL DEFAULT '',
  lead_agent_id   uuid REFERENCES agents(id),
  status          text NOT NULL DEFAULT 'proposed' CHECK (status IN ('proposed','active','paused','completed','killed','archived')),
  milestones      jsonb NOT NULL DEFAULT '[]',
  success_metrics jsonb NOT NULL DEFAULT '[]',
  risk_register   jsonb NOT NULL DEFAULT '[]',
  kill_criteria   text NOT NULL DEFAULT '',
  created_at      timestamptz NOT NULL DEFAULT now(),
  created_by      text NOT NULL,
  updated_at      timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE tasks (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  title               text NOT NULL,
  purpose             text NOT NULL DEFAULT '',
  requested_by        text NOT NULL,
  lead_agent_id       uuid REFERENCES agents(id),
  assignees           uuid[] NOT NULL DEFAULT '{}',
  department_id       uuid NOT NULL REFERENCES departments(id),
  project_id          uuid REFERENCES projects(id),
  parent_task_id      uuid REFERENCES tasks(id),
  priority            smallint NOT NULL DEFAULT 3 CHECK (priority BETWEEN 1 AND 5),
  status              text NOT NULL DEFAULT 'proposed' CHECK (status IN (
                        'proposed','awaiting_approval','ready','assigned','in_progress','blocked',
                        'review','approved','rejected','completed','cancelled','archived')),
  risk_level          text NOT NULL DEFAULT 'low' CHECK (risk_level IN ('low','medium','high','critical')),
  inputs              jsonb NOT NULL DEFAULT '{}',
  acceptance_criteria text NOT NULL DEFAULT '',
  dependencies        uuid[] NOT NULL DEFAULT '{}',
  deadline            timestamptz,
  cost_ceiling        numeric(14,4),
  required_gates      text[] NOT NULL DEFAULT '{}',
  reviewer_outcome    jsonb,
  created_at          timestamptz NOT NULL DEFAULT now(),
  updated_at          timestamptz NOT NULL DEFAULT now(),
  -- "completed" needs a recorded reviewer outcome, not just the agent's claim.
  CHECK (status <> 'completed' OR reviewer_outcome IS NOT NULL)
);

-- ---------------------------------------------------------------------------
-- Approvals, budgets, costs
-- ---------------------------------------------------------------------------
CREATE TABLE approval_requests (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  task_id               uuid REFERENCES tasks(id),
  requested_by_agent_id uuid NOT NULL REFERENCES agents(id),
  gate                  text NOT NULL CHECK (gate IN ('G1','G2','G3','G4','G5','G7')),  -- G6 is never approvable in v1
  capability            text NOT NULL,
  action_payload_hash   text NOT NULL,
  exact_action_summary  text NOT NULL,
  reason                text NOT NULL DEFAULT '',
  data_involved         text NOT NULL DEFAULT '',
  cost_estimate         numeric(14,4),
  risk                  text NOT NULL,
  consequences          text NOT NULL DEFAULT '',
  status                text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected','expired','revoked','consumed')),
  decided_by            uuid REFERENCES owners(id),
  decided_at            timestamptz,
  consumed_at           timestamptz,
  expires_at            timestamptz NOT NULL DEFAULT now() + interval '72 hours',
  single_use            boolean NOT NULL DEFAULT true CHECK (single_use),
  created_at            timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX approval_requests_pending ON approval_requests (status) WHERE status = 'pending';

CREATE TABLE budgets (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  scope_type   text NOT NULL CHECK (scope_type IN ('global','department','project','agent','provider')),
  scope_id     text NOT NULL,
  period       text NOT NULL CHECK (period IN ('one_off','monthly')),
  currency     text NOT NULL DEFAULT 'EUR' CHECK (currency IN ('EUR','USD')),
  limit_amount numeric(14,4) NOT NULL CHECK (limit_amount >= 0),
  warn_at_pct  smallint NOT NULL DEFAULT 80 CHECK (warn_at_pct BETWEEN 1 AND 100),
  hard_stop    boolean NOT NULL DEFAULT true,
  committed    numeric(14,4) NOT NULL DEFAULT 0,
  spent_actual numeric(14,4) NOT NULL DEFAULT 0,
  status       text NOT NULL DEFAULT 'active' CHECK (status IN ('active','frozen','closed')),
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (scope_type, scope_id, period)
);

CREATE TABLE cost_entries (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kind        text NOT NULL CHECK (kind IN ('actual','committed','estimate','forecast')),
  agent_id    uuid REFERENCES agents(id),
  task_id     uuid REFERENCES tasks(id),
  provider    text,
  model       text,
  tokens_in   integer,
  tokens_out  integer,
  tool_calls  integer,
  runtime_ms  integer,
  amount      numeric(14,6) NOT NULL,
  currency    text NOT NULL CHECK (currency IN ('EUR','USD')),
  source      text,
  occurred_at timestamptz NOT NULL DEFAULT now(),
  -- An actual cost must cite where it came from (invoice, provider usage API).
  CHECK (kind <> 'actual' OR source IS NOT NULL)
);

-- ---------------------------------------------------------------------------
-- Emergency stop and kill switches
-- ---------------------------------------------------------------------------
CREATE TABLE system_control (
  id          boolean PRIMARY KEY DEFAULT true CHECK (id),   -- exactly one row
  global_stop boolean NOT NULL DEFAULT false,
  set_by      text,
  set_at      timestamptz,
  reason      text
);
INSERT INTO system_control (id) VALUES (true);

CREATE TABLE kill_switches (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  scope_type text NOT NULL CHECK (scope_type IN ('agent','project','department','provider')),
  scope_id   text NOT NULL,
  active     boolean NOT NULL DEFAULT true,
  reason     text NOT NULL,
  set_by     text NOT NULL,
  set_at     timestamptz NOT NULL DEFAULT now(),
  cleared_at timestamptz
);

-- ---------------------------------------------------------------------------
-- Audit log: append-only and hash-chained, enforced by the database.
-- ---------------------------------------------------------------------------
CREATE TABLE audit_events (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  seq_no              bigint NOT NULL UNIQUE,
  occurred_at         timestamptz NOT NULL,
  actor_type          text NOT NULL CHECK (actor_type IN ('owner','agent','system','anonymous')),
  actor_id            text,
  action              text NOT NULL,
  target_type         text,
  target_id           text,
  args_summary        jsonb NOT NULL DEFAULT '{}',    -- secrets redacted before insert
  approval_id         uuid,
  outcome             text NOT NULL CHECK (outcome IN ('allowed','refused','needs_approval','succeeded','failed')),
  confirmed_by_target boolean NOT NULL DEFAULT false,
  prev_hash           text NOT NULL,
  hash                text NOT NULL
);

CREATE FUNCTION audit_event_hash(
  p_prev_hash text, p_seq_no bigint, p_occurred_at timestamptz, p_actor_type text, p_actor_id text,
  p_action text, p_target_type text, p_target_id text, p_args jsonb, p_approval_id uuid,
  p_outcome text, p_confirmed boolean
) RETURNS text LANGUAGE sql IMMUTABLE AS $$
  SELECT encode(sha256(convert_to(concat_ws(chr(31),
    p_prev_hash, p_seq_no::text,
    to_char(p_occurred_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),
    p_actor_type, coalesce(p_actor_id, ''), p_action, coalesce(p_target_type, ''), coalesce(p_target_id, ''),
    p_args::text, coalesce(p_approval_id::text, ''), p_outcome, p_confirmed::text
  ), 'UTF8')), 'hex')
$$;

CREATE FUNCTION audit_events_before_insert() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  last_seq  bigint;
  last_hash text;
BEGIN
  -- Serialise writers so the chain has no forks.
  PERFORM pg_advisory_xact_lock(727274);
  SELECT seq_no, hash INTO last_seq, last_hash FROM audit_events ORDER BY seq_no DESC LIMIT 1;
  NEW.seq_no      := coalesce(last_seq, 0) + 1;
  NEW.prev_hash   := coalesce(last_hash, repeat('0', 64));
  NEW.occurred_at := date_trunc('microseconds', clock_timestamp());
  NEW.hash := audit_event_hash(NEW.prev_hash, NEW.seq_no, NEW.occurred_at, NEW.actor_type, NEW.actor_id,
    NEW.action, NEW.target_type, NEW.target_id, NEW.args_summary, NEW.approval_id, NEW.outcome,
    NEW.confirmed_by_target);
  RETURN NEW;
END $$;

CREATE TRIGGER audit_events_chain BEFORE INSERT ON audit_events
  FOR EACH ROW EXECUTE FUNCTION audit_events_before_insert();

CREATE FUNCTION audit_events_reject_change() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'audit_events is append-only (% refused)', TG_OP USING ERRCODE = 'insufficient_privilege';
END $$;

CREATE TRIGGER audit_events_no_update BEFORE UPDATE OR DELETE ON audit_events
  FOR EACH ROW EXECUTE FUNCTION audit_events_reject_change();
CREATE TRIGGER audit_events_no_truncate BEFORE TRUNCATE ON audit_events
  FOR EACH STATEMENT EXECUTE FUNCTION audit_events_reject_change();

-- Returns the first broken link, or no rows when the whole chain is intact.
CREATE FUNCTION audit_verify() RETURNS TABLE (seq_no bigint, problem text) LANGUAGE sql STABLE AS $$
  WITH ordered AS (
    SELECT e.*, lag(e.hash) OVER (ORDER BY e.seq_no) AS expected_prev,
           lag(e.seq_no) OVER (ORDER BY e.seq_no) AS prev_seq
    FROM audit_events e
  )
  SELECT o.seq_no,
    CASE
      WHEN o.prev_seq IS NULL AND o.seq_no <> 1 THEN 'chain does not start at 1'
      WHEN o.prev_seq IS NOT NULL AND o.seq_no <> o.prev_seq + 1 THEN 'gap in sequence'
      WHEN o.prev_hash <> coalesce(o.expected_prev, repeat('0', 64)) THEN 'prev_hash does not match'
      ELSE 'hash does not match contents'
    END
  FROM ordered o
  WHERE (o.prev_seq IS NULL AND o.seq_no <> 1)
     OR (o.prev_seq IS NOT NULL AND o.seq_no <> o.prev_seq + 1)
     OR o.prev_hash <> coalesce(o.expected_prev, repeat('0', 64))
     OR o.hash <> audit_event_hash(o.prev_hash, o.seq_no, o.occurred_at, o.actor_type, o.actor_id, o.action,
          o.target_type, o.target_id, o.args_summary, o.approval_id, o.outcome, o.confirmed_by_target)
  ORDER BY o.seq_no
  LIMIT 1
$$;
