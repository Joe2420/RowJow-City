# 0022 A department drafted from a plain sentence

Date: 23 Dec 2026. Status: merged 23 Dec 2026 (PR 38).

## Context

The master prompt asks that joe can propose a department in natural language, and that the system drafts its purpose, roles, budget, risks, success metrics and rules for his approval. Until now he filled in a name and a purpose himself.

## Decision

**A sentence fills in the form.** The free model on joe's PC (Ollama, `OLLAMA_MODEL`) drafts a name, what it is for, where it stands, its agent's name, goals, rules and risks. No paid model is used, so it works when the monthly budget is used up.

**A draft is not a department.** Nothing is made until joe presses "Add department", and its agent is hired only when he ticks that box. Only the request itself goes in the audit log.

**The answer is checked in code.** Names in use (also by closed departments) get a number, places must be a real main department, and long texts are cut. If the model names a department that may already do this, joe sees that before adding.

**No model, still a draft.** If Ollama is off, slow (2 minutes) or answers badly, joe gets his own sentence as the purpose and a name taken from it, and the console says so.

**Goals and rules are used, not only stored.** A department's agent gets them with every task. joe can change them in the department's Settings tab. The columns existed since the first migration, so there is no new one.

## Limits

- A hired agent can research and write reports, nothing more. The model is told this, so it should not plan more.
- A new department has no budget of its own. The Town's monthly budget and daily task limit hold for it.
- Tests use a scripted model. How good the drafts of qwen3:8b are has to be seen on joe's PC.
- Projects can already be proposed with only a name; the Researcher fills in the rest.
