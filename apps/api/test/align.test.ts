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

describe("music made on this PC (ACE-Step)", () => {
  it("lines the beat grid up with the track's hits", async () => {
    const { beatGrid } = await import("../src/media/music.js");
    // Clicks every 0.5 s (120 BPM) starting at 0.2 s.
    const hits: Array<[number, number]> = [];
    for (let t = 200; t < 8000; t += 500) hits.push([t, t + 40]);
    const p = readPcm(wav(8000, hits))!;
    const beats = beatGrid(p.samples, p.rate, 120);
    expect(Math.abs(beats[0]! - 0.2)).toBeLessThanOrEqual(0.02);
    expect(Math.abs(beats[1]! - beats[0]! - 0.5)).toBeLessThanOrEqual(0.011);
  });

  it("asks ACE-Step for an instrumental, waits for it and saves it with its beats", async () => {
    const { aceStepMaker } = await import("../src/media/music.js");
    const { mkdtempSync, readFileSync, existsSync } = await import("node:fs");
    const { tmpdir } = await import("node:os");
    const path = await import("node:path");
    const dir = mkdtempSync(path.join(tmpdir(), "rowjow-music-"));
    const asked: Array<{ url: string; body: unknown }> = [];
    let polls = 0;
    const fake = (async (u: string | URL, init?: RequestInit) => {
      const url = String(u);
      asked.push({ url, body: init?.body ? JSON.parse(String(init.body)) : null });
      if (url.endsWith("/release_task")) return Response.json({ data: { task_id: "t1", status: "queued" }, code: 200 });
      if (url.endsWith("/query_result")) {
        polls++;
        return Response.json({ data: [polls < 2 ? { task_id: "t1", status: 0, result: "[]" } : { task_id: "t1", status: 1, result: JSON.stringify([{ file: "/tmp/acestep/out.wav" }]) }] });
      }
      if (url.includes("/v1/audio?path=")) return new Response(wav(3000, [[100, 140], [600, 640]]));
      return new Response("no", { status: 404 });
    }) as typeof fetch;
    const file = await aceStepMaker("http://127.0.0.1:8002", { fetchImpl: fake, pollMs: 1 }).make(dir, "upbeat", 20, "abc12345v1");
    expect(file).toBe(path.join(dir, "music", "upbeat_ace_abc12345v1.wav"));
    expect(existsSync(file!)).toBe(true);
    const note = JSON.parse(readFileSync(file!.replace(/\.wav$/, ".json"), "utf8"));
    expect(note.bpm).toBe(128);
    expect(note.beats.length).toBeGreaterThan(3);
    expect(asked[0]!.body).toMatchObject({ lyrics: "[Instrumental]", bpm: 128, audio_duration: 23, audio_format: "wav" });
    expect(asked.at(-1)!.url).toContain(encodeURIComponent("/tmp/acestep/out.wav"));
  });
});

describe("cartoon acts", () => {
  it("turns clauses into short acts with a pose, a prop and a changing shot", async () => {
    const { planActs, propFor, moodFor, mouthTrack } = await import("../src/media/cartoon.js");
    const words = "Most traders lose money fast. They see a perfect setup, go all in, and one bad candle wipes out the account. Never risk more than one percent.".split(" ")
      .map((word, i) => ({ word, start: i * 300, end: i * 300 + 250 }));
    const acts = planActs(words, 8400);
    expect(acts.length).toBeGreaterThanOrEqual(4);
    expect(acts[0]).toMatchObject({ start: 0, shot: "close", mood: "bad" });
    for (let i = 1; i < acts.length; i++) {
      expect(acts[i]!.start).toBe(acts[i - 1]!.end);
      expect(acts[i]!.end - acts[i]!.start).toBeLessThanOrEqual(3000);
    }
    expect(acts.at(-1)!.end).toBe(8400);
    expect(new Set(acts.map((a) => a.shot)).size).toBeGreaterThan(1);
    expect(propFor("Never risk more than one percent.", moodFor("Never risk more than one percent."))).toBe("percent");
    expect(propFor("Set a stop loss first", "neutral")).toBe("shield");
    const p = readPcm(wav(1000, [[0, 500]]))!;
    const m = mouthTrack(p.samples, p.rate, 0, 1000);
    expect(m.length).toBe(30);
    expect(m[5]).toBeGreaterThan(0.5);
    expect(m[25]).toBe(0);
  });
});

describe("scriptwriter for topic-only videos (free model on the PC)", () => {
  it("asks Ollama for a JSON script with an example, sends a short one back, frees the graphics card, and tidies the result", async () => {
    const { ollamaWriter } = await import("../src/media/writer.js");
    const sent: Array<{ url: string; body: Record<string, unknown> }> = [];
    const short = {
      title: "Why traders blow up", music: "tense",
      scenes: [
        { heading: "# 90% Blow Up", narration: "Ninety percent of traders *blow* their account. #trading #forex" },
        { heading: "The real reason", narration: "They bet too big on one perfect looking setup." },
        { heading: "The fix", narration: "Risk *one percent* per trade, never more than that." },
        { heading: "Tiny", narration: "Too short." },
      ],
    };
    const long = {
      ...short,
      scenes: [
        short.scenes[0]!,
        { heading: "The real reason", narration: "They bet too big on one perfect looking setup. One candle goes the wrong way and half the account is gone before lunch." },
        { heading: "Why it feels right", narration: "A big win feels close, so the size creeps up. Fear of missing out does the maths for you, and it is always wrong." },
        { heading: "The fix", narration: "Risk *one percent* per trade, never more than that. Small losses keep you in the game long enough to learn. Comment if you did this too." },
      ],
    };
    const fake = (async (u: string | URL, init?: RequestInit) => {
      sent.push({ url: String(u), body: JSON.parse(String(init?.body)) });
      const chats = sent.filter((x) => x.url.endsWith("/api/chat")).length;
      return Response.json({ message: { content: JSON.stringify(chats === 1 ? short : long) } });
    }) as typeof fetch;
    const w = await ollamaWriter("http://127.0.0.1:11434", "qwen3:8b", { fetchImpl: fake }).write("why traders blow up accounts", "90% of traders blow their account. Risk one percent per trade.");
    const chats = sent.filter((x) => x.url.endsWith("/api/chat"));
    expect(chats).toHaveLength(2);
    expect(chats[0]!.body).toMatchObject({ model: "qwen3:8b", stream: false, think: false });
    expect((chats[0]!.body.messages as unknown[]).length).toBe(4); // system, example ask, example script, the real ask
    expect(JSON.stringify(chats[1]!.body.messages)).toContain("words. Rewrite it");
    expect(sent.at(-1)).toMatchObject({ url: "http://127.0.0.1:11434/api/generate", body: { model: "qwen3:8b", keep_alive: 0 } });
    expect(w.music).toBe("tense");
    expect(w.scenes).toHaveLength(4);
    expect(w.scenes[0]).toEqual({ heading: "90% Blow Up", narration: "Ninety percent of traders *blow* their account." });
  });

  it("uses the longest nearly long enough script after the last try, but never a far too short one", async () => {
    const { ollamaWriter, wordCount } = await import("../src/media/writer.js");
    const script = (words: number) => ({ title: `${words}`, music: "tense", scenes: [0, 1, 2, 3].map((i) => ({ heading: `Scene ${i}`, narration: `${Array.from({ length: words / 4 }, (_, k) => `word${i}x${k}`).join(" ")}.` })) });
    const run = (sizes: number[]) => {
      let n = 0;
      const fake = (async (u: string | URL) => Response.json(String(u).endsWith("/api/chat") ? { message: { content: JSON.stringify(script(sizes[n++]!)) } } : {})) as typeof fetch;
      return ollamaWriter("http://o", "m", { fetchImpl: fake }).write("t", "");
    };
    expect(wordCount((await run([72, 76, 40])).scenes)).toBe(76);
    await expect(run([40, 60, 68])).rejects.toThrow(/only 68 words/);
  });

  it("the example script is long enough to pass its own check", async () => {
    const { EXAMPLE_SCRIPT, wordCount } = await import("../src/media/writer.js");
    expect(wordCount(EXAMPLE_SCRIPT.scenes)).toBeGreaterThanOrEqual(80);
  });

  it("turns down a script that copies the example's lines", async () => {
    const { EXAMPLE_SCRIPT, fitWritten, copiedFromExample } = await import("../src/media/writer.js");
    expect(() => fitWritten(EXAMPLE_SCRIPT)).toThrow(/copied the example/);
    const own = [{ heading: "Ninety Percent Blow Up", narration: "Most new traders risk far too much on one trade, then chase the loss with an even bigger one." }];
    expect(copiedFromExample(own)).toEqual([]);
  });

  it("says so when the model wrote nothing usable", async () => {
    const { fitWritten } = await import("../src/media/writer.js");
    expect(() => fitWritten({ title: "x", music: "calm", scenes: [] })).toThrow();
  });
});

describe("what the voice says (joe, 21 Dec: it said \"dollar 200\")", () => {
  it("reads money, percentages and ratios the way people say them", async () => {
    const { spoken } = await import("../src/media/clean.js");
    expect(spoken("You lost *$200* today.")).toBe("You lost 200 dollars today.");
    expect(spoken("Risk 1% of $1,000, that's $10.")).toBe("Risk 1 percent of 1,000 dollars, that's 10 dollars.");
    expect(spoken("€300 gone, a $5k account, 3x more, 1:2 risk & reward, $1 bet")).toBe("300 euros gone, a 5 thousand dollars account, 3 times more, 1 to 2 risk and reward, 1 dollar bet");
  });
  it("puts the stated fact on the picture", async () => {
    const { propFor, labelFor } = await import("../src/media/cartoon.js");
    expect(propFor("You lost $200 today.", "bad")).toBe("moneyFly");
    expect(labelFor("You lost $200 today.", "moneyFly", "bad")).toBe("−$200");
    expect(propFor("Take five deep breaths.", "neutral")).toBe("breath");
    expect(labelFor("Take five deep breaths.", "breath", "neutral")).toBe("5 BREATHS");
    expect(propFor("Jot down what went wrong.", "bad")).toBe("notebook");
  });
});

describe("the model studio: director, pictures, story shots (21 Dec)", () => {
  it("fills a short plan to one plan per scene with two shots, and writes picture prompts in the house style", async () => {
    const { fitPlan, shotPrompt, CHARACTERS, voiceFor } = await import("../src/media/director.js");
    const plan = fitPlan({ scenes: [{ emotion: "shocked", shots: [{ action: "Rex stares at a phone showing -$200", setting: "dark bedroom", camera: "close-up", text: "-$200" }] }] }, 2);
    expect(plan).toHaveLength(2);
    expect(plan[0]!.shots[1]!.camera).toBe("wide");
    const prompt = shotPrompt(plan[0]!.shots[0]!, CHARACTERS.rex!, "shocked");
    expect(prompt).toContain("3D animated feature film");
    expect(prompt.startsWith("Close-up of Rex")).toBe(true);
    expect(prompt).toContain('"-$200"');
    const { judgeScore, planMusic } = await import("../src/media/director.js");
    const best = { line_match: 5, key_objects: ["phone", "chains"], found: 2, star: "on_model", anatomy: "clean", text: "readable", lower_third: "calm" };
    expect(judgeScore(best)).toBe(10);
    expect(judgeScore({ ...best, line_match: 3, found: 1, lower_third: "busy" })).toBe(6);
    expect(judgeScore({ ...best, line_match: 1, found: 0 })).toBeLessThanOrEqual(4);
    expect(judgeScore({ ...best, anatomy: "broken" })).toBe(2);
    expect(planMusic({ music: "dreamy synthwave at 95 bpm, airy pads", scenes: [] })).toBe("dreamy synthwave at 95 bpm, airy pads");
    const { briefBpm, musicCaption } = await import("../src/media/music.js");
    expect(briefBpm("dreamy synthwave at 95 bpm")).toBe(95);
    expect(musicCaption("lofi piano.")).toContain("instrumental, no vocals");
    expect(voiceFor("hyped").exaggeration).toBeGreaterThan(voiceFor("calm").exaggeration);
  });
  it("asks ComfyUI for a picture and downloads it", async () => {
    const { comfyPictureMaker } = await import("../src/media/comfy.js");
    const calls: string[] = [];
    const fake = (async (u: string | URL) => {
      const url = String(u); calls.push(url);
      if (url.endsWith("/prompt")) return Response.json({ prompt_id: "p1" });
      if (url.includes("/history/")) return Response.json({ p1: { status: { status_str: "success" }, outputs: { "10": { images: [{ filename: "a.png", subfolder: "", type: "output" }] } } } });
      return new Response(new Uint8Array([137, 80, 78, 71]));
    }) as typeof fetch;
    const png = await comfyPictureMaker("http://127.0.0.1:8188", { unet: "u", clip: "c", vae: "v" }, { fetchImpl: fake, pollMs: 1 }).draw("a raptor", { width: 768, height: 1344, seed: 1 });
    expect(png[1]).toBe(80);
    expect(calls.some((c) => c.includes("/view?filename=a.png"))).toBe(true);
  });
  it("spots made-up statistics that the topic and notes don't give", async () => {
    const { madeUpStats } = await import("../src/media/writer.js");
    const scenes = [{ narration: "Studies show 20% of people scroll at night." }, { narration: "Take 5 breaths and put the phone down." }];
    expect(madeUpStats(scenes, "Why you can't stop scrolling")).toEqual(["20%", "Studies show"]);
    expect(madeUpStats(scenes, "scrolling; a study found 20% do it")).toEqual([]);
  });
  it("records a line again when the listener hears it garbled, and keeps the best take", async () => {
    const { checkedTake, wordErrorRate } = await import("../src/media/voice.js");
    expect(wordErrorRate("You lost $200 today.", "you lost 200 dollars today")).toBe(0);
    expect(wordErrorRate("Write it down.", "write it town")).toBeCloseTo(1 / 3);
    const seeds: number[] = [];
    const voice = { enabled: true, up: async () => true, speak: async (_t: string, s: { seed?: number }) => { seeds.push(s.seed!); return Buffer.from([s.seed!]); } };
    const heard = ["write it blrgh", "write it down"];
    const ears = { enabled: true, transcribe: async () => ({ text: heard.shift()! }) };
    const r = await checkedTake(voice, ears, "Write it down.", { exaggeration: 0.8, cfg_weight: 0.4, temperature: 0.8 });
    expect(r).toEqual({ wav: Buffer.from([21]), wer: 0, takes: 2 });
    expect(seeds).toEqual([7, 21]);
  });
  it("counts the words that were not said clearly in the practice score", async () => {
    const { unclearWords } = await import("../src/media/voice.js");
    const { championScores, DEFAULT_TUNING, videoScore } = await import("../src/media/practice.js");
    const { toMsWords } = await import("../src/media/words.js");
    const heard = toMsWords([{ word: " Put", start: 0, end: 0.3, probability: 0.31 }, { word: " another", start: 0.3, end: 0.45, probability: 0.99 }, { word: " to", start: 0.45, end: 0.55, probability: 0.9 }, { word: " blrgh", start: 0.6, end: 0.9, probability: 0.1 }, { word: " there.", start: 0.9, end: 1.2 }]);
    expect(unclearWords("Put another one to there.", heard)).toEqual(["Put", "another"]);
    expect(videoScore([8, 6], [0.1, 0.1], 0.1)).toBe(5.5);
    const day = { day: "2026-12-23", tuning: DEFAULT_TUNING, knob: "steps", kept: true, topic: "", look: "rex" };
    expect(championScores([{ ...day, score: 7 }])).toEqual([7]);
    expect(championScores([{ ...day, score: 7 }, { ...day, score: 6, unclear: [] }, { ...day, score: 9, kept: false, unclear: [] }])).toEqual([6]);
  });
  it("practises one setting a day and keeps it only when it clearly wins", async () => {
    const { DEFAULT_TUNING, keepTrial, trialFor, videoScore, readChampion } = await import("../src/media/practice.js");
    const changed = [0, 1, 2, 3].map((d) => trialFor(DEFAULT_TUNING, d));
    expect(changed.map((c) => c.knob)).toEqual(["steps", "shift", "style", "voiceBoost"]);
    for (const c of changed) expect(Object.entries(c.tuning).filter(([k, v]) => DEFAULT_TUNING[k as keyof typeof DEFAULT_TUNING] !== v)).toHaveLength(1);
    expect(videoScore([8, 6], [0.1, 0.1])).toBe(6);
    expect(keepTrial(7.2, [7, 7, 7])).toBe(false);
    expect(keepTrial(7.4, [7, 7, 7])).toBe(true);
    expect(readChampion("/nowhere")).toEqual(DEFAULT_TUNING);
  });
  it("locks caption words to the times speech-to-text heard them", async () => {
    const { alignToHeard } = await import("../src/media/align.js");
    const heard = [["you", 100, 300], ["lost", 320, 600], ["200", 650, 900], ["dollars", 900, 1300], ["today", 1400, 1800]].map(([word, start, end]) => ({ word: word as string, start: start as number, end: end as number }));
    const w = alignToHeard("You lost $200 today.", heard);
    expect(w.map((x) => x.word)).toEqual(["You", "lost", "$200", "today."]);
    expect(w.map((x) => x.start)).toEqual([100, 320, 650, 1400]);
    expect(w[2]!.end).toBe(1300);
    // A word the listener missed gets the time between its neighbours.
    const gap = alignToHeard("You really lost today.", heard.filter((h) => h.word !== "200" && h.word !== "dollars"));
    expect(gap[1]!.start).toBeGreaterThanOrEqual(300);
    expect(gap[1]!.end).toBeLessThanOrEqual(400);
  });
  it("runs the writers' room: pitch angles, draft, critique, rewrite when a score is weak", async () => {
    const { writersRoom } = await import("../src/media/room.js");
    const scene = (n: number, w: string) => ({ heading: `Beat ${n} ${w}`, narration: `${w} line ${n}: your thumb flicks up again, the screen glows, and one more video turns into forty. ${w} keeps it going.` });
    const script = (w: string) => ({ title: w, music: "playful", scenes: [1, 2, 3, 4].map((n) => scene(n, w)) });
    const asks: string[] = [];
    let drafts = 0;
    const fake = (async (u: string | URL, init?: RequestInit) => {
      const url = String(u);
      if (url.endsWith("/api/generate")) return Response.json({});
      const body = JSON.parse(String(init?.body));
      const sys = body.messages[0].content as string;
      asks.push(sys.slice(0, 20));
      if (sys.startsWith("You are the head writer")) return Response.json({ message: { content: JSON.stringify({ angles: [{ hook: "Your thumb has a mind", insight: "variable rewards", payoff: "Thumb down", score: 8 }, { hook: "meh", insight: "x", payoff: "y", score: 3 }, { hook: "a", insight: "b", payoff: "c", score: 2 }, { hook: "d", insight: "e", payoff: "f", score: 1 }], best: 0 }) } });
      if (sys.startsWith("You are a ruthless")) return Response.json({ message: { content: JSON.stringify({ scores: { hook: 6, tension: 8, specific: 8, spoken: 8, payoff: 8, true: 9 }, fixes: ["Line 1: start on the thumb"] }) } });
      drafts++;
      return Response.json({ message: { content: JSON.stringify(script(drafts === 1 ? "first" : "next")) } });
    }) as typeof fetch;
    const room = writersRoom("http://x", "qwen3:30b", { fetchImpl: fake });
    const out = await room.write("Why you can't stop scrolling", "");
    expect(out.title).toBe("next");
    expect(drafts).toBe(2);
    expect(room.lastNotes?.angle).toContain("Your thumb has a mind");
  });
  it("animates a picture through a saved ComfyUI image-to-video workflow", async () => {
    const { comfyClipMaker, fillWorkflow } = await import("../src/media/comfy.js");
    expect(fillWorkflow({ a: { inputs: { seed: "{{SEED}}", text: "go {{PROMPT}}", image: "{{IMAGE}}" } } }, { SEED: 7, PROMPT: "run", IMAGE: "x.png" })).toEqual({ a: { inputs: { seed: 7, text: "go run", image: "x.png" } } });
    let sent: unknown = null;
    const fake = (async (u: string | URL, init?: RequestInit) => {
      const url = String(u);
      if (url.endsWith("/upload/image")) return Response.json({ name: "up.png" });
      if (url.endsWith("/prompt")) { sent = JSON.parse(String(init?.body)).prompt; return Response.json({ prompt_id: "p" }); }
      if (url.includes("/history/")) return Response.json({ p: { status: { status_str: "success" }, outputs: { "9": { gifs: [{ filename: "w.mp4", subfolder: "", type: "output" }] } } } });
      return new Response(new Uint8Array([0, 0, 0, 24]));
    }) as typeof fetch;
    const r = await comfyClipMaker("http://c", { "1": { inputs: { image: "{{IMAGE}}", length: "{{FRAMES}}" } } }, { frames: 49, fps: 24, width: 480, height: 832 }, { fetchImpl: fake, pollMs: 1 }).animate(Buffer.from([1]), "Rex jumps", { seed: 3 });
    expect(sent).toEqual({ "1": { inputs: { image: "up.png", length: 49 } } });
    expect(r.ms).toBe(2042);
    expect(r.mp4.length).toBe(4);
  });
  it("asks Qwen3-VL to answer without thinking and with room for the whole answer (26 Dec: the practice's JSON was cut off)", async () => {
    const { ollamaJudge } = await import("../src/media/director.js");
    const sent: Array<{ think?: boolean; options?: { num_predict?: number } }> = [];
    const fake = (async (_u: string | URL, init?: RequestInit) => { sent.push(JSON.parse(String(init?.body))); return Response.json({ message: { content: "{}" } }); }) as typeof fetch;
    await ollamaJudge("http://o", "qwen3-vl:4b", fake, "qwen3:8b").look(Buffer.from([1]));
    expect(sent[0]!.think).toBe(false);
    expect(sent[0]!.options?.num_predict).toBeGreaterThanOrEqual(1024);
  });
  it("judges a picture blind: the vision model describes it, then the text model compares it with the line", async () => {
    const { ollamaJudge } = await import("../src/media/director.js");
    const sent: Array<{ model?: string; think?: boolean; messages?: { content?: string; images?: string[] }[] }> = [];
    const fake = (async (_u: string | URL, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body));
      sent.push(body);
      const answer = body.messages[0].images
        ? { seen: "a green raptor staring at a phone", character: "green raptor in a black jacket", objects: "phone, desk", action: "staring, shocked", anatomy: "clean", text: "none", lower_third: "busy" }
        : body.messages[0].content.startsWith("The brief") ? { key_objects: ["phone", "red chart"] }
        : { found: ["Phone", "gold chain"], line_match: 3, star: "on_model" };
      return Response.json({ message: { content: JSON.stringify(answer) } });
    }) as typeof fetch;
    const r = await ollamaJudge("http://127.0.0.1:11434", "qwen2.5vl:3b", fake, "qwen3:8b").score(Buffer.from([1, 2, 3]), "You lost 200 dollars.", "raptor staring at a red chart", "Rex, a green cartoon raptor");
    // line 3/5 = 1, objects 1/2 = 2 (the gold chain was not asked for), star 2, anatomy 1, busy lower third 0
    expect(r.score).toBe(6);
    expect(r.note).toBe("Shows: a green raptor staring at a phone. line 3/5, objects 1/2 (phone, red chart), busy lower third.");
    expect(sent[0]!.model).toBe("qwen2.5vl:3b");
    expect(sent[0]!.messages?.[0]?.content).not.toContain("red chart");
    expect(sent[0]!.messages?.[0]?.images?.[0]).toBe("AQID");
    // Then it only reads the writing, still without being told what was meant.
    expect(sent[1]!.messages?.[0]?.content).toContain("Write exactly any text visible");
    expect(sent[1]!.messages?.[0]?.images?.[0]).toBe("AQID");
    expect(sent[2]!.model).toBe("qwen3:8b");
    expect(sent[2]!.think).toBe(false);
    // The objects are chosen from the brief alone, before the description is shown.
    expect(sent[2]!.messages?.[0]?.content).toContain("red chart");
    expect(sent[2]!.messages?.[0]?.content).not.toContain("staring at a phone");
    expect(sent[3]!.messages?.[0]?.content).toContain("Rex, a green cartoon raptor");
  });
  it("looks at all pictures before comparing any, so the graphics card swaps models once", async () => {
    const { ollamaJudge } = await import("../src/media/director.js");
    const calls: string[] = [];
    const fake = (async (u: string | URL, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body));
      if (String(u).endsWith("/api/generate")) { calls.push(`unload ${body.model}`); return Response.json({}); }
      calls.push(body.model);
      const n = body.messages[0].images?.[0];
      const answer = n ? { seen: n === "AQ==" ? "one" : "two", character: "raptor", objects: "phone", action: "x", anatomy: "clean", text: "none", lower_third: "calm" }
        : body.messages[0].content.startsWith("The brief") ? { key_objects: ["phone"] }
        : { found: ["phone"], star: "on_model", line_match: String(body.messages[0].content).includes("shows: one") ? 5 : 2 };
      return Response.json({ message: { content: JSON.stringify(answer) } });
    }) as typeof fetch;
    const r = await ollamaJudge("http://o", "see", fake, "think").scoreAll!([1, 2].map((b) => ({ png: Buffer.from([b]), line: "l", brief: "b" })), "Rex");
    expect(calls).toEqual(["see", "see", "see", "see", "unload see", "think", "think", "think", "think", "unload think"]);
    expect(r.map((x) => x.score)).toEqual([10, 4]);
  });
  it("cuts each scene's two shots at the clause end nearest halfway", async () => {
    const { storyShots } = await import("../src/media/edit.js");
    const words = ["You", "lost", "today.", "But", "that's", "fine."].map((w, i) => ({ word: w, start: i * 300, end: i * 300 + 280 }));
    const shots = storyShots([{ scene: 1, shot: 1, image: "a.png", camera: "close-up" }, { scene: 1, shot: 2, image: "b.png", camera: "wide" }], words, [0], 1900);
    expect(shots).toEqual([{ start: 0, end: 900, image: "a.png", camera: "close-up" }, { start: 900, end: 1900, image: "b.png", camera: "wide" }]);
  });
});
