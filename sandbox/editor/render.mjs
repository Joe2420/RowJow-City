// Renders /job/edit.json into /job/picture.mp4 (no sound: the Town mixes the voice and music after).
// Runs in the rowjow-editor container with no network; Chrome Headless Shell draws the frames.
import { renderMedia, selectComposition } from "@remotion/renderer";
import { readFileSync } from "node:fs";
import { cpus } from "node:os";
import path from "node:path";

const serveUrl = path.resolve(process.argv[2] ?? "/app/build");
const job = path.resolve(process.argv[3] ?? "/job");
const inputProps = JSON.parse(readFileSync(path.join(job, "edit.json"), "utf8"));
const browserExecutable = process.env.BROWSER || null;
const concurrency = Number(process.env.CONCURRENCY) || Math.max(1, Math.min(8, Math.floor(cpus().length / 2)));
const composition = await selectComposition({ serveUrl, id: process.env.COMPOSITION || "Short", inputProps, browserExecutable, logLevel: "warn" });
let last = -1;
await renderMedia({
  composition, serveUrl, inputProps, browserExecutable, concurrency,
  codec: "h264", crf: 18, muted: true, enforceAudioTrack: false,
  outputLocation: path.join(job, "picture.mp4"),
  chromiumOptions: { gl: "swangle" }, logLevel: "warn",
  onProgress: ({ progress }) => { const p = Math.floor(progress * 10); if (p !== last) { last = p; console.log(`editor ${p * 10}%`); } },
});
console.log("edited");
