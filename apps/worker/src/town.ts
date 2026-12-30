import { Agent, fetch as undiciFetch } from "undici";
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
export interface TaskInfo { id: string; title: string; purpose: string; acceptanceCriteria: string; /** Only for departments the owner made: what they are for. */ department?: { name: string; purpose: string }; status: string; reviewing: boolean; reviewerOutcome: { verdict: string; notes: string } | null }
/** An accepted report on the same subject from earlier: background for planning, never a source to cite. */
export interface EarlierReport { title: string; date: string; untrustedText: string; sources: Array<{ title: string; url: string }> }
export interface StoredSource { id: string; url: string; final_url: string; title: string; untrusted_text: string }
export interface StoredReport { id: string; version: number; body_md: string; checks: { ok: boolean; problems: string[]; positions?: string[]; kind?: "code" | "media" | "paper" | "finance"; protected?: string[]; files?: string[]; renderVersion?: number; format?: string } }
export interface MediaChart { kind: "bar" | "line"; unit: string; labels: string[]; values: number[] }
export interface MediaScene { heading: string; bullets: string[]; narration: string; visual?: string; footage?: string; chart?: MediaChart }
export interface MediaBrief {
  source: { taskId: string; title: string; bodyMd: string } | null;
  voices: string[];
  formats: string[];
  themes?: string[];
  styleGuide?: { taskId: string; title: string; bodyMd: string } | null;
  /** The Video Lab's playbook: rules to follow and to test in this video. */
  videoRules?: string;
  enabled: boolean;
  /** Music moods with at least one track in the owner's library. */
  music?: string[];
  last: { version: number; title: string; voice: string; format: string; scenes: MediaScene[]; ok: boolean } | null;
}
export interface PaperPosition { id: string; asset: string; symbol: string; direction: "long" | "short"; indicators: string; entry: number; stop: number; target: number; thesis: string; openedAt: string; closedAt: string | null; reason: string | null; r: number | null }
export interface PaperBrief {
  enabled: boolean;
  /** False while paper trades are open and none has closed since the last look: wait, the Town watches them for free. */
  look?: boolean;
  closedSinceLastLook?: number;
  rules: { riskUsd: number; maxOpen: number; perTask: number; minRR: number; maxRR: number; minStop: number; maxStop: number; maxHoldHours: number };
  playbookAt: string | null;
  setups: Array<{ asset: string; indicators: string; verdict: string; trades: number; winRate: number; expectancy: number; recentExpectancy: number; unit: string }>;
  avoid: Array<{ asset: string; indicators: string; direction: string; losses: number; trades: number }>;
  markets: Array<{ asset: string; symbol: string; price: number; candles1h: Array<[number, number, number, number, number]> }>;
  unavailable: string[];
  open: PaperPosition[];
  recent: PaperPosition[];
  stats: { trades: number; wins: number; losses: number; winRate: number; totalR: number; avgR: number };
  mine: PaperPosition[];
  /** For the Auditor: the Lab's record of each trade's setup and the hourly prices, as they were when it opened. */
  evidence?: Array<{ positionId: string; setup: PaperBrief["setups"][number] | null; candles1h: Array<[number, number, number, number, number]> }>;
}
export interface PaperIdea { asset: string; direction: "long" | "short"; indicators: string; stop: number; target: number; thesis: string }
export interface MediaPosts { youtubeTitle?: string; youtubeDescription?: string; tiktok?: string; instagram?: string; x?: string }
export interface MediaQuality { score: number; pass: boolean; checks: Array<{ name: string; ok: boolean; detail: string; weight: number }> }
export interface MediaRender { version: number; ok: boolean; durationMs: number; bytes: number; output: string; pictures?: number; music?: string | null; footageClips?: number; quality?: MediaQuality | null }

export interface MeetingItem { id: string; position: number; kind: "review" | "department_report" | "finance" | "report"; department_id: string | null; source_task_id: string | null; title: string; body_md: string }
export interface MeetingProposal { id: string; item_id: string | null; department_id: string; department_name: string; kind: "implement" | "decide"; title: string; purpose: string; required_gates: string[]; auditor_stance: string | null; decision: string; measure?: string | null }
export interface MeetingView {
  meeting: { id: string; title: string; status: string; chief_summary: string; audit_notes: string };
  items: MeetingItem[];
  proposals: MeetingProposal[];
  departments: Array<{ id: string; name: string; purpose: string; parent: string | null; staffed: boolean }>;
  /** Ideas suggested at this meeting, for the Auditor. */
  ideas?: MeetingIdea[];
  /** For the Chief of Staff: how many new ideas are welcome, and what is already in the list. */
  pipeline?: { room: number; known: Array<{ title: string; status: string; note: string }> };
}
export interface MeetingIdea { id: string; title: string; problem: string; customer: string; idea: string; confidence: string; department_name: string | null }
export interface IdeaDraft { itemId: string | null; departmentId: string; title: string; problem: string; customer: string; idea: string; confidence: "low" | "medium" | "high" }
export type Measure = "finished" | "sentBack" | "rejected" | "blockedNow" | "costPerFinishedUsd";
export interface ProposalInput { itemId: string | null; departmentId: string; kind: "implement" | "decide"; title: string; purpose: string; gates: string[]; measure?: Measure | null }

export type CheckName = "typecheck" | "test:policy" | "test:worker" | "test:web" | "test:trading-lab" | "web:pages";
export interface CodeWorkspace { branch: string; baseSha: string; files: string[]; checks: CheckName[]; sandbox: boolean }
export interface CheckRun { check: CheckName; exitCode: number; timedOut: boolean; output: string; runtimeMs: number; diffHash: string }
export interface CodeDiff { patch: string; files: string[]; stat: string; hash: string; protected: string[]; secrets?: Array<{ file: string; line: number; rule: string; message: string }>;
  /** The Town's scan: secrets, blocking Semgrep findings and Biome errors on the lines this change adds. */
  findings?: string[] }

export interface Town {
  /**
   * The same line without waiting out a used-up budget or a busy model (set by `patient`). The Auditor
   * uses it, so one review that needs Claude doesn't hold up the free ones queued behind it.
   */
  hasty?: Town;
  myTasks(): Promise<Array<{ id: string; title: string; status: string }>>;
  task(id: string): Promise<TaskInfo>;
  move(id: string, to: string, reviewerOutcome?: { verdict: "accepted" | "changes_requested" | "rejected"; notes: string }, lesson?: string, facts?: Array<{ text: string; url: string }>): Promise<void>;
  /** Park a task with a plain-language reason the owner can read. */
  block(id: string, note: string): Promise<void>;
  /** Townhall meetings waiting for this agent: the Chief of Staff's to prepare, the Auditor's to review. */
  meetings(): Promise<Array<{ id: string; title: string; status: string }>>;
  meeting(id: string): Promise<MeetingView>;
  propose(id: string, body: { summary: string; proposals: ProposalInput[]; ideas?: IdeaDraft[] }): Promise<void>;
  auditMeeting(id: string, body: { notes: string; positions: Array<{ proposalId: string; stance: "agree" | "dissent"; reason: string }>; ideas?: Array<{ ideaId: string; stance: "agree" | "dissent"; reason: string }> }): Promise<void>;
  /** Software and Engineering: the task's private workspace and the tools inside it. */
  codeWorkspace(taskId: string): Promise<CodeWorkspace>;
  readFile(taskId: string, path: string): Promise<string>;
  writeFile(taskId: string, path: string, content: string | null): Promise<void>;
  runCheck(taskId: string, check: CheckName): Promise<CheckRun>;
  codeDiff(taskId: string): Promise<CodeDiff>;
  submitCode(taskId: string, summaryMd: string): Promise<StoredReport>;
  /** Video and Media: the brief (with the report it is based on), render a script, hand in. */
  mediaBrief(taskId: string): Promise<MediaBrief>;
  renderMedia(taskId: string, body: { title: string; voice: string; format?: "vertical" | "landscape"; theme?: string; music?: string; scenes: MediaScene[] }): Promise<MediaRender>;
  submitMedia(taskId: string, summaryMd: string, posts?: MediaPosts): Promise<StoredReport>;
  /** Trading OS paper desk: the brief, open checked paper trades, hand in. Paper only. */
  paperBrief(taskId: string): Promise<PaperBrief>;
  openPaper(taskId: string, ideas: PaperIdea[]): Promise<{ opened: PaperPosition[]; refused: Array<{ asset: string; direction: string; problems: string[] }> }>;
  submitPaper(taskId: string, summaryMd: string): Promise<StoredReport>;
  /** Finance and Operations: the Town's money figures (read only), hand in. */
  financeBrief(taskId: string): Promise<Record<string, unknown>>;
  submitFinance(taskId: string, summaryMd: string): Promise<StoredReport>;
  /** Shows the current step on the task while it runs. */
  progress(taskId: string, step: string): Promise<void>;
  /** A model call for a task, or for a Townhall meeting (exactly one of the two). */
  /** cacheChars: the first that many characters of `user` stay the same on the next call of this task (e.g. the sources), so they are cached. */
  model(req: { taskId?: string; meetingId?: string; purpose: string; system: string; user: string; cacheChars?: number; maxTokens: number; effort: "low" | "medium" | "high"; jsonSchema?: Record<string, unknown> }): Promise<{ text: string; costUsd: number }>;
  search(taskId: string, query: string, max?: number): Promise<SearchHit[]>;
  fetch(taskId: string, url: string): Promise<FetchedSource>;
  sources(taskId: string): Promise<StoredSource[]>;
  earlier(taskId: string): Promise<EarlierReport[]>;
  /** Where this agent was in the task when it was cut off (see saved.ts), or null. */
  saved(taskId: string): Promise<unknown>;
  /** Keep where the agent is now; `step` is for the owner to read. Null forgets it. */
  save(taskId: string, step: string, state: Record<string, unknown> | null): Promise<void>;
  submitReport(taskId: string, bodyMd: string): Promise<StoredReport>;
  report(taskId: string): Promise<StoredReport>;
}

/**
 * Node's built-in fetch gives up after 5 minutes without an answer, and the Town answers only once a check or a
 * local model is done. With more work side by side some of it lines up, so only our own time limit counts.
 */
let line: Agent | undefined;
const longFetch = ((url: string | URL, init?: RequestInit) =>
  undiciFetch(url, { ...(init as object), dispatcher: (line ??= new Agent({ headersTimeout: 0, bodyTimeout: 0 })) })) as unknown as typeof fetch;

export function townClient(baseUrl: string, token: string, f: typeof fetch = longFetch): Town {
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
    move: async (id, to, reviewerOutcome, lesson, facts) => {
      await call("POST", `/agent/tasks/${id}/transition`, { to, ...(reviewerOutcome ? { reviewerOutcome } : {}), ...(lesson ? { lesson: lesson.slice(0, 1000) } : {}), ...(facts?.length ? { facts: facts.slice(0, 10).filter((f) => f.text.length <= 1000 && f.url.length <= 2000) } : {}) });
    },
    block: async (id, note) => {
      await call("POST", `/agent/tasks/${id}/transition`, { to: "blocked", note: note.slice(0, 500) });
    },
    codeWorkspace: (id) => call("POST", `/agent/code/${id}/workspace`, {}),
    readFile: async (id, path) => (await call<{ content: string }>("POST", `/agent/code/${id}/read`, { path })).content,
    writeFile: async (id, path, content) => {
      await call("POST", `/agent/code/${id}/write`, { path, content });
    },
    runCheck: (id, check) => call("POST", `/agent/code/${id}/check`, { check }),
    codeDiff: (id) => call("GET", `/agent/code/${id}/diff`),
    submitCode: (id, summaryMd) => call("POST", `/agent/code/${id}/submit`, { summaryMd }),
    mediaBrief: (id) => call("GET", `/agent/media/${id}/brief`),
    renderMedia: (id, body) => call("POST", `/agent/media/${id}/render`, body),
    submitMedia: (id, summaryMd, posts) => call("POST", `/agent/media/${id}/submit`, { summaryMd, ...(posts ? { posts } : {}) }),
    paperBrief: (id) => call("GET", `/agent/paper/${id}/brief`),
    openPaper: (id, ideas) => call("POST", `/agent/paper/${id}/open`, { ideas }),
    submitPaper: (id, summaryMd) => call("POST", `/agent/paper/${id}/submit`, { summaryMd }),
    financeBrief: (id) => call("GET", `/agent/finance/${id}/brief`),
    submitFinance: (id, summaryMd) => call("POST", `/agent/finance/${id}/submit`, { summaryMd }),
    progress: async (id, step) => { await call("POST", `/agent/code/${id}/progress`, { step }).catch(() => undefined); },
    meetings: () => call("GET", "/agent/townhall"),
    meeting: (id) => call("GET", `/agent/townhall/${id}`),
    propose: async (id, body) => {
      await call("POST", `/agent/townhall/${id}/proposals`, body);
    },
    auditMeeting: async (id, body) => {
      await call("POST", `/agent/townhall/${id}/audit`, body);
    },
    model: async (r) => {
      const a = await call<{ pending: true } | { pending?: never; text: string; costUsd: number }>("POST", "/agent/model", {
      ...(r.taskId ? { taskId: r.taskId } : { meetingId: r.meetingId }), purpose: r.purpose, system: r.system, messages: [{ role: "user", content: r.user }],
      maxTokens: r.maxTokens, effort: r.effort, ...(r.jsonSchema ? { jsonSchema: r.jsonSchema } : {}), ...(r.cacheChars ? { cacheChars: r.cacheChars } : {}),
      });
      if (a.pending) throw new TownError(202, "answer_pending", "The answer is on its way, at half price.");
      return a;
    },
    search: async (taskId, query, max = 6) => (await call<{ results: SearchHit[] }>("POST", "/agent/web/search", { taskId, query, max })).results,
    fetch: (taskId, url) => call("POST", "/agent/web/fetch", { taskId, url }),
    earlier: (taskId) => call("GET", `/agent/tasks/${taskId}/earlier`),
    saved: async (taskId) => (await call<{ state: unknown }>("GET", `/agent/tasks/${taskId}/saved`)).state,
    save: async (taskId, step, state) => { await call("PUT", `/agent/tasks/${taskId}/saved`, { step: step.slice(0, 200), state }); },
    sources: (taskId) => call("GET", `/agent/tasks/${taskId}/sources`),
    submitReport: (taskId, bodyMd) => call("POST", `/agent/tasks/${taskId}/report`, { bodyMd }),
    report: (taskId) => call("GET", `/agent/tasks/${taskId}/report`),
  };
}
