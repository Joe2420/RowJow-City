/** Turns "database not reachable" into a plain next step instead of a stack trace. */
export function explainDbError(err: unknown): never {
  const code = (err as { code?: string }).code;
  if (code === "ECONNREFUSED" || code === "ENOTFOUND") {
    console.error(
      "Cannot reach Postgres on 127.0.0.1:5432.\n" +
        "Start Docker Desktop, run `corepack pnpm db:up`, wait a few seconds, then try again.",
    );
  } else if (code === "28P01") {
    console.error("Postgres refused the password. Check DATABASE_URL and POSTGRES_PASSWORD in .env match.");
  } else {
    console.error(err);
  }
  process.exit(1);
}
