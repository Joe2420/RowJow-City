import { readFileSync } from "node:fs";
import { comfyClipMaker, comfyPictureMaker, noClipMaker, noPictureMaker, type ClipMaker, type PictureMaker } from "./comfy.js";
import { noDirector, noJudge, ollamaDirector, ollamaJudge, type Director, type Judge } from "./director.js";
import { speachesTranscriber, noTranscriber, type Transcriber } from "./words.js";
import { pickWriterModel } from "./room.js";
import { DEFAULT_TUNING, type Tuning } from "./practice.js";
import { chatterboxVoice, noExpressiveVoice, type ExpressiveVoice } from "./voice.js";

/** The owner's own model studio on the PC: the director (Ollama), the pictures (ComfyUI) and the voice with emotion (Chatterbox). */
export interface StudioKit {
  director: Director; judge: Judge; pictures: PictureMaker; clips: ClipMaker; expressive: ExpressiveVoice; ears: Transcriber; tuning(): Tuning; picturesUp(): Promise<boolean>;
  /** Waits (up to 30 s) until the language models have left the graphics card, so the next model loads into free memory. */
  gpuIdle(): Promise<void>;
}

export const noStudio: StudioKit = { director: noDirector, judge: noJudge, pictures: noPictureMaker, clips: noClipMaker, expressive: noExpressiveVoice, ears: noTranscriber, tuning: () => DEFAULT_TUNING, picturesUp: async () => false, gpuIdle: async () => undefined };

/**
 * 21 Dec evening: Ollama frees a model a few seconds after it is told to; when the voice model loaded in
 * that gap, Windows put part of it in shared system memory and a take ran at 1 step a second instead of
 * 30 (one scene took 4 minutes, the next timed out). So the studio waits for Ollama to be empty first.
 */
export async function waitOllamaEmpty(baseUrl: string, fetchImpl: typeof fetch = fetch, maxMs = 30_000): Promise<void> {
  const until = Date.now() + maxMs;
  while (Date.now() < until) {
    try {
      const r = (await (await fetchImpl(new URL("/api/ps", baseUrl).toString(), { signal: AbortSignal.timeout(3000) })).json()) as { models?: unknown[] };
      if (!r.models?.length) { await new Promise((ok) => setTimeout(ok, 1500)); return; }
    } catch { return; }
    await new Promise((ok) => setTimeout(ok, 1000));
  }
}

export function studioKit(c: { OLLAMA_URL?: string; OLLAMA_MODEL: string; WRITER_MODEL?: string; JUDGE_MODEL: string; COMFY_URL?: string; COMFY_UNET: string; COMFY_CLIP: string; COMFY_VAE: string; COMFY_CLIP_WORKFLOW?: string; COMFY_CLIP_FRAMES?: number; COMFY_CLIP_FPS?: number; EXPRESSIVE_VOICE_URL?: string; WHISPER_URL?: string; WHISPER_MODEL?: string }, tuning: () => Tuning = () => DEFAULT_TUNING): StudioKit {
  const comfy = c.COMFY_URL;
  return {
    // The bigger local model directs when it is installed: the small one planned "holds a phone" for every shot (22 Dec).
    director: c.OLLAMA_URL ? { enabled: true, plan: async (scenes, character) => ollamaDirector(c.OLLAMA_URL!, await pickWriterModel(c.OLLAMA_URL!, c.WRITER_MODEL, c.OLLAMA_MODEL)).plan(scenes, character) } : noDirector,
    judge: c.OLLAMA_URL && c.JUDGE_MODEL ? ollamaJudge(c.OLLAMA_URL, c.JUDGE_MODEL, fetch, c.OLLAMA_MODEL) : noJudge,
    // Steps and shift come from the practice's current best settings at each picture.
    pictures: comfy ? { enabled: true, free: () => comfyPictureMaker(comfy, { unet: c.COMFY_UNET, clip: c.COMFY_CLIP, vae: c.COMFY_VAE }).free!(), draw: (prompt, o) => { const t = tuning(); return comfyPictureMaker(comfy, { unet: c.COMFY_UNET, clip: c.COMFY_CLIP, vae: c.COMFY_VAE, steps: t.steps, shift: t.shift }).draw(prompt, o); } } : noPictureMaker,
    tuning,
    // Animated shots when an image-to-video workflow is saved on the PC.
    clips: comfy && c.COMFY_CLIP_WORKFLOW ? (() => { try { return comfyClipMaker(comfy, JSON.parse(readFileSync(c.COMFY_CLIP_WORKFLOW!, "utf8")), { frames: c.COMFY_CLIP_FRAMES ?? 49, fps: c.COMFY_CLIP_FPS ?? 24, width: 480, height: 832 }); } catch { return noClipMaker; } })() : noClipMaker,
    expressive: c.EXPRESSIVE_VOICE_URL ? chatterboxVoice(c.EXPRESSIVE_VOICE_URL) : noExpressiveVoice,
    // The listener for voice retakes: the speech-to-text server, if it runs.
    ears: c.WHISPER_URL && c.WHISPER_MODEL ? speachesTranscriber(c.WHISPER_URL, c.WHISPER_MODEL, { timeoutMs: 120_000 }) : noTranscriber,
    gpuIdle: () => (c.OLLAMA_URL ? waitOllamaEmpty(c.OLLAMA_URL) : Promise.resolve()),
    async picturesUp() { if (!comfy) return false; try { return (await fetch(new URL("/system_stats", comfy), { signal: AbortSignal.timeout(3000) })).ok; } catch { return false; } },
  };
}
