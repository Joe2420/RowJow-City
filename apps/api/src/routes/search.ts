import type { FastifyPluginAsync } from "fastify";
import { z } from "zod";
import type { AppDeps } from "../app.js";
import { requireOwner } from "../auth.js";
import { searchTown } from "../search.js";

/** The owner's search box: one question over everything the Town wrote down. */
export function searchRoutes({ db }: AppDeps): FastifyPluginAsync {
  return async (app) => {
    app.addHook("preHandler", requireOwner(db));
    app.get("/search", async (req) => searchTown(db, z.object({ q: z.string().trim().min(2).max(200) }).parse(req.query).q));
  };
}
