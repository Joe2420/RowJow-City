/**
 * The full capability list for Rowjow City v1 (decided: written in Phase 2).
 *
 * A capability is a narrow verb. An agent can only use a capability that is
 * (a) inside its role's ceiling and (b) granted to it, scoped, and unexpired.
 * Some capabilities also need a one-time owner approval through a gate, and
 * some are blocked outright.
 */

export const GATES = {
  G1: "Spend",
  G2: "External communication",
  G3: "Accounts and access",
  G4: "Production",
  G5: "Sensitive data",
  G6: "Trading and funds",
  G7: "Workforce",
} as const;

export type GateId = keyof typeof GATES;

export type RiskLevel = "low" | "medium" | "high" | "critical";

export interface CapabilityDef {
  readonly description: string;
  readonly risk: RiskLevel;
  /** Gate that needs a one-time, hash-bound owner approval each time. */
  readonly gate?: GateId;
  /** Blocked in v1 for everyone, including with owner approval (G6). */
  readonly blocked?: true;
  /** Whether the action costs money that must be checked against budgets. */
  readonly paid?: true;
}

export const CAPABILITIES = {
  // Reading and research
  "org.read": { description: "Read departments, agents, projects and tasks in scope", risk: "low" },
  "audit.read": { description: "Read the audit log in scope", risk: "low" },
  "cost.read": { description: "Read cost and budget records in scope", risk: "low" },
  "web.search": { description: "Run a web search through the tool gateway", risk: "low" },
  "web.fetch": { description: "Fetch a web page from an allow-listed domain (content is untrusted)", risk: "low" },
  "knowledge.read": { description: "Read the knowledge store in scope", risk: "low" },
  "knowledge.write": { description: "Write notes to the knowledge store in scope", risk: "low" },
  "model.invoke": { description: "Call a language model inside budget", risk: "medium", paid: true },

  // Tasks and planning
  "task.create": { description: "Create a task in scope", risk: "low" },
  "task.assign": { description: "Assign a task in scope", risk: "low" },
  "task.update": { description: "Update the status or notes of an assigned task", risk: "low" },
  "townhall.draft": { description: "Draft a Townhall agenda or report", risk: "low" },
  "dissent.record": { description: "Record dissent or an audit finding", risk: "low" },

  // Drafting (never sends)
  "doc.draft": { description: "Write a draft document as an artifact", risk: "low" },
  "email.draft": { description: "Write a draft email, stored, never sent", risk: "low" },
  "social.draft": { description: "Write a draft social post, stored, never posted", risk: "low" },
  "media.draft": { description: "Produce a draft media file as an artifact", risk: "low" },

  // Code and sandboxes
  "repo.read": { description: "Read a repository in scope", risk: "low" },
  "repo.branch.push": { description: "Push to a non-default branch in scope", risk: "medium" },
  "repo.pr.open": { description: "Open a pull request in scope", risk: "medium" },
  "sandbox.exec": { description: "Run commands in a per-task Docker sandbox", risk: "medium" },
  "deploy.preview": { description: "Deploy to staging on joe's PC", risk: "medium" },

  // Gated: G1 Spend
  "spend.commit": { description: "Make a purchase, subscription, contractor or ad payment", risk: "high", gate: "G1", paid: true },
  "budget.increase": { description: "Raise any budget limit", risk: "high", gate: "G1" },

  // Gated: G2 External communication
  "email.send": { description: "Send an email", risk: "high", gate: "G2" },
  "social.post": { description: "Publish a social post", risk: "high", gate: "G2" },
  "media.publish": { description: "Upload or publish media", risk: "high", gate: "G2" },
  "message.send": { description: "Send any message to a person outside the Town", risk: "high", gate: "G2" },

  // Gated: G3 Accounts and access
  "account.create": { description: "Create an account on any service", risk: "high", gate: "G3" },
  "account.settings.change": { description: "Change settings of an external account", risk: "high", gate: "G3" },
  "access.grant.external": { description: "Grant a third party access to anything", risk: "critical", gate: "G3" },

  // Gated: G4 Production
  "repo.merge.main": { description: "Merge to a default branch", risk: "high", gate: "G4" },
  "deploy.production": { description: "Deploy to production", risk: "critical", gate: "G4" },
  "dns.change": { description: "Change DNS", risk: "critical", gate: "G4" },
  "db.production.change": { description: "Change a production database", risk: "critical", gate: "G4" },

  // Gated: G5 Sensitive data
  "data.sensitive.read": { description: "Read personal, financial or customer data outside the task's scope", risk: "high", gate: "G5" },
  "data.personal.export": { description: "Export or delete personal data", risk: "critical", gate: "G5" },
  "broker.data.read": { description: "Connect a read-only broker data feed", risk: "high", gate: "G5" },

  // Gated: G7 Workforce
  "agent.propose": { description: "Propose a new agent or clone (creates an approval request)", risk: "high", gate: "G7" },
  "permission.widen.propose": { description: "Propose wider permissions for an agent", risk: "high", gate: "G7" },

  // Blocked in v1: G6 Trading and funds. Not approvable, even by the owner.
  "trade.place": { description: "Place a live order", risk: "critical", gate: "G6", blocked: true },
  "funds.transfer": { description: "Move funds", risk: "critical", gate: "G6", blocked: true },
  "broker.settings.change": { description: "Change brokerage account or risk settings", risk: "critical", gate: "G6", blocked: true },
  "paper.trade": { description: "Paper trade on historical or delayed data (no broker)", risk: "low" },
} as const satisfies Record<string, CapabilityDef>;

export type Capability = keyof typeof CAPABILITIES;

export function isCapability(value: string): value is Capability {
  return Object.prototype.hasOwnProperty.call(CAPABILITIES, value);
}

export function capabilityDef(cap: Capability): CapabilityDef {
  return CAPABILITIES[cap];
}
