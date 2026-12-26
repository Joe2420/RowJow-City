import { execFile } from "node:child_process";

/** Dates, the graphics card and the video's length: the plain facts the channel desk works with. */

/** The wall clock in a time zone. day: 1 = Monday ... 7 = Sunday. */
export function localTime(at: Date, timezone: string): { date: string; day: number; hour: number; time: string } {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-GB", { timeZone: timezone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" }).formatToParts(at).map((x) => [x.type, x.value]));
  const date = `${p.year}-${p.month}-${p.day}`;
  return { date, day: new Date(`${date}T00:00:00Z`).getUTCDay() || 7, hour: Number(p.hour), time: `${p.hour}:${p.minute}` };
}

/** The moment a local date and time happens in a time zone (summer time included). */
export function atLocal(date: string, time: string, timezone: string): Date {
  const want = Date.parse(`${date}T${time}:00Z`);
  let t = want;
  for (let i = 0; i < 2; i++) {
    const l = localTime(new Date(t), timezone);
    t += want - Date.parse(`${l.date}T${l.time}:00Z`);
  }
  return new Date(t);
}

/** The first free posting moment after a time. One video per moment. */
export function nextSlot(s: { days: number[]; post_time: string; timezone: string }, after: Date, taken: Date[]): Date {
  const used = new Set(taken.map((d) => d.getTime()));
  const start = Date.parse(`${localTime(after, s.timezone).date}T00:00:00Z`);
  for (let i = 0; i < 730; i++) {
    const date = new Date(start + i * 86_400_000).toISOString().slice(0, 10);
    if (!s.days.includes(new Date(`${date}T00:00:00Z`).getUTCDay() || 7)) continue;
    const at = atLocal(date, s.post_time, s.timezone);
    if (at > after && !used.has(at.getTime())) return at;
  }
  throw new Error("No free posting date in the next two years.");
}

/** The length of an mp4 from its own header (moov/mvhd), or 0 when it can't be read. */
export function mp4Ms(b: Buffer): number {
  const box = (from: number, to: number, name: string): [number, number] | null => {
    for (let at = from; at + 8 <= to;) {
      let size = b.readUInt32BE(at), head = 8;
      if (size === 1 && at + 16 <= to) { size = Number(b.readBigUInt64BE(at + 8)); head = 16; }
      if (size === 0) size = to - at;
      if (size < head) return null;
      if (b.toString("latin1", at + 4, at + 8) === name) return [at + head, Math.min(to, at + size)];
      at += size;
    }
    return null;
  };
  const moov = box(0, b.length, "moov");
  const mvhd = moov && box(moov[0], moov[1], "mvhd");
  if (!mvhd || mvhd[1] - mvhd[0] < 20) return 0;
  const at = mvhd[0], long = b[at] === 1;
  if (long && mvhd[1] - at < 32) return 0;
  const scale = b.readUInt32BE(at + (long ? 20 : 12));
  const length = long ? Number(b.readBigUInt64BE(at + 24)) : b.readUInt32BE(at + 16);
  return scale ? Math.round((length / scale) * 1000) : 0;
}

/**
 * Whether nobody is using the graphics card: a game keeps it busy, so the Town looks a few times over a
 * while. When it can't be read, the answer is no: a video must never start under someone's game.
 */
export async function gpuIdle(looks = 4, everyMs = 5000): Promise<boolean> {
  for (let i = 0; i < looks; i++) {
    if (i) await new Promise((r) => setTimeout(r, everyMs));
    const used = await new Promise<number>((resolve) => {
      execFile("nvidia-smi", ["--query-gpu=utilization.gpu", "--format=csv,noheader,nounits"], { timeout: 10_000, windowsHide: true }, (err, out) => resolve(err ? 100 : Math.max(...out.trim().split(/\s+/).map(Number))));
    });
    if (!(used < 20)) return false;
  }
  return true;
}
