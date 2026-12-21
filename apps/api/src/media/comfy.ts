/**
 * Pictures from ComfyUI on the owner's PC (Z-Image-Turbo, Apache-2.0), for the director's shots. The
 * Town sends a small API workflow, waits for the image and saves it in the render job. One picture at a
 * time; ComfyUI queues them on the one GPU. Model file names are set in .env (COMFY_* variables), since
 * they depend on what was downloaded.
 */

export interface PictureMaker {
  readonly enabled: boolean;
  draw(prompt: string, opts: { width: number; height: number; seed: number }): Promise<Buffer>;
  /** Gives the graphics card back (the models reload on the next picture). */
  free?(): Promise<void>;
}

export const noPictureMaker: PictureMaker = { enabled: false, draw: async () => { throw new Error("No ComfyUI picture maker is set up (COMFY_URL)."); } };

export interface ZImageFiles { unet: string; clip: string; vae: string; steps?: number; shift?: number }

/** The Z-Image-Turbo text-to-image graph in ComfyUI's API format. */
export function zImageWorkflow(prompt: string, o: { width: number; height: number; seed: number }, files: ZImageFiles): Record<string, unknown> {
  return {
    "1": { class_type: "UNETLoader", inputs: { unet_name: files.unet, weight_dtype: "default" } },
    "2": { class_type: "CLIPLoader", inputs: { clip_name: files.clip, type: "lumina2", device: "default" } },
    "3": { class_type: "VAELoader", inputs: { vae_name: files.vae } },
    "4": { class_type: "ModelSamplingAuraFlow", inputs: { model: ["1", 0], shift: files.shift ?? 3 } },
    "5": { class_type: "CLIPTextEncode", inputs: { clip: ["2", 0], text: prompt } },
    "6": { class_type: "ConditioningZeroOut", inputs: { conditioning: ["5", 0] } },
    "7": { class_type: "EmptySD3LatentImage", inputs: { width: o.width, height: o.height, batch_size: 1 } },
    "8": { class_type: "KSampler", inputs: { model: ["4", 0], positive: ["5", 0], negative: ["6", 0], latent_image: ["7", 0], seed: o.seed, steps: files.steps ?? 8, cfg: 1, sampler_name: "res_multistep", scheduler: "simple", denoise: 1 } },
    "9": { class_type: "VAEDecode", inputs: { samples: ["8", 0], vae: ["3", 0] } },
    "10": { class_type: "SaveImage", inputs: { images: ["9", 0], filename_prefix: "rowjow" } },
  };
}

export function comfyPictureMaker(baseUrl: string, files: ZImageFiles, opts: { fetchImpl?: typeof fetch; timeoutMs?: number; pollMs?: number } = {}): PictureMaker {
  const f = opts.fetchImpl ?? fetch;
  const url = (p: string) => new URL(p, baseUrl).toString();
  return {
    enabled: true,
    async free() { await f(url("/free"), { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ unload_models: true, free_memory: true }), signal: AbortSignal.timeout(20_000) }).catch(() => undefined); },
    async draw(prompt, o) {
      let r: Response;
      try {
        r = await f(url("/prompt"), { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ prompt: zImageWorkflow(prompt, o, files), client_id: "rowjow-town" }), signal: AbortSignal.timeout(30_000) });
      } catch (e) {
        throw new Error(`ComfyUI (${baseUrl}) did not answer (${(e as Error).message}). Is it running?`);
      }
      if (!r.ok) throw new Error(`ComfyUI refused the picture: ${r.status} ${(await r.text()).slice(0, 300)}`);
      const { prompt_id: id } = (await r.json()) as { prompt_id: string };
      const until = Date.now() + (opts.timeoutMs ?? 6 * 60_000);
      while (Date.now() < until) {
        await new Promise((res) => setTimeout(res, opts.pollMs ?? 1500));
        const h = (await (await f(url(`/history/${id}`), { signal: AbortSignal.timeout(15_000) })).json()) as Record<string, { status?: { status_str?: string }; outputs?: Record<string, { images?: Array<{ filename: string; subfolder: string; type: string }> }> }>;
        const job = h[id];
        if (!job) continue;
        if (job.status?.status_str === "error") throw new Error("ComfyUI failed to draw the picture.");
        const img = Object.values(job.outputs ?? {}).flatMap((x) => x.images ?? [])[0];
        if (img) {
          const q = new URLSearchParams({ filename: img.filename, subfolder: img.subfolder, type: img.type });
          const v = await f(url(`/view?${q}`), { signal: AbortSignal.timeout(30_000) });
          if (!v.ok) throw new Error(`ComfyUI picture download failed: ${v.status}`);
          return Buffer.from(await v.arrayBuffer());
        }
      }
      throw new Error("ComfyUI took too long to draw the picture.");
    },
  };
}
