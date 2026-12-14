import { loadDotEnv } from "./env.js";
import { buildApp } from "./app.js";
import { loadConfig } from "./config.js";
import { createPool } from "./db.js";
import { settleOpen } from "./paper/desk.js";
import { BybitPrices } from "./paper/prices.js";

loadDotEnv();
const config = loadConfig();
const db = createPool(config.APP_DATABASE_URL);
const app = await buildApp({ config, db });

if (config.API_HOST !== "127.0.0.1" && config.API_HOST !== "localhost" && config.API_HOST !== "::1") {
  app.log.warn(`API_HOST is ${config.API_HOST}: the Town API should listen on localhost only until a hosted deployment is approved.`);
}

await app.listen({ host: config.API_HOST, port: config.API_PORT });

// Trading OS paper desk: close paper trades that hit their stop or target. Paper only; no broker.
let settleTimer: NodeJS.Timeout | null = null;
if (config.PAPER === "on") {
  const prices = new BybitPrices(config.PAPER_PRICES_URL);
  let busy = false;
  settleTimer = setInterval(() => {
    if (busy) return;
    busy = true;
    settleOpen(db, prices, config.STOP_FILE)
      .then((r) => { if (r.closed) app.log.info(`paper desk: closed ${r.closed} paper trade(s)`); })
      .catch((e) => app.log.warn(`paper desk: ${(e as Error).message}`))
      .finally(() => { busy = false; });
  }, 60_000);
}

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.once(signal, async () => {
    if (settleTimer) clearInterval(settleTimer);
    await app.close();
    await db.end();
    process.exit(0);
  });
}
