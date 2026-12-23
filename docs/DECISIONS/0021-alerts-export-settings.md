# 0021 Alerts, data export and a settings page

Date: 23 Dec 2026. Status: merged 23 Dec 2026 (PR 37).

## Context

The master prompt asks for key alerts and notifications, an export of the owner's data, and settings in one place. Problems were visible only to someone who opened the right panel, and the settings were spread over panels, the .env file and commands.

## Decision

**A bell in the header.** It lists the emergency stop, a failed backup, requests and Townhall decisions waiting for joe, a budget past its warning mark or used up, blocked tasks, and paused or proposed projects. The list is worked out from the Town's records each time, so nothing has to be ticked off: a solved alert goes away. The number counts only what joe hasn't looked at.

**One Settings page:** what the Town does by itself, monthly limits, backups, the export, which programs answer, and the models in use. Raising a limit takes a second click. Every change is in the audit log with the old value. Keys and addresses stay in the .env file; the page only says whether a key is there.

**"Back up now"** makes a backup that is kept until joe deletes it. The 14 automatic ones still replace each other.

**One ZIP with the Town's work:** reports as text, lists as CSV for Excel, and the files joe added. Logins, sessions and agent keys are left out by listing each column that goes in. Text that a spreadsheet could run as a formula is made harmless, because titles can come from web pages.

No migration and no model calls.

## Limits

- Alerts show while the console is open. Nothing is sent by mail or phone.
- The export is a copy to read. Restoring needs a database backup.
- The activity list in it holds the latest 50,000 entries.
