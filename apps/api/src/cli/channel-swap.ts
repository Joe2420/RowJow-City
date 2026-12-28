import path from "node:path";
import { freeSwap, swapVideo } from "../channel/swap.js";
import { loadConfig } from "../config.js";
import { createPool } from "../db.js";
import { loadDotEnv } from "../env.js";

// Puts a newer version of a planned video in its place: pnpm channel:swap "<title>" <file.mp4>
// Same words, same date. Keep the Town running: it takes the old version back from Buffer. Safe to run again.
loadDotEnv();
const [video, file] = process.argv.slice(2);
if (!video || !file) throw new Error('Which video? pnpm channel:swap "<title>" <file.mp4>');
const config = loadConfig();
const db = createPool(config.APP_DATABASE_URL);
try {
  const r = await swapVideo(db, config.MEDIA_DIR ?? path.resolve("../../videos"), video, path.resolve(process.env.INIT_CWD ?? process.cwd(), file));
  const date = r.goesAt.toLocaleString("en-GB", { timeZone: "Europe/Luxembourg" });
  console.log(r.again ? "This version is already planned." : `The new version is planned for ${date}.`);
  // The Town looks every 5 minutes.
  let free = await freeSwap(db, r.postId);
  for (let i = 0; !free && i < 50; i++) {
    if (!i) console.log("Waiting until the Town has taken the older version back from Buffer (up to 12 minutes) ...");
    await new Promise((ok) => setTimeout(ok, 15_000));
    free = await freeSwap(db, r.postId);
  }
  console.log(free ? "Done: it goes out by itself on its date." : "The older version is still at Buffer. Check that the Town is running, then run this again.");
  if (!free) process.exitCode = 1;
} finally { await db.end(); }
