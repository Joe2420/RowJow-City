import { MOODS } from "./look.js";
import { looseEnding, madeUpStats, mendEnding, ollamaWriter, repeatedLines, type ScriptWriter, type WrittenScript } from "./writer.js";

/**
 * The writers' room (joe, 21 Dec: "what a bad script, make an actual good one"). A single pass of a
 * small local model gives flat scripts, so the script goes through the steps a real writers' room takes,
 * all on the local model: pitch several angles and pick the strongest, draft it, score the draft against
 * a craft checklist, and rewrite it with the notes when any score is weak. Uses the bigger local writer
 * model when it is installed, otherwise the default one.
 */
export interface RoomNotes { angle: string; scores: Record<string, number>; fixes: string[] }

const ANGLES_SCHEMA = {
  type: "object", required: ["angles", "best"],
  properties: {
    angles: { type: "array", minItems: 4, maxItems: 6, items: { type: "object", required: ["hook", "insight", "step", "payoff", "score"], properties: { hook: { type: "string" }, insight: { type: "string" }, step: { type: "string" }, payoff: { type: "string" }, score: { type: "integer", minimum: 1, maximum: 10 } } } },
    best: { type: "integer", minimum: 0 },
  },
};
/** What the script editor scores. "useful" since 30 Dec 2026: TikTok gave Tomorrow's Top Three 226 extra views because people found it helpful (joe: "we should make use of that"). */
const CRAFT = ["hook", "tension", "specific", "spoken", "payoff", "useful", "true", "logic"];
/** Weak here means a second rewrite. */
const AGAIN = ["useful", "true", "logic"];
/** These count double when two drafts are compared. */
const MUST = [...AGAIN, "payoff"];
const worth = (scores: Record<string, number>) => Object.entries(scores).reduce((n, [k, v]) => n + v * (MUST.includes(k) ? 2 : 1), 0) / Object.keys(scores).reduce((n, k) => n + (MUST.includes(k) ? 2 : 1), 0);
const lines = (d: WrittenScript) => d.scenes.map((s, i) => `${i + 1}. [${s.heading}] ${s.narration}`).join("\n");
const CRITIQUE_SCHEMA = {
  type: "object", required: ["scores", "fixes"],
  properties: {
    scores: { type: "object", required: [...CRAFT], properties: Object.fromEntries(CRAFT.map((k) => [k, { type: "integer", minimum: 1, maximum: 10 }])) },
    fixes: { type: "array", maxItems: 6, items: { type: "string" } },
  },
};

export const ANGLES_PROMPT = `You are the head writer of a hit animated short-video channel. For the topic, pitch 5 different angles for a 30-40 second vertical short. Each angle has:
- hook: the first spoken line, under 12 words, that makes a scrolling viewer stop (a specific picture, a contradiction, or a direct challenge; never "Did you know").
- insight: the real, true mechanism or surprising idea the video explains (something the viewer can check in their own life; no invented statistics, times or amounts, no brain parts or brain chemicals).
- step: the one exact thing the viewer does today, under 20 words: what, where and when, with things everyone has at home. Good: "Tonight, put your charger in the kitchen before you brush your teeth." Bad: "Turn off notifications" (no when or where), "use your phone less" (vague), "put it in the red box" (nobody has one).
- payoff: the final line, which brings back the hook's picture or key word, turned around, and leaves the viewer with something to do or repeat.
- score: 1-10, how likely a viewer watches to the end and shares it. Be harsh; most ideas are a 5.
Then give "best": the index of the strongest angle. Return JSON only.`;

export const CRITIQUE_PROMPT = `You are a ruthless script editor for viral vertical shorts. Score the draft 1-10 on each:
hook (would a scrolling stranger stop in the first 2 seconds), tension (does each scene pull into the next), specific (vivid concrete pictures, no generic lines), spoken (sounds natural said out loud, varied rhythm, nothing a voice would stumble on), payoff (satisfying end that calls back to the hook; an end that repeats an earlier line, or asks viewers to comment a word that is not in the hook, is a 3 at most), useful (the viewer leaves with one exact step to do today: what, where and when; vague advice like "use your phone less", a step without a when or where, or one that needs something most homes don't have, is a 4 at most), true (nothing made up or exaggerated; any number, amount of time, study, brain part, brain chemical or fact that the topic and notes do not give makes this a 1), logic (every line is literally true to life and fits the lines before it; a line that contradicts another, like a phone clock that shows the wrong time, or a claim nobody could check, makes this a 3 at most).
A 7 is average; only give 9-10 to work you would put on a top channel. Then list up to 6 concrete fixes, each naming the exact line and what to write instead; never put a number in a fix that the topic and notes do not give. Return JSON only.`;

async function askJson<T>(baseUrl: string, model: string, system: string, user: string, schema: object, f: typeof fetch): Promise<T> {
  const r = await f(new URL("/api/chat", baseUrl).toString(), {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ model, stream: false, think: false, format: schema, keep_alive: "2m", options: { temperature: 0.9, num_ctx: 8192 }, messages: [{ role: "system", content: system }, { role: "user", content: user }] }),
    signal: AbortSignal.timeout(10 * 60_000),
  });
  if (!r.ok) throw new Error(`The local writer answered ${r.status}: ${(await r.text()).slice(0, 200)}`);
  const j = (await r.json()) as { message?: { content?: string } };
  return JSON.parse((j.message?.content ?? "{}").replace(/^[\s\S]*?(\{)/, "$1")) as T;
}

/** Which writer model to use: the bigger one when Ollama has it, otherwise the default. */
export async function pickWriterModel(baseUrl: string, preferred: string | undefined, fallback: string, f: typeof fetch = fetch): Promise<string> {
  if (!preferred || preferred === fallback) return fallback;
  try {
    const r = await f(new URL("/api/tags", baseUrl).toString(), { signal: AbortSignal.timeout(5000) });
    const j = (await r.json()) as { models?: Array<{ name: string }> };
    const names = (j.models ?? []).map((m) => m.name);
    return names.some((n) => n === preferred || n === `${preferred}:latest`) ? preferred : fallback;
  } catch { return fallback; }
}

export function writersRoom(baseUrl: string, model: string, opts: { fetchImpl?: typeof fetch; host?: string; log?: (s: string) => void } = {}): ScriptWriter & { lastNotes?: RoomNotes } {
  const f = opts.fetchImpl ?? fetch;
  const log = opts.log ?? (() => undefined);
  const room: ScriptWriter & { lastNotes?: RoomNotes } = {
    enabled: true,
    async write(topic, notes, _facts, opening) {
      const host = opts.host ? `\nThe host who performs it: ${opts.host}. Write lines this character would say, in their voice.` : "";
      // 1. Pitch angles and pick the strongest.
      let angle = "";
      try {
        const a = await askJson<{ angles: Array<{ hook: string; insight: string; step?: string; payoff: string; score: number }>; best: number }>(baseUrl, model, ANGLES_PROMPT, `Topic: ${topic.slice(0, 300)}\nNotes: ${notes.slice(0, 1500) || "none"}${host}${opening ? `\nEvery hook is ${opening}.` : ""}`, ANGLES_SCHEMA, f);
        // The highest score, not the index the model gives: it counted from 1 and took a 6 over a 9 (30 Dec).
        const best = [...a.angles].sort((x, y) => y.score - x.score)[0];
        if (best) angle = `Angle chosen in the writers' room (use it): hook "${best.hook}"; the insight: ${best.insight}; ${best.step ? `the one step, said whole in the scene before the last: "${best.step}"; ` : ""}the payoff: "${best.payoff}".`;
        log(`angles: ${a.angles.map((x) => `${x.score} ${x.hook}`).join(" | ")}`);
      } catch (e) { log(`angles skipped: ${(e as Error).message.slice(0, 120)}`); }
      // 2. Draft.
      const writer = ollamaWriter(baseUrl, model, { fetchImpl: f });
      // Numbers may only come from the owner: the angle, the draft and the fixes are the model's own words.
      const facts = `${topic} ${notes}`;
      const brief = [notes, angle, host.trim()].filter(Boolean).join("\n");
      let draft: WrittenScript = await writer.write(topic, brief, facts, opening);
      // 3. Critique, 4. rewrite, up to twice while a score is weak. Every draft is scored and the best one is kept:
      // a rewrite can be worse than what it replaces (30 Dec, first try on the PC: hook 7 became 3).
      const score = async (d: WrittenScript) => {
        const c = await askJson<{ scores: Record<string, number>; fixes: string[] }>(baseUrl, model, CRITIQUE_PROMPT, `Topic: ${topic}\nNotes: ${notes.slice(0, 1500) || "none"}\nDraft:\n${lines(d)}`, CRITIQUE_SCHEMA, f);
        const claims = madeUpStats(d.scenes, facts);
        c.fixes = c.fixes.filter((x) => !madeUpStats([{ narration: x }], facts).length);
        if (claims.length) {
          c.scores.true = 1;
          c.fixes.unshift(`Take out the made-up ${claims.map((x) => `"${x}"`).join(", ")}: say it as a feeling or a picture, without a number or brain science.`);
        }
        // Checked in code, since the critic misses them (22 Dec: the ending said scene 4 again, and "Comment GLASS" came from nowhere).
        const loose = [...repeatedLines(d.scenes).map((l) => `Said twice: "${l}". Say something new there.`), ...looseEnding(d.scenes)];
        if (loose.length) { c.scores.payoff = Math.min(c.scores.payoff ?? 10, 3); c.fixes.unshift(...loose); }
        if ((c.scores.useful ?? 10) < 7) c.fixes.unshift("Say the one step whole in one line: what the viewer does, where and when today, with things everyone has at home.");
        return c;
      };
      try {
        let best = { draft, ...(await score(draft)) };
        log(`critique: ${JSON.stringify(best.scores)}`);
        room.lastNotes = { angle, scores: best.scores, fixes: best.fixes };
        for (let rewrite = 0; rewrite < 2; rewrite++) {
          const weak = Object.entries(best.scores).filter(([, v]) => v < 8);
          // The second rewrite only for what viewers would notice at once: no usable step, made-up facts, a loose ending, lines that make no sense.
          if (!weak.length || (rewrite && !looseEnding(best.draft.scenes).length && !weak.some(([k, v]) => v < 7 && AGAIN.includes(k)))) break;
          // Always named, so a critic without a usable fix still gets a rewrite (22 Dec: all sevens, no fixes, no rewrite).
          const fixes = [...best.fixes, `The weakest points: ${weak.map(([k, v]) => `${k} ${v}/10`).join(", ")}. Make those clearly stronger, and open on a heading that stops a stranger.`];
          const again = await writer.write(topic, `${brief}\nRewrite this draft, keeping what works and applying every fix.\nDraft:\n${lines(best.draft)}\nFixes:\n- ${fixes.join("\n- ")}`, facts, opening);
          const c = await score(again);
          log(`critique ${rewrite + 2}: ${JSON.stringify(c.scores)}`);
          if (worth(c.scores) >= worth(best.scores) && (c.scores.useful ?? 10) >= (best.scores.useful ?? 10) - 1) best = { draft: again, ...c };
          draft = best.draft;
        }
      } catch (e) { log(`critique skipped: ${(e as Error).message.slice(0, 120)}`); }
      draft = { ...draft, scenes: mendEnding(draft.scenes) };
      if (!(MOODS as readonly string[]).includes(draft.music)) draft = { ...draft, music: MOODS[0] };
      return draft;
    },
  };
  return room;
}

/** The Town's scriptwriter: the writers' room on the biggest local writer model that is installed. */
export function roomWriter(baseUrl: string, preferred: string | undefined, fallback: string): ScriptWriter {
  return { enabled: true, async write(topic, notes, facts, opening) { return writersRoom(baseUrl, await pickWriterModel(baseUrl, preferred, fallback)).write(topic, notes, facts, opening); } };
}
