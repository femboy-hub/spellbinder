/* Spellbinder word reader (v46) — WORDS FIRST, then art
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
  const BOTTOM_CROP = { x0: 0.02, x1: 0.75, y0: 0.90, y1: 0.998 }; // collector + artist lines; psm 6 (exam: 17/46 hits vs 0 for tight crop/psm7)

  /* ---------- pixel prep: crop -> grayscale autocontrast upscale -- */
  // px: RGBA Uint8ClampedArray of a warped card w x h. Returns
  // {data:RGBA, width, height} ready to draw to a canvas for OCR.
  // Grayscale + percentile autocontrast (2%/98%) + bilinear upscale
  // to ~1000px wide — the prototype prep. Dark text on light frame
  // and light text on dark frame both occur, so no fixed threshold;
  // tesseract's own binarisation handles polarity.
  function prepCrop(px, w, h, crop, targetW) {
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
    const scale = Math.max(1, Math.min(4, (targetW || 1000) / cw));
    const ow = Math.round(cw * scale), oh = Math.round(ch * scale);
    const out = new Uint8ClampedArray(ow * oh * 4);
    for (let y = 0; y < oh; y++) {
      const sy = Math.min(ch - 1, (y + 0.5) / scale - 0.5);
      const yA = Math.max(0, Math.floor(sy)), yB = Math.min(ch - 1, yA + 1);
      const fy = Math.max(0, Math.min(1, sy - yA));
      for (let x = 0; x < ow; x++) {
        const sx = Math.min(cw - 1, (x + 0.5) / scale - 0.5);
        const xA = Math.max(0, Math.floor(sx)), xB = Math.min(cw - 1, xA + 1);
        const fx = Math.max(0, Math.min(1, sx - xA));
        const g = (gray[yA * cw + xA] * (1 - fx) + gray[yA * cw + xB] * fx) * (1 - fy) +
                  (gray[yB * cw + xA] * (1 - fx) + gray[yB * cw + xB] * fx) * fy;
        const v = Math.max(0, Math.min(255, (g - lo) * 255 / span));
        const d = (y * ow + x) * 4;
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
    const raw = String(text || '').toUpperCase();
    const tokens = raw.replace(/[^A-Z0-9/★*·.\- ]+/g, ' ').split(/\s+/).filter(Boolean);
    const numbers = [], sets = [];
    for (const t of tokens) {
      const slash = t.match(/^0*(\d{1,4})\/\d{1,4}$/);
      if (slash) { numbers.push(String(parseInt(slash[1], 10))); continue; }
      if (/^0*\d{1,4}[A-Z]?$/.test(t) && /\d/.test(t)) {
        numbers.push(String(parseInt(t, 10)));
        if (/[A-Z]$/.test(t)) numbers.push(t.replace(/^0+/, ''));
        continue;
      }
      if (/^[A-Z][A-Z0-9]{2,4}$/.test(t)) sets.push(t.toLowerCase());
      const tail = t.match(/^[A-Z]{2,3}0*(\d{3,4})$/); // MO303-style; C18 is a set, not cn 18
      if (tail && t.length > tail[1].length) numbers.push(String(parseInt(tail[1], 10)));
    }
    // OCR confusions on set codes are common (0/O, 1/I, 5/S): also
    // offer digit-swapped variants; lookup validates against pack.
    const variants = new Set(sets);
    for (const s of sets) {
      variants.add(s.replace(/0/g, 'o').replace(/1/g, 'i').replace(/5/g, 's'));
    }
    // Copyright years (©2026) OCR as collector numbers and create
    // false hits; drop plain year-like numbers when a real
    // collector number is also present.
    let nums = Array.from(new Set(numbers));
    const nonYear = nums.filter((n) => !/^(19|20)\d\d$/.test(n));
    if (nonYear.length) nums = nonYear;
    return { numbers: nums,
             sets: Array.from(variants), raw: String(text || '').trim() };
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
    const bySetCn = new Map(), byName = new Map(), byToken = new Map();
    meta.forEach((m, i) => {
      const key = m.set + '|' + String(m.cn).replace(/^0+(?=\d)/, '');
      if (!bySetCn.has(key)) bySetCn.set(key, []);
      bySetCn.get(key).push(i);
      const nn = normName(m.name);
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
    return { bySetCn, byName, byToken };
  }
  // Exact printing lookup from parsed bottom line. Returns pack
  // indexes (may be several languages of same set+number).
  function lookupBottom(index, parsed) {
    const hits = [];
    for (const set of parsed.sets) {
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
        for (const [t, rows2] of index.byToken) {
          if (Math.abs(t.length - tok.length) <= 1 && levenshtein(t, tok) <= 1) {
            for (const r of rows2) cand.add(r);
          }
        }
      }
    }
    let best = null;
    for (const c of cand) {
      const sim = 1 - levenshtein(nn, c) / Math.max(nn.length, c.length);
      if (!best || sim > best.sim) {
        const entry = index.byName.get(c);
        best = { name: entry.name, idx: entry.idx.slice(), sim };
      }
    }
    return best && best.sim >= (minSim != null ? minSim : 0.6) ? best : null;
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
        return true;
      } catch (e) {
        loadFailed = true; worker = null;
        return false;
      }
    })();
    return loadPromise;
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
  async function readCard(px, w, h) {
    if (!worker) return null;
    const t0 = performance.now();
    try {
      const bottomImg = prepCrop(px, w, h, BOTTOM_CROP, 900);
      await worker.setParameters({ tessedit_pageseg_mode: '6' });
      const b = await worker.recognize(pixelsToDataUrl(bottomImg));
      await worker.setParameters({ tessedit_pageseg_mode: '7' });
      const nameImg = prepCrop(px, w, h, NAME_CROP, 1100);
      const n = await worker.recognize(pixelsToDataUrl(nameImg));
      return {
        bottomText: (b.data.text || '').trim(),
        nameText: (n.data.text || '').trim(),
        bottomConf: b.data.confidence, nameConf: n.data.confidence,
        ms: performance.now() - t0,
      };
    } catch (e) { return null; }
  }

  const api = {
    ensureLoaded, readCard, prepCrop, parseBottom, parseNameText,
    buildIndex, lookupBottom, fuzzyName, nameSimilarity, normName,
    NAME_CROP, BOTTOM_CROP,
    ready: () => !!worker, failed: () => loadFailed,
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (typeof window !== 'undefined') window.SpellbinderOcr = api;
})();
