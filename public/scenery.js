"use strict";

/*
  Everything that is drawn rather than typed: the rain, the skyline made from your name,
  the wet window behind the notes, and the visitor globe. All plain canvas, no libraries.
  Colors here match the ones at the top of styles.css.
*/

const Scenery = (() => {
  const GROUND = "#0e0c14";
  const LAMP = [255, 200, 120];
  const random = (a, b) => a + Math.random() * (b - a);
  const clamp = (n, low, high) => Math.min(high, Math.max(low, n));
  const TAU = Math.PI * 2;

  /** Repeatable "random" numbers, so the skyline looks the same after every resize. */
  function seeded(seed) {
    return () => {
      seed = (seed + 0x6d2b79f5) | 0;
      let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function makeCanvas(width, height) {
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(width));
    canvas.height = Math.max(1, Math.round(height));
    return canvas;
  }

  /* ---------- Shared clock ---------- */

  // Weather runs unless the visitor pressed "Stop the rain" or their device asks for less motion.
  let raining = true;
  const scenes = [];

  /**
   * Connects a canvas to the clock. It only draws while on screen, and when the rain is
   * stopped it draws a single still frame instead.
   */
  function scene(canvas, { resize, draw, maxRatio = 2, always = false }) {
    const ctx = canvas.getContext("2d");
    const state = { width: 0, height: 0, visible: false, frame: 0, before: 0 };

    function loop(now) {
      state.frame = 0;
      const dt = Math.min(0.05, (now - state.before) / 1000);
      state.before = now;
      const more = draw(ctx, dt, now / 1000);
      if ((raining || (always && more)) && state.visible && !document.hidden) state.frame = requestAnimationFrame(loop);
    }
    function wake() {
      if (state.frame || !state.width || !state.visible || document.hidden) return;
      state.before = performance.now();
      state.frame = requestAnimationFrame(loop);
    }
    function measure() {
      const width = canvas.clientWidth, height = canvas.clientHeight;
      if (!width || !height) return;
      const ratio = Math.min(devicePixelRatio || 1, maxRatio);
      state.width = width;
      state.height = height;
      canvas.width = Math.round(width * ratio);
      canvas.height = Math.round(height * ratio);
      ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
      resize(width, height);
      draw(ctx, 0, performance.now() / 1000);
      wake();
    }

    new ResizeObserver(measure).observe(canvas);
    new IntersectionObserver(([entry]) => { state.visible = entry.isIntersecting; wake(); }, { rootMargin: "80px" }).observe(canvas);
    document.addEventListener("visibilitychange", wake);
    const handle = { wake, measure };
    scenes.push(handle);
    return handle;
  }

  function setRain(on) {
    raining = on;
    scenes.forEach((s) => s.wake());
  }

  /* ---------- Rain ---------- */

  const WIND = -0.13; // sideways drift per unit of fall

  function makeRain(count, { speed, length, width, alpha }) {
    return { speed, length, width, alpha, drops: Array.from({ length: Math.round(count) }, () => ({ x: Math.random(), y: Math.random(), v: random(0.8, 1.2), solid: Math.random() < 0.7 })) };
  }

  /** Moves one layer of rain and draws it as a single path. onFall can catch a drop when it lands. */
  function drawRain(ctx, layer, width, height, dt, onFall) {
    const spread = width - WIND * height;
    ctx.beginPath();
    for (const drop of layer.drops) {
      drop.y += (layer.speed * drop.v * dt) / height;
      let x = drop.x * spread + WIND * drop.y * height;
      let y = drop.y * height;
      if (y - layer.length > height || (onFall && onFall(drop, x, y))) {
        drop.x = Math.random();
        drop.y = -random(0, 0.25);
        drop.solid = Math.random() < 0.7;
        continue;
      }
      ctx.moveTo(x, y);
      ctx.lineTo(x - WIND * layer.length, y - layer.length);
    }
    ctx.strokeStyle = `rgba(214, 208, 232, ${layer.alpha})`;
    ctx.lineWidth = layer.width;
    ctx.stroke();
  }

  /** Faint rain behind the whole page. */
  function pageRain(canvas) {
    let width, height, layer, lastScroll = scrollY;
    scene(canvas, {
      maxRatio: 1.5,
      resize(w, h) {
        width = w; height = h;
        layer = makeRain(w / 9, { speed: 820, length: 24, width: 1, alpha: 0.15 });
      },
      draw(ctx, dt) {
        ctx.clearRect(0, 0, width, height);
        if (!raining) return;
        // Scrolling moves past the rain, so it seems to hang in the air rather than on the screen
        const moved = (scrollY - lastScroll) * 0.35;
        lastScroll = scrollY;
        for (const drop of layer.drops) drop.y -= moved / height;
        drawRain(ctx, layer, width, height, dt);
      },
    });
  }

  /* ---------- Clouds: soft noise that tiles sideways ---------- */

  function cloudTile(seed) {
    const w = 256, h = 96, next = seeded(seed), canvas = makeCanvas(w, h), ctx = canvas.getContext("2d");
    const image = ctx.createImageData(w, h);
    const layers = [4, 8, 16, 32].map((cells, i) => ({ cells, rows: Math.ceil(cells * 0.75) + 1, amount: 0.5 ** i, grid: Array.from({ length: cells * (Math.ceil(cells * 0.75) + 2) }, next) }));
    const smooth = (t) => t * t * (3 - 2 * t);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        let value = 0;
        for (const { cells, rows, amount, grid } of layers) {
          const gx = (x / w) * cells, gy = (y / h) * (rows - 1), ix = gx | 0, iy = gy | 0, fx = smooth(gx - ix), fy = smooth(gy - iy);
          const at = (cx, cy) => grid[cy * cells + (cx % cells)];
          value += amount * ((at(ix, iy) * (1 - fx) + at(ix + 1, iy) * fx) * (1 - fy) + (at(ix, iy + 1) * (1 - fx) + at(ix + 1, iy + 1) * fx) * fy);
        }
        const thick = clamp((value / 1.875 - 0.36) * 3.4, 0, 1);
        const fade = clamp((1 - y / h) * 1.5, 0, 1);
        const i = (y * w + x) * 4;
        image.data[i] = 20; image.data[i + 1] = 17; image.data[i + 2] = 28;
        image.data[i + 3] = 255 * thick * fade * 0.92;
      }
    }
    ctx.putImageData(image, 0, 0);
    return canvas;
  }

  /* ---------- Hero: your name as a skyline ---------- */

  // How many windows are lit, and how, for each Discord status
  const LIGHTS = {
    online:  { share: 0.16, color: "255, 200, 120", alpha: 0.95 },
    idle:    { share: 0.05, color: "240, 183, 110", alpha: 0.6 },
    dnd:     { share: 0.09, color: "226, 98, 88",   alpha: 0.8 },
    offline: { share: 0,    color: "240, 183, 110", alpha: 0 },
  };

  function skyline(canvas, heading) {
    const name = heading.textContent.trim().toUpperCase();
    const clouds = [cloudTile(7), cloudTile(23)];
    let width, height, backdrop, letters, roof, windows = [], layers = [], splashes = [];
    let lights = LIGHTS.offline, since = 0, flash = null, nextFlash = random(9, 20), clock = 0;

    function drawBackdrop() {
      backdrop = makeCanvas(width, height);
      const ctx = backdrop.getContext("2d"), next = seeded(11);
      const sky = ctx.createLinearGradient(0, 0, 0, height);
      sky.addColorStop(0, "#1c1826");
      sky.addColorStop(0.35, "#423b55");
      sky.addColorStop(0.7, "#746c8c");
      sky.addColorStop(1, "#8a82a0");
      ctx.fillStyle = sky;
      ctx.fillRect(0, 0, width, height);
      // Two rows of distant buildings, each closer one a little darker
      for (const [color, low, high, size] of [["rgba(104, 97, 128, 0.75)", 0.3, 0.56, 46], ["rgba(84, 77, 106, 0.7)", 0.16, 0.4, 62]]) {
        ctx.fillStyle = color;
        for (let x = -20; x < width; ) {
          const w = size * (0.6 + next() * 1.2), h = height * (low + next() * (high - low));
          ctx.fillRect(x, height - h, w, h);
          if (next() > 0.75) ctx.fillRect(x + w * 0.45, height - h - 22, 2, 22);
          x += w + (next() > 0.6 ? next() * 26 : 0);
        }
      }
    }

    /** Draws the letters on their own layer: at 1x to measure, and at screen resolution to show. */
    function drawLetters(scale) {
      const layer = makeCanvas(width * scale, height * scale);
      const ctx = layer.getContext("2d", { willReadFrequently: scale === 1 }), next = seeded(name.length * 31 + name.charCodeAt(0));
      ctx.scale(scale, scale);
      const side = Math.max(16, width * 0.028), room = width - side * 2;
      const words = name.split(/\s+/);
      const rows = width < 640 && words.length > 1 ? words : [name]; // on phones each word gets its own row
      const font = (size) => `900 ${size}px "Big Shoulders", Impact, "Arial Narrow", sans-serif`;
      const rowHeight = (height * 0.66) / (rows.length === 1 ? 1 : rows.length * 0.92);

      rows.forEach((row, index) => {
        ctx.font = font(100);
        const size = Math.min((room / ctx.measureText(row).width) * 100, rowHeight * 1.5);
        ctx.font = font(size);
        const cap = ctx.measureText("H").actualBoundingBoxAscent;
        const stretch = clamp(rowHeight / cap, 1, rows.length === 1 ? 1.75 : 1.35);
        const ground = height - (rows.length - 1 - index) * cap * stretch * 0.98;
        const back = index < rows.length - 1;
        let x = side;
        for (const letter of row) {
          // Buildings are never all the same height
          const tall = stretch * (0.8 + next() * 0.2);
          ctx.setTransform(scale, 0, 0, tall * scale, x * scale, (ground + 2) * scale);
          ctx.fillStyle = back ? "#241f31" : GROUND;
          ctx.fillText(letter, 0, 0);
          x += ctx.measureText(letter).width;
        }
        ctx.setTransform(scale, 0, 0, scale, 0, 0);
        if (back) {
          // Mist between the rows
          const mist = ctx.createLinearGradient(0, ground - cap * 0.35, 0, ground);
          mist.addColorStop(0, "rgba(116, 108, 140, 0)");
          mist.addColorStop(1, "rgba(116, 108, 140, 0.55)");
          ctx.globalCompositeOperation = "source-atop";
          ctx.fillStyle = mist;
          ctx.fillRect(0, 0, width, ground + cap * 0.1); // rounded letters dip a little below the line
          ctx.globalCompositeOperation = "source-over";
        }
      });

      return { layer, ctx, next };
    }

    /** Finds the roofs, so rain can land on them, and every spot where a window fits. */
    function survey() {
      const { layer, ctx, next } = drawLetters(1);
      const w = layer.width, h = layer.height, pixels = ctx.getImageData(0, 0, w, h).data;
      const filled = (x, y) => x >= 0 && y >= 0 && x < w && y < h && pixels[(y * w + x) * 4 + 3] > 200;
      roof = new Float32Array(w).fill(Infinity);
      for (let x = 0; x < w; x++) for (let y = 0; y < h; y++) if (filled(x, y)) { roof[x] = y; break; }

      // Show the sharp version, with a wet edge along the roofs
      const sharp = drawLetters(Math.min(devicePixelRatio || 1, 2));
      letters = sharp.layer;
      sharp.ctx.beginPath();
      for (let x = 1; x < w; x++) if (Math.abs(roof[x] - roof[x - 1]) < 4) { sharp.ctx.moveTo(x - 1, roof[x - 1] + 0.5); sharp.ctx.lineTo(x, roof[x] + 0.5); }
      sharp.ctx.strokeStyle = "rgba(222, 216, 240, 0.5)";
      sharp.ctx.lineWidth = 1.5;
      sharp.ctx.stroke();

      // Possible windows: a grid of small panes that fit wholly inside a letter
      const pane = clamp(width / 300, 2.4, 4.4), stepX = pane * 2.7, stepY = pane * 3.6;
      windows = [];
      for (let y = 10; y < h - stepY; y += stepY) {
        for (let x = 4; x < w - 4; x += stepX) {
          const fits = [[-2, -3], [pane + 2, -3], [-2, pane * 1.7 + 3], [pane + 2, pane * 1.7 + 3], [pane / 2, pane]].every(([dx, dy]) => filled(Math.round(x + dx), Math.round(y + dy)));
          if (fits) windows.push({ x, y, w: pane, h: pane * 1.7, order: next(), glow: 0.7 + next() * 0.3, on: 0 });
        }
      }
      windows.sort((a, b) => a.order - b.order);
    }

    function drawWindows(ctx, dt) {
      const lit = Math.round(windows.length * lights.share);
      since += dt;
      windows.forEach((pane, i) => {
        const target = i < lit ? 1 : 0;
        // Lights come on one after another
        if (pane.on !== target) pane.on = !dt ? target : since < i * 0.045 ? pane.on : clamp(pane.on + Math.sign(target - pane.on) * dt * 5, 0, 1);
        if (!pane.on) return;
        ctx.fillStyle = `rgba(${lights.color}, ${pane.on * pane.glow * (lights.alpha || 0.6)})`;
        ctx.fillRect(pane.x, pane.y, pane.w, pane.h);
      });
    }

    function splash(x, y) {
      for (let i = 0; i < 3; i++) splashes.push({ x, y, vx: random(-46, 46), vy: random(-95, -35), age: 0 });
    }

    function drawSplashes(ctx, dt) {
      ctx.fillStyle = "rgba(226, 221, 242, 0.75)";
      splashes = splashes.filter((s) => (s.age += dt) < 0.34);
      for (const s of splashes) {
        s.vy += 420 * dt;
        s.x += s.vx * dt;
        s.y += s.vy * dt;
        ctx.fillRect(s.x, s.y, 1.5, 1.5);
      }
    }

    /** Now and then, slow sheet lightning far behind the clouds. One soft swell, never a strobe. */
    function drawLightning(ctx, dt) {
      clock += dt;
      if (!flash && clock > nextFlash) flash = { x: random(0.15, 0.85) * width, age: 0 };
      if (!flash) return;
      flash.age += dt;
      const level = Math.sin(Math.min(1, flash.age / 1.3) * Math.PI) ** 2 * 0.34;
      const glow = ctx.createRadialGradient(flash.x, height * 0.2, 0, flash.x, height * 0.2, width * 0.4);
      glow.addColorStop(0, `rgba(205, 196, 240, ${level})`);
      glow.addColorStop(1, "rgba(205, 196, 240, 0)");
      ctx.fillStyle = glow;
      ctx.fillRect(0, 0, width, height);
      if (flash.age > 1.3) { flash = null; nextFlash = clock + random(18, 40); }
    }

    const handle = scene(canvas, {
      resize(w, h) {
        width = w; height = h;
        drawBackdrop();
        survey();
        layers = [
          makeRain(w / 7, { speed: 620, length: 13, width: 1, alpha: 0.2 }),
          makeRain(w / 11, { speed: 860, length: 24, width: 1, alpha: 0.3 }),
          makeRain(w / 13, { speed: 1120, length: 38, width: 1.4, alpha: 0.42 }),
        ];
        splashes = [];
      },
      draw(ctx, dt, time) {
        ctx.drawImage(backdrop, 0, 0, width, height);
        if (raining) drawLightning(ctx, dt);
        clouds.forEach((tile, i) => {
          const w = Math.max(width, 900) * (1.25 + i * 0.5), h = height * (0.62 - i * 0.12);
          const x = -((time * (7 + i * 6) + i * 300) % w);
          for (let at = x; at < width; at += w) ctx.drawImage(tile, at, 0, w + 1, h);
        });
        if (raining) drawRain(ctx, layers[0], width, height, dt);
        ctx.drawImage(letters, 0, 0, width, height);
        drawWindows(ctx, dt);
        if (!raining) return;
        drawRain(ctx, layers[1], width, height, dt, (drop, x, y) => drop.solid && y > roof[Math.round(x)]);
        drawRain(ctx, layers[2], width, height, dt, (drop, x, y) => {
          const top = Math.min(roof[Math.round(x)] ?? Infinity, height - 3);
          if (!drop.solid || y < top || y > top + 60) return y > height;
          splash(x, top);
          return true;
        });
        drawSplashes(ctx, dt);
      },
    });

    document.fonts.load('900 100px "Big Shoulders"', name).then(handle.measure, () => {});
    heading.classList.add("drawn"); // the real heading stays for screen readers and search
    return {
      setStatus(status) {
        const next = LIGHTS[status] || LIGHTS.offline;
        if (next === lights) return;
        lights = next;
        since = 0;
        if (!raining) handle.measure(); // no clock running, so redraw once
      },
    };
  }

  /* ---------- Notes: rain running down a window at night ---------- */

  function glass(canvas) {
    let width, height, view, beads, runners = [], settle = 0;

    // A bead of water: dark at the top, bright at the bottom, because it flips the light behind it
    const bead = (() => {
      const size = 48, sprite = makeCanvas(size, size), ctx = sprite.getContext("2d"), r = size / 2;
      const body = ctx.createLinearGradient(0, 0, 0, size);
      body.addColorStop(0, "rgba(10, 8, 16, 0.6)");
      body.addColorStop(0.55, "rgba(120, 112, 150, 0.28)");
      body.addColorStop(1, "rgba(226, 220, 244, 0.72)");
      ctx.fillStyle = body;
      ctx.beginPath();
      ctx.ellipse(r, r, r * 0.8, r * 0.95, 0, 0, TAU);
      ctx.fill();
      ctx.fillStyle = "rgba(255, 252, 255, 0.75)";
      ctx.beginPath();
      ctx.ellipse(r * 0.72, r * 0.6, r * 0.14, r * 0.2, 0.5, 0, TAU);
      ctx.fill();
      return sprite;
    })();
    const drop = (ctx, x, y, r) => ctx.drawImage(bead, x - r, y - r, r * 2, r * 2.1);
    const newRunner = (y) => ({ x: random(0, width), y, r: random(3, 5.5), speed: 0, target: random(20, 160), wait: random(0, 2.5), sway: random(0, TAU) });

    function drawView() {
      // Out-of-focus street lights, drawn small and scaled up so they blur
      view = makeCanvas(width / 3, height / 3);
      const ctx = view.getContext("2d"), next = seeded(5), w = view.width, h = view.height;
      const night = ctx.createLinearGradient(0, 0, 0, h);
      night.addColorStop(0, "#1b1726");
      night.addColorStop(0.6, "#2f2940");
      night.addColorStop(1, "#1a1623");
      ctx.fillStyle = night;
      ctx.fillRect(0, 0, w, h);
      const lamps = ["143, 127, 192", "143, 127, 192", "120, 134, 176", "240, 183, 110", "170, 110, 120"];
      for (let i = 0; i < 34; i++) {
        const x = next() * w, y = h * (0.42 + next() * 0.5), r = 5 + next() * 17, color = lamps[(next() * lamps.length) | 0], alpha = 0.07 + next() * 0.16;
        const spot = ctx.createRadialGradient(x, y, 0, x, y, r);
        spot.addColorStop(0, `rgba(${color}, ${alpha})`);
        spot.addColorStop(0.8, `rgba(${color}, ${alpha * 0.8})`);
        spot.addColorStop(1, `rgba(${color}, 0)`);
        ctx.fillStyle = spot;
        ctx.fillRect(x - r, y - r, r * 2, r * 2);
      }
    }

    scene(canvas, {
      maxRatio: 1.5,
      resize(w, h) {
        width = w; height = h;
        drawView();
        beads = makeCanvas(w, h);
        const ctx = beads.getContext("2d");
        for (let i = 0; i < (w * h) / 520; i++) drop(ctx, random(0, w), random(0, h), random(0.7, 2.6));
        runners = Array.from({ length: Math.round(w / 70) }, () => newRunner(random(-40, h)));
      },
      draw(ctx, dt) {
        ctx.drawImage(view, 0, 0, width, height);
        const wet = beads.getContext("2d");
        if (raining && dt) {
          // New drizzle settles while old drizzle slowly dries
          settle += dt;
          if (settle > 0.5) {
            settle = 0;
            wet.globalCompositeOperation = "destination-out";
            wet.fillStyle = "rgba(0, 0, 0, 0.018)";
            wet.fillRect(0, 0, width, height);
            wet.globalCompositeOperation = "source-over";
            for (let i = 0; i < (width * height) / 26000; i++) drop(wet, random(0, width), random(0, height), random(0.7, 2.6));
          }
          for (const run of runners) {
            // Drops stick, let go, then stick again
            run.wait -= dt;
            if (run.wait < 0) { run.target = Math.random() < 0.4 ? random(0, 12) : random(60, 240); run.wait = random(0.3, 1.8); }
            run.speed += (run.target - run.speed) * Math.min(1, dt * 4);
            const y = run.y + run.speed * dt, x = run.x + Math.sin(y * 0.035 + run.sway) * run.speed * dt * 0.12;
            wet.globalCompositeOperation = "destination-out";
            wet.lineWidth = run.r * 1.7;
            wet.lineCap = "round";
            wet.beginPath(); wet.moveTo(run.x, run.y); wet.lineTo(x, y); wet.stroke();
            wet.globalCompositeOperation = "source-over";
            if (Math.random() < run.speed * dt * 0.05) drop(wet, x + random(-1, 1), y - run.r * 2.4, random(0.8, 1.7));
            run.x = x; run.y = y;
            if (y > height + 12) Object.assign(run, newRunner(-12));
          }
        }
        ctx.drawImage(beads, 0, 0, width, height);
        for (const run of runners) drop(ctx, run.x, run.y, run.r);
      },
    });
  }

  /* ---------- Visitors: a globe lit by where people came from ---------- */

  function globe(canvas, { onFrame }) {
    const RADIANS = Math.PI / 180;
    let width, height, radius, cx, cy;
    let count = 0, X, Y, Z, place, codes = [], centers = {};
    let visits = new Map(), most = 1, you = null;
    let lon = -20, lat = 22, spin = 0, aim = null, resumeAt = 0, dragging = false;

    const glow = (() => {
      const sprite = makeCanvas(64, 64), ctx = sprite.getContext("2d"), g = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
      g.addColorStop(0, `rgba(${LAMP}, 0.85)`);
      g.addColorStop(0.25, `rgba(${LAMP}, 0.32)`);
      g.addColorStop(1, `rgba(${LAMP}, 0)`);
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, 64, 64);
      return sprite;
    })();

    /** Unpacks globe.json. Dots sit in rows from north to south, evenly spaced along each row. */
    function setMap(map) {
      codes = map.codes.split(" ");
      centers = map.centers;
      const tags = [];
      for (const run of map.dots.split(" ")) {
        const [code, repeat] = run.split("*").map((part) => parseInt(part, 36));
        for (let i = 0; i < (repeat || 1); i++) tags.push(code);
      }
      const x = [], y = [], z = [], tagged = [];
      let index = 0;
      for (let row = 0; index < tags.length; row++) {
        const phi = (90 - map.step / 2 - row * map.step) * RADIANS;
        const along = Math.max(1, Math.round((360 * Math.cos(phi)) / map.step));
        for (let i = 0; i < along; i++, index++) {
          if (!tags[index]) continue; // sea
          const lambda = (-180 + ((i + 0.5) * 360) / along) * RADIANS;
          x.push(Math.cos(phi) * Math.cos(lambda));
          y.push(Math.cos(phi) * Math.sin(lambda));
          z.push(Math.sin(phi));
          tagged.push(tags[index]);
        }
      }
      [X, Y, Z, place, count] = [Float32Array.from(x), Float32Array.from(y), Float32Array.from(z), Uint16Array.from(tagged), x.length];
      handle.wake();
    }

    function view() {
      const a = lon * RADIANS, b = lat * RADIANS;
      return { c: Math.cos(a), s: Math.sin(a), cb: Math.cos(b), sb: Math.sin(b) };
    }
    function project(x, y, z, v) {
      const forward = x * v.c + y * v.s, side = y * v.c - x * v.s;
      return { x: cx + side * radius, y: cy - (v.cb * z - v.sb * forward) * radius, depth: v.sb * z + v.cb * forward };
    }
    /** Where a country's center is on screen right now, or null when it has no known center. */
    function locate(code, v = view()) {
      const center = centers[code];
      if (!center) return null;
      const phi = center[0] * RADIANS, lambda = center[1] * RADIANS;
      return project(Math.cos(phi) * Math.cos(lambda), Math.cos(phi) * Math.sin(lambda), Math.sin(phi), v);
    }

    /** Which country is under this point on the canvas? */
    function pick(px, py) {
      const dx = (px - cx) / radius, dy = (cy - py) / radius, flat = dx * dx + dy * dy;
      if (flat > 1 || !count) return null;
      const v = view(), depth = Math.sqrt(1 - flat);
      const forward = v.cb * depth - v.sb * dy, z = v.sb * depth + v.cb * dy;
      const x = forward * v.c - dx * v.s, y = forward * v.s + dx * v.c;
      let best = Math.cos(1.9 * RADIANS), found = null;
      for (let i = 0; i < count; i++) {
        const near = X[i] * x + Y[i] * y + Z[i] * z;
        if (near > best) { best = near; found = codes[place[i]]; }
      }
      // Lit places too small to have a dot of their own
      for (const code of visits.keys()) {
        const at = locate(code, v);
        if (at && at.depth > 0 && Math.hypot(at.x - px, at.y - py) < 9) found = code;
      }
      return found === "??" ? null : found;
    }

    function drawGlobe(ctx, dt, time) {
      let moving = dragging;
      if (aim) {
        const turn = ((aim.lon - lon + 540) % 360) - 180, ease = dt ? 1 - Math.exp(-3.2 * dt) : 1;
        lon += turn * ease;
        lat += (aim.lat - lat) * ease;
        moving = true;
        if (Math.abs(turn) < 0.05 && Math.abs(aim.lat - lat) < 0.05) aim = null;
      } else if (!dragging) {
        if (Math.abs(spin) > 0.5) { lon += spin * dt; spin *= Math.exp(-2.4 * dt); moving = true; }
        else if (raining && time > resumeAt) lon += 3.2 * dt;
      }
      lon = ((lon + 540) % 360) - 180;

      ctx.clearRect(0, 0, width, height);
      // Haze around the edge, then the dark sphere
      const haze = ctx.createRadialGradient(cx, cy, radius * 0.96, cx, cy, radius * 1.16);
      haze.addColorStop(0, "rgba(143, 127, 192, 0.42)");
      haze.addColorStop(0.35, "rgba(143, 127, 192, 0.13)");
      haze.addColorStop(1, "rgba(143, 127, 192, 0)");
      ctx.fillStyle = haze;
      ctx.beginPath(); ctx.arc(cx, cy, radius * 1.16, 0, TAU); ctx.fill();
      const body = ctx.createRadialGradient(cx - radius * 0.45, cy - radius * 0.55, radius * 0.1, cx, cy, radius);
      body.addColorStop(0, "#332c47");
      body.addColorStop(0.55, "#1b1727");
      body.addColorStop(1, "#110e19");
      ctx.fillStyle = body;
      ctx.beginPath(); ctx.arc(cx, cy, radius, 0, TAU); ctx.fill();
      if (!count) return moving;

      const v = view(), base = radius * 0.0105;
      const dark = [new Path2D(), new Path2D(), new Path2D()], lit = [];
      const brightness = codes.map((code) => (visits.has(code) ? 0.35 + 0.65 * (Math.log1p(visits.get(code)) / Math.log1p(most)) : 0));
      for (let i = 0; i < count; i++) {
        const forward = X[i] * v.c + Y[i] * v.s, depth = v.sb * Z[i] + v.cb * forward;
        if (depth < 0.03) continue;
        const px = cx + (Y[i] * v.c - X[i] * v.s) * radius, py = cy - (v.cb * Z[i] - v.sb * forward) * radius;
        const r = base * (0.45 + 0.55 * depth);
        const level = brightness[place[i]];
        if (level) lit.push(px, py, r, level * (0.35 + 0.65 * depth));
        else dark[depth < 0.35 ? 0 : depth < 0.7 ? 1 : 2].rect(px - r, py - r, r * 2, r * 2);
      }
      dark.forEach((path, i) => { ctx.fillStyle = `rgba(150, 140, 182, ${[0.2, 0.36, 0.5][i]})`; ctx.fill(path); });
      for (let i = 0; i < lit.length; i += 4) {
        const r = lit[i + 2] * 1.18;
        ctx.fillStyle = `rgba(${LAMP}, ${lit[i + 3]})`;
        ctx.fillRect(lit[i] - r, lit[i + 1] - r, r * 2, r * 2);
      }

      ctx.globalCompositeOperation = "lighter";
      for (const [code, n] of visits) {
        const at = locate(code, v);
        if (!at || at.depth < 0.05) continue;
        const r = radius * (0.055 + 0.15 * Math.sqrt(n / most));
        ctx.globalAlpha = Math.min(1, at.depth * 1.6) * 0.8;
        ctx.drawImage(glow, at.x - r, at.y - r, r * 2, r * 2);
      }
      ctx.globalAlpha = 1;
      ctx.globalCompositeOperation = "source-over";

      const mark = you && locate(you, v);
      if (mark && mark.depth > 0.05) {
        const wave = raining ? (time * 0.55) % 1 : 0.35;
        ctx.strokeStyle = `rgba(240, 236, 250, ${0.75 * (1 - wave)})`;
        ctx.lineWidth = 1.5;
        ctx.beginPath(); ctx.arc(mark.x, mark.y, 5 + wave * 17, 0, TAU); ctx.stroke();
        ctx.fillStyle = "#f0ecfa";
        ctx.beginPath(); ctx.arc(mark.x, mark.y, 3, 0, TAU); ctx.fill();
      }
      onFrame({ locate: (code) => locate(code, v) });
      return moving;
    }

    const handle = scene(canvas, {
      always: true, // turning it by hand still works when the rain is stopped
      resize(w, h) { width = w; height = h; cx = w / 2; cy = h / 2; radius = Math.min(w, h) / 2 / 1.17; },
      draw: drawGlobe,
    });

    const hold = (seconds) => { resumeAt = performance.now() / 1000 + seconds; };
    return {
      setMap, pick, locate,
      setVisits(rows) {
        visits = new Map(rows.map((row) => [row.country, row.visits]));
        most = Math.max(1, ...visits.values());
        handle.wake();
      },
      setYou(code) { you = code; handle.wake(); },
      has: (code) => Boolean(centers[code]),
      face(code) {
        const center = centers[code];
        if (!center) return;
        aim = { lon: center[1], lat: clamp(center[0] * 0.8, -50, 55) };
        spin = 0;
        hold(9);
        handle.wake();
      },
      grab() { dragging = true; aim = null; spin = 0; handle.wake(); },
      /** Moves with the pointer. The speed carries on for a moment after letting go. */
      turn(dx, dy, dt) {
        const degrees = 57 / radius;
        lon -= dx * degrees;
        lat = clamp(lat + dy * degrees, -70, 70);
        if (dt > 0) spin = spin * 0.5 + 0.5 * clamp((-dx * degrees) / dt, -240, 240);
        handle.wake();
      },
      release(still) { dragging = false; if (still) spin = 0; hold(5); handle.wake(); },
      hold,
    };
  }

  return { setRain, isRaining: () => raining, pageRain, skyline, glass, globe };
})();
