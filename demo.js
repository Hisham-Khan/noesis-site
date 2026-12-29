/* The home page's live demos: draw a digit, and "Will it fit?". Everything stays in the page.
   Copyright Noesis. All rights reserved. */
"use strict";
(() => {
  const $ = (id) => document.getElementById(id);
  const calm = matchMedia("(prefers-reduced-motion: reduce)");

  // ---- draw a digit ----
  const SIZE = 96; // the drawing area of the example on a device, in its pixels
  const PAUSE = 1500; // a pen that stays up this long starts a new digit
  const MOST = 512; // points the example keeps
  const { render, run, drawings } = globalThis.digits;
  const pad = $("pad"), sees = $("sees"), bars = [...$("bars").children];
  let strokes = [], pen = null, lifted = 0, frame = 0, playing = 0, touched = false, last = -1;

  /** Draws the strokes, and the model's 8 x 8 view of them. */
  function paint(counts) {
    const g = pad.getContext("2d"), k = pad.width / SIZE;
    g.clearRect(0, 0, pad.width, pad.height);
    g.strokeStyle = getComputedStyle(pad).color;
    g.lineWidth = 5.5 * k;
    g.lineCap = g.lineJoin = "round";
    for (const s of strokes) {
      g.beginPath();
      s.forEach(([x, y], i) => (i ? g.lineTo(x * k, y * k) : g.moveTo(x * k, y * k)));
      if (s.length === 1) g.lineTo(s[0][0] * k, s[0][1] * k);
      g.stroke();
    }
    const v = sees.getContext("2d"), cell = sees.width / 8;
    v.clearRect(0, 0, sees.width, sees.height);
    v.fillStyle = getComputedStyle(sees).color;
    counts?.forEach((c, i) => {
      v.globalAlpha = c / 16;
      v.fillRect((i % 8) * cell, Math.floor(i / 8) * cell, cell, cell);
    });
  }

  /** Reads the drawing as it is now and shows the answer; gives the answer in words. */
  function read() {
    frame = 0;
    $("hint").classList.toggle("gone", strokes.length > 0);
    if (!strokes.length) {
      paint();
      $("guess").textContent = "?";
      $("sure").textContent = "Waiting for a digit";
      bars.forEach((b) => bar(b, 0, false));
      return "";
    }
    const from = performance.now();
    const counts = render(strokes), odds = run(counts);
    const took = performance.now() - from;
    paint(counts);
    const best = odds.indexOf(Math.max(...odds)), percent = Math.min(99, Math.round(odds[best] * 100));
    const sure = odds[best] >= 0.6 ? `${percent}% sure` : `Not sure yet: ${percent}%`;
    $("guess").textContent = best;
    $("sure").textContent = sure;
    $("took").textContent = `${took.toFixed(1)} ms`;
    bars.forEach((b, i) => bar(b, odds[i], i === best));
    return `${best}, ${sure}`;
  }

  /** Shows one digit's likelihood. */
  function bar(row, odds, top) {
    row.classList.toggle("top", top);
    row.querySelector("b").style.transform = `translateX(${odds * 100 - 101}%)`;
    row.querySelector("em").textContent = `${Math.min(99, Math.round(odds * 100))}%`;
  }

  /** Reads the drawing once before the next frame, however many points arrive. */
  const soon = () => { frame ||= requestAnimationFrame(read); };

  /** Empties the pad, and stops a drawing that is playing. */
  function clear() {
    cancelAnimationFrame(playing);
    playing = 0;
    strokes = [];
    pen = null;
  }

  /** Adds where the pointer is to the stroke being drawn. */
  function add(event) {
    const box = pad.getBoundingClientRect();
    const at = (v, start, length) => Math.max(0, Math.min(SIZE - 1, Math.floor(((v - start) / length) * SIZE)));
    const point = [at(event.clientX, box.left, box.width), at(event.clientY, box.top, box.height)];
    const before = strokes.at(-1).at(-1);
    if (before && before[0] === point[0] && before[1] === point[1]) return;
    if (strokes.reduce((n, s) => n + s.length, 0) < MOST) strokes.at(-1).push(point);
  }

  pad.addEventListener("pointerdown", (event) => {
    if (pen !== null || event.button !== 0) return;
    if (playing || !touched || performance.now() - lifted > PAUSE) clear();
    touched = true;
    pen = event.pointerId;
    pad.setPointerCapture(pen);
    strokes.push([]);
    add(event);
    soon();
  });
  pad.addEventListener("pointermove", (event) => {
    if (event.pointerId !== pen) return;
    for (const e of event.getCoalescedEvents?.() ?? []) add(e);
    add(event);
    soon();
  });
  for (const kind of ["pointerup", "pointercancel"])
    pad.addEventListener(kind, (event) => {
      if (event.pointerId !== pen) return;
      pen = null;
      lifted = performance.now();
      $("said").textContent = read();
    });

  /** Draws one of the built-in digits, as a hand would; at once for those who asked for less motion. */
  function play(aloud) {
    clear();
    let digit;
    do digit = Math.floor(Math.random() * drawings.length); while (digit === last);
    last = digit;
    // in the middle of the pad: the model's view of a drawing doesn't depend on where it is
    const middle = (axis) => {
      const all = drawings[digit].flat().map((p) => p[axis]);
      return Math.round((SIZE - 1 - Math.min(...all) - Math.max(...all)) / 2);
    };
    const dx = middle(0), dy = middle(1);
    const points = drawings[digit].flatMap((s, n) => s.map(([x, y]) => [n, [x + dx, y + dy]]));
    const length = calm.matches ? 0 : 900, start = performance.now();
    let shown = 0;
    const step = (now) => {
      const until = length ? Math.min(points.length, Math.ceil(((now - start) / length) * points.length)) : points.length;
      for (; shown < until; shown++) {
        const [n, p] = points[shown];
        (strokes[n] ||= []).push(p);
      }
      const said = read();
      if (shown < points.length) playing = requestAnimationFrame(step);
      else {
        playing = 0;
        if (aloud) $("said").textContent = said;
      }
    };
    playing = requestAnimationFrame(step);
  }
  $("play").addEventListener("click", () => { touched = true; lifted = -PAUSE; play(true); });
  $("clear").addEventListener("click", () => { touched = true; clear(); $("said").textContent = "Cleared"; read(); });
  matchMedia("(prefers-color-scheme: dark)").addEventListener("change", soon);
  $("digit").hidden = false;
  read();
  // the first time it comes into view it shows what it does, unless somebody is already drawing
  const seen = new IntersectionObserver((entries) => {
    if (!entries.some((e) => e.isIntersecting)) return;
    seen.disconnect();
    if (!touched) play(false);
  }, { threshold: 0.6 });
  seen.observe(pad);

  // ---- will it fit? ----
  // KiB of working memory and of storage each 8-bit model needs, from `noesis analyze` on Linux,
  // where the memory is measured: with tflm, and (pi) with litert for a Raspberry Pi 5
  const NEEDS = {
    kws: { memory: 23.688, storage: 52.67, pi: 94.744 },
    resnet: { memory: 54.656, storage: 96.19, pi: 192.051 },
    person: { memory: 101.234, storage: 325.48, pi: 467.566 },
    mobile: { memory: 213.062, storage: 1880.02, pi: 2212.969 },
    mobilebig: { memory: 1626.312, storage: 3919.5, pi: 10342.086 },
    yolo: { memory: 2165.594, storage: 1195.46, pi: 34760.059 },
  };
  // KiB of main memory and of flash, from each board's Zephyr description
  const BOARDS = {
    nano: { memory: 256, storage: 1024 },
    esp: { memory: 512, storage: 8192 },
    pico: { memory: 520, storage: 4096 },
    nucleo: { memory: 512, storage: 2048 },
    pi: { memory: 1048576 }, // the smallest one; its storage is a card
  };
  const form = $("fitform");
  const size = (kib) => {
    const [n, unit] = kib >= 1048576 ? [kib / 1048576, "GB"] : kib >= 1024 ? [kib / 1024, "MB"] : [kib, "KB"];
    return `${n < 10 ? Number(n.toFixed(1)) : Math.round(n)} ${unit}`;
  };

  /** Shows one need against what the board has; tells whether there is enough. */
  function gauge(row, need, has) {
    const enough = has === undefined || need <= has;
    row.classList.toggle("over", !enough);
    row.querySelector("em").textContent = has === undefined ? `${size(need)}, on its card` : `${size(need)} of ${size(has)}`;
    const share = has === undefined ? 0 : Math.max(1, Math.min(100, (need / has) * 100));
    row.querySelector("b").style.transform = `translateX(${share - 100}%)`;
    return enough;
  }

  /** Shows the verdict for the chosen model and board. */
  function judge() {
    const model = NEEDS[form.elements.model.value], on = form.elements.board.value, board = BOARDS[on];
    const memory = on === "pi" ? model.pi : model.memory;
    const works = gauge($("memory"), memory, board.memory), stored = gauge($("storage"), model.storage, board.storage);
    $("verdict").dataset.fits = works && stored ? "yes" : "no";
    $("word").textContent = works && stored ? "It fits" : "Won't fit";
    const times = (need, has) => `${Number((need / has).toFixed(1))} times`;
    $("why").textContent = works && stored
      ? `It needs ${size(memory)} of memory while it runs, and ${size(model.storage)} to store it.`
      : works
        ? `Enough memory to run it, but it takes ${times(model.storage, board.storage)} the flash this board has.`
        : `It needs ${times(memory, board.memory)} the memory this board has. Better to know now than on the bench.`;
  }
  form.addEventListener("change", judge);
  form.addEventListener("submit", (event) => event.preventDefault());
  form.hidden = false;
  judge();
})();
