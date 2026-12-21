// Image-to-video test: `npx tsx evals/clip.eval.ts <shot.png> "<what happens>" [frames] [out.mp4]`.
// Runs the saved ComfyUI workflow (COMFY_CLIP_WORKFLOW) on one picture and prints the seconds it took.
import { readFileSync, writeFileSync } from "node:fs";
import { comfyClipMaker } from "../src/media/comfy.js";

const [png, action, frames = "49", out = "clip.mp4"] = process.argv.slice(2);
if (!png || !action) throw new Error("Give a picture and what happens in it.");
const workflow = JSON.parse(readFileSync(process.env.COMFY_CLIP_WORKFLOW ?? "C:/Users/joep0/AI/workflows/wan22_i2v_api.json", "utf8"));
const clips = comfyClipMaker(process.env.COMFY_URL ?? "http://127.0.0.1:8188", workflow, { frames: Number(frames), fps: 24, width: Number(process.env.CLIP_W ?? 480), height: Number(process.env.CLIP_H ?? 832) }, { timeoutMs: 30 * 60_000 });
const t = Date.now();
const r = await clips.animate(readFileSync(png), action, { seed: 2000 });
writeFileSync(out, r.mp4);
console.log(`${((Date.now() - t) / 1000).toFixed(0)} s, ${r.mp4.length} bytes, ${r.ms} ms of video -> ${out}`);
