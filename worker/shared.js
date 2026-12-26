// Helpers shared by notes.js and analytics.js.

export function json(data, status = 200, headers = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
      ...headers,
    },
  });
}

export const nowSeconds = () => Math.floor(Date.now() / 1000);

export const isMissingTable = (err) => /no such table/i.test(String(err?.message));

/** Turns setup mistakes into readable errors and hides everything else. */
export function databaseError(env, err) {
  if (!env.DB) {
    return json({ error: "No database connected. Check database_id in wrangler.jsonc." }, 503);
  }
  console.error(err);
  return json({ error: "Something went wrong on the server." }, 500);
}

/**
 * Owner check for the all-time stats and for deleting notes.
 * Send the ADMIN_KEY secret as "Authorization: Bearer <key>".
 * Returns null when the caller is the owner, or an error Response.
 */
export async function requireOwner(request, env) {
  if (!env.ADMIN_KEY || env.ADMIN_KEY.length < 16) {
    return json({ error: "Owner sign-in is off. Add an ADMIN_KEY secret of at least 16 characters in the Cloudflare dashboard." }, 503);
  }
  const sent = (request.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "");
  if (!(await sameSecret(sent, env.ADMIN_KEY))) return json({ error: "That key isn't right." }, 401);
  return null;
}

// Compares digests in constant time, so response timing reveals nothing about the key.
async function sameSecret(a, b) {
  const digest = async (s) => new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s)));
  const [x, y] = await Promise.all([digest(a), digest(b)]);
  let diff = 0;
  for (let i = 0; i < x.length; i++) diff |= x[i] ^ y[i];
  return diff === 0;
}
