import { comfyPictureMaker, noPictureMaker, type PictureMaker } from "./comfy.js";
import { noDirector, noJudge, ollamaDirector, ollamaJudge, type Director, type Judge } from "./director.js";
import { chatterboxVoice, noExpressiveVoice, type ExpressiveVoice } from "./voice.js";

/** The owner's own model studio on the PC: the director (Ollama), the pictures (ComfyUI) and the voice with emotion (Chatterbox). */
export interface StudioKit { director: Director; judge: Judge; pictures: PictureMaker; expressive: ExpressiveVoice; picturesUp(): Promise<boolean> }

export const noStudio: StudioKit = { director: noDirector, judge: noJudge, pictures: noPictureMaker, expressive: noExpressiveVoice, picturesUp: async () => false };

export function studioKit(c: { OLLAMA_URL?: string; OLLAMA_MODEL: string; JUDGE_MODEL: string; COMFY_URL?: string; COMFY_UNET: string; COMFY_CLIP: string; COMFY_VAE: string; EXPRESSIVE_VOICE_URL?: string }): StudioKit {
  const comfy = c.COMFY_URL;
  return {
    director: c.OLLAMA_URL ? ollamaDirector(c.OLLAMA_URL, c.OLLAMA_MODEL) : noDirector,
    judge: c.OLLAMA_URL && c.JUDGE_MODEL ? ollamaJudge(c.OLLAMA_URL, c.JUDGE_MODEL) : noJudge,
    pictures: comfy ? comfyPictureMaker(comfy, { unet: c.COMFY_UNET, clip: c.COMFY_CLIP, vae: c.COMFY_VAE }) : noPictureMaker,
    expressive: c.EXPRESSIVE_VOICE_URL ? chatterboxVoice(c.EXPRESSIVE_VOICE_URL) : noExpressiveVoice,
    async picturesUp() { if (!comfy) return false; try { return (await fetch(new URL("/system_stats", comfy), { signal: AbortSignal.timeout(3000) })).ok; } catch { return false; } },
  };
}
