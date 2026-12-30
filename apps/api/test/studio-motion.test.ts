import { deflateSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { CHARACTERS, clipFaults, fitPlan, MARKED_EDGE, motionPrompt, ollamaJudge, seenSize, SHOTS, shotsFor } from "../src/media/director.js";
import { framesFor, sceneCuts, STORY, storyShots, storyText, type StoryPlan } from "../src/media/edit.js";
import { contrast, edgeMarks, frameChange, lookOfPicture, placeText, shrinkPng, titleStyle, USUAL_FACE } from "../src/media/palette.js";
import { looseEnding, madeUpStats, mendEnding, repeatedLines, shortHeading } from "../src/media/writer.js";

/** A small RGB PNG drawn by a function, written with the given row filter. */
function png(w: number, h: number, at: (x: number, y: number) => [number, number, number], filter = 0): Buffer {
  const px = (x: number, y: number, c: number) => (x < 0 || y < 0 ? 0 : at(x, y)[c]!);
  const raw = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) {
    raw[y * (w * 3 + 1)] = filter;
    for (let x = 0; x < w; x++) for (let c = 0; c < 3; c++) {
      const a = px(x - 1, y, c), b = px(x, y - 1, c), d = px(x - 1, y - 1, c);
      const p = a + b - d, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - d);
      const guess = [0, a, b, (a + b) >> 1, pa <= pb && pa <= pc ? a : pb <= pc ? b : d][filter]!;
      raw[y * (w * 3 + 1) + 1 + x * 3 + c] = (px(x, y, c) - guess) & 255;
    }
  }
  const chunk = (type: string, data: Buffer) => { const n = Buffer.alloc(4); n.writeUInt32BE(data.length); return Buffer.concat([n, Buffer.from(type), data, Buffer.alloc(4)]); };
  const head = Buffer.alloc(13); head.writeUInt32BE(w, 0); head.writeUInt32BE(h, 4); head[8] = 8; head[9] = 2;
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", head), chunk("IDAT", deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
}

describe("text in the picture's own colours (joe, 22 Dec)", () => {
  it("reads PNGs written with any row filter", () => {
    const at = (x: number, y: number): [number, number, number] => [x * 20, y * 15, (x * y) % 256];
    const plain = shrinkPng(png(12, 16, at), 12, 16);
    expect([...plain.rgb.slice(0, 6)]).toEqual([0, 0, 0, 20, 0, 0]);
    for (const f of [1, 2, 3, 4]) expect(shrinkPng(png(12, 16, at, f), 12, 16)).toEqual(plain);
    expect(() => shrinkPng(Buffer.from("no"))).toThrow();
  });
  it("gives readable colours on every kind of picture", () => {
    const pictures: Array<(x: number, y: number) => [number, number, number]> = [
      (x, y) => (y < 20 && x > 20 ? [40, 220, 230] : [90, 12, 20]), // a red room with a cyan screen
      () => [250, 250, 250], () => [0, 0, 0], () => [128, 128, 128], () => [255, 220, 0], () => [20, 40, 200],
      (x, y) => [x * 5, y * 3, 120],
    ];
    for (const at of pictures) {
      const { palette: p } = lookOfPicture(png(48, 80, at));
      expect(contrast(p.ink, p.accent)).toBeGreaterThanOrEqual(4.5);
      expect(contrast(p.text, p.outline)).toBeGreaterThanOrEqual(4.5);
      expect(contrast(p.accent, p.outline)).toBeGreaterThanOrEqual(4.5);
    }
  });
  it("takes a colour from the picture that stands out behind the words", () => {
    const { accent } = lookOfPicture(png(48, 80, (x, y) => (y < 20 && x > 20 ? [40, 220, 230] : [90, 12, 20]))).palette;
    const [r, g, b] = [1, 3, 5].map((i) => parseInt(accent.slice(i, i + 2), 16));
    expect(Math.min(g!, b!)).toBeGreaterThan(r! + 60);
  });
  it("keeps the words and the heading off the face", () => {
    const busy = [...Array(20)].map((_, r) => (r < 3 ? 0.2 : 0.01));
    for (const face of [USUAL_FACE, { x0: 0.2, y0: 0.05, x1: 0.8, y1: 0.3 }, { x0: 0.1, y0: 0.3, x1: 0.9, y1: 0.7 }]) {
      const p = placeText([{ face, busy }]);
      const clear = (top: number, bottom: number) => bottom <= face.y0 || top >= face.y1;
      expect(clear(p.wordsTop, 0.92)).toBe(true);
      expect(clear(p.titleTop, p.titleTop + p.titleHeight)).toBe(true);
      expect(p.titleTop + p.titleHeight).toBeLessThanOrEqual(p.wordsTop);
    }
  });
  it("suits the heading's style to the picture and never repeats one", () => {
    const place = { wordsTop: 0.62, titleTop: 0.07, titleHeight: 0.15 };
    const look = (busy: number, light: number) => ({ busy: Array(20).fill(busy), light: Array(20).fill(light) });
    expect(titleStyle(look(0.01, 0.1), place)).toBe("neon");
    expect(titleStyle(look(0.2, 0.6), place)).toBe("band");
    expect(titleStyle(look(0.01, 0.6), place)).toBe("outline");
    expect(titleStyle(look(0.01, 0.1), place, "neon")).not.toBe("neon");
  });
});

describe("shots that keep moving (joe, 22 Dec: \"animated and not pictures only\")", () => {
  const say = (text: string, from = 0, step = 300) => text.split(" ").map((word, i) => ({ word, start: from + i * step, end: from + i * step + step - 20 }));
  it("plans three shots a scene, each with its own movement", () => {
    const [scene] = fitPlan({ scenes: [{ emotion: "shocked", shots: [{ action: "Koda drops the phone", motion: "Koda jumps back, the phone shatters, the camera dollies in", setting: "bedroom", camera: "wide" }] }] }, 1);
    expect(scene!.shots).toHaveLength(SHOTS);
    expect(new Set(scene!.shots.map((s) => s.camera)).size).toBe(SHOTS);
    const p = motionPrompt(scene!.shots[0]!, CHARACTERS.koda!, "shocked");
    expect(p.startsWith("Koda jumps back")).toBe(true);
    expect(p).toContain("dark brown eyes");
  });
  it("asks for more shots in a longer scene", () => {
    expect(shotsFor("Stop right there.")).toBe(2);
    expect(shotsFor("one two three four five six seven eight nine ten eleven twelve thirteen fourteen")).toBe(3);
    expect(shotsFor(Array(40).fill("word").join(" "))).toBe(4);
    expect(fitPlan({ scenes: [{ emotion: "warm", shots: [{ action: "Koda opens a window", setting: "bedroom", camera: "wide" }] }] }, 2, [2, 4]).map((s) => s.shots.length)).toEqual([2, 4]);
  });
  it("swaps a motion that stands still for a big one", () => {
    const shot = { action: "Koda holds a phone", motion: "Koda looks at the phone in the dark room", setting: "bedroom", camera: "wide" as const };
    expect(motionPrompt(shot, CHARACTERS.koda!, "shocked")).toContain("throws both arms up");
    expect(motionPrompt({ ...shot, motion: undefined } as never, CHARACTERS.koda!, "hyped")).toContain("jumps high");
  });
  it("cuts on sentence and clause ends near even thirds", () => {
    const ws = say("You tap again in bed. Your thumb aches all night, before you feel sleepy friend.");
    const cuts = sceneCuts(ws, 0, 4850, 3);
    expect(cuts).toEqual([ws[5]!.start, ws[10]!.start]);
  });
  it("covers the whole scene without gaps, and jumps closer inside a longer shot", () => {
    const words = say("One two three four five six seven eight. Nine ten eleven twelve thirteen fourteen, fifteen sixteen seventeen eighteen nineteen twenty twenty-one twenty-two.", 0, 400);
    const plan: StoryPlan[] = [1, 2, 3].map((shot) => ({ scene: 1, shot, image: `${shot}.png`, camera: "wide" }));
    const shots = storyShots(plan, words, [0], 9200);
    expect(shots[0]!.start).toBe(0);
    expect(shots.at(-1)!.end).toBe(9200);
    shots.slice(1).forEach((s, i) => expect(s.start).toBe(shots[i]!.end));
    for (const s of shots) {
      expect(s.end - s.start).toBeLessThanOrEqual(STORY.maxShotMs);
      if (s.end - s.start > 2800) expect(s.punchAt).toBeGreaterThan(s.start);
    }
  });
  it("gives a very short scene fewer shots", () => {
    const plan: StoryPlan[] = [1, 2, 3].map((shot) => ({ scene: 1, shot, image: `${shot}.png`, camera: "wide" }));
    expect(storyShots(plan, say("Stop right there."), [0], 1800)).toHaveLength(2);
  });
  it("makes every clip long enough for its shot at 0.85 speed or faster", () => {
    for (let ms: number = STORY.minShotMs; ms <= STORY.maxShotMs; ms += 50) {
      const frames = framesFor(ms);
      expect(frames % 4).toBe(1);
      expect(((frames / 24) * 1000 - 80) / ms).toBeGreaterThanOrEqual(0.85);
    }
  });
  it("puts headings and words clear of a zoomed face", () => {
    const face = { x0: 0.2, y0: 0.2, x1: 0.8, y1: 0.5 };
    const look = lookOfPicture(png(48, 80, (x, y) => [x * 4, 20, y * 2]));
    const plan: StoryPlan[] = [1, 2].map((scene) => ({ scene, shot: 1, image: `${scene}.png`, camera: "wide", face, look }));
    const t = storyText(plan, storyShots(plan, [], [0, 3000], 6000), [0, 3000], 1500);
    expect(t.titles).toHaveLength(1);
    expect(t.titles[0]!.top + t.titles[0]!.height).toBeLessThanOrEqual(face.y0);
    expect(t.places.every((p) => p.wordsTop >= face.y1)).toBe(true);
  });
});

describe("the clip check", () => {
  const ok = { glasses: "yes", hat: "yes", eyes: "brown", face: "clean" };
  it("passes a clip that moves and stays itself, and one odd answer", () => {
    expect(clipFaults(ok, [ok, { ...ok, eyes: "closed" }, ok], 0.1, [0.1, 0.1, 0.2])).toEqual([]);
    expect(clipFaults(ok, [ok, { ...ok, eyes: "blue" }, { ...ok, glasses: "no" }], 0.1)).toEqual([]);
  });
  it("catches changed eyes, lost glasses, flashes and a clip that stands still", () => {
    const blue = { ...ok, eyes: "blue" }, bare = { ...ok, glasses: "no" };
    expect(clipFaults(ok, [ok, blue, blue], 0.1)).toEqual(["the eyes turn blue"]);
    expect(clipFaults({ ...ok, eyes: "closed" }, [blue, blue, blue], 0.1, [], "dark brown eyes behind round glasses, orange cap")).toEqual(["the eyes turn blue"]);
    expect(clipFaults(ok, [bare, bare, ok], 0.1)).toEqual(["the glasses disappear"]);
    expect(clipFaults(ok, [ok, ok, ok], 0.3, [0.47, 0.4, 0.2])).toEqual(["the whole picture flashes"]);
    expect(clipFaults(ok, [ok, ok, ok], 0.01)).toEqual(["it hardly moves"]);
  });
  it("knows the size the vision model measures its boxes in", () => {
    expect(seenSize(480, 832, "qwen2.5vl:3b")).toEqual({ w: 700, h: 1204 });
    expect(seenSize(768, 1344, "qwen2.5vl:3b")).toEqual({ w: 756, h: 1344 });
    expect(seenSize(480, 832, "qwen3-vl:4b")).toEqual({ w: 1000, h: 1000 }); // Qwen3-VL: 0-1000 whatever the size
  });
  it("finds thin marks that stand at the edge, not a bright wall that moves in", () => {
    const at = (mark: boolean, wall: number) => shrinkPng(png(60, 104, (x, y) => (mark && y === 100 && x > 5 && x < 20 ? [255, 255, 255] : x < wall ? [200, 200, 200] : [30, 20, 40])), 60, 104);
    expect(edgeMarks(at(false, 0), [at(true, 0), at(true, 0), at(true, 0)])).toBeGreaterThan(MARKED_EDGE);
    expect(edgeMarks(at(false, 0), [at(false, 12), at(false, 14), at(false, 16)])).toBeLessThan(MARKED_EDGE);
    expect(clipFaults(ok, [ok, ok, ok], 0.1, [], "", 0.0025)).toEqual(["marks stand at the edge"]);
  });
  it("measures change between frames", () => {
    const a = shrinkPng(png(12, 16, () => [0, 0, 0]), 12, 16), b = shrinkPng(png(12, 16, () => [255, 255, 255]), 12, 16);
    expect(frameChange(a, a)).toBe(0);
    expect(frameChange(a, b)).toBe(1);
  });
});

describe("the picture check when an answer is lost (22 Dec)", () => {
  const answer = (o: unknown) => Response.json({ message: { content: JSON.stringify(o) } });
  const judge = (broken: (img: string) => boolean) => ollamaJudge("http://o", "see", (async (u: string | URL, init?: RequestInit) => {
    if (String(u).endsWith("/api/generate")) return Response.json({});
    const m = JSON.parse(String(init?.body)).messages[0] as { content: string; images?: string[] };
    if (m.images && broken(m.images[0]!)) return new Response("out of memory", { status: 500 });
    return answer(m.images ? { seen: "x", character: "panda", objects: "phone", anatomy: "clean", text: "none", lower_third: "calm", written: "none" } : m.content.startsWith("The brief") ? { key_objects: ["phone"] } : { found: ["phone"], line_match: 5, star: "on_model" });
  }) as typeof fetch, "think", 1);
  const items = [1, 2].map((b) => ({ png: Buffer.from([b]), line: "l", brief: "b" }));
  it("tries again, and one lost picture does not stop the others", async () => {
    let n = 0;
    expect((await judge(() => n++ === 0).scoreAll!(items)).map((r) => r.score)).toEqual([10, 10]);
    const r = await judge((i) => i === "AQ==").scoreAll!(items);
    expect(r.map((x) => x.score)).toEqual([0, 10]);
    expect(r[0]!.note).toContain("Not checked");
  });
  it("says so when nothing could be checked", async () => { await expect(judge(() => true).scoreAll!(items)).rejects.toThrow("500"); });
});

describe("the ending (Koda, 22 Dec)", () => {
  const koda = [
    { heading: "Your Thumb's Tired", narration: "You tap *again* in bed. Your thumb aches before you even feel sleepy." },
    { heading: "The Pause Reset", narration: "Next time, *pause*. Take a breath. Then check. The relief will feel *brand new*." },
    { heading: "Comment 'GLASS' if your phone feels like a lifeline", narration: "Take a breath, then check. The relief will feel *new* again. Put your thumb to bed." },
  ];
  it("spots a line said twice and a comment word from nowhere", () => {
    expect(repeatedLines(koda)).toEqual(["Take a breath, then check.", "The relief will feel new again."]);
    expect(looseEnding(koda).join()).toContain('"GLASS"');
  });
  it("mends both when the rewrites did not", () => {
    const m = mendEnding(koda);
    expect(m.at(-1)!.narration).toBe("Put your thumb to bed.");
    expect(m.at(-1)!.heading).toBe("Comment 'SLEEPY' if your phone feels like a lifeline");
    expect(m.slice(0, 2)).toEqual(koda.slice(0, 2));
  });
  it("drops the reason that belonged to the old comment word", () => {
    const s = [{ heading: "Up at two again", narration: "You are *scrolling* in the dark." }, { heading: "x", narration: "Something else happens here." }, { heading: "Sleep", narration: "Stop scrolling and sleep now. Comment *DONE* if you squeezed tonight." }];
    expect(mendEnding(s).at(-1)!.narration).toBe("Stop scrolling and sleep now. Comment *SCROLLING* if this is you.");
  });
  it("counts \"the 10th time\" as a number", () => {
    expect(madeUpStats([{ narration: "You read it for the 10th time." }], "")).toHaveLength(1);
  });
  it("lets the ending bring the hook's words back", () => {
    const s = [{ heading: "Your Thumb Never Sleeps", narration: "Your thumb is wide awake." }, { heading: "x", narration: "Something else happens here." }, { heading: "Lights Out", narration: "Now your thumb is asleep, and so are you. Comment *THUMB* if it was you." }];
    expect(repeatedLines(s)).toEqual([]);
    expect(looseEnding(s)).toEqual([]);
    expect(looseEnding([s[0]!, s[1]!, { heading: "Bye", narration: "Follow for more of this." }]).join()).toContain("call back");
  });
  it("keeps headings short enough to read", () => {
    expect(shortHeading("Comment 'THUMB' if your phone feels like a lifeline")).toBe("Comment 'THUMB'");
    expect(shortHeading("Your Thumb's Tired Before You Know It")).toBe("Your Thumb's Tired Before You Know It");
    expect(shortHeading("Your phone keeps you awake with its bright little lights").length).toBeLessThanOrEqual(40);
  });
  it("counts loose brain science as made up, and leaves everyday talk alone", () => {
    const t = "Why you can't stop scrolling";
    expect(madeUpStats([{ narration: "Your amygdala roars. It is a dopamine hit, and your brain is wired for it." }], t)).toEqual(["amygdala", "dopamine", "your brain is wired"]);
    expect(madeUpStats([{ narration: "Your brain says one more. Your brain is tired." }], t)).toEqual([]);
    expect(madeUpStats([{ narration: "That is dopamine." }], "what dopamine does")).toEqual([]);
  });
});
