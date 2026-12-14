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
