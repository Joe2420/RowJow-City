import { loadConfig } from "../config.js";
import { migrate } from "../migrate.js";
import { loadDotEnv } from "../env.js";

loadDotEnv();
const config = loadConfig();
const applied = await migrate(config.DATABASE_URL, config.APP_DATABASE_URL, (m) => console.log(m));
console.log(applied.length ? `${applied.length} migration(s) applied.` : "Database is up to date.");
