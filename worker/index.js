// Runs for /api/ addresses only. Cloudflare serves everything in public/ by itself.

import schema from "../schema.sql";
import { json, databaseError, isMissingTable } from "./shared.js";
import * as notes from "./notes.js";
import * as analytics from "./analytics.js";

const ROUTES = { "/api/notes": notes, "/api/analytics": analytics };

export default {
  async fetch(request, env, ctx) {
    const route = ROUTES[new URL(request.url).pathname];
    if (!route) return new Response("Page not found", { status: 404 });

    const handler = Object.hasOwn(route, request.method) ? route[request.method] : null;
    if (!handler) return json({ error: "That isn't supported here." }, 405, { Allow: Object.keys(route).join(", ") });

    // Each try gets its own copy of the request, because a request body can only be read once
    const run = () => handler({ request: request.clone(), env, waitUntil: (work) => ctx.waitUntil(work) });
    try {
      return await run();
    } catch (err) {
      if (!isMissingTable(err)) return databaseError(env, err);
    }
    // A brand new database: create the tables from schema.sql, then carry on
    try {
      await createTables(env.DB);
      return await run();
    } catch (err) {
      return databaseError(env, err);
    }
  },
};

function createTables(db) {
  const statements = schema.replace(/--.*$/gm, "").split(";").map((sql) => sql.trim()).filter(Boolean);
  return db.batch(statements.map((sql) => db.prepare(sql)));
}
