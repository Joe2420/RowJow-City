import { z } from "zod";
import { around, edgeMarks, frameChange, shrinkPng, type Box } from "./palette.js";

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
export interface Character { name: string; look: string; voice: string; /** Who they are, for the writers' room. */ persona?: string; /** How the voice should sound, for voice models that take a description (Qwen3-TTS). */ voiceStyle?: string; /** What must stay the same while a picture moves (the video model drifts, most of all in the eyes). */ keep?: string }
export interface Shot { action: string; /** What moves in the clip: the character, something around them, the camera. */ motion?: string; face?: string; setting: string; camera: Camera; text?: string }
export interface ScenePlan { emotion: Emotion; shots: Shot[] }
export interface FilmPlan { scenes: ScenePlan[]; music: string | null }

/**
 * The house style every picture is drawn in (21 Dec evening: the flat 2D look read as a kids' show; on
 * joe's PC the same model draws far richer, better acted frames when asked for a 3D animated feature).
 */
export const FILM_STYLE = "Cinematic still from a high-budget stylized 3D animated feature film, expressive exaggerated cartoon acting, subsurface scattering, volumetric light, strong rim light, shallow depth of field, rich cinematic color grade, highly detailed environment, vertical 9:16 frame with the subject in the upper two thirds, no watermark, no captions";

/** Characters to choose from (joe, 21 Dec: "new characters", "more fictional, go hard, catchy"). Looks carry no fixed expression: the director sets it per shot. */
export const CHARACTERS: Record<string, Character> = {
  rex: { name: "Rex", voice: "am_puck", persona: "Rex, a cocky, loud, big-hearted raptor who talks like a hyped-up best friend, teases the viewer and makes everything sound like a dare", voiceStyle: "a cocky, high-energy young man with a bright, raspy edge, fast and full of swagger", look: "Rex, a neon-green cartoon raptor dinosaur with huge yellow eyes, wearing a black bomber jacket, a thick gold chain and white sneakers", keep: "huge yellow eyes, neon-green skin, the black jacket and the gold chain" },
  koda: { name: "Koda", voice: "am_onyx", persona: "Koda, a chill, nerdy red panda who explains things with surprising little facts and dry jokes, like a smart older brother", voiceStyle: "a warm, slightly nasal young man, relaxed and playful, with a dry deadpan wit", look: "Koda, a chunky cartoon red panda with round glasses, a backwards orange cap, a purple hoodie and a striped tail", keep: "dark brown eyes behind round glasses, orange-red fur, the orange cap and the purple hoodie" },
  vexa: { name: "Vexa", voice: "af_nova", persona: "Vexa, a calm, sharp cyber-ninja cat who speaks in short cool lines, a little mysterious, like she is letting you in on a secret", voiceStyle: "a young woman with a low, smooth, confident voice, cool and controlled, half-whispering the key lines", look: "Vexa, a sleek black cartoon cat with big golden eyes, a glowing cyan visor pushed up on her head, a dark suit with glowing cyan stripes and a short cape", keep: "big golden eyes, black fur, the cyan visor and the dark suit with cyan stripes" },
};

/** What the narrator voices read so Chatterbox can learn each character's voice (synthetic Kokoro voices, Apache-2.0). */
export const VOICE_REFERENCE = "Wait, wait, wait. You did what? No way! Okay, listen to me. This changes everything, and I mean everything. Ready? Let's go!";

export const DIRECTOR_PROMPT = `You are the director of a viral animated short film. You get the script (scenes with narration) and the main character.
Return a music brief and, for EVERY scene, an emotion and exactly as many shots as that scene asks for (2 to 4).

emotion: how the narrator should sound, one of: ${EMOTIONS.join(", ")}. The hook is shocked or urgent; the problem serious or urgent; the fix warm or hyped; the last line playful or hyped. Never calm for bad news.

Each shot is ONE frozen frame of a big-budget animated film. The shots are cut fast, about 2 seconds each: together they show the narration in order, shot 1 its first words and the last shot its last words. Clearly different pictures: another pose, another prop or symbol, another camera; never twice "holding a phone". Keep the place, light and colours the same within a scene, so the cuts feel like one moment.
- action: what the character is DOING, with a strong full-body pose, and the concrete objects that show what is said. Turn every idea into a BIG VISUAL METAPHOR a viewer gets in one second: "addicted to the phone" = glowing chains from the phone wrapped around his wrists; "dopamine hit" = the phone screen is a jackpot slot machine spitting golden coins into his face; "you lost 200 dollars" = he stares at a phone where a red -$200 chart crashes like a falling rocket; "time flies" = the clock hands are spinning so fast they blur. Literal, specific, visual, cinematic. 20 to 40 words. Call the character by name; never describe their looks.
- motion: what MOVES in the 2 seconds after this frame, 15 to 35 words, present tense, in this order: 1. the character does ONE big physical action with their whole body (jumps back, throws both arms up, spins around, leans right into the camera, slams the phone down, gasps and covers the mouth, falls backwards, yanks the chain); 2. something around them moves (coins burst out, papers fly past, curtains blow, smoke swirls, chains snap, a lamp swings; never flashing or flickering light, it ruins the whole picture); 3. ONE camera move (camera dollies in fast, orbits, whip pans, cranes up, pulls back). It must be possible from the pose in action. Never "looks", "stands", "holds", "stares" or "breathes" as the main action.
- face: the facial expression in 3 to 8 words that matches the emotion (wide terrified eyes, jaw dropped; exhausted droopy eyes with dark circles; huge triumphant grin). Only smile when the line is happy.
- setting: where it happens, with lighting and colors that match the emotion. 6 to 15 words.
- camera: one of ${CAMERAS.join(", ")}. Use at least 4 different cameras in the film, never the same camera twice in a row; use extreme close-up for the strongest feeling and wide or low angle for the big metaphors.
- text: usually left out. Only when the narration says a number or a key word: ONE number or at most 2 short words that appear IN the picture on a screen, sign or note (like "-$200", "3:00 AM" or "CLOSE"). The picture model misspells anything longer.
- Never put other writing in action or setting: no sentences, messages, comments or labels on screens and signs. Show icons, colours, light and objects instead.
No logos, no real brands, no real people.

music: one line for a composer describing instrumental background music that fits THIS topic's world and its emotional arc: genre, 3 or 4 instruments, tempo in bpm and mood (for late-night phone scrolling: dreamy synthwave at 95 bpm, airy pads, a ticking-clock hi-hat, soft 808 kick, rising into hopeful chords at the end). Never aggressive phonk, cowbell or heavy metal unless the topic is about racing, fights or anger. Instrumental only, no vocals.`;

/** Usual shots per scene, and the most. About 2 seconds each, like real shorts (22 Dec: two shots of 3 to 5 seconds still looked like pictures). */
export const SHOTS = 3;
export const MAX_SHOTS = 4;
/** Shots for a line, from how long it takes to say. Short clips also keep the character on-model: after 2 to 3 seconds of big movement the video model loses the glasses and the colours. */
export const shotsFor = (narration: string) => Math.max(2, Math.min(MAX_SHOTS, Math.round((narration.split(/\s+/).filter(Boolean).length / 2.4 + 0.35) / 2.1)));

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
            type: "array", minItems: 2, maxItems: MAX_SHOTS,
            items: { type: "object", required: ["action", "motion", "face", "setting", "camera"], properties: { action: { type: "string" }, motion: { type: "string" }, face: { type: "string" }, setting: { type: "string" }, camera: { type: "string", enum: [...CAMERAS] }, text: { type: "string" } } },
          },
        },
      },
    },
  },
};

const ShotZ = z.object({ action: z.string().trim().min(8).max(400), motion: z.string().trim().max(400).optional(), face: z.string().trim().max(120).optional(), setting: z.string().trim().min(3).max(200), camera: z.enum(CAMERAS), text: z.string().trim().max(24).optional() });
const PlanZ = z.object({ music: z.string().trim().max(400).optional(), scenes: z.array(z.object({ emotion: z.enum(EMOTIONS), shots: z.array(ShotZ).min(1).max(4) })) });

/** The writing a picture may carry: a number or at most two short words; anything else comes out misspelled ("1 hour scropled", 21 Dec). */
export function cleanText(text?: string): string | undefined {
  const t = (text ?? "").replace(/^[\s"'“”‘’]+|[\s"'“”‘’.]+$/g, "").replace(/\s+/g, " ");
  if (!/[\p{L}\d]/u.test(t) || /^(none|no text|n\/a|null)$/i.test(t)) return undefined;
  const words = t.split(" ");
  return words.length <= 2 && words.every((w) => w.replace(/[^\p{L}\d]/gu, "").length <= 9) ? t : undefined;
}

const letters = (t: string) => t.toLowerCase().replace(/[^\p{L}\d]+/gu, "");

/** One shot with only the writing it can carry: quoted writing in the action that is not the shot's text becomes shapes. */
function cleanShot(shot: Shot): Shot {
  const { text: raw, ...rest } = shot;
  const text = cleanText(raw);
  const strip = (s: string) => s.replace(/(^|[\s(:])(?:'([^']{1,80})'|"([^"]{1,80})"|“([^”]{1,80})”|‘([^’]{1,80})’)(?![\p{L}\d])/gu, (all, pre: string, ...q: Array<string | undefined>) =>
    text && letters(q.slice(0, 4).find(Boolean) ?? "") === letters(text) ? all : `${pre}glowing shapes`);
  return { ...rest, action: strip(rest.action), ...(rest.motion ? { motion: strip(rest.motion) } : {}), setting: strip(rest.setting), ...(text ? { text } : {}) };
}

/** Checks the plan and fills gaps, so there is always one plan per scene with its number of shots. */
export function fitPlan(raw: unknown, scenes: number, counts: number[] = []): ScenePlan[] {
  const p = PlanZ.parse(raw);
  return [...Array(scenes)].map((_, i) => {
    const s = p.scenes[i] ?? p.scenes.at(-1)!;
    const a = s.shots[0]!;
    const want = counts[i] ?? SHOTS;
    const shots = s.shots.slice(0, want);
    // A missing shot is the first one again from another camera.
    for (const camera of ["wide", "close-up", "low angle", "medium"] as const) if (shots.length < want && !shots.some((x) => x.camera === camera)) shots.push({ ...a, camera });
    return { emotion: s.emotion, shots: shots.map(cleanShot) };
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
  const text = shot.text ? ` The words "${shot.text.replace(/"/g, "")}" are the only writing in the scene, large and spelled exactly like that.` : " No text, letters, numbers or writing anywhere; screens and signs show only light, colours and simple icons.";
  const face = shot.face ? ` ${character.name}'s face: ${shot.face.replace(/\.$/, "")}.` : "";
  return `${CAMERA_WORDS[shot.camera] ?? shot.camera} of ${character.look}. ${shot.action.replace(/\.$/, "")}.${face} Setting: ${shot.setting.replace(/\.$/, "")}, ${LIGHT[emotion]}.${text} ${style}.`;
}

/** For a shot whose motion the director left out or wrote as standing still. */
const BIG_MOVE: Record<Emotion, string> = {
  shocked: "jerks backwards, throws both arms up and gasps; papers and dust fly past; the camera dollies in fast",
  urgent: "leans right into the camera, waving both arms; papers and dust whirl around; the camera pushes in with a slight shake",
  serious: "slowly shakes the head, then slams a fist down; dust jumps off the table; the camera orbits around",
  calm: "stretches both arms wide and sinks back with a long breath; the curtains move and dust floats by; the camera cranes up",
  warm: "opens both arms, nods and steps forward; leaves and sparkles drift past; the camera glides in",
  playful: "hops from foot to foot, points at the viewer and laughs; confetti and bubbles fly past; the camera orbits around",
  hyped: "jumps high with both fists up, spins and lands; confetti bursts out; the camera cranes up fast",
};
const STILL = /^\W*(?:\w+\W+){0,3}?(?:looks?|stands?|holds?|stares?|breathes?|sits?|remains?|stays?)\b/i;

/** The video model's prompt for one shot: the movement first and most, then what must not change. The picture already shows the scene. */
export function motionPrompt(shot: Shot, character: Character, emotion: Emotion, harder = false): string {
  const own = shot.motion?.trim().replace(/[.\s]+$/, "") ?? "";
  const big = `${character.name} ${BIG_MOVE[emotion]}`;
  const move = own.length < 20 || STILL.test(own) ? big : harder ? `${own}. ${big}` : own;
  return `${move}. One big, clear, energetic movement from the first frame to the last, expressive cartoon acting. ${character.keep ? `${character.name} keeps ${character.keep}: the same face, the same clothes and the same colours in every frame. ` : ""}The light and the background colours stay as they are. No signs, no writing. Smooth high quality 3D animated film.`;
}

const DELIVERY: Record<Emotion, string> = {
  shocked: "shocked and breathless, eyes wide, the words tumbling out", urgent: "urgent and intense, leaning in, fast", serious: "serious and grounded, slower, every word weighted",
  calm: "calm and gentle, soft, unhurried", warm: "warm and kind, smiling", playful: "playful and teasing, bouncy, laughing a little", hyped: "hyped up and loud, high energy, like a sports commentator",
};

/**
 * Chatterbox settings per emotion: how much it exaggerates, how fast it paces (lower cfg = faster, livelier).
 * 21 Dec evening: joe wants far more emotion ("not as bland"), so every level is pushed up; the voice
 * server splits by sentence, which keeps high settings from slurring.
 */
export function voiceFor(emotion: Emotion, boost = 0, character?: Character): { exaggeration: number; cfg_weight: number; temperature: number; instruct: string } {
  const t: Record<Emotion, [number, number]> = { shocked: [1.15, 0.3], urgent: [1.05, 0.3], serious: [0.8, 0.4], calm: [0.65, 0.45], warm: [0.85, 0.4], playful: [1.05, 0.3], hyped: [1.25, 0.25] };
  const [exaggeration, cfg_weight] = t[emotion];
  // instruct: for voice models that take a spoken-delivery description (Qwen3-TTS); others ignore it.
  return { exaggeration: Math.min(1.6, Math.max(0.3, exaggeration + boost)), cfg_weight, temperature: 0.8, instruct: `${character?.voiceStyle ? `${character.voiceStyle}. ` : ""}Delivery: ${DELIVERY[emotion]}.` };
}

export interface Director { readonly enabled: boolean; plan(scenes: Array<{ heading: string; narration: string }>, character: Character): Promise<FilmPlan> }
export const noDirector: Director = { enabled: false, plan: async () => { throw new Error("No local model for the director (Ollama)."); } };

export function ollamaDirector(baseUrl: string, model: string, opts: { fetchImpl?: typeof fetch; timeoutMs?: number } = {}): Director {
  const f = opts.fetchImpl ?? fetch;
  return {
    enabled: true,
    async plan(scenes, character) {
      const script = scenes.map((s, i) => `Scene ${i + 1} (${shotsFor(s.narration)} shots; ${s.heading}): ${s.narration.replace(/\*/g, "")}`).join("\n");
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
            signal: AbortSignal.timeout(opts.timeoutMs ?? 10 * 60_000),
          });
          if (!r.ok) throw new Error(`The director answered ${r.status}`);
          const j = (await r.json()) as { message?: { content?: string } };
          try {
            const raw = JSON.parse((j.message?.content ?? "").replace(/^[\s\S]*?(\{)/, "$1")) as unknown;
            return { scenes: fitPlan(raw, scenes.length, scenes.map((s) => shotsFor(s.narration))), music: planMusic(raw) };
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
 * (Qwen3-VL 4B via Ollama, Apache-2.0; until 25 Dec Qwen2.5-VL 3B, whose licence is research and non-commercial only) looks at each drawn picture and scores 0-10 how well it shows the
 * line; a picture under 7 is drawn again with a new seed and the judge's note. Scores are kept with the
 * video, so the Town can see which kinds of shots the picture model gets right and plan better ones.
 * 21 Dec evening: the first run scored every picture 0 ("a dinosaur, not a human"), so the judge is now
 * told who the cartoon star is, writes its note before the score, and scores against fixed anchors.
 */
export interface Judge { readonly enabled: boolean; score(png: Buffer, line: string, brief: string, star?: string, text?: string): Promise<{ score: number; note: string }>; release?(): Promise<void>;
  /** Many pictures at once: all looks first, then all comparisons, so the graphics card swaps models once and not twice per picture. */
  /** Many clips at once: frames spread over each (CLIP_LOOKS) against its picture, and where the face is. All are compared as pixels; the model looks at three. */
  checkClips?(items: Array<{ picture: Buffer; frames: Buffer[] }>, character: Character, onStep?: (n: number) => Promise<void> | void): Promise<ClipCheck[]>;
  scoreAll?(items: Array<{ png: Buffer; line: string; brief: string; text?: string }>, star?: string, onStep?: (what: "Looking at" | "Judging", n: number) => Promise<void> | void): Promise<Array<{ score: number; note: string }>> }
/** The judge's two halves apart, so many pictures can be looked at first and compared after, with one model swap in all. */
export interface TwoStepJudge extends Judge { look(png: Buffer): Promise<Look>; compare(look: Look, line: string, brief: string, star?: string, text?: string): Promise<{ score: number; note: string; answers: JudgeAnswers }>; release(which?: "look" | "compare"): Promise<void> }
/** faults: empty when the clip is fine. still: it hardly moves. change: how much the frames differ, 0-1. face: where the face is over the whole clip. */
export interface ClipCheck { faults: string[]; still: boolean; change: number; face: Box | null }
export const noJudge: Judge = { enabled: false, score: async () => ({ score: 10, note: "not checked" }) };

/**
 * 21 Dec night: the one-question judge gave 30 tens out of 30, and a checklist version gave every
 * frame (a wolf photo included) the same 8: shown the brief, a 3B vision model "sees" whatever the
 * brief says. So the judge now LOOKS BLIND first: the vision model describes the frame, the character
 * and the objects without knowing what was meant. Then the text model (the director's, a stronger
 * reasoner) compares that description with the line, the brief and the star's look: it lists the key
 * objects the brief asks for and ticks the ones that were seen, and rates the line match 1-5.
 */
export function lookQuestion(): string {
  return `You are a harsh film critic looking at one frame of an animated short film. Describe ONLY what is really there.
Answer in JSON:
- seen: what the frame shows, under 25 words.
- character: the main character: species or kind, colours, clothes and accessories, under 25 words ("none" if no character).
- objects: up to 8 notable objects or symbols you can see, comma-separated.
- action: what the main character is doing and feeling, under 12 words.
- anatomy: faces, eyes, hands and limbs: "clean", "minor" (small oddities, extra fingers, smeared details) or "broken" (melted or doubled faces, extra limbs).
- text: writing in the frame: "none", "readable" (real words, spelled right) or "garbled" (misspelled or nonsense letters).
- lower_third: the bottom third of the frame, where captions go: "calm" (simple, darker) or "busy" (faces, text or bright detail there).
Return JSON only.`;
}

/** Asked on its own: in one question with the description the model calls misspelled writing "readable". */
export function readQuestion(): string {
  return `Read this picture like a scanner. Write exactly any text visible in it: every word, number and letter on screens, signs, clocks, clothes and walls, letter by letter as drawn, mistakes included. Do not correct the spelling and do not describe the picture. If there is no writing at all, answer "none".
Return JSON only: {"written": "..."}`;
}

/**
 * Does the writing that was read match what the shot asked for? With no text asked for, digits and stray
 * letters pass (a clock face), a word does not; with text asked for, it must be there and nothing else.
 */
export function textMatches(written: string, want?: string): boolean {
  const read = /^\W*(none|no (visible )?(text|writing).*)\W*$/i.test(written) ? "" : written;
  const hasWord = (t: string) => /\p{L}{3,}/u.test(t);
  if (!want) return !hasWord(read);
  const w = letters(want);
  return letters(read).includes(w) && !hasWord(letters(read).replaceAll(w, " "));
}

/**
 * Asked BEFORE the description is shown (22:20, 21 Dec): with both in one question the text model picked
 * its "key objects" out of the description (gold chain, sneakers), so a frame of another scene scored 9.
 */
export function wantQuestion(brief: string, star?: string): string {
  return `The brief for one frame of an animated short film: ${brief}${star ? `\nThe star of the film: ${star}` : ""}
Which 2 to 4 things must be visible for this frame to be THIS brief and not some other scene? Choose props, symbols, places and special effects named in the brief, most telling first.
Never list the star, body parts, clothes or accessories: they are in every frame. Short names, under 5 words each.
Return JSON only: {"key_objects": [...]}`;
}

export function judgeQuestion(seen: Look, line: string, brief: string, want: string[], star?: string): string {
  return `A frame of an animated short film was described by someone who did NOT know what it was meant to show:
- shows: ${seen.seen ?? "?"}
- character: ${seen.character ?? "?"}
- doing: ${seen.action ?? "?"}
- objects: ${seen.objects || "none"}
The narrator says over this frame: "${line}"
The frame was MEANT to show: ${brief}${star ? `\nThe star MUST look like: ${star}` : ""}
Be a strict judge and use only the description. Answer in JSON:
- found: which of these does the description mention: ${want.map((w) => `"${w}"`).join(", ")}? Copy only the names that are really described (synonyms count, guesses do not); [] if none.
- line_match: 1 to 5. 5 = a viewer would get the line's idea from this frame alone; 4 = the main idea is there; 3 = on topic but generic (just a character with a phone); 2 = barely related; 1 = unrelated.
- star: ${star ? `"on_model" if the described character is the star's kind of animal in its main colour (missing or differently named clothes are fine), "off_model" if it is another animal, another colour or a human, "missing" if there is no character.` : `"on_model".`}
Return JSON only.`;
}

export interface Look { seen?: string; character?: string; objects?: string; action?: string; anatomy?: string; text?: string; lower_third?: string; /** The writing in the frame, read on its own. */ written?: string }
export interface JudgeAnswers { /** false: the writing in the frame is not what the shot asked for. */ text_ok?: boolean; star?: string | boolean; line_match?: number; key_objects?: string[]; found?: number; anatomy?: string; text?: string; lower_third?: string; broken?: boolean }

/**
 * The checks as a 0-10 score: line match up to 3 (only 4-5 out of 5 earns much), the brief's key objects
 * up to 3, the star on model 2, clean anatomy 1, no garbled text and a calm lower third for the captions 1.
 * Wrong or misspelled writing costs 3 and caps the score at 6, so the shot is drawn again.
 * A frame with none of the brief's objects is another scene: 5 at most.
 */
export function judgeScore(a: JudgeAnswers): number {
  const pick = (m: Record<string, number>, k: unknown) => m[String(k ?? "")] ?? 0;
  const star = typeof a.star === "boolean" ? (a.star ? 2 : 0) : pick({ on_model: 2, off_model: 1 }, a.star);
  const anatomy = a.broken ? "broken" : a.anatomy;
  const line = [0, 0, 0, 1, 2, 3][Math.max(0, Math.min(5, Math.round(a.line_match ?? 0)))]!;
  const want = Math.max(1, a.key_objects?.length ?? 1);
  const objects = Math.round((3 * Math.max(0, Math.min(want, a.found ?? 0))) / want);
  let s = line + objects + star + pick({ clean: 1 }, anatomy) + (a.text !== "garbled" && a.lower_third === "calm" ? 1 : 0);
  if (a.key_objects?.length && !a.found) s = Math.min(s, 5);
  if (a.text_ok === false) s = Math.min(s - 3, 6);
  if (anatomy === "broken") s = Math.min(s, 2);
  if ((a.line_match ?? 0) <= 2) s = Math.min(s, 4);
  return Math.max(0, Math.min(10, s));
}

/**
 * The clip check (joe, 22 Dec: "animated and not pictures only"; the 22 Dec Koda also had brown eyes turning
 * blue, and strong movement can lose the glasses or make the whole picture flash). The small vision model
 * does not see stray signs popping up at the edges (tried three ways), so the prompts ask for none. Asked about each frame on its own, without saying what is expected.
 */
export interface FrameSeen { glasses?: string; hat?: string; eyes?: string; face?: string }
export function frameQuestion(): string {
  return `One frame of an animated film. Answer in JSON:
- glasses: "yes" if the main character wears glasses, else "no".
- hat: "yes" if the main character wears a hat or cap, else "no".
- eyes: the colour of the main character's irises, one word (brown, black, blue, green, yellow, red...); "closed" if the eyes are shut or not visible.
- face: "clean", "odd" (smeared, lopsided) or "broken" (melted, doubled, extra eyes or mouths).
Return JSON only.`;
}
const FRAME_FORMAT = { type: "object", required: ["glasses", "hat", "eyes", "face"], properties: { glasses: { type: "string", enum: ["yes", "no"] }, hat: { type: "string", enum: ["yes", "no"] }, eyes: { type: "string" }, face: { type: "string", enum: ["clean", "odd", "broken"] } } };
const FACE_QUESTION = `Locate the main character's face (from the forehead to the chin). Return JSON only: {"bbox_2d": [x1, y1, x2, y2]} in pixels.`;
const FACE_FORMAT = { type: "object", required: ["bbox_2d"], properties: { bbox_2d: { type: "array", items: { type: "integer" } } } };
/**
 * The size at which Qwen2.5-VL really sees a picture, which its boxes are measured in: sides in steps of 28,
 * and small pictures enlarged to 1024 patches (measured on 22 Dec: a 480x832 frame gives boxes in 700x1204).
 */
export function seenSize(w: number, h: number, model = ""): { w: number; h: number } {
  if (!/2\.5/.test(model)) return { w: 1000, h: 1000 }; // Qwen3-VL gives boxes on a 0-1000 scale whatever the picture's size
  const least = 1024 * 28 * 28;
  if (w * h >= least) return { w: Math.round(w / 28) * 28, h: Math.round(h / 28) * 28 };
  const k = Math.sqrt(least / (w * h));
  return { w: Math.ceil((w * k) / 28) * 28, h: Math.ceil((h * k) / 28) * 28 };
}

/** Moments in a clip to check, as shares of its length. Ten, since a white flash can last under a quarter of a second (22 Dec). */
export const CLIP_LOOKS = [0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9, 0.98];
/** The three the vision model looks at. */
const three = <T>(l: T[]): T[] => (l.length <= 3 ? l : [0.34, 0.67, 1].map((u) => l[Math.round((l.length - 1) * u)]!));

/** Calmer than this, a clip looks like a still; a jump bigger than FLASH between two frames is the whole picture flashing (measured on the 21 and 22 Dec clips). */
export const STILL_CHANGE = 0.035;
export const FLASH_CHANGE = 0.3;
/** Share of the frame's edge with standing marks (clean clips: under 0.0006; the ones with scribbles: 0.0025). */
export const MARKED_EDGE = 0.0012;
const eyeColour = (s?: string) => { const c = (s ?? "").toLowerCase(); return /blue|cyan|teal/.test(c) ? "blue" : /green/.test(c) ? "green" : /yellow|gold|amber|orange/.test(c) ? "yellow" : /red|pink/.test(c) ? "red" : /purple|violet/.test(c) ? "purple" : /brown|black|dark/.test(c) ? "dark" : null; };

/**
 * What went wrong in a clip, from what was seen in its picture and in its frames. A change counts when two
 * frames agree, since one odd answer is often the model's mistake. steps: the change from each frame to the next.
 */
export function clipFaults(picture: FrameSeen, frames: FrameSeen[], change: number, steps: number[] = [], keep = "", marks = 0): string[] {
  const out: string[] = [];
  const twice = (hit: (f: FrameSeen) => boolean) => frames.filter(hit).length >= Math.min(2, frames.length);
  if (picture.glasses === "yes" && twice((f) => f.glasses === "no")) out.push("the glasses disappear");
  if (picture.hat === "yes" && twice((f) => f.hat === "no")) out.push("the hat disappears");
  // Eyes shut in the picture: the character's own eye colour is the right one.
  const was = eyeColour(picture.eyes) ?? eyeColour(keep.split(",")[0]);
  const other = was && frames.map((f) => eyeColour(f.eyes)).find((c) => c && c !== was && twice((f) => eyeColour(f.eyes) === c));
  if (other) out.push(`the eyes turn ${other}`);
  if (picture.face !== "broken" && frames.some((f) => f.face === "broken")) out.push("the face breaks");
  if (steps.some((s) => s > FLASH_CHANGE)) out.push("the whole picture flashes");
  if (marks > MARKED_EDGE) out.push("marks stand at the edge");
  if (change < STILL_CHANGE) out.push("it hardly moves");
  return out;
}

const LOOK_FORMAT = {
  type: "object", required: ["seen", "character", "objects", "action", "anatomy", "text", "lower_third"],
  properties: {
    seen: { type: "string" }, character: { type: "string" }, action: { type: "string" },
    // A plain string: an array schema with maxItems made each answer take 70-140 s instead of 4 s.
    objects: { type: "string" },
    anatomy: { type: "string", enum: ["clean", "minor", "broken"] },
    text: { type: "string", enum: ["none", "readable", "garbled"] },
    lower_third: { type: "string", enum: ["calm", "busy"] },
  },
};
const MATCH_FORMAT = {
  type: "object", required: ["found", "line_match", "star"],
  properties: {
    found: { type: "array", items: { type: "string" } },
    line_match: { type: "integer", minimum: 1, maximum: 5 },
    star: { type: "string", enum: ["on_model", "off_model", "missing"] },
  },
};

const READ_FORMAT = { type: "object", required: ["written"], properties: { written: { type: "string" } } };
const WANT_FORMAT = { type: "object", required: ["key_objects"], properties: { key_objects: { type: "array", items: { type: "string" } } } };

/** A short note of what cost points, so a redraw knows what to fix. */
export function judgeNote(o: JudgeAnswers & { seen?: string; written?: string }, wantText?: string): string {
  const misses = [
    `line ${o.line_match ?? "?"}/5`,
    `objects ${o.found ?? "?"}/${o.key_objects?.length ?? "?"}${o.key_objects?.length ? ` (${o.key_objects.join(", ").slice(0, 60)})` : ""}`,
    o.star !== "on_model" && `star ${o.star ?? "?"}`,
    o.anatomy !== "clean" && `anatomy ${o.anatomy ?? "?"}`,
    o.text_ok === false ? `reads "${String(o.written ?? "").slice(0, 40)}", wanted ${wantText ? `"${wantText}"` : "no writing"}` : o.text === "garbled" && "garbled text",
    o.lower_third === "busy" && "busy lower third",
  ].filter(Boolean).join(", ");
  return `Shows: ${String(o.seen ?? "").replace(/[.\s]+$/, "").slice(0, 110)}. ${misses}.`.slice(0, 260);
}

/**
 * The JSON in a model's answer. Takes it out of a code fence or surrounding words; an empty or cut-off answer
 * throws with the reason Ollama gave, so the log says why (until 28 Dec it only said "Unexpected end of JSON input").
 */
export function readJson<T>(content: string | undefined, doneReason?: string): T {
  const text = (content ?? "").trim();
  const why = doneReason && doneReason !== "stop" ? ` (stopped: ${doneReason})` : "";
  if (!text) throw new Error(`Empty answer${why}`);
  try { return JSON.parse(text) as T; } catch { /* try the part between the outer braces */ }
  const a = text.indexOf("{"), b = text.lastIndexOf("}");
  if (a >= 0 && b > a) { try { return JSON.parse(text.slice(a, b + 1)) as T; } catch { /* cut off */ } }
  throw new Error(`Answer cut off after ${text.length} characters${why}`);
}

/** model: the vision model that looks; textModel: the model that compares (defaults to the vision model). */
export function ollamaJudge(baseUrl: string, model: string, fetchImpl: typeof fetch = fetch, textModel = model, retryMs = 4000): TwoStepJudge {
  // A failed answer (a model that did not load in time, cut-off or empty JSON) is asked again, twice. At temperature 0
  // the same question gives the same broken answer again (28 Dec practice: 4 of 17 pictures lost both tries and were
  // redrawn for nothing), so a second or third try lets the model vary a little and gives it more room to finish. The third
  // goes without the JSON schema (29 Dec: 3 pictures still got empty answers on all tries); readJson finds the JSON in plain text.
  const chat = async <T>(m: string, content: string, format: object, png?: Buffer): Promise<T> => {
    let last: unknown;
    for (let attempt = 0; attempt < 3; attempt++) {
      if (attempt) await new Promise((ok) => setTimeout(ok, retryMs));
      try { return await ask<T>(m, content, format, png, attempt); } catch (e) { last = e; }
    }
    throw last;
  };
  const ask = async <T>(m: string, content: string, format: object, png: Buffer | undefined, attempt: number): Promise<T> => {
    const options = attempt ? { temperature: 0.3, seed: attempt, num_predict: 2048 } : { temperature: 0, num_predict: 1024 };
    const r = await fetchImpl(new URL("/api/chat", baseUrl).toString(), {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ model: m, stream: false, think: m !== model || /qwen3/i.test(m) ? false : undefined, keep_alive: "2m", options, ...(attempt < 2 ? { format } : {}), messages: [{ role: "user", content, ...(png ? { images: [png.toString("base64")] } : {}) }] }),
      signal: AbortSignal.timeout(3 * 60_000),
    });
    if (!r.ok) throw new Error(`The picture check answered ${r.status}`);
    const j = (await r.json()) as { message?: { content?: string }; done_reason?: string };
    return readJson<T>(j.message?.content, j.done_reason);
  };
  const unload = (m: string) => fetchImpl(new URL("/api/generate", baseUrl).toString(), { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ model: m, keep_alive: 0 }), signal: AbortSignal.timeout(20_000) }).catch(() => undefined);
  const look = (png: Buffer) => chat<Look>(model, lookQuestion(), LOOK_FORMAT, png).then(async (seen): Promise<Look> => ({ ...seen, written: (await chat<{ written?: string }>(model, readQuestion(), READ_FORMAT, png)).written ?? "" }));
  const compare = async (seen: Look, line: string, brief: string, star?: string, text?: string) => {
    const want = [...new Set((await chat<{ key_objects?: string[] }>(textModel, wantQuestion(brief, star), WANT_FORMAT)).key_objects ?? [])].slice(0, 4);
    const match = await chat<Omit<JudgeAnswers, "found"> & { found?: string[] }>(textModel, judgeQuestion(seen, line, brief, want, star), MATCH_FORMAT);
    // Only names from the list count, whatever else the model writes.
    const low = (match.found ?? []).map((f) => f.toLowerCase().trim());
    const answers: JudgeAnswers & Look = { ...seen, ...match, ...(seen.written === undefined ? {} : { text_ok: textMatches(seen.written, text) }), key_objects: want, found: want.filter((w) => low.includes(w.toLowerCase().trim())).length };
    return { score: judgeScore(answers), note: judgeNote(answers, text), answers };
  };
  const faceIn = async (png: Buffer): Promise<Box | null> => {
    const { w, h } = seenSize(png.readUInt32BE(16), png.readUInt32BE(20), model);
    const b = (await chat<{ bbox_2d?: number[] }>(model, FACE_QUESTION, FACE_FORMAT, png)).bbox_2d;
    if (b?.length !== 4) return null;
    const box = { x0: Math.max(0, b[0]! / w), y0: Math.max(0, b[1]! / h), x1: Math.min(1, b[2]! / w), y1: Math.min(1, b[3]! / h) };
    const area = (box.x1 - box.x0) * (box.y1 - box.y0);
    // A sliver or the whole frame is a miss, not a face.
    return box.x1 > box.x0 && box.y1 > box.y0 && area > 0.01 && area < 0.8 ? box : null;
  };
  return {
    enabled: true,
    look,
    compare,
    async checkClips(items, character, onStep) {
      const out: ClipCheck[] = [];
      for (const [n, it] of items.entries()) {
        await onStep?.(n);
        const some = three(it.frames);
        const all = [it.picture, ...some];
        const faces: Box[] = [];
        for (const png of all) { const f = await faceIn(png); if (f) faces.push(f); }
        const grids = it.frames.length ? [it.picture, ...it.frames].map((png) => shrinkPng(png)) : [];
        const change = grids.slice(1).reduce((s, g) => s + frameChange(grids[0]!, g) / it.frames.length, 0);
        const seen: FrameSeen[] = [];
        if (it.frames.length) for (const png of all) seen.push(await chat<FrameSeen>(model, frameQuestion(), FRAME_FORMAT, png));
        const faults = it.frames.length ? clipFaults(seen[0]!, seen.slice(1), change, grids.slice(1).map((g, k) => frameChange(grids[k]!, g)), character.keep, edgeMarks(shrinkPng(it.picture, 240, 416), some.map((f) => shrinkPng(f, 240, 416)))) : [];
        out.push({ faults, still: it.frames.length > 0 && change < STILL_CHANGE, change: Math.round(change * 1000) / 1000, face: around(faces) });
      }
      return out;
    },
    async release(which) {
      if (which !== "compare") await unload(model);
      if (which !== "look" && textModel !== model) await unload(textModel);
    },
    async score(png, line, brief, star, text) {
      const { score, note } = await compare(await look(png), line, brief, star, text);
      return { score, note };
    },
    async scoreAll(items, star, onStep) {
      // One picture that can't be checked scores 0 with the reason, so it is drawn again; it never stops the rest
      // (22 Dec: one lost answer cancelled every check, unseen). When none can be checked, the caller hears it.
      const looks: Array<Look | Error> = [];
      for (const [n, it] of items.entries()) { await onStep?.("Looking at", n); looks.push(await look(it.png).catch((e: unknown) => e as Error)); }
      if (textModel !== model) await unload(model);
      const out: Array<{ score: number; note: string }> = [];
      let failed: Error | null = null;
      let lost = 0;
      for (const [n, it] of items.entries()) {
        await onStep?.("Judging", n);
        const seen = looks[n]!;
        const r = seen instanceof Error ? seen : await compare(seen, it.line, it.brief, star, it.text).catch((e: unknown) => e as Error);
        if (r instanceof Error) { failed = r; lost++; }
        out.push(r instanceof Error ? { score: 0, note: `Not checked: ${r.message.slice(0, 120)}` } : { score: r.score, note: r.note });
      }
      if (failed && lost === items.length) throw failed;
      if (textModel !== model) await unload(textModel);
      return out;
    },
  };
}
