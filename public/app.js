"use strict";

/* ============================================================
   Settings
   ============================================================ */

/*
  DISCORD STATUS REMINDER
  Lanyard can only see you once you've joined its Discord server.
    1. Join https://discord.gg/UrXF2cfJ7F with the account that owns the User ID below.
    2. Stay in the server. If you leave, the status widget stops working.
    3. Check it works: https://api.lanyard.rest/v1/users/1166788963000918046
  To copy a User ID: Discord > Settings > Advanced > Developer Mode, then right-click a profile.
*/
const DISCORD_USER_ID = "1166788963000918046";

const DISCORD_REFRESH_MS = 30_000;
const NOTES_REFRESH_MS = 45_000;
const STATS_REFRESH_MS = 60_000;
const VISIT_WINDOW_MS = 30 * 60_000; // reloading within 30 minutes doesn't count as a new visit

/* ============================================================
   Helpers
   ============================================================ */

const $ = (selector) => document.querySelector(selector);
const LOCALE = "en-GB";
const formatNumber = (n) => Number(n).toLocaleString("en-US");
const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");

/** Builds an element. Strings always go in as text, never as HTML, so visitors' notes can't inject markup. */
function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (value === null || value === undefined || value === false) continue;
    if (key === "class") node.className = value;
    else if (key.startsWith("on")) node.addEventListener(key.slice(2), value);
    else node.setAttribute(key, value === true ? "" : value);
  }
  node.append(...children.filter((child) => child !== null && child !== undefined));
  return node;
}

function icon(path) {
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
  svg.append(document.createElementNS(ns, "path"));
  svg.firstChild.setAttribute("d", path);
  return svg;
}

/** fetch() for JSON. Throws an Error carrying .status and .data for anything that isn't a good JSON reply. */
async function getJSON(url, options = {}) {
  const res = await fetch(url, { signal: AbortSignal.timeout(10_000), ...options });
  const isJSON = (res.headers.get("Content-Type") || "").includes("json");
  const data = isJSON ? await res.json().catch(() => null) : null;
  if (!res.ok || data === null) {
    const error = new Error(data?.error?.message || data?.error || `Unexpected reply from ${url} (${res.status})`);
    error.status = res.status;
    error.data = data;
    throw error;
  }
  return data;
}

/** Runs a job now, then repeatedly while the tab is visible. Returns a function that runs it straight away. */
function repeat(job, everyMs) {
  let timer, last = 0;
  const run = async () => {
    clearTimeout(timer);
    last = Date.now();
    await job();
    clearTimeout(timer);
    timer = setTimeout(tick, everyMs);
  };
  const tick = () => { if (!document.hidden) run(); };
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden && Date.now() - last >= everyMs) run();
  });
  run();
  return run;
}

/** localStorage and sessionStorage can be blocked by the browser, so every use is guarded. */
const store = {
  get(area, key) { try { return window[area].getItem(key); } catch { return null; } },
  set(area, key, value) { try { window[area].setItem(key, value); } catch { /* storage is off */ } },
  remove(area, key) { try { window[area].removeItem(key); } catch { /* storage is off */ } },
};

function plural(n, word) { return `${formatNumber(n)} ${word}${n === 1 ? "" : "s"}`; }

function timeAgo(seconds) {
  const s = Math.max(0, Date.now() / 1000 - seconds);
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  return new Date(seconds * 1000).toLocaleDateString(LOCALE, { day: "numeric", month: "short", year: "numeric" });
}

/* ============================================================
   Weather: the drawings themselves live in scenery.js
   ============================================================ */

let skyline = null;

function initWeather() {
  const toggle = $("#rain-toggle");
  const saved = store.get("localStorage", "rain");
  const set = (on) => {
    Scenery.setRain(on);
    toggle.textContent = on ? "Stop the rain" : "Start the rain";
  };
  // Starts dry for anyone whose device asks for less motion, unless they've turned the rain on
  set(saved ? saved === "on" : !reducedMotion.matches);
  toggle.addEventListener("click", () => {
    const on = !Scenery.isRaining();
    set(on);
    store.set("localStorage", "rain", on ? "on" : "off");
  });
  Scenery.pageRain($("#page-rain"));
  Scenery.glass($("#glass"));
  skyline = Scenery.skyline($("#sky"), $("#name"));
}

/* ============================================================
   Discord status (Lanyard)
   ============================================================ */

function initDiscord() {
  const card = $("#discord");
  const avatar = $("#discord-avatar");
  const list = $("#discord-activities");
  const STATUS = { online: "Online", idle: "Idle", dnd: "Do not disturb", offline: "Offline" };
  // The windows in the skyline follow your status too
  const LIGHTS = { online: ", lights on", idle: ", lights low", dnd: ", red lights on", offline: ", lights out" };
  const VERB = { 0: "Playing", 1: "Streaming", 2: "Listening to", 3: "Watching", 5: "Competing in" };
  let lastGood = 0, song = null, endedAt = 0, refresh;

  avatar.addEventListener("error", () => { avatar.hidden = true; });

  function avatarURL(user) {
    if (user.avatar) {
      const animated = user.avatar.startsWith("a_") && !reducedMotion.matches;
      return `https://cdn.discordapp.com/avatars/${user.id}/${user.avatar}.${animated ? "gif" : "png"}?size=128`;
    }
    return `https://cdn.discordapp.com/embed/avatars/${Number((BigInt(user.id) >> 22n) % 6n)}.png`;
  }

  function artURL(activity) {
    const image = activity.assets?.large_image || activity.assets?.small_image;
    if (!image) return null;
    if (image.startsWith("mp:")) return `https://media.discordapp.net/${image.slice(3)}`;
    if (image.startsWith("spotify:")) return `https://i.scdn.co/image/${image.slice(8)}`;
    return activity.application_id ? `https://cdn.discordapp.com/app-assets/${activity.application_id}/${image}.png` : null;
  }

  function row({ art, kind, title, href, lines, extra }) {
    const item = el("div", { class: "activity" });
    if (art) {
      const img = el("img", { src: art, alt: "", width: 52, height: 52 });
      img.addEventListener("error", () => { img.remove(); item.classList.add("no-art"); });
      item.append(img);
    } else {
      item.classList.add("no-art");
    }
    item.append(el("div", { class: "activity-text" },
      el("p", { class: "activity-kind" }, kind),
      el("p", { class: "activity-title" }, href ? el("a", { href, rel: "noopener" }, title) : title),
      ...lines.filter(Boolean).map((line) => el("p", { class: "activity-sub" }, line))
    ));
    if (extra) item.append(extra);
    return item;
  }

  function spotifyRow(spotify) {
    const { start, end } = spotify.timestamps || {};
    let extra = null;
    song = null;
    if (start && end > start) {
      const fill = el("div", { class: "progress-fill" });
      const now = el("span"), length = el("span", {}, clock(end - start));
      extra = el("div", { class: "progress" }, now, el("div", { class: "progress-track" }, fill), length);
      song = { start, end, fill, now };
    }
    return row({
      art: spotify.album_art_url,
      kind: "Listening to Spotify",
      title: spotify.song || "Unknown track",
      href: spotify.track_id ? `https://open.spotify.com/track/${encodeURIComponent(spotify.track_id)}` : null,
      lines: [spotify.artist?.replaceAll("; ", ", ")],
      extra,
    });
  }

  function activityRow(activity) {
    const started = activity.timestamps?.start;
    const minutes = started ? Math.floor((Date.now() - started) / 60_000) : 0;
    const elapsed = minutes < 1 ? null : minutes < 60 ? `for ${minutes} min` : `for ${Math.floor(minutes / 60)} h ${minutes % 60} min`;
    return row({
      art: artURL(activity),
      kind: VERB[activity.type] || "Playing",
      title: activity.name,
      lines: [activity.details, activity.state, elapsed],
    });
  }

  function clock(ms) {
    const s = Math.max(0, Math.floor(ms / 1000));
    return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
  }

  function tickSong() {
    if (!song || document.hidden) return;
    const { start, end } = song;
    const played = Math.min(end - start, Math.max(0, Date.now() - start));
    song.fill.style.width = `${(played / (end - start)) * 100}%`;
    song.now.textContent = clock(played);
    if (Date.now() > end + 2000 && endedAt !== end) { endedAt = end; refresh(); } // look for the next track, once
  }

  function note(text) {
    $("#discord-note").textContent = text || "";
    $("#discord-note").hidden = !text;
  }

  function show(data) {
    const user = data.discord_user;
    const status = STATUS[data.discord_status] ? data.discord_status : "offline";
    const activities = Array.isArray(data.activities) ? data.activities : [];

    card.dataset.status = status;
    $("#discord-status").textContent = STATUS[status];
    $("#discord-lights").textContent = LIGHTS[status];
    skyline?.setStatus(status);
    $("#discord-name").textContent = user.global_name || user.display_name || user.username;
    $("#discord-handle").textContent = `@${user.username}`;
    $("#discord-handle").hidden = false;
    const src = avatarURL(user);
    if (avatar.getAttribute("src") !== src) { avatar.src = src; avatar.hidden = false; }

    const custom = activities.find((a) => a.type === 4);
    // Unicode emoji have no id. Custom server emoji do, and only their name would show, so skip those.
    const customText = custom ? [custom.emoji && !custom.emoji.id ? custom.emoji.name : "", custom.state].filter(Boolean).join(" ") : "";
    $("#discord-custom").textContent = customText;
    $("#discord-custom").hidden = !customText;

    const rows = activities
      .filter((a) => a.type !== 4 && !(data.spotify && a.id === "spotify:1"))
      .slice(0, 2).map(activityRow);
    if (data.listening_to_spotify && data.spotify) rows.push(spotifyRow(data.spotify)); else song = null;
    list.replaceChildren(...rows);
    tickSong();

    note(rows.length ? "" : status === "offline" ? "Not on Discord right now." : "Not playing anything right now.");
  }

  async function load() {
    try {
      const reply = await getJSON(`https://api.lanyard.rest/v1/users/${DISCORD_USER_ID}`);
      if (!reply.success) throw new Error("Lanyard returned no data");
      show(reply.data);
      lastGood = Date.now();
    } catch (error) {
      if (error.status === 404) {
        console.info(`Lanyard isn't tracking ${DISCORD_USER_ID} yet. Join https://discord.gg/UrXF2cfJ7F with that account.`);
      }
      if (lastGood && error.status !== 404) {
        // Keep the last known status through a short outage, but say how old it is.
        note(`Can't reach Discord status. Last updated ${timeAgo(lastGood / 1000)}.`);
        return;
      }
      card.dataset.status = "error";
      $("#discord-status").textContent = "Status unavailable";
      $("#discord-lights").textContent = "";
      skyline?.setStatus("offline");
      list.replaceChildren();
      song = null;
      note("Live status isn't available right now. This will update by itself when it's back.");
    }
  }

  refresh = repeat(load, DISCORD_REFRESH_MS);
  setInterval(tickSong, 1000);
}

/* ============================================================
   Owner sign-in: the ADMIN_KEY secret unlocks all-time stats and deleting notes
   ============================================================ */

const owner = {
  key: store.get("localStorage", "ownerKey") || store.get("sessionStorage", "ownerKey") || "",
  listeners: [],
  headers() { return { Authorization: `Bearer ${this.key}` }; },
  onChange(fn) { this.listeners.push(fn); if (this.key) fn(true); },
  set(key, remember = false) {
    this.key = key;
    store.remove("localStorage", "ownerKey");
    store.remove("sessionStorage", "ownerKey");
    if (key) store.set(remember ? "localStorage" : "sessionStorage", "ownerKey", key);
    this.listeners.forEach((fn) => fn(Boolean(key)));
  },
};

function initOwner() {
  const dialog = $("#owner-dialog"), form = $("#owner-form"), input = $("#owner-key"), error = $("#owner-error");
  const button = $("#owner-button"), submit = form.querySelector("[type=submit]");

  owner.onChange((signedIn) => { button.textContent = signedIn ? "Sign out" : "Owner sign-in"; });
  button.addEventListener("click", () => {
    if (owner.key) return owner.set("");
    form.reset();
    error.textContent = "";
    dialog.showModal();
  });
  $("#owner-cancel").addEventListener("click", () => dialog.close());

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const key = input.value.trim();
    error.textContent = "";
    submit.disabled = true;
    try {
      await getJSON("api/analytics?range=all", { headers: { Authorization: `Bearer ${key}` } });
      owner.set(key, $("#owner-remember").checked);
      input.value = "";
      dialog.close();
    } catch (err) {
      error.textContent = typeof err.data?.error === "string" ? err.data.error : "Couldn't reach the server. Try again in a moment.";
    } finally {
      submit.disabled = false;
    }
  });
}

/* ============================================================
   Notes on the window
   ============================================================ */

/*
  Positions are percentages of the free space on the glass: 0 puts a note flush with the
  left or top edge, 100 flush with the right or bottom. Shifting the note back by the same
  share of its own size keeps it fully on the glass on every screen.
*/
function placeNote(node, x, y) {
  node.style.left = `${x}%`;
  node.style.top = `${y}%`;
  node.style.transform = `translate(${-x}%, ${-y}%)`;
}

function initWall() {
  const board = $("#board"), draft = $("#draft"), grip = $("#grip"), form = $("#note-form"), submit = $("#note-submit"), status = $("#wall-status");
  const message = form.elements.message, author = form.elements.author;
  const position = { x: 50, y: 40 };
  const pinned = new Map();
  let top = 1, loaded = false;

  const clamp = (n) => Math.min(100, Math.max(0, n));
  const say = (text, bad = false) => { status.textContent = text; status.classList.toggle("bad", bad); };

  /* ---- Your own note: write on it, drag it, pin it ---- */

  function moveDraft(x, y) {
    position.x = clamp(x);
    position.y = clamp(y);
    placeNote(draft, position.x, position.y);
  }

  function updateDraft() {
    draft.dataset.color = form.elements.color.value;
    $("#note-count").textContent = `${plural(message.maxLength - message.value.length, "character")} left`;
    message.style.height = "auto";
    message.style.height = `${message.scrollHeight}px`; // the paper grows with the message
  }

  function showDraft(show) {
    draft.hidden = !show;
    submit.textContent = show ? "Pin note" : "Write another note";
    if (show) updateDraft();
  }

  /** Moves the draft so its top-left corner sits at this point on screen. */
  function moveDraftTo(clientX, clientY) {
    const box = board.getBoundingClientRect();
    const freeX = board.clientWidth - draft.offsetWidth, freeY = board.clientHeight - draft.offsetHeight;
    moveDraft(freeX > 0 ? ((clientX - box.left) / freeX) * 100 : 0, freeY > 0 ? ((clientY - box.top) / freeY) * 100 : 0);
  }

  // Pointer events cover mouse, touch and pen. A press that barely moves is a click into the text, anything more is a drag.
  let press = null;
  draft.addEventListener("pointerdown", (e) => {
    if (e.button !== 0 || press) return;
    const field = e.target.closest("textarea, input");
    // Once a field is in use, a mouse can still select text inside it
    if (field && e.pointerType === "mouse" && field === document.activeElement && field.value) return;
    const box = draft.getBoundingClientRect();
    press = { id: e.pointerId, x: e.clientX, y: e.clientY, dx: e.clientX - box.left, dy: e.clientY - box.top, dragging: false };
  });
  addEventListener("pointermove", (e) => {
    if (press?.id !== e.pointerId) return;
    if (!press.dragging) {
      if (Math.hypot(e.clientX - press.x, e.clientY - press.y) < 6) return;
      press.dragging = true;
      draft.classList.add("dragging");
      draft.setPointerCapture(e.pointerId);
      getSelection().removeAllRanges();
    }
    moveDraftTo(e.clientX - press.dx, e.clientY - press.dy);
  });
  const drop = (e) => {
    if (press?.id !== e.pointerId) return;
    press = null;
    draft.classList.remove("dragging");
  };
  addEventListener("pointerup", drop);
  addEventListener("pointercancel", drop);

  grip.addEventListener("keydown", (e) => {
    const move = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
    if (!move) return;
    e.preventDefault();
    const size = e.shiftKey ? 10 : 2;
    moveDraft(position.x + move[0] * size, position.y + move[1] * size);
  });

  // Clicking bare glass brings the note there
  board.addEventListener("click", (e) => {
    if (e.target !== board) return;
    if (draft.hidden) showDraft(true);
    moveDraftTo(e.clientX - draft.offsetWidth / 2, e.clientY - draft.offsetHeight / 2);
  });

  /* ---- Notes everyone can see ---- */

  function addNote(note) {
    const time = el("time", { datetime: new Date(note.created_at * 1000).toISOString() }, timeAgo(note.created_at));
    const node = el("article", { class: "note", "data-color": note.color },
      el("p", { class: "note-text" }, note.message),
      el("p", { class: "note-by" }, el("span", {}, `from ${note.author}`), time));
    node.style.zIndex = ++top;
    placeNote(node, clamp(Number(note.x)), clamp(Number(note.y)));
    node.style.rotate = `${((note.id * 7) % 5) * 0.6 - 1.2}deg`; // nobody tapes paper perfectly straight
    // Bring a covered note to the front
    node.addEventListener("pointerdown", () => { node.style.zIndex = ++top; });
    pinned.set(note.id, { node, time, note });
    if (owner.key) addDeleteButton(note.id);
    board.append(node);
  }

  function addDeleteButton(id) {
    const { node, note } = pinned.get(id);
    if (node.querySelector(".note-delete")) return;
    node.classList.add("deletable");
    node.append(el("button", {
      class: "note-delete", type: "button", "aria-label": `Delete note by ${note.author}`,
      onclick: async () => {
        if (!confirm(`Delete this note by ${note.author}? This can't be undone.`)) return;
        try {
          await getJSON(`api/notes?id=${id}`, { method: "DELETE", headers: owner.headers() });
        } catch (err) {
          if (err.status !== 404) return say(err.data?.error || "Couldn't delete that note.", true);
        }
        node.remove();
        pinned.delete(id);
        say("Note deleted.");
      },
    }, icon("M5 5l14 14M19 5L5 19")));
  }

  owner.onChange((signedIn) => {
    for (const id of pinned.keys()) {
      if (signedIn) { addDeleteButton(id); continue; }
      const { node } = pinned.get(id);
      node.querySelector(".note-delete")?.remove();
      node.classList.remove("deletable");
    }
  });

  async function load() {
    try {
      const { notes } = await getJSON("api/notes");
      const current = new Set(notes.map((n) => n.id));
      const newest = notes.at(-1)?.id ?? 0;
      for (const [id, entry] of pinned) {
        // A note pinned a moment ago can be newer than this reply, so leave it alone
        if (!current.has(id) && id <= newest) { entry.node.remove(); pinned.delete(id); }
      }
      for (const note of notes) {
        const entry = pinned.get(note.id);
        if (entry) entry.time.textContent = timeAgo(note.created_at); else addNote(note);
      }
      if (!loaded && !notes.length) say("The glass is bare. Yours would be the first note.");
      if (!loaded && status.classList.contains("bad")) say("");
      loaded = true;
    } catch (error) {
      console.warn("Note wall:", error.message);
      if (!loaded) say("Notes can't be reached right now. This will retry by itself.", true);
    }
  }

  /* ---- Pinning ---- */

  form.addEventListener("input", updateDraft);
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    if (draft.hidden) {
      showDraft(true);
      say("");
      return message.focus();
    }
    if (!message.value.trim()) {
      say("Write a message first.", true);
      message.focus();
      return;
    }
    submit.disabled = true;
    say("Pinning your note");
    try {
      const { note } = await getJSON("api/notes", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          message: message.value, author: author.value, color: form.elements.color.value,
          x: position.x, y: position.y, website: form.elements.website.value,
        }),
      });
      if (!pinned.has(note.id)) addNote(note);
      message.value = "";
      showDraft(false);
      say("Note pinned.");
    } catch (err) {
      const wait = err.data?.retryAfter;
      if (wait) say(`You're pinning notes too quickly. Try again in ${wait < 90 ? plural(wait, "second") : plural(Math.ceil(wait / 60), "minute")}.`, true);
      else say(err.data?.error && err.status < 500 ? err.data.error : "Couldn't pin your note. It's still here, so try again in a moment.", true);
    } finally {
      submit.disabled = false;
    }
  });

  moveDraft(position.x, position.y);
  updateDraft();
  document.fonts.ready.then(updateDraft);
  repeat(load, NOTES_REFRESH_MS);
}

/* ============================================================
   Visitor stats and the globe
   ============================================================ */

function initVisitors() {
  const list = $("#countries"), empty = $("#countries-empty"), range = $("#range");
  const stage = $("#globe"), label = $("#globe-label"), youLabel = $("#globe-you");
  let mode = "24h", shownRange = null, you = null, labelled = null, counts = new Map();

  // Windows has no flag emoji, so load the small flag font there only
  if (/Windows/i.test(navigator.userAgent)) document.documentElement.classList.add("needs-flags");

  const names = new Intl.DisplayNames(["en"], { type: "region" });
  function countryInfo(code) {
    if (code === "T1") return { flag: "🧅", name: "Tor network" };
    if (!/^[A-Z]{2}$/.test(code) || code === "XX") return { flag: "🌐", name: "Unknown" };
    const flag = String.fromCodePoint(...[...code].map((c) => 0x1f1a5 + c.charCodeAt(0)));
    return { flag, name: names.of(code) || code };
  }

  function showYou(code) {
    if (!code) return;
    const { flag, name } = countryInfo(code);
    you = code;
    globe.setYou(code);
    globe.face(code);
    $("#you-flag").textContent = flag;
    $("#you-name").textContent = name;
    $("#you").hidden = false;
  }

  /* ---- Globe ---- */

  const pin = (node, x, y) => { node.style.transform = `translate(${Math.round(x)}px, ${Math.round(y)}px)`; };
  const globe = Scenery.globe(stage, {
    onFrame({ locate }) {
      const mine = you && locate(you);
      youLabel.hidden = !mine || mine.depth < 0.12 || labelled === you;
      if (!youLabel.hidden) pin(youLabel, mine.x - youLabel.offsetWidth / 2, mine.y - 36);
      const at = labelled && locate(labelled);
      label.hidden = !at || at.depth < 0.05;
      if (!label.hidden) {
        const half = label.offsetWidth / 2;
        pin(label, Math.min(stage.clientWidth - half * 2, Math.max(0, at.x - half)), Math.max(0, at.y - label.offsetHeight - 16));
      }
    },
  });

  function showLabel(code) {
    if (labelled === code) return;
    labelled = code;
    for (const row of list.querySelectorAll(".country")) row.setAttribute("aria-current", String(row.dataset.country === code));
    if (code) {
      const { flag, name } = countryInfo(code);
      const visits = counts.get(code);
      label.replaceChildren(el("span", { class: "flag" }, flag), ` ${name}: ${visits ? plural(visits, "visit") : "no visits yet"}`);
    }
    globe.setYou(you); // redraws, which also places the label
  }

  let grab = null;
  const spot = (e) => { const box = stage.getBoundingClientRect(); return globe.pick(e.clientX - box.left, e.clientY - box.top); };
  stage.addEventListener("pointerdown", (e) => {
    if (e.button !== 0) return;
    grab = { x: e.clientX, y: e.clientY, time: e.timeStamp, moved: 0 };
    stage.setPointerCapture(e.pointerId);
    stage.classList.add("grabbed");
    globe.grab();
  });
  stage.addEventListener("pointermove", (e) => {
    if (!grab) {
      if (e.pointerType === "mouse") { globe.hold(3); showLabel(spot(e)); }
      return;
    }
    const dx = e.clientX - grab.x, dy = e.clientY - grab.y;
    globe.turn(dx, dy, (e.timeStamp - grab.time) / 1000);
    Object.assign(grab, { x: e.clientX, y: e.clientY, time: e.timeStamp, moved: grab.moved + Math.hypot(dx, dy) });
    if (grab.moved > 6) showLabel(null);
  });
  const letGo = (e) => {
    if (!grab) return;
    globe.release(e.timeStamp - grab.time > 80);
    if (e.type === "pointerup" && grab.moved <= 6) showLabel(spot(e));
    grab = null;
    stage.classList.remove("grabbed");
  };
  stage.addEventListener("pointerup", letGo);
  stage.addEventListener("pointercancel", letGo);
  stage.addEventListener("pointerleave", (e) => { if (!grab && e.pointerType === "mouse") showLabel(null); });

  getJSON("globe.json").then(globe.setMap).then(() => { if (you) globe.face(you); }, (error) => console.warn("Globe map:", error.message));

  /* ---- List and numbers ---- */

  function showCountries(countries) {
    const most = countries[0]?.visits || 1;
    counts = new Map(countries.map((row) => [row.country, row.visits]));
    globe.setVisits(countries);
    list.replaceChildren(...countries.map(({ country, visits }) => {
      const { flag, name } = countryInfo(country);
      const fill = el("span", { class: "fill" });
      fill.style.width = `${(visits / most) * 100}%`;
      const row = el(globe.has(country) ? "button" : "div", {
        class: "country", type: globe.has(country) ? "button" : null, "data-country": country, "aria-current": String(country === labelled),
        onclick: () => { globe.face(country); showLabel(country); },
      },
        el("span", { class: "flag", "aria-hidden": "true" }, flag),
        el("span", {}, name),
        el("span", { class: "visits" }, formatNumber(visits), el("span", { class: "sr-only" }, visits === 1 ? " visit" : " visits")),
        el("span", { class: "track", "aria-hidden": "true" }, fill));
      return el("li", {}, row);
    }));
    empty.hidden = countries.length > 0;
    if (!countries.length) empty.textContent = "No visits yet.";
  }

  /** Owner chart: one column per day, or per month once there are more than 60 days. */
  function showHistory(days) {
    $("#history").hidden = !days?.length;
    if (!days?.length) return;
    const counts = new Map(days.map((d) => [d.day, d.visits]));
    const first = new Date(`${days[0].day}T00:00:00Z`);
    const today = new Date(new Date().toISOString().slice(0, 10) + "T00:00:00Z");
    const byMonth = (today - first) / 86_400_000 > 60;
    const columns = [];
    if (byMonth) {
      for (let d = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth(), 1)); d <= today; d.setUTCMonth(d.getUTCMonth() + 1)) {
        const key = d.toISOString().slice(0, 7);
        const visits = days.reduce((sum, row) => sum + (row.day.startsWith(key) ? row.visits : 0), 0);
        columns.push({ label: d.toLocaleDateString(LOCALE, { month: "short", year: "numeric", timeZone: "UTC" }), visits });
      }
    } else {
      for (let d = new Date(first); d <= today; d.setUTCDate(d.getUTCDate() + 1)) {
        columns.push({ label: d.toLocaleDateString(LOCALE, { day: "numeric", month: "short", timeZone: "UTC" }), visits: counts.get(d.toISOString().slice(0, 10)) || 0 });
      }
    }
    const peak = columns.reduce((best, c) => (c.visits > best.visits ? c : best));
    const most = Math.max(1, peak.visits);
    $("#history-peak").textContent = `Busiest ${byMonth ? "month" : "day"}: ${peak.label}, ${plural(peak.visits, "visit")}`;
    $("#plot").style.maxWidth = `${columns.length * 30}px`;
    $("#history-title").textContent = byMonth ? "Visits per month" : "Visits per day";
    $("#columns").replaceChildren(...columns.map(({ label, visits }) => {
      const bar = el("i", { "aria-hidden": "true" });
      bar.style.height = `${(visits / most) * 100}%`;
      return el("li", {}, bar, el("span", { class: "tip" }, `${label}: ${plural(visits, "visit")}`));
    }));
    // With only a few columns there's no room for a label at each end, so use one
    const startLabel = columns[0].label, endLabel = columns.at(-1).label, narrow = columns.length < 8;
    $("#axis-start").textContent = narrow && startLabel !== endLabel ? `${startLabel} to ${endLabel}` : startLabel;
    $("#axis-end").textContent = narrow ? "" : endLabel;
  }

  function show(data) {
    shownRange = data.range;
    const places = data.countries.filter(({ country }) => country !== "XX" && country !== "T1").length;
    $("#visit-total").textContent = formatNumber(data.total);
    $("#visit-label").textContent = `${data.total === 1 ? "visit" : "visits"} ${data.range === "all"
      ? `since ${data.days.length ? new Date(`${data.days[0].day}T00:00:00Z`).toLocaleDateString(LOCALE, { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }) : "launch"}, from ${places === 1 ? "1 country" : `${places} countries`}`
      : "in the last 24 hours"}`;
    showCountries(data.countries);
    showHistory(data.days);
  }

  async function lookUpCountry() {
    // Used when the API can't tell us, for example while previewing without Cloudflare
    try { showYou((await getJSON("https://api.country.is/")).country); } catch { /* the badge stays hidden */ }
  }

  let firstLoad = true;
  async function load() {
    const asked = mode;
    try {
      if (asked === "all") {
        const data = await getJSON("api/analytics?range=all", { headers: owner.headers() });
        if (mode === asked) show(data);
        return;
      }
      // Counting happens on the server. This only decides whether a page load is a new visit.
      const counted = Date.now() - Number(store.get("localStorage", "lastVisit") || 0) < VISIT_WINDOW_MS;
      const isNewVisit = firstLoad && !counted;
      const data = await getJSON(isNewVisit ? "api/analytics" : "api/analytics?peek=1");
      if (isNewVisit) store.set("localStorage", "lastVisit", String(Date.now()));
      if (firstLoad) { if (data.country) showYou(data.country); else lookUpCountry(); }
      firstLoad = false;
      if (mode === asked) show(data);
    } catch (error) {
      if (asked === "all" && error.status === 401) { owner.set(""); return; } // the key was changed
      console.warn("Visitor stats:", error.message);
      if ($("#you").hidden) { if (error.data?.country) showYou(error.data.country); else lookUpCountry(); }
      if (shownRange !== asked && mode === asked) {
        empty.textContent = "Visitor stats can't be reached right now.";
        empty.hidden = false;
        list.replaceChildren();
        globe.setVisits([]);
        $("#visit-total").textContent = "–";
      }
    }
  }
  const refresh = repeat(load, STATS_REFRESH_MS);

  function setMode(next) {
    mode = next;
    for (const button of range.children) button.setAttribute("aria-pressed", String(button.dataset.range === mode));
    refresh();
  }
  range.addEventListener("click", (e) => {
    const next = e.target.closest("[data-range]")?.dataset.range;
    if (next && next !== mode) setMode(next);
  });
  owner.onChange((signedIn) => {
    range.hidden = !signedIn;
    if (signedIn && mode !== "all") setMode("all");
    if (!signedIn && mode === "all") setMode("24h");
  });
}

/* ============================================================
   Start. Each part runs on its own, so one failing can't take down the rest.
   ============================================================ */

for (const start of [initWeather, initDiscord, initOwner, initWall, initVisitors]) {
  try {
    Promise.resolve(start()).catch(console.error);
  } catch (error) {
    console.error(error);
  }
}
