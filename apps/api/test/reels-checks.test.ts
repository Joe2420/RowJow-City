import { describe, expect, it } from "vitest";
import { planShots, qualityGate } from "../src/media/edit.js";
import { FORMATS } from "../src/media/render.js";
import { intoCovered } from "../src/media/safe-zones.js";
import { checkTempo, cutsOnBeat } from "../src/media/tempo.js";

const LOG = "Integrated loudness:\n    I:         -14.2 LUFS\nTrue peak:\n    Peak:       -1.6 dBFS\n";

/** Mono clicks at a tempo, with quieter clicks on the off-beats when `offbeat` is set. */
function clicks(bpm: number, seconds = 12, rate = 16_000, offbeat = 0): Float32Array {
  const x = new Float32Array(seconds * rate);
  const period = (60 / bpm) * rate;
  const hit = (at: number, amp: number) => { for (let k = 0; k < rate * 0.03 && at + k < x.length; k++) x[Math.round(at) + k] = amp * Math.sin(k / 3); };
  for (let t = rate * 0.2; t < x.length; t += period) { hit(t, 0.8); if (offbeat) hit(t + period / 2, offbeat); }
  return x;
}

describe("safe zones of the apps", () => {
  it("passes the Town's vertical layout on TikTok and Shorts", () => {
    const f = FORMATS.vertical;
    expect(intoCovered([{ name: "captions", top: f.capY - 74, bottom: f.capY + 74 }], 1920)).toEqual([]);
  });

  it("names a caption that sits under TikTok's bottom text", () => {
    expect(intoCovered([{ name: "captions", top: 1400, bottom: 1580 }], 1920)).toEqual(["captions 140 px under tiktok's bottom text", "captions 60 px under youtube's bottom text"]);
  });
});

describe("beat check", () => {
  it("keeps the asked tempo when the track plays it", () => {
    expect(checkTempo(clicks(120), 16_000, 120)).toMatchObject({ bpm: 120, changed: false });
  });

  it("halves a tempo that was asked double", () => {
    expect(checkTempo(clicks(90), 16_000, 180)).toMatchObject({ bpm: 90, changed: true, factor: 0.5 });
  });

  it("finds a tempo off by a third", () => {
    expect(checkTempo(clicks(80), 16_000, 120)).toMatchObject({ bpm: 80, factor: 2 / 3 });
  });

  it("does not take a half-tempo grid over the real one", () => {
    expect(checkTempo(clicks(120, 12, 16_000, 0.3), 16_000, 120).bpm).toBe(120);
  });

  it("counts the cuts that land on a beat", () => {
    expect(cutsOnBeat([1000, 1530, 2900], [500, 1000, 1500, 2000, 2500, 3000])).toEqual({ on: 2, cuts: 3 });
  });
});

describe("scored checklist with must-pass items", () => {
  const shots = planShots([4000, 6000, 6000], [[{ durationS: 8 }], [{ durationS: 8 }], [{ durationS: 8 }]]);
  const base = { shots, durationMs: 16000, hook: "Most traders quit in 90 days", log: LOG, width: 1080, height: 1920 };

  it("passes with the Town's layout and no music", () => {
    const q = qualityGate({ ...base, layout: FORMATS.vertical });
    expect(q.checks.filter((c) => !c.ok)).toEqual([]);
    expect(q).toMatchObject({ score: 100, pass: true });
  });

  it("sends a video back when captions sit under the apps' text, even with a high score", () => {
    const q = qualityGate({ ...base, layout: { ...FORMATS.vertical, capY: 1700 } });
    expect(q.score).toBe(95);
    expect(q.pass).toBe(false);
  });

  it("sends a video back when loudness is not measured, even with a high score", () => {
    const q = qualityGate({ ...base, log: LOG.replace("-14.2", "-30") });
    expect(q.score).toBe(90);
    expect(q.pass).toBe(false);
  });

  it("only costs points when most cuts miss the beat", () => {
    const q = qualityGate({ ...base, beatsMs: [10_000_000] });
    expect(q.checks.find((c) => c.name === "cuts on the beat")?.ok).toBe(false);
    expect(q).toMatchObject({ score: 95, pass: true });
  });
});
