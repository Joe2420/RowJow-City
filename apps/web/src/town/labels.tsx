import { useFrame, useThree } from "@react-three/fiber";
import { useMemo } from "react";
import * as THREE from "three";
import { useTown, type Selection } from "../store";
import { AUDIT, HALL, departmentSpots } from "./layout";
import { agentViews } from "./sim";

export const DEPT_ACCENTS = ["#5cc8ff", "#ff5cf0", "#ffd23f", "#7cff9b", "#ff9f43", "#c78bff", "#ff5470", "#9fe8ff", "#f4ff5c", "#5cffd9"];

export interface LabelSpec { id: string; at: [number, number, number]; text: string; sub: string; color: string; select: Selection }

/** Building name tags. Plain DOM buttons over the canvas, so they stay crisp, clickable and keyboard reachable. */
export function useLabelSpecs(): LabelSpec[] {
  const { departments, agents, tasks, stop, approvals } = useTown();
  return useMemo(() => {
    const views = agentViews(agents, tasks, stop);
    const spots = departmentSpots(departments.map((d) => d.id));
    const out: LabelSpec[] = [
      { id: "hall", at: [HALL[0], 13, HALL[1]], text: "Townhall", sub: approvals.length ? `${approvals.length} waiting for you` : "Chief of Staff", color: approvals.length ? "#8a6d12" : "#4b4f63", select: { kind: "hall" } },
      { id: "audit", at: [AUDIT[0], 11, AUDIT[1]], text: "Audit & Review", sub: "independent", color: "#6b4c9a", select: { kind: "audit" } },
    ];
    departments.forEach((d, i) => {
      const s = spots[i];
      if (!s) return;
      const n = views.filter((v) => v.departmentId === d.id).length;
      out.push({
        id: d.id, at: [s.pos[0], buildingHeight(n) + 3, s.pos[1]], text: d.name,
        sub: n ? `${n} agent${n === 1 ? "" : "s"}` : "no agents yet", color: `${DEPT_ACCENTS[i % DEPT_ACCENTS.length]}cc`, select: { kind: "department", id: d.id },
      });
    });
    return out;
  }, [departments, agents, tasks, stop, approvals]);
}

export function buildingHeight(agentCount: number): number {
  return 9 + Math.min(agentCount, 8) * 1.5;
}

const els = new Map<string, HTMLElement>();

export function LabelLayer({ specs }: { specs: LabelSpec[] }) {
  const select = useTown((s) => s.select);
  return (
    <div className="label-layer">
      {specs.map((l) => (
        <button
          key={l.id}
          ref={(el) => { if (el) els.set(l.id, el); else els.delete(l.id); }}
          className="town-label"
          style={{ background: l.color }}
          onClick={() => select(l.select)}
        >
          {l.text}
          <small>{l.sub}</small>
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
