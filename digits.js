/* Runs Noesis's handwritten-digit model in the browser, for the demo on the home page: the same
   weights and whole-number arithmetic as the TensorFlow Lite file that runs on a device.
   scripts/check_demo.mjs compares its answers with the real interpreter's.
   Copyright Noesis. All rights reserved. */
"use strict";
(() => {
  const GRID = 32, BLOCK = 4, FILL = 26, CELLS = GRID / BLOCK;
  const model = globalThis.digitsModel;
  const bytes = Uint8Array.from(atob(model.data), (c) => c.charCodeAt(0));
  let at = 0;
  const layers = model.layers.map((l) => {
    const words = (n) => { const a = new Int32Array(bytes.buffer, at, n); at += 4 * n; return a; };
    const small = (n) => { const a = new Int8Array(bytes.buffer, at, n); at += n; return a; };
    const layer = { ...l, bias: words(l.out), mult: words(l.out), shift: small(l.out), weights: small(l.out * l.size) };
    at += (4 - (at % 4)) % 4;
    return layer;
  });

  /** Whole-number division, towards zero, as C does it. */
  const div = (a, b) => Math.trunc(a / b);

  /** The 64 ink counts (0 to 16) of a drawing: strokes of [x, y] points, in whole pixels. */
  function render(strokes) {
    const all = strokes.flat();
    const xs = all.map((p) => p[0]), ys = all.map((p) => p[1]);
    const minX = Math.min(...xs), maxX = Math.max(...xs), minY = Math.min(...ys), maxY = Math.max(...ys);
    const span = Math.max(1, maxX - minX, maxY - minY);
    const offX = div(GRID - div((maxX - minX) * FILL, span), 2);
    const offY = div(GRID - div((maxY - minY) * FILL, span), 2);
    const ink = new Uint8Array(GRID * GRID);
    const dot = (cx, cy) => {
      for (let y = Math.max(0, cy - 1); y <= Math.min(GRID - 1, cy + 1); y++)
        for (let x = Math.max(0, cx - 1); x <= Math.min(GRID - 1, cx + 1); x++) ink[y * GRID + x] = 1;
    };
    for (const stroke of strokes) {
      let px = 0, py = 0;
      stroke.forEach(([x, y], i) => {
        const cx = div((x - minX) * FILL, span) + offX, cy = div((y - minY) * FILL, span) + offY;
        if (i === 0) dot(cx, cy);
        else {
          const n = Math.max(Math.abs(cx - px), Math.abs(cy - py));
          for (let s = 1; s <= n; s++)
            dot(px + div((cx - px) * s * 2 + (cx >= px ? n : -n), 2 * n), py + div((cy - py) * s * 2 + (cy >= py ? n : -n), 2 * n));
        }
        px = cx; py = cy;
      });
    }
    const counts = new Uint8Array(CELLS * CELLS);
    for (let y = 0; y < GRID; y++)
      for (let x = 0; x < GRID; x++) counts[div(y, BLOCK) * CELLS + div(x, BLOCK)] += ink[y * GRID + x];
    return counts;
  }

  /** Scales a sum by a layer's 31-bit multiplier and shift, rounding as TensorFlow Lite does. */
  function rescale(sum, mult, shift) {
    const product = BigInt(sum) * (shift > 0 ? 1n << BigInt(shift) : 1n) * BigInt(mult);
    const high = Number((product + (product >= 0n ? 1n << 30n : 1n - (1n << 30n))) / (1n << 31n));
    if (shift >= 0) return high;
    const mask = 2 ** -shift - 1;
    return (high >> -shift) + ((high & mask) > (mask >> 1) + (high < 0 ? 1 : 0) ? 1 : 0);
  }
  const clamp = (v) => Math.max(-128, Math.min(127, v));

  /** A 3 x 3 convolution with ReLU over an 8 x 8 picture. */
  function convolve(input, depth, l) {
    const output = new Int8Array(CELLS * CELLS * l.out);
    for (let y = 0; y < CELLS; y++) for (let x = 0; x < CELLS; x++) for (let o = 0; o < l.out; o++) {
      let sum = l.bias[o];
      for (let j = 0; j < 3; j++) for (let i = 0; i < 3; i++) {
        const v = y + j - 1, u = x + i - 1;
        if (v < 0 || u < 0 || v >= CELLS || u >= CELLS) continue;
        const from = (v * CELLS + u) * depth, w = o * l.size + (j * 3 + i) * depth;
        for (let d = 0; d < depth; d++) sum += (input[from + d] - l.inZero) * l.weights[w + d];
      }
      // ReLU: a sum below zero is the smallest value, whatever its scale
      output[(y * CELLS + x) * l.out + o] = sum <= 0 ? l.outZero : clamp(rescale(sum, l.mult[o], l.shift[o]) + l.outZero);
    }
    return output;
  }

  /** The largest of each 2 x 2 block. */
  function pool(input, depth) {
    const half = CELLS / 2, output = new Int8Array(half * half * depth);
    for (let y = 0; y < half; y++) for (let x = 0; x < half; x++) for (let d = 0; d < depth; d++) {
      const v = (j, i) => input[((2 * y + j) * CELLS + 2 * x + i) * depth + d];
      output[(y * half + x) * depth + d] = Math.max(v(0, 0), v(0, 1), v(1, 0), v(1, 1));
    }
    return output;
  }

  /** A fully connected layer, with ReLU or without. */
  function connect(input, l, relu) {
    const output = new Int8Array(l.out);
    for (let o = 0; o < l.out; o++) {
      let sum = l.bias[o];
      for (let i = 0; i < l.size; i++) sum += (input[i] - l.inZero) * l.weights[o * l.size + i];
      output[o] = relu && sum <= 0 ? l.outZero : clamp(rescale(sum, l.mult[o], l.shift[o]) + l.outZero);
    }
    return output;
  }

  /** The model's ten likelihoods, 0 to 1, for 64 ink counts. */
  function run(counts) {
    const [one, two, three, four] = layers;
    let x = Int8Array.from(counts, (c) => model.table[c]);
    x = pool(convolve(convolve(x, 1, one), one.out, two), two.out);
    const scores = connect(connect(x, three, true), four, false);
    const top = Math.max(...scores);
    const powers = Array.from(scores, (s) => Math.exp((s - top) * model.scoreScale));
    const total = powers.reduce((a, b) => a + b);
    return powers.map((p) => p / total);
  }

  globalThis.digits = { render, run, drawings: model.drawings, bytes: model.bytes };
})();
