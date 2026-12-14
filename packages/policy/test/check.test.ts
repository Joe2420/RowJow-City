import { describe, expect, it } from "vitest";
import {
  CAPABILITIES,
  ROLE_CEILINGS,
  ROLES,
  actionPayloadHash,
  canonicalJson,
  checkPolicy,
  isCapability,
  type PolicyInput,
} from "../src/index.js";

const now = new Date("2027-01-01T12:00:00Z");
const later = new Date("2027-01-02T12:00:00Z");
const earlier = new Date("2026-12-31T12:00:00Z");

function base(overrides: Partial<PolicyInput> = {}): PolicyInput {
  return {
    now,
    stopped: false,
    agent: { id: "a1", status: "active", role: "specialist" },
    grants: [{ capability: "web.fetch", scope: null, expiresAt: null, revokedAt: null }],
    budgets: [],
    approval: null,
    request: { capability: "web.fetch", scope: { type: "project", id: "p1" }, payloadHash: "h" },
    ...overrides,
  };
}

describe("checkPolicy", () => {
  it("allows a granted, ungated capability", () => {
    expect(checkPolicy(base())).toEqual({ outcome: "allow", capability: "web.fetch" });
  });

  it("refuses everything while the emergency stop is set, even approved actions", () => {
    const d = checkPolicy(
      base({
        stopped: true,
        grants: [{ capability: "email.send", scope: null, expiresAt: null, revokedAt: null }],
        approval: { id: "ap", capability: "email.send", agentId: "a1", payloadHash: "h", status: "approved", expiresAt: later },
        request: { capability: "email.send", scope: { type: "project", id: "p1" }, payloadHash: "h" },
      }),
    );
    expect(d).toEqual({ outcome: "deny", reason: "emergency_stop" });
  });

  it("refuses unknown agents, inactive agents and unknown capabilities", () => {
    expect(checkPolicy(base({ agent: null }))).toMatchObject({ outcome: "deny", reason: "unknown_agent" });
    for (const status of ["draft", "paused", "retired"] as const) {
      expect(checkPolicy(base({ agent: { id: "a1", status, role: "specialist" } }))).toMatchObject({
        reason: "agent_not_active",
      });
    }
    expect(
      checkPolicy(base({ request: { capability: "shell.anything", scope: { type: "global", id: "*" }, payloadHash: "h" } })),
    ).toMatchObject({ reason: "unknown_capability" });
  });

  it("refuses capabilities without a grant, with an expired grant, a revoked grant or a different scope", () => {
    expect(checkPolicy(base({ grants: [] }))).toMatchObject({ reason: "not_granted" });
    expect(
      checkPolicy(base({ grants: [{ capability: "web.fetch", scope: null, expiresAt: earlier, revokedAt: null }] })),
    ).toMatchObject({ reason: "not_granted" });
    expect(
      checkPolicy(base({ grants: [{ capability: "web.fetch", scope: null, expiresAt: null, revokedAt: earlier }] })),
    ).toMatchObject({ reason: "not_granted" });
    expect(
      checkPolicy(
        base({ grants: [{ capability: "web.fetch", scope: { type: "project", id: "p2" }, expiresAt: null, revokedAt: null }] }),
      ),
    ).toMatchObject({ reason: "not_granted" });
  });

  it("refuses a grant above the role ceiling (the auditor cannot fetch the web)", () => {
    const d = checkPolicy(base({ agent: { id: "a1", status: "active", role: "auditor" } }));
    expect(d).toMatchObject({ outcome: "deny", reason: "outside_role_ceiling" });
  });

  it("blocks every G6 trading capability, even with a grant and an owner approval", () => {
    for (const cap of ["trade.place", "funds.transfer", "broker.settings.change"]) {
      const d = checkPolicy(
        base({
          grants: [{ capability: cap, scope: null, expiresAt: null, revokedAt: null }],
          approval: { id: "ap", capability: cap, agentId: "a1", payloadHash: "h", status: "approved", expiresAt: later },
          request: { capability: cap, scope: { type: "global", id: "*" }, payloadHash: "h" },
        }),
      );
      expect(d).toEqual({ outcome: "deny", reason: "blocked_in_v1", gate: "G6" });
    }
  });

  it("asks for approval on a gated capability, and allows only the exact approved payload", () => {
    const grants = [{ capability: "email.send", scope: null, expiresAt: null, revokedAt: null }];
    const request = { capability: "email.send", scope: { type: "project" as const, id: "p1" }, payloadHash: "h1" };
    expect(checkPolicy(base({ grants, request }))).toEqual({ outcome: "needs_approval", gate: "G2", capability: "email.send" });

    const approval = { id: "ap", capability: "email.send", agentId: "a1", payloadHash: "h1", status: "approved" as const, expiresAt: later };
    expect(checkPolicy(base({ grants, request, approval }))).toEqual({ outcome: "allow", capability: "email.send", approvalId: "ap" });

    // Swapped payload, other agent, expired, consumed or pending approvals do not count.
    expect(checkPolicy(base({ grants, request: { ...request, payloadHash: "h2" }, approval }))).toMatchObject({ reason: "approval_mismatch" });
    expect(checkPolicy(base({ grants, request, approval: { ...approval, agentId: "a2" } }))).toMatchObject({ reason: "approval_mismatch" });
    expect(checkPolicy(base({ grants, request, approval: { ...approval, expiresAt: earlier } }))).toMatchObject({ reason: "approval_mismatch" });
    expect(checkPolicy(base({ grants, request, approval: { ...approval, status: "consumed" } }))).toMatchObject({ reason: "approval_mismatch" });
    expect(checkPolicy(base({ grants, request, approval: { ...approval, status: "pending" } }))).toMatchObject({ reason: "approval_mismatch" });
  });

  it("stops paid actions at the tightest hard budget", () => {
    const grants = [{ capability: "model.invoke", scope: null, expiresAt: null, revokedAt: null }];
    const request = { capability: "model.invoke", scope: { type: "provider" as const, id: "anthropic" }, payloadHash: "h", costEstimate: 1 };
    const roomy = { id: "g", limitAmount: 15, spentActual: 2, committed: 0, hardStop: true };
    const tight = { id: "a", limitAmount: 1, spentActual: 0.5, committed: 0, hardStop: true };
    const soft = { id: "s", limitAmount: 0, spentActual: 9, committed: 0, hardStop: false };
    expect(checkPolicy(base({ grants, request, budgets: [roomy, soft] }))).toMatchObject({ outcome: "allow" });
    expect(checkPolicy(base({ grants, request, budgets: [roomy, tight] }))).toMatchObject({ reason: "budget_exhausted" });
  });
});

describe("capability list", () => {
  it("every role ceiling names only real capabilities and never a G6 one", () => {
    for (const role of ROLES) {
      for (const cap of ROLE_CEILINGS[role]) {
        expect(isCapability(cap)).toBe(true);
        expect(CAPABILITIES[cap]).not.toHaveProperty("blocked");
      }
    }
  });

  it("every critical or high-risk capability is gated", () => {
    for (const [name, def] of Object.entries(CAPABILITIES)) {
      if (def.risk === "high" || def.risk === "critical") expect("gate" in def, name).toBe(true);
    }
  });

  it("no agent role can approve, change permissions or clear the emergency stop", () => {
    // Those are owner-only API actions; there is deliberately no capability for them.
    for (const forbidden of ["approval.decide", "permission.grant", "stop.clear", "stop.set"]) {
      expect(isCapability(forbidden)).toBe(false);
    }
  });
});

describe("payload hash", () => {
  it("is stable across key order and changes with the payload", () => {
    expect(canonicalJson({ b: 1, a: { d: 2, c: 3 } })).toBe('{"a":{"c":3,"d":2},"b":1}');
    expect(actionPayloadHash("email.send", { to: "x", body: "y" })).toBe(actionPayloadHash("email.send", { body: "y", to: "x" }));
    expect(actionPayloadHash("email.send", { to: "x" })).not.toBe(actionPayloadHash("email.send", { to: "z" }));
  });
});
