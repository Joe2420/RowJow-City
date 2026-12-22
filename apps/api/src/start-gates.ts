import type { Queryable } from "./db.js";

/**
 * Gates that don't need the owner's click to START a task, by department (joe, 20 Dec 2026).
 *
 * The Engineer only ever changes a sandbox copy of the repository on its own agent/... branch; nothing reaches
 * the live Town until the owner pushes or merges it, and that step stays owner-only. So G4 ("changes production")
 * is checked where production really changes, not when the Engineer starts.
 */
export const SANDBOXED_AT_START: Readonly<Record<string, readonly string[]>> = {
  "Software and Engineering": ["G4"],
};

/** The gates the owner must still approve before work on a task in this department starts. */
export async function ownerGatesAtStart(q: Queryable, departmentId: string, gates: readonly string[]): Promise<string[]> {
  if (!gates.length) return [];
  const d = (await q.query<{ name: string }>("SELECT name FROM departments WHERE id = $1", [departmentId])).rows[0];
  const free = SANDBOXED_AT_START[d?.name ?? ""] ?? [];
  return gates.filter((g) => !free.includes(g));
}
