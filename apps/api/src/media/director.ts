import { z } from "zod";

/**
 * The director (joe, 21 Dec 2026: the drawn pictures "look trash" and don't show what is said; he wants
 * his own models to make the videos and get better each day). After the script is written, the same free
 * local model (Qwen3 via Ollama) plans the film: for every scene an emotion for the voice and two shots,
 * each a picture brief that shows literally what that half of the scene says, with the channel's
 * character acting it. The picture model (Z-Image-Turbo in ComfyUI) draws each brief in one fixed style,
 * so a video looks like stills from one animated film. No paid call.
 */

export const EMOTIONS = ["shocked", "urgent", "serious", "calm", "warm", "playful", "hyped"] as const;
export type Emotion = (typeof EMOTIONS)[number];

export interface Character { name: string; look: string; persona?: string; /** How the voice should sound, for voice models that take a description. */ voice?: string }
export interface Shot { action: string; setting: string; camera: "close-up" | "medium" | "wide" | "low angle" | "over the shoulder" | "top-down"; text?: string }
export interface ScenePlan { emotion: Emotion; shots: [Shot, Shot] }

/** The house style every picture is drawn in: stills from one bold 2D animated film. */
export const FILM_STYLE = "still frame from a premium 2D animated film, bold clean ink outlines, rich cel shading, cinematic lighting with strong rim light, vivid saturated colors, expressive exaggerated acting, detailed painted background, vertical 9:16 composition with the main subject in the upper two thirds and a calmer lower third, sharp focus, no subtitles, no watermark";

/** Characters to choose from (joe, 21 Dec: "new characters", "more fictional, go hard, catchy"). */
export const CHARACTERS: Record<string, Character> = {
  rex: { name: "Rex", look: "Rex, a cocky anthropomorphic neon-green raptor dinosaur with a gold chain, a black bomber jacket and white sneakers, huge expressive yellow eyes, sharp grin" },
  koda: { name: "Koda", look: "Koda, a chunky anthropomorphic red panda street hustler with a backwards orange cap, round glasses, a purple hoodie and a striped tail, big expressive eyes", persona: "Koda, a chill, nerdy red panda who explains things with surprising little facts and dry jokes, like a smart older brother", voice: "a warm, slightly nasal young man, relaxed and playful, with a dry deadpan wit" },
  vexa: { name: "Vexa", look: "Vexa, a sleek anthropomorphic black cat cyber-ninja with a glowing cyan visor pushed up on her head, a short cape, cyan glowing stripes on a dark suit, big golden eyes", persona: "Vexa, a calm, sharp cyber-ninja cat who speaks in short cool lines, a little mysterious, like she is letting you in on a secret", voice: "a young woman with a low, smooth, confident voice, cool and controlled, half-whispering the key lines" },
};

export const DIRECTOR_PROMPT = `You are the director of a viral animated short. You get the script (scenes with narration) and the main character.
For EVERY scene return:
- emotion: how the narrator should sound for that scene, one of: ${EMOTIONS.join(", ")}.
- shots: exactly 2 shots. Shot 1 shows the first half of the narration, shot 2 the second half.
Each shot is ONE frozen frame a picture model will draw:
- action: what the character is doing and feeling in that frame, with a strong pose and facial expression, and the concrete objects that show what is said (if it says "you lost 200 dollars", show the character staring at a phone with a red minus 200 dollars on a crashing chart; if it says "your heart races", show the character clutching their chest with a glowing pounding heart). Literal, specific, visual. 15 to 35 words.
- setting: where it happens, with lighting and colors that match the emotion. 6 to 15 words.
- camera: one of close-up, medium, wide, low angle, over the shoulder, top-down. Vary them; never the same camera twice in a row.
- text: optional, at most 3 words that appear IN the picture on a screen, sign or note (like "-$200"), only when the narration says a number or a key word. Otherwise leave it out.
Never describe the character's looks (the picture model already knows them); only call them by name. No logos, no real brands, no real people.`;

export const DIRECTOR_SCHEMA = {
  type: "object",
  required: ["scenes"],
  properties: {
    scenes: {
      type: "array",
      items: {
        type: "object",
        required: ["emotion", "shots"],
        properties: {
          emotion: { type: "string", enum: [...EMOTIONS] },
          shots: {
            type: "array", minItems: 2, maxItems: 2,
            items: { type: "object", required: ["action", "setting", "camera"], properties: { action: { type: "string" }, setting: { type: "string" }, camera: { type: "string", enum: ["close-up", "medium", "wide", "low angle", "over the shoulder", "top-down"] }, text: { type: "string" } } },
          },
        },
      },
    },
  },
};

const ShotZ = z.object({ action: z.string().trim().min(8).max(400), setting: z.string().trim().min(3).max(200), camera: z.enum(["close-up", "medium", "wide", "low angle", "over the shoulder", "top-down"]), text: z.string().trim().max(24).optional() });
const PlanZ = z.object({ scenes: z.array(z.object({ emotion: z.enum(EMOTIONS), shots: z.array(ShotZ).min(1).max(3) })) });

/** Checks the plan and fills gaps, so there is always one plan per scene with two shots. */
export function fitPlan(raw: unknown, scenes: number): ScenePlan[] {
  const p = PlanZ.parse(raw);
  return [...Array(scenes)].map((_, i) => {
    const s = p.scenes[i] ?? p.scenes.at(-1)!;
    const a = s.shots[0]!;
    const b = s.shots[1] ?? { ...a, camera: a.camera === "close-up" ? "wide" as const : "close-up" as const };
    return { emotion: s.emotion, shots: [a, b] };
  });
}

/** The picture model's prompt for one shot. */
export function shotPrompt(shot: Shot, character: Character, emotion: Emotion, style: string = FILM_STYLE): string {
  const light: Record<Emotion, string> = {
    shocked: "harsh red and purple lighting, dramatic shadows", urgent: "hot orange and red lighting, motion energy", serious: "moody blue night lighting",
    calm: "soft teal and warm dawn light", warm: "golden hour light", playful: "bright candy colors", hyped: "electric neon magenta and cyan lighting, sparks",
  };
  const text = shot.text ? `, the words "${shot.text.replace(/"/g, "")}" clearly written in the scene` : "";
  return `${style}, ${shot.camera} shot, ${character.look}. ${shot.action.replace(new RegExp(`\\b${character.name}\\b`, "g"), character.name)}. Setting: ${shot.setting}, ${light[emotion]}${text}. No watermark, no extra text.`;
}

/** Chatterbox settings per emotion: how much it exaggerates, how fast it paces (lower cfg = faster, livelier). */
const DELIVERY: Record<Emotion, string> = {
  shocked: "shocked and breathless, eyes wide, the words tumbling out", urgent: "urgent and intense, leaning in, fast", serious: "serious and grounded, slower, every word weighted",
  calm: "calm and gentle, soft, unhurried", warm: "warm and kind, smiling", playful: "playful and teasing, bouncy, laughing a little", hyped: "hyped up and loud, high energy, like a sports commentator",
};
export function voiceFor(emotion: Emotion, boost = 0, character?: Character): { exaggeration: number; cfg_weight: number; temperature: number; instruct: string } {
  const t: Record<Emotion, [number, number]> = { shocked: [0.95, 0.35], urgent: [0.85, 0.3], serious: [0.55, 0.5], calm: [0.4, 0.5], warm: [0.55, 0.45], playful: [0.8, 0.35], hyped: [1.0, 0.3] };
  const [exaggeration, cfg_weight] = t[emotion];
  // instruct: for voice models that take a spoken-delivery description (Qwen3-TTS); others ignore it.
  return { exaggeration: Math.min(1.6, Math.max(0.3, exaggeration + boost)), cfg_weight, temperature: 0.8, instruct: `${character?.voice ? `${character.voice}. ` : ""}Delivery: ${DELIVERY[emotion]}.` };
}

export interface Director { readonly enabled: boolean; plan(scenes: Array<{ heading: string; narration: string }>, character: Character): Promise<ScenePlan[]> }
export const noDirector: Director = { enabled: false, plan: async () => { throw new Error("No local model for the director (Ollama)."); } };

export function ollamaDirector(baseUrl: string, model: string, opts: { fetchImpl?: typeof fetch; timeoutMs?: number } = {}): Director {
  const f = opts.fetchImpl ?? fetch;
  return {
    enabled: true,
    async plan(scenes, character) {
      const script = scenes.map((s, i) => `Scene ${i + 1} (${s.heading}): ${s.narration.replace(/\*/g, "")}`).join("\n");
      let last: Error = new Error("The director returned no plan.");
      try {
        for (let attempt = 0; attempt < 2; attempt++) {
          const r = await f(new URL("/api/chat", baseUrl).toString(), {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({
              model, stream: false, think: false, format: DIRECTOR_SCHEMA, keep_alive: "2m", options: { temperature: 0.7, num_ctx: 6144 },
              messages: [{ role: "system", content: DIRECTOR_PROMPT }, { role: "user", content: `Main character: ${character.name}.\nScript (${scenes.length} scenes, return ${scenes.length} scene plans):\n${script}\nReturn the JSON only.` }],
            }),
            signal: AbortSignal.timeout(opts.timeoutMs ?? 6 * 60_000),
          });
          if (!r.ok) throw new Error(`The director answered ${r.status}`);
          const j = (await r.json()) as { message?: { content?: string } };
          try { return fitPlan(JSON.parse((j.message?.content ?? "").replace(/^[\s\S]*?(\{)/, "$1")), scenes.length); } catch (e) { last = e as Error; }
        }
        throw last;
      } finally {
        await f(new URL("/api/generate", baseUrl).toString(), { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ model, keep_alive: 0 }), signal: AbortSignal.timeout(20_000) }).catch(() => undefined);
      }
    },
  };
}

/**
 * The picture check (joe, 21 Dec: the pictures must show what is said). A small vision model on the PC
 * (Qwen2.5-VL 3B via Ollama, Apache-2.0) looks at each drawn picture and scores 0-10 how well it shows the
 * line; a picture under 6 is drawn again with a new seed and the judge's note. Scores are kept with the
 * video, so the Town can see which kinds of shots the picture model gets right and plan better ones.
 */
export interface Judge { readonly enabled: boolean; score(png: Buffer, line: string, brief: string): Promise<{ score: number; note: string }>; release?(): Promise<void> }
export const noJudge: Judge = { enabled: false, score: async () => ({ score: 10, note: "not checked" }) };

export function ollamaJudge(baseUrl: string, model: string, fetchImpl: typeof fetch = fetch): Judge {
  return {
    enabled: true,
    async release() { await fetchImpl(new URL("/api/generate", baseUrl).toString(), { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ model, keep_alive: 0 }), signal: AbortSignal.timeout(20_000) }).catch(() => undefined); },
    async score(png, line, brief) {
      const r = await fetchImpl(new URL("/api/chat", baseUrl).toString(), {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          model, stream: false, keep_alive: "2m", options: { temperature: 0 },
          format: { type: "object", required: ["score", "note"], properties: { score: { type: "integer", minimum: 0, maximum: 10 }, note: { type: "string" } } },
          messages: [{ role: "user", content: `A narrator says: "${line}". The picture was meant to show: ${brief}\nScore 0-10 how clearly this picture shows what the narrator says (10 = a viewer gets it at a glance; take points off for wrong objects, wrong emotion, garbled text, extra limbs or broken faces). In the note, say in under 20 words what is wrong or missing. Return JSON only.`, images: [png.toString("base64")] }],
        }),
        signal: AbortSignal.timeout(3 * 60_000),
      });
      if (!r.ok) throw new Error(`The picture check answered ${r.status}`);
      const j = (await r.json()) as { message?: { content?: string } };
      const o = JSON.parse(j.message?.content ?? "{}") as { score?: number; note?: string };
      return { score: Math.max(0, Math.min(10, Number(o.score ?? 0))), note: String(o.note ?? "").slice(0, 200) };
    },
  };
}
