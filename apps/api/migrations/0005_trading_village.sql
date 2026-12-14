-- Trading village (joe, 14 Dec 2026): Trading OS becomes a village of
-- sub-departments rather than a single building. The sub-departments come
-- from the projects inside joe's Rowjow Journal app. All start "proposed"
-- until the owner activates them, like every other department.
--
-- Trading Lab is WATCH ONLY (joe, 14 Dec 2026): the journal app runs its bots
-- and keeps improving its indicators on its own. The Lab takes that indicator
-- information to help the bot with ideas and proposals, but it never places,
-- changes or cancels a live order. This keeps the approved brief rule (no
-- live trades from the Town).

UPDATE departments
   SET purpose = 'Trading village: the Trading OS discipline coach and its sub-departments. Paper trading only; no live trades, ever, in v1.'
 WHERE name = 'Trading OS';

INSERT INTO departments (name, purpose, parent_id, risk_notes, created_by)
SELECT v.name, v.purpose, p.id, v.risk_notes, 'system:seed'
  FROM (VALUES
    ('Trade Journal',   'The journal core: trades, calendar, statistics, replay and AI chart reviews.', ''),
    ('Discipline Desk', 'Pre-trade gate, trading plan checklists and the risk and position size calculator.', ''),
    ('Trading Academy', 'Learn Hub, quizzes, the Journey, achievements and the leaderboard.', ''),
    ('Trading Lab',     'Takes the self-improving indicator information from the journal app to help its bot with ideas. Watch only.', 'The app runs the bot; the Lab never places, changes or cancels a live order and holds no trading keys.'),
    ('Backtesting',     'Strategy backtests, Monte Carlo runs and filter studies.', ''),
    ('Market Intel',    'News and economic calendar, alerts, sentiment, Trumpy and market observations.', 'Alerts that leave the Town (e.g. Discord) need owner approval.')
  ) AS v(name, purpose, risk_notes)
  CROSS JOIN (SELECT id FROM departments WHERE name = 'Trading OS') AS p;
