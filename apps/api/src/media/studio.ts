import { comfyPictureMaker, noPictureMaker, type PictureMaker } from "./comfy.js";
import { noDirector, ollamaDirector, type Director } from "./director.js";
import { chatterboxVoice, noExpressiveVoice, type ExpressiveVoice } from "./voice.js";

/** The owner's own model studio on the PC: the director (Ollama), the pictures (ComfyUI) and the voice with emotion (Chatterbox). */
export interface StudioKit { director: Director; pictures: PictureMaker; expressive: ExpressiveVoice; picturesUp(): Promise<boolean> }

export const noStudio: StudioKit = { director: noDirector, pictures: noPictureMaker, expressive: noExpressiveVoice, picturesUp: async () => false };

export function studioKit(c: { OLLAMA_URL?: string; OLLAMA_MODEL: string; COMFY_URL?: string; COMFY_UNET: string; COMFY_CLIP: string; COMFY_VAE: string; EXPRESSIVE_VOICE_URL?: string }): StudioKit {
  const comfy = c.COMFY_URL;
  return {
    director: c.OLLAMA_URL ? ollamaDirector(c.OLLAMA_URL, c.OLLAMA_MODEL) : noDirector,
    pictures: comfy ? comfyPictureMaker(comfy, { unet: c.COMFY_UNET, clip: c.COMFY_CLIP, vae: c.COMFY_VAE }) : noPictureMaker,
    expressive: c.EXPRESSIVE_VOICE_URL ? chatterboxVoice(c.EXPRESSIVE_VOICE_URL) : noExpressiveVoice,
    async picturesUp() { if (!comfy) return false; try { return (await fetch(new URL("/system_stats", comfy), { signal: AbortSignal.timeout(3000) })).ok; } catch { return false; } },
  };
}
