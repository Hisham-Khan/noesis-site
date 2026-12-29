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
  // memory in KiB: each model's from `noesis analyze`, each board's from its Zephyr definition
  const NEEDS = { digits: 6.301, kws: 70.939, fingers: 678.48 };
  const BOARDS = { nrf: 255, mcx: 320, rt: 32768 };
  const form = $("fitform");
  const size = (kib) => (kib >= 1024 ? `${kib / 1024} MB` : `${Number(kib.toPrecision(3))} KB`);

  /** Shows the verdict for the chosen model and board. */
  function judge() {
    const need = NEEDS[form.elements.model.value], limit = BOARDS[form.elements.board.value];
    const fits = need <= limit, share = (need / limit) * 100;
    $("verdict").dataset.fits = fits ? "yes" : "no";
    $("word").textContent = fits ? "It fits" : "Won't fit";
    $("why").textContent = fits
      ? `The model needs ${size(need)} of memory: ${share < 1 ? "less than 1" : Math.round(share)}% of this board's ${size(limit)}.`
      : `The model needs ${size(need)} of memory. This board has ${size(limit)}. You know before you build anything.`;
    $("limit").textContent = size(limit);
    $("needs").textContent = size(need);
    const part = (kib) => `translateX(${Math.max(1, (kib / Math.max(need, limit)) * 100) - 100}%)`;
    $("need").style.transform = part(need);
    $("has").style.transform = part(limit);
    $("line").textContent = `| ram_kb | ${limit} KiB | ${need} KiB | ${fits ? "pass" : "FAIL"} | manifest | analyze |`;
  }
  form.addEventListener("change", judge);
  form.addEventListener("submit", (event) => event.preventDefault());
  form.hidden = false;
  judge();
})();
