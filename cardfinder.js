/* Spellbinder AI card finder (trial, v43) — lazy-loaded ONLY when the
   member turns on "AI card finder (trial)" in Profile. Nothing in this
   file runs for the default scanner.

   The model (cardfinder-v2-fp16.onnx, YOLO11-pose, 5.4 MB, same origin,
   cached by the service worker after first load) proposes card outlines;
   the wrapper below (corner sanity check + centre-crop second look,
   ported from spellbinder-ai-detector/wrapper/cardfinder-wrapper.js —
   keep thresholds in sync) decides which outline, if any, is trusted.
   The fingerprint pack still names the card; look-alikes are never
   auto-filed. Any failure here falls back to the v40 detector.

   Inference runtime: ONNX Runtime Web from jsDelivr (same lazy-CDN
   pattern as supabase-js), WASM execution provider, single thread.
   Coordinates normalised [0,1] per axis, corners TL,TR,BR,BL in the
   card's own orientation. */
'use strict';

(function () {
  const ORT_VERSION = '1.20.1';
  const ORT_BASE = 'https://cdn.jsdelivr.net/npm/onnxruntime-web@' + ORT_VERSION + '/dist/';
  const MODEL_URL = 'cardfinder-v2-fp16.onnx';
  const CONF = 0.35;
  const SIZE = 640;

  /* ---------- wrapper: sanity check + selection (ported verbatim) --- */
  const THRESHOLDS = {
    angleMin: 55, angleMax: 125,
    ratioMin: 1.00, ratioMax: 1.65,
    oppositeMax: 1.8,
    areaMin: 0.008, areaMax: 0.92,
    fillMin: 0.45,
    minSide: 0.03,
    bboxIouMin: 0.45,
    edgeEps: 0.015,
    edgeCollapseRatio: 1.30,
    outsideNoise: 0.015,
    outsideMax: 0.65,
    cropFraction: 0.60,
  };

  function segIntersect(p1, p2, p3, p4) {
    const orient = (a, b, c) => {
      const v = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
      return Math.abs(v) < 1e-12 ? 0 : (v > 0 ? 1 : -1);
    };
    const o1 = orient(p1, p2, p3), o2 = orient(p1, p2, p4);
    const o3 = orient(p3, p4, p1), o4 = orient(p3, p4, p2);
    return o1 !== o2 && o3 !== o4 && o1 !== 0 && o2 !== 0 && o3 !== 0 && o4 !== 0;
  }

  function bboxIou(a, b) {
    const x0 = Math.max(a[0], b[0]), y0 = Math.max(a[1], b[1]);
    const x1 = Math.min(a[2], b[2]), y1 = Math.min(a[3], b[3]);
    const inter = Math.max(0, x1 - x0) * Math.max(0, y1 - y0);
    const ua = (a[2] - a[0]) * (a[3] - a[1]) + (b[2] - b[0]) * (b[3] - b[1]) - inter;
    return ua > 0 ? inter / ua : 0;
  }

  function checkQuad(corners, aspect, bbox) {
    const T = THRESHOLDS;
    const reasons = [];
    const pts = corners.map(([x, y]) => [x * aspect, y]);
    const sides = [0, 1, 2, 3].map(i => {
      const a = pts[i], b = pts[(i + 1) % 4];
      return Math.hypot(b[0] - a[0], b[1] - a[1]);
    });
    if (segIntersect(pts[0], pts[1], pts[2], pts[3]) ||
        segIntersect(pts[1], pts[2], pts[3], pts[0])) {
      reasons.push('self-intersecting');
    }
    const crosses = [0, 1, 2, 3].map(i => {
      const a = pts[(i + 3) % 4], b = pts[i], c = pts[(i + 1) % 4];
      return (b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0]);
    });
    if (crosses.some(v => v > 1e-12) && crosses.some(v => v < -1e-12)) {
      reasons.push('non-convex');
    }
    const angles = [0, 1, 2, 3].map(i => {
      const a = pts[(i + 3) % 4], b = pts[i], c = pts[(i + 1) % 4];
      const v1 = [a[0] - b[0], a[1] - b[1]];
      const v2 = [c[0] - b[0], c[1] - b[1]];
      const denom = Math.hypot(v1[0], v1[1]) * Math.hypot(v2[0], v2[1]);
      if (denom === 0) return 0;
      const cosang = Math.max(-1, Math.min(1,
        (v1[0] * v2[0] + v1[1] * v2[1]) / denom));
      return Math.acos(cosang) * 180 / Math.PI;
    });
    if (angles.some(a => a < T.angleMin || a > T.angleMax)) reasons.push('angle');
    const short = (sides[0] + sides[2]) / 2;
    const long = (sides[1] + sides[3]) / 2;
    const ratio = short > 0 ? long / short : Infinity;
    if (ratio < T.ratioMin || ratio > T.ratioMax) reasons.push('ratio');
    const opposite = Math.max(
      sides[2] ? sides[0] / sides[2] : 99, sides[0] ? sides[2] / sides[0] : 99,
      sides[3] ? sides[1] / sides[3] : 99, sides[1] ? sides[3] / sides[1] : 99);
    if (opposite > T.oppositeMax) reasons.push('opposite-sides');
    if (Math.min(sides[0], sides[1], sides[2], sides[3]) < T.minSide) reasons.push('collapsed-side');
    let shoelace = 0;
    for (let i = 0; i < 4; i++) {
      const a = corners[i], b = corners[(i + 1) % 4];
      shoelace += a[0] * b[1] - b[0] * a[1];
    }
    const area = Math.abs(shoelace) / 2;
    const xs = corners.map(c => c[0]), ys = corners.map(c => c[1]);
    const quadBbox = [Math.min.apply(null, xs), Math.min.apply(null, ys),
                      Math.max.apply(null, xs), Math.max.apply(null, ys)];
    const bboxArea = (quadBbox[2] - quadBbox[0]) * (quadBbox[3] - quadBbox[1]);
    const fill = bboxArea > 0 ? area / bboxArea : 0;
    if (area < T.areaMin || area > T.areaMax) reasons.push('area');
    if (fill < T.fillMin) reasons.push('fill');
    let bboxIouVal = null;
    if (bbox) {
      bboxIouVal = bboxIou(bbox, quadBbox);
      if (bboxIouVal < T.bboxIouMin) reasons.push('bbox-mismatch');
    }
    const edgeCounts = [
      xs.filter(x => Math.abs(x) <= T.edgeEps).length,
      xs.filter(x => Math.abs(x - 1) <= T.edgeEps).length,
      ys.filter(y => Math.abs(y) <= T.edgeEps).length,
      ys.filter(y => Math.abs(y - 1) <= T.edgeEps).length,
    ];
    if (Math.max.apply(null, edgeCounts) >= 2 && ratio < T.edgeCollapseRatio) {
      reasons.push('edge-collapsed');
    }
    const outside = Math.max(0, -Math.min.apply(null, xs), Math.max.apply(null, xs) - 1,
                             -Math.min.apply(null, ys), Math.max.apply(null, ys) - 1);
    if (outside > T.outsideMax) reasons.push('too-far-outside');
    const metrics = { sides, angles, ratio, opposite, area, fill, outside, bbox_iou: bboxIouVal };
    if (reasons.length) return { status: 'reject', reasons, metrics };
    return { status: outside > T.outsideNoise ? 'partial' : 'ok', reasons: [], metrics };
  }

  function annotate(dets, aspect) {
    return dets.map(d => Object.assign({}, d, { check: checkQuad(d.corners, aspect, d.bbox) }));
  }

  function centreDist(det, aspect) {
    const cx = det.corners.reduce((s, c) => s + c[0], 0) / 4;
    const cy = det.corners.reduce((s, c) => s + c[1], 0) / 4;
    return Math.hypot((cx - 0.5) * aspect, cy - 0.5);
  }

  function selectDetection(dets, aspect) {
    for (const status of ['ok', 'partial']) {
      const pool = dets.filter(d => d.check.status === status);
      if (pool.length) {
        return pool.reduce((best, d) =>
          centreDist(d, aspect) < centreDist(best, aspect) ? d : best);
      }
    }
    return null;
  }

  function mapCropDetections(dets, w, h, fraction) {
    fraction = fraction || THRESHOLDS.cropFraction;
    const cw = w * fraction, ch = h * fraction;
    const x0 = (w - cw) / 2, y0 = (h - ch) / 2;
    return dets.map(d => Object.assign({}, d, {
      corners: d.corners.map(([cx, cy]) => [(x0 + cx * cw) / w, (y0 + cy * ch) / h]),
      bbox: d.bbox ? [(x0 + d.bbox[0] * cw) / w, (y0 + d.bbox[1] * ch) / h,
                      (x0 + d.bbox[2] * cw) / w, (y0 + d.bbox[3] * ch) / h] : d.bbox,
    }));
  }

  function checkCropDetections(cropDets, w, h, fraction) {
    const aspect = w / h;
    const cropChecked = annotate(cropDets, aspect);
    const mapped = annotate(mapCropDetections(cropDets, w, h, fraction), aspect);
    const rank = { ok: 0, partial: 1, reject: 2 };
    mapped.forEach((fullDet, i) => {
      const cs = cropChecked[i].check.status, fs = fullDet.check.status;
      if (rank[cs] > rank[fs]) {
        fullDet.check = {
          status: cs,
          reasons: cropChecked[i].check.reasons.length
            ? cropChecked[i].check.reasons.map(r => 'crop-' + r)
            : ['crop-partial'],
          metrics: fullDet.check.metrics,
        };
      }
    });
    return mapped;
  }

  /* ---------- model I/O: letterbox, decode, NMS (mirrors eval) ----- */
  // img: {data:Uint8ClampedArray RGBA, width, height} -> CHW float tensor
  // data + letterbox params. Grey 114 padding, bilinear resize, /255 —
  // identical to eval/evaluate.py letterbox().
  // Horizontal-pass scratch plane, reused across calls (grow-only:
  // full-frame and centre-crop letterboxes alternate within one
  // check, so an exact-size cache would reallocate on every call).
  // It is internal to letterboxTensor — written by the horizontal
  // pass, read by the vertical pass of the same synchronous call,
  // never returned or retained — so sharing it changes nothing
  // observable; the used region is re-zeroed before each use,
  // exactly the state a fresh Float32Array starts in.
  let letterboxTmp = null;
  function letterboxTensor(img) {
    const w = img.width, h = img.height;
    const s = Math.min(SIZE / w, SIZE / h);
    const nw = Math.round(w * s), nh = Math.round(h * s);
    const padX = Math.floor((SIZE - nw) / 2), padY = Math.floor((SIZE - nh) / 2);
    const out = new Float32Array(3 * SIZE * SIZE);
    const grey = 114 / 255;
    out.fill(grey);
    const src = img.data;
    // PIL-style BILINEAR resize (triangle filter widened on downscale),
    // separable — matches eval/evaluate.py preprocessing closely enough
    // that page-path detections agree with the wrapper exam. A naive
    // point-sample bilinear aliases and shifted corners measurably.
    const axisWeights = (inN, outN) => {
      const scale = inN / outN;
      const support = Math.max(1, scale);
      const res = [];
      for (let i = 0; i < outN; i++) {
        const center = (i + 0.5) * scale;
        const lo = Math.max(0, Math.floor(center - support));
        const hi = Math.min(inN, Math.ceil(center + support));
        const idx = [], wts = [];
        let sum = 0;
        for (let j = lo; j < hi; j++) {
          const t = Math.abs(j + 0.5 - center) / support;
          const wt = t < 1 ? 1 - t : 0;
          if (wt > 0) { idx.push(j); wts.push(wt); sum += wt; }
        }
        for (let k = 0; k < wts.length; k++) wts[k] /= sum;
        res.push({ idx, wts });
      }
      return res;
    };
    const wx = axisWeights(w, nw), wy = axisWeights(h, nh);
    // Horizontal pass: tmp[nw x h x 3]
    const tmpNeed = nw * h * 3;
    if (!letterboxTmp || letterboxTmp.length < tmpNeed) {
      letterboxTmp = new Float32Array(tmpNeed);
    }
    const tmp = letterboxTmp;
    tmp.fill(0, 0, tmpNeed);
    for (let y = 0; y < h; y++) {
      const rowOff = y * w * 4;
      for (let x = 0; x < nw; x++) {
        const { idx, wts } = wx[x];
        const dst = (y * nw + x) * 3;
        for (let k = 0; k < idx.length; k++) {
          const so = rowOff + idx[k] * 4, wt = wts[k];
          tmp[dst] += src[so] * wt;
          tmp[dst + 1] += src[so + 1] * wt;
          tmp[dst + 2] += src[so + 2] * wt;
        }
      }
    }
    const plane = SIZE * SIZE;
    for (let y = 0; y < nh; y++) {
      const { idx, wts } = wy[y];
      const dstRow = (y + padY) * SIZE + padX;
      for (let x = 0; x < nw; x++) {
        // One tap loop for all three channels (the tap offsets and
        // weights are channel-independent); each channel still sums
        // its taps in the same k order, so values are identical.
        let v0 = 0, v1 = 0, v2 = 0;
        for (let k = 0; k < idx.length; k++) {
          const so = (idx[k] * nw + x) * 3, wt = wts[k];
          v0 += tmp[so] * wt;
          v1 += tmp[so + 1] * wt;
          v2 += tmp[so + 2] * wt;
        }
        const dst = dstRow + x;
        out[dst] = v0 / 255;
        out[plane + dst] = v1 / 255;
        out[2 * plane + dst] = v2 / 255;
      }
    }
    return { data: out, s, padX, padY };
  }

  function nmsKeep(boxes, scores, iouThr) {
    const order = scores.map((_, i) => i).sort((a, b) => scores[b] - scores[a]);
    const keep = [];
    const suppressed = new Set();
    for (const i of order) {
      if (suppressed.has(i)) continue;
      keep.push(i);
      for (const j of order) {
        if (j === i || suppressed.has(j)) continue;
        if (bboxIou(boxes[i], boxes[j]) >= iouThr) suppressed.add(j);
      }
    }
    return keep;
  }

  // out: Float32Array [17*N] (cx,cy,w,h,conf, 4x(x,y,v)); dims [1,17,N]
  // or [1,N,17]. Returns normalised dets for an img of w x h.
  function decodeOutput(out, dims, lb, w, h) {
    let rows, n, stride, chanFirst;
    if (dims.length === 3 && dims[1] === 17) { chanFirst = true; n = dims[2]; }
    else if (dims.length === 3 && dims[2] === 17) { chanFirst = false; n = dims[1]; }
    else return [];
    const get = chanFirst
      ? (c, i) => out[c * n + i]
      : (c, i) => out[i * 17 + c];
    const boxes = [], scores = [], kpts = [];
    for (let i = 0; i < n; i++) {
      const conf = get(4, i);
      if (conf < CONF) continue;
      const cx = get(0, i), cy = get(1, i), bw = get(2, i), bh = get(3, i);
      boxes.push([cx - bw / 2, cy - bh / 2, cx + bw / 2, cy + bh / 2]);
      scores.push(conf);
      const k = [];
      for (let p = 0; p < 4; p++) k.push([get(5 + p * 3, i), get(6 + p * 3, i)]);
      kpts.push(k);
    }
    if (!boxes.length) return [];
    const un = (px, py) => [((px - lb.padX) / lb.s) / w, ((py - lb.padY) / lb.s) / h];
    return nmsKeep(boxes, scores, 0.45).map(i => ({
      conf: scores[i],
      bbox: un(boxes[i][0], boxes[i][1]).concat(un(boxes[i][2], boxes[i][3])),
      corners: kpts[i].map(([x, y]) => un(x, y)),
    }));
  }

  /* ---------- perspective straighten (homography + bilinear) ------- */
  // Solve H (3x3, h33=1) mapping unit square corners (0,0)(1,0)(1,1)(0,1)
  // to quad corners in source pixels. Gaussian elimination, 8x8.
  function homography(quad) {
    const src = [[0, 0], [1, 0], [1, 1], [0, 1]];
    const A = [], b = [];
    for (let i = 0; i < 4; i++) {
      const [u, v] = src[i], [x, y] = quad[i];
      A.push([u, v, 1, 0, 0, 0, -u * x, -v * x]); b.push(x);
      A.push([0, 0, 0, u, v, 1, -u * y, -v * y]); b.push(y);
    }
    for (let col = 0; col < 8; col++) {
      let piv = col;
      for (let r = col + 1; r < 8; r++) if (Math.abs(A[r][col]) > Math.abs(A[piv][col])) piv = r;
      if (Math.abs(A[piv][col]) < 1e-12) return null;
      const tA = A[col]; A[col] = A[piv]; A[piv] = tA;
      const tb = b[col]; b[col] = b[piv]; b[piv] = tb;
      for (let r = 0; r < 8; r++) {
        if (r === col) continue;
        const f = A[r][col] / A[col][col];
        for (let c = col; c < 8; c++) A[r][c] -= f * A[col][c];
        b[r] -= f * b[col];
      }
    }
    return b.map((v, i) => v / A[i][i]); // h11..h32
  }

  // Warp the quad (normalised corners, card orientation TL,TR,BR,BL)
  // out of src {data,width,height} into an outW x outH RGBA buffer.
  // inset (v42): shrink the quad toward its centroid by this fraction
  // of card size per side before warping (negative = expand). The
  // fingerprint art window shifts measurably with a 1-2% outline
  // error, so the scanner hashes several insets and keeps the best
  // distance per printing instead of trusting one outline exactly.
  function warpQuad(src, corners, outW, outH, inset) {
    let cs = corners;
    if (inset) {
      const cx = corners.reduce((a, c) => a + c[0], 0) / 4;
      const cy = corners.reduce((a, c) => a + c[1], 0) / 4;
      const f = 1 - inset * 2;
      cs = corners.map(([x, y]) => [cx + (x - cx) * f, cy + (y - cy) * f]);
    }
    const quad = cs.map(([x, y]) => [x * src.width, y * src.height]);
    const H = homography(quad);
    if (!H) return null;
    const out = new Uint8ClampedArray(outW * outH * 4);
    const sd = src.data, sw = src.width, sh = src.height;
    const swm1 = sw - 1, shm1 = sh - 1;
    for (let y = 0; y < outH; y++) {
      const v = (y + 0.5) / outH;
      for (let x = 0; x < outW; x++) {
        const u = (x + 0.5) / outW;
        const den = H[6] * u + H[7] * v + 1;
        const sx = (H[0] * u + H[1] * v + H[2]) / den;
        const sy = (H[3] * u + H[4] * v + H[5]) / den;
        const x0 = Math.floor(sx), y0 = Math.floor(sy);
        const fx = sx - x0, fy = sy - y0;
        const dst = (y * outW + x) * 4;
        // Clamped tap coordinates, source offsets and bilinear
        // weights are the same for all three channels: compute them
        // once per pixel instead of rebuilding a taps array (and
        // re-clamping) per channel. Tap order and arithmetic are
        // unchanged, so every output byte is identical.
        const cx0 = Math.max(0, Math.min(swm1, x0));
        const cx1 = Math.max(0, Math.min(swm1, x0 + 1));
        const cy0 = Math.max(0, Math.min(shm1, y0));
        const cy1 = Math.max(0, Math.min(shm1, y0 + 1));
        const o00 = (cy0 * sw + cx0) * 4, o10 = (cy0 * sw + cx1) * 4;
        const o01 = (cy1 * sw + cx0) * 4, o11 = (cy1 * sw + cx1) * 4;
        const w00 = (1 - fx) * (1 - fy), w10 = fx * (1 - fy);
        const w01 = (1 - fx) * fy, w11 = fx * fy;
        out[dst]     = sd[o00]     * w00 + sd[o10]     * w10 + sd[o01]     * w01 + sd[o11]     * w11;
        out[dst + 1] = sd[o00 + 1] * w00 + sd[o10 + 1] * w10 + sd[o01 + 1] * w01 + sd[o11 + 1] * w11;
        out[dst + 2] = sd[o00 + 2] * w00 + sd[o10 + 2] * w10 + sd[o01 + 2] * w01 + sd[o11 + 2] * w11;
        out[dst + 3] = 255;
      }
    }
    return out;
  }

  /* ---------- runtime loading + system check ----------------------- */
  let session = null, loadPromise = null, loadFailed = false;

  function loadScript(src) {
    return new Promise((resolve, reject) => {
      const el = document.createElement('script');
      el.src = src;
      el.onload = resolve;
      el.onerror = () => reject(new Error('runtime load failed'));
      document.head.appendChild(el);
    });
  }

  // Resolves true when the model is ready, false on any failure (the
  // caller then stays on the v40 detector; scanning never breaks).
  function ensureLoaded(onStatus) {
    if (session) return Promise.resolve(true);
    if (loadFailed) return Promise.resolve(false);
    if (loadPromise) return loadPromise;
    loadPromise = (async () => {
      try {
        if (onStatus) onStatus('Loading AI card finder…');
        if (typeof ort === 'undefined') await loadScript(ORT_BASE + 'ort.min.js');
        ort.env.wasm.wasmPaths = ORT_BASE;
        ort.env.wasm.numThreads = 1;
        session = await ort.InferenceSession.create(MODEL_URL, {
          executionProviders: ['wasm'],
          graphOptimizationLevel: 'all',
        });
        return true;
      } catch (e) {
        loadFailed = true;
        session = null;
        return false;
      }
    })();
    return loadPromise;
  }

  async function predict(img) {
    const lb = letterboxTensor(img);
    const tensor = new ort.Tensor('float32', lb.data, [1, 3, SIZE, SIZE]);
    const feeds = {};
    feeds[session.inputNames[0]] = tensor;
    const results = await session.run(feeds);
    const out = results[session.outputNames[0]];
    return decodeOutput(out.data, out.dims, lb, img.width, img.height);
  }

  function cropCentre(img) {
    const f = THRESHOLDS.cropFraction;
    const cw = Math.round(img.width * f), ch = Math.round(img.height * f);
    const x0 = Math.round((img.width - cw) / 2), y0 = Math.round((img.height - ch) / 2);
    const data = new Uint8ClampedArray(cw * ch * 4);
    for (let y = 0; y < ch; y++) {
      const srcOff = ((y + y0) * img.width + x0) * 4;
      data.set(img.data.subarray(srcOff, srcOff + cw * 4), y * cw * 4);
    }
    return { data, width: cw, height: ch };
  }

  // Full system on one frame {data,width,height}: model + wrapper,
  // centre-crop second look when the full frame yields nothing sane.
  // Max 2 model runs. -> {status:'ok'|'partial'|'none', det, ms, runs}
  async function check(img) {
    const t0 = performance.now();
    const aspect = img.width / img.height;
    let dets = annotate(await predict(img), aspect);
    let chosen = selectDetection(dets, aspect);
    let runs = 1;
    if (!chosen) {
      const cropDets = checkCropDetections(await predict(cropCentre(img)),
                                            img.width, img.height);
      chosen = selectDetection(cropDets, aspect);
      runs = 2;
    }
    return {
      status: chosen ? chosen.check.status : 'none',
      det: chosen,
      ms: performance.now() - t0,
      runs,
    };
  }

  const api = {
    ensureLoaded,
    ready: () => !!session,
    failed: () => loadFailed,
    check,
    warpQuad,
    _test: { THRESHOLDS, checkQuad, annotate, selectDetection,
             checkCropDetections, letterboxTensor, decodeOutput,
             homography, cropCentre },
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (typeof window !== 'undefined') window.SpellbinderCardfinder = api;
})();
