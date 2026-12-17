/* Spellbinder word reader (v51) — WORDS FIRST, then art
   (Jakson 2026-12-13 20:24 EST, superseding v44 words-when-weak).
   In AI trial mode the worker preloads when the scanner opens
   and OCR runs on the first stable sample of every presentation.
   Switch off loads zero OCR.

   Jakson's design (2026-12-13): read the words, then look at the
   art. The name (or bottom-left set + collector number) narrows
   the search to one card's printings; the fingerprint art distance
   then picks which printing/art variant it is. Evidence (46 hard
   exam stills, eval/OCR-WORDS-FIRST-2026-12-13.md): bottom-line
   set+number lookup 16/46 exact printing, name fuzzy 11/46, words
   union 22/46 vs fingerprint alone 12/46 top-1. OCR alone also
   produced 2/46 false hits, so OCR never auto-files: it presents
   candidates labelled "Read from card text", and pinning /
   presenting still needs fingerprint agreement (see app.js).

   Engine: tesseract.js 5.1.1 (eng LSTM) from jsDelivr, worker +
   core + traineddata cache-first via the service worker after the
   first preload (~8.8 MB one-time). Pure parse/match helpers are
   exported for the Node exam harness. */
'use strict';

(function () {
  const TESS_VERSION = '5.1.1';
  const TESS_BASE = 'https://cdn.jsdelivr.net/npm/tesseract.js@' + TESS_VERSION + '/dist/';
  const CORE_BASE = 'https://cdn.jsdelivr.net/npm/tesseract.js-core@' + TESS_VERSION;
  const LANG_BASE = 'https://tessdata.projectnaptha.com/4.0.0_fast';

  /* Crop regions on the straightened card (fractions of card size),
     from the prototype that won on the exam stills. */
  const NAME_CROP = { x0: 0.02, x1: 0.98, y0: 0.015, y1: 0.085 };
  // v47 4-read package (identification sprint 2026-12-14, exam
  // stills: 30/46 vs 18/46 shipped-style): name psm6 wide crop +
  // name Otsu-threshold + bottom shipped + bottom psm11, union
  // pool, art picks within pool. More reads than four HURT
  // (pool contamination), so exactly these four.
  const NAME_CROP_WIDE = { x0: 0.02, x1: 0.98, y0: 0.01, y1: 0.11 };
  const BOTTOM_CROP = { x0: 0.02, x1: 0.75, y0: 0.90, y1: 0.998 }; // collector + artist lines; psm 6 (exam: 17/46 hits vs 0 for tight crop/psm7)
  // v48 combined empty-pool rescue (adopted 2026-12-15, exam
  // 30->33/46, 0 regressions): ONLY when the 4-read union pool is
  // empty, two extra reads — wide-bottom strip (psm6) + PaddleOCR
  // name reader matched spaceless. Never fires on a working read,
  // so it cannot contaminate one.
  const BOTTOM_CROP_WIDE = { x0: 0.02, x1: 0.98, y0: 0.90, y1: 0.998 };
  // v49 dual-crop type-line reader (adopted 2026-12-15, exam
  // 23/46 coverage, 0 wrong keywords): Paddle reads the type
  // line at two heights — standard frame + lower special/
  // borderless frame — fuzzy keyword match, SOFT tag penalty
  // only in app.js, never a hard filter, never auto-file.
  // v50 RP-DOWN-0.7 (adopted 2026-12-16, exam 36/46, 0
  // regressions, bundled with direct-630 warp): Paddle DOWN
  // name crop — title text sits lower than NAME_CROP on much
  // of the exam (DOWN standalone truth 22/46 vs BASE 18/46).
  // Every non-agree presentation runs it; app.js unions its
  // spaceless match only at sim >= 0.7 when the base pool is
  // non-empty, ungated (0.6 floor) in empty-pool rescue.
  const NAME_CROP_DOWN = { x0: 0.02, x1: 0.98, y0: 0.03, y1: 0.10 };
  const TYPE_CROP_A = { x0: 0.02, x1: 0.98, y0: 0.535, y1: 0.585 };
  const TYPE_CROP_C = { x0: 0.02, x1: 0.98, y0: 0.565, y1: 0.615 };
  const TYPE_KEYWORDS = { creature: 1, land: 2, artifact: 4,
    enchantment: 8, instant: 16, sorcery: 32, planeswalker: 64,
    battle: 128, kindred: 0 };
  const ORT_VERSION = '1.20.1';
  const ORT_BASE = 'https://cdn.jsdelivr.net/npm/onnxruntime-web@' + ORT_VERSION + '/dist/';
  const PADDLE_MODEL = 'paddle-en-rec.onnx';
  // en_PP-OCRv4_rec dictionary (95 chars); CTC index 0 = blank,
  // 1..95 = these, 96 = space.
  const PADDLE_DICT = '0123456789:;<=>?@ABCDEFGHIJKLMNOPQRSTUVWXYZ[\\]^_`abcdefghijklmnopqrstuvwxyz{|}~!"#$%&\'()*+,-./ ';

  /* ---------- pixel prep: crop -> grayscale autocontrast upscale -- */
  // px: RGBA Uint8ClampedArray of a warped card w x h. Returns
  // {data:RGBA, width, height} ready to draw to a canvas for OCR.
  // Grayscale + percentile autocontrast (2%/98%) + bilinear upscale
  // to ~1000px wide — the prototype prep. Dark text on light frame
  // and light text on dark frame both occur, so no fixed threshold;
  // tesseract's own binarisation handles polarity.
  function prepCrop(px, w, h, crop, targetW, opts) {
    const x0 = Math.max(0, Math.floor(crop.x0 * w));
    const x1 = Math.min(w, Math.ceil(crop.x1 * w));
    const y0 = Math.max(0, Math.floor(crop.y0 * h));
    const y1 = Math.min(h, Math.ceil(crop.y1 * h));
    const cw = Math.max(2, x1 - x0), ch = Math.max(2, y1 - y0);
    const gray = new Float32Array(cw * ch);
    const hist = new Uint32Array(256);
    for (let y = 0; y < ch; y++) {
      for (let x = 0; x < cw; x++) {
        const s = ((y + y0) * w + (x + x0)) * 4;
        const g = px[s] * 0.299 + px[s + 1] * 0.587 + px[s + 2] * 0.114;
        gray[y * cw + x] = g;
        hist[Math.max(0, Math.min(255, Math.round(g)))]++;
      }
    }
    const total = cw * ch;
    let lo = 0, hi = 255, acc = 0;
    for (let i = 0; i < 256; i++) { acc += hist[i]; if (acc >= total * 0.02) { lo = i; break; } }
    acc = 0;
    for (let i = 255; i >= 0; i--) { acc += hist[i]; if (acc >= total * 0.02) { hi = i; break; } }
    const span = Math.max(16, hi - lo);
    // Optional Otsu binarisation (v47 name read #2): threshold on
    // the autocontrasted histogram, polarity preserved.
    let otsuThr = null;
    if (opts && opts.otsu) {
      const hist2 = new Uint32Array(256);
      for (let i = 0; i < total; i++) {
        const v = Math.max(0, Math.min(255, Math.round((gray[i] - lo) * 255 / span)));
        hist2[v]++;
      }
      let sum = 0; for (let i = 0; i < 256; i++) sum += i * hist2[i];
      let sb = 0, wb = 0, best = -1; otsuThr = 127;
      for (let i = 0; i < 256; i++) {
        wb += hist2[i]; if (!wb) continue;
        const wf = total - wb; if (!wf) break;
        sb += i * hist2[i];
        const mb = sb / wb, mf = (sum - sb) / wf;
        const between = wb * wf * (mb - mf) * (mb - mf);
        if (between > best) { best = between; otsuThr = i; }
      }
    }
    const scale = Math.max(1, Math.min(4, (targetW || 1000) / cw));
    const ow = Math.round(cw * scale), oh = Math.round(ch * scale);
    const out = new Uint8ClampedArray(ow * oh * 4);
    // Column sampling terms (xA/xB/fx) are identical on every
    // output row: compute them once instead of per output pixel.
    // Same expressions, same values — only where they are read from
    // changes, so every output byte is identical.
    const colA = new Int32Array(ow), colB = new Int32Array(ow);
    const colFx = new Float64Array(ow);
    for (let x = 0; x < ow; x++) {
      const sx = Math.min(cw - 1, (x + 0.5) / scale - 0.5);
      const xA = Math.max(0, Math.floor(sx));
      colA[x] = xA; colB[x] = Math.min(cw - 1, xA + 1);
      colFx[x] = Math.max(0, Math.min(1, sx - xA));
    }
    for (let y = 0; y < oh; y++) {
      const sy = Math.min(ch - 1, (y + 0.5) / scale - 0.5);
      const yA = Math.max(0, Math.floor(sy)), yB = Math.min(ch - 1, yA + 1);
      const fy = Math.max(0, Math.min(1, sy - yA));
      const rowA = yA * cw, rowB = yB * cw, dstRow = y * ow * 4;
      for (let x = 0; x < ow; x++) {
        const xA = colA[x], xB = colB[x], fx = colFx[x];
        const g = (gray[rowA + xA] * (1 - fx) + gray[rowA + xB] * fx) * (1 - fy) +
                  (gray[rowB + xA] * (1 - fx) + gray[rowB + xB] * fx) * fy;
        let v = Math.max(0, Math.min(255, (g - lo) * 255 / span));
        if (otsuThr != null) v = v > otsuThr ? 255 : 0;
        const d = dstRow + x * 4;
        out[d] = v; out[d + 1] = v; out[d + 2] = v; out[d + 3] = 255;
      }
    }
    return { data: out, width: ow, height: oh };
  }

  /* ---------- text parsing --------------------------------------- */
  function normName(s) {
    return String(s || '').toLowerCase()
      .normalize('NFD').replace(/[̀-ͯ]/g, '')
      .replace(/[^a-z0-9 ]+/g, ' ')
      .replace(/\s+/g, ' ').trim();
  }
  // Bottom-left line shapes: "244/249 GTC · EN", "GTC 244",
  // "0244 R GTC", "244 GTC", star/foil marks, language codes.
  // Extract candidate collector numbers + set-code tokens; the
  // pack lookup decides which combination is real.
  function parseBottom(text) {
    // Targeted repairs only (v47 sprint parse3, measured):
    // rarity prefix M0303, I->1/B->8/O->0 in set-shaped tokens,
    // MAREN->mar prefix, line-aware numbers (plain numbers only
    // from the first two lines; slash/rarity numbers any line).
    // v52 rarity-pair: standalone C/U/R/M token + number on the
    // same line, any line (modern "R 0305" collector line).
    // Permissive edit-1 set fuzzy was measured and REJECTED:
    // false hits exploded 19->34. lookupBottom additionally
    // drops set tokens that are not real sets in the pack.
    const lines = String(text || '').toUpperCase().split(/\n/)
      .map((l) => l.trim()).filter(Boolean);
    const nums = new Set(), sets = new Set();
    lines.forEach((line, li) => {
      const toks = line.replace(/[^A-Z0-9/\u2605*\u00b7.\- ]+/g, ' ')
        .split(/\s+/).filter(Boolean);
      for (let ti = 0; ti < toks.length; ti++) {
        const t = toks[ti];
        let m;
        if ((m = t.match(/^0*(\d{1,4})\/\d{1,4}$/))) nums.add(String(+m[1]));
        else if ((m = t.match(/^[A-Z]0*(\d{2,4})$/))) nums.add(String(+m[1]));
        else if (li <= 1 && /^0*\d{1,4}[A-Z]?$/.test(t) && /\d/.test(t)) {
          const n = String(parseInt(t, 10));
          if (!/^(19|20)\d\d$/.test(n)) nums.add(n);
          if (/[A-Z]$/.test(t)) nums.add(t.replace(/^0+/, ''));
        }
        if (/^[CURM]$/.test(t) && ti + 1 < toks.length &&
            /^0*\d{1,4}[A-Z]?$/.test(toks[ti + 1]) &&
            /\d/.test(toks[ti + 1])) {
          const n = String(parseInt(toks[ti + 1], 10));
          if (!/^(19|20)\d\d$/.test(n)) {
            nums.add(n);
            if (/[A-Z]$/.test(toks[ti + 1])) {
              nums.add(toks[ti + 1].replace(/^0+/, ''));
            }
          }
        }
        if (/^[A-Z][A-Z0-9]{2,4}$/.test(t)) sets.add(t.toLowerCase());
        if (/^[A-Z][IBO]\d$/.test(t) || /^[A-Z]\d[IBO]$/.test(t)) {
          sets.add(t.replace(/I/g, '1').replace(/B/g, '8')
            .replace(/O/g, '0').toLowerCase());
        }
        if (/^[A-Z]I\d\d$/.test(t)) sets.add((t[0] + '1' + t.slice(2)).toLowerCase());
        if (/^[A-Z]{4,6}$/.test(t)) sets.add(t.slice(0, 3).toLowerCase());
      }
    });
    // Digit-swapped variants (0/O, 1/I, 5/S); real-set filter in
    // lookupBottom keeps these honest.
    const variants = new Set(sets);
    for (const s of sets) {
      variants.add(s.replace(/0/g, 'o').replace(/1/g, 'i').replace(/5/g, 's'));
    }
    return { numbers: Array.from(nums), sets: Array.from(variants),
             raw: String(text || '').trim() };
  }
  function parseNameText(text) {
    // First line, letters/spaces/apostrophes/commas only, trimmed
    // of mana-cost junk at the end.
    const line = String(text || '').split(/\n/)[0] || '';
    return line.replace(/[^A-Za-zÀ-ÿ'’,\- ]+/g, ' ').replace(/\s+/g, ' ').trim();
  }

  /* ---------- pack indexes + lookup ------------------------------ */
  // meta: [{id,name,set,cn,lang}] (fingerprint pack meta)
  function buildIndex(meta) {
    const bySetCn = new Map(), byName = new Map(), byToken = new Map(), realSets = new Set();
    // normName is a pure function of the name, and printings share
    // names heavily (120,045 pack rows, ~38.8k distinct names), so
    // memoise it per distinct name instead of re-running the
    // normalize/regex chain for every printing. This build runs
    // on the first words-first OCR attempt of a session, in front
    // of the first word read.
    const normCache = new Map();
    meta.forEach((m, i) => {
      realSets.add(m.set);
      const key = m.set + '|' + String(m.cn).replace(/^0+(?=\d)/, '');
      if (!bySetCn.has(key)) bySetCn.set(key, []);
      bySetCn.get(key).push(i);
      let nn = normCache.get(m.name);
      if (nn === undefined) { nn = normName(m.name); normCache.set(m.name, nn); }
      if (!byName.has(nn)) byName.set(nn, { name: m.name, idx: [] });
      byName.get(nn).idx.push(i);
    });
    for (const [nn, entry] of byName) {
      for (const tok of new Set(nn.split(' '))) {
        if (tok.length < 3) continue;
        if (!byToken.has(tok)) byToken.set(tok, []);
        byToken.get(tok).push(nn);
      }
    }
    // tokenKeys/tokenRows: the token index as parallel arrays, in
    // byToken's insertion order. fuzzyName's short-token neighbour
    // scan walks all ~21k tokens per short query token; iterating
    // the Map allocates a [key, value] pair per entry per scan,
    // while the arrays are built once here and indexed directly.
    // prefixKeys/prefixRows (v51 truncated-prefix union): distinct
    // names by space-stripped normName, sorted, so a truncated
    // Paddle read can binary-search its whole prefix family.
    const prefixPairs = Array.from(byName.entries())
      .map(([nn, entry]) => [nn.replace(/ /g, ''), entry])
      .sort((a, b) => a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0);
    return { bySetCn, byName, byToken, realSets,
             tokenKeys: Array.from(byToken.keys()),
             tokenRows: Array.from(byToken.values()),
             prefixKeys: prefixPairs.map((p) => p[0]),
             prefixRows: prefixPairs.map((p) => p[1]),
             metaName: (i) => meta[i] && meta[i].name };
  }
  // Exact printing lookup from parsed bottom line. Returns pack
  // indexes (may be several languages of same set+number).
  function lookupBottom(index, parsed) {
    const hits = [];
    for (const set of parsed.sets) {
      if (index.realSets && !index.realSets.has(set)) continue;
      for (const num of parsed.numbers) {
        const rows = index.bySetCn.get(set + '|' + num);
        if (rows) for (const i of rows) if (!hits.includes(i)) hits.push(i);
      }
    }
    return hits;
  }
  function levenshtein(a, b) {
    if (a === b) return 0;
    const la = a.length, lb = b.length;
    if (!la) return lb; if (!lb) return la;
    let prev = new Uint16Array(lb + 1), cur = new Uint16Array(lb + 1);
    for (let j = 0; j <= lb; j++) prev[j] = j;
    for (let i = 1; i <= la; i++) {
      cur[0] = i;
      for (let j = 1; j <= lb; j++) {
        cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1,
                          prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      }
      const t = prev; prev = cur; cur = t;
    }
    return prev[lb];
  }
  // Edit distance <= 1 test without the DP table: equal lengths
  // need at most one substitution (Hamming <= 1); lengths one
  // apart need the shorter to match the longer with one skipped
  // character. Exactly equivalent to levenshtein(a, b) <= 1, but
  // allocates nothing and exits at the second mismatch — the
  // short-token neighbour scan in fuzzyName runs this against
  // every token in the index.
  function withinOneEdit(a, b) {
    const la = a.length, lb = b.length;
    if (Math.abs(la - lb) > 1) return false;
    if (la === lb) {
      let diff = 0;
      for (let i = 0; i < la; i++) {
        if (a[i] !== b[i] && ++diff > 1) return false;
      }
      return true;
    }
    const s = la < lb ? a : b, l = la < lb ? b : a;
    let i = 0, j = 0, skipped = false;
    while (i < s.length) {
      if (s[i] === l[j]) { i++; j++; }
      else if (!skipped) { skipped = true; j++; }
      else return false;
    }
    return true;
  }
  // Exact edit distance when it is below `limit`; otherwise some
  // value >= limit, returned as soon as a whole DP row proves the
  // final distance cannot come back under it (the row minimum
  // never exceeds the final distance: an optimal alignment of the
  // full strings restricts to an alignment of the row's prefix
  // costing no more). fuzzyName only needs to know whether a
  // candidate beats the current best, so candidates that cannot
  // stop paying for the rest of the table.
  function levenshteinBelow(a, b, limit) {
    if (a === b) return 0;
    const la = a.length, lb = b.length;
    if (!la) return lb; if (!lb) return la;
    let prev = new Uint16Array(lb + 1), cur = new Uint16Array(lb + 1);
    for (let j = 0; j <= lb; j++) prev[j] = j;
    for (let i = 1; i <= la; i++) {
      cur[0] = i;
      let rowMin = i;
      for (let j = 1; j <= lb; j++) {
        const v = Math.min(prev[j] + 1, cur[j - 1] + 1,
                          prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
        cur[j] = v;
        if (v < rowMin) rowMin = v;
      }
      if (rowMin >= limit) return rowMin;
      const t = prev; prev = cur; cur = t;
    }
    return prev[lb];
  }
  function nameSimilarity(a, b) {
    const na = normName(a), nb = normName(b);
    if (!na || !nb) return 0;
    return 1 - levenshtein(na, nb) / Math.max(na.length, nb.length);
  }
  // Fuzzy name match, token-indexed candidates only (never a full
  // 30k-name scan). Returns {name, idx, sim} best or null.
  function fuzzyName(index, text, minSim) {
    const nn = normName(parseNameText(text));
    if (nn.length < 3) return null;
    const cand = new Set();
    for (const tok of nn.split(' ')) {
      if (tok.length < 3) continue;
      const rows = index.byToken.get(tok);
      if (rows) for (const r of rows) cand.add(r);
      // one-edit token neighbours for short tokens OCR mangles
      if (tok.length <= 5) {
        // Same tokens, same order as iterating index.byToken (so
        // candidate insertion order — and therefore tie-breaking —
        // is unchanged); the parallel arrays just avoid allocating
        // a Map entry pair per token per scan. The fallback covers
        // an index built without them.
        const tKeys = index.tokenKeys || Array.from(index.byToken.keys());
        const tRows = index.tokenRows || Array.from(index.byToken.values());
        for (let ti = 0; ti < tKeys.length; ti++) {
          if (withinOneEdit(tKeys[ti], tok)) {
            for (const r of tRows[ti]) cand.add(r);
          }
        }
      }
    }
    let best = null;
    const nnLen = nn.length;
    for (const c of cand) {
      // Length bound: edit distance is at least the length
      // difference, so this candidate's similarity cannot exceed
      // 1 - |nnLen - c.length| / max. If that bound does not beat
      // the current best, the full distance cannot either (ties
      // keep the earlier candidate), so skip computing it. Common
      // tokens ("the") pull in thousands of candidates; most are
      // pruned here once a decent match is found.
      if (best && 1 - Math.abs(nnLen - c.length) / Math.max(nnLen, c.length) <= best.sim) continue;
      const maxLen = Math.max(nnLen, c.length);
      // Beating the best needs sim > best.sim, i.e. distance below
      // (1 - best.sim) * maxLen; at or above that bound the exact
      // distance cannot change the outcome (ties keep the earlier
      // candidate), so let the DP bail out early. The guard below
      // compares against the same bound, so a bailed-out distance
      // is never turned into a similarity.
      const limit = best ? (1 - best.sim) * maxLen : Infinity;
      const dist = levenshteinBelow(nn, c, limit);
      if (dist >= limit) continue;
      const sim = 1 - dist / maxLen;
      if (!best || sim > best.sim) {
        const entry = index.byName.get(c);
        best = { name: entry.name, idx: entry.idx.slice(), sim };
      }
    }
    return best && best.sim >= (minSim != null ? minSim : 0.6) ? best : null;
  }

  // Spaceless name match for the Paddle rescue read: it often
  // drops spaces ("SwifteingGreaves"), and shipped fuzzyName only
  // scored 10/46 standalone on its output vs 18/46 spaceless —
  // this matcher is load-bearing. Best nameSimilarity over
  // space-stripped normName of distinct pack names, >= 0.6.
  // Length-bound pruning keeps the 38k-name scan cheap; it runs
  // only on empty-pool presentations.
  function fuzzyNameSpaceless(index, text, minSim) {
    const q = normName(parseNameText(text)).replace(/ /g, '');
    if (q.length < 3) return null;
    const thr = minSim != null ? minSim : 0.6;
    let best = null;
    for (const [nn, entry] of index.byName) {
      const c = nn.replace(/ /g, '');
      const maxLen = Math.max(q.length, c.length);
      if (1 - Math.abs(q.length - c.length) / maxLen < thr) continue;
      if (best && 1 - Math.abs(q.length - c.length) / maxLen <= best.sim) continue;
      const limit = best ? (1 - best.sim) * maxLen : Infinity;
      const dist = levenshteinBelow(q, c, limit);
      if (dist >= limit) continue;
      const sim = 1 - dist / maxLen;
      if (!best || sim > best.sim) {
        best = { name: entry.name, idx: entry.idx.slice(), sim };
      }
    }
    return best && best.sim >= thr ? best : null;
  }

  // v51 truncated-prefix name union (PFX-PADDLE, adopted
  // 2026-12-16, exam 37/46 vs v50 36/46, 0 regressions): a Paddle
  // name read that already passed its sim gate in app.js may be a
  // truncated title ("lightnin" fuzzy-matched Lightning, truth
  // Lightning Bolt never entered the pool). When the space-stripped
  // read is at least 6 chars and a strict prefix of longer card
  // names, return ALL those names' printings to union into the
  // pool alongside the single best fuzzy match; art distance picks
  // within the pool, look-alikes stay picks, never auto-file. No
  // cap — the tested design has none. Binary search over the
  // sorted spaceless names built in buildIndex.
  function prefixNamePrintings(index, text) {
    const q = normName(text).replace(/ /g, '');
    if (q.length < 6 || !index.prefixKeys) return { q, names: 0, idx: [] };
    const keys = index.prefixKeys;
    let lo = 0, hi = keys.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (keys[mid] < q) lo = mid + 1; else hi = mid;
    }
    const idx = [];
    let names = 0;
    for (let j = lo; j < keys.length && keys[j].startsWith(q); j++) {
      if (keys[j].length > q.length) {
        names++;
        for (const i of index.prefixRows[j].idx) idx.push(i);
      }
    }
    return { q, names, idx };
  }

  /* ---------- worker (browser only) ------------------------------ */
  let worker = null, loadPromise = null, loadFailed = false;
  function loadScript(src) {
    return new Promise((resolve, reject) => {
      const el = document.createElement('script');
      el.src = src;
      el.onload = resolve;
      el.onerror = () => reject(new Error('ocr runtime load failed'));
      document.head.appendChild(el);
    });
  }
  function ensureLoaded(onStatus) {
    if (worker) return Promise.resolve(true);
    if (loadFailed) return Promise.resolve(false);
    if (loadPromise) return loadPromise;
    loadPromise = (async () => {
      try {
        if (onStatus) onStatus('Preparing word reader… (one-time download)');
        if (typeof Tesseract === 'undefined') await loadScript(TESS_BASE + 'tesseract.min.js');
        worker = await Tesseract.createWorker('eng', 1, {
          workerPath: TESS_BASE + 'worker.min.js',
          corePath: CORE_BASE,
          langPath: LANG_BASE,
        });
        // v48: preload the Paddle rescue model with the word
        // reader; its failure never fails the word reader.
        ensurePaddleLoaded();
        return true;
      } catch (e) {
        loadFailed = true; worker = null;
        return false;
      }
    })();
    return loadPromise;
  }
  /* ---------- PaddleOCR rescue name reader (v48) ----------------- */
  let paddleSession = null, paddlePromise = null, paddleFailed = false;
  // Preloaded alongside the word reader in AI mode (7.7MB model,
  // SW-cached after first fetch) so an empty-pool rescue never
  // pays a download mid-scan. Failure only disables the rescue;
  // the normal 4-read path never depends on it.
  function ensurePaddleLoaded() {
    if (paddleSession) return Promise.resolve(true);
    if (paddleFailed) return Promise.resolve(false);
    if (paddlePromise) return paddlePromise;
    paddlePromise = (async () => {
      try {
        if (typeof ort === 'undefined') await loadScript(ORT_BASE + 'ort.min.js');
        ort.env.wasm.wasmPaths = ORT_BASE;
        ort.env.wasm.numThreads = 1;
        paddleSession = await ort.InferenceSession.create(PADDLE_MODEL, {
          executionProviders: ['wasm'],
          graphOptimizationLevel: 'all',
        });
        return true;
      } catch (e) { paddleFailed = true; paddleSession = null; return false; }
    })();
    return paddlePromise;
  }
  // Name crop + 10px white pad, height 48 (width clamped 16-640),
  // normalized (x/255 - 0.5)/0.5, CTC greedy decode — exactly the
  // preprocessing the exam measured (run_paddle.py).
  async function paddleReadCrop(px, w, h, crop, kind) {
    if (!paddleSession) return null;
    const x0 = Math.floor(crop.x0 * w), x1 = Math.ceil(crop.x1 * w);
    const y0 = Math.floor(crop.y0 * h), y1 = Math.ceil(crop.y1 * h);
    const cw = x1 - x0 + 20, ch = y1 - y0 + 20;
    const nw = Math.max(16, Math.min(640, Math.round(48 * cw / ch)));
    const data = new Float32Array(3 * 48 * nw);
    for (let y = 0; y < 48; y++) {
      const sy = Math.min(ch - 1, Math.floor((y + 0.5) * ch / 48)) - 10;
      for (let x = 0; x < nw; x++) {
        const sx = Math.min(cw - 1, Math.floor((x + 0.5) * cw / nw)) - 10;
        let r = 255, g = 255, b = 255;
        if (sx >= 0 && sy >= 0 && sx < x1 - x0 && sy < y1 - y0) {
          const s = ((y0 + sy) * w + (x0 + sx)) * 4;
          r = px[s]; g = px[s + 1]; b = px[s + 2];
        }
        const d = y * nw + x;
        data[d] = (r / 255 - 0.5) / 0.5;
        data[48 * nw + d] = (g / 255 - 0.5) / 0.5;
        data[2 * 48 * nw + d] = (b / 255 - 0.5) / 0.5;
      }
    }
    const tensor = new ort.Tensor('float32', data, [1, 3, 48, nw]);
    const feeds = {};
    feeds[paddleSession.inputNames[0]] = tensor;
    const out = (await paddleSession.run(feeds))[paddleSession.outputNames[0]];
    const steps = out.dims[1], classes = out.dims[2];
    let text = '', last = -1, confSum = 0, confN = 0;
    for (let i = 0; i < steps; i++) {
      let bi = 0, bv = -Infinity;
      for (let c = 0; c < classes; c++) {
        const v = out.data[i * classes + c];
        if (v > bv) { bv = v; bi = c; }
      }
      if (bi !== 0 && bi !== last && bi <= PADDLE_DICT.length + 1) {
        text += bi <= PADDLE_DICT.length ? PADDLE_DICT[bi - 1] : ' '; confSum += bv; confN++;
      }
      last = bi;
    }
    return { kind: kind || 'paddle-name', text: text.trim(),
             conf: confN ? confSum / confN * 100 : 0 };
  }

  function paddleReadName(px, w, h) {
    return paddleReadCrop(px, w, h, NAME_CROP, 'paddle-name');
  }
  function paddleReadNameDown(px, w, h) {
    return paddleReadCrop(px, w, h, NAME_CROP_DOWN, 'paddle-name-down');
  }
  // Fuzzy type-keyword match, exact port of the exam harness
  // (typeline-dual run_dual.py): spaceless alpha text, exact
  // substring, plus for keywords length>=7 a sliding window
  // (len-2..len) with Levenshtein ratio >= 0.70.
  function lev(a, b) {
    let dp = []; for (let j = 0; j <= b.length; j++) dp.push(j);
    for (let i = 1; i <= a.length; i++) {
      const nd = [i];
      for (let j = 1; j <= b.length; j++) {
        nd.push(Math.min(dp[j] + 1, nd[j - 1] + 1,
          dp[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)));
      }
      dp = nd;
    }
    return dp[b.length];
  }
  function matchTypeKeywords(texts) {
    const found = [];
    for (const t of texts || []) {
      const flat = String(t || '').toLowerCase().replace(/[^a-z]/g, '');
      if (!flat) continue;
      for (const kw of Object.keys(TYPE_KEYWORDS)) {
        if (found.includes(kw)) continue;
        if (flat.includes(kw)) { found.push(kw); continue; }
        const L = kw.length;
        if (L < 7) continue;
        let hit = false;
        for (const wl of [L - 2, L - 1, L]) {
          for (let i = 0; i + wl <= flat.length && !hit; i++) {
            if (1 - lev(flat.slice(i, i + wl), kw) / L >= 0.70) hit = true;
          }
          if (hit) break;
        }
        if (hit) found.push(kw);
      }
    }
    return found;
  }
  // Two Paddle line reads; failure returns [] (bonus only).
  async function paddleReadType(px, w, h) {
    try {
      if (!await ensurePaddleLoaded()) return { types: [], texts: [] };
      const a = await paddleReadCrop(px, w, h, TYPE_CROP_A, 'paddle-type');
      const c = await paddleReadCrop(px, w, h, TYPE_CROP_C, 'paddle-type');
      const texts = [a && a.text, c && c.text].filter(Boolean);
      return { types: matchTypeKeywords(texts), texts };
    } catch (e) { return { types: [], texts: [] }; }
  }

  function pixelsToDataUrl(img) {
    const c = document.createElement('canvas');
    c.width = img.width; c.height = img.height;
    const ctx = c.getContext('2d');
    ctx.putImageData(new ImageData(img.data, img.width, img.height), 0, 0);
    return c.toDataURL('image/png');
  }
  // OCR both crops of a warped card (RGBA px, w x h). Bottom line
  // first (the strong signal), then name band. Sequential on one
  // worker; each crop ~0.15-0.8 s. Returns {bottomText, nameText, ms}
  // or null on any failure — scanning never breaks on OCR.
  async function readCard(px, w, h, index) {
    if (!worker) return null;
    const t0 = performance.now();
    const reads = [];
    async function one(kind, dataUrl, psm) {
      await worker.setParameters({ tessedit_pageseg_mode: psm });
      const r = await worker.recognize(dataUrl);
      const rec = { kind, text: (r.data.text || '').trim(), conf: r.data.confidence };
      reads.push(rec);
      return rec;
    }
    try {
      // v50 direct-630 warp: prep targets back to the measured
      // geometry (name 1100w, bottom 900w, wide-bottom 1200w).
      const nameWide = await one('name',
        pixelsToDataUrl(prepCrop(px, w, h, NAME_CROP_WIDE, 1100)), '6');
      // The psm-11 bottom re-read below uses the identical crop:
      // prep + PNG-encode it once here and reuse the data URL, so
      // a non-agreeing presentation does not redo both for the
      // same pixels (only the page-seg mode differs).
      const bottomUrl = pixelsToDataUrl(prepCrop(px, w, h, BOTTOM_CROP, 900));
      const bottomShip = await one('bottom', bottomUrl, '6');
      // Early exit: first name + bottom already agree on one card
      // (bottom hits all carry the fuzzy-matched name) — the two
      // extra reads cannot change the pool, skip them for latency.
      let agree = false;
      if (index) {
        const hits = lookupBottom(index, parseBottom(bottomShip.text));
        const nm = fuzzyName(index, nameWide.text, 0.6);
        if (hits.length && nm) {
          const names = new Set(hits.map((i) => index.byName &&
            (index.metaName ? index.metaName(i) : null)));
          agree = names.size === 1 && names.has(nm.name);
        }
      }
      if (!agree) {
        await one('name',
          pixelsToDataUrl(prepCrop(px, w, h, NAME_CROP, 1100, { otsu: true })), '7');
        await one('bottom', bottomUrl, '11');
      }
      // v48 rescue + v50 RP-DOWN-0.7: Paddle DOWN name read on
      // every non-agree presentation (agree pool is already one
      // agreed card; like the type read it is skipped there).
      // Empty base pool: rescue = wide-bottom + BASE + DOWN,
      // ungated at the 0.6 matcher floor. Non-empty pool: DOWN
      // only, and app.js unions it only at sim >= 0.7 (low-sim
      // partial reads are the ones that steal picks).
      let rescue = false;
      if (!agree && index) {
        const poolEmpty = !reads.some((r) =>
          (r.kind === 'bottom' &&
            lookupBottom(index, parseBottom(r.text)).length) ||
          (r.kind === 'name' && fuzzyName(index, r.text, 0.6)));
        if (poolEmpty) {
          rescue = true;
          await one('bottom',
            pixelsToDataUrl(prepCrop(px, w, h, BOTTOM_CROP_WIDE, 1200)), '6');
        }
        try {
          if (await ensurePaddleLoaded()) {
            if (poolEmpty) {
              const pr = await paddleReadName(px, w, h);
              if (pr) reads.push(pr);
            }
            const pd = await paddleReadNameDown(px, w, h);
            if (pd) reads.push(pd);
          }
        } catch (e) { /* Paddle failure never breaks scanning */ }
      }
      // v49 type-line: skip only on agree (pool is one card,
      // a soft tag cannot change the pick); otherwise two
      // extra Paddle reads (~0.3s VM) for the soft penalty.
      let typeRead = { types: [], texts: [] };
      if (!agree) typeRead = await paddleReadType(px, w, h);
      const nameTexts = reads.filter((r) => r.kind === 'name').map((r) => r.text);
      const bottomTexts = reads.filter((r) => r.kind === 'bottom').map((r) => r.text);
      return {
        reads, nameTexts, bottomTexts, earlyExit: agree, rescue,
        types: typeRead.types, typeTexts: typeRead.texts,
        bottomText: bottomTexts[0] || '', nameText: nameTexts[0] || '',
        ms: performance.now() - t0,
      };
    } catch (e) { return null; }
  }

  const api = {
    ensureLoaded, readCard, prepCrop, parseBottom, parseNameText,
    buildIndex, lookupBottom, fuzzyName, fuzzyNameSpaceless,
    prefixNamePrintings,
    nameSimilarity, normName, ensurePaddleLoaded, matchTypeKeywords,
    TYPE_KEYWORDS, TYPE_CROP_A, TYPE_CROP_C,
    NAME_CROP, NAME_CROP_WIDE, NAME_CROP_DOWN, BOTTOM_CROP, BOTTOM_CROP_WIDE,
    ready: () => !!worker, failed: () => loadFailed,
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (typeof window !== 'undefined') window.SpellbinderOcr = api;
})();
