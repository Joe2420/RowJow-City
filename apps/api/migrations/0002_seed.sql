-- Starting organisation (brief section 2): five departments, all "proposed"
-- until the owner activates them. Research and Strategy goes first (decision 7).
INSERT INTO departments (name, purpose, created_by) VALUES
  ('Research and Strategy', 'Research, analysis and strategy recommendations for the owner.', 'system:seed'),
  ('Software and Engineering', 'Builds and maintains the Town and other software.', 'system:seed'),
  ('Video and Media', 'Drafts media; publishing always needs owner approval.', 'system:seed'),
  ('Trading OS', 'Builds the Trading OS discipline coach. Paper trading only; no live trades, ever, in v1.', 'system:seed'),
  ('Finance and Operations', 'Tracks costs and revenue, keeping actual and forecast apart.', 'system:seed');

-- Monthly model spending cap confirmed by the owner on 13 Dec 2026: USD 15, hard stop.
-- Kept in USD because that is how the owner set it and how the provider bills.
INSERT INTO budgets (scope_type, scope_id, period, currency, limit_amount, warn_at_pct, hard_stop)
VALUES ('provider', 'anthropic', 'monthly', 'USD', 15, 80, true);
