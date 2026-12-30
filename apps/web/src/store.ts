import { create } from "zustand";
import { api, ApiError, subscribeEvents, type Agent, type Approval, type Department, type KillSwitch, type MeetingSummary, type PnlReport, type StopState, type Task, type TownEvent } from "./api";
import { resourcesFor, type Resource } from "./town/sim";

export type Selection = { kind: "department"; id: string } | { kind: "agent"; id: string } | { kind: "hall" } | { kind: "audit" } | { kind: "task"; id: string } | null;

interface State {
  me: { id: string; username: string } | null;
  checked: boolean;
  departments: Department[];
  agents: Agent[];
  tasks: Task[];
  approvals: Approval[];
  stop: StopState | null;
  killSwitches: KillSwitch[];
  meetings: MeetingSummary[];
  /** This month's profit and loss per department, or null if the API has no ledger yet. */
  pnl: PnlReport | null;
  events: TownEvent[];
  live: boolean;
  selection: Selection;
  /** Where the details window came from, newest last, so "Back" can return there. */
  trail: Exclude<Selection, null>[];
  error: string | null;
  /** Building or agent ids that just had activity; the town flashes them briefly. */
  pulses: Record<string, number>;
  init(): Promise<void>;
  login(u: string, p: string): Promise<void>;
  logout(): Promise<void>;
  refresh(r: Resource[]): Promise<void>;
  select(s: Selection): void;
  /** The department whose walk-in office is open over the town, if any. */
  office: string | null;
  openOffice(id: string | null): void;
  /** Return to the previous details window, if any. */
  back(): void;
  setError(e: string | null): void;
}

const loaders: Record<Resource, () => Promise<Partial<State>>> = {
  departments: async () => ({ departments: await api.departments() }),
  agents: async () => ({ agents: await api.agents() }),
  tasks: async () => ({ tasks: await api.tasks() }),
  approvals: async () => ({ approvals: await api.approvals() }),
  stop: async () => ({ stop: await api.stop() }),
  killSwitches: async () => ({ killSwitches: await api.killSwitches() }),
  townhall: async () => ({ meetings: await api.meetings() }),
  // An API without the ledger (older checkout) must not break the rest of the town.
  money: async () => ({ pnl: await api.pnl().catch(() => null) }),
};
const ALL = Object.keys(loaders) as Resource[];

let unsubscribe: (() => void) | null = null;
let pending = new Set<Resource>();
let timer: ReturnType<typeof setTimeout> | undefined;

export const useTown = create<State>((set, get) => ({
  me: null,
  checked: false,
  departments: [],
  agents: [],
  tasks: [],
  approvals: [],
  stop: null,
  killSwitches: [],
  meetings: [],
  pnl: null,
  events: [],
  live: false,
  selection: null,
  office: null,
  trail: [],
  error: null,
  pulses: {},

  async init() {
    try {
      const { owner } = await api.session();
      set({ me: owner, checked: true, error: null });
      if (!owner) return;
    } catch {
      set({ me: null, checked: true, error: "The Town API is not reachable. Is it running (pnpm dev)?" });
      return;
    }
    await get().refresh(ALL);
    unsubscribe?.();
    // Start from the latest 50 events so the ticker has context, then follow live.
    const recent = await api.recentEvents(50).catch(() => [] as TownEvent[]);
    set({ events: recent });
    const lastSeq = recent.length ? Number(recent[recent.length - 1]!.seq_no) : 0;
    unsubscribe = subscribeEvents(
      lastSeq,
      (e) => {
        set((s) => {
          const pulses = { ...s.pulses };
          const now = performance.now();
          for (const id of [e.target_id, e.actor_id]) if (id) pulses[id] = now;
          return { events: [...s.events.slice(-199), e], pulses };
        });
        for (const r of resourcesFor(e)) pending.add(r);
        clearTimeout(timer);
        timer = setTimeout(() => {
          const rs = [...pending];
          pending = new Set();
          void get().refresh(rs);
        }, 150);
      },
      (live) => set({ live }),
    );
  },

  async login(u, p) {
    await api.login(u, p);
    await get().init();
  },

  async logout() {
    unsubscribe?.();
    unsubscribe = null;
    await api.logout().catch(() => {});
    set({ me: null, events: [], agents: [], tasks: [], approvals: [], departments: [], meetings: [], pnl: null, selection: null, trail: [] });
  },

  async refresh(rs) {
    try {
      const parts = await Promise.all(rs.map((r) => loaders[r]()));
      set(Object.assign({}, ...parts));
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) set({ me: null });
      else set({ error: (e as Error).message });
    }
  },

  select: (selection) => set((s) => {
    if (!selection) return { selection: null, trail: [] };
    const same = (a: Selection, b: Selection) => !!a && !!b && a.kind === b.kind && ("id" in a ? a.id : "") === ("id" in b ? b.id : "");
    if (same(s.selection, selection)) return {};
    // Opened from the town or console (nothing open): a fresh trail. Otherwise remember where we came from.
    const trail = s.selection ? [...s.trail.filter((x) => !same(x, selection)), s.selection].slice(-12) : [];
    return { selection, trail };
  }),
  back: () => set((s) => (s.trail.length ? { selection: s.trail[s.trail.length - 1]!, trail: s.trail.slice(0, -1) } : { selection: null, trail: [] })),
  openOffice: (office) => set({ office }),
  setError: (error) => set({ error }),
}));
