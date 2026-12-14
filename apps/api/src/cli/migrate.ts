import { loadConfig } from "../config.js";
import { migrate } from "../migrate.js";
import { loadDotEnv } from "../env.js";
import { explainDbError } from "./db-hint.js";

loadDotEnv();
const config = loadConfig();
const applied = await migrate(config.DATABASE_URL, config.APP_DATABASE_URL, (m) => console.log(m)).catch(explainDbError);
console.log(applied.length ? `${applied.length} migration(s) applied.` : "Database is up to date.");
