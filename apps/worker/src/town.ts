/**
 * The worker's only door to the world: the Town API, called with an agent
 * token. The worker has no model key, no search account and no direct web
 * access; the gateway checks policy and budget on every call.
 */
export class TownError extends Error {
  constructor(readonly status: number, readonly code: string, message: string) {
    super(message);
  }
}

export interface SearchHit { title: string; url: string; snippet: string }
export interface FetchedSource { sourceId: string; url: string; finalUrl: string; title: string; truncated: boolean; untrustedText: string }
export interface TaskInfo { id: string; title: string; purpose: string; acceptanceCriteria: string; status: string; reviewing: boolean; reviewerOutcome: { verdict: string; notes: string } | null }
export interface StoredSource { id: string; url: string; final_url: string; title: string; untrusted_text: string }
export interface StoredReport { id: string; version: number; body_md: string; checks: { ok: boolean; problems: string[] } }

export interface Town {
  myTasks(): Promise<Array<{ id: string; title: string; status: string }>>;
  task(id: string): Promise<TaskInfo>;
  move(id: string, to: string, reviewerOutcome?: { verdict: "accepted" | "changes_requested" | "rejected"; notes: string }): Promise<void>;
  /** Park a task with a plain-language reason the owner can read. */
  block(id: string, note: string): Promise<void>;
  model(req: { taskId: string; purpose: string; system: string; user: string; maxTokens: number; effort: "low" | "medium" | "high"; jsonSchema?: Record<string, unknown> }): Promise<{ text: string; costUsd: number }>;
  search(taskId: string, query: string, max?: number): Promise<SearchHit[]>;
  fetch(taskId: string, url: string): Promise<FetchedSource>;
  sources(taskId: string): Promise<StoredSource[]>;
  submitReport(taskId: string, bodyMd: string): Promise<StoredReport>;
  report(taskId: string): Promise<StoredReport>;
}

export function townClient(baseUrl: string, token: string, f: typeof fetch = fetch): Town {
  async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
    const res = await f(new URL(path, baseUrl), {
      method,
      headers: { authorization: `Bearer ${token}`, ...(body === undefined ? {} : { "content-type": "application/json" }) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      signal: AbortSignal.timeout(15 * 60_000),
    });
    const text = await res.text();
    const data = text ? JSON.parse(text) : null;
    if (!res.ok) throw new TownError(res.status, data?.error ?? "error", `${method} ${path} -> ${res.status} ${data?.error ?? ""} ${data?.detail ?? ""}`.trim());
    return data as T;
  }
  return {
    myTasks: () => call("GET", "/agent/tasks"),
    task: (id) => call("GET", `/agent/tasks/${id}`),
    move: async (id, to, reviewerOutcome) => {
      await call("POST", `/agent/tasks/${id}/transition`, { to, ...(reviewerOutcome ? { reviewerOutcome } : {}) });
    },
    block: async (id, note) => {
      await call("POST", `/agent/tasks/${id}/transition`, { to: "blocked", note: note.slice(0, 500) });
    },
    model: (r) => call("POST", "/agent/model", {
      taskId: r.taskId, purpose: r.purpose, system: r.system, messages: [{ role: "user", content: r.user }],
      maxTokens: r.maxTokens, effort: r.effort, ...(r.jsonSchema ? { jsonSchema: r.jsonSchema } : {}),
    }),
    search: async (taskId, query, max = 6) => (await call<{ results: SearchHit[] }>("POST", "/agent/web/search", { taskId, query, max })).results,
    fetch: (taskId, url) => call("POST", "/agent/web/fetch", { taskId, url }),
    sources: (taskId) => call("GET", `/agent/tasks/${taskId}/sources`),
    submitReport: (taskId, bodyMd) => call("POST", `/agent/tasks/${taskId}/report`, { bodyMd }),
    report: (taskId) => call("GET", `/agent/tasks/${taskId}/report`),
  };
}
