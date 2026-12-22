import pg from "pg";

// Return numeric columns as JS numbers only where we parse them explicitly.
export type Db = pg.Pool;
export type Queryable = pg.Pool | pg.PoolClient | pg.Client;

export function createPool(connectionString: string): Db {
  const pool = new pg.Pool({ connectionString, max: 10 });
  // When Postgres restarts, every open connection reports an error. Without a listener that ends the whole
  // process; the pool replaces the connection by itself, and a query that was running still fails normally.
  pool.on("error", () => {});
  pool.on("connect", (client) => { client.on("error", () => {}); });
  return pool;
}

export async function withTransaction<T>(db: Db, fn: (client: pg.PoolClient) => Promise<T>): Promise<T> {
  const client = await db.connect();
  let broken = false;
  try {
    await client.query("BEGIN");
    const result = await fn(client);
    await client.query("COMMIT");
    return result;
  } catch (err) {
    // If the connection itself is gone there is nothing to roll back: keep the real error and drop the connection.
    await client.query("ROLLBACK").catch(() => { broken = true; });
    throw err;
  } finally {
    client.release(broken);
  }
}
