/* Runs Noesis's handwritten-digit model in the browser, for the demo on the home page: the same
   weights and whole-number arithmetic as the TensorFlow Lite file that runs on a device.
   scripts/check_demo.mjs compares its answers with the real interpreter's.
   Copyright Noesis. All rights reserved. */
"use strict";
(() => {
  const GRID = 32, FILL = 26;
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

  /** The 32 x 32 picture of a drawing, 1 where there is ink: strokes of [x, y] points, in whole
      pixels, scaled and centred as the application does it. */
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
    return ink;
  }

  /** Scales a sum by a layer's 31-bit multiplier and shift, rounding as TensorFlow Lite does. The
      product has up to 62 bits, more than a number holds, so it is taken in two parts. */
  function rescale(sum, mult, shift) {
    if (shift > 0) sum *= 2 ** shift;
    const low = sum * (mult & 0xffff), carry = Math.floor(low / 65536), rest = low - carry * 65536;
    const top = sum * (mult >> 16) + carry; // the product is top * 65536 + rest
    const high = top >= 0 ? Math.floor((top + 16384) / 32768) : Math.floor((top - 16384) / 32768) + (rest >= 0 ? 1 : 0);
    if (shift >= 0) return high;
    const mask = 2 ** -shift - 1;
    return (high >> -shift) + ((high & mask) > (mask >> 1) + (high < 0 ? 1 : 0) ? 1 : 0);
  }
  /** One output value of a layer: every layer but the last keeps nothing below its zero (ReLU),
      which is the smallest value there is. */
  const settle = (l, o, sum) =>
    l.outZero === -128 && sum <= 0 ? -128 : Math.max(-128, Math.min(127, rescale(sum, l.mult[o], l.shift[o]) + l.outZero));

  /** A 3 x 3 convolution of a one-channel picture that halves its width and height. */
  function halve(input, side, l) {
    const half = side / 2, output = new Int8Array(half * half * l.out);
    for (let y = 0; y < half; y++) for (let x = 0; x < half; x++) for (let o = 0; o < l.out; o++) {
      let sum = l.bias[o];
      for (let j = 0; j < 3; j++) for (let i = 0; i < 3; i++) {
        const v = 2 * y + j, u = 2 * x + i;
        if (v < side && u < side) sum += (input[v * side + u] - l.inZero) * l.weights[o * 9 + j * 3 + i];
      }
      output[(y * half + x) * l.out + o] = settle(l, o, sum);
    }
    return output;
  }

  /** A 3 x 3 convolution of each channel by itself. */
  function each(input, side, l) {
    const { out, inZero, weights } = l, output = new Int8Array(input.length), sums = new Int32Array(out);
    for (let y = 0; y < side; y++) for (let x = 0; x < side; x++) {
      sums.set(l.bias);
      for (let v = Math.max(0, y - 1); v <= Math.min(side - 1, y + 1); v++)
        for (let u = Math.max(0, x - 1); u <= Math.min(side - 1, x + 1); u++) {
          const from = (v * side + u) * out, w = ((v - y + 1) * 3 + u - x + 1) * out;
          for (let o = 0; o < out; o++) sums[o] += (input[from + o] - inZero) * weights[w + o];
        }
      for (let o = 0, to = (y * side + x) * out; o < out; o++) output[to + o] = settle(l, o, sums[o]);
    }
    return output;
  }

  /** Mixes the channels of each cell: a 1 x 1 convolution, or a fully connected layer for one cell.
      Most inputs are zero after ReLU, so it goes input by input and passes over those. */
  function mix(input, l) {
    const { size, out, inZero, weights } = l, cells = input.length / size;
    const output = new Int8Array(cells * out), sums = new Int32Array(out);
    for (let c = 0; c < cells; c++) {
      sums.set(l.bias);
      for (let d = 0; d < size; d++) {
        const v = input[c * size + d] - inZero;
        if (v) for (let o = 0, w = d * out; o < out; o++) sums[o] += v * weights[w + o];
      }
      for (let o = 0; o < out; o++) output[c * out + o] = settle(l, o, sums[o]);
    }
    return output;
  }

  /** The mean of each channel over the whole picture. */
  function mean(input, l) {
    const output = new Int8Array(l.out);
    for (let o = 0; o < l.out; o++) {
      let sum = 0;
      for (let i = o; i < input.length; i += l.out) sum += input[i] - l.inZero;
      output[o] = settle(l, o, sum);
    }
    return output;
  }

  /** The model's eleven scores for a picture, before they become likelihoods. */
  function scores(ink) {
    let x = Int8Array.from(ink, (v) => model.table[v]), side = GRID;
    for (const l of layers) {
      if (l.kind === "halve") { x = halve(x, side, l); side /= 2; }
      else if (l.kind === "each") x = each(x, side, l);
      else if (l.kind === "mean") x = mean(x, l);
      else x = mix(x, l);
    }
    return x;
  }

  /** The model's likelihoods, 0 to 1, for a picture: the ten digits, then "not a digit". */
  function run(ink) {
    const s = scores(ink), top = Math.max(...s);
    const powers = Array.from(s, (v) => Math.exp((v - top) * model.scoreScale));
    const total = powers.reduce((a, b) => a + b);
    return powers.map((p) => p / total);
  }

  globalThis.digits = { GRID, render, scores, run, drawings: model.drawings, bytes: model.bytes };
})();
