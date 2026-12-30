import { describe, expect, it } from "vitest";
import { CHARACTERS, cleanText, fitPlan, judgeScore, ollamaJudge, shotPrompt, textMatches } from "../src/media/director.js";
import { writersRoom } from "../src/media/room.js";
import { dropClaims, madeUpStats, ollamaWriter } from "../src/media/writer.js";

const TOPIC = "Why you can't stop scrolling your phone at night";

describe("made-up numbers (Koda, 21 Dec: \"23 minutes per scroll\")", () => {
  const say = (...lines: string[]) => lines.map((narration) => ({ narration }));

  it("flags a number with a time or quantity unit that the topic and notes don't give", () => {
    expect(madeUpStats(say("You lose *23 minutes* per scroll. That’s *12 hours* of your life—gone before you notice."), TOPIC)).toEqual(["23 minutes", "12 hours"]);
    expect(madeUpStats(say("You check it ninety-six times a day.", "It takes two more hours.", "That is 40 per night."), TOPIC)).toEqual(["ninety-six times", "two more hours", "40 per"]);
  });
  it("reads headings too, since they are shown on screen", () => {
    expect(madeUpStats([{ heading: "3 Hours Gone", narration: "And you never saw them go." }], TOPIC)).toEqual(["3 Hours"]);
  });
  it("allows numbers from the topic or notes, however they are written, but not as part of a longer number", () => {
    expect(madeUpStats(say("Twenty-three minutes, gone."), "you lose 23 minutes")).toEqual([]);
    expect(madeUpStats(say("3 minutes, gone."), "you lose 23 minutes")).toEqual(["3 minutes"]);
  });
  it("allows simple arithmetic on a given number, but not on another made-up one", () => {
    expect(madeUpStats(say("That is 14 hours a week."), "2 hours a night")).toEqual([]);
    expect(madeUpStats(say("You lose 2 hours a night. That is 14 hours a week."), TOPIC)).toEqual(["2 hours", "14 hours"]);
  });
  it("leaves plain speech alone", () => {
    expect(madeUpStats(say("It says 'just one more minute'. It's 2 a.m. already.", "One hour costs you one hour.", "Take 5 breaths."), TOPIC)).toEqual([]);
  });
  it("drops the sentences with claims, and never empties a scene", () => {
    const scenes = [{ heading: "Stealing Minutes", narration: "You lose *23 minutes* per scroll. Every check costs more than you think." }, { heading: "12 Hours Gone", narration: "It takes 12 hours." }];
    expect(dropClaims(scenes, TOPIC)).toEqual([{ heading: "Stealing Minutes", narration: "Every check costs more than you think." }, { heading: "12 Hours Gone", narration: "It takes 12 hours." }]);
  });

  const beat = (n: number, extra = "") => ({ heading: `Beat ${n}`, narration: `Beat number ${n} here: your thumb flicks up again, the screen glows, and another video slides in before you even decide anything at all. ${extra}`.trim() });
  const script = (extra = "") => ({ title: "t", music: "tense", scenes: [beat(1), beat(2), beat(3, extra), beat(4)] });

  it("cuts a claim that is still there after the last try", async () => {
    const fake = (async (u: string | URL) => Response.json(String(u).endsWith("/api/chat") ? { message: { content: JSON.stringify(script("You lose 23 minutes per scroll.")) } } : {})) as typeof fetch;
    const w = await ollamaWriter("http://o", "m", { fetchImpl: fake }).write(TOPIC, "");
    expect(madeUpStats(w.scenes, TOPIC)).toEqual([]);
    expect(w.scenes).toHaveLength(4);
  });
  it("the writers' room scores invented facts 1 on true, rewrites, and does not take the draft or the fixes as a source", async () => {
    const asked: string[] = [];
    let drafts = 0;
    const fake = (async (u: string | URL, init?: RequestInit) => {
      if (!String(u).endsWith("/api/chat")) return Response.json({});
      const { messages } = JSON.parse(String(init?.body)) as { messages: Array<{ content: string }> };
      const json = (o: unknown) => Response.json({ message: { content: JSON.stringify(o) } });
      if (messages[0]!.content.startsWith("You are the head writer")) return json({ angles: [], best: 0 });
      if (messages[0]!.content.startsWith("You are a ruthless")) return json({ scores: { hook: 9, tension: 9, specific: 9, spoken: 9, payoff: 9, true: 9 }, fixes: ["Line 3: say 'You lose 23 minutes per scroll.'"] });
      asked.push(messages.at(-1)!.content);
      drafts++;
      const s = script(drafts === 4 ? "You lose 23 minutes per scroll." : "");
      return json(drafts <= 3 ? { ...s, scenes: s.scenes.map((x, i) => (i ? x : { ...x, heading: "23 Minutes Gone" })) } : s);
    }) as typeof fetch;
    const room = writersRoom("http://o", "m", { fetchImpl: fake });
    // Drafts 1-3 keep a made-up heading, which can't be cut; draft 4 takes the critic's made-up fix; draft 5 is clean.
    const out = await room.write(TOPIC, "");
    expect(madeUpStats(out.scenes, TOPIC)).toEqual([]);
    expect(drafts).toBe(5);
    expect(room.lastNotes?.scores.true).toBe(1);
    expect(room.lastNotes?.fixes.join(" ")).not.toContain("say 'You lose");
    expect(asked[4]).toContain('Remove made-up facts: "23 minutes"');
  });
});

describe("the writers' room rewrite", () => {
  it("still rewrites a weak draft when the critic gave no usable fix", async () => {
    let drafts = 0;
    let last = "";
    const beat = (n: number) => ({ heading: `Beat ${n}`, narration: `Beat number ${n} here: your thumb flicks up again, the screen glows, and another video slides in before you even decide anything at all.` });
    const fake = (async (u: string | URL, init?: RequestInit) => {
      if (!String(u).endsWith("/api/chat")) return Response.json({});
      const { messages } = JSON.parse(String(init?.body)) as { messages: Array<{ content: string }> };
      const json = (o: unknown) => Response.json({ message: { content: JSON.stringify(o) } });
      if (messages[0]!.content.startsWith("You are the head writer")) return json({ angles: [], best: 0 });
      if (messages[0]!.content.startsWith("You are a ruthless")) return json({ scores: { hook: 6, tension: 9, specific: 7, spoken: 9, payoff: 9, true: 9 }, fixes: ["Line 1: say 'You lose 23 minutes per scroll.'"] });
      drafts++;
      last = messages.at(-1)!.content;
      return json({ title: `draft ${drafts}`, music: "tense", scenes: [1, 2, 3, 4].map(beat) });
    }) as typeof fetch;
    expect((await writersRoom("http://o", "m", { fetchImpl: fake }).write(TOPIC, "")).title).toBe("draft 2");
    expect(last).toContain("weakest points: hook 6/10, specific 7/10");
    expect(last).not.toContain("23 minutes");
  });
  it("rewrites again while the step is not useful, and keeps the best draft", async () => {
    const useful = [5, 3, 6];
    let drafts = 0, scored = 0;
    const beat = (n: number) => ({ heading: `Beat ${n}`, narration: `Beat number ${n} here: your thumb flicks up again, the screen glows, and another video slides in before you even decide anything at all.` });
    const run = async (scores: number[]) => {
      drafts = scored = 0;
      const asked: string[] = [];
      const fake = (async (u: string | URL, init?: RequestInit) => {
        if (!String(u).endsWith("/api/chat")) return Response.json({});
        const { messages } = JSON.parse(String(init?.body)) as { messages: Array<{ content: string }> };
        const json = (o: unknown) => Response.json({ message: { content: JSON.stringify(o) } });
        if (messages[0]!.content.startsWith("You are the head writer")) return json({ angles: [{ hook: "h", insight: "i", step: "Tonight, put the charger in the kitchen.", payoff: "p", score: 9 }], best: 0 });
        if (messages[0]!.content.startsWith("You are a ruthless")) return json({ scores: { hook: 9, useful: scores[scored++], true: 9, logic: 9 }, fixes: [] });
        asked.push(messages.at(-1)!.content);
        return json({ title: `draft ${++drafts}`, music: "tense", scenes: [1, 2, 3, 4].map(beat) });
      }) as typeof fetch;
      return { title: (await writersRoom("http://o", "m", { fetchImpl: fake }).write(TOPIC, "")).title, asked };
    };
    const up = await run(useful);
    expect(up.title).toBe("draft 3");
    expect(up.asked[0]).toContain("put the charger in the kitchen");
    expect(up.asked[1]).toContain("Say the one step whole");
    expect((await run([6, 3, 2])).title).toBe("draft 1");
    expect((await run([9, 9, 9])).title).toBe("draft 2");
  });
});

describe("writing inside the pictures (Rex, 21 Dec: \"1 hour scropled\")", () => {
  it("keeps at most two short words or a number", () => {
    expect(["-$200", "3:00 AM", "CLOSE", "You’re wrong!", "'30 seconds.'"].map((t) => cleanText(t))).toEqual(["-$200", "3:00 AM", "CLOSE", "You’re wrong!", "30 seconds"]);
    expect(["-", "", "none", "1 hour scrolled.", "Just one more minute", "Uncontrollable"].map((t) => cleanText(t))).toEqual(Array(6).fill(undefined));
  });
  it("takes writing it can't use out of the action as well", () => {
    const [scene] = fitPlan({ scenes: [{ emotion: "serious", shots: [
      { action: "Rex's body is a clock face, screen shows '1 hour scrolled.'", setting: "dark room", camera: "wide", text: "1 hour scrolled." },
      { action: "Rex holds a phone, screen shows 'CLOSE' in bold", setting: "dark room", camera: "medium", text: "CLOSE" },
    ] }] }, 1);
    expect(scene!.shots[0]).toMatchObject({ action: "Rex's body is a clock face, screen shows glowing shapes" });
    expect(scene!.shots[0].text).toBeUndefined();
    expect(scene!.shots[1]).toMatchObject({ action: "Rex holds a phone, screen shows 'CLOSE' in bold", text: "CLOSE" });
  });
  it("asks for no writing at all in a shot that needs none", () => {
    const shot = { action: "Rex drops the phone", setting: "bedroom", camera: "wide" as const };
    expect(shotPrompt(shot, CHARACTERS.rex!, "warm")).toContain("No text");
    expect(shotPrompt({ ...shot, text: "CLOSE" }, CHARACTERS.rex!, "warm")).not.toContain("No text");
  });
  it("compares what is written with what was asked for", () => {
    expect(textMatches("'1 hour scropled.", "1 hour")).toBe(false);
    expect(textMatches("CLOSE", "close")).toBe(true);
    expect(textMatches("12:00 AM", "12:00 AM")).toBe(true);
    expect(textMatches("none", "CLOSE")).toBe(false);
    expect(textMatches("none", undefined)).toBe(true);
    expect(textMatches("10 11 12 1 2 3", undefined)).toBe(true); // a clock face
    expect(textMatches("Boom", undefined)).toBe(false);
  });
  it("scores a picture with the wrong writing under 7, so it is drawn again", async () => {
    const best = { line_match: 5, key_objects: ["phone"], found: 1, star: "on_model", anatomy: "clean", text: "readable", lower_third: "calm" };
    expect(judgeScore({ ...best, text_ok: true })).toBe(10);
    expect(judgeScore({ ...best, text_ok: false })).toBeLessThan(7);
    const ask = async (written: string) => ollamaJudge("http://o", "see", (async (_u: string | URL, init?: RequestInit) => {
      const m = JSON.parse(String(init?.body)).messages[0] as { content: string; images?: string[] };
      const o = m.images ? (m.content.includes("Write exactly any text") ? { written } : { seen: "raptor with a phone", character: "raptor", objects: "phone", action: "stares", anatomy: "clean", text: "readable", lower_third: "calm" })
        : m.content.startsWith("The brief") ? { key_objects: ["phone"] } : { found: ["phone"], line_match: 5, star: "on_model" };
      return Response.json({ message: { content: JSON.stringify(o) } });
    }) as typeof fetch, "think").score(Buffer.from([1]), "line", "brief", "Rex", "1 HOUR");
    expect((await ask("1 HOUR")).score).toBe(10);
    const bad = await ask("1 hour scropled");
    expect(bad.score).toBeLessThan(7);
    expect(bad.note).toContain('reads "1 hour scropled", wanted "1 HOUR"');
  });
});

describe("picture check answers that are cut off or empty (28 Dec practice: 4 of 17 lost)", () => {
  it("reads JSON from a fence or with words around it, and says why an answer could not be read", async () => {
    const { readJson } = await import("../src/media/director.js");
    expect(readJson<{ a: number }>('```json\n{"a": 1}\n```')).toEqual({ a: 1 });
    expect(() => readJson("")).toThrow("Empty answer");
    expect(() => readJson('{"seen": "a dino', "length")).toThrow("cut off after 16 characters (stopped: length)");
  });
  it("asks again with a little freedom and more room, so the same broken answer does not come back", async () => {
    const asked: Array<{ temperature: number; num_predict: number }> = [];
    let n = 0;
    const judge = ollamaJudge("http://o", "see", (async (_u: string | URL, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body));
      if (body.messages[0].images) asked.push(body.options);
      const m = body.messages[0] as { content: string; images?: string[] };
      // The first two looks at the picture break: one empty, one cut off.
      if (m.images && !m.content.includes("Write exactly any text") && n++ < 2) return Response.json({ message: { content: n === 1 ? "" : '{"seen": "raptor' } });
      const o = m.images ? (m.content.includes("Write exactly any text") ? { written: "" } : { seen: "raptor with a phone", character: "raptor", objects: "phone", action: "stares", anatomy: "clean", text: "none", lower_third: "calm" })
        : m.content.startsWith("The brief") ? { key_objects: ["phone"] } : { found: ["phone"], line_match: 5, star: "on_model" };
      return Response.json({ message: { content: JSON.stringify(o) } });
    }) as typeof fetch, "think", 0);
    const r = await judge.score(Buffer.from([1]), "line", "brief", "Rex");
    expect(r.score).toBeGreaterThan(0);
    expect(asked.slice(0, 3).map((o) => o.temperature)).toEqual([0, 0.3, 0.3]);
    expect(asked[1]!.num_predict).toBe(2048);
  });
});

describe("the last try goes without the schema (29 Dec: empty answers on every try)", () => {
  it("drops format on the third try only", async () => {
    const formats: boolean[] = [];
    let n = 0;
    const judge = ollamaJudge("http://o", "see", (async (_u: string | URL, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body));
      const m = body.messages[0] as { content: string; images?: string[] };
      if (m.images && !m.content.includes("Write exactly any text")) { formats.push("format" in body); if (n++ < 2) return Response.json({ message: { content: "" } }); }
      const o = m.images ? (m.content.includes("Write exactly any text") ? { written: "" } : { seen: "raptor", character: "raptor", objects: "phone", action: "stares", anatomy: "clean", text: "none", lower_third: "calm" })
        : m.content.startsWith("The brief") ? { key_objects: ["phone"] } : { found: ["phone"], line_match: 5, star: "on_model" };
      return Response.json({ message: { content: "Here it is: " + JSON.stringify(o) } });
    }) as typeof fetch, "think", 0);
    expect((await judge.score(Buffer.from([1]), "line", "brief", "Rex")).score).toBeGreaterThan(0);
    expect(formats.slice(0, 3)).toEqual([true, true, false]);
  });
});
