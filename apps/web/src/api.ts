/** Typed client for the Town API. Same-origin only; the session is an httpOnly cookie. */

export interface Department { id: string; name: string; purpose?: string; status?: string; parent_id?: string | null; /** Has work of its own in the Town's code: fixed name, own agents, never closed. */ built_in?: boolean; success_metrics?: string[]; operating_rules?: string; risk_notes?: string }
export interface DepartmentPlan { successMetrics: string[]; operatingRules: string; riskNotes: string }
export interface DraftedDepartment { by: "model" | "plain"; note: string | null; overlaps: { id: string; name: string } | null; draft: DepartmentPlan & { name: string; purpose: string; agentName: string; parentId: string | null } }
export interface Agent {
  id: string; display_name: string; role: string; department_id: string | null; status: string;
  mission: string; parent_agent_id: string | null; runtime_agent_id: string | null;
}
export interface AgentRight { capability: string; description: string; gate: string | null; scope: string | null; scopeType: string | null; scopeId: string | null; grantId: string | null }
export interface AgentProfile {
  results: { finished: number; reviewed: number; back: number; costUsd: number; reviewsDone: number; reviewsBack: number };
  weeks: { week: string; finished: number; back: number; costUsd: number }[];
  rights: AgentRight[]; limit: { usd: number; spentUsd: number } | null; recent: TownEvent[];
}
/** Reviewed tasks: how many ever came back, and the agent's model cost per task. */
export interface InstructionScore { tasks: number; back: number; costUsd: number | null }
export interface InstructionsView {
  usesModel: boolean; currentId: string | null; without: InstructionScore;
  versions: Array<InstructionScore & { id: string; no: number; text: string; createdAt: string }>;
}
export interface Lesson {
  id: string; text: string; status: "waiting" | "testing" | "kept" | "dropped" | "off"; result: string; tried: number;
  before_tasks: number | null; before_back: number | null; source_task_id: string | null; source_title: string | null; created_at: string;
}
export interface AgentMemory {
  id: string; kind: "works" | "avoid"; source: "auditor" | "owner" | "townhall"; text: string;
  taskId: string | null; taskTitle: string | null; createdAt: string; /** Set once it was forgotten. */ removedWhy: string | null;
  /** Tasks it was looked up for; how many of those were reviewed, and how many ever came back. */
  used: number; reviewed: number; back: number;
}
export interface AgentMemoryView { /** Tasks before which this agent looked in its memory. */ checks: number; memories: AgentMemory[] }
export interface Task {
  id: string; title: string; status: string; department_id: string; lead_agent_id: string | null;
  assignees: string[]; priority: number; risk_level: string; required_gates: string[];
  reviewer_outcome: { verdict: string; notes?: string } | null; updated_at: string;
  status_note?: string;
  /** Set once the Town tried stuck work a second time by itself. */
  inputs?: { secondTry?: { why: string } };
  /** Tasks this one waits for, and whether it starts by itself once they are accepted. */
  dependencies?: string[]; start_when_ready?: boolean;
}
export interface Repeat {
  id: string; title: string; purpose: string; departmentId: string; projectId: string | null; project: string | null;
  every: "day" | "week" | "month"; firstOn: string; nextOn: string; active: boolean; lastTaskId: string | null; runs: number;
  /** Why it hasn't started although its day has come. */ waits: string | null;
}
export interface Approval {
  id: string; task_id: string | null; requested_by_agent_id: string; gate: string; capability: string;
  exact_action_summary: string; reason: string; risk: string; consequences: string; cost_estimate: string | null;
  status: string; expires_at: string; created_at: string;
}
export interface StopState { globalStop: boolean; stopFile: boolean; setBy?: string | null; reason?: string | null }
export interface KillSwitch { id: string; scope_type: string; scope_id: string; reason: string; set_at: string }
export interface TownEvent {
  seq_no: string; occurred_at: string; actor_type: string; actor_id: string | null; action: string;
  target_type: string | null; target_id: string | null; outcome: string; args_summary: Record<string, unknown> | null;
}

export interface Citations { ok: boolean; cited?: number[]; problems: string[]; citedParagraphShare?: number; kind?: "code" | "media" | "paper" | "finance"; files?: string[]; protected?: string[]; renderVersion?: number; format?: "vertical" | "landscape" }
export interface CodeInfo { workspace: { branch: string; base_sha: string; pushed_sha: string | null; push_url: string | null; pushed_at: string | null } }
export interface TaskDetail {
  task: Task & { purpose?: string | null; reviewed_by?: string | null };
  waitsFor?: { id: string; title: string; state: "done" | "stopped" | "waiting" }[];
  /** Where the agent goes on when the task was cut off. */
  /** For a blocked task: who goes on with it, in plain words. */
  stuck?: { next: "town" | "new month" | "owner"; text: string } | null;
  savedStep?: { step: string; savedAt: string } | null;
  /** What each agent on it looked up in its own memory before starting. */
  memory?: { agentId: string; agent: string; checkedAt: string; found: { kind: "works" | "avoid"; text: string }[] }[];
  report: { id: string; version: number; author_id: string; body_md: string; checks: Citations; created_at: string } | null;
  sources: { id: string; url: string; final_url: string; title: string | null; chars: number; fetched_at: string }[];
  cost: { usd: number; modelCalls: number };
}
export interface Budget {
  scope_type: string; scope_id: string; /** The agent's, for an agent's own limit. */ name?: string | null; period: string; currency: string; limit_amount: string;
  spent_actual: string; committed: string; warn_at_pct: number; hard_stop: boolean;
  /** When the owner last started this cap again after a top-up. */
  reset_at?: string | null;
}
export interface Costs { budgets: Budget[]; topTasks: { id: string; title: string; usd: string; calls: string }[]; modelUsdThisMonth?: number }
/** Video and Media: each render, newest first; the newest also says how many scene pictures are waiting on the PC. */
export interface MediaRender { version: number; title: string; voice?: string; format: "vertical" | "landscape"; ok: boolean; duration_ms: number; script: unknown[]; music: string | null; pictures: number; charts?: number; rerender_of: number | null; picturesReady?: number;
  /** Footage edit: stock clips used, the quality gate, and whether a voice-only copy exists. */
  footage_clips?: number; quality_score?: number | null; quality?: { score: number; pass: boolean; checks: { name: string; ok: boolean; detail: string }[] } | null; voice_only?: boolean;
}
export interface MediaLibrary { moods: { mood: string; tracks: number }[]; voices?: string[]; musicFolder: string; picturesFolder: string }
export interface OwnScene { heading: string; narration: string; footage?: string }

/** Phase 6: the Townhall. */
export type MeetingStatus = "preparing" | "auditing" | "open" | "closed" | "cancelled";
export interface MeetingSummary { id: string; title: string; status: MeetingStatus; created_at: string; closed_at: string | null; proposals: number; pending: number; dissent: number; waiting_since?: string | null }
export interface MeetingItem { id: string; position: number; kind: "review" | "department_report" | "finance" | "report"; department_id: string | null; source_task_id: string | null; title: string; body_md: string }
export interface Proposal {
  id: string; item_id: string | null; department_id: string; department_name: string; kind: "implement" | "decide"; title: string; purpose: string;
  required_gates: string[]; auditor_stance: "agree" | "dissent" | null; decision: "pending" | "approved" | "rejected" | "deferred";
  decision_note: string; follow_up_task_id: string | null;
  /** The scorecard number it should move; the next Townhall checks it. */
  measure?: string | null;
}
export interface Dissent { id: string; proposal_id: string | null; agent_id: string; body: string; created_at: string }
export interface MeetingDetail {
  meeting: { id: string; title: string; status: MeetingStatus; chief_summary: string; audit_notes: string; minutes_md: string; created_at: string; closed_at: string | null };
  items: MeetingItem[];
  proposals: Proposal[];
  dissent: Dissent[];
  cost: { usd: number; modelCalls: number };
  /** Since when its half-price answer is on its way. */
  waitingSince?: string | null;
}

/** Phase 8 groundwork: ideas and projects. Estimates are never results. */
export interface Opportunity {
  id: string; title: string; problem: string; customer: string; idea: string; department_id: string | null; department_name: string | null;
  evidence: { note: string; url: string | null; taskId: string | null }[]; confidence: "low" | "medium" | "high";
  expected_cost_eur: string | null; expected_upside: string; risks: string[]; validation_steps: string[];
  status: "idea" | "researching" | "validating" | "approved" | "parked" | "dropped"; decision_note: string;
  research_task_id: string | null; research_status: string | null; project_id: string | null; created_by?: string;
}
export interface OpportunityInput { title: string; problem?: string; customer?: string; idea?: string; departmentId?: string | null; confidence?: "low" | "medium" | "high"; expectedCostEur?: number | null; expectedUpside?: string }
export interface Project {
  id: string; name: string; department_id: string; department_name: string; target_problem: string; status: "proposed" | "active" | "paused" | "completed" | "killed" | "archived";
  owner_name: string; validation_milestone: string; success_metrics: string[]; risk_register: string[]; kill_criteria: string;
  monthly_budget_eur: string | null; kill_by: string | null; max_spend_eur: string | null; validated_at: string | null; status_note: string;
  spend: { totalEur: number; monthEur: number };
  /** Real money only: booked income, and income minus everything it cost. */
  money: { earnedEur: number; netEur: number; last30NetEur: number };
  /** The Town's suggestion to raise or lower its monthly budget, from real results. */
  reinvest: { kind: "raise" | "lower"; from: number; to: number; maxSpendEur: number; why: string } | null;
  stopRule: string | null; stopped: boolean; openTasks: number; doneTasks: number;
  /** Plan fields still empty, and the status of the research task filling them in. */
  missing: string[]; fill_task_id: string | null; researchStatus: string | null;
}
/** Only the name is needed: Research fills in whatever is left empty. */
export interface ProjectInput {
  opportunityId?: string | null; name: string; departmentId?: string | null; targetProblem?: string; ownerName?: string; validationMilestone?: string;
  successMetrics?: string[]; risks?: string[]; killCriteria?: string; killBy?: string | null; maxSpendEur?: number | null; monthlyBudgetEur?: number | null;
}

/** Income stage E1: the money ledger. All figures EUR; only "actual" rows count in net. */
export interface MoneyFigures {
  revenue: number; costs: number; internalIn: number; internalOut: number; net: number;
  avoidedCost: number; ownerTransfers: number; forecastRevenue: number; forecastCosts: number;
}
export interface DepartmentPnl { departmentId: string | null; name: string; parentId: string | null; own: MoneyFigures; total: MoneyFigures; trailing30Net: number; sign: "green" | "grey" | "red" }
/** The bots' demo trades: evidence, never income. Sum of pnl in each account's own currency. */
export interface PaperResults {
  departmentId: string | null; label: "paper"; trades: number; wins: number; losses: number; winRate: number; pnl: number; markedReal: number;
  byAsset: { asset: string; trades: number; winRate: number; pnl: number }[];
}
export interface PnlReport { currency: "EUR"; usdPerEur: number; from: string; to: string; departments: DepartmentPnl[]; town: MoneyFigures; paper?: PaperResults }

/** Trading Lab playbook (packages/trading-lab): what works per pair, what was dropped, what to avoid. */
export interface SetupScore {
  asset: string; indicators: string; trades: number; wins: number; losses: number; winRate: number;
  expectancy: number; recentExpectancy: number; unit: "R" | "pnl"; verdict: "keep" | "testing" | "dump"; reason: string;
}
export interface LossPattern { asset: string; indicators: string; direction: "long" | "short"; timeframe: string | null; session: string | null; trades: number; losses: number; lastLossAt: string }
export interface LabPlaybook {
  id: string; created_at: string; trades_seen: number;
  playbook: { generatedAt: string; tradesSeen: number; keep: SetupScore[]; testing: SetupScore[]; dump: SetupScore[]; avoid: LossPattern[]; research?: LabResearch };
}
/** Video Lab: trends, the video playbook and joe's real results. */
export interface VideoLabView {
  topics: string[]; youtubeKey: boolean;
  study: { id: string; videos: number; created_at: string } | null;
  winners: Array<{ video_id: string; title: string; duration_s: number; views_per_day: string }>;
  rules: Array<{ key: string; label: string; kind: string; status: "keep" | "testing" | "dump"; trend_lift: string | null; reason: string; score?: { reason: string; withVideos: number; withoutVideos: number; withScore: number | null; withoutScore: number | null; by?: "watched" | "views" } }>;
  hosts?: { videos: { rex: number; koda: number }; said: string };
  videos: Array<{ task_id: string; version: number; title: string; duration_ms: number; rules: string[]; results: Array<{ platform: string; views: number; avg_view_pct: number | null }> }>;
}
/** The Lab's checks on trades it never learned from (older playbooks have none). */
export interface LabReadiness {
  bot: string; asset: string; status: "ready" | "forward_testing" | "failed_forward" | "not_yet"; reasons: string[];
  stats: { trades: number; expectancy: number; winRate: number; profitFactor: number | null; maxDrawdownR: number; worstLosingRun: number; totalR: number };
  checkExp: number | null; qualifiedAt: string | null; forwardTrades: number; forwardExp: number | null;
}
export interface LabFilter { family: string; filter: string; keeps: number; checkTrades: number; checkExp: number; checkExpWithout: number; result: "helps" | "no_help" | "too_early" }
export interface LabResearch { readiness: LabReadiness[]; filters: LabFilter[]; outOfSample: { bot: string; asset: string; checkExp: number; holds: boolean | null }[] }
export interface MoneyEntryInput {
  departmentId: string | null; projectId?: string; kind: "revenue" | "cost" | "avoided_cost" | "owner_transfer"; status: "forecast" | "pending" | "actual";
  amount: number; currency?: "EUR" | "USD"; source?: string; externalRef?: string; product?: string; note?: string;
}
export interface InternalInput { fromDepartmentId: string; toDepartmentId: string; amount: number; note: string }

/** Townhall autopilot: what the Townhall decides by itself, and what it left for joe. */
export interface AutopilotStatus {
  autopilot: boolean; idleWork: boolean; maxAutoTasksPerDay: number; autoTasksToday: number;
  pace: { ok: boolean; spent: number; allowedByToday: number; cap: number | null };
  /** What the next Townhall waits for, in plain words. */
  nextTownhall?: { why: string; reportsWaiting: number };
}
export interface WaitingProposal {
  id: string; meeting_id: string; meeting_title: string; meeting_status: string; department_id: string; department_name: string;
  kind: "implement" | "decide"; title: string; purpose: string; required_gates: string[]; auditor_stance: "agree" | "dissent" | null; waiting_reason: string; created_at: string;
}

export class ApiError extends Error {
  constructor(readonly status: number, readonly code: string) {
    super(`${status} ${code}`);
  }
}

/** A File is sent as it is; anything else as JSON. */
async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
  const raw = body instanceof Blob;
  const res = await fetch(path, {
    method,
    credentials: "same-origin",
    headers: body === undefined ? {} : { "content-type": raw ? "application/octet-stream" : "application/json" },
    ...(body === undefined ? {} : { body: raw ? body : JSON.stringify(body) }),
  });
  const text = await res.text();
  const data = text ? JSON.parse(text) : null;
  if (!res.ok) throw new ApiError(res.status, (data && ((typeof data.detail === "string" && data.detail) || (data.error as string))) || res.statusText);
  return data as T;
}

export type ChannelPlatform = "tiktok" | "youtube";
export interface ChannelPost {
  id: string; taskId: string; version: number; voice: string; title: string; caption: string; hashtags: string[]; goesAt: string; lookFirst: string | null; approved: boolean; mayGoOut: boolean;
  deliveries: { platform: ChannelPlatform; status: "waiting" | "sending" | "scheduled" | "posted" | "failed"; error: string | null; url: string | null; dueAt: string | null; postedAt: string | null }[];
  results: { platform: string; views: number | string; likes: number | string | null; comments: number | string | null; shares: number | string | null }[];
}
export interface ChannelSettings { autoPublish: boolean; autoMake: boolean; platforms: ChannelPlatform[]; days: number[]; postTime: string; timezone: string; theme: string; keepReady: number; makeFrom: number; makeTo: number }
export interface ChannelView {
  connected: boolean; making: boolean; canMake: boolean; settings: ChannelSettings;
  service: { at: string; accounts: { platform: ChannelPlatform; name: string; ok: boolean; problem: string | null }[]; error: string | null } | null;
  posts: ChannelPost[]; topics: { id: string; topic: string; madeBy: "owner" | "town" }[];
  ready: { taskId: string; title: string; pick: string | null; versions: { version: number; voice: string }[] }[];
}

export interface TownAlert {
  id: string; level: "urgent" | "warn" | "info"; title: string; detail: string;
  open: { kind: "task"; id: string } | { kind: "agent"; id: string } | { kind: "department"; id: string } | { kind: "hall" } | { kind: "projects" } | { kind: "settings" };
}
/** Costs that come back every month or year, and what the Town must earn in a month to pay for itself. */
export interface FixedCosts {
  costs: { id: string; name: string; departmentId: string | null; amount: number; currency: "EUR" | "USD"; every: "month" | "year"; nextOn: string }[];
  breakEven: { fixedEur: number; modelsEur: number; neededEur: number };
}
/** The Town at a glance, from its own records (apps/api/src/town-now.ts). */
export interface TownNow {
  at: string;
  running: { kind: "video" | "task" | "review" | "townhall" | "answers"; title: string; who: string | null; since: string | null; taskId: string | null }[];
  restart: { ok: boolean; why: string };
  next: { what: string; when: string | null; why: string }[];
  done: { taskId: string; title: string; at: string }[];
  weeks: { week: string; finished: number; back: number; costUsd: number; posted: number; views: number }[];
  trend: { word: "better" | "worse" | "mixed" | "the same" | "too early"; said: string };
  money: { revenue: number; costs: number; net: number };
}
export type HalfPrice = "town" | "all" | "off";
export interface SettingsView {
  models: { use: string; model: string }[];
  /** Work that waits for an answer at half price: the Town's own, all of it, or none. */
  halfPrice?: { mode: HalfPrice; available: boolean; calls: number; savedUsd: number };
  taskLimit: { calls: number; usd: number };
  backups: { everyHours: number; files: { name: string; automatic: boolean; at: string; bytes: number }[] };
}
export interface ServiceState { name: string; for: string; state: "running" | "not running" | "off" | "set" | "not set" }

export interface TaskNotesView {
  comments: { id: string; body: string; created_at: string }[];
  /** readable: an agent can read its text. */
  files: { id: string; name: string; bytes: number; readable: boolean; created_at: string }[];
}

export interface KnownFact {
  id: string; text: string; sourceUrl: string; sourceTitle: string | null; sourceTaskId: string; sourceTask: string;
  checkedAt: string; /** Checked too long ago: agents no longer get it. */ stale: boolean; corrected: boolean;
}
export interface KnowledgeView {
  maxNotes: number;
  notes: { id: string; text: string; department: string | null; project: string | null; createdAt: string }[];
  facts: KnownFact[];
  removed: { id: string; kind: "note" | "fact"; text: string; why: string; removedAt: string }[];
}

export interface SearchHit {
  kind: "task" | "report" | "source" | "project" | "idea" | "decision" | "lesson" | "memory" | "knowledge" | "comment" | "file";
  id: string; title: string; snippet: string; status: string; at: string;
  open: { kind: "task" | "agent"; id: string } | { kind: "hall" } | { kind: "projects" } | { kind: "knowledge" };
}

/** Trading village: the backtest agent's runs and the village board. Everything here is simulated; nothing trades. */
export interface BtStats {
  trades: number; wins: number; losses: number; winRate: number; netR: number; avgR: number; profitFactor: number | null;
  netUsd: number; returnPct: number; maxDrawdownPct: number; sharpe: number | null; avgBars: number; exposurePct: number;
  longestLosingStreak: number; longs: number; shorts: number; feesUsd: number;
}
export type BtVerdict = "promising" | "mixed" | "overfit" | "losing" | "too_few_trades";
export interface BtTrade {
  n: number; side: "long" | "short"; entryBar: number; entryT: number; entry: number; exitBar: number; exitT: number; exit: number;
  stop: number; target: number; qty: number; riskUsd: number; reason: "stop" | "target" | "time" | "end"; feesUsd: number;
  pnlUsd: number; r: number; bars: number; equityAfter: number; maeR: number; mfeR: number; oos: boolean;
}
export interface BtRunSummary {
  id: string; rank: number; strategy: string; name: string; verdict: BtVerdict; reason: string;
  /** Picked settings for a standard strategy; the whole recipe for a library strategy; indicator and coin for yours. */
  params: Record<string, unknown>;
  description: string; inSample: BtStats; outOfSample: BtStats; stats: BtStats;
}
export interface BtRun extends BtRunSummary {
  trades: BtTrade[]; equity: number[]; overlays: Record<string, Array<number | null>>; tried: Array<{ params: Record<string, number>; netR: number; trades: number }>;
}
export interface BtBatchSummary {
  id: string; created_at: string; source: "agent" | "owner"; agent?: "backtester" | "strategies" | "indicators" | "critic" | null; symbol: string; interval_min: number; reason: string; family: string | null;
  from_t: string; to_t: string; bars: number; runs: BtRunSummary[];
}
export interface BtBatch extends Omit<BtBatchSummary, "runs"> { candles: Array<[number, number, number, number, number]>; runs: BtRun[] }
export interface BtList { enabled: boolean; running: boolean; everyHours: number; agent: { name: string; bars: number; maxTargets: number }; batches: BtBatchSummary[] }
export type LibStatus = "testing" | "approved" | "rejected" | "retired";
export interface LibAggregate { markets: number; profitableMarkets: number; learnTrades: number; learnR: number; unseenTrades: number; unseenR: number; unseenPf: number | null }
export interface LibMarket { symbol: string; intervalMin: number; real?: { trades: number; netR: number }; learn: { trades: number; netR: number }; unseen: { trades: number; netR: number; profitFactor: number | null }; match?: { real: number; matched: number; copyTrades: number; rate: number | null } }
export interface LibStrategy {
  key: string; name: string; kind: "recipe" | "indicator"; origin: string; source: string | null; parentKey: string | null;
  status: LibStatus; reason: string | null; since: string | null; lastChecked: string | null; checks: number; description: string;
  evidence: {
    selection?: LibAggregate; holdout?: LibAggregate | null; markets?: LibMarket[];
    match?: { real: number; matched: number; copyTrades: number; rate: number | null; copyInSpan?: number; copyInSpanR?: number; realR?: number }; realTrades?: number;
    real?: { trades: number; netR: number; avgR: number | null; winRate: number | null }; untested?: string[]; assumed?: string[];
  } | null;
}
export interface LibraryView { strategies: LibStrategy[]; lastPass: string | null; counts: Record<LibStatus, number>; catalogSize: number }
export interface VillageHouse { name: string; status: "working" | "idle" | "attention"; headline: string; lines: string[] }
export type DeskStatus = "working" | "watching" | "waiting" | "idle" | "off";
export interface DeskAgent { key: string; name: string; house: string; kind: "code" | "agent"; status: DeskStatus; doing: string; last: { at: string; text: string } | null; next: string | null }
export interface DeskEvent { at: string; agent: string; text: string; tone: "good" | "bad" | "info" }
export interface DeskTrade { at: string; source: "paper" | "bot"; asset: string; side: "long" | "short"; open: boolean; r: number | null; by: string; detail: string }
export interface TradingDesk { agents: DeskAgent[]; activity: DeskEvent[]; trades: DeskTrade[]; generatedAt: string }
export interface TradingFloor extends TradingDesk {
  ticker: Array<{ symbol: string; intervalMin: number; last: number; changePct: number; at: string }>;
  tradeOfDay: { asset: string; direction: "long" | "short"; indicators: string; expectancy: number; trades: number; winRate: number; verdict: string; plan: { entry: number; stop: number; target: number; from: string } | null } | null;
  paperAccount: { startUsd: number; totalUsd: number; closed: number; totalR: number };
  news: DeskEvent[];
}
export interface VillageBoard { houses: VillageHouse[]; flow: Array<{ from: string; to: string; what: string }> }

export const api = {
  search: (q: string) => call<SearchHit[]>("GET", `/api/search?q=${encodeURIComponent(q)}`),
  login: (username: string, password: string) => call<{ ok: true }>("POST", "/auth/login", { username, password }),
  logout: () => call<{ ok: true }>("POST", "/auth/logout", {}),
  session: () => call<{ owner: { id: string; username: string } | null }>("GET", "/auth/session"),
  departments: () => call<Department[]>("GET", "/api/departments"),
  agents: () => call<Agent[]>("GET", "/api/agents"),
  tasks: () => call<Task[]>("GET", "/api/tasks"),
  approvals: () => call<Approval[]>("GET", "/api/approvals?status=pending"),
  decide: (id: string, decision: "approve" | "reject", note = "") => call("POST", `/api/approvals/${id}/decide`, { decision, note }),
  stop: () => call<StopState>("GET", "/api/system/stop"),
  setStop: (reason: string) => call<StopState>("POST", "/api/system/stop", { reason }),
  clearStop: (reason: string) => call<StopState>("POST", "/api/system/stop/clear", { reason }),
  recentEvents: (n: number) => call<TownEvent[]>("GET", `/api/audit?tail=${n}`),
  killSwitches: () => call<KillSwitch[]>("GET", "/api/kill-switches"),
  setAgentStatus: (id: string, status: "active" | "paused" | "retired") => call("POST", `/api/agents/${id}/status`, { status }),
  draftDepartment: (wish: string) => call<DraftedDepartment>("POST", "/api/departments/draft", { wish }),
  addDepartment: (d: { name: string; purpose: string; parentId: string | null } & DepartmentPlan) => call<Department>("POST", "/api/departments", d),
  editDepartment: (id: string, d: { name?: string; purpose?: string } & Partial<DepartmentPlan>) => call<{ ok: true }>("PATCH", `/api/departments/${id}`, d),
  hireFor: (id: string, b: { name?: string }) => call<{ id: string; name: string }>("POST", `/api/departments/${id}/hire`, b),
  closeDepartment: (id: string, reason: string) => call<{ ok: true }>("POST", `/api/departments/${id}/close`, { reason }),
  closedDepartments: () => call<Department[]>("GET", "/api/departments?closed=true"),
  reopenDepartment: (id: string) => call<{ ok: true }>("POST", `/api/departments/${id}/reopen`, {}),
  agentProfile: (agentId: string) => call<AgentProfile>("GET", `/api/agents/${agentId}/profile`),
  setAgentLimit: (agentId: string, usd: number | null) => call<{ ok: true }>("POST", `/api/agents/${agentId}/limit`, { usd }),
  revokeGrant: (grantId: string) => call("POST", `/api/grants/${grantId}/revoke`, {}),
  grantAgain: (agentId: string, r: AgentRight) => call("POST", `/api/agents/${agentId}/grants`, { capability: r.capability, scopeType: r.scopeType, scopeId: r.scopeId }),
  instructions: (agentId: string) => call<InstructionsView>("GET", `/api/agents/${agentId}/instructions`),
  saveInstructions: (agentId: string, text: string) => call<{ version: number }>("POST", `/api/agents/${agentId}/instructions`, { text }),
  switchInstructions: (agentId: string, versionId: string | null) => call<{ version: number | null }>("POST", `/api/agents/${agentId}/instructions/use`, { versionId }),
  knowledge: () => call<KnowledgeView>("GET", "/api/knowledge"),
  addNote: (n: { text: string; departmentId: string | null; projectId: string | null }) => call<{ id: string }>("POST", "/api/knowledge", n),
  editKnowledge: (id: string, text: string) => call<{ ok: true }>("PATCH", `/api/knowledge/${id}`, { text }),
  knowledgeAction: (id: string, what: "confirm" | "remove" | "restore") => call<{ ok: true }>("POST", `/api/knowledge/${id}/${what}`, {}),
  agentMemory: (agentId: string) => call<AgentMemoryView>("GET", `/api/agents/${agentId}/memory`),
  forgetMemory: (id: string, gone: boolean) => call<{ ok: true }>("POST", `/api/memories/${id}/forget`, { gone }),
  lessons: (agentId: string) => call<Lesson[]>("GET", `/api/lessons?agentId=${agentId}`),
  switchLesson: (id: string, on: boolean) => call<{ ok: true }>("POST", `/api/lessons/${id}/switch`, { on }),
  moveTask: (id: string, to: string, note?: string) => call("POST", `/api/tasks/${id}/transition`, note ? { to, note } : { to }),
  townNow: () => call<TownNow>("GET", "/api/town-now"),
  alerts: () => call<TownAlert[]>("GET", "/api/alerts"),
  settings: () => call<SettingsView>("GET", "/api/settings"),
  services: () => call<ServiceState[]>("GET", "/api/services"),
  setBudgetLimit: (b: { scopeType: string; scopeId: string; limit: number; warnAtPct: number }) => call("POST", "/api/budgets/limit", b),
  town: () => call<{ kept: boolean }>("GET", "/api/town"),
  setHalfPrice: (mode: HalfPrice) => call<{ ok: true }>("POST", "/api/settings/half-price", { mode }),
  stopTown: (hours: number | null) => call<{ ok: true; until: string | null }>("POST", "/api/town/stop", { hours }),
  backUpNow: () => call<{ name: string; bytes: number }>("POST", "/api/backups", {}),
  taskNotes: (id: string) => call<TaskNotesView>("GET", `/api/tasks/${id}/notes`),
  addTaskComment: (id: string, body: string) => call("POST", `/api/tasks/${id}/comments`, { body }),
  addTaskFile: (id: string, file: File) => call("POST", `/api/tasks/${id}/files?name=${encodeURIComponent(file.name)}`, file),
  removeTaskNote: (id: string, kind: "comments" | "files", noteId: string) => call("DELETE", `/api/tasks/${id}/${kind}/${noteId}`),
  task: (id: string) => call<TaskDetail>("GET", `/api/tasks/${id}`),
  costs: () => call<Costs>("GET", "/api/costs"),
  resetModelBudget: () => call<{ ok: true; spentBefore: number; limit: number }>("POST", "/api/costs/reset", {}),
  assign: (id: string, agentId: string) => call("POST", `/api/tasks/${id}/assign`, { assignees: [agentId] }),
  setWaits: (id: string, taskIds: string[]) => call<{ ok: true }>("PUT", `/api/tasks/${id}/waits-for`, { taskIds }),
  repeats: () => call<Repeat[]>("GET", "/api/repeats"),
  addRepeat: (r: Pick<Repeat, "title" | "purpose" | "departmentId" | "every" | "firstOn">) => call<{ id: string }>("POST", "/api/repeats", r),
  changeRepeat: (id: string, r: Partial<Pick<Repeat, "title" | "purpose" | "every" | "active">>) => call<{ ok: true }>("PATCH", `/api/repeats/${id}`, r),
  removeRepeat: (id: string) => call<{ ok: true }>("DELETE", `/api/repeats/${id}`),
  createTask: (title: string, departmentId: string) => call<Task>("POST", "/api/tasks", { title, departmentId }),
  code: (id: string) => call<CodeInfo>("GET", `/api/tasks/${id}/code`),
  styleGuide: () => call<{ current: { taskId: string; title: string } | null; latest: { task_id: string; title: string; status: string } | null }>("GET", "/api/media/style-guide"),
  useAsStyleGuide: (taskId: string) => call<{ ok: true }>("POST", "/api/media/style-guide", { taskId }),
  mediaRenders: (taskId: string) => call<MediaRender[]>("GET", `/api/tasks/${encodeURIComponent(taskId)}/media`),
  mediaLibrary: () => call<MediaLibrary>("GET", "/api/media/library"),
  ownScriptVideo: (b: { title: string; voice?: string; music?: string; look?: string; scenes: OwnScene[] }) =>
    call<{ taskId: string; started: boolean }>("POST", "/api/media/own-script", b),
  topicVideo: (b: { topic: string; notes?: string; voice?: string; music?: string; look?: string }) =>
    call<{ taskId: string; started: boolean }>("POST", "/api/media/topic", b),
  studioVideo: (b: { who?: "rex" | "koda"; topic: string; notes?: string } | { who?: "rex" | "koda"; title: string; scenes: { heading: string; narration: string }[] }) =>
    call<{ taskId: string; started: boolean }>("POST", "/api/media/studio", b),
  studioPick: (taskId: string) => call<{ pick: "rex" | "koda" | null }>("GET", `/api/media/studio/${encodeURIComponent(taskId)}`),
  pickStudio: (taskId: string, who: "rex" | "koda") => call<{ picked: string }>("POST", `/api/media/studio/${encodeURIComponent(taskId)}/pick`, { who }),
  rerenderMedia: (taskId: string, version: number) => call<{ version: number; ok: boolean; pictures: number; music: string | null; output: string }>("POST", `/api/tasks/${encodeURIComponent(taskId)}/media/${version}/rerender`, {}),
  researchStyleGuide: () => call<{ taskId: string; assigned: boolean }>("POST", "/api/media/style-guide/research", {}),
  financeReport: () => call<{ taskId: string; assigned: boolean }>("POST", "/api/finance/report", {}),
  paperDesk: () => call<PaperDeskView>("GET", "/api/paper/desk"),
  backtests: () => call<BtList>("GET", "/api/trading/backtests"),
  backtest: (id: string) => call<BtBatch>("GET", `/api/trading/backtests/${encodeURIComponent(id)}`),
  runBacktest: (symbol: string, intervalMin: number) => call<{ batchId: string }>("POST", "/api/trading/backtests", { symbol, intervalMin }),
  runBacktestAgent: () => call<{ batches: Array<{ batchId: string }>; failed: string[] }>("POST", "/api/trading/backtests/agent", {}),
  strategyLibrary: () => call<LibraryView>("GET", "/api/trading/library"),
  village: () => call<VillageBoard>("GET", "/api/trading/village"),
  tradingDesk: () => call<TradingDesk>("GET", "/api/trading/desk"),
  tradingFloor: () => call<TradingFloor>("GET", "/api/trading/floor"),
  runPaperDesk: () => call<{ taskId: string; assigned: boolean }>("POST", "/api/paper/desk/run", {}),
  paperCandles: (id: string) => call<{ symbol: string; candles: Array<[number, number, number, number, number]> }>("GET", `/api/paper/positions/${id}/candles`),
  closePaper: (id: string) => call<{ ok: true; exitPrice: number; r: number }>("POST", `/api/paper/positions/${id}/close`, {}),
  pushCode: (id: string) => call<{ branch: string; sha: string; url: string | null }>("POST", `/api/tasks/${id}/code/push`, {}),
  meetings: () => call<MeetingSummary[]>("GET", "/api/townhall"),
  meeting: (id: string) => call<MeetingDetail>("GET", `/api/townhall/${id}`),
  callMeeting: () => call<MeetingDetail>("POST", "/api/townhall", {}),
  decideProposal: (id: string, pid: string, decision: "approved" | "rejected" | "deferred", note = "") =>
    call<{ taskId: string | null; assignedTo: string | null }>("POST", `/api/townhall/${id}/proposals/${pid}/decide`, { decision, note }),
  closeMeeting: (id: string) => call<MeetingDetail>("POST", `/api/townhall/${id}/close`, {}),
  cancelMeeting: (id: string) => call("POST", `/api/townhall/${id}/cancel`, {}),
  opportunities: () => call<Opportunity[]>("GET", "/api/opportunities"),
  addOpportunity: (o: OpportunityInput) => call<Opportunity>("POST", "/api/opportunities", o),
  updateOpportunity: (id: string, o: Partial<OpportunityInput> & { status?: Opportunity["status"]; decisionNote?: string }) => call<Opportunity>("PATCH", `/api/opportunities/${id}`, o),
  researchOpportunity: (id: string) => call<{ taskId: string; assigned: boolean }>("POST", `/api/opportunities/${id}/research`, {}),
  projects: () => call<Project[]>("GET", "/api/projects"),
  addProject: (p: ProjectInput) => call<{ id: string; research: { taskId: string; missing: string[] } | null }>("POST", "/api/projects", p),
  editProject: (id: string, p: Partial<ProjectInput>) => call<{ ok: true; missing: string[] }>("PATCH", `/api/projects/${id}`, p),
  researchProject: (id: string) => call<{ taskId: string; missing: string[] }>("POST", `/api/projects/${id}/research`, {}),
  projectAction: (id: string, action: "approve" | "pause" | "resume" | "kill" | "validate", body: Record<string, unknown> = {}) => call<{ ok: boolean }>("POST", `/api/projects/${id}/${action}`, body),
  answerReinvest: (id: string, b: { accept: true; monthlyBudgetEur: number } | { accept: false }) => call<{ ok: true }>("POST", `/api/projects/${id}/reinvest`, b),
  pnl: (month?: string) => call<PnlReport>("GET", `/api/money/pnl${month ? `?month=${month}` : ""}`),
  fixedCosts: () => call<FixedCosts>("GET", "/api/money/fixed"),
  addFixedCost: (b: { name: string; departmentId: string | null; amount: number; currency: "EUR" | "USD"; every: "month" | "year"; firstOn: string }) => call<{ id: string; booked: number }>("POST", "/api/money/fixed", b),
  endFixedCost: (id: string) => call("DELETE", `/api/money/fixed/${id}`),
  recordMoney: (e: MoneyEntryInput) => call("POST", "/api/money/entries", e),
  internalMoney: (e: InternalInput) => call("POST", "/api/money/internal", e),
  autopilot: () => call<AutopilotStatus>("GET", "/api/townhall-autopilot"),
  setAutopilot: (b: Partial<Pick<AutopilotStatus, "autopilot" | "idleWork" | "maxAutoTasksPerDay">>) => call("POST", "/api/townhall-autopilot", b),
  waiting: () => call<WaitingProposal[]>("GET", "/api/townhall-waiting"),
  playbook: () => call<LabPlaybook | null>("GET", "/api/lab/playbook"),
  channel: () => call<ChannelView>("GET", "/api/channel"),
  setChannel: (b: Partial<Pick<ChannelSettings, "autoPublish" | "autoMake" | "platforms" | "days" | "postTime" | "theme">>) => call<{ ok: true; tookBack: number; notTakenBack: number }>("PUT", "/api/channel/settings", b),
  checkChannel: () => call<ChannelView["service"]>("POST", "/api/channel/check", {}),
  makeForChannel: () => call<{ taskId: string; topic: string }>("POST", "/api/channel/make", {}),
  addTopic: (topic: string) => call<{ id: string }>("POST", "/api/channel/topics", { topic }),
  removeTopic: (id: string) => call<{ ok: true }>("DELETE", `/api/channel/topics/${encodeURIComponent(id)}`),
  addToChannel: (taskId: string, version: number) => call<{ id: string }>("POST", "/api/channel/posts", { taskId, version }),
  changePost: (id: string, b: { title?: string; caption?: string; hashtags?: string[]; goesAt?: string }) => call<{ ok: true }>("PATCH", `/api/channel/posts/${encodeURIComponent(id)}`, b),
  postAction: (id: string, what: "approve" | "cancel" | "retry") => call<{ ok: true; warning?: string }>("POST", `/api/channel/posts/${encodeURIComponent(id)}/${what}`, {}),
  videoLab: () => call<VideoLabView>("GET", "/api/video-lab"),
  setVideoTopics: (topics: string[]) => call<{ topics: string[] }>("PUT", "/api/video-lab/topics", { topics }),
  studyTrends: () => call<{ ran: boolean; videos?: number }>("POST", "/api/video-lab/study", {}),
  videoResult: (taskId: string, version: number, b: { platform: string; views: number; avgViewPct: number | null }) =>
    call<{ ok: true; ruleChanges: string[] }>("POST", `/api/tasks/${encodeURIComponent(taskId)}/media/${version}/results`, b),
};

/**
 * Live audit events. Reconnects with the last seen sequence number, so a
 * dropped connection never skips or repeats an event.
 */
export function subscribeEvents(afterSeq: number, onEvent: (e: TownEvent) => void, onState: (live: boolean) => void): () => void {
  let last = afterSeq;
  let es: EventSource | null = null;
  let closed = false;
  let retry: ReturnType<typeof setTimeout> | undefined;
  const open = () => {
    es = new EventSource(`/api/events?afterSeq=${last}`, { withCredentials: true });
    es.addEventListener("open", () => onState(true));
    es.addEventListener("town", (m) => {
      const e = JSON.parse((m as MessageEvent<string>).data) as TownEvent;
      const seq = Number(e.seq_no);
      if (seq <= last) return;
      last = seq;
      onEvent(e);
    });
    es.addEventListener("error", () => {
      onState(false);
      es?.close();
      if (!closed) retry = setTimeout(open, 3000);
    });
  };
  open();
  return () => {
    closed = true;
    clearTimeout(retry);
    es?.close();
  };
}

/** Trading OS paper desk (paper only). */
export interface PaperPosition {
  id: string; taskId: string; asset: string; symbol: string; direction: "long" | "short"; indicators: string;
  entry: number; stop: number; target: number; riskUsd: number; thesis: string; openedAt: string; holdUntil: string;
  closedAt: string | null; exitPrice: number | null; reason: string | null; r: number | null; pnlUsd: number | null;
  mark?: number | null; openR?: number | null;
}
export interface PaperDeskView {
  enabled: boolean;
  rules: { riskUsd: number; maxOpen: number; maxHoldHours: number };
  open: PaperPosition[];
  closed: PaperPosition[];
  stats: { trades: number; wins: number; losses: number; winRate: number; totalR: number; avgR: number; pnlUsd: number };
  shadow: { trades: number; followed: number; skipped: number; unit: "R" | "pnl"; allResult: number; followedResult: number; skippedResult: number };
}
