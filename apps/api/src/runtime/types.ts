import type { Role } from "@rowjow/policy";

/**
 * The agent runtime the Town drives (Paperclip, RD-001). The Town stays the
 * system of record: the runtime only runs agents, and every call to it is made
 * by the Town API after its own policy checks.
 */
export interface AgentRuntime {
  readonly enabled: boolean;
  provisionAgent(input: { name: string; role: Role; title: string; monthlyBudgetCents: number }): Promise<{ runtimeAgentId: string }>;
  pauseAgent(runtimeAgentId: string): Promise<void>;
  resumeAgent(runtimeAgentId: string): Promise<void>;
  terminateAgent(runtimeAgentId: string): Promise<void>;
  /** Emergency stop: pause every given agent and the company, then cancel every live run. */
  haltAll(runtimeAgentIds: readonly string[]): Promise<{ cancelledRuns: number; pausedAgents: number }>;
  /** After the owner clears the stop. Agents stay paused until resumed one by one. */
  reopenCompany(): Promise<void>;
}

export class RuntimeError extends Error {
  constructor(message: string, readonly status?: number) {
    super(message);
  }
}

/** Used when PAPERCLIP_URL is not set: nothing runs, so there is nothing to stop. */
export const disabledRuntime: AgentRuntime = {
  enabled: false,
  provisionAgent: async () => {
    throw new RuntimeError("The agent runtime is not configured (set PAPERCLIP_URL).");
  },
  pauseAgent: async () => {},
  resumeAgent: async () => {},
  terminateAgent: async () => {},
  haltAll: async () => ({ cancelledRuns: 0, pausedAgents: 0 }),
  reopenCompany: async () => {},
};
