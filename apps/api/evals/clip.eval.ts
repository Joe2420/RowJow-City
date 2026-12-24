// Image-to-video test: `npx tsx evals/clip.eval.ts <shot.png> "<what happens>" [frames] [out.mp4]`.
// Runs the saved ComfyUI workflow (COMFY_CLIP_WORKFLOW) on one picture and prints the seconds it took
// and the most graphics memory in use meanwhile (the whole card, as nvidia-smi sees it, sampled each second).
// CLIP_W / CLIP_H set the size; CLIP_STEPS / CLIP_CFG override the sampler, to try settings without editing the file.
import { spawn } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { comfyClipMaker } from "../src/media/comfy.js";

const [png, action, frames = "49", out = "clip.mp4"] = process.argv.slice(2);
if (!png || !action) throw new Error("Give a picture and what happens in it.");
const workflow = JSON.parse(readFileSync(process.env.COMFY_CLIP_WORKFLOW ?? "C:/Users/joep0/AI/workflows/wan22_i2v_api.json", "utf8")) as Record<string, { class_type: string; inputs: Record<string, unknown> }>;
for (const node of Object.values(workflow)) if (node.class_type === "KSampler") {
  if (process.env.CLIP_STEPS) node.inputs.steps = Number(process.env.CLIP_STEPS);
  if (process.env.CLIP_CFG) node.inputs.cfg = Number(process.env.CLIP_CFG);
}
const clips = comfyClipMaker(process.env.COMFY_URL ?? "http://127.0.0.1:8188", workflow, { frames: Number(frames), fps: 24, width: Number(process.env.CLIP_W ?? 480), height: Number(process.env.CLIP_H ?? 832) }, { timeoutMs: 30 * 60_000 });
let peak = 0;
const smi = spawn("nvidia-smi", ["--query-gpu=memory.used", "--format=csv,noheader,nounits", "-l", "1"]);
smi.on("error", () => undefined);
smi.stdout.on("data", (d: Buffer) => { for (const n of String(d).split("\n").map(Number)) if (n > peak) peak = n; });
try {
  const t = Date.now();
  const r = await clips.animate(readFileSync(png), action, { seed: 2000 });
  writeFileSync(out, r.mp4);
  console.log(`${((Date.now() - t) / 1000).toFixed(0)} s, peak VRAM ${peak} MiB, ${r.mp4.length} bytes, ${r.ms} ms of video -> ${out}`);
} finally { smi.kill(); }
