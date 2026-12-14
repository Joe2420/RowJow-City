-- Trading Lab learning loop (DECISIONS/0004). The Lab keeps its own copy of
-- joe's closed trades (from the read-only trades feed) and every playbook it
-- publishes, so changes can be compared and audited. No trading happens here.

CREATE TABLE trading_lab_trades (
  id         text PRIMARY KEY,           -- the journal app's trade id
  closed_at  timestamptz NOT NULL,
  trade      jsonb NOT NULL,             -- normalised Trade (packages/trading-lab)
  seen_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX trading_lab_trades_closed ON trading_lab_trades (closed_at);

CREATE TABLE trading_lab_playbooks (
  id           bigserial PRIMARY KEY,
  created_at   timestamptz NOT NULL DEFAULT now(),
  trades_seen  integer NOT NULL,
  playbook     jsonb NOT NULL,
  changes      jsonb NOT NULL DEFAULT '[]'
);

GRANT SELECT, INSERT, UPDATE ON trading_lab_trades TO rowjow_app;
GRANT SELECT, INSERT ON trading_lab_playbooks TO rowjow_app;
GRANT USAGE ON SEQUENCE trading_lab_playbooks_id_seq TO rowjow_app;
