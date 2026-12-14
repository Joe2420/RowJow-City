import type { Role } from "@rowjow/policy";
import { RuntimeError, type AgentRuntime } from "./types.js";

/** Town roles mapped onto Paperclip's fixed role list. The Town's own role ceilings stay authoritative. */
const ROLE_MAP: Record<Role, string> = {
  chief_of_staff: "ceo",
  department_head: "pm",
  project_lead: "pm",
  specialist: "researcher",
  auditor: "security",
};

export interface PaperclipOptions {
  baseUrl: string;
  boardKey: string;
  companyId: string;
  sandboxCommand: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

/** Thin client for the pinned Paperclip release. Only calls covered by spikes/paperclip/contract-check.mjs. */
export class PaperclipRuntime implements AgentRuntime {
  readonly enabled = true;
  private readonly f: typeof fetch;

  constructor(private readonly o: PaperclipOptions) {
    this.f = o.fetchImpl ?? fetch;
  }

  private async call<T>(method: string, path: string, body?: unknown): Promise<T> {
    let res: Response;
    try {
      res = await this.f(`${this.o.baseUrl}/api${path}`, {
        method,
        headers: { authorization: `Bearer ${this.o.boardKey}`, "content-type": "application/json", origin: this.o.baseUrl },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        signal: AbortSignal.timeout(this.o.timeoutMs ?? 10_000),
      });
    } catch (err) {
      throw new RuntimeError(`Paperclip unreachable: ${(err as Error).message}`);
    }
    const text = await res.text();
    if (!res.ok) throw new RuntimeError(`Paperclip ${method} ${path} -> ${res.status}: ${text.slice(0, 200)}`, res.status);
    return (text ? JSON.parse(text) : null) as T;
  }

  async provisionAgent(input: { name: string; role: Role; title: string; monthlyBudgetCents: number }) {
    const agent = await this.call<{ id: string; permissions?: { canCreateAgents?: boolean; canCreateSkills?: boolean } }>(
      "POST",
      `/companies/${this.o.companyId}/agents`,
      {
        name: input.name,
        role: ROLE_MAP[input.role],
        title: input.title,
        // Condition 3: agents can never create agents or skills.
        permissions: { canCreateAgents: false, canCreateSkills: false },
        // Condition 2: agents run only through the Town sandbox launcher.
        adapterType: "process",
        adapterConfig: { command: this.o.sandboxCommand, timeoutSec: 1800, graceSec: 10 },
        budgetMonthlyCents: input.monthlyBudgetCents,
      },
    );
    if (agent.permissions?.canCreateAgents !== false || agent.permissions?.canCreateSkills !== false) {
      // Never leave a runtime agent with powers the Town forbids.
      await this.terminateAgent(agent.id).catch(() => {});
      throw new RuntimeError("Paperclip did not apply the no-create permissions; agent terminated.");
    }
    // Created paused; the Town resumes it only when the owner activates the agent.
    await this.pauseAgent(agent.id);
    return { runtimeAgentId: agent.id };
  }

  async pauseAgent(id: string) {
    await this.call("POST", `/agents/${id}/pause`, {});
  }

  async resumeAgent(id: string) {
    await this.call("POST", `/agents/${id}/resume`, {});
  }

  async terminateAgent(id: string) {
    await this.call("POST", `/agents/${id}/terminate`, {});
  }

  async haltAll(runtimeAgentIds: readonly string[]) {
    const errors: string[] = [];
    // 1. Stop anything new from starting.
    await this.call("PATCH", `/companies/${this.o.companyId}`, { status: "paused" }).catch((e: Error) => errors.push(e.message));
    let pausedAgents = 0;
    await Promise.all(
      runtimeAgentIds.map((id) => this.pauseAgent(id).then(() => pausedAgents++, (e: Error) => errors.push(e.message))),
    );
    // 2. Cancel what is running. The sandbox launcher gives each run 10s, then kills it.
    let cancelledRuns = 0;
    try {
      const live = await this.call<unknown>("GET", `/companies/${this.o.companyId}/live-runs`);
      const runs = (Array.isArray(live) ? live : ((live as { runs?: unknown[] })?.runs ?? [])) as Array<{ id: string }>;
      await Promise.all(
        runs.map((r) => this.call("POST", `/heartbeat-runs/${r.id}/cancel`, {}).then(() => cancelledRuns++, (e: Error) => errors.push(e.message))),
      );
    } catch (e) {
      errors.push((e as Error).message);
    }
    if (errors.length) throw new RuntimeError(`Emergency stop reached Paperclip only partly: ${errors.join("; ").slice(0, 500)}`);
    return { cancelledRuns, pausedAgents };
  }

  async reopenCompany() {
    await this.call("PATCH", `/companies/${this.o.companyId}`, { status: "active" });
  }
}
