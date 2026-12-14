/* Spellbinder word reader (v47) — WORDS FIRST, then art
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
    // Permissive edit-1 set fuzzy was measured and REJECTED:
    // false hits exploded 19->34. lookupBottom additionally
    // drops set tokens that are not real sets in the pack.
    const lines = String(text || '').toUpperCase().split(/\n/)
      .map((l) => l.trim()).filter(Boolean);
    const nums = new Set(), sets = new Set();
    lines.forEach((line, li) => {
      const toks = line.replace(/[^A-Z0-9/\u2605*\u00b7.\- ]+/g, ' ')
        .split(/\s+/).filter(Boolean);
      for (const t of toks) {
        let m;
        if ((m = t.match(/^0*(\d{1,4})\/\d{1,4}$/))) nums.add(String(+m[1]));
        else if ((m = t.match(/^[A-Z]0*(\d{2,4})$/))) nums.add(String(+m[1]));
        else if (li <= 1 && /^0*\d{1,4}[A-Z]?$/.test(t) && /\d/.test(t)) {
          const n = String(parseInt(t, 10));
          if (!/^(19|20)\d\d$/.test(n)) nums.add(n);
          if (/[A-Z]$/.test(t)) nums.add(t.replace(/^0+/, ''));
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
    meta.forEach((m, i) => {
      realSets.add(m.set);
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
    return { bySetCn, byName, byToken, realSets, metaName: (i) => meta[i] && meta[i].name };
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
  async function readCard(px, w, h, index) {
    if (!worker) return null;
    const t0 = performance.now();
    const reads = [];
    async function one(kind, img, psm) {
      await worker.setParameters({ tessedit_pageseg_mode: psm });
      const r = await worker.recognize(pixelsToDataUrl(img));
      const rec = { kind, text: (r.data.text || '').trim(), conf: r.data.confidence };
      reads.push(rec);
      return rec;
    }
    try {
      // Prep targets scaled with the 945x1320 warp (v47 camera
      // pixel path): name 1500w, bottom 1250w.
      const nameWide = await one('name', prepCrop(px, w, h, NAME_CROP_WIDE, 1500), '6');
      const bottomShip = await one('bottom', prepCrop(px, w, h, BOTTOM_CROP, 1250), '6');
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
        await one('name', prepCrop(px, w, h, NAME_CROP, 1500, { otsu: true }), '7');
        await one('bottom', prepCrop(px, w, h, BOTTOM_CROP, 1250), '11');
      }
      const nameTexts = reads.filter((r) => r.kind === 'name').map((r) => r.text);
      const bottomTexts = reads.filter((r) => r.kind === 'bottom').map((r) => r.text);
      return {
        reads, nameTexts, bottomTexts, earlyExit: agree,
        bottomText: bottomTexts[0] || '', nameText: nameTexts[0] || '',
        ms: performance.now() - t0,
      };
    } catch (e) { return null; }
  }

  const api = {
    ensureLoaded, readCard, prepCrop, parseBottom, parseNameText,
    buildIndex, lookupBottom, fuzzyName, nameSimilarity, normName,
    NAME_CROP, NAME_CROP_WIDE, BOTTOM_CROP,
    ready: () => !!worker, failed: () => loadFailed,
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (typeof window !== 'undefined') window.SpellbinderOcr = api;
})();
