import { loadDotEnv } from "./env.js";
import { buildApp } from "./app.js";
import { loadConfig } from "./config.js";
import { createPool } from "./db.js";
import { autopilotTick } from "./autopilot.js";

loadDotEnv();
const config = loadConfig();
const db = createPool(config.APP_DATABASE_URL);
const app = await buildApp({ config, db });

if (config.API_HOST !== "127.0.0.1" && config.API_HOST !== "localhost" && config.API_HOST !== "::1") {
  app.log.warn(`API_HOST is ${config.API_HOST}: the Town API should listen on localhost only until a hosted deployment is approved.`);
}

await app.listen({ host: config.API_HOST, port: config.API_PORT });

// The Townhall autopilot: once a minute, decide what the Townhall may decide and keep departments busy.
let ticking = false;
const autopilot = setInterval(() => {
  if (ticking) return;
  ticking = true;
  autopilotTick(db, config.STOP_FILE, config.USD_PER_EUR)
    .then((r) => { if (r.approved.length || r.calledMeeting || r.closedMeeting || r.idleTasks.length || r.completed.length) app.log.info({ autopilot: r }, "townhall autopilot"); })
    .catch((err) => app.log.error(err, "townhall autopilot failed"))
    .finally(() => { ticking = false; });
}, 60_000);

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.once(signal, async () => {
    clearInterval(autopilot);
    await app.close();
    await db.end();
    process.exit(0);
  });
}
