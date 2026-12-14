/**
 * Where everything stands in the town. Pure, so it is unit-tested and the
 * same data always draws the same town.
 *
 * Six avenues leave the Townhall like spokes; two ring roads cross them.
 * Departments sit beside the avenues. Per joe (13 Dec 2026) the Townhall
 * (overview, Chief of Staff) and the independent Audit & Review building
 * are never inside a department: the hall is the centre and Audit has an
 * avenue of its own.
 */

export type Vec2 = readonly [number, number];

export const AVENUES = 6;
export const RING_RADII = [17, 33] as const;
export const ISLAND_RADIUS = 46;
export const AUDIT_AVENUE = 3; // the avenue facing the camera's far side, opposite the entrance
export const HALL: Vec2 = [0, 0];

export function avenueAngle(i: number): number {
  return (i / AVENUES) * Math.PI * 2 + Math.PI / 6;
}

function along(angle: number, r: number, side = 0): Vec2 {
  const c = Math.cos(angle), s = Math.sin(angle);
  // side > 0 is to the left of the avenue when walking outwards
  return [c * r - s * side, s * r + c * side];
}

export const AUDIT: Vec2 = along(avenueAngle(AUDIT_AVENUE), 25, 0);

export interface BuildingSpot { id: string; pos: Vec2; facing: number; avenue: number }

/**
 * Departments in creation order fill the five non-audit avenues, alternating
 * sides, then a second row further out. Stable: adding a department never
 * moves an existing one.
 */
export function departmentSpots(ids: readonly string[]): BuildingSpot[] {
  const avenues = [...Array(AVENUES).keys()].filter((i) => i !== AUDIT_AVENUE);
  const slots: Array<{ avenue: number; r: number; side: number }> = [];
  for (const r of [25, 40]) for (const side of [7.5, -7.5]) for (const a of avenues) slots.push({ avenue: a, r, side });
  return ids.slice(0, slots.length).map((id, k) => {
    const s = slots[k]!;
    const ang = avenueAngle(s.avenue);
    // Face the avenue: rotate so the door looks at the road.
    const facing = -ang + (s.side > 0 ? Math.PI : 0);
    return { id, pos: along(ang, s.r, s.side), facing, avenue: s.avenue };
  });
}

/** Spots for N people around a centre, on a small grid in front of the door. */
export function crowd(center: Vec2, n: number, index: number, spacing = 1.6): Vec2 {
  const perRow = Math.max(3, Math.ceil(Math.sqrt(Math.max(n, 1))));
  const row = Math.floor(index / perRow), col = index % perRow;
  const x = (col - (perRow - 1) / 2) * spacing;
  const z = 5 + row * spacing;
  return [center[0] + x, center[1] + z];
}

/** Straight-line segments along roads: out from A to the inner ring, round it, and back in to B. */
export function walkPath(from: Vec2, to: Vec2): Vec2[] {
  const r = RING_RADII[0];
  const angA = Math.atan2(from[1], from[0]);
  const angB = Math.atan2(to[1], to[0]);
  const near = (p: Vec2) => Math.hypot(p[0], p[1]) < 4;
  const pts: Vec2[] = [from];
  const steps = 8;
  const a0 = near(from) ? angB : angA;
  const a1 = near(to) ? angA : angB;
  let d = a1 - a0;
  while (d > Math.PI) d -= 2 * Math.PI;
  while (d < -Math.PI) d += 2 * Math.PI;
  for (let i = 0; i <= steps; i++) {
    const a = a0 + (d * i) / steps;
    pts.push([Math.cos(a) * r, Math.sin(a) * r]);
  }
  pts.push(to);
  return pts;
}

/**
 * Villages (joe, 14 Dec 2026): a department with sub-departments is drawn as
 * a village of small houses on its own islet at the outer end of its avenue,
 * joined to the town by a bridge. The parent department's hall stands in the
 * middle of the village square; its old plot in town keeps a gateway arch.
 */
export const VILLAGE_DISTANCE = 68;
export const BRIDGE: readonly [number, number] = [ISLAND_RADIUS - 5, VILLAGE_DISTANCE - 15];

export interface VillageHouse { id: string; pos: Vec2; facing: number }
export interface Village {
  parentId: string;
  avenue: number;
  angle: number;
  center: Vec2;
  radius: number;
  gate: Vec2;
  houses: VillageHouse[];
}

/** Houses ring the square, leaving the side that faces the bridge open. Stable: a new house never moves an older one. */
export function villageLayout(parent: BuildingSpot, childIds: readonly string[]): Village {
  const angle = avenueAngle(parent.avenue);
  const center = along(angle, VILLAGE_DISTANCE, 0);
  const inward = angle + Math.PI; // direction from the village back to the Townhall
  const perRing = [7, 11];
  const radii = [12, 18];
  const houses: VillageHouse[] = [];
  let k = 0;
  for (let ring = 0; ring < perRing.length && k < childIds.length; ring++) {
    const n = perRing[ring]!;
    for (let j = 0; j < n && k < childIds.length; j++, k++) {
      // Spread over 300 degrees, starting next to the bridge.
      const a = inward + (Math.PI / 6) + ((j + 0.5) / n) * (Math.PI * 2 - Math.PI / 3);
      const pos: Vec2 = [center[0] + Math.cos(a) * radii[ring]!, center[1] + Math.sin(a) * radii[ring]!];
      // Door faces the square.
      houses.push({ id: childIds[k]!, pos, facing: -a - Math.PI / 2 });
    }
  }
  const radius = houses.some((h) => Math.hypot(h.pos[0] - center[0], h.pos[1] - center[1]) > 14) ? 22 : 17;
  return { parentId: parent.id, avenue: parent.avenue, angle, center, radius, gate: parent.pos, houses };
}

export interface DeptRow { id: string; parent_id?: string | null }

export interface TownPlan {
  /** Top-level plots in town, in creation order (same rule as departmentSpots). */
  spots: BuildingSpot[];
  villages: Village[];
  /** Where each department's people gather: its plot, its village hall or its house. */
  home: Map<string, Vec2>;
  /** Index of each top-level department, for its accent colour; sub-departments share their parent's. */
  accentIndex: Map<string, number>;
}

export function townPlan(departments: readonly DeptRow[]): TownPlan {
  const ids = new Set(departments.map((d) => d.id));
  const top = departments.filter((d) => !d.parent_id || !ids.has(d.parent_id));
  const spots = departmentSpots(top.map((d) => d.id));
  const home = new Map<string, Vec2>();
  const accentIndex = new Map<string, number>();
  const villages: Village[] = [];
  top.forEach((d, i) => accentIndex.set(d.id, i));
  for (const s of spots) {
    // Sub-departments of sub-departments live in the same village as their top parent.
    const kids: string[] = [];
    const walk = (pid: string) => {
      for (const c of departments) if (c.parent_id === pid && c.id !== pid && !kids.includes(c.id)) { kids.push(c.id); walk(c.id); }
    };
    walk(s.id);
    if (!kids.length) { home.set(s.id, s.pos); continue; }
    const v = villageLayout(s, kids);
    villages.push(v);
    home.set(s.id, v.center);
    for (const h of v.houses) { home.set(h.id, h.pos); accentIndex.set(h.id, accentIndex.get(s.id) ?? 0); }
  }
  return { spots, villages, home, accentIndex };
}
