import { describe, expect, it } from "vitest";
import { alignWords, readPcm, speechSpans, syllables, trimRange } from "../src/media/align.js";
import { cleanLine, cleanNarration, cleanScene } from "../src/media/clean.js";

/** A 16-bit mono WAV: a tone where `on` says, silence elsewhere. */
function wav(ms: number, on: Array<[number, number]>, rate = 24_000): Buffer {
  const n = Math.round((ms / 1000) * rate);
  const h = Buffer.alloc(44);
  h.write("RIFF", 0, "ascii"); h.writeUInt32LE(36 + n * 2, 4); h.write("WAVE", 8, "ascii");
  h.write("fmt ", 12, "ascii"); h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(1, 22);
  h.writeUInt32LE(rate, 24); h.writeUInt32LE(rate * 2, 28); h.writeUInt16LE(2, 32); h.writeUInt16LE(16, 34);
  h.write("data", 36, "ascii"); h.writeUInt32LE(n * 2, 40);
  const d = Buffer.alloc(n * 2);
  for (let i = 0; i < n; i++) {
    const t = (i / rate) * 1000;
    const v = on.some(([a, b]) => t >= a && t < b) ? Math.sin(i * 0.12) * 12_000 : 0;
    d.writeInt16LE(Math.round(v), i * 2);
  }
  return Buffer.concat([h, d]);
}

describe("script clean-up (no # or ** in the video)", () => {
  it("takes out Markdown marks, labels, hashtags and emoji", () => {
    expect(cleanLine("# Stop losing money like this")).toBe("Stop losing money like this");
    expect(cleanLine("## **The 1% rule** 🔥")).toBe("The 1% rule");
    expect(cleanLine("- Scene 2: Cut losers fast")).toBe("Cut losers fast");
    expect(cleanLine("The #1 mistake on #forex")).toBe("The number 1 mistake on forex");
    expect(cleanNarration("**Most** traders bet *too big*.\n#trading #forex #money")).toBe("*Most* traders bet *too big*.");
    expect(cleanNarration("Follow for more #trading #stocks")).toBe("Follow for more");
    const s = cleanScene({ heading: "# Hook", narration: "# Ninety percent of traders fail.", bullets: ["- one"] });
    expect(s).toEqual({ heading: "Hook", narration: "Ninety percent of traders fail.", bullets: ["one"] });
  });
});

describe("captions follow the voice", () => {
  it("finds where the voice speaks and pins sentence ends to its pauses", () => {
    // Two sentences: speech 200-2000 ms, a pause, speech 2600-4000 ms, then dead air.
    const p = readPcm(wav(4800, [[200, 1000], [1060, 2000], [2600, 4000]]))!;
    const spans = speechSpans(p.samples, p.rate);
    expect(spans[0]!.start).toBeGreaterThanOrEqual(180);
    expect(spans[0]!.start).toBeLessThanOrEqual(220);
    expect(spans.at(-1)!.end).toBeGreaterThanOrEqual(3980);
    const words = alignWords("Most traders lose. Here is why it happens to you.", spans);
    expect(words.map((w) => w.word)).toEqual(["Most", "traders", "lose.", "Here", "is", "why", "it", "happens", "to", "you."]);
    // "lose." ends where the speech stops, "Here" starts where it comes back.
    expect(Math.abs(words[2]!.end - 2000)).toBeLessThanOrEqual(20);
    expect(Math.abs(words[3]!.start - 2600)).toBeLessThanOrEqual(20);
    expect(Math.abs(words.at(-1)!.end - 4000)).toBeLessThanOrEqual(20);
    for (let i = 1; i < words.length; i++) expect(words[i]!.start).toBeGreaterThanOrEqual(words[i - 1]!.end);
    // Dead air after the last word is cut, leaving a short tail.
    expect(trimRange(spans, 4800)).toEqual({ from: spans[0]!.start - 60, to: spans.at(-1)!.end + 120 });
  });

  it("counts numbers as they are said", () => {
    expect(syllables("90%")).toBeGreaterThan(syllables("ninety"));
    expect(syllables("the")).toBe(1);
    expect(syllables("account")).toBe(2);
  });
});

describe("creator edit input", () => {
  it("finds the numbers worth counting up", async () => {
    const { parseNumber } = await import("../src/media/edit.js");
    expect(parseNumber("90%")).toEqual({ value: 90, prefix: "", suffix: "%", decimals: 0 });
    expect(parseNumber("$10,000.")).toEqual({ value: 10000, prefix: "$", suffix: "", decimals: 0 });
    expect(parseNumber("1.5x")).toEqual({ value: 1.5, prefix: "", suffix: "x", decimals: 1 });
    expect(parseNumber("traders")).toBeNull();
  });
});
