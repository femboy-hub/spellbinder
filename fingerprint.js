/* Spellbinder — on-device card fingerprint (Phase 7c).
   Browser port of scanner/hasher.mjs, generated mechanically: the pixel
   math is byte-identical to the validated Node module (Phase 7a parity
   136/136 vs imagehash); only the ES-module exports were unwrapped into
   window.Fingerprint. Do not hand-edit the math — regenerate from
   hasher.mjs instead. */
(function (global) {
'use strict';
/**
 * hasher.mjs — Spellbinder local card fingerprint (production candidate).
 *
 * Pure pixel math: no I/O, no dependencies, no Node-specific APIs, so this
 * file ports to the browser unchanged. Image *decoding* (JPEG/PNG/WebP ->
 * RGBA) is the caller's job; this module starts from raw pixels.
 *
 * It reproduces, bit for bit as closely as floating point allows, the
 * Python prototype's fingerprint:
 *
 *   Python (imagehash.phash, hash_size=8, highfreq_factor=4):
 *     img.convert('L').resize((32, 32), LANCZOS)
 *     dct = scipy.fftpack.dct(scipy.fftpack.dct(pixels, axis=0), axis=1)
 *     low = dct[:8, :8]; med = numpy.median(low)   # median over ALL 64
 *     bits = low > med
 *     hex  = bits flattened row-major, first bit = MSB of first nibble
 *
 *   Applied to the standard-frame ART WINDOW of the full card image
 *   (fractions x 0.075-0.925, y 0.105-0.56) — never Scryfall's art_crop,
 *   which covers a different region on full-art printings.
 *
 * Bit order of the returned hash: bit index i = row*8 + col of the 8x8
 * low-frequency block (row = vertical DCT frequency, col = horizontal),
 * flattened row-major. In the hex string and in the BigInt value, bit 0 is
 * the MOST significant bit (value = sum(bit[i] << (63 - i))), matching
 * imagehash's hex output exactly: hashToHex(hashCardImage(...)) ===
 * str(imagehash.phash(window)) for the same pixels.
 */

// Standard MTG frame art window, fractions of the full card image:
// [left, top, right, bottom]. Same constants as the prototype (match_lib.py).
const ART_BOX = [0.075, 0.105, 0.925, 0.56];

const HASH_SIZE = 8;          // 8x8 low-frequency block -> 64 bits
const IMG_SIZE = 32;          // hash_size * highfreq_factor

/* ------------------------------------------------------------------ *
 * Grayscale — Pillow convert('L') uses the ITU-R 601-2 luma with
 * 16-bit fixed-point coefficients:
 *   L = (19595*R + 38470*G + 7471*B + 32768) >> 16
 * Alpha is ignored (card images are opaque).
 * ------------------------------------------------------------------ */
function fillGray(rgba, x0, y0, w, h, imgWidth, out) {
  for (let y = 0; y < h; y++) {
    let src = ((y0 + y) * imgWidth + x0) * 4;
    let dst = y * w;
    for (let x = 0; x < w; x++, src += 4, dst++) {
      out[dst] = (19595 * rgba[src] + 38470 * rgba[src + 1] +
                  7471 * rgba[src + 2] + 32768) >> 16;
    }
  }
  return out;
}
function grayFromRgba(rgba, x0, y0, w, h, imgWidth) {
  return fillGray(rgba, x0, y0, w, h, imgWidth, new Float64Array(w * h));
}

// Reusable scratch for hashCardImage's grayscale plane: it is the
// largest per-hash allocation (the whole art window — hundreds
// of thousands of floats at live crop sizes). hashCardImage passes it straight to
// hashGrayWindow -> resizeGray, which reads it synchronously and
// retains no reference, and hashing never re-enters this code, so
// one module-level buffer can serve every hashCardImage call. The
// public grayFromRgba above keeps its fresh-plane-per-call
// contract for any direct caller that retains its result.
let grayScratch = null;
function grayForHash(rgba, x0, y0, w, h, imgWidth) {
  const len = w * h;
  if (!grayScratch || grayScratch.length !== len) grayScratch = new Float64Array(len);
  return fillGray(rgba, x0, y0, w, h, imgWidth, grayScratch);
}

/* ------------------------------------------------------------------ *
 * Resampling — Pillow-style separable Lanczos-3 with the filter support
 * scaled by the downscale factor (antialiased), weights normalized,
 * intermediate pass rounded/clamped to 0..255 exactly like Pillow's
 * mode-'L' pipeline (horizontal pass -> uint8 image -> vertical pass).
 * ------------------------------------------------------------------ */
function lanczos3(t) {
  if (t === 0) return 1;
  if (t <= -3 || t >= 3) return 0;
  const pi = Math.PI;
  return (Math.sin(pi * t) / (pi * t)) * (Math.sin(pi * t / 3) / (pi * t / 3));
}

// Memoised coefficients: resampleCoeffs is a pure function of the
// two sizes, and the live scanner hashes the same crop size on every
// burst, so rebuilding the Lanczos tables (thousands of sin() calls
// plus dozens of small arrays) per hash is repeated work. Callers
// only read the returned { idx, wts } entries, never mutate them,
// so sharing one cached table per size pair is safe. The cache is
// capped so one-off photo sizes cannot grow it without bound.
const coeffCache = new Map();
function resampleCoeffs(inSize, outSize) {
  const cacheKey = inSize + 'x' + outSize;
  const cached = coeffCache.get(cacheKey);
  if (cached) return cached;
  const scale = inSize / outSize;
  const filterScale = Math.max(scale, 1);      // support grows on downscale
  const support = 3 * filterScale;
  const coeffs = [];
  for (let o = 0; o < outSize; o++) {
    const center = (o + 0.5) * scale;
    let xmin = Math.floor(center - support + 0.5);
    let xmax = Math.floor(center + support + 0.5);
    if (xmin < 0) xmin = 0;
    if (xmax > inSize) xmax = inSize;
    const idx = [];
    const wts = [];
    let sum = 0;
    for (let i = xmin; i < xmax; i++) {
      const w = lanczos3((i + 0.5 - center) / filterScale);
      if (w === 0) continue;
      idx.push(i); wts.push(w); sum += w;
    }
    if (sum === 0) { // degenerate: fall back to nearest source pixel
      const i = Math.min(inSize - 1, Math.max(0, Math.floor(center)));
      idx.push(i); wts.push(1); sum = 1;
    }
    for (let k = 0; k < wts.length; k++) wts[k] /= sum;
    coeffs.push({ idx, wts });
  }
  if (coeffCache.size < 32) coeffCache.set(cacheKey, coeffs);
  return coeffs;
}

// Reusable scratch for resizeGray's horizontal-pass plane: it is
// written in full by the horizontal pass and read only by the
// vertical pass of the same call, and resizeGray never calls
// itself, so one module-level buffer can serve every call. The
// returned plane is still freshly allocated per call.
let resizeTmp = null;
/** Resize a w x h Float64 grayscale plane to outW x outH, into out. */
function resizeGrayInto(src, w, h, outW, outH, out) {
  // Horizontal pass (with uint8 rounding, like Pillow).
  const cx = resampleCoeffs(w, outW);
  const tmpLen = outW * h;
  if (!resizeTmp || resizeTmp.length !== tmpLen) resizeTmp = new Float64Array(tmpLen);
  const tmp = resizeTmp;
  for (let y = 0; y < h; y++) {
    const rowOff = y * w, tmpOff = y * outW;
    for (let o = 0; o < outW; o++) {
      const { idx, wts } = cx[o];
      let acc = 0;
      for (let k = 0; k < idx.length; k++) acc += src[rowOff + idx[k]] * wts[k];
      tmp[tmpOff + o] = acc < 0 ? 0 : acc > 255 ? 255 : Math.round(acc);
    }
  }
  // Vertical pass.
  const cy = resampleCoeffs(h, outH);
  for (let o = 0; o < outH; o++) {
    const { idx, wts } = cy[o];
    const outOff = o * outW;
    for (let x = 0; x < outW; x++) {
      let acc = 0;
      for (let k = 0; k < idx.length; k++) acc += tmp[idx[k] * outW + x] * wts[k];
      out[outOff + x] = acc < 0 ? 0 : acc > 255 ? 255 : Math.round(acc);
    }
  }
  return out;
}

/** Resize a w x h Float64 grayscale plane to outW x outH. */
function resizeGray(src, w, h, outW, outH) {
  return resizeGrayInto(src, w, h, outW, outH, new Float64Array(outW * outH));
}

// Reusable scratch for hashGrayWindow's resized plane: it is a
// fixed IMG_SIZE x IMG_SIZE (32x32) plane on that path, written in
// full by the vertical pass and read only synchronously by dct2d,
// which retains no reference, and hashing never re-enters this
// code, so one module-level buffer can serve every hash. The
// public resizeGray above keeps its fresh-plane-per-call contract
// for any direct caller that retains its result.
let resizeOutScratch = null;
function resizeForHash(src, w, h, outW, outH) {
  const len = outW * outH;
  if (!resizeOutScratch || resizeOutScratch.length !== len) resizeOutScratch = new Float64Array(len);
  return resizeGrayInto(src, w, h, outW, outH, resizeOutScratch);
}

/* ------------------------------------------------------------------ *
 * DCT-II — scipy.fftpack.dct(x, type=2, norm=None):
 *   y[k] = 2 * sum_n x[n] * cos(pi * k * (2n + 1) / (2N))
 * (uniform factor 2, including k = 0 — verified numerically against
 * scipy). Applied along columns then rows, as in imagehash.
 * ------------------------------------------------------------------ */
const COS = (() => {
  const N = IMG_SIZE;
  const m = new Float64Array(N * N);
  for (let k = 0; k < N; k++)
    for (let n = 0; n < N; n++)
      m[k * N + n] = 2 * Math.cos(Math.PI * k * (2 * n + 1) / (2 * N));
  return m;
})();

// Reusable scratch for dct2d's two planes: N is the fixed
// IMG_SIZE, so both are a constant 32x32. Every entry the next
// pass (or the caller) reads is written in full before that read,
// dct2d never calls itself, and its only caller (hashGrayWindow)
// reads the returned plane immediately without retaining it, so
// module-level buffers can serve every call. No state can leak
// between calls.
const dctTmp = new Float64Array(IMG_SIZE * IMG_SIZE);
const dctOut = new Float64Array(IMG_SIZE * IMG_SIZE);
function dct2d(pix) {
  const N = IMG_SIZE;
  // Only the low HASH_SIZE x HASH_SIZE block of the result is ever
  // read: dct2d is not exported and its sole caller, hashGrayWindow,
  // copies just dct[r * IMG_SIZE + c] for r, c < HASH_SIZE. So
  // axis=0 computes only the first HASH_SIZE rows of tmp (exactly
  // the rows axis=1 reads for the low block) and axis=1 only the
  // low block itself. Every retained value is the identical sum,
  // accumulated in the identical order, that the full transform
  // computed; the entries no longer computed are never read.
  // axis=0: transform each column (vertical frequencies in rows).
  const tmp = dctTmp;
  for (let x = 0; x < N; x++)
    for (let k = 0; k < HASH_SIZE; k++) {
      let acc = 0;
      const koff = k * N;
      for (let n = 0; n < N; n++) acc += COS[koff + n] * pix[n * N + x];
      tmp[k * N + x] = acc;
    }
  // axis=1: transform each row.
  const out = dctOut;
  for (let y = 0; y < HASH_SIZE; y++) {
    const off = y * N;
    for (let k = 0; k < HASH_SIZE; k++) {
      let acc = 0;
      const koff = k * N;
      for (let n = 0; n < N; n++) acc += COS[koff + n] * tmp[off + n];
      out[off + k] = acc;
    }
  }
  return out;
}

/* ------------------------------------------------------------------ *
 * Public API
 * ------------------------------------------------------------------ */

/**
 * Fingerprint a grayscale art window (any size) -> { hex, hi, lo, value }.
 * hi/lo are uint32 numbers; value is a BigInt; hex is the 16-char
 * imagehash-compatible string. Bit 0 (row 0, col 0 — the DC term) is the
 * most significant bit.
 */
// Reusable scratch for hashGrayWindow's low-frequency block and
// its sorted copy: both are a fixed HASH_SIZE*HASH_SIZE (64) values,
// filled in full on every call, read only within that call, and
// never retained (the return value is plain numbers and a string),
// and hashGrayWindow never calls itself, so module-level buffers
// can serve every hash.
const hashLowScratch = new Float64Array(HASH_SIZE * HASH_SIZE);
const hashSortedScratch = new Float64Array(HASH_SIZE * HASH_SIZE);
// Hex digits for the hash string: nib is always 0..15, so indexing
// this string yields exactly the character nib.toString(16) built
// per nibble — without 16 number-to-string conversions per hash.
const HEX_DIGITS = '0123456789abcdef';
function hashGrayWindow(gray, w, h) {
  const small = resizeForHash(gray, w, h, IMG_SIZE, IMG_SIZE);
  const dct = dct2d(small);
  const low = hashLowScratch;
  let li = 0;
  for (let r = 0; r < HASH_SIZE; r++)
    for (let c = 0; c < HASH_SIZE; c++) low[li++] = dct[r * IMG_SIZE + c];
  const sorted = hashSortedScratch;
  sorted.set(low);
  // No comparator: a typed array's default sort is already numeric
  // ascending (unlike Array's string sort), so the (a, b) => a - b
  // callback — hundreds of JS calls per hash — was pure overhead.
  // The values sorted here are DCT sums of finite pixels, always
  // finite, so the two orders coincide exactly.
  sorted.sort();
  const med = (sorted[31] + sorted[32]) / 2;   // numpy.median of 64 values
  let hex = '';
  let hi = 0, lo = 0;
  // The nibble is accumulated from the bit already computed above:
  // the old code re-scanned each group of 4 values and re-tested
  // low[j] > med to rebuild the same nibble, which is pure repeated
  // work on every hash.
  let nib = 0;
  for (let i = 0; i < 64; i++) {
    const bit = low[i] > med ? 1 : 0;
    if (bit) {
      if (i < 32) hi |= (1 << (31 - i));
      else lo |= (1 << (63 - i));
    }
    nib = (nib << 1) | bit;
    if (i % 4 === 3) {
      hex += HEX_DIGITS[nib];
      nib = 0;
    }
  }
  return { hex, hi: hi >>> 0, lo: lo >>> 0 };
}

/**
 * Fingerprint a full card image given as raw RGBA pixels.
 * rgba: Uint8Array/Buffer of length width*height*4.
 */
function hashCardImage(rgba, width, height) {
  const x0 = Math.trunc(ART_BOX[0] * width);
  const y0 = Math.trunc(ART_BOX[1] * height);
  const x1 = Math.trunc(ART_BOX[2] * width);
  const y1 = Math.trunc(ART_BOX[3] * height);
  // The art-window size is computed once and reused for both
  // calls: the old code recomputed x1 - x0 and y1 - y0 for
  // hashGrayWindow after passing them to grayForHash, on every
  // hash (every live burst and every photo). x0/y0/x1/y1 are
  // locals nothing mutates between the two calls, so the reused
  // values are exactly what each recomputation returned.
  const winW = x1 - x0, winH = y1 - y0;
  const gray = grayForHash(rgba, x0, y0, winW, winH, width);
  return hashGrayWindow(gray, winW, winH);
}

/** Hamming distance between two hashes ({hi, lo} or hex strings). */
function hamming(a, b) {
  const pa = typeof a === 'string' ? hexToPair(a) : a;
  const pb = typeof b === 'string' ? hexToPair(b) : b;
  let x = (pa.hi ^ pb.hi) >>> 0, y = (pa.lo ^ pb.lo) >>> 0, n = 0;
  while (x) { x &= x - 1; n++; }
  while (y) { y &= y - 1; n++; }
  return n;
}

function hexToPair(hex) {
  const v = BigInt('0x' + hex);
  return { hi: Number((v >> 32n) & 0xffffffffn), lo: Number(v & 0xffffffffn) };
}

function pairToHex(hi, lo) {
  return ((BigInt(hi >>> 0) << 32n) | BigInt(lo >>> 0)).toString(16).padStart(16, '0');
}

global.Fingerprint = { ART_BOX, grayFromRgba, resizeGray, hashGrayWindow, hashCardImage, hamming, hexToPair, pairToHex };
})(window);
