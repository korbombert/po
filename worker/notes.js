// GET    /api/notes        newest notes
// POST   /api/notes        pin a note { message, author, color, x, y }
// DELETE /api/notes?id=1   remove a note (owner only)

import { json, nowSeconds, requireOwner } from "./shared.js";

const MAX_MESSAGE = 160; // keep in step with schema.sql and public/index.html
const MAX_AUTHOR = 24;
const NOTES_SHOWN = 150; // older notes stay in the database but leave the window
const COOLDOWN = 20; // seconds between two notes from one visitor
const MAX_PER_HOUR = 5; // notes per visitor per hour
const MAX_PER_MINUTE_ALL = 20; // notes from everyone together per minute
const MAX_BODY_BYTES = 4096;
const COLORS = ["purple", "yellow", "red", "blue", "green", "pink"];

export async function GET(context) {
  const { env } = context;
  const { results } = await env.DB.prepare(
    "SELECT id, message, author, color, x, y, created_at FROM notes ORDER BY id DESC LIMIT ?1"
  ).bind(NOTES_SHOWN).all();
  context.waitUntil(forgetOldVisitors(env));
  return json({ notes: results.reverse() });
}

export async function POST(context) {
  const { request, env } = context;

  if (!isSameOrigin(request)) return json({ error: "Notes can only be pinned from this site." }, 403);
  if (!(request.headers.get("Content-Type") || "").includes("application/json")) {
    return json({ error: "Send the note as JSON." }, 415);
  }

  const raw = await request.text();
  if (raw.length > MAX_BODY_BYTES) return json({ error: "That note is too long." }, 413);

  let body;
  try { body = JSON.parse(raw); } catch { return json({ error: "That isn't valid JSON." }, 400); }

  const { note, error } = validate(body);
  if (error) return json({ error }, 400);

  const now = nowSeconds();
  const visitor = await visitorHash(request, env);

  // The limits sit inside the INSERT, so two requests at once can't both slip past them.
  const saved = await env.DB.prepare(
    `INSERT INTO notes (message, author, color, x, y, client_hash, created_at)
     SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?7
     WHERE NOT EXISTS (SELECT 1 FROM notes WHERE client_hash = ?6 AND created_at > ?8)
       AND (SELECT COUNT(*) FROM notes WHERE client_hash = ?6 AND created_at > ?9) < ?10
       AND (SELECT COUNT(*) FROM notes WHERE created_at > ?11) < ?12
     RETURNING id`
  ).bind(
    note.message, note.author, note.color, note.x, note.y, visitor, now,
    now - COOLDOWN, now - 3600, MAX_PER_HOUR, now - 60, MAX_PER_MINUTE_ALL
  ).first();

  if (!saved) {
    const wait = await secondsToWait(env, visitor, now);
    return json({ error: "You're pinning notes too quickly.", retryAfter: wait }, 429, { "Retry-After": String(wait) });
  }
  context.waitUntil(forgetOldVisitors(env));
  return json({ note: { id: saved.id, ...note, created_at: now } }, 201);
}

export async function DELETE({ request, env }) {
  const denied = await requireOwner(request, env);
  if (denied) return denied;

  const id = Number(new URL(request.url).searchParams.get("id"));
  if (!Number.isInteger(id) || id < 1) return json({ error: "Which note? Add ?id=<number>." }, 400);

  const { meta } = await env.DB.prepare("DELETE FROM notes WHERE id = ?1").bind(id).run();
  return meta.changes ? json({ deleted: id }) : json({ error: "That note is already gone." }, 404);
}

/* ---------- validation ---------- */

function validate(body) {
  if (!body || typeof body !== "object" || Array.isArray(body)) return { error: "Send the note as a JSON object." };
  // Hidden form field that people never see. Only bots fill it in.
  if (body.website) return { error: "That note couldn't be pinned." };

  const message = cleanText(body.message).replace(/\n{3,}/g, "\n\n").trim();
  const author = cleanText(body.author).replace(/\s+/g, " ").trim() || "Anonymous";
  const x = body.x, y = body.y;

  if (!hasVisibleText(message)) return { error: "Write a message first." };
  if ([...message].length > MAX_MESSAGE) return { error: `Keep the message to ${MAX_MESSAGE} characters.` };
  if (!hasVisibleText(author)) return { error: "That name can't be shown. Try another." };
  if ([...author].length > MAX_AUTHOR) return { error: `Keep the name to ${MAX_AUTHOR} characters.` };
  if (!isPercent(x) || !isPercent(y)) return { error: "The note's position must be between 0 and 100." };

  return {
    note: {
      message,
      author,
      color: COLORS.includes(body.color) ? body.color : COLORS[0],
      x: Math.round(x * 100) / 100,
      y: Math.round(y * 100) / 100,
    },
  };
}

const isPercent = (n) => typeof n === "number" && Number.isFinite(n) && n >= 0 && n <= 100;
const hasVisibleText = (s) => /[\p{L}\p{N}\p{P}\p{S}]/u.test(s);

/**
 * Strips characters that could break the layout: control codes, invisible and
 * text-direction characters, and piles of accents.
 *
 * XSS: text is stored exactly as typed ("I <3 this" stays intact), and app.js only
 * ever displays it with textContent, never innerHTML. Tags can't become real HTML,
 * and the Content-Security-Policy in _headers blocks injected scripts as a backstop.
 */
function cleanText(value) {
  if (typeof value !== "string") return "";
  return value
    .toWellFormed()
    .normalize("NFC")
    .replace(/\r\n?/g, "\n")
    .replace(/\t/g, " ")
    .replace(/[\u0000-\u0009\u000B-\u001F\u007F-\u009F\u00AD\u200B\u200E\u200F\u2028-\u202E\u2060-\u2069\uFEFF]/g, "")
    .replace(/(\p{M}{3})\p{M}+/gu, "$1");
}

/* ---------- rate limiting ---------- */

function isSameOrigin(request) {
  const origin = request.headers.get("Origin");
  if (!origin) return true; // not a browser cross-site request
  try { return new URL(origin).host === new URL(request.url).host; } catch { return false; }
}

/**
 * A one-way keyed hash of the visitor's address, used only for the limits above.
 * The address itself is never stored, and forgetOldVisitors() wipes the hash after an hour.
 */
async function visitorHash(request, env) {
  let ip = request.headers.get("CF-Connecting-IP") || "local";
  if (ip.includes(":")) ip = ipv6Network(ip); // one home connection owns a whole /64
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw", enc.encode(env.ADMIN_KEY || "note-wall"), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]
  );
  const mac = new Uint8Array(await crypto.subtle.sign("HMAC", key, enc.encode("rate-limit|" + ip)));
  return [...mac.slice(0, 16)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

function ipv6Network(ip) {
  const [head, tail = ""] = ip.toLowerCase().split("::");
  const left = head ? head.split(":") : [];
  const right = tail ? tail.split(":") : [];
  const middle = ip.includes("::") ? Array(Math.max(0, 8 - left.length - right.length)).fill("0") : [];
  return [...left, ...middle, ...right].slice(0, 4).map((part) => parseInt(part, 16).toString(16)).join(":");
}

function forgetOldVisitors(env) {
  return env.DB.prepare("UPDATE notes SET client_hash = NULL WHERE client_hash IS NOT NULL AND created_at < ?1")
    .bind(nowSeconds() - 3600).run().catch((err) => console.error(err));
}

async function secondsToWait(env, visitor, now) {
  const { results } = await env.DB.prepare(
    "SELECT created_at FROM notes WHERE client_hash = ?1 AND created_at > ?2 ORDER BY created_at DESC LIMIT ?3"
  ).bind(visitor, now - 3600, MAX_PER_HOUR).all();
  if (results.length >= MAX_PER_HOUR) return Math.max(1, results.at(-1).created_at + 3600 - now);
  if (results.length && results[0].created_at > now - COOLDOWN) return results[0].created_at + COOLDOWN - now;
  return 60;
}
