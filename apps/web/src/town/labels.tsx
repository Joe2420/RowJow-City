import { useFrame, useThree } from "@react-three/fiber";
import { useMemo } from "react";
import * as THREE from "three";
import { useTown, type Selection } from "../store";
import { AUDIT, HALL, townPlan } from "./layout";
import { agentViews } from "./sim";
import { signText } from "../console/Money";
import { boardHouse, useVillageBoard } from "./villageBoard";

export const DEPT_ACCENTS = ["#5cc8ff", "#ff5cf0", "#ffd23f", "#7cff9b", "#ff9f43", "#c78bff", "#ff5470", "#9fe8ff", "#f4ff5c", "#5cffd9"];

export interface LabelSpec {
  id: string; at: [number, number, number]; text: string; sub: string; color: string; select: Selection;
  /** Income stage E1: earnings sign, from the department's net over the last 30 days (actual only). */
  money?: { sign: "green" | "grey" | "red"; text: string };
  /** Trading village: the house's live status and what it is doing right now. */
  live?: { status: "working" | "idle" | "attention"; text: string };
}

/** Building name tags. Plain DOM buttons over the canvas, so they stay crisp, clickable and keyboard reachable. */
export function useLabelSpecs(): LabelSpec[] {
  const { departments, agents, tasks, stop, approvals, meetings, pnl } = useTown();
  const board = useVillageBoard((s) => s.board);
  return useMemo(() => {
    const earnings = new Map((pnl?.departments ?? []).filter((d) => d.departmentId).map((d) => [d.departmentId!, d]));
    const money = (id: string): LabelSpec["money"] => {
      const d = earnings.get(id);
      return d ? { sign: d.sign, text: `${signText(d.trailing30Net)} / 30 days` } : undefined;
    };
    const views = agentViews(agents, tasks, stop, meetings);
    const live = meetings.find((m) => ["preparing", "auditing", "open"].includes(m.status));
    const hallSub = approvals.length ? `${approvals.length} waiting for you` : live?.status === "open" ? "Townhall: your decisions" : live ? "Townhall in preparation" : "Chief of Staff";
    const plan = townPlan(departments);
    const villages = new Map(plan.villages.map((v) => [v.parentId, v]));
    const name = new Map(departments.map((d) => [d.id, d.name]));
    const count = (id: string) => views.filter((v) => v.departmentId === id).length;
    const sub = (n: number) => (n ? `${n} agent${n === 1 ? "" : "s"}` : "no agents yet");
    const color = (id: string) => `${DEPT_ACCENTS[(plan.accentIndex.get(id) ?? 0) % DEPT_ACCENTS.length]}cc`;
    const out: LabelSpec[] = [
      { id: "hall", at: [HALL[0], 13, HALL[1]], text: "Townhall", sub: hallSub, color: approvals.length || live?.status === "open" ? "#8a6d12" : "#4b4f63", select: { kind: "hall" } },
      { id: "audit", at: [AUDIT[0], 11, AUDIT[1]], text: "Audit & Review", sub: "independent", color: "#6b4c9a", select: { kind: "audit" } },
    ];
    for (const s of plan.spots) {
      const v = villages.get(s.id);
      if (v) {
        const n = count(s.id) + v.houses.reduce((t, h) => t + count(h.id), 0);
        out.push({ id: `gate:${s.id}`, at: [s.pos[0], 8, s.pos[1]], text: `${name.get(s.id)} village`, sub: "follow the avenue out", color: color(s.id), select: { kind: "department", id: s.id } });
        const desk = v.houses.some((h) => boardHouse(board, name.get(h.id))) ? boardHouse(board, "Paper desk") : undefined;
        out.push({ id: s.id, at: [v.center[0], 11.5, v.center[1]], text: name.get(s.id) ?? "", sub: `village · ${v.houses.length} houses · ${sub(n)}`, color: color(s.id), select: { kind: "department", id: s.id }, money: money(s.id), ...(desk ? { live: { status: desk.status, text: `Paper desk: ${desk.headline}` } } : {}) });
        for (const h of v.houses) {
          const b = boardHouse(board, name.get(h.id));
          // A house with a live line keeps its tag short: name, what it does now, and money only when there is some.
          const mh = money(h.id);
          out.push(b
            ? { id: h.id, at: [h.pos[0], 8, h.pos[1]], text: name.get(h.id) ?? "", sub: count(h.id) ? sub(count(h.id)) : "", color: color(h.id), select: { kind: "department", id: h.id }, ...(mh && mh.sign !== "grey" ? { money: mh } : {}), live: { status: b.status, text: b.headline } }
            : { id: h.id, at: [h.pos[0], 7, h.pos[1]], text: name.get(h.id) ?? "", sub: sub(count(h.id)), color: color(h.id), select: { kind: "department", id: h.id }, money: mh });
        }
      } else {
        const n = count(s.id);
        out.push({ id: s.id, at: [s.pos[0], buildingHeight(n) + 3, s.pos[1]], text: name.get(s.id) ?? "", sub: sub(n), color: color(s.id), select: { kind: "department", id: s.id }, money: money(s.id) });
      }
    }
    return out;
  }, [departments, agents, tasks, stop, approvals, meetings, pnl, board]);
}

export function buildingHeight(agentCount: number): number {
  return 9 + Math.min(agentCount, 8) * 1.5;
}

const els = new Map<string, HTMLElement>();

export function LabelLayer({ specs }: { specs: LabelSpec[] }) {
  const select = useTown((s) => s.select);
  const openOffice = useTown((s) => s.openOffice);
  return (
    <div className="label-layer">
      {specs.map((l) => (
        <button
          key={l.id}
          ref={(el) => { if (el) els.set(l.id, el); else els.delete(l.id); }}
          className="town-label"
          style={{ background: l.color }}
          onClick={() => (l.select && l.select.kind === "department" ? openOffice(l.select.id) : select(l.select))}
        >
          {l.text}
          {l.sub ? <small>{l.sub}</small> : null}
          {l.live ? <small className={`town-live ${l.live.status}`} title="What this house is doing now">{l.live.text}</small> : null}
          {l.money ? <small className={`town-money ${l.money.sign}`} title="Net over the last 30 days, actual money only">{l.money.text}</small> : null}
        </button>
      ))}
    </div>
  );
}

/** Inside the canvas: moves each label to its building's screen position every frame. */
export function LabelProjector({ specs }: { specs: LabelSpec[] }) {
  const { camera, size } = useThree();
  const v = useMemo(() => new THREE.Vector3(), []);
  useFrame(() => {
    for (const l of specs) {
      const el = els.get(l.id);
      if (!el) continue;
      v.set(l.at[0], l.at[1], l.at[2]).project(camera);
      const x = ((v.x + 1) / 2) * size.width, y = ((1 - v.y) / 2) * size.height;
      el.style.transform = `translate(-50%, -50%) translate(${x.toFixed(0)}px, ${y.toFixed(0)}px)`;
    }
  });
  return null;
}
