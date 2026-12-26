-- Model calls that can wait go through Anthropic's batch service at half price.
-- One row per call that was sent. The answer is kept here, so it is not lost
-- when the Town is stopped while it is on its way.
CREATE TABLE model_batches (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  -- Anthropic's id; empty until the call was accepted.
  batch_id     text,
  agent_id     uuid NOT NULL REFERENCES agents(id),
  task_id      uuid REFERENCES tasks(id),
  meeting_id   uuid REFERENCES townhall_meetings(id),
  purpose      text NOT NULL,
  -- Hash of what the agent asked: asking the same again picks up this answer.
  request_hash text NOT NULL,
  -- For the audit log when the answer is in: model, lessons, notes and facts used.
  args         jsonb NOT NULL,
  -- Money held on each budget until then: [{"id": budget, "amount": in its own currency}].
  holds        jsonb NOT NULL,
  status       text NOT NULL DEFAULT 'sending' CHECK (status IN ('sending', 'waiting', 'ready', 'failed')),
  answer       jsonb,
  sent_at      timestamptz NOT NULL DEFAULT clock_timestamp(),
  ended_at     timestamptz,
  used_at      timestamptz,
  CHECK ((task_id IS NULL) <> (meeting_id IS NULL))
);
CREATE UNIQUE INDEX model_batches_open ON model_batches (request_hash) WHERE used_at IS NULL;
CREATE INDEX model_batches_waiting ON model_batches (sent_at) WHERE status = 'waiting';

-- Which work may wait for half price: the Town's own ('town'), also the owner's tasks ('all'), or none ('off').
ALTER TABLE townhall_settings ADD COLUMN half_price text NOT NULL DEFAULT 'town' CHECK (half_price IN ('town', 'all', 'off'));

GRANT SELECT, INSERT, UPDATE, DELETE ON model_batches TO rowjow_app;
