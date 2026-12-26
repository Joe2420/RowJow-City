/**
 * The tempo we asked the music maker for is not always the tempo it made: a beat finder (or a maker)
 * is often off by double, half or a third. Before cuts snap to a beat grid, check which of those tempos
 * the track's own hits sit on, and say how many cuts really land on a hit.
 */
const FACTORS = [1, 2, 0.5, 2 / 3, 1.5];

/** Onset strength every 10 ms: how much louder each slice is than the one before. */
export function onsets(samples: Float32Array, rate: number): number[] {
  const hop = Math.max(1, Math.round(rate / 100));
  const env: number[] = [];
  let prev = 0;
  for (let i = 0; i + hop <= samples.length; i += hop) {
    let s = 0;
    for (let k = i; k < i + hop; k++) s += samples[k]! * samples[k]!;
    const e = Math.sqrt(s / hop);
    env.push(Math.max(0, e - prev));
    prev = e;
  }
  return env;
}

/** The mean hit strength on the best-placed grid of this tempo (a hit counts within 20 ms). */
function gridStrength(env: number[], bpm: number): number {
  const period = 6000 / bpm;
  const peak = (t: number) => Math.max(env[t - 2] ?? 0, env[t - 1] ?? 0, env[t] ?? 0, env[t + 1] ?? 0, env[t + 2] ?? 0);
  let best = 0;
  for (let off = 0; off < period; off++) {
    let sum = 0, n = 0;
    for (let t = off; t < env.length; t += period) { sum += peak(Math.round(t)); n++; }
    if (n && sum / n > best) best = sum / n;
  }
  return best;
}

export interface TempoCheck { asked: number; bpm: number; factor: number; strength: Record<string, number>; changed: boolean }

/**
 * Tries the asked tempo and its double, half, two thirds and one and a half. Another tempo wins only when
 * its grid sits on clearly stronger hits (25% more), so a half-tempo grid, which is also on the beat, never
 * replaces the asked one.
 */
export function checkTempo(samples: Float32Array, rate: number, asked: number): TempoCheck {
  const env = onsets(samples, rate);
  const strength: Record<string, number> = {};
  let factor = 1;
  const base = gridStrength(env, asked);
  let top = base;
  for (const f of FACTORS) {
    const s = f === 1 ? base : gridStrength(env, asked * f);
    strength[String(Math.round(asked * f))] = Math.round(s * 1e4) / 1e4;
    if (f !== 1 && s > base * 1.25 && s > top) { top = s; factor = f; }
  }
  return { asked, bpm: Math.round(asked * factor * 100) / 100, factor, strength, changed: factor !== 1 };
}

/** How many cuts land within `windowMs` of a beat (the first shot's start is not a cut). */
export function cutsOnBeat(cutsMs: number[], beatsMs: number[], windowMs = 60): { on: number; cuts: number } {
  const beats = [...beatsMs].sort((a, b) => a - b);
  let on = 0;
  for (const c of cutsMs) if (beats.some((b) => Math.abs(b - c) <= windowMs)) on++;
  return { on, cuts: cutsMs.length };
}
