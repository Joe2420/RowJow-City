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

/**
 * Animated shots (joe, 21 Dec: "the images should actually be animated and moving"): each checked
 * picture becomes a short clip with an image-to-video model in ComfyUI on the owner's PC (Wan 2.2
 * TI2V-5B, Apache-2.0). The graph is a ComfyUI API-format workflow saved on the PC (COMFY_CLIP_WORKFLOW),
 * so it can follow whatever loader the installed model needs; its text fields hold the placeholders
 * {{IMAGE}}, {{PROMPT}}, {{SEED}}, {{FRAMES}}, {{WIDTH}} and {{HEIGHT}}.
 */
export interface ClipMaker {
  readonly enabled: boolean;
  /** frames: how long this clip must be (default: the workflow's usual length). */
  animate(png: Buffer, prompt: string, o: { seed: number; frames?: number }): Promise<{ mp4: Buffer; ms: number }>;
  free?(): Promise<void>;
}
export const noClipMaker: ClipMaker = { enabled: false, animate: async () => { throw new Error("No image-to-video workflow is set up (COMFY_CLIP_WORKFLOW)."); } };

/** Puts the values into the placeholders; a field that is exactly one placeholder takes the raw value (numbers stay numbers). */
export function fillWorkflow(node: unknown, values: Record<string, string | number>): unknown {
  if (typeof node === "string") {
    const whole = node.match(/^\{\{(\w+)\}\}$/);
    if (whole && whole[1]! in values) return values[whole[1]!];
    return node.replace(/\{\{(\w+)\}\}/g, (m, k: string) => (k in values ? String(values[k]) : m));
  }
  if (Array.isArray(node)) return node.map((x) => fillWorkflow(x, values));
  if (node && typeof node === "object") return Object.fromEntries(Object.entries(node).map(([k, v]) => [k, fillWorkflow(v, values)]));
  return node;
}

export function comfyClipMaker(baseUrl: string, workflow: unknown, o: { frames: number; fps: number; width: number; height: number }, opts: { fetchImpl?: typeof fetch; timeoutMs?: number; pollMs?: number } = {}): ClipMaker {
  const f = opts.fetchImpl ?? fetch;
  const url = (p: string) => new URL(p, baseUrl).toString();
  return {
    enabled: true,
    async free() { await f(url("/free"), { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ unload_models: true, free_memory: true }), signal: AbortSignal.timeout(20_000) }).catch(() => undefined); },
    async animate(png, prompt, { seed, frames = o.frames }) {
      const form = new FormData();
      const name = `rowjow_${seed}_${Date.now()}.png`;
      form.append("image", new Blob([new Uint8Array(png)], { type: "image/png" }), name);
      form.append("overwrite", "true");
      const up = await f(url("/upload/image"), { method: "POST", body: form, signal: AbortSignal.timeout(60_000) });
      if (!up.ok) throw new Error(`ComfyUI refused the picture upload: ${up.status}`);
      const image = ((await up.json()) as { name?: string }).name ?? name;
      const graph = fillWorkflow(workflow, { IMAGE: image, PROMPT: prompt, SEED: seed, FRAMES: frames, WIDTH: o.width, HEIGHT: o.height });
      const r = await f(url("/prompt"), { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ prompt: graph, client_id: "rowjow-town" }), signal: AbortSignal.timeout(30_000) });
      if (!r.ok) throw new Error(`ComfyUI refused the clip: ${r.status} ${(await r.text()).slice(0, 300)}`);
      const { prompt_id: id } = (await r.json()) as { prompt_id: string };
      const until = Date.now() + (opts.timeoutMs ?? 20 * 60_000);
      type Out = { filename: string; subfolder: string; type: string };
      while (Date.now() < until) {
        await new Promise((res) => setTimeout(res, opts.pollMs ?? 3000));
        const h = (await (await f(url(`/history/${id}`), { signal: AbortSignal.timeout(15_000) })).json()) as Record<string, { status?: { status_str?: string; messages?: unknown }; outputs?: Record<string, Record<string, Out[] | unknown>> }>;
        const job = h[id];
        if (!job) continue;
        if (job.status?.status_str === "error") throw new Error(`ComfyUI failed to animate the shot: ${JSON.stringify(job.status.messages ?? "").slice(-300)}`);
        // Video nodes report their files under "gifs", "videos" or "images", depending on the node.
        const files = Object.values(job.outputs ?? {}).flatMap((x) => Object.values(x).filter(Array.isArray).flat() as Out[]).filter((x) => x && typeof x.filename === "string");
        const vid = files.find((x) => /\.(mp4|webm|mov)$/i.test(x.filename));
        if (vid) {
          const q = new URLSearchParams({ filename: vid.filename, subfolder: vid.subfolder ?? "", type: vid.type ?? "output" });
          const v = await f(url(`/view?${q}`), { signal: AbortSignal.timeout(60_000) });
          if (!v.ok) throw new Error(`ComfyUI clip download failed: ${v.status}`);
          return { mp4: Buffer.from(await v.arrayBuffer()), ms: Math.round((frames / o.fps) * 1000) };
        }
        if (job.status?.status_str === "success") throw new Error("ComfyUI finished but made no video file (the workflow needs a video save node).");
      }
      throw new Error("ComfyUI took too long to animate the shot.");
    },
  };
}
