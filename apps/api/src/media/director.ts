import { z } from "zod";

/**
 * The director (joe, 21 Dec 2026: the drawn pictures "look trash" and don't show what is said; he wants
 * his own models to make the videos and get better each day). After the script is written, the same free
 * local model (Qwen3 via Ollama) plans the film: for every scene an emotion for the voice and two shots,
 * each a picture brief that shows what that half of the scene says as a big visual metaphor, with the
 * channel's character acting it; and one music brief that fits the topic. The picture model
 * (Z-Image-Turbo in ComfyUI) draws each brief in one fixed style, so a video looks like stills from one
 * animated feature film. No paid call.
 */

export const EMOTIONS = ["shocked", "urgent", "serious", "calm", "warm", "playful", "hyped"] as const;
export type Emotion = (typeof EMOTIONS)[number];

export const CAMERAS = ["extreme close-up", "close-up", "medium", "wide", "low angle", "high angle", "over the shoulder", "top-down", "dutch angle"] as const;
export type Camera = (typeof CAMERAS)[number];

/** A character: how the picture model draws them and the narrator voice they speak with (a Kokoro voice, used as Chatterbox's reference). */
export interface Character { name: string; look: string; voice: string }
export interface Shot { action: string; face?: string; setting: string; camera: Camera; text?: string }
export interface ScenePlan { emotion: Emotion; shots: [Shot, Shot] }
export interface FilmPlan { scenes: ScenePlan[]; music: string | null }

/**
 * The house style every picture is drawn in (21 Dec evening: the flat 2D look read as a kids' show; on
 * joe's PC the same model draws far richer, better acted frames when asked for a 3D animated feature).
 */
export const FILM_STYLE = "Cinematic still from a high-budget stylized 3D animated feature film, expressive exaggerated cartoon acting, subsurface scattering, volumetric light, strong rim light, shallow depth of field, rich cinematic color grade, highly detailed environment, vertical 9:16 frame with the subject in the upper two thirds, no watermark, no captions";

/** Characters to choose from (joe, 21 Dec: "new characters", "more fictional, go hard, catchy"). Looks carry no fixed expression: the director sets it per shot. */
export const CHARACTERS: Record<string, Character> = {
  rex: { name: "Rex", voice: "am_puck", look: "Rex, a neon-green cartoon raptor dinosaur with huge yellow eyes, wearing a black bomber jacket, a thick gold chain and white sneakers" },
  koda: { name: "Koda", voice: "am_onyx", look: "Koda, a chunky cartoon red panda with round glasses, a backwards orange cap, a purple hoodie and a striped tail" },
  vexa: { name: "Vexa", voice: "af_nova", look: "Vexa, a sleek black cartoon cat with big golden eyes, a glowing cyan visor pushed up on her head, a dark suit with glowing cyan stripes and a short cape" },
};

/** What the narrator voices read so Chatterbox can learn each character's voice (synthetic Kokoro voices, Apache-2.0). */
export const VOICE_REFERENCE = "Wait, wait, wait. You did what? No way! Okay, listen to me. This changes everything, and I mean everything. Ready? Let's go!";

export const DIRECTOR_PROMPT = `You are the director of a viral animated short film. You get the script (scenes with narration) and the main character.
Return a music brief and, for EVERY scene, an emotion and exactly 2 shots.

emotion: how the narrator should sound, one of: ${EMOTIONS.join(", ")}. The hook is shocked or urgent; the problem serious or urgent; the fix warm or hyped; the last line playful or hyped. Never calm for bad news.

Each shot is ONE frozen frame of a big-budget animated film. Shot 1 shows the first half of the narration, shot 2 the second half.
- action: what the character is DOING, with a strong full-body pose, and the concrete objects that show what is said. Turn every idea into a BIG VISUAL METAPHOR a viewer gets in one second: "addicted to the phone" = glowing chains from the phone wrapped around his wrists; "dopamine hit" = the phone screen is a jackpot slot machine spitting golden coins into his face; "you lost 200 dollars" = he stares at a phone where a red -$200 chart crashes like a falling rocket; "time flies" = the clock hands are spinning so fast they blur. Literal, specific, visual, cinematic. 20 to 40 words. Call the character by name; never describe their looks.
- face: the facial expression in 3 to 8 words that matches the emotion (wide terrified eyes, jaw dropped; exhausted droopy eyes with dark circles; huge triumphant grin). Only smile when the line is happy.
- setting: where it happens, with lighting and colors that match the emotion. 6 to 15 words.
- camera: one of ${CAMERAS.join(", ")}. Use at least 4 different cameras in the film, never the same camera twice in a row; use extreme close-up for the strongest feeling and wide or low angle for the big metaphors.
- text: optional, at most 3 words that appear IN the picture on a screen, sign or note (like "-$200" or "3:00 AM"), only when the narration says a number or a key word. Otherwise leave it out.
No logos, no real brands, no real people.

music: one line for a composer describing instrumental background music that fits THIS topic's world and its emotional arc: genre, 3 or 4 instruments, tempo in bpm and mood (for late-night phone scrolling: dreamy synthwave at 95 bpm, airy pads, a ticking-clock hi-hat, soft 808 kick, rising into hopeful chords at the end). Never aggressive phonk, cowbell or heavy metal unless the topic is about racing, fights or anger. Instrumental only, no vocals.`;

export const DIRECTOR_SCHEMA = {
  type: "object",
  required: ["music", "scenes"],
  properties: {
    music: { type: "string" },
    scenes: {
      type: "array",
      items: {
        type: "object",
        required: ["emotion", "shots"],
        properties: {
          emotion: { type: "string", enum: [...EMOTIONS] },
          shots: {
            type: "array", minItems: 2, maxItems: 2,
            items: { type: "object", required: ["action", "face", "setting", "camera"], properties: { action: { type: "string" }, face: { type: "string" }, setting: { type: "string" }, camera: { type: "string", enum: [...CAMERAS] }, text: { type: "string" } } },
          },
        },
      },
    },
  },
};

const ShotZ = z.object({ action: z.string().trim().min(8).max(400), face: z.string().trim().max(120).optional(), setting: z.string().trim().min(3).max(200), camera: z.enum(CAMERAS), text: z.string().trim().max(24).optional() });
const PlanZ = z.object({ music: z.string().trim().max(400).optional(), scenes: z.array(z.object({ emotion: z.enum(EMOTIONS), shots: z.array(ShotZ).min(1).max(3) })) });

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

/** The director's music brief, if it gave a usable one. */
export function planMusic(raw: unknown): string | null {
  const m = PlanZ.safeParse(raw);
  const t = m.success ? m.data.music?.replace(/\s+/g, " ").trim() : "";
  return t && t.length >= 12 ? t : null;
}

const CAMERA_WORDS: Record<Camera, string> = {
  "extreme close-up": "Extreme close-up on the face", "close-up": "Close-up", medium: "Medium shot", wide: "Wide establishing shot",
  "low angle": "Dramatic low angle shot looking up", "high angle": "High angle shot looking down", "over the shoulder": "Over-the-shoulder shot",
  "top-down": "Top-down overhead shot", "dutch angle": "Tilted dutch angle shot",
};

const LIGHT: Record<Emotion, string> = {
  shocked: "harsh red and deep purple light, hard dramatic shadows", urgent: "hot orange and red light, motion energy, flying particles", serious: "moody cold blue night light, deep shadows",
  calm: "soft teal and warm dawn light", warm: "warm golden hour backlight, glowing haze", playful: "bright candy-colored light, bokeh", hyped: "electric neon magenta and cyan light, sparks, lens flare",
};

/** The picture model's prompt for one shot: camera and character first (the model weighs the start most), then the action, face, place, light and the house style. */
export function shotPrompt(shot: Shot, character: Character, emotion: Emotion, style: string = FILM_STYLE): string {
  const text = shot.text ? ` The words "${shot.text.replace(/"/g, "")}" are clearly written in the scene.` : "";
  const face = shot.face ? ` ${character.name}'s face: ${shot.face.replace(/\.$/, "")}.` : "";
  return `${CAMERA_WORDS[shot.camera] ?? shot.camera} of ${character.look}. ${shot.action.replace(/\.$/, "")}.${face} Setting: ${shot.setting.replace(/\.$/, "")}, ${LIGHT[emotion]}.${text} ${style}.`;
}

/**
 * Chatterbox settings per emotion: how much it exaggerates, how fast it paces (lower cfg = faster, livelier).
 * 21 Dec evening: joe wants far more emotion ("not as bland"), so every level is pushed up; the voice
 * server splits by sentence, which keeps high settings from slurring.
 */
export function voiceFor(emotion: Emotion, boost = 0): { exaggeration: number; cfg_weight: number; temperature: number } {
  const t: Record<Emotion, [number, number]> = { shocked: [1.15, 0.3], urgent: [1.05, 0.3], serious: [0.8, 0.4], calm: [0.65, 0.45], warm: [0.85, 0.4], playful: [1.05, 0.3], hyped: [1.25, 0.25] };
  const [exaggeration, cfg_weight] = t[emotion];
  return { exaggeration: Math.min(1.6, Math.max(0.3, exaggeration + boost)), cfg_weight, temperature: 0.8 };
}

export interface Director { readonly enabled: boolean; plan(scenes: Array<{ heading: string; narration: string }>, character: Character): Promise<FilmPlan> }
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
              model, stream: false, think: false, format: DIRECTOR_SCHEMA, keep_alive: "2m", options: { temperature: 0.8, num_ctx: 8192 },
              messages: [{ role: "system", content: DIRECTOR_PROMPT }, { role: "user", content: `Main character: ${character.name}.\nScript (${scenes.length} scenes, return ${scenes.length} scene plans):\n${script}\nReturn the JSON only.` }],
            }),
            signal: AbortSignal.timeout(opts.timeoutMs ?? 6 * 60_000),
          });
          if (!r.ok) throw new Error(`The director answered ${r.status}`);
          const j = (await r.json()) as { message?: { content?: string } };
          try {
            const raw = JSON.parse((j.message?.content ?? "").replace(/^[\s\S]*?(\{)/, "$1")) as unknown;
            return { scenes: fitPlan(raw, scenes.length), music: planMusic(raw) };
          } catch (e) { last = e as Error; }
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
 * 21 Dec evening: the first run scored every picture 0 ("a dinosaur, not a human"), so the judge is now
 * told who the cartoon star is, writes its note before the score, and scores against fixed anchors.
 */
export interface Judge { readonly enabled: boolean; score(png: Buffer, line: string, brief: string, star?: string): Promise<{ score: number; note: string }>; release?(): Promise<void> }
export const noJudge: Judge = { enabled: false, score: async () => ({ score: 10, note: "not checked" }) };

export function judgeQuestion(line: string, brief: string, star?: string): string {
  return `This is one frame of an animated short film.${star ? ` Its star is a cartoon character: ${star}. The star is SUPPOSED to be this cartoon character, never a human; do not take points off for that.` : ""}
The narrator says: "${line}"
The frame was meant to show: ${brief}
Answer in JSON:
- seen: what the frame actually shows, under 20 words.
- star: true if the cartoon star is in the frame.
- objects: how many of the key objects or symbols from "meant to show" are visible: "all", "some" or "none".
- feeling: does the star's face and pose match the feeling of the line: "yes", "partly" or "no".
- broken: true only if the image is visibly broken (melted or doubled faces, extra limbs, garbled mess).
Return JSON only.`;
}

/** The judge's answers as a 0-10 score (21 Dec: a 3B vision model answers simple questions far more reliably than it picks a number). */
export function judgeScore(a: { star?: boolean; objects?: string; feeling?: string; broken?: boolean }): number {
  if (a.broken) return 1;
  const objects = ({ all: 5, some: 3, none: 0 } as Record<string, number>)[a.objects ?? ""] ?? 0;
  const feeling = ({ yes: 3, partly: 2, no: 0 } as Record<string, number>)[a.feeling ?? ""] ?? 0;
  return Math.max(0, Math.min(10, objects + feeling + (a.star === false ? 0 : 2)));
}

export function ollamaJudge(baseUrl: string, model: string, fetchImpl: typeof fetch = fetch): Judge {
  return {
    enabled: true,
    async release() { await fetchImpl(new URL("/api/generate", baseUrl).toString(), { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ model, keep_alive: 0 }), signal: AbortSignal.timeout(20_000) }).catch(() => undefined); },
    async score(png, line, brief, star) {
      const r = await fetchImpl(new URL("/api/chat", baseUrl).toString(), {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          model, stream: false, keep_alive: "2m", options: { temperature: 0 },
          format: {
            type: "object", required: ["seen", "star", "objects", "feeling", "broken"],
            properties: { seen: { type: "string" }, star: { type: "boolean" }, objects: { type: "string", enum: ["all", "some", "none"] }, feeling: { type: "string", enum: ["yes", "partly", "no"] }, broken: { type: "boolean" } },
          },
          messages: [{ role: "user", content: judgeQuestion(line, brief, star), images: [png.toString("base64")] }],
        }),
        signal: AbortSignal.timeout(3 * 60_000),
      });
      if (!r.ok) throw new Error(`The picture check answered ${r.status}`);
      const j = (await r.json()) as { message?: { content?: string } };
      const o = JSON.parse(j.message?.content ?? "{}") as { seen?: string; star?: boolean; objects?: string; feeling?: string; broken?: boolean };
      const missing = o.objects === "all" ? "" : ` Objects shown: ${o.objects ?? "?"}.`;
      const feel = o.feeling === "yes" ? "" : ` Feeling matches: ${o.feeling ?? "?"}.`;
      return { score: judgeScore(o), note: `Shows: ${String(o.seen ?? "").replace(/[.\s]+$/, "").slice(0, 140)}.${missing}${feel}${o.broken ? " Broken image." : ""}`.slice(0, 220) };
    },
  };
}
