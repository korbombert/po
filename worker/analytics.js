// GET /api/analytics            count this visit, return the last 24 hours (public)
// GET /api/analytics?peek=1     same stats without counting a visit (used for refreshes)
// GET /api/analytics?range=all  all-time stats (owner only)
//
// Privacy: a visit is stored as a 2-letter country code and a time. Nothing else.

import { json, nowSeconds, databaseError, isMissingTable, requireOwner } from "./shared.js";

const DAY = 86400;
const BOTS = /bot|crawl|spider|slurp|preview|monitor|headlesschrome|curl|wget|python/i;

export async function GET({ request, env }) {
  const params = new URL(request.url).searchParams;
  if (params.get("range") === "all") return allTime(request, env);

  const country = await visitorCountry(request);
  const now = nowSeconds();
  try {
    const statements = [
      env.DB.prepare(
        "SELECT country, COUNT(*) AS visits FROM visits WHERE created_at > ?1 GROUP BY country ORDER BY visits DESC, country"
      ).bind(now - DAY),
    ];
    if (!params.has("peek") && isPageVisit(request)) {
      statements.unshift(
        env.DB.prepare("INSERT INTO visits (country, created_at) VALUES (?1, ?2)").bind(country || "XX", now)
      );
    }
    const countries = (await env.DB.batch(statements)).at(-1).results;
    return json({ range: "24h", country, total: sum(countries), countries });
  } catch (err) {
    if (isMissingTable(err)) throw err; // index.js creates the tables and tries again
    // Still say where the visitor is, even when the database can't be reached
    const response = databaseError(env, err);
    return json({ ...(await response.json()), country }, response.status);
  }
}

async function allTime(request, env) {
  const denied = await requireOwner(request, env);
  if (denied) return denied;
  const [byCountry, byDay] = await env.DB.batch([
    env.DB.prepare("SELECT country, COUNT(*) AS visits FROM visits GROUP BY country ORDER BY visits DESC, country"),
    env.DB.prepare("SELECT date(created_at, 'unixepoch') AS day, COUNT(*) AS visits FROM visits GROUP BY day ORDER BY day"),
  ]);
  return json({ range: "all", total: sum(byCountry.results), countries: byCountry.results, days: byDay.results });
}

const sum = (rows) => rows.reduce((total, row) => total + row.visits, 0);

/** Counts real page loads: skips known bots and requests made from other sites. */
function isPageVisit(request) {
  const site = request.headers.get("Sec-Fetch-Site");
  if (site && site !== "same-origin") return false;
  return !BOTS.test(request.headers.get("User-Agent") || "bot");
}

/** Cloudflare fills in request.cf.country. "T1" means Tor, "XX" means unknown. */
async function visitorCountry(request) {
  const { hostname } = new URL(request.url);
  const isLocal = ["localhost", "127.0.0.1", "[::1]"].includes(hostname);

  if (!isLocal) return validCountry(request.cf?.country);

  // Local testing has no real visitor location, so ask a public lookup instead.
  try {
    const res = await fetch("https://api.country.is/", { signal: AbortSignal.timeout(2500) });
    return validCountry((await res.json()).country);
  } catch {
    return null;
  }
}

const validCountry = (code) => (/^([A-Z]{2}|T1)$/.test(code || "") && code !== "XX" ? code : null);
