import type { Capability } from "./capabilities.js";

/** Agent roles. The owner is a human principal, not a role an agent can hold. */
export const ROLES = [
  "chief_of_staff",
  "department_head",
  "project_lead",
  "specialist",
  "auditor",
] as const;

export type Role = (typeof ROLES)[number];

export function isRole(value: string): value is Role {
  return (ROLES as readonly string[]).includes(value);
}

/**
 * Role ceilings: the most any agent in the role can ever hold. Individual
 * grants sit at or below this. Gated capabilities appear here only where the
 * role may *ask* for them; the gate still needs owner approval every time.
 */
export const ROLE_CEILINGS: Record<Role, readonly Capability[]> = {
  chief_of_staff: [
    "org.read", "audit.read", "cost.read", "knowledge.read", "knowledge.write", "model.invoke",
    "task.create", "task.assign", "task.update", "townhall.draft", "doc.draft", "email.draft",
    "agent.propose", "budget.increase",
  ],
  department_head: [
    "org.read", "cost.read", "knowledge.read", "knowledge.write", "model.invoke", "web.search", "web.fetch",
    "task.create", "task.assign", "task.update", "townhall.draft", "doc.draft", "email.draft", "social.draft",
    "repo.read", "agent.propose",
  ],
  project_lead: [
    "org.read", "knowledge.read", "knowledge.write", "model.invoke", "web.search", "web.fetch",
    "task.create", "task.assign", "task.update", "doc.draft", "email.draft", "social.draft", "media.draft",
    "repo.read", "repo.branch.push", "repo.pr.open",
  ],
  specialist: [
    "cost.read", "knowledge.read", "knowledge.write", "model.invoke", "web.search", "web.fetch", "task.update",
    "doc.draft", "email.draft", "social.draft", "media.draft", "repo.read", "repo.branch.push",
    "repo.pr.open", "sandbox.exec", "deploy.preview", "paper.trade",
    "email.send", "social.post", "media.publish", "repo.merge.main", "deploy.production",
    "data.sensitive.read", "broker.data.read", "spend.commit",
  ],
  auditor: [
    "org.read", "audit.read", "cost.read", "knowledge.read", "model.invoke", "dissent.record", "doc.draft",
  ],
};

export function roleAllows(role: Role, cap: Capability): boolean {
  return ROLE_CEILINGS[role].includes(cap);
}
