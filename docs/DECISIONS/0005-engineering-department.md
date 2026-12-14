# 0005 Software and Engineering: how the Engineer works safely

Date: 14 Dec 2026. Status: built in Phase 7 on joe's choice ("Software and Engineering" first, 14 Dec 2026); in review.

## Decision

The Engineer changes code only inside a private **workspace** per task: a clone of the repository at `origin/main`, on a new `agent/...` branch, kept in `.rowjow/work/` (git-ignored), never in joe's own checkout. It reaches the workspace only through the Town API, which checks policy on every call:

| Agent action | Capability | Notes |
| --- | --- | --- |
| Open the workspace, list and read files | `repo.read` (scope `repo:town`) | `.env*`, `.rowjow/`, `.git/`, keys and paths outside the workspace are refused. |
| Write or delete a file | `repo.branch.push` | Only while the task is assigned or in progress, never during or after review. |
| Run a check | `sandbox.exec` | Only named checks: `typecheck`, `test:policy`, `test:worker`, `test:web`, `test:trading-lab`. No free-form commands. |
| Hand in | `doc.draft` | The Town writes the report from the real diff and the check results; the Engineer adds only a summary. |

Checks run in Docker. A one-time **prepare** step downloads packages from the base lockfile (only the manifests are visible, so no agent code runs with a network). Every **check** then runs with no network, all capabilities dropped, a read-only root, memory and process limits, the workspace mounted read-only and copied in, and packages installed offline. A check result counts only for the exact patch it ran on (a hash of the diff).

The Auditor reviews code with its own prompt. It sends back any patch whose checks did not pass, without a model call, and rejects anything that weakens a safety control. Changes to the Town's own controls (policy, migrations, auth, audit, gateway, sandbox, CI, manifests) are marked **protected** in the report and the console.

Only the owner pushes, and only an accepted patch that has not changed since review, to its `agent/...` branch. Nothing merges or deploys; joe opens and merges the pull request on GitHub himself.

## Why

- Free-form shell access, GitHub tokens inside the sandbox, or agents pushing on their own would each let a mistake or a prompt injection leave the PC. Here the only thing that leaves is a branch joe pushes after two reviews.
- Named checks keep the sandbox's job small and auditable. API tests need Postgres and are not in the list yet; the typecheck covers `apps/api`.

## Not yet

- Engineers adding dependencies (the offline install uses the base lockfile).
- Other repositories than the Town's own (scope is `repo:town`).
- Running the API tests in the sandbox (needs a throwaway Postgres).
