import { mkdirSync, readdirSync, renameSync, rmSync, statSync } from "node:fs";
import path from "node:path";

/** Writes one database dump to the given file. */
export type Dump = (file: string) => Promise<void>;

/** Automatic backups kept, newest first. Backups made by hand are never removed. */
export const KEEP_BACKUPS = 14;
const AUTO = /^rowjow-auto-(\d{4}-\d{2}-\d{2})T(\d{2})-(\d{2})-(\d{2})-(\d{3})Z\.dump$/;

const madeAt = (name: string): number => {
  const m = AUTO.exec(name)!;
  return Date.parse(`${m[1]}T${m[2]}:${m[3]}:${m[4]}.${m[5]}Z`);
};

/**
 * Makes a backup when the newest automatic one is old enough. The dump is written under another name and
 * renamed when it is complete, so a file that looks like a backup is one. Older ones go only after that.
 */
export async function autoBackup(o: { dir: string; dump: Dump; everyHours: number; now?: Date; keep?: number; /** Asked for by the owner: made at once, kept for good. */ byHand?: boolean }): Promise<{ file: string | null; bytes: number }> {
  const now = o.now ?? new Date();
  mkdirSync(o.dir, { recursive: true });
  const existing = () => readdirSync(o.dir).filter((f) => AUTO.test(f)).sort();
  const last = existing().at(-1);
  if (!o.byHand && last && now.getTime() - madeAt(last) < o.everyHours * 3_600_000) return { file: null, bytes: 0 };
  const file = path.join(o.dir, `rowjow-${o.byHand ? "" : "auto-"}${now.toISOString().replace(/[:.]/g, "-")}.dump`);
  const part = `${file}.part`;
  try {
    await o.dump(part);
    const bytes = statSync(part).size;
    if (!bytes) throw new Error("The backup is empty.");
    renameSync(part, file);
    if (!o.byHand) for (const old of existing().slice(0, -(o.keep ?? KEEP_BACKUPS))) rmSync(path.join(o.dir, old), { force: true });
    return { file, bytes };
  } catch (e) {
    rmSync(part, { force: true });
    throw e;
  }
}
