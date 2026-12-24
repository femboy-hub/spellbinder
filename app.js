/* Spellbinder — Phase 1 front end.
   Vanilla JS + Supabase JS v2. All data access goes through the anon key and
   the signed-in user's session; Postgres RLS enforces who can see what. */
'use strict';
const APP_VERSION = 'v76'; // shown in Profile + scanner status; keep in sync with sw.js CACHE

/* ---------------- helpers ---------------- */
const $ = (sel, root) => (root || document).querySelector(sel);
const $$ = (sel, root) => Array.from((root || document).querySelectorAll(sel));
// Single-pass escape: the old form ran five chained replace passes
// over the whole string (five scans and four intermediate strings
// per call), and esc is called for every field of every candidate
// row and presentation the scanner paints, per burst rebuild. One
// regex pass with a per-match lookup produces the identical output:
// each original character maps independently to the same entity —
// the sequential passes never re-processed an inserted entity
// (the & pass ran first, and no later pass matches characters an
// entity contains), and a single pass over the original string
// likewise never sees its own replacements.
const ESC_MAP = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const esc = (s) => String(s == null ? '' : s)
  .replace(/[&<>"']/g, (ch) => ESC_MAP[ch]);
/* Price display market (v21 — Jakson's Nov 10 idea, ported from the Card
   Binders app): profiles.price_market picks which market's money prices
   are shown in. Stored prices stay USD; EUR/JPY display converts at the
   day's FX rate (fetched once per session) and the profile control says
   so. Source prices inside the card dialog are always shown natively. */
const MARKETS = {
  usd_tcgplayer: { cur: 'USD', sym: '$', label: 'USD · TCGplayer' },
  eur_cardmarket: { cur: 'EUR', sym: '€', label: 'EUR · Cardmarket' },
  jpy_hareruya: { cur: 'JPY', sym: '¥', label: 'JPY · Hareruya' }
};
let fxRates = null; // { EUR: per-USD, JPY: per-USD }
function priceMarket() {
  const key = (typeof state !== 'undefined' && state.profile && state.profile.price_market) || 'usd_tcgplayer';
  return MARKETS[key] || MARKETS.usd_tcgplayer;
}
function money(n) {
  const m = priceMarket();
  const v = Number(n) || 0;
  if (m.cur === 'USD' || !fxRates || !fxRates[m.cur]) return '$' + v.toFixed(2);
  const c = v * fxRates[m.cur];
  return m.sym + (m.cur === 'JPY' ? Math.round(c).toLocaleString('en-US') : c.toFixed(2));
}
const usdFmt = (n) => '$' + (Number(n) || 0).toFixed(2);
async function loadFxRates() {
  if (fxRates) return;
  try {
    const r = await fetch('https://open.er-api.com/v6/latest/USD');
    const j = await r.json();
    if (j && j.rates && j.rates.EUR && j.rates.JPY) { fxRates = { EUR: j.rates.EUR, JPY: j.rates.JPY }; return; }
  } catch (e) { /* fall through to the backup source */ }
  try {
    const r2 = await fetch('https://api.frankfurter.app/latest?from=USD&to=EUR,JPY');
    const j2 = await r2.json();
    if (j2 && j2.rates && j2.rates.EUR && j2.rates.JPY) fxRates = { EUR: j2.rates.EUR, JPY: j2.rates.JPY };
  } catch (e) { /* offline: displays stay in USD until rates load */ }
}
async function initPriceMarket() {
  if (priceMarket().cur === 'USD') return;
  await loadFxRates();
  if (fxRates) refreshPriceDisplays();
}
function refreshPriceDisplays() {
  loadMyBinders();
  if (state.currentBinder) loadBinderCards();
}
/* A single card's own unit price. A missing price (null — e.g. a
   scanner-filed card whose price the nightly refresh hasn't filled in
   yet, v19) must never render as a fake $0.00: show "No price" instead.
   Totals keep using money() — $0.00 is a legitimate total. The optional
   suffix (e.g. ' ea') is appended only when there is a price. */
const priceLabel = (n, suffix) => (n == null || n === '' || Number.isNaN(Number(n)))
  ? 'No price' : money(n) + (suffix || '');
const initialsOf = (name) => {
  const parts = String(name || '?').trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return '?';
  return (parts[0][0] + (parts.length > 1 ? parts[parts.length - 1][0] : '')).toUpperCase();
};
const DEFAULT_COLOR = '#c9a227';
const PALETTE = ['#ef4444', '#f97316', '#f59e0b', '#84cc16', '#22c55e', '#14b8a6',
  '#06b6d4', '#3b82f6', '#6366f1', '#a855f7', '#ec4899', '#64748b'];
/* Member themes (Package v17): four independent colours — background,
   panels, buttons/accent, text — stored as profiles.theme (jsonb, NULL =
   never picked, site default applies). The 'default' preset's values are
   the stylesheet :root defaults; picking it clears the saved theme.
   Package v28 changed the site default to the dark premium look
   (charcoal + gold); the preset and SITE_DEFAULT_THEME moved with it so
   the editor's "Default" still means the real site default. */
const SITE_DEFAULT_THEME = { bg: '#0c0c0f', surface: '#1a1a1f', accent: DEFAULT_COLOR, text: '#f2ede1' };
const THEME_PRESETS = [
  { id: 'default', name: 'Default', bg: '#0c0c0f', surface: '#1a1a1f', accent: '#c9a227', text: '#f2ede1' },
  { id: 'midnight', name: 'Midnight', bg: '#0c1424', surface: '#16233c', accent: '#2f6bd8', text: '#e9effc' },
  { id: 'transpastel', name: 'Trans Pastel', bg: '#fdeef1', surface: '#ffffff', accent: '#5bcefa', text: '#3b2d5b' },
  { id: 'transpasteldark', name: 'Trans Pastel Dark', bg: '#201a38', surface: '#2d2450', accent: '#5bcefa', text: '#fdeef1' },
  { id: 'forest', name: 'Forest', bg: '#0f1f16', surface: '#183324', accent: '#3fb68b', text: '#e6f4ec' },
  { id: 'sunset', name: 'Sunset', bg: '#241118', surface: '#331a22', accent: '#fb923c', text: '#fdeee6' },
  { id: 'mono', name: 'Mono', bg: '#101010', surface: '#1c1c1c', accent: '#d4d4d4', text: '#f5f5f5' }
];
const THEME_SWATCHES = {
  bg: ['#0c0c0f', '#14141c', '#0c1424', '#201428', '#0f1f16', '#241118', '#101010', '#fdeef1', '#f4f4f8'],
  surface: ['#1a1a1f', '#20202e', '#16233c', '#2e1d3d', '#183324', '#331a22', '#1c1c1c', '#ffffff', '#ececf2'],
  text: ['#f2ede1', '#f2f2f7', '#e9effc', '#f7e8f3', '#e6f4ec', '#fdeee6', '#f5f5f5', '#3b2d5b', '#1c1c26']
};
const LANG_NAMES = { en: 'EN', ja: 'JA', de: 'DE', fr: 'FR', es: 'ES', it: 'IT', pt: 'PT', ko: 'KO', ru: 'RU', zhs: 'ZH-S', zht: 'ZH-T', he: 'HE', la: 'LA', grc: 'GR', ar: 'AR', sa: 'SA', px: 'PX', qya: 'QYA', tlh: 'TLH' };
// v42: full language names for the language picker — EVERY language a
// printing exists in is offered (Japanese FIN, Klingon TRK, …), never
// a hardcoded short list; unknown codes fall back to the code itself.
const LANG_FULL = { en: 'English', ja: 'Japanese', de: 'German', fr: 'French',
  es: 'Spanish', it: 'Italian', pt: 'Portuguese', ko: 'Korean', ru: 'Russian',
  zhs: 'Chinese (Simplified)', zht: 'Chinese (Traditional)', he: 'Hebrew',
  la: 'Latin', grc: 'Ancient Greek', ar: 'Arabic', sa: 'Sanskrit',
  px: 'Phyrexian', ph: 'Phyrexian', qya: 'Quenya', tlh: 'Klingon', dw: 'Dwarvish' };
function langFullName(code) {
  return LANG_FULL[code] || String(code || 'en').toUpperCase();
}

let noticeTimer = null;
function showNotice(msg, ms) {
  const el = $('#notice');
  el.textContent = msg;
  el.hidden = false;
  clearTimeout(noticeTimer);
  noticeTimer = setTimeout(() => { el.hidden = true; }, ms || 4200);
}
function friendlyError(err) {
  if (!err) return 'Something went wrong.';
  return err.message || String(err);
}

/* ---------------- supabase client + state ---------------- */
const cfg = window.SPELLBINDER_CONFIG || {};
const sb = window.supabase.createClient(cfg.supabaseUrl, cfg.supabaseAnonKey);

const state = {
  user: null,
  profile: null,
  binders: [],            // my binders
  binderStats: {},        // binder_id -> {qty, distinct, value}
  currentBinder: null,    // binder row being viewed
  currentCards: [],       // cards in the viewed binder
  binderReadonly: false,
  binderBack: 'home',     // 'home' | 'member'
  memberProfile: null,    // member whose page is open
  memberBinders: [],
  allMembers: [],         // directory profiles (Phase 2)
  myWants: null,          // my want list rows (Phase 2)
  compose: null,          // active trade composer state (Phase 2)
  decks: [],              // my decks (Phase 4)
  currentDeck: null,      // deck row being viewed (Phase 4)
  deckCards: [],          // cards in the viewed deck (Phase 4)
  deckReadonly: false,
  live: null,              // live scanner session (Phase 7c)
  deckBack: 'decks',      // 'decks' | 'member'
  editingDeckId: null,
  editingBinderId: null,
  selectedColor: DEFAULT_COLOR,
  themeDraft: null,       // working copy of the member theme being edited
  migrationChecked: false
};

/* ---------------- avatar rendering ---------------- */
function avatarHTML(profile, nameOverride) {
  const name = nameOverride || (profile && profile.display_name) || '?';
  const color = (profile && profile.profile_color) || DEFAULT_COLOR;
  const url = profile && profile.avatar_url;
  if (url) return '<img src="' + esc(url) + '" alt="">';
  return '<span style="background:' + esc(color) + ';width:100%;height:100%;display:grid;place-items:center;">' + esc(initialsOf(name)) + '</span>';
}
function paintAvatar(el, profile, nameOverride) {
  if (!el) return;
  el.innerHTML = avatarHTML(profile, nameOverride);
  el.style.borderColor = (profile && profile.profile_color) || DEFAULT_COLOR;
  el.style.background = (profile && profile.profile_color) || DEFAULT_COLOR;
}
function applyAccent() {
  const color = (state.profile && state.profile.profile_color) || DEFAULT_COLOR;
  document.documentElement.style.setProperty('--accent', color);
}

/* ---------------- member themes ---------------- */
function hexToRgb(hex) {
  const m = /^#?([0-9a-f]{6})$/i.exec(String(hex || '').trim());
  if (!m) return null;
  const n = parseInt(m[1], 16);
  return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255 };
}
function rgbToHex(r, g, b) {
  const c = (v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0');
  return '#' + c(r) + c(g) + c(b);
}
function normHex(s) {
  const c = hexToRgb(s);
  return c ? rgbToHex(c.r, c.g, c.b) : null;
}
/* mix(a, b, p): per-channel linear interpolation, p% of the way to b. */
function mixHex(a, b, p) {
  const ca = hexToRgb(a), cb = hexToRgb(b);
  if (!ca || !cb) return a;
  const t = p / 100;
  return rgbToHex(ca.r + (cb.r - ca.r) * t, ca.g + (cb.g - ca.g) * t, ca.b + (cb.b - ca.b) * t);
}
function relLuminance(hex) {
  const c = hexToRgb(hex);
  if (!c) return 0;
  const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); };
  return 0.2126 * f(c.r) + 0.7152 * f(c.g) + 0.0722 * f(c.b);
}
function contrastRatio(a, b) {
  const la = relLuminance(a), lb = relLuminance(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

/* The inline custom properties a saved theme overrides. When no theme
   applies they are all removed so the stylesheet :root defaults (the
   v28 dark premium look) apply exactly as before themes existed. */
const THEME_VARS = ['--bg', '--bg-soft', '--surface', '--surface-2', '--border',
  '--text', '--muted', '--accent', '--on-accent'];

/* Normalise a profiles.theme value; null unless all four colours parse. */
function themeFromProfile(profile) {
  const t = profile && profile.theme;
  if (!t || typeof t !== 'object') return null;
  const bg = normHex(t.bg), surface = normHex(t.surface);
  const accent = normHex(t.accent), text = normHex(t.text);
  if (!bg || !surface || !accent || !text) return null;
  return { preset: typeof t.preset === 'string' ? t.preset : null, bg, surface, accent, text };
}

function matchPresetId(t) {
  if (!t) return null;
  const hit = THEME_PRESETS.find(p => p.bg === t.bg && p.surface === t.surface
    && p.accent === t.accent && p.text === t.text);
  return hit ? hit.id : null;
}

/* Apply a theme site-wide (or, with null, clear every theme override and
   fall back to the profile colour driving --accent, as before v17). */
function applyTheme(theme) {
  const root = document.documentElement;
  if (!theme) {
    THEME_VARS.forEach(v => root.style.removeProperty(v));
    root.style.removeProperty('color-scheme');
    applyAccent();
    return;
  }
  root.style.setProperty('--bg', theme.bg);
  root.style.setProperty('--surface', theme.surface);
  root.style.setProperty('--accent', theme.accent);
  root.style.setProperty('--text', theme.text);
  root.style.setProperty('--bg-soft', mixHex(theme.bg, theme.surface, 50));
  root.style.setProperty('--surface-2', mixHex(theme.surface, theme.text, 8));
  root.style.setProperty('--border', mixHex(theme.surface, theme.text, 18));
  root.style.setProperty('--muted', mixHex(theme.text, theme.bg, 45));
  root.style.setProperty('--on-accent', relLuminance(theme.accent) > 0.45 ? '#1c1c26' : '#ffffff');
  root.style.colorScheme = relLuminance(theme.bg) > 0.5 ? 'light' : 'dark';
}

/* ---------------- auth ---------------- */
async function signInWithGoogle() {
  $('#auth-error').hidden = true;
  const redirectTo = window.location.origin + window.location.pathname;
  const { error } = await sb.auth.signInWithOAuth({
    provider: 'google',
    options: { redirectTo }
  });
  if (error) {
    const e = $('#auth-error');
    e.textContent = 'Sign-in failed: ' + friendlyError(error);
    e.hidden = false;
  }
}

async function loadProfile() {
  // The signup trigger normally creates the profile row; poll briefly for it.
  for (let attempt = 0; attempt < 6; attempt++) {
    const { data, error } = await sb.from('profiles')
      .select('*').eq('id', state.user.id).maybeSingle();
    if (error) throw error;
    if (data) { state.profile = data; return data; }
    await new Promise(r => setTimeout(r, 700));
  }
  // Fallback: create it ourselves from the Google account metadata.
  const meta = state.user.user_metadata || {};
  const fallback = {
    id: state.user.id,
    display_name: meta.full_name || meta.name || state.user.email || 'Collector',
    avatar_url: meta.avatar_url || meta.picture || null,
    profile_color: DEFAULT_COLOR,
    is_public: false
  };
  const { data, error } = await sb.from('profiles').insert(fallback).select().single();
  if (error) throw error;
  state.profile = data;
  return data;
}

/* ---------------- migration claim ---------------- */
async function claimMigration() {
  if (state.migrationChecked || !state.user.email) return;
  state.migrationChecked = true;
  try {
    const { data: rows, error } = await sb.from('migration_imports')
      .select('email, payload, claimed_at')
      .eq('email', state.user.email).is('claimed_at', null);
    if (error) throw error;
    if (!rows || !rows.length) return;
    const payload = rows[0].payload || {};
    const cards = Array.isArray(payload.cards) ? payload.cards : [];

    const { data: binder, error: bErr } = await sb.from('binders').insert({
      owner_id: state.user.id,
      name: 'Main Collection',
      description: '',
      kind: 'collection',
      is_main: true,
      is_public: false
    }).select().single();
    if (bErr) throw bErr;

    // Insert the imported cards in chunks.
    for (let i = 0; i < cards.length; i += 50) {
      const chunk = cards.slice(i, i + 50).map(c => ({
        binder_id: binder.id,
        owner_id: state.user.id,
        scryfall_id: c.scryfall_id,
        name: c.name,
        printed_name: c.printed_name || null,
        set_code: c.set_code || null,
        set_name: c.set_name || null,
        collector_number: c.collector_number || null,
        lang: c.lang || 'en',
        is_foil: !!c.is_foil,
        quantity: c.quantity || 1,
        rarity: c.rarity || null,
        type_line: c.type_line || null,
        image_uri: c.image_uri || null,
        price_usd: c.price_usd != null ? c.price_usd : null,
        price_usd_foil: c.price_usd_foil != null ? c.price_usd_foil : null,
        price_source: c.price_source || null,
        unit_price: c.unit_price != null ? c.unit_price : null,
        added_at: c.added_at || undefined
      }));
      const { error: cErr } = await sb.from('binder_cards').insert(chunk);
      if (cErr) throw cErr;
    }

    await sb.from('migration_imports')
      .update({ claimed_at: new Date().toISOString() })
      .eq('email', state.user.email);

    const total = payload.total_quantity || cards.reduce((s, c) => s + (c.quantity || 1), 0);
    const note = $('#import-note');
    note.innerHTML = '<p class="empty" style="border-color:var(--ok);color:var(--text);">' +
      '🎉 Your collection was imported — ' + esc(total) + ' cards are now in your Main Collection.</p>';
    showNotice('Your collection was imported — ' + total + ' cards', 6000);
  } catch (err) {
    console.warn('Migration claim failed:', err);
    showNotice('We found a collection import for you but could not finish it: ' + friendlyError(err), 7000);
  }
}

/* ---------------- navigation ---------------- */
function showPage(name) {
  ['home', 'binder', 'members', 'member', 'profile', 'trades', 'compose', 'spares', 'decks', 'deck', 'lookup', 'play'].forEach(p => {
    $('#page-' + p).hidden = p !== name;
  });
  $$('.tab').forEach(t => {
    const nav = t.getAttribute('data-nav');
    t.classList.toggle('active', nav === name || (name === 'binder' && nav === 'home') || (name === 'member' && nav === 'members') || (name === 'compose' && nav === 'trades') || (name === 'deck' && nav === 'decks'));
  });
  // The ⋯ More button lights up when one of its pages is showing.
  const moreBtn = $('#tab-more');
  if (moreBtn) moreBtn.classList.toggle('active', ['spares', 'members', 'profile'].includes(name));
  window.scrollTo({ top: 0 });
}

/* ---------------- binders (home) ---------------- */
async function loadMyBinders() {
  $('#home-loading').hidden = false;
  $('#home-error').hidden = true;
  try {
    const { data: binders, error } = await sb.from('binders')
      .select('*').eq('owner_id', state.user.id)
      .order('is_main', { ascending: false }).order('created_at', { ascending: true });
    if (error) throw error;
    state.binders = binders || [];

    // Aggregate card counts + values for all my binders in one query.
    const { data: cards, error: cErr } = await sb.from('binder_cards')
      .select('binder_id, quantity, unit_price, set_code, set_name').eq('owner_id', state.user.id);
    if (cErr) throw cErr;
    const stats = {};
    (cards || []).forEach(c => {
      const s = stats[c.binder_id] || (stats[c.binder_id] = { qty: 0, distinct: 0, value: 0 });
      s.qty += c.quantity || 0;
      s.distinct += 1;
      s.value += (Number(c.unit_price) || 0) * (c.quantity || 0);
    });
    state.binderStats = stats;
    renderBinderList($('#binder-list'), state.binders, stats, false);
    $('#home-empty').hidden = state.binders.length > 0;

    // Collection-value summary card (v28): the Main Collection's totals,
    // the same numbers its binder card shows — no new data, just the
    // preview's hero stat. Hidden when there is no Main Collection.
    const summaryEl = $('#home-summary');
    if (summaryEl) {
      const mainBinder = state.binders.find(b => b.is_main);
      const ms = mainBinder ? stats[mainBinder.id] : null;
      if (ms) {
        $('#home-summary-amount').textContent = money(ms.value);
        $('#home-summary-sub').innerHTML =
          '<b>' + ms.qty + '</b> cards · <b>' + ms.distinct + '</b> printings in your Main Collection';
        summaryEl.hidden = false;
      } else {
        summaryEl.hidden = true;
      }
    }

    // Auto set binders: group the Main Collection's cards by set.
    const main = state.binders.find(b => b.is_main);
    const setStats = {};
    if (main) {
      (cards || []).filter(c => c.binder_id === main.id).forEach(c => {
        const code = String(c.set_code || '').toLowerCase();
        if (!code) return;
        const s = setStats[code] || (setStats[code] = { name: c.set_name || code.toUpperCase(), distinct: 0, qty: 0, value: 0 });
        if (c.set_name) s.name = c.set_name;
        s.distinct += 1;
        s.qty += c.quantity || 0;
        s.value += (Number(c.unit_price) || 0) * (c.quantity || 0);
      });
    }
    state.setStats = setStats;
    renderSetSections(main);
  } catch (err) {
    const e = $('#home-error');
    e.textContent = 'Could not load your binders: ' + friendlyError(err);
    e.hidden = false;
  } finally {
    $('#home-loading').hidden = true;
  }
}

function binderBadges(b) {
  let out = '';
  if (b.kind === 'showcase') out += ' <span class="badge badge-showcase">★ Showcase</span>';
  if (b.is_main) out += ' <span class="badge badge-main">Main</span>';
  if (b.virtual) return out + ' <span class="badge">Auto · Main mirror</span>';
  out += b.is_public
    ? ' <span class="badge badge-public">Public</span>'
    : ' <span class="badge">Private</span>';
  return out;
}

/* ---- auto set binders (virtual mirrors of Main Collection) ---- */
// Release families: sets that belong together get a combined binder too.
const SET_FAMILIES = [
  { name: 'Final Fantasy', sets: ['fin', 'fca', 'fic'] },
  { name: 'Star Trek', sets: ['trk', 'trc'] },
  { name: 'Reality Fracture', sets: ['fra'] },
  { name: 'The Hobbit', sets: ['hob'] }
];
// Printed set sizes (Scryfall card counts) for "x of N in set" completion.
const SET_TOTALS = { fin: 594, fca: 64, fic: 486, trk: 586, trc: 556, fra: 461, hob: 321 };

function renderSetSections(main) {
  const area = $('#set-area');
  const wrap = $('#set-sections');
  if (!area || !wrap) return;
  wrap.innerHTML = '';
  const stats = state.setStats || {};
  const codes = Object.keys(stats);
  if (!main || !codes.length) { area.hidden = true; return; }
  area.hidden = false;
  const used = new Set();
  SET_FAMILIES.forEach(fam => {
    const present = fam.sets.filter(c => stats[c]);
    if (!present.length) return;
    present.forEach(c => used.add(c));
    wrap.appendChild(familySection(fam.name, present, stats));
  });
  codes.filter(c => !used.has(c)).sort().forEach(code => {
    wrap.appendChild(familySection(stats[code].name, [code], stats));
  });
}

function familySection(title, present, stats) {
  const sec = document.createElement('div');
  const h = document.createElement('h3');
  h.className = 'family-title';
  h.textContent = title;
  sec.appendChild(h);
  const list = document.createElement('div');
  list.className = 'binder-list';
  if (present.length > 1) list.appendChild(setBinderCard(present, stats, title + ' — Combined'));
  present.forEach(code => list.appendChild(setBinderCard([code], stats, null)));
  sec.appendChild(list);
  return sec;
}

function setBinderCard(codes, stats, combinedName) {
  let distinct = 0, qty = 0, value = 0, total = 0, allKnown = true;
  codes.forEach(c => {
    const s = stats[c];
    distinct += s.distinct; qty += s.qty; value += s.value;
    if (SET_TOTALS[c]) total += SET_TOTALS[c]; else allKnown = false;
  });
  const name = combinedName || stats[codes[0]].name;
  const vb = {
    id: 'set:' + codes.join('+'), name: name, kind: 'set', virtual: true,
    setCodes: codes.slice(), is_main: false, is_public: false,
    setTotal: allKnown ? total : null
  };
  state.binderStats[vb.id] = { qty: qty, distinct: distinct, value: value };
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'binder-card';
  btn.innerHTML =
    '<h3>' + esc(name) + ' <span class="badge">Auto</span></h3>' +
    '<p class="stats">' + distinct + ' distinct · ' + qty + ' cards' +
      (allKnown ? ' · ' + distinct + ' of ' + total + ' in set' : '') + '</p>' +
    '<p class="value">' + money(value) + '</p>';
  btn.addEventListener('click', () => openBinder(vb, true));
  return btn;
}

function renderBinderList(container, binders, stats, readonly) {
  container.innerHTML = '';
  binders.forEach(b => {
    const s = (stats && stats[b.id]) || { qty: 0, distinct: 0, value: 0 };
    const btn = document.createElement('button');
    btn.type = 'button';
    // v28: the member's own Main Collection leads the home list as the
    // hero binder (the approved preview's treatment). Own lists only —
    // member pages render readonly and keep the uniform cards.
    btn.className = 'binder-card' + (b.is_main && !readonly ? ' binder-hero' : '');
    btn.innerHTML =
      '<h3>' + esc(b.name) + binderBadges(b) + '</h3>' +
      (b.description ? '<p class="stats">' + esc(b.description) + '</p>' : '') +
      '<p class="stats">' + s.distinct + ' distinct · ' + s.qty + ' cards</p>' +
      '<p class="value">' + money(s.value) + '</p>';
    btn.addEventListener('click', () => openBinder(b, readonly));
    container.appendChild(btn);
  });
}

/* ---- new / edit binder dialog ---- */
function openBinderDialog(binder) {
  state.editingBinderId = binder ? binder.id : null;
  $('#binder-dialog-title').textContent = binder ? 'Edit binder' : 'New binder';
  $('#binder-name').value = binder ? binder.name : '';
  $('#binder-kind').value = binder ? binder.kind : 'collection';
  $('#binder-desc').value = binder ? (binder.description || '') : '';
  $('#binder-public').checked = binder ? !!binder.is_public : false;
  $('#binder-form-error').hidden = true;
  $('#binder-dialog').showModal();
}

async function saveBinder(ev) {
  ev.preventDefault();
  const payload = {
    name: $('#binder-name').value.trim(),
    kind: $('#binder-kind').value,
    description: $('#binder-desc').value.trim(),
    is_public: $('#binder-public').checked
  };
  if (!payload.name) return;
  try {
    if (state.editingBinderId) {
      const { error } = await sb.from('binders').update(payload).eq('id', state.editingBinderId);
      if (error) throw error;
      if (state.currentBinder && state.currentBinder.id === state.editingBinderId) {
        Object.assign(state.currentBinder, payload);
        paintBinderHead();
      }
      showNotice('Binder updated');
    } else {
      const { error } = await sb.from('binders')
        .insert(Object.assign({ owner_id: state.user.id }, payload));
      if (error) throw error;
      showNotice('Binder created');
    }
    $('#binder-dialog').close();
    await loadMyBinders();
  } catch (err) {
    const e = $('#binder-form-error');
    e.textContent = 'Could not save: ' + friendlyError(err);
    e.hidden = false;
  }
}

async function deleteCurrentBinder() {
  const b = state.currentBinder;
  if (!b) return;
  let msg = 'Delete binder "' + b.name + '" and all its cards? This cannot be undone.';
  if (b.is_main) msg = '"' + b.name + '" is your Main Collection. ' + msg;
  if (!window.confirm(msg)) return;
  if (b.is_main && !window.confirm('Really delete your Main Collection? All its cards will be removed.')) return;
  try {
    const { error } = await sb.from('binders').delete().eq('id', b.id);
    if (error) throw error;
    showNotice('Binder deleted');
    state.currentBinder = null;
    await loadMyBinders();
    showPage('home');
  } catch (err) {
    showNotice('Could not delete: ' + friendlyError(err), 6000);
  }
}

/* ---------------- binder view ---------------- */
function openBinder(binder, readonly) {
  state.currentBinder = binder;
  state.binderReadonly = !!readonly;
  state.binderBack = binder.virtual ? 'home' : (readonly ? 'member' : 'home');
  paintBinderHead();
  $('#binder-owner-actions').hidden = !!readonly;
  $('#add-card-box').hidden = !!readonly;
  $('#add-card-box').open = false;
  const bf = $('#binder-filter');
  bf.value = '';
  bf.placeholder = 'Search in ' + (binder.name || 'this binder') + '…';
  $('#search-results').innerHTML = '';
  $('#search-status').textContent = '';
  $('#pick-panel').hidden = true;
  showPage('binder');
  loadBinderCards();
}

function paintBinderHead() {
  const b = state.currentBinder;
  if (!b) return;
  $('#binder-title').innerHTML = esc(b.name) + binderBadges(b);
  const s = state.binderStats[b.id];
  let meta = s
    ? s.distinct + ' distinct · ' + s.qty + ' cards · ' + money(s.value)
    : '';
  if (b.virtual && b.setTotal && s) meta += ' · ' + s.distinct + ' of ' + b.setTotal + ' in set';
  $('#binder-meta').textContent = meta;
}

async function loadBinderCards() {
  const b = state.currentBinder;
  if (!b) return;
  $('#binder-loading').hidden = false;
  $('#binder-error').hidden = true;
  try {
    let data, error;
    if (b.virtual) {
      // Set binders are mirrors: read the Main Collection and filter by set.
      const main = (state.binders || []).find(x => x.is_main);
      if (!main) throw new Error('No Main Collection found to mirror.');
      const res = await sb.from('binder_cards')
        .select('*').eq('binder_id', main.id)
        .order('added_at', { ascending: false });
      data = (res.data || []).filter(c =>
        b.setCodes.includes(String(c.set_code || '').toLowerCase()));
      error = res.error;
    } else {
      const res = await sb.from('binder_cards')
        .select('*').eq('binder_id', b.id)
        .order('added_at', { ascending: false });
      data = res.data;
      error = res.error;
    }
    if (error) throw error;
    state.currentCards = data || [];
    if (b.virtual) state.currentCards.sort(collectorSort);
    // Refresh this binder's stats from the loaded cards.
    const s = { qty: 0, distinct: 0, value: 0 };
    state.currentCards.forEach(c => {
      s.qty += c.quantity || 0; s.distinct += 1;
      s.value += (Number(c.unit_price) || 0) * (c.quantity || 0);
    });
    state.binderStats[b.id] = s;
    paintBinderHead();
    renderCards();
  } catch (err) {
    const e = $('#binder-error');
    e.textContent = 'Could not load cards: ' + friendlyError(err);
    e.hidden = false;
  } finally {
    $('#binder-loading').hidden = true;
  }
}

function collectorSort(a, b2) {
  const sa = String(a.set_code || ''), sb2 = String(b2.set_code || '');
  if (sa !== sb2) return sa.localeCompare(sb2);
  const na = parseInt(String(a.collector_number || '').replace(/[^0-9]/g, ''), 10);
  const nb = parseInt(String(b2.collector_number || '').replace(/[^0-9]/g, ''), 10);
  const va = isNaN(na) ? 0 : na, vb = isNaN(nb) ? 0 : nb;
  if (va !== vb) return va - vb;
  return String(a.name).localeCompare(String(b2.name));
}

function sortedCards() {
  const mode = $('#sort-select').value;
  const cards = state.currentCards.slice();
  if (mode === 'name') cards.sort((a, b2) => String(a.name).localeCompare(String(b2.name)));
  else if (mode === 'price') cards.sort((a, b2) => (Number(b2.unit_price) || 0) - (Number(a.unit_price) || 0));
  else if (state.currentBinder && state.currentBinder.virtual) return cards; // collector order
  else cards.sort((a, b2) => new Date(b2.added_at || 0) - new Date(a.added_at || 0));
  return cards;
}

/* v33 (Jakson, 2026-12-12): the search bar at the top of a binder
   filters the cards IN that binder (he expected it to search his Main
   Collection; the old bar was the add-a-card Scryfall search, now
   tucked behind "Add a card manually"). */
function binderFilterQuery() {
  const el = $('#binder-filter');
  return el ? el.value.trim().toLowerCase() : '';
}

function cardMatchesFilter(c, q) {
  if (!q) return true;
  const hay = [c.name, c.printed_name, c.set_name, c.set_code,
    c.collector_number ? '#' + c.collector_number : '']
    .filter(Boolean).join(' ').toLowerCase();
  return q.split(/\s+/).every(word => hay.includes(word));
}

function renderCards() {
  const area = $('#card-area');
  const q = binderFilterQuery();
  const cards = sortedCards().filter(c => cardMatchesFilter(c, q));
  if (!cards.length) {
    area.innerHTML = q
      ? '<p class="empty">No cards in this binder match "' + esc(q) + '".</p>'
      : '<p class="empty">No cards in this binder yet.</p>';
    return;
  }
  if ($('#group-set-toggle').checked) {
    const groups = {};
    cards.forEach(c => {
      const key = c.set_name || c.set_code || 'Other';
      (groups[key] = groups[key] || []).push(c);
    });
    area.innerHTML = '';
    Object.keys(groups).sort().forEach(setName => {
      const h = document.createElement('h3');
      h.className = 'set-group-title';
      h.textContent = setName + ' (' + groups[setName].length + ')';
      area.appendChild(h);
      area.appendChild(cardGrid(groups[setName]));
    });
  } else {
    area.innerHTML = '';
    area.appendChild(cardGrid(cards));
  }
  fillTileRanges(cards); // v25: tiles show the price range, not one price
}

/* v25 (Jakson, 2026-11-27): the small binder tiles show the same price
   range as the enlarged view instead of a single price. One Scryfall
   collection request (75 ids per call) covers a whole binder view, so
   no per-tile fetching. Points: TCGplayer live, Cardmarket live
   (converted), plus the stored Hareruya price for Japanese printings.
   Fewer than two points (or sites agreeing) leaves the single price. */
let tileRangeToken = 0;
async function fillTileRanges(cards) {
  const token = ++tileRangeToken;
  const ids = [...new Set(cards.filter(c => c.scryfall_id).map(c => c.scryfall_id))];
  if (!ids.length) return;
  await loadFxRates();
  const byId = {};
  for (let i = 0; i < ids.length; i += 75) {
    const chunk = ids.slice(i, i + 75);
    try {
      const r = await fetch('https://api.scryfall.com/cards/collection', {
        method: 'POST',
        headers: { 'Accept': 'application/json', 'Content-Type': 'application/json' },
        body: JSON.stringify({ identifiers: chunk.map(id => ({ id })) })
      });
      if (!r.ok) continue;
      const j = await r.json();
      (j.data || []).forEach(card => { byId[card.id] = card.prices || {}; });
    } catch (e) { return; }
  }
  if (token !== tileRangeToken) return;
  cards.forEach(c => {
    const p = byId[c.scryfall_id];
    if (!p) return;
    const pts = [];
    const tcg = c.is_foil ? p.usd_foil : p.usd;
    const cm = c.is_foil ? p.eur_foil : p.eur;
    if (tcg != null) pts.push(Number(tcg));
    if (cm != null && fxRates && fxRates.EUR) pts.push(Number(cm) / fxRates.EUR);
    if (c.price_source === 'japanese_market' && c.unit_price != null &&
        !pts.some(v => Math.abs(v - Number(c.unit_price)) < 0.011)) pts.push(Number(c.unit_price));
    if (pts.length < 2) return;
    const lo = Math.min(...pts), hi = Math.max(...pts);
    if (!(hi > lo)) return;
    document.querySelectorAll('[data-tile-price="' + c.id + '"]').forEach(el => {
      el.textContent = usdFmt(lo) + ' – ' + usdFmt(hi);
      const src = el.parentElement && el.parentElement.querySelector('.src');
      if (src) src.textContent = 'range';
    });
  });
}

function cardGrid(cards) {
  const grid = document.createElement('div');
  grid.className = 'card-grid';
  cards.forEach(c => grid.appendChild(cardTile(c)));
  return grid;
}

function cardTile(c) {
  const tile = document.createElement('div');
  tile.className = 'card-tile';
  const displayName = c.printed_name && c.lang !== 'en' ? c.printed_name : c.name;
  const langBadge = c.lang ? '<span class="tag">' + esc(LANG_NAMES[c.lang] || c.lang.toUpperCase()) + '</span>' : '';
  const finishTag = c.is_foil ? '<span class="tag tag-foil">Foil</span>' : '<span class="tag">Non-foil</span>';
  let qtyHTML;
  if (state.binderReadonly) {
    qtyHTML = '<div class="qty-row"><span class="qty-num">×' + (c.quantity || 1) + '</span></div>';
  } else {
    qtyHTML = '<div class="qty-row">' +
      '<button type="button" class="qty-btn" data-act="dec" aria-label="Remove one">−</button>' +
      '<span class="qty-num">×' + (c.quantity || 1) + '</span>' +
      '<button type="button" class="qty-btn" data-act="inc" aria-label="Add one">+</button></div>';
  }
  tile.innerHTML =
    (c.image_uri ? '<img class="card-img" loading="lazy" src="' + esc(c.image_uri) + '" alt="' + esc(c.name) + '">' : '') +
    '<div class="card-body">' +
      '<div class="card-name">' + esc(displayName) + '</div>' +
      '<div class="card-sub">' + esc(c.set_name || '') + (c.collector_number ? ' · #' + esc(c.collector_number) : '') + '</div>' +
      '<div class="card-tags">' + finishTag + langBadge + '</div>' +
      '<div class="card-price"><span class="cp-val" data-tile-price="' + c.id + '">' + priceLabel(c.unit_price) + '</span>' +
        (c.price_source ? ' <span class="src">' + esc(c.price_source) + '</span>' : '') + '</div>' +
      qtyHTML +
    '</div>';
  if (!state.binderReadonly) {
    $$('.qty-btn', tile).forEach(btn => {
      btn.addEventListener('click', () => changeQuantity(c, btn.getAttribute('data-act') === 'inc' ? 1 : -1));
    });
  }
  // v20: tapping a card (anywhere except the quantity buttons) enlarges it with its info.
  tile.addEventListener('click', (e) => {
    if (e.target.closest('.qty-btn')) return;
    showCardDetail(c);
  });
  return tile;
}

// v20: card detail — enlarged picture plus the card's info, from the binder row's own data.
function largeImageUri(uri) {
  return uri ? String(uri).replace('/normal/', '/large/') : '';
}

function showCardDetail(c) {
  const dlg = $('#card-dialog');
  if (!dlg) return;
  const token = ++cdToken;
  cdFaces = [];
  cdFaceIdx = 0;
  const flipBtn = $('#cd-flip');
  if (flipBtn) flipBtn.hidden = true;
  const displayName = c.printed_name && c.lang !== 'en' ? c.printed_name : c.name;
  $('#cd-name').textContent = displayName || '';
  const sub = [c.set_name || c.set_code || '', c.collector_number ? '#' + c.collector_number : ''].filter(Boolean).join(' · ');
  $('#cd-sub').textContent = sub;
  const img = $('#cd-img');
  if (c.image_uri) {
    img.src = largeImageUri(c.image_uri);
    img.alt = c.name || '';
    img.hidden = false;
  } else {
    img.hidden = true;
    img.removeAttribute('src');
  }
  const qty = c.quantity || 1;
  // v25: the enlarged view is organised into headed sections instead of
  // one long mixed list (Jakson: "looks cluttered", 2026-11-27).
  const priceRows = [];
  if (c.unit_price != null && c.unit_price !== '' && !Number.isNaN(Number(c.unit_price))) {
    priceRows.push(['Price each', priceLabel(c.unit_price) + (c.price_source ? ' (' + c.price_source + ')' : '')]);
    if (qty > 1) priceRows.push(['Total for ×' + qty, money(Number(c.unit_price) * qty)]);
  } else {
    priceRows.push(['Price', priceLabel(c.unit_price)]);
  }
  const detailRows = [];
  if (c.type_line) detailRows.push(['Type', c.type_line]);
  if (c.rarity) detailRows.push(['Rarity', String(c.rarity).charAt(0).toUpperCase() + String(c.rarity).slice(1)]);
  detailRows.push(['Finish', c.is_foil ? 'Foil' : 'Non-foil']);
  if (c.lang) detailRows.push(['Language', LANG_NAMES[c.lang] || String(c.lang).toUpperCase()]);
  const binderRows = [['Quantity in binder', '×' + qty]];
  if (c.added_at) binderRows.push(['Added', new Date(c.added_at).toLocaleDateString()]);
  renderCdRows('cd-prices', priceRows);
  renderCdRows('cd-details', detailRows);
  renderCdRows('cd-binder', binderRows);
  const histEl = $('#cd-history'); if (histEl) histEl.innerHTML = '';
  const histSec = $('#cd-history-section'); if (histSec) histSec.hidden = true;
  if (!dlg.open) dlg.showModal();
  fillCardMarkets(c, token);
  fillCardHistory(c, token);
}

/* v21: live per-site prices for the open card (TCGplayer USD + Cardmarket
   EUR straight from Scryfall), the two-source range when they disagree
   wildly (same rule as the app: higher at least 50% above the lower AND
   at least $1 apart), and the double-face flip when the printing has
   more than one face. Appends rows under the dialog's base rows; a stale
   fill (a different card opened meanwhile) drops itself. */
let cdToken = 0;
let cdFaces = [];
let cdFaceIdx = 0;
async function fillCardMarkets(c, token) {
  if (!c.scryfall_id) return;
  try {
    const r = await fetch('https://api.scryfall.com/cards/' + encodeURIComponent(c.scryfall_id), { headers: { 'Accept': 'application/json' } });
    if (!r.ok) return;
    const card = await r.json();
    if (token !== cdToken) return;
    const faces = (card.card_faces || []).filter(f => f.image_uris && f.image_uris.large);
    if (faces.length > 1) {
      cdFaces = faces.map(f => f.image_uris.large);
      cdFaceIdx = 0;
      const flipBtn = $('#cd-flip');
      if (flipBtn) flipBtn.hidden = false;
    }
    await loadFxRates();
    if (token !== cdToken) return;
    const p = card.prices || {};
    const tcg = c.is_foil ? p.usd_foil : p.usd;
    const cm = c.is_foil ? p.eur_foil : p.eur;
    const rows = [];
    if (tcg != null) rows.push(['TCGplayer', usdFmt(tcg)]);
    if (cm != null) {
      let v = '€' + Number(cm).toFixed(2);
      if (fxRates && fxRates.EUR) v += ' (≈ ' + usdFmt(Number(cm) / fxRates.EUR) + ')';
      rows.push(['Cardmarket', v]);
    }
    /* v23: the range is built from every real price point — TCGplayer
       live, Cardmarket live (converted), and the binder's stored price
       when it came from a different market (Hareruya, for Japanese
       printings Scryfall doesn't price at all). When only one market
       prices the printing, a visible row says so — silence read as
       "broken" to Jakson on 2026-11-19. */
    const pts = [];
    if (tcg != null) pts.push({ name: 'TCGplayer', usd: Number(tcg) });
    const cmNoFx = cm != null && !(fxRates && fxRates.EUR);
    if (cm != null && !cmNoFx) pts.push({ name: 'Cardmarket', usd: Number(cm) / fxRates.EUR });
    const storedSrc = { japanese_market: 'Hareruya' }[c.price_source] || null;
    if (storedSrc && c.unit_price != null && !pts.some(p => Math.abs(p.usd - Number(c.unit_price)) < 0.011)) {
      pts.push({ name: storedSrc, usd: Number(c.unit_price) });
    }
    if (pts.length >= 2) {
      const lo = pts.reduce((a, b) => b.usd < a.usd ? b : a);
      const hi = pts.reduce((a, b) => b.usd > a.usd ? b : a);
      if (hi.usd > lo.usd) rows.push(['Price range', usdFmt(lo.usd) + ' – ' + usdFmt(hi.usd) + ' (' + lo.name + ' low · ' + hi.name + ' high)']);
      else rows.push(['Price range', usdFmt(lo.usd) + ' (sites agree)']);
    } else if (pts.length === 1 && !cmNoFx) {
      rows.push(['Price range', 'Only ' + pts[0].name + ' prices this printing']);
    } else if (pts.length === 0 && c.unit_price != null) {
      rows.push(['Price range', 'Only one price found for this printing']);
    }
    if (rows.length) appendCdRows(rows, token);
  } catch (e) { /* offline or Scryfall hiccup: base rows already shown */ }
}

/* v21: price movement from the website's own history table (seeded from
   the app's snapshots back to 2026-11-11, extended nightly). Percentages
   compare against the same price source, like the app: week / month /
   all time, each shown only when a real baseline exists. */
async function fillCardHistory(c, token) {
  if (!c.scryfall_id || typeof sb === 'undefined') return;
  try {
    const { data, error } = await sb.from('card_price_history')
      .select('price_usd, price_source, recorded_on')
      .eq('scryfall_id', c.scryfall_id).eq('is_foil', !!c.is_foil)
      .order('recorded_on', { ascending: true });
    if (error || !data || !data.length || token !== cdToken) return;
    const now = c.unit_price != null ? Number(c.unit_price) : Number(data[data.length - 1].price_usd);
    if (now == null || Number.isNaN(now)) return;
    const srcName = c.price_source || data[data.length - 1].price_source;
    const sameSrc = data.filter(r => r.price_source === srcName && r.price_usd != null);
    const pool = sameSrc.length ? sameSrc : data.filter(r => r.price_usd != null);
    if (!pool.length) return;
    const pct = (then) => (then == null || Number(then) === 0) ? null : ((now - Number(then)) / Number(then)) * 100;
    const fmt = (p) => p == null ? '—' : (p > 0 ? '+' : '') + p.toFixed(1) + '%';
    const base = (daysAgo) => {
      const target = new Date(); target.setDate(target.getDate() - daysAgo);
      let best = null;
      pool.forEach(r => { if (new Date(r.recorded_on) <= target) best = r; });
      return best ? Number(best.price_usd) : null;
    };
    const earliest = pool[0];
    const week = pct(base(7)), month = pct(base(30));
    const all = pool.length > 1 || new Date(earliest.recorded_on) < new Date(new Date().toDateString()) ? pct(Number(earliest.price_usd)) : null;
    if (week == null && month == null && all == null) {
      appendCdRows([['Price history', 'Not enough history yet — recording daily']], token, 'cd-history');
      return;
    }
    const since = new Date(earliest.recorded_on).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
    appendCdRows([
      ['Change · week', fmt(week)],
      ['Change · month', fmt(month)],
      ['Change · all time', fmt(all) + (all != null ? ' (since ' + since + ')' : '')]
    ], token, 'cd-history');
  } catch (e) { /* history is a bonus; the dialog stands without it */ }
}
function cdRowHtml(r) {
  return '<div class="cd-row"><span class="cd-k">' + esc(r[0]) + '</span><span class="cd-v">' + esc(r[1]) + '</span></div>';
}
function renderCdRows(id, rows) {
  const el = document.getElementById(id);
  if (el) el.innerHTML = rows.map(cdRowHtml).join('');
}
function appendCdRows(rows, token, targetId) {
  if (token !== cdToken) return;
  const wrap = document.getElementById(targetId || 'cd-prices');
  if (!wrap) return;
  if ((targetId || '') === 'cd-history') {
    const sec = $('#cd-history-section'); if (sec) sec.hidden = false;
  }
  wrap.innerHTML += rows.map(cdRowHtml).join('');
}

async function changeQuantity(card, delta) {
  const next = (card.quantity || 1) + delta;
  try {
    if (next <= 0) {
      if (!window.confirm('Remove "' + card.name + '" from this binder?')) return;
      const { error } = await sb.from('binder_cards').delete().eq('id', card.id);
      if (error) throw error;
    } else {
      const { error } = await sb.from('binder_cards').update({ quantity: next }).eq('id', card.id);
      if (error) throw error;
    }
    lookupOwnedCache = undefined; // v16: a quantity change alters the owned lines
    await loadBinderCards();
    loadMyBinders(); // keep home stats fresh (fire and forget)
  } catch (err) {
    showNotice('Could not update quantity: ' + friendlyError(err), 6000);
  }
}

/* Truncation honesty (v16): when a search or list was cut to its cap,
   say so under the results instead of letting the cap look like the
   total. No-op when nothing was cut. */
function appendTruncationNote(box, total, cap) {
  if (!box || total <= cap) return;
  const note = document.createElement('p');
  note.className = 'muted small';
  note.textContent = 'Showing the first ' + cap + ' — try a more specific name to see the rest.';
  box.appendChild(note);
}

/* ---------------- add card via Scryfall ---------------- */
async function searchScryfall(ev) {
  ev.preventDefault();
  const q = $('#search-input').value.trim();
  const box = $('#search-results');
  const status = $('#search-status');
  $('#pick-panel').hidden = true;
  if (!q) return;
  status.textContent = 'Searching Scryfall…';
  box.innerHTML = '';
  try {
    const url = 'https://api.scryfall.com/cards/search?unique=prints&order=name&q=' +
      encodeURIComponent(q);
    const res = await fetch(url, { headers: { 'Accept': 'application/json' } });
    if (res.status === 404) {
      status.textContent = 'No cards matched that search.';
      return;
    }
    if (!res.ok) throw new Error('Scryfall returned ' + res.status);
    const json = await res.json();
    const all = json.data || [];
    const results = all.slice(0, 30);
    status.textContent = results.length
      ? 'Tap a printing to add it (' + results.length + ' shown).'
      : 'No cards matched that search.';
    results.forEach(card => box.appendChild(searchHit(card)));
    appendTruncationNote(box, all.length, 30);
  } catch (err) {
    status.textContent = 'Search failed: ' + friendlyError(err);
  }
}

function scryImage(card) {
  if (card.image_uris) return card.image_uris.normal || card.image_uris.small;
  if (card.card_faces && card.card_faces[0] && card.card_faces[0].image_uris) {
    return card.card_faces[0].image_uris.normal || card.card_faces[0].image_uris.small;
  }
  return null;
}

/* ---------------- finishes with per-finish prices (v29) ----------------
   One builder for every finish picker on the site (binder Add, Look up,
   Deck Add, the scanner's presented-match panel): the options come from
   the printing's REAL Scryfall finish list, so non-foil, foil and
   etched (the special-foil finish) appear as separate options only
   when the printing actually comes in them — a finish the printing
   doesn't have is never offered. Each option is labelled with that
   finish's own Scryfall price (usd / usd_foil / usd_etched); a finish
   with no listed price reads "No price", never $0. Option values are
   the Scryfall finish names. Storage everywhere is still the single
   binder_cards / deck_cards is_foil flag, so an 'etched' pick files
   as foil (is_foil = true) — the same convention as the Muse app. */
const FINISH_LABELS = { nonfoil: 'Non-foil', foil: 'Foil', etched: 'Etched foil' };
function finishPrice(card, finish) {
  const p = (card && card.prices) || {};
  const v = finish === 'foil' ? p.usd_foil : finish === 'etched' ? p.usd_etched : p.usd;
  return v != null && v !== '' && isFinite(Number(v)) ? Number(v) : null;
}
function finishOptionLabel(card, finish) {
  const price = finishPrice(card, finish);
  return (FINISH_LABELS[finish] || finish) + (price != null ? ' · ' + money(price) : ' · No price');
}
function finishOptionsHtml(card, selected) {
  const finishes = (card && Array.isArray(card.finishes) && card.finishes.length)
    ? card.finishes : ['nonfoil'];
  const sel = selected && finishes.includes(selected) ? selected
    : (finishes.includes('nonfoil') ? 'nonfoil' : finishes[0]);
  return finishes.map(f =>
    '<option value="' + esc(f) + '"' + (f === sel ? ' selected' : '') + '>' +
    esc(finishOptionLabel(card, f)) + '</option>').join('');
}

function searchHit(card) {
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'search-hit';
  const img = scryImage(card);
  btn.innerHTML =
    (img ? '<img src="' + esc(img) + '" alt="">' : '') +
    '<span><span class="hit-name">' + esc(card.name) + '</span><br>' +
    '<span class="hit-sub">' + esc(card.set_name || '') + ' · #' + esc(card.collector_number || '') +
    ' · ' + esc(card.rarity || '') + '</span></span>';
  btn.addEventListener('click', () => showPickPanel(card));
  return btn;
}

function showPickPanel(card) {
  const panel = $('#pick-panel');
  const prices = card.prices || {};
  panel.innerHTML =
    '<div class="pick-row">' +
      '<strong>' + esc(card.name) + '</strong>' +
      '<span class="muted">' + esc(card.set_name || '') + ' #' + esc(card.collector_number || '') + '</span>' +
      '<label>Finish ' +
        '<select id="pick-finish">' + finishOptionsHtml(card) + '</select></label>' +
      '<button type="button" class="btn btn-accent" id="pick-add">Add to binder</button>' +
      '<button type="button" class="btn btn-ghost" id="pick-cancel">Cancel</button>' +
    '</div>';
  panel.hidden = false;
  $('#pick-cancel').addEventListener('click', () => { panel.hidden = true; });
  $('#pick-add').addEventListener('click', () => addScryfallCard(card));
  panel.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
}

/* ---------------- price chain (client) ----------------
   The same chain as Card Binders: Scryfall first (its USD price is the
   TCGplayer market price) → Cardmarket EUR converted at the live rate →
   the same set's English printing as a stand-in for foreign printings.
   Returns { usd, usd_foil, usd_etched, source } with numbers or nulls
   (v29: usd_etched rides along so an etched pick can be priced as
   etched at filing time, even though it stores as is_foil). */
let fxEurUsdCache;
async function fxEurUsd() {
  if (fxEurUsdCache !== undefined) return fxEurUsdCache;
  try {
    const r = await fetch('https://api.frankfurter.app/latest?from=EUR&to=USD');
    const j = await r.json();
    fxEurUsdCache = j && j.rates && j.rates.USD ? Number(j.rates.USD) : null;
  } catch { fxEurUsdCache = null; }
  return fxEurUsdCache;
}

async function chainPriceClient(card) {
  const p = card.prices || {};
  const usd = p.usd ? Number(p.usd) : null;
  const usdFoil = p.usd_foil ? Number(p.usd_foil) : null;
  const usdEtched = p.usd_etched ? Number(p.usd_etched) : null;
  if (usd != null || usdFoil != null || usdEtched != null) return { usd, usd_foil: usdFoil, usd_etched: usdEtched, source: 'Scryfall' };
  const r2 = (n) => Math.round(n * 100) / 100;
  const eur = p.eur ? Number(p.eur) : null;
  const eurFoil = p.eur_foil ? Number(p.eur_foil) : null;
  const eurEtched = p.eur_etched ? Number(p.eur_etched) : null;
  if (eur != null || eurFoil != null || eurEtched != null) {
    const rate = await fxEurUsd();
    if (rate) return { usd: eur != null ? r2(eur * rate) : null, usd_foil: eurFoil != null ? r2(eurFoil * rate) : null, usd_etched: eurEtched != null ? r2(eurEtched * rate) : null, source: 'cardmarket' };
  }
  if (card.lang && card.lang !== 'en' && card.set && card.collector_number) {
    try {
      const r = await fetch('https://api.scryfall.com/cards/' + encodeURIComponent(card.set) + '/' + encodeURIComponent(card.collector_number));
      if (r.ok) {
        const en = await r.json();
        const ep = en.prices || {};
        const eUsd = ep.usd ? Number(ep.usd) : null;
        const eFoil = ep.usd_foil ? Number(ep.usd_foil) : null;
        const eEtched = ep.usd_etched ? Number(ep.usd_etched) : null;
        if (eUsd != null || eFoil != null || eEtched != null) return { usd: eUsd, usd_foil: eFoil, usd_etched: eEtched, source: 'english_printing' };
        const eEur = ep.eur ? Number(ep.eur) : null;
        const eEurFoil = ep.eur_foil ? Number(ep.eur_foil) : null;
        const eEurEtched = ep.eur_etched ? Number(ep.eur_etched) : null;
        if (eEur != null || eEurFoil != null || eEurEtched != null) {
          const rate = await fxEurUsd();
          if (rate) return { usd: eEur != null ? r2(eEur * rate) : null, usd_foil: eEurFoil != null ? r2(eEurFoil * rate) : null, usd_etched: eEurEtched != null ? r2(eEurEtched * rate) : null, source: 'english_printing' };
        }
      }
    } catch { /* fall through to unpriced */ }
  }
  return { usd: null, usd_foil: null, usd_etched: null, source: null };
}

/* File one copy of a Scryfall card into a binder at the chosen finish,
   chain-priced. Shared by the binder page's Add flow and the Look up page.
   Throws on failure; callers handle their own notices.
   v29: `finish` is the Scryfall finish name ('nonfoil' / 'foil' /
   'etched'). binder_cards has a single is_foil flag, so an etched copy
   files as foil (is_foil = true) — but its unit_price is the etched
   price when the chain has one, so the filed copy is priced as the
   finish it actually is. Callers that pass no finish keep the old
   isFoil-only behaviour. */
async function fileCardIntoBinder(card, binder, isFoil, finish) {
  const chain = await chainPriceClient(card);
  const priceUsd = chain.usd;
  const priceFoil = chain.usd_foil;
  const unitPrice = finish === 'etched'
    ? (chain.usd_etched != null ? chain.usd_etched : priceFoil)
    : (isFoil ? priceFoil : priceUsd);
  // One row per (binder, printing, finish): increment if already present.
  const { data: existing, error: exErr } = await sb.from('binder_cards')
    .select('id, quantity')
    .eq('binder_id', binder.id).eq('scryfall_id', card.id).eq('is_foil', isFoil)
    .maybeSingle();
  if (exErr) throw exErr;
  if (existing) {
    const { error } = await sb.from('binder_cards')
      .update({ quantity: (existing.quantity || 1) + 1 }).eq('id', existing.id);
    if (error) throw error;
  } else {
    const { error } = await sb.from('binder_cards').insert({
      binder_id: binder.id,
      owner_id: state.user.id,
      scryfall_id: card.id,
      name: card.name,
      printed_name: card.printed_name || null,
      set_code: card.set || null,
      set_name: card.set_name || null,
      collector_number: card.collector_number || null,
      lang: card.lang || 'en',
      is_foil: isFoil,
      quantity: 1,
      rarity: card.rarity || null,
      type_line: card.type_line || null,
      image_uri: scryImage(card),
      price_usd: priceUsd,
      price_usd_foil: priceFoil,
      price_source: chain.source,
      unit_price: unitPrice
    });
    if (error) throw error;
  }
  lookupOwnedCache = undefined; // v16: a filing changes the Look up owned lines
}

async function addScryfallCard(card) {
  const binder = state.currentBinder;
  if (!binder) return;
  const finish = $('#pick-finish').value;
  const isFoil = finish !== 'nonfoil'; // etched files as foil (single flag)
  try {
    await fileCardIntoBinder(card, binder, isFoil, finish);
    $('#pick-panel').hidden = true;
    showNotice('Added ' + card.name + ' (' + (FINISH_LABELS[finish] || finish).toLowerCase() + ')');
    await loadBinderCards();
    loadMyBinders();
  } catch (err) {
    showNotice('Could not add card: ' + friendlyError(err), 6000);
  }
}

/* ---------------- look up a card ----------------
   Standalone name lookup (Jakson's ask): type a name, see EVERY printing
   and art of the card, tap one, choose foil or non-foil, and add it to any
   of your binders — no need to open a binder first. The panel also says how
   many of that exact printing you already own. */
async function searchLookup(ev) {
  ev.preventDefault();
  $('#lookup-suggest').hidden = true;
  runLookupQuery($('#lookup-input').value.trim());
}

/* Live suggestions while typing (Jakson's ask): after a short pause, guess
   the cards he means from the letters so far — one row per card name, each
   with its picture — no Search button needed. Tapping a suggestion runs the
   full printings lookup for that exact name. Stale responses are dropped via
   a sequence counter so slow replies never overwrite newer guesses. */
let lookupTypeSeq = 0;
async function onLookupType() {
  const q = $('#lookup-input').value.trim();
  const box = $('#lookup-suggest');
  const my = ++lookupTypeSeq;
  if (q.length < 2) { box.hidden = true; box.innerHTML = ''; return; }
  await new Promise(r => setTimeout(r, 300));
  if (my !== lookupTypeSeq) return;
  try {
    // Scryfall's autocomplete endpoint is built for this: relevance-ranked
    // card NAMES from partial letters. (A plain search guesses far too
    // broadly — "sma" alone matches 200+ cards.) Images come from one
    // named lookup per suggestion, in parallel.
    const ac = await fetch('https://api.scryfall.com/cards/autocomplete?q=' +
      encodeURIComponent(q), { headers: { 'Accept': 'application/json' } });
    if (my !== lookupTypeSeq) return;
    if (!ac.ok) { box.hidden = true; box.innerHTML = ''; return; }
    const acJson = await ac.json();
    const names = (acJson.data || []).slice(0, 8);
    if (!names.length) { box.hidden = true; box.innerHTML = ''; return; }
    const cards = await Promise.all(names.map(async (name) => {
      try {
        const r = await fetch('https://api.scryfall.com/cards/named?exact=' +
          encodeURIComponent(name), { headers: { 'Accept': 'application/json' } });
        if (r.ok) return await r.json();
      } catch (e) { /* fall through to a name-only row */ }
      return { name };
    }));
    if (my !== lookupTypeSeq) return;
    await ensureLookupOwned();
    if (my !== lookupTypeSeq) return;
    box.innerHTML = '';
    cards.forEach(card => box.appendChild(suggestHit(card)));
    box.hidden = false;
  } catch (e) {
    box.hidden = true;
  }
}

function suggestHit(card) {
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'search-hit';
  const img = scryImage(card);
  const owned = lookupOwnedText(card);
  btn.innerHTML =
    (img ? '<img src="' + esc(img) + '" alt="">' : '') +
    '<span><span class="hit-name">' + esc(card.name) + '</span><br>' +
    '<span class="hit-sub">' + esc(card.set_name || '') + ' · ' + esc(card.type_line || '') + '</span>' +
    (owned ? '<br><span class="hit-owned">' + esc(owned) + '</span>' : '') + '</span>';
  btn.addEventListener('click', () => {
    $('#lookup-input').value = card.name;
    $('#lookup-suggest').hidden = true;
    runLookupQuery('!"' + card.name.replace(/"/g, '') + '"');
  });
  return btn;
}

/* Owned lines on Look up rows (v16): one cached fetch of the member's
   own binder_cards, grouped by printing with per-binder counts, so a
   search hit can say where the member's copies live — the same honesty
   the Muse app's search shows. The cache is dropped whenever a filing
   or quantity change lands (fileCardIntoBinder, fileFpMatch,
   changeCardQty), so the next search re-reads. Any failure — signed
   out, binders not loaded, query error — leaves the cache null and the
   rows render exactly as they did before v16. */
let lookupOwnedCache; // undefined = not loaded yet, null = unavailable
async function ensureLookupOwned() {
  if (lookupOwnedCache !== undefined) return lookupOwnedCache;
  lookupOwnedCache = null;
  try {
    if (!state.user) return null;
    if (!(state.binders || []).length) {
      try { await loadMyBinders(); } catch (e) { /* rows just render without the line */ }
    }
    const { data, error } = await sb.from('binder_cards')
      .select('binder_id, scryfall_id, quantity, is_foil').eq('owner_id', state.user.id);
    if (error) throw error;
    const byPrinting = new Map();
    (data || []).forEach(c => {
      if (!c.scryfall_id) return;
      let e = byPrinting.get(c.scryfall_id);
      if (!e) { e = { total: 0, byBinder: new Map(), byFinish: { foil: 0, nonfoil: 0 } }; byPrinting.set(c.scryfall_id, e); }
      const qty = c.quantity || 1;
      e.total += qty;
      e.byFinish[c.is_foil ? 'foil' : 'nonfoil'] += qty;
      e.byBinder.set(c.binder_id, (e.byBinder.get(c.binder_id) || 0) + qty);
    });
    lookupOwnedCache = byPrinting;
  } catch (e) {
    lookupOwnedCache = null;
  }
  return lookupOwnedCache;
}

function lookupOwnedText(card) {
  if (!card || !card.id || !lookupOwnedCache) return '';
  const e = lookupOwnedCache.get(card.id);
  if (!e || !e.total) return '';
  const nameOf = (id) => ((state.binders || []).find(b => b.id === id) || {}).name || '';
  if (e.byBinder.size === 1) {
    const only = nameOf(e.byBinder.keys().next().value);
    return 'Owned — ×' + e.total + (only ? ' in ' + only : '');
  }
  // Copies in several binders: name the main one that holds copies
  // (else the binder holding the most) and give the total count.
  let primaryId = null;
  const main = (state.binders || []).find(b => b.is_main);
  if (main && e.byBinder.has(main.id)) primaryId = main.id;
  if (!primaryId) {
    let best = -1;
    e.byBinder.forEach((qty, id) => { if (qty > best) { best = qty; primaryId = id; } });
  }
  const primary = nameOf(primaryId);
  const others = e.byBinder.size - 1;
  return 'Owned — ×' + e.total + (primary ? ' in ' + primary : '') +
    ' + ' + others + ' other binder' + (others === 1 ? '' : 's');
}

/* Duplicate-scan guard (v31): exact printing + finish quantity the
   member already owns, from the same cached binder_cards read as the
   Look up owned lines. Etched files as foil (single is_foil flag),
   so it counts against the foil quantity. Returns 0 when the cache
   is unavailable — the banner simply doesn't show, filing is never
   blocked either way. */
function scanOwnedQty(scryfallId, finish) {
  if (!scryfallId || !lookupOwnedCache) return 0;
  const e = lookupOwnedCache.get(scryfallId);
  if (!e || !e.byFinish) return 0;
  return finish === 'nonfoil' ? e.byFinish.nonfoil : e.byFinish.foil;
}

/* Duplicate banner quantity (v37): the banner warns about copies
   owned BEFORE this presentation was filed, never the copy just
   filed. The presentation snapshots its pre-filing quantities
   (ownedBefore, captured in renderFpPresent while unfiled); once
   filed, the banner hides entirely and "Filed ✓" is the state —
   filing invalidates the owned cache and re-renders, and the
   refetched count includes the just-filed copy, which used to
   warn Jakson about himself. A fresh presentation of the same
   card snapshots anew, so a genuine rescan still warns. */
function fpOwnedBannerQty(present, ownedQty, finish) {
  if (!present || present.filed) return 0;
  const snap = present.ownedBefore;
  if (snap) return finish === 'nonfoil' ? snap.nonfoil : snap.foil;
  return ownedQty || 0;
}

/* Presented-card suppression (v38): a presented/filed printing stays
   suppressed until it has really left the frame. The old rule cleared
   suppression on ANY burst whose best match differed — one blurry or
   empty burst while Jakson lowered the card cleared it, the same card
   re-presented as a fresh presentation, and its duplicate banner
   snapshot now included the copy he had just filed: the warning came
   back even after the v37 fix. Now: the same card seen again resets
   the miss count; a DIFFERENT card matched strongly clears at once
   (next card, rapid-fire intact); anything else (empty/weak/blurry
   bursts) must persist for 4 consecutive bursts (~3.6 s) before
   suppression lifts, so a genuine move-away still frees the card. */
function fpSuppressStep(suppressId, missN, bestId, bestD) {
  if (!suppressId) return { suppressId: '', missN: 0 };
  if (bestId === suppressId && bestD <= FP_WEAK_D) {
    return { suppressId, missN: 0 };
  }
  if (bestId && bestId !== suppressId && bestD <= FP_STRONG_D) {
    return { suppressId: '', missN: 0 };
  }
  const n = (missN || 0) + 1;
  if (n >= 4) return { suppressId: '', missN: 0 };
  return { suppressId, missN: n };
}

/* Held result (v39, reworked v43 after Jakson live 2026-12-13:
   Orzhov Guildgate kept showing a white vampire with the AI trial
   on). v39 pinned the first decent result (d<=26) and made a
   challenger prove itself per-PRINTING: tied bests never counted,
   and same-name printings alternating as best reset the challenger
   count every burst, so a wrong first pin could sit there forever
   while the right card tied/alternated underneath it. v43:
   - Identity is the card NAME, for held and challenger alike.
     A tied best whose whole tied group is one name counts as a
     name-level win (same-name printings tying is the normal case
     for guildgates/basics); a tie across different names still
     never counts and never presents.
   - Takeover: 2 name-level wins, or 1 win beating the held
     name's current distance by 6+.
   - Expiry: a hold drops after 3 consecutive samples where the
     held name is absent from the top 5 or its best distance is
     over 16 while another name is winning, and no hold lives
     past ~10 s. A degraded-hash random pin therefore dies in
     about a second instead of squatting.
   - Pin entry is gated by opts (AI mode: best d<=14 and margin
     >=2 over the second distinct name; weaker samples show
     candidates unpinned). Default opts keep the v40 entry rule
     (first decent d<=26 pins) so the switch-off path only gains
     the name-level/expiry fixes.
   - Presentation still needs 4 held wins and a printing-unique
     latest best: look-alike printings stay a member pick.
   Pure step function so the harness can replay flicker/tie/
   alternation sequences through it.
   best: { id, i, d, name, unique, nameUnique, margin } | null
   top:  [{ id, i, d, name }] this sample's top matches (may be [])
   opts: { now, pinMaxD, pinMargin, maxAgeMs } */
function fpHoldStep(hold, best, top, opts) {
  opts = opts || {};
  const now = opts.now != null ? opts.now : Date.now();
  const pinMaxD = opts.pinMaxD != null ? opts.pinMaxD : 26;
  const pinMargin = opts.pinMargin != null ? opts.pinMargin : 0;
  const maxAgeMs = opts.maxAgeMs != null ? opts.maxAgeMs : 10000;
  const rows = top || [];
  const nameOf = (t) => (t && t.name) || (t && t.id) || '';
  const display = (pinned) => {
    const out = [];
    if (pinned) out.push({ i: pinned.i, d: pinned.d });
    for (const t of rows) {
      if (pinned && t.id === pinned.id) continue;
      out.push({ i: t.i, d: t.d });
    }
    return out;
  };
  // Name-level uniqueness/margin derived from the top list when the
  // caller did not supply whole-pack values.
  let nameUnique = false, margin = 99;
  if (best) {
    const tied = rows.filter((t) => t.d === best.d);
    nameUnique = best.nameUnique != null ? !!best.nameUnique
      : (!!best.unique || (tied.length > 0 &&
          tied.every((t) => nameOf(t) === nameOf(best))));
    if (best.margin != null) margin = best.margin;
    else {
      const second = rows.find((t) => nameOf(t) !== nameOf(best));
      margin = second ? second.d - best.d : 99;
    }
  }
  const pinEligible = !!best && best.d <= pinMaxD && margin >= pinMargin;
  const freshHold = (votes) => ({
    id: best.id, i: best.i, d: best.d, name: nameOf(best),
    votes, missN: 0, weakN: 0, chalName: '', chalN: 0, bornAt: now,
  });
  // Expiry first: age cap, then weak/absent streak (only while a
  // different name is winning — a held card still winning weakly
  // in v40 mode must not be expired out from under its own votes).
  if (hold && hold.bornAt != null && now - hold.bornAt > maxAgeMs) hold = null;
  if (hold && best && nameOf(best) !== (hold.name || hold.id)) {
    const heldRows = rows.filter((t) => nameOf(t) === (hold.name || hold.id));
    const heldInTop5 = rows.slice(0, 5)
      .some((t) => nameOf(t) === (hold.name || hold.id));
    const heldD = heldRows.length
      ? Math.min.apply(null, heldRows.map((t) => t.d)) : null;
    if (!heldInTop5 || heldD === null || heldD > 16) hold.weakN = (hold.weakN || 0) + 1;
    else hold.weakN = 0;
    if (hold.weakN >= 3) hold = null;
  }
  if (!best) {
    if (!hold) return { hold: null, display: [], present: false, switched: false };
    hold.missN++; // votes keep: 4 misses in a row drop the hold
    if (hold.missN >= 4) {
      return { hold: null, display: [], present: false, switched: false };
    }
    return { hold, display: hold.missN <= 2 ? display(hold) : [],
             present: false, switched: false };
  }
  if (!hold) {
    if (!pinEligible) {
      // Weak/ambiguous sample: show candidates, pin nothing.
      return { hold: null, display: display(null),
               present: false, switched: false };
    }
    const fresh = freshHold(nameUnique ? 1 : 0);
    return { hold: fresh, display: display(fresh),
             present: false, switched: false };
  }
  hold.missN = 0;
  if (nameOf(best) === (hold.name || hold.id)) {
    // Same name winning (printing may alternate): follow the best
    // printing, keep counting. Presentation votes only grow on a
    // name-unique win and present only on a printing-unique one.
    hold.id = best.id; hold.i = best.i; hold.d = best.d;
    hold.name = nameOf(best); hold.weakN = 0;
    hold.chalName = ''; hold.chalN = 0;
    if (nameUnique) hold.votes++;
    return { hold, display: display(hold),
             present: !!(best.unique && hold.votes >= 4),
             switched: false };
  }
  // Challenger. A tie across different names never counts.
  if (!nameUnique) {
    return { hold, display: display(hold), present: false, switched: false };
  }
  if (hold.chalName === nameOf(best)) hold.chalN++;
  else { hold.chalName = nameOf(best); hold.chalN = 1; }
  const heldRows = rows.filter((t) => nameOf(t) === (hold.name || hold.id));
  const heldD = heldRows.length
    ? Math.min.apply(null, heldRows.map((t) => t.d)) : null;
  const proven = hold.chalN >= 2 ||
    (heldD !== null && best.d <= heldD - 6);
  if (proven) {
    if (!pinEligible) {
      // Challenger proved the pin wrong but is itself too weak to
      // pin (AI entry gate): drop the pin, show candidates raw.
      return { hold: null, display: display(null),
               present: false, switched: true };
    }
    const next = freshHold(hold.chalN);
    return { hold: next, display: display(next),
             present: false, switched: true };
  }
  if (heldD !== null) hold.d = heldD;
  return { hold, display: display(hold), present: false, switched: false };
}

/* ---------------- look up: number / set / year / artist terms ----------------
   (v56, Jakson's ask 2026-12-21) Typing plain words keeps working exactly
   as before — the typed text goes to Scryfall as a name search FIRST, and
   only when that finds nothing do the interpretations below get tried, in
   order: the words split into name + collector number + set (code or full
   set name) + year; the trailing words read as an artist name; the year
   read as a collector number. Text that already looks like a Scryfall
   query (contains : " ! < > = ( )) is passed through untouched, which
   also covers the suggestion rows' exact-name searches. The set list
   comes from Scryfall's /sets endpoint, fetched once per session; if it
   can't load, set codes fall back to a letters-then-digits shape guess
   and everything else still works. */

/* LOOKUP-PARSE-BEGIN */
function parseLookupInput(raw, sets) {
  const out = { nameWords: [], number: null, setCode: null, setName: null, year: null };
  let work = ' ' + String(raw || '').trim().replace(/\s+/g, ' ') + ' ';
  // Full set name as a phrase ("Commander 2018", "Tales of Middle-earth
  // Commander"): longest match wins, removed before tokenising so its
  // words/numbers are not re-read as name/year terms.
  if (sets && sets.byName) {
    const lower = work.toLowerCase();
    for (const entry of sets.byName) {
      const at = lower.indexOf(' ' + entry.key + ' ');
      if (at >= 0) {
        out.setCode = entry.code; out.setName = entry.name;
        work = work.slice(0, at + 1) + work.slice(at + entry.key.length + 1);
        break;
      }
    }
  }
  const isSetCode = (t) => {
    if (sets && sets.byCode) return sets.byCode.has(t);
    return /^[a-z]{2,4}\d{1,3}[a-z]?$/.test(t); // offline shape guess
  };
  const maxYear = new Date().getFullYear() + 1;
  work.trim().split(' ').forEach((token) => {
    if (!token) return;
    const t = token.toLowerCase().replace(/^[^a-z0-9★]+|[^a-z0-9★]+$/gi, '');
    // "88/307" — the number half of the bottom line's number/total pair.
    let core = t;
    if (/^\d+[a-z]?★?\/\d+$/.test(t)) core = t.split('/')[0];
    // "C18-88" — The List style: set code and number joined by a dash.
    const dash = core.match(/^([a-z0-9]+)-(\d+[a-z]?★?)$/);
    if (dash && !out.setCode && !out.number && isSetCode(dash[1])) {
      out.setCode = dash[1];
      if (sets && sets.byCode && sets.byCode.has(dash[1])) out.setName = sets.byCode.get(dash[1]).name;
      out.number = dash[2];
      return;
    }
    if (/^(19|20)\d{2}$/.test(core) && !out.year) {
      const y = parseInt(core, 10);
      if (y >= 1993 && y <= maxYear) { out.year = core; return; }
    }
    if (/^\d{1,6}[a-z]?★?$/.test(core) && !out.number) { out.number = core; return; }
    if (!out.setCode && core.length >= 2 && core.length <= 6 && isSetCode(core)) {
      out.setCode = core;
      if (sets && sets.byCode && sets.byCode.has(core)) out.setName = sets.byCode.get(core).name;
      return;
    }
    out.nameWords.push(token);
  });
  return out;
}

function describeLookupParse(p, artistWords) {
  const bits = [];
  if (p.nameWords.length) bits.push('"' + p.nameWords.join(' ') + '"');
  if (p.number) bits.push('#' + p.number);
  if (p.setCode) bits.push('set ' + (p.setName || p.setCode.toUpperCase()));
  if (p.year) bits.push('year ' + p.year);
  if (artistWords && artistWords.length) bits.push('artist "' + artistWords.join(' ') + '"');
  return bits.length ? 'Read as: ' + bits.join(' · ') : '';
}

function buildLookupAttempts(raw, sets) {
  const text = String(raw || '').trim();
  // Already a Scryfall query (or an exact-name search from a suggestion
  // row): pass through untouched, exactly one attempt.
  if (!text || /[:"!<>=()]/.test(text)) return [{ q: text, note: '' }];
  const attempts = [{ q: text, note: '' }];
  const seen = new Set([text]);
  const push = (q, note) => {
    q = (q || '').trim().replace(/\s+/g, ' ');
    if (q && !seen.has(q) && attempts.length < 9) { seen.add(q); attempts.push({ q, note }); }
  };
  const p = parseLookupInput(text, sets);
  const filters = (number, year) => {
    const f = [];
    if (number) f.push('cn:' + number);
    if (p.setCode) f.push('s:' + p.setCode);
    if (year) f.push('year:' + year);
    return f;
  };
  // Name + number/set/year in any typed order.
  push([p.nameWords.join(' ')].concat(filters(p.number, p.year)).join(' '),
    describeLookupParse(p));
  // A 4-digit term can be a big collector number instead of a year
  // (Secret Lair numbers run past 1000): retry it as the number.
  if (p.year && !p.number) {
    push([p.nameWords.join(' ')].concat(filters(p.year, null)).join(' '),
      describeLookupParse({ nameWords: p.nameWords, number: p.year, setCode: p.setCode, setName: p.setName }));
  }
  // Trailing words as the artist: "Dream Cache Gregory", or the whole
  // text when nothing is left for the name ("D. Alexander Gregory").
  for (let k = 1; k <= Math.min(3, p.nameWords.length); k++) {
    const artistWords = p.nameWords.slice(p.nameWords.length - k);
    const namePart = p.nameWords.slice(0, p.nameWords.length - k).join(' ');
    push([namePart, 'a:"' + artistWords.join(' ') + '"']
      .concat(filters(p.number, p.year)).join(' '),
      describeLookupParse({ nameWords: p.nameWords.slice(0, p.nameWords.length - k), number: p.number, setCode: p.setCode, setName: p.setName, year: p.year }, artistWords));
  }
  return attempts;
}
/* LOOKUP-PARSE-END */

let lookupSetsCache; // undefined = not loaded yet, null = unavailable
async function ensureLookupSets() {
  if (lookupSetsCache !== undefined) return lookupSetsCache;
  lookupSetsCache = null;
  try {
    const res = await fetch('https://api.scryfall.com/sets',
      { headers: { 'Accept': 'application/json' } });
    if (!res.ok) return null;
    const json = await res.json();
    const byCode = new Map();
    const byName = [];
    (json.data || []).forEach(s => {
      if (!s.code || !s.name) return;
      byCode.set(s.code.toLowerCase(), { code: s.code.toLowerCase(), name: s.name });
      if (s.name.length >= 4) byName.push({ key: s.name.toLowerCase(), code: s.code.toLowerCase(), name: s.name });
    });
    byName.sort((a, b) => b.key.length - a.key.length);
    lookupSetsCache = { byCode, byName };
  } catch (e) {
    lookupSetsCache = null;
  }
  return lookupSetsCache;
}

/* The v56 attempt chain, shared by Look up and Quick File (v57): tries
   the text as a plain name search first, then the number/set/year/
   artist readings in order, and returns { cards, note } for the first
   reading that matched — or null when no reading matched anything.
   Throws on a real fetch/API failure (a 404 just moves to the next
   reading). Rendering and filing stay with the callers. */
async function lookupAttemptSearch(q) {
  const sets = await ensureLookupSets();
  const attempts = buildLookupAttempts(q, sets);
  for (const attempt of attempts) {
    const url = 'https://api.scryfall.com/cards/search?unique=prints&order=name&q=' +
      encodeURIComponent(attempt.q);
    const res = await fetch(url, { headers: { 'Accept': 'application/json' } });
    if (res.status === 404) continue; // this reading matched nothing — try the next
    if (!res.ok) throw new Error('Scryfall returned ' + res.status);
    const json = await res.json();
    const all = json.data || [];
    if (!all.length) continue;
    return { cards: all, note: attempt.note };
  }
  return null;
}

async function runLookupQuery(q) {
  const box = $('#lookup-results');
  const status = $('#lookup-status');
  $('#lookup-panel').hidden = true;
  if (!q) return;
  status.textContent = 'Searching…';
  box.innerHTML = '';
  try {
    const found = await lookupAttemptSearch(q);
    if (!found) {
      status.textContent = 'No cards matched that search.';
      return;
    }
    await ensureLookupOwned();
    const results = found.cards.slice(0, 60);
    status.textContent = (found.note ? found.note + ' — ' : '') +
      results.length + ' printings — tap the one you have.';
    results.forEach(card => box.appendChild(lookupHit(card)));
    appendTruncationNote(box, found.cards.length, 60);
  } catch (err) {
    status.textContent = 'Search failed: ' + friendlyError(err);
  }
}

function lookupHit(card) {
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'search-hit';
  const img = scryImage(card);
  const owned = lookupOwnedText(card);
  btn.innerHTML =
    (img ? '<img src="' + esc(img) + '" alt="">' : '') +
    '<span><span class="hit-name">' + esc(card.printed_name && card.lang !== 'en' ? card.printed_name : card.name) + '</span><br>' +
    '<span class="hit-sub">' + esc(card.set_name || '') + ' · #' + esc(card.collector_number || '') +
    ' · ' + esc(card.rarity || '') + (card.lang && card.lang !== 'en' ? ' · ' + esc(card.lang.toUpperCase()) : '') + '</span>' +
    (owned ? '<br><span class="hit-owned">' + esc(owned) + '</span>' : '') + '</span>';
  btn.addEventListener('click', () => showLookupPanel(card));
  return btn;
}

async function lookupOwnedLine(card) {
  try {
    const { data } = await sb.from('binder_cards')
      .select('quantity, is_foil')
      .eq('owner_id', state.user.id).eq('scryfall_id', card.id);
    const rows = data || [];
    if (!rows.length) return 'You don\u2019t own this printing yet.';
    const foil = rows.filter(r => r.is_foil).reduce((a, r) => a + (r.quantity || 1), 0);
    const non = rows.filter(r => !r.is_foil).reduce((a, r) => a + (r.quantity || 1), 0);
    const bits = [];
    if (non) bits.push(non + ' non-foil');
    if (foil) bits.push(foil + ' foil');
    return 'You own ' + (non + foil) + ' of this printing (' + bits.join(', ') + ').';
  } catch (e) {
    return '';
  }
}

async function showLookupPanel(card) {
  const panel = $('#lookup-panel');
  const img = scryImage(card);
  const { data: binders } = await sb.from('binders')
    .select('id, name, is_main').eq('owner_id', state.user.id).order('created_at');
  const binderList = binders || [];
  // A-15 (v15): the default filing binder is the is_main FLAG, never a
  // name match — renaming Main Collection must not redirect filings.
  const mainId = (binderList.find(b => b.is_main) || binderList[0] || {}).id;
  const binderOptions = binderList.map(b =>
    '<option value="' + esc(b.id) + '"' + (b.id === mainId ? ' selected' : '') + '>' + esc(b.name) + '</option>').join('');
  panel.innerHTML =
    '<div class="pick-row">' +
      (img ? '<img src="' + esc(img) + '" alt="" style="width:90px;border-radius:8px;">' : '') +
      '<strong>' + esc(card.name) + '</strong>' +
      '<span class="muted">' + esc(card.set_name || '') + ' #' + esc(card.collector_number || '') +
        ' · ' + esc(card.rarity || '') + (card.lang && card.lang !== 'en' ? ' · ' + esc(card.lang.toUpperCase()) : '') + '</span>' +
      '<span class="muted" data-lookup-owned>Checking your binders…</span>' +
      '<label>Finish ' +
        '<select id="lookup-finish">' + finishOptionsHtml(card) + '</select></label>' +
      '<label>Add to ' +
        '<select id="lookup-binder">' + binderOptions + '</select></label>' +
      '<span class="muted" data-lookup-hint></span>' +
      '<button type="button" class="btn btn-accent" id="lookup-add">Add</button>' +
      '<button type="button" class="btn btn-ghost" id="lookup-cancel">Close</button>' +
    '</div>';
  panel.hidden = false;
  panel.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  const ownedEl = panel.querySelector('[data-lookup-owned]');
  ownedEl.textContent = await lookupOwnedLine(card);
  // A-21 hint (v15): signpost what the chosen binder means for Spares.
  const lookupHintEl = panel.querySelector('[data-lookup-hint]');
  const paintLookupHint = () => {
    const chosen = binderList.find(x => x.id === $('#lookup-binder').value);
    lookupHintEl.textContent = chosen && chosen.is_main
      ? 'Filed into your Main Collection, so it counts in Spares and the set binders.'
      : 'Only cards in your Main Collection count in Spares and the set binders.';
  };
  $('#lookup-binder').addEventListener('change', paintLookupHint);
  paintLookupHint();
  $('#lookup-cancel').addEventListener('click', () => { panel.hidden = true; });
  $('#lookup-add').addEventListener('click', async () => {
    const binder = binderList.find(b => b.id === $('#lookup-binder').value);
    if (!binder) { showNotice('Pick a binder first.', 4000); return; }
    const finish = $('#lookup-finish').value;
    const isFoil = finish !== 'nonfoil'; // etched files as foil (single flag)
    try {
      await fileCardIntoBinder(card, binder, isFoil, finish);
      showNotice('Added ' + card.name + ' (' + (FINISH_LABELS[finish] || finish).toLowerCase() + ') to ' + binder.name);
      ownedEl.textContent = await lookupOwnedLine(card);
    } catch (err) {
      showNotice('Could not add card: ' + friendlyError(err), 6000);
    }
  });
}

/* ---------------- quick file: say the name + number, file it ----------------
   (v57, Jakson's ask 2026-12-21) In the Look up tab's Add to collection
   section. Speak (or type) a card name plus its bottom-left collector
   number — "Dream Cache 88", "Dream Cache C18 88" — and the v56 lookup
   chain (lookupAttemptSearch) resolves the exact printing. Exactly one
   match shows a confirmation panel (the card, a finish picker, a File
   button); several matches show as picks to choose from; no match says
   so plainly. BATCH mode takes a whole spoken/typed list at once: it
   is split into entries, each resolved the same way, and ALL results
   are shown as a review list first — exactly-one entries marked ready,
   ambiguous ones need a pick, unresolved ones are flagged and
   excluded. One confirm tap files only the ready/chosen entries and
   every row reports its own result.
   Filing reuses fileCardIntoBinder into the member's Main Collection,
   quantity 1, and happens ONLY from a confirmation tap (the single
   panel's File button, or the batch review's File button) — a
   misheard name or number can show the wrong card, but it can never
   file it. Voice uses the browser's own speech recognition where it
   exists; the mic buttons stay hidden where it doesn't, and typing
   works everywhere. Spoken numbers arrive as words ("eighty eight"),
   so a number-words reading is retried when the literal words match
   nothing; typed text is always tried literally first, so an exact
   name containing number words is never mangled in single mode. */

/* QUICKFILE-BEGIN */
function quickFileNormalizeQuery(raw) {
  const ONES = { zero: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7,
    eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, thirteen: 13, fourteen: 14,
    fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19 };
  const TENS = { twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90 };
  const wordOf = (t) => t.toLowerCase().replace(/[^a-z]/g, '');
  const isNumWord = (w) => (w in ONES) || (w in TENS) || w === 'hundred' || w === 'thousand';
  const tokens = String(raw || '').replace(/-/g, ' ').split(/\s+/).filter(Boolean);
  const out = [];
  let i = 0;
  while (i < tokens.length) {
    if (!isNumWord(wordOf(tokens[i]))) { out.push(tokens[i]); i++; continue; }
    let total = 0, current = 0, j = i, consumed = false;
    while (j < tokens.length) {
      const w = wordOf(tokens[j]);
      if (w in ONES) { current += ONES[w]; j++; consumed = true; }
      else if (w in TENS) { current += TENS[w]; j++; consumed = true; }
      else if (w === 'hundred') { current = (current || 1) * 100; j++; consumed = true; }
      else if (w === 'thousand') { total += (current || 1) * 1000; current = 0; j++; consumed = true; }
      else if (w === 'and' && consumed && j + 1 < tokens.length && isNumWord(wordOf(tokens[j + 1]))) { j++; }
      else break;
    }
    if (consumed) {
      let numStr = String(total + current);
      // Keep a list separator glued to the last number word ("eight,")
      // so batch splitting can still see the entry boundary.
      const lastRaw = tokens[j - 1];
      if (lastRaw && /[,;:]$/.test(lastRaw)) numStr += lastRaw.slice(-1);
      out.push(numStr);
      i = j;
    }
    else { out.push(tokens[i]); i++; }
  }
  return out.join(' ');
}

/* Split a batch list into entries. Lines and semicolons always split.
   A comma splits ONLY when the text since the last split ends with a
   number-ish token (a collector number, an NNN/total pair, or a
   set-number dash token) — every spoken entry ends with its number, so
   this keeps commas inside card names ("Jace, the Mind Sculptor 65")
   intact. Entries that end without a number (an artist-only tail, a
   name trailed off) merge into the next entry and simply resolve as
   not-found in review: flagged and excluded, never misfiled. */
function quickFileSplitBatch(text) {
  const entries = [];
  const endsWithNumber = (s) => /(\d+[a-z]?★?(\/\d+)?|[a-z0-9]+-\d+[a-z]?★?)$/i
    .test(s.replace(/[\s.]+$/, ''));
  String(text || '').split(/[\n;]+/).forEach((rawSegment) => {
    // Number words are normalised per segment (never across the whole
    // list — normalising flattens line breaks, which ARE separators).
    const segment = quickFileNormalizeQuery(rawSegment);
    let cur = '';
    const parts = segment.split(',');
    parts.forEach((part, idx) => {
      cur = cur ? cur + ',' + part : part;
      if (idx === parts.length - 1 || endsWithNumber(cur.trim())) {
        const entry = cur.trim();
        if (entry) entries.push(entry);
        cur = '';
      }
    });
  });
  return entries;
}

/* Map a lookupAttemptSearch result to the Quick File verdict. */
function quickFileVerdict(found) {
  if (!found || !Array.isArray(found.cards) || !found.cards.length) return { kind: 'none' };
  if (found.cards.length === 1) return { kind: 'one', card: found.cards[0] };
  return { kind: 'many', cards: found.cards };
}

/* Sounds-like name repair (v58): phone speech recognition does not
   know Magic card names and autocorrects them to similar-sounding
   English ("Archaeomancer" heard as "Archie Mancer", "Yawgmoth" as
   "Yog Moth"). These pure helpers rank real card names by edit
   distance over squashed forms (spaces and punctuation removed),
   also trying each name's leading-token prefixes, so a heard
   fragment of a longer name ("Yog Moth" for "Yawgmoth's Will") can
   still land on it. */
function quickFileSquashName(s) {
  return String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '');
}

/* Levenshtein distance with an early exit: returns cap + 1 as soon as
   the distance provably exceeds cap. */
function quickFileEditDistance(a, b, cap) {
  if (a === b) return 0;
  if (Math.abs(a.length - b.length) > cap) return cap + 1;
  let prev = [];
  for (let j = 0; j <= b.length; j++) prev[j] = j;
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    let rowMin = i;
    for (let j = 1; j <= b.length; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1,
        prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (cur[j] < rowMin) rowMin = cur[j];
    }
    if (rowMin > cap) return cap + 1;
    prev = cur;
  }
  return prev[b.length];
}

/* The closest real card names to a heard name: up to `limit` names
   whose best squashed distance (the full name, or a leading-token
   prefix of it) sits within a length-scaled cap, best first. Names
   starting with a different letter are bucketed out for speed; if
   that bucket finds nothing, the whole catalogue gets its chance. */
function quickFileClosestNames(heardName, catalog, limit) {
  const heard = quickFileSquashName(heardName);
  if (!heard || !Array.isArray(catalog)) return [];
  const rank = (names) => {
    const scored = [];
    for (const name of names) {
      const tokens = String(name || '').split(/\s+/).filter(Boolean);
      if (!tokens.length) continue;
      let prefix = '', best = Infinity, bestCap = 0;
      for (let k = 0; k < tokens.length; k++) {
        prefix += quickFileSquashName(tokens[k]);
        if (!prefix) continue;
        const cap = Math.max(2, Math.ceil(0.35 * Math.max(heard.length, prefix.length)));
        const d = quickFileEditDistance(heard, prefix, cap);
        if (d < best) { best = d; bestCap = cap; }
        if (prefix.length > heard.length + 4) break;
      }
      if (best <= bestCap) {
        scored.push({ name, d: best,
          lenDiff: Math.abs(quickFileSquashName(name).length - heard.length) });
      }
    }
    scored.sort((x, y) => (x.d - y.d) || (x.lenDiff - y.lenDiff));
    return scored.slice(0, limit || 5).map(s => s.name);
  };
  const sameLetter = catalog.filter(n => quickFileSquashName(n).charAt(0) === heard.charAt(0));
  const inBucket = rank(sameLetter);
  return inBucket.length ? inBucket : rank(catalog);
}

/* Collector-number match for the snap's anchor filter: equal after
   leading-zero normalisation, or equal to the part after a dash
   (List-style numbers like "C15-169"). */
function quickFileNumberMatches(card, number) {
  const norm = (v) => String(v || '').toLowerCase().replace(/^0+(?=\d)/, '');
  const want = norm(number);
  const have = norm(card && card.collector_number);
  if (!want || !have) return false;
  return have === want || have.split('-').pop() === want;
}
/* QUICKFILE-END */

/* Resolve one spoken/typed phrase: literal text first (typed exact
   names keep priority), then the number-words reading when the
   literal words matched nothing. Returns { found, heard } where
   heard is the text that actually resolved (shown back to him). */
async function quickFileResolve(raw) {
  let found = await lookupAttemptSearch(raw);
  let heard = String(raw || '').trim();
  if (!found) {
    const normalized = quickFileNormalizeQuery(raw);
    if (normalized && normalized !== heard) {
      found = await lookupAttemptSearch(normalized);
      if (found) heard = normalized;
    }
  }
  return { found, heard };
}

let cardNamesCache; // undefined = not loaded yet, null = unavailable
async function ensureCardNames() {
  if (cardNamesCache !== undefined) return cardNamesCache;
  cardNamesCache = null;
  try {
    const res = await fetch('https://api.scryfall.com/catalog/card-names',
      { headers: { 'Accept': 'application/json' } });
    if (!res.ok) return null;
    const json = await res.json();
    if (Array.isArray(json.data) && json.data.length) cardNamesCache = json.data;
  } catch (e) {
    cardNamesCache = null;
  }
  return cardNamesCache;
}

/* Sounds-like snap (v58): when every literal and interpreted reading
   of a Quick File phrase missed, rank the real card-name catalogue
   by sounds-like distance to the heard name, fetch those names'
   printings, and keep the ones matching the heard number / set /
   year — the number is the anchor, because it is the part speech
   recognition usually gets right. Returns candidate printings to
   show as PICTURE PICKS: never auto-ready, never auto-filed, and a
   snap row stays excluded until he taps a picture, exactly like an
   ambiguous row. Best-effort: any failure (offline, rate limit,
   nothing plausible) returns [] and the plain not-found stands. */
async function quickFileSnapCards(raw) {
  try {
    const sets = await ensureLookupSets();
    const p = parseLookupInput(raw, sets);
    const heardName = p.nameWords.join(' ');
    if (quickFileSquashName(heardName).length < 4) return [];
    const catalog = await ensureCardNames();
    if (!catalog) return [];
    const names = quickFileClosestNames(heardName, catalog, 5);
    if (!names.length) return [];
    let tiles = [];
    for (const name of names) {
      const url = 'https://api.scryfall.com/cards/search?unique=prints&order=name&q=' +
        encodeURIComponent('!"' + String(name).replace(/"/g, '') + '"');
      const res = await fetch(url, { headers: { 'Accept': 'application/json' } });
      if (res.status === 429) break; // keep what we have; never hammer
      if (!res.ok) continue;
      const json = await res.json();
      tiles = tiles.concat(json.data || []);
      if (names.length > 1) await new Promise(r => setTimeout(r, 60));
    }
    if (!tiles.length) return [];
    let out = tiles;
    if (p.number) {
      const byNum = out.filter(c => quickFileNumberMatches(c, p.number));
      if (byNum.length) out = byNum;
    }
    if (p.setCode) {
      const bySet = out.filter(c => c.set === p.setCode);
      if (bySet.length) out = bySet;
    }
    if (p.year) {
      const byYear = out.filter(c => String(c.released_at || '').slice(0, 4) === p.year);
      if (byYear.length) out = byYear;
    }
    const seenIds = new Set();
    return out.filter(c => !seenIds.has(c.id) && seenIds.add(c.id)).slice(0, 18);
  } catch (e) {
    return [];
  }
}

/* The member's Main Collection (the is_main FLAG decides, never a
   name match — the same rule as the Look up panel), fetched fresh so
   Quick File never files into a stale binder list. */
async function quickFileMainBinder() {
  const { data: binders } = await sb.from('binders')
    .select('id, name, is_main').eq('owner_id', state.user.id).order('created_at');
  const list = binders || [];
  return list.find(b => b.is_main) || list[0] || null;
}

function toggleQuickFilePanel() {
  const box = $('#quickfile-box');
  box.hidden = !box.hidden;
}

/* ---- single card ---- */

async function runQuickFile() {
  const input = $('#quickfile-input');
  const status = $('#quickfile-status');
  const picks = $('#quickfile-picks');
  const confirm = $('#quickfile-confirm');
  const raw = input.value.trim();
  picks.innerHTML = '';
  confirm.hidden = true;
  if (!raw) { status.textContent = 'Say or type a card name and its number first.'; return; }
  status.textContent = 'Finding that printing…';
  try {
    const { found, heard } = await quickFileResolve(raw);
    const verdict = quickFileVerdict(found);
    if (verdict.kind === 'none') {
      // Sounds-like snap: the name may have been misheard by speech
      // recognition. Suggestions render as the same picture picks and
      // file nothing on their own — tapping one leads to the usual
      // confirmation panel.
      const snap = await quickFileSnapCards(raw);
      if (snap.length) {
        await ensureLookupOwned();
        status.textContent = 'No exact match for “' + heard + '” — if the name was misheard, it might be one of these. Tap the card you meant.';
        snap.forEach(card => picks.appendChild(quickFilePick(card)));
        return;
      }
      status.textContent = 'No card matched “' + heard + '”. Check the name and the number and try again — nothing was filed.';
      return;
    }
    await ensureLookupOwned();
    const notePrefix = found.note ? found.note + ' — ' : '';
    if (verdict.kind === 'one') {
      status.textContent = notePrefix + 'Found it — check it\u2019s the right one, pick the finish, then File it.';
      showQuickFileConfirm(verdict.card);
      return;
    }
    status.textContent = notePrefix + verdict.cards.length +
      ' printings match — tap the one you have. Nothing is filed until you tap File on the next screen.';
    verdict.cards.slice(0, 60).forEach(card => picks.appendChild(quickFilePick(card)));
    appendTruncationNote(picks, verdict.cards.length, 60);
  } catch (err) {
    status.textContent = 'Quick file failed: ' + friendlyError(err);
  }
}

/* Small card picture for Quick File pick tiles: Scryfall's "small"
   image (146×204) is plenty at tile size and loads fast on a phone —
   scryImage's "normal" is several times the pixels for the same slot. */
function quickFileThumb(card) {
  const uris = (card && card.image_uris) ||
    (card && card.card_faces && card.card_faces[0] && card.card_faces[0].image_uris);
  if (!uris) return null;
  return uris.small || uris.normal || null;
}

/* Short finish text for a pick tile ("Non-foil", "Foil",
   "Non-foil / Foil") — from the printing's real Scryfall finish list. */
function quickFileFinishText(card) {
  const finishes = (card && Array.isArray(card.finishes) && card.finishes.length)
    ? card.finishes : ['nonfoil'];
  const short = { nonfoil: 'Non-foil', foil: 'Foil', etched: 'Etched' };
  return finishes.map(f => short[f] || f).join(' / ');
}

/* The "needs a pick" PICTURE grid (v58): Jakson identifies a printing
   by LOOKING at it — the art and the set symbol — not by reading set
   names in a text dropdown, so every candidate is a tappable picture
   tile labelled underneath with its set name, collector number and
   finishes. Tapping a tile settles the row (the wiring lives in
   quickFileBatchRow). Pure string builder (no DOM) so the verify
   harness can check the markup directly. */
function quickFilePickGridHtml(candidates, i, lead) {
  return '<span class="muted">' + esc(lead || 'Tap the picture of the printing you have — the art and the set symbol are on the card.') + '</span>' +
    '<div style="display:flex;flex-wrap:wrap;gap:.5rem;width:100%;">' +
    candidates.map((c, ci) => {
      const img = quickFileThumb(c);
      return '<button type="button" data-qf-batch-pickbtn="' + i + ':' + ci + '"' +
        ' style="display:flex;flex-direction:column;align-items:center;gap:.3rem;width:96px;padding:.4rem .3rem;' +
        'background:var(--surface);border:1px solid var(--border);border-radius:10px;color:var(--text);cursor:pointer;">' +
        (img ? '<img src="' + esc(img) + '" alt="" loading="lazy" ' +
          'style="width:80px;height:112px;object-fit:cover;border-radius:6px;background:var(--surface-2);">' : '') +
        '<span style="font-size:.72rem;line-height:1.3;text-align:center;">' +
          esc(c.set_name || '') + '<br>#' + esc(c.collector_number || '') +
          ' · ' + esc(quickFileFinishText(c)) + '</span>' +
      '</button>';
    }).join('') +
    '</div>';
}

function quickFilePick(card) {
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'search-hit';
  const img = quickFileThumb(card);
  const owned = lookupOwnedText(card);
  btn.innerHTML =
    (img ? '<img src="' + esc(img) + '" alt="">' : '') +
    '<span><span class="hit-name">' + esc(card.printed_name && card.lang !== 'en' ? card.printed_name : card.name) + '</span><br>' +
    '<span class="hit-sub">' + esc(card.set_name || '') + ' · #' + esc(card.collector_number || '') +
    ' · ' + esc(card.rarity || '') + (card.lang && card.lang !== 'en' ? ' · ' + esc(card.lang.toUpperCase()) : '') + '</span>' +
    (owned ? '<br><span class="hit-owned">' + esc(owned) + '</span>' : '') + '</span>';
  btn.addEventListener('click', () => showQuickFileConfirm(card));
  return btn;
}

async function showQuickFileConfirm(card) {
  const panel = $('#quickfile-confirm');
  const img = scryImage(card);
  const main = await quickFileMainBinder();
  panel.innerHTML =
    '<div class="pick-row">' +
      (img ? '<img src="' + esc(img) + '" alt="" style="width:90px;border-radius:8px;">' : '') +
      '<strong>' + esc(card.name) + '</strong>' +
      '<span class="muted">' + esc(card.set_name || '') + ' #' + esc(card.collector_number || '') +
        ' · ' + esc(card.rarity || '') + (card.lang && card.lang !== 'en' ? ' · ' + esc(card.lang.toUpperCase()) : '') + '</span>' +
      '<span class="muted" data-qf-owned>Checking your binders…</span>' +
      '<label>Finish ' +
        '<select id="quickfile-finish">' + finishOptionsHtml(card) + '</select></label>' +
      '<span class="muted">Files 1 copy into: <strong>' + esc(main ? main.name : '—') + '</strong></span>' +
      '<button type="button" class="btn btn-accent" id="quickfile-file">File it</button>' +
      '<button type="button" class="btn btn-ghost" id="quickfile-cancel">Cancel</button>' +
    '</div>';
  panel.hidden = false;
  panel.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  const ownedEl = panel.querySelector('[data-qf-owned]');
  ownedEl.textContent = await lookupOwnedLine(card);
  $('#quickfile-cancel').addEventListener('click', () => { panel.hidden = true; });
  $('#quickfile-file').addEventListener('click', async () => {
    if (!main) { showNotice('No Main Collection found to file into.', 5000); return; }
    const finish = $('#quickfile-finish').value;
    const isFoil = finish !== 'nonfoil'; // etched files as foil (single flag)
    const btn = $('#quickfile-file');
    btn.disabled = true;
    try {
      await fileCardIntoBinder(card, main, isFoil, finish);
      showNotice('Filed ' + card.name + ' (' + (FINISH_LABELS[finish] || finish).toLowerCase() + ') into ' + main.name);
      ownedEl.textContent = await lookupOwnedLine(card);
      btn.textContent = 'Filed ✓';
      $('#quickfile-input').value = '';
    } catch (err) {
      btn.disabled = false;
      showNotice('Could not file card: ' + friendlyError(err), 6000);
    }
  });
}

/* ---- batch list ---- */

const QUICKFILE_BATCH_MAX = 30;
let quickFileBatch = []; // { raw, kind: 'ready'|'pick'|'none', card, candidates, include, result }

async function runQuickFileBatch() {
  const status = $('#quickfile-batch-status');
  const fileBtn = $('#quickfile-batch-file');
  const text = $('#quickfile-batch-input').value;
  // Batch is voice-first: quickFileSplitBatch normalises number words
  // per segment so the comma rule can see the digits entries end with.
  const entries = quickFileSplitBatch(text);
  quickFileBatch = [];
  renderQuickFileBatch();
  fileBtn.hidden = true;
  if (!entries.length) {
    status.textContent = 'Nothing to review yet — say or type a list first, one card and its number at a time.';
    return;
  }
  const shown = entries.slice(0, QUICKFILE_BATCH_MAX);
  const extra = entries.length - shown.length;
  status.textContent = 'Resolving ' + shown.length + ' entries…';
  for (let i = 0; i < shown.length; i++) {
    const raw = shown[i];
    let verdict = { kind: 'none' };
    try {
      const { found } = await quickFileResolve(raw);
      verdict = quickFileVerdict(found);
    } catch (err) { /* a failed read is a not-found row, never a stop */ }
    if (verdict.kind === 'one') {
      quickFileBatch.push({ raw, kind: 'ready', card: verdict.card, candidates: null, include: true, result: '' });
    } else if (verdict.kind === 'many') {
      quickFileBatch.push({ raw, kind: 'pick', card: null, candidates: verdict.cards.slice(0, 60), include: false, result: '' });
    } else {
      // Sounds-like snap: a misheard name becomes a ⚠ pick row of
      // picture suggestions (excluded until he taps one), never a
      // silent ready and never filed on its own.
      const snapCards = await quickFileSnapCards(raw);
      if (snapCards.length) {
        quickFileBatch.push({ raw, kind: 'pick', card: null, candidates: snapCards.slice(0, 60), include: false, result: '', snap: true });
      } else {
        quickFileBatch.push({ raw, kind: 'none', card: null, candidates: null, include: false, result: '' });
      }
    }
    status.textContent = 'Resolving ' + (i + 1) + ' of ' + shown.length + '…';
    renderQuickFileBatch();
    if (i + 1 < shown.length) await new Promise(r => setTimeout(r, 120));
  }
  await ensureLookupOwned();
  renderQuickFileBatch();
  const ready = quickFileBatch.filter(e => e.kind === 'ready').length;
  const picks = quickFileBatch.filter(e => e.kind === 'pick').length;
  const snaps = quickFileBatch.filter(e => e.snap).length;
  const none = quickFileBatch.filter(e => e.kind === 'none').length;
  status.textContent = 'Review: ' + ready + ' ready' +
    (picks ? ', ' + picks + ' need' + (picks === 1 ? 's' : '') + ' a pick' : '') +
    (snaps ? ' (' + snaps + ' of them a sounds-like suggestion)' : '') +
    (none ? ', ' + none + ' not found (skipped)' : '') +
    (extra > 0 ? '. Only the first ' + QUICKFILE_BATCH_MAX + ' entries were read — ' + extra + ' more were left out.' : '') +
    ' Nothing is filed until you tap the File button.';
}

function renderQuickFileBatch() {
  const list = $('#quickfile-batch-list');
  const fileBtn = $('#quickfile-batch-file');
  list.innerHTML = '';
  quickFileBatch.forEach((entry, i) => list.appendChild(quickFileBatchRow(entry, i)));
  const pending = quickFileBatch.filter(e => e.include && e.card && !e.result).length;
  if (pending > 0) {
    fileBtn.textContent = 'File ' + pending + ' card' + (pending === 1 ? '' : 's') + ' into Main Collection';
    fileBtn.hidden = false;
    fileBtn.disabled = false;
  } else {
    fileBtn.hidden = quickFileBatch.length === 0;
    if (quickFileBatch.length) fileBtn.textContent = 'Nothing ready to file';
    fileBtn.disabled = true;
  }
}

function quickFileBatchRow(entry, i) {
  const row = document.createElement('div');
  row.className = 'pick-row';
  const head = entry.kind === 'none' ? '✗ Not found'
    : entry.card ? '✓ Ready'
    : entry.snap ? '⚠ Sounds like — pick the card'
    : '⚠ Pick the printing';
  let html = '<strong>' + esc(head) + '</strong>' +
    '<span class="muted">“' + esc(entry.raw) + '”</span>';
  if (entry.kind === 'none') {
    html += '<span class="muted">No printing matched — this one is skipped.</span>';
  } else if (entry.kind === 'pick' && !entry.card) {
    html += quickFilePickGridHtml(entry.candidates, i, entry.snap
      ? 'The name may have been misheard — tap the card you meant, if it\u2019s here.'
      : undefined);
  } else if (entry.card) {
    const img = scryImage(entry.card);
    const owned = lookupOwnedText(entry.card);
    html += (img ? '<img src="' + esc(img) + '" alt="" style="width:46px;border-radius:6px;">' : '') +
      '<span><span class="hit-name">' + esc(entry.card.name) + '</span><br>' +
      '<span class="hit-sub">' + esc(entry.card.set_name || '') + ' · #' + esc(entry.card.collector_number || '') +
      ' · ' + esc(entry.card.rarity || '') + '</span>' +
      (owned ? '<br><span class="hit-owned">' + esc(owned) + '</span>' : '') + '</span>' +
      '<label>Finish ' +
        '<select data-qf-batch-finish="' + i + '">' + finishOptionsHtml(entry.card) + '</select></label>' +
      (entry.result ? '<span class="muted">' + esc(entry.result) + '</span>'
        : '<button type="button" class="btn btn-ghost" data-qf-batch-skip="' + i + '">' +
          (entry.include ? 'Skip this one' : 'Skipped — undo') + '</button>');
  }
  row.innerHTML = html;
  row.querySelectorAll('[data-qf-batch-pickbtn]').forEach(pickBtn => {
    pickBtn.addEventListener('click', () => {
      const ci = Number(pickBtn.getAttribute('data-qf-batch-pickbtn').split(':')[1]);
      const chosen = entry.candidates[ci];
      if (chosen) { entry.card = chosen; entry.include = true; }
      renderQuickFileBatch();
    });
  });
  const skipBtn = row.querySelector('[data-qf-batch-skip]');
  if (skipBtn) skipBtn.addEventListener('click', () => {
    entry.include = !entry.include;
    renderQuickFileBatch();
  });
  return row;
}

async function fileQuickFileBatch() {
  const status = $('#quickfile-batch-status');
  const fileBtn = $('#quickfile-batch-file');
  const main = await quickFileMainBinder();
  if (!main) { showNotice('No Main Collection found to file into.', 5000); return; }
  fileBtn.disabled = true;
  const todo = quickFileBatch.filter(e => e.include && e.card && !e.result);
  let filed = 0, failed = 0;
  for (let n = 0; n < todo.length; n++) {
    const entry = todo[n];
    const finishSel = document.querySelector('[data-qf-batch-finish="' + quickFileBatch.indexOf(entry) + '"]');
    const finish = finishSel ? finishSel.value : 'nonfoil';
    const isFoil = finish !== 'nonfoil'; // etched files as foil (single flag)
    status.textContent = 'Filing ' + (n + 1) + ' of ' + todo.length + '…';
    try {
      await fileCardIntoBinder(entry.card, main, isFoil, finish);
      entry.result = 'Filed ✓ (' + (FINISH_LABELS[finish] || finish).toLowerCase() + ')';
      filed++;
    } catch (err) {
      entry.result = 'Failed: ' + friendlyError(err);
      failed++;
    }
    renderQuickFileBatch();
  }
  status.textContent = 'Batch done: ' + filed + ' filed' +
    (failed ? ', ' + failed + ' failed (see the rows)' : '') +
    '. Anything not filed stays out — fix the list and review again to retry.';
  showNotice('Quick file batch: ' + filed + ' filed' + (failed ? ', ' + failed + ' failed' : '') + ' into ' + main.name);
}

/* ---- voice ----
   The browser's own speech recognition, only where it exists (Chrome
   and Android Chrome yes; some browsers no — the mic buttons then stay
   hidden and typing carries the feature). A heard phrase fills the
   input and resolves immediately, but filing still needs the confirm
   tap. The batch mic APPENDS each heard chunk on its own line so the
   entries stay separate. */
function quickFileMakeMic(btnId, onText) {
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  const btn = document.getElementById(btnId);
  if (!SR || !btn) return;
  btn.hidden = false;
  const label = btn.textContent;
  let rec = null;
  btn.addEventListener('click', () => {
    if (rec) { try { rec.stop(); } catch (e) {} return; }
    rec = new SR();
    rec.lang = 'en-US';
    rec.interimResults = false;
    rec.maxAlternatives = 1;
    btn.textContent = '🎤 Listening… tap to stop';
    rec.addEventListener('result', (ev) => {
      const transcript = ev.results && ev.results[0] && ev.results[0][0]
        ? ev.results[0][0].transcript.trim() : '';
      if (transcript) onText(transcript);
    });
    rec.addEventListener('error', () => {
      $('#quickfile-status').textContent = 'Didn\u2019t catch that — try again, or type it.';
    });
    rec.addEventListener('end', () => { rec = null; btn.textContent = label; });
    try { rec.start(); } catch (e) { rec = null; btn.textContent = label; }
  });
}

function initQuickFileVoice() {
  quickFileMakeMic('quickfile-mic', (transcript) => {
    $('#quickfile-input').value = transcript;
    runQuickFile();
  });
  quickFileMakeMic('quickfile-batch-mic', (transcript) => {
    const area = $('#quickfile-batch-input');
    area.value = (area.value.replace(/\s+$/, '') + (area.value.trim() ? '\n' : '') + transcript).trim();
  });
}

/* ---------------- members ---------------- */
function renderMemberList(filterText) {
  const list = $('#member-list');
  const q = String(filterText || '').trim().toLowerCase();
  list.innerHTML = '';
  (state.allMembers || [])
    .filter(p => p.id !== state.user.id)
    .filter(p => !q || String(p.display_name || '').toLowerCase().includes(q))
    .forEach(p => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'member-card';
      btn.innerHTML = '<span class="avatar"></span><span>' + esc(p.display_name || 'Member') + '</span>';
      paintAvatar($('.avatar', btn), p);
      btn.addEventListener('click', () => openMember(p));
      list.appendChild(btn);
    });
  if (!list.children.length) {
    list.innerHTML = '<p class="empty">' + (q ? 'No members match that search.' : 'No other members yet — you are the first here.') + '</p>';
  }
}

function profileById(id) {
  if (state.profile && state.profile.id === id) return state.profile;
  return (state.allMembers || []).find(p => p.id === id) || null;
}

async function ensureProfiles() {
  if (state.allMembers && state.allMembers.length) return;
  const { data } = await sb.from('profiles').select('*').order('display_name', { ascending: true });
  state.allMembers = data || [];
}

async function loadMembers() {
  $('#members-loading').hidden = false;
  $('#members-error').hidden = true;
  try {
    const { data, error } = await sb.from('profiles')
      .select('*').order('display_name', { ascending: true });
    if (error) throw error;
    state.allMembers = data || [];
    renderMemberList($('#member-search').value || '');
  } catch (err) {
    const e = $('#members-error');
    e.textContent = 'Could not load members: ' + friendlyError(err);
    e.hidden = false;
  } finally {
    $('#members-loading').hidden = true;
  }
}

async function openMember(profile) {
  state.memberProfile = profile;
  paintAvatar($('#member-avatar'), profile);
  $('#member-name').textContent = profile.display_name || 'Member';
  $('#member-loading').hidden = false;
  $('#member-empty').hidden = true;
  $('#member-binders').innerHTML = '';
  showPage('member');
  try {
    const { data: binders, error } = await sb.from('binders')
      .select('*').eq('owner_id', profile.id).eq('is_public', true)
      .order('created_at', { ascending: true });
    if (error) throw error;
    // Showcase binders first.
    const sorted = (binders || []).slice().sort((a, b2) =>
      (b2.kind === 'showcase' ? 1 : 0) - (a.kind === 'showcase' ? 1 : 0));
    state.memberBinders = sorted;

    // Stats for their public binders (RLS lets signed-in users read these cards).
    const stats = {};
    if (sorted.length) {
      const { data: cards } = await sb.from('binder_cards')
        .select('binder_id, quantity, unit_price')
        .in('binder_id', sorted.map(b => b.id));
      (cards || []).forEach(c => {
        const s = stats[c.binder_id] || (stats[c.binder_id] = { qty: 0, distinct: 0, value: 0 });
        s.qty += c.quantity || 0; s.distinct += 1;
        s.value += (Number(c.unit_price) || 0) * (c.quantity || 0);
      });
    }
    renderBinderList($('#member-binders'), sorted, stats, true);
    $('#member-empty').hidden = sorted.length > 0 || !!profile.is_public;
    if (!sorted.length && profile.is_public) {
      $('#member-empty').textContent = 'This member is public but has not made any binders public yet.';
      $('#member-empty').hidden = false;
    } else if (!sorted.length) {
      $('#member-empty').textContent = "This member hasn't made anything public yet.";
    }
    await loadMemberExtras(profile, sorted);
  } catch (err) {
    showNotice('Could not load that member: ' + friendlyError(err), 6000);
  } finally {
    $('#member-loading').hidden = true;
  }
}

/* ---------------- my profile ---------------- */
function paintProfileForm() {
  const p = state.profile;
  if (!p) return;
  paintAvatar($('#profile-avatar-preview'), p);
  $('#profile-name').value = p.display_name || '';
  $('#profile-public').checked = !!p.is_public;
  const aiSel = $('#profile-ai-finder');
  if (aiSel) aiSel.checked = aiFinderOn();
  const marketSel = $('#profile-market');
  if (marketSel) marketSel.value = MARKETS[p.price_market] ? p.price_market : 'usd_tcgplayer';
  state.selectedColor = p.profile_color || DEFAULT_COLOR;
  const saved = themeFromProfile(p);
  if (saved) {
    state.themeDraft = saved;
    state.themeDraft.preset = matchPresetId(saved);
    state.selectedColor = saved.accent;
  } else {
    state.themeDraft = {
      preset: null,
      bg: SITE_DEFAULT_THEME.bg,
      surface: SITE_DEFAULT_THEME.surface,
      accent: state.selectedColor,
      text: SITE_DEFAULT_THEME.text
    };
  }
  $('#profile-color-custom').value = state.selectedColor;
  renderPalette();
  syncThemeControls();
  updateContrastWarning();
  paintPushState();
}

function renderPalette() {
  const wrap = $('#color-palette');
  wrap.innerHTML = '';
  PALETTE.forEach(color => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'swatch' + (color === state.selectedColor ? ' selected' : '');
    b.style.background = color;
    b.setAttribute('aria-label', 'Profile colour ' + color);
    b.addEventListener('click', () => setThemeControl('accent', color));
    wrap.appendChild(b);
  });
}

function renderPresets() {
  const wrap = $('#theme-presets');
  if (!wrap) return;
  wrap.innerHTML = '';
  THEME_PRESETS.forEach(p => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'preset-chip' + (state.themeDraft && state.themeDraft.preset === p.id ? ' selected' : '');
    const minis = [p.bg, p.surface, p.accent, p.text]
      .map(c => '<span class="preset-mini" style="background:' + esc(c) + '"></span>').join('');
    b.innerHTML = '<span class="preset-minis">' + minis + '</span>' + esc(p.name);
    b.addEventListener('click', () => applyPreset(p.id));
    wrap.appendChild(b);
  });
}

function renderThemeSwatches(wrap, colors, current, key) {
  if (!wrap) return;
  wrap.innerHTML = '';
  colors.forEach(color => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'swatch' + (color === current ? ' selected' : '');
    b.style.background = color;
    b.setAttribute('aria-label', key + ' colour ' + color);
    b.addEventListener('click', () => setThemeControl(key, color));
    wrap.appendChild(b);
  });
}

/* Push the draft's values into every theme control (chips, swatch rows,
   colour inputs, hex fields). */
function syncThemeControls() {
  const d = state.themeDraft;
  if (!d) return;
  renderPresets();
  renderThemeSwatches($('#theme-bg-palette'), THEME_SWATCHES.bg, d.bg, 'bg');
  renderThemeSwatches($('#theme-surface-palette'), THEME_SWATCHES.surface, d.surface, 'surface');
  renderThemeSwatches($('#theme-text-palette'), THEME_SWATCHES.text, d.text, 'text');
  $('#theme-bg-custom').value = d.bg;
  $('#theme-surface-custom').value = d.surface;
  $('#theme-text-custom').value = d.text;
  $('#theme-bg-hex').value = d.bg;
  $('#theme-surface-hex').value = d.surface;
  $('#theme-text-hex').value = d.text;
  $('#theme-accent-hex').value = d.accent;
  $('#profile-color-custom').value = d.accent;
}

function setThemeControl(key, value) {
  const hex = normHex(value);
  if (!hex || !state.themeDraft) return;
  state.themeDraft[key] = hex;
  state.themeDraft.preset = matchPresetId(state.themeDraft);
  if (key === 'accent') state.selectedColor = hex;
  syncThemeControls();
  renderPalette();
  previewColor();
  updateContrastWarning();
}

function applyPreset(id) {
  if (id === 'default') { resetThemeDraft(); return; }
  const p = THEME_PRESETS.find(x => x.id === id);
  if (!p) return;
  state.themeDraft = { preset: p.id, bg: p.bg, surface: p.surface, accent: p.accent, text: p.text };
  state.selectedColor = p.accent;
  syncThemeControls();
  renderPalette();
  previewColor();
  updateContrastWarning();
}

function resetThemeDraft() {
  state.themeDraft = {
    preset: 'default',
    bg: SITE_DEFAULT_THEME.bg,
    surface: SITE_DEFAULT_THEME.surface,
    accent: SITE_DEFAULT_THEME.accent,
    text: SITE_DEFAULT_THEME.text
  };
  state.selectedColor = state.themeDraft.accent;
  syncThemeControls();
  renderPalette();
  previewColor();
  updateContrastWarning();
}

/* Warning only — a low-contrast pick is the member's call, never blocked. */
function updateContrastWarning() {
  const el = $('#theme-contrast-warning');
  if (!el) return;
  const d = state.themeDraft;
  if (!d) { el.hidden = true; return; }
  el.hidden = !(contrastRatio(d.text, d.bg) < 4.5 || contrastRatio(d.text, d.surface) < 4.5);
}

function previewColor() {
  const d = state.themeDraft;
  if (d) state.selectedColor = d.accent;
  if (d && matchPresetId(d) !== 'default') {
    applyTheme(d);
  } else {
    // Default (or no) draft: clear the theme overrides so the stylesheet
    // defaults rule, and preview just the accent colour.
    const root = document.documentElement;
    THEME_VARS.forEach(v => { if (v !== '--accent') root.style.removeProperty(v); });
    root.style.removeProperty('color-scheme');
    root.style.setProperty('--accent', state.selectedColor);
  }
  const preview = Object.assign({}, state.profile, { profile_color: state.selectedColor });
  paintAvatar($('#profile-avatar-preview'), preview);
}

async function saveProfile(ev) {
  ev.preventDefault();
  $('#profile-error').hidden = true;
  const d = state.themeDraft;
  const draftPreset = d ? matchPresetId(d) : 'default';
  // A draft matching Default saves as a NULL theme (site default applies);
  // the accent also lands in profile_color so avatars and member-page
  // accents stay in sync with the theme.
  const theme = (!d || draftPreset === 'default') ? null : {
    preset: draftPreset,
    bg: d.bg, surface: d.surface, accent: d.accent, text: d.text
  };
  const payload = {
    display_name: $('#profile-name').value.trim() || 'Collector',
    profile_color: state.selectedColor,
    theme: theme,
    is_public: $('#profile-public').checked,
    price_market: ($('#profile-market') && MARKETS[$('#profile-market').value]) ? $('#profile-market').value : 'usd_tcgplayer'
  };
  try {
    const { data, error } = await sb.from('profiles')
      .update(payload).eq('id', state.user.id).select().single();
    if (error) throw error;
    state.profile = data;
    paintHeader();
    applyTheme(themeFromProfile(data));
    initPriceMarket();
    refreshPriceDisplays();
    paintProfileForm();
    $('#profile-status').textContent = 'Saved.';
    showNotice('Profile saved');
  } catch (err) {
    const e = $('#profile-error');
    e.textContent = 'Could not save: ' + friendlyError(err);
    e.hidden = false;
  }
}

async function uploadAvatar(file) {
  if (!file) return;
  const status = $('#avatar-status');
  const ext = (file.name.split('.').pop() || 'jpg').toLowerCase().replace(/[^a-z0-9]/g, '') || 'jpg';
  const path = state.user.id + '/avatar.' + ext;
  status.textContent = 'Uploading…';
  try {
    const { error: upErr } = await sb.storage.from('avatars')
      .upload(path, file, { upsert: true, contentType: file.type || undefined });
    if (upErr) throw upErr;
    const { data: pub } = sb.storage.from('avatars').getPublicUrl(path);
    const url = pub.publicUrl + '?v=' + Date.now(); // cache-bust after replacement
    const { data, error } = await sb.from('profiles')
      .update({ avatar_url: url }).eq('id', state.user.id).select().single();
    if (error) throw error;
    state.profile = data;
    paintHeader();
    paintProfileForm();
    status.textContent = 'Picture updated.';
    showNotice('Profile picture updated');
  } catch (err) {
    status.textContent = 'Upload failed: ' + friendlyError(err);
  }
}

/* ---------------- install (PWA) ---------------- */
let deferredInstallPrompt = null;

function isStandalone() {
  return (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches)
    || window.navigator.standalone === true;
}
function isIOSDevice() {
  return /iphone|ipad|ipod/i.test(window.navigator.userAgent || '');
}
function paintInstallButtons() {
  // Show the button only when an install is actually possible: Chrome's
  // deferred prompt on Android/desktop, or the Share-sheet route on iOS.
  // Never show it once the app is installed (standalone display mode).
  const show = !isStandalone() && (!!deferredInstallPrompt || isIOSDevice());
  document.querySelectorAll('.install-btn').forEach((b) => { b.hidden = !show; });
}
async function onInstallClick() {
  if (deferredInstallPrompt) {
    deferredInstallPrompt.prompt();
    try { await deferredInstallPrompt.userChoice; } catch (e) { /* prompt dismissed */ }
    deferredInstallPrompt = null;
    paintInstallButtons();
  } else if (isIOSDevice()) {
    showNotice('To install on iPhone/iPad: tap the Share button, then "Add to Home Screen".', 8000);
  }
}

/* Share the site link: the phone's share sheet where available
   (navigator.share), otherwise copy the link and say so on the button. */
async function shareSite(btn) {
  const url = window.location.origin + '/';
  if (navigator.share) {
    try {
      await navigator.share({
        title: 'Spellbinder',
        text: 'Spellbinder — organize your Magic: The Gathering binders, scan cards in, and trade with other members.',
        url
      });
      return;
    } catch (e) {
      if (e && e.name === 'AbortError') return; // they closed the share sheet
      // any other failure falls through to copying
    }
  }
  let copied = false;
  try { await navigator.clipboard.writeText(url); copied = true; }
  catch (e) {
    const ta = document.createElement('textarea');
    ta.value = url;
    ta.style.position = 'fixed'; ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    try { copied = document.execCommand('copy'); } catch (err) { copied = false; }
    ta.remove();
  }
  if (btn) {
    const old = btn.textContent;
    btn.textContent = copied ? '✓ Link copied' : url;
    setTimeout(() => { btn.textContent = old; }, 2500);
  }
}
window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault();
  deferredInstallPrompt = e;
  paintInstallButtons();
});
window.addEventListener('appinstalled', () => {
  deferredInstallPrompt = null;
  paintInstallButtons();
});

/* ---------------- push notifications (Package v18) ----------------
   Trade-request Web Push. Design: NOTIFICATIONS-DESIGN.md. A member
   opts in per browser/device from the Profile page (or the Trades
   strip); the subscription is stored in push_subscriptions and a
   trades INSERT trigger calls the send-push Edge Function. Notification
   permission is requested ONLY inside enablePush(), which runs only
   from an explicit tap — never on load. */
const pushSupported = ('serviceWorker' in navigator) && ('PushManager' in window) && ('Notification' in window);
let pushSub = undefined; // undefined = not checked yet, null = no subscription in this browser

function urlBase64ToUint8Array(base64String) {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const rawData = window.atob(base64);
  const outputArray = new Uint8Array(rawData.length);
  for (let i = 0; i < rawData.length; ++i) outputArray[i] = rawData.charCodeAt(i);
  return outputArray;
}

async function refreshPushSub() {
  if (!pushSupported) { pushSub = null; return null; }
  try {
    const reg = await navigator.serviceWorker.ready;
    pushSub = await reg.pushManager.getSubscription();
  } catch (e) { pushSub = null; }
  return pushSub;
}

function paintPushState() {
  const btn = $('#notify-toggle');
  const status = $('#notify-status');
  if (btn && status) {
    if (!pushSupported) {
      btn.hidden = true;
      status.textContent = "Notifications aren't available in this browser — open Spellbinder in Chrome or install it to turn them on.";
    } else if (Notification.permission === 'denied') {
      btn.hidden = true;
      status.textContent = 'Blocked by your browser — allow notifications in the site settings to turn this on.';
    } else if (pushSub) {
      btn.hidden = false;
      btn.textContent = 'Turn off';
      status.textContent = 'On — this device will get a push when a trade request comes in.';
    } else {
      btn.hidden = false;
      btn.textContent = 'Turn on';
      status.textContent = 'Off — turn on to get a push on this device when a trade request comes in.';
    }
  }
  const strip = $('#trades-notify-strip');
  if (strip) {
    strip.hidden = !(pushSupported && Notification.permission !== 'denied' && !pushSub);
  }
}

async function savePushSubscription(sub) {
  const keys = (sub.toJSON() && sub.toJSON().keys) || {};
  const { error } = await sb.from('push_subscriptions').upsert({
    user_id: state.user.id,
    endpoint: sub.endpoint,
    p256dh: keys.p256dh || '',
    auth: keys.auth || '',
    user_agent: navigator.userAgent,
    last_seen_at: new Date().toISOString()
  }, { onConflict: 'endpoint' });
  if (error) throw error;
}

async function subscribePush() {
  const reg = await navigator.serviceWorker.ready;
  let sub = await reg.pushManager.getSubscription();
  if (!sub) {
    sub = await reg.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: urlBase64ToUint8Array(cfg.vapidPublicKey)
    });
  }
  return sub;
}

async function enablePush() {
  if (!pushSupported) { paintPushState(); return; }
  try {
    const permission = await Notification.requestPermission();
    if (permission !== 'granted') {
      if (permission === 'denied') showNotice('Notifications are blocked — allow them in your browser site settings to turn this on.', 6000);
      paintPushState();
      return;
    }
    pushSub = await subscribePush();
    await savePushSubscription(pushSub);
    showNotice('Trade notifications on for this device');
  } catch (err) {
    showNotice('Could not turn on notifications: ' + friendlyError(err), 6000);
  }
  paintPushState();
}

async function disablePush() {
  try {
    const sub = pushSub || (await refreshPushSub());
    if (sub) {
      const endpoint = sub.endpoint;
      try { await sub.unsubscribe(); } catch (e) { /* already gone is fine */ }
      const { error } = await sb.from('push_subscriptions').delete().eq('endpoint', endpoint);
      if (error) throw error;
    }
    pushSub = null;
    showNotice('Trade notifications off for this device');
  } catch (err) {
    showNotice('Could not turn off notifications: ' + friendlyError(err), 6000);
  }
  paintPushState();
}

/* On entering the app signed-in: keep this browser's subscription row
   fresh, and silently re-subscribe when permission was granted earlier
   but the subscription is gone (browsers rotate them). Never prompts —
   requestPermission lives only in enablePush(). Best-effort: a push
   problem must never block or break entering the app. */
async function reconcilePush() {
  if (!state.user) { paintPushState(); return; }
  if (!pushSupported) { pushSub = null; paintPushState(); return; }
  try {
    if (Notification.permission === 'granted') {
      pushSub = await subscribePush();
      if (pushSub) {
        try { await savePushSubscription(pushSub); } catch (e) { /* refresh is best-effort */ }
      }
    } else {
      await refreshPushSub();
    }
  } catch (e) { /* push is a tap on the shoulder, never a blocker */ }
  paintPushState();
}

/* ---------------- header / boot ---------------- */
function paintHeader() {
  paintAvatar($('#header-avatar'), state.profile);
  $('#header-name').textContent = (state.profile && state.profile.display_name) || '';
}

async function enterApp() {
  $('#view-auth').hidden = true;
  $('#view-app').hidden = false;
  try {
    await loadProfile();
  } catch (err) {
    showNotice('Could not load your profile: ' + friendlyError(err), 7000);
  }
  applyTheme(themeFromProfile(state.profile));
  initPriceMarket();
  reconcilePush();
  paintHeader();
  paintProfileForm();
  await claimMigration();
  await loadMyBinders();
  await ensureMainCollection();
  showPage('home');
}

/* New members get a Main Collection automatically (Phase 6): trades deliver
   into it, set binders mirror it, spares read from it. It used to exist only
   for imported collections, which broke trade accepts for everyone else —
   the delivery step had nowhere to put the cards. */
let mainEnsured = false;
async function ensureMainCollection() {
  if (mainEnsured || !state.user) return;
  mainEnsured = true;
  try {
    if ((state.binders || []).some(b => b.is_main)) return;
    const { error } = await sb.from('binders').insert({
      owner_id: state.user.id, name: 'Main Collection', description: '',
      kind: 'collection', is_main: true, is_public: false
    });
    if (!error) await loadMyBinders();
  } catch (e) { /* non-fatal: the trade engine creates it on delivery too */ }
}

function enterAuth() {
  state.user = null;
  state.profile = null;
  state.migrationChecked = false;
  mainEnsured = false;
  $('#view-app').hidden = true;
  $('#view-auth').hidden = false;
}

async function boot() {
  // Visible version (v43): Profile + scanner status, so "which
  // version are you on?" is answerable at a glance after a deploy.
  ['#app-version-profile', '#app-version-scanner'].forEach((sel) => {
    const el = $(sel);
    if (el) el.textContent = APP_VERSION;
  });
  if ('serviceWorker' in navigator) {
    // Required for Chrome to offer installation; failure just means no prompt.
    // v38: a page left open across a deploy kept running the old code
    // (the new worker activates, but the loaded page never reloads) —
    // Jakson scanned on v36 after v37 shipped. Check for updates
    // periodically and when the tab resurfaces, and when a new worker
    // takes over, offer a tap-to-refresh instead of silently staying
    // stale. Never auto-reload: he may be mid-scan.
    let swHadController = !!navigator.serviceWorker.controller;
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (!swHadController) { swHadController = true; return; }
      if (document.getElementById('sw-update')) return;
      const bar = document.createElement('button');
      bar.id = 'sw-update'; bar.type = 'button'; bar.className = 'sw-update';
      bar.textContent = 'Spellbinder updated (you are on ' + APP_VERSION +
        ') — tap to refresh';
      bar.addEventListener('click', () => location.reload());
      document.body.appendChild(bar);
    });
    navigator.serviceWorker.register('./sw.js').then((reg) => {
      // v43: also prompt when a new worker finishes installing
      // while this page stays open (controllerchange covers the
      // takeover; this covers waiting-worker states).
      reg.addEventListener('updatefound', () => {
        const nw = reg.installing;
        if (!nw) return;
        nw.addEventListener('statechange', () => {
          if (nw.state === 'installed' && navigator.serviceWorker.controller &&
              !document.getElementById('sw-update')) {
            const bar = document.createElement('button');
            bar.id = 'sw-update'; bar.type = 'button'; bar.className = 'sw-update';
            bar.textContent = 'Spellbinder updated (you are on ' + APP_VERSION +
              ') — tap to refresh';
            bar.addEventListener('click', () => location.reload());
            document.body.appendChild(bar);
          }
        });
      });
      const check = () => { reg.update().catch(() => {}); };
      setInterval(check, 5 * 60 * 1000);
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible') check();
      });
    }).catch(() => {});
  }
  paintInstallButtons();
  const { data } = await sb.auth.getSession();
  if (data && data.session) {
    state.user = data.session.user;
    enterApp();
  } else {
    enterAuth();
  }
  sb.auth.onAuthStateChange((event, session) => {
    if (session && session.user) {
      const isNewUser = !state.user || state.user.id !== session.user.id;
      state.user = session.user;
      if (isNewUser) enterApp();
    } else if (event === 'SIGNED_OUT') {
      enterAuth();
    }
  });
}

/* ---------------- Phase 2: member extras, trades, spares & wants ---------------- */
function wantMatchesCard(want, card) {
  return want.scryfall_id === card.scryfall_id &&
    (want.is_foil === null || want.is_foil === undefined || want.is_foil === card.is_foil);
}

async function loadMyWants() {
  const { data } = await sb.from('wants').select('*').eq('owner_id', state.user.id)
    .order('created_at', { ascending: true });
  state.myWants = data || [];
  return state.myWants;
}

async function loadMemberExtras(profile, publicBinders) {
  // Their public decks.
  const decksBlock = $('#member-decks-block');
  decksBlock.hidden = true;
  try {
    const { data: decks } = await sb.from('decks').select('*')
      .eq('owner_id', profile.id).eq('is_public', true).order('created_at', { ascending: true });
    if (decks && decks.length) {
      const wrap = $('#member-decks');
      wrap.innerHTML = '';
      const { data: dcards } = await sb.from('deck_cards')
        .select('deck_id, quantity, unit_price').in('deck_id', decks.map(d => d.id));
      const dstats = {};
      (dcards || []).forEach(c => {
        const s = dstats[c.deck_id] || (dstats[c.deck_id] = { qty: 0, distinct: 0, value: 0 });
        s.qty += c.quantity || 1; s.distinct += 1;
        s.value += (Number(c.unit_price) || 0) * (c.quantity || 1);
      });
      decks.forEach(d => {
        const s = dstats[d.id] || { qty: 0, distinct: 0, value: 0 };
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'binder-card';
        btn.innerHTML = '<h3>' + esc(d.name) + ' <span class="badge badge-public">Public deck</span></h3>' +
          (d.format ? '<p class="stats">' + esc(d.format) + '</p>' : '') +
          '<p class="stats">' + s.distinct + ' distinct · ' + s.qty + ' cards</p>' +
          '<p class="value">' + money(s.value) + '</p>';
        btn.addEventListener('click', () => openDeck(d, true));
        wrap.appendChild(btn);
      });
      decksBlock.hidden = false;
    }
  } catch (e) {
    console.warn('Member decks failed:', e);
  }

  // Their spares: duplicate copies in their Main Collection, if it's public.
  const sparesBlock = $('#member-spares-block');
  const wantsBlock = $('#member-wants-block');
  sparesBlock.hidden = true;
  wantsBlock.hidden = true;
  try {
    const theirMain = (publicBinders || []).find(b => b.is_main);
    if (theirMain) {
      const { data: cards } = await sb.from('binder_cards')
        .select('*').eq('binder_id', theirMain.id).gt('quantity', 1)
        .order('name', { ascending: true });
      const spares = cards || [];
      if (spares.length) {
        if (!state.myWants) await loadMyWants();
        const wrap = $('#member-spares');
        wrap.innerHTML = '';
        spares.forEach(c => {
          const wanted = (state.myWants || []).some(w => wantMatchesCard(w, c));
          const row = document.createElement('div');
          row.className = 'mini-row';
          row.innerHTML =
            (c.image_uri ? '<img src="' + esc(c.image_uri) + '" alt="">' : '') +
            '<span class="grow"><span class="nm">' + (wanted ? '<span class="flag-want">★ </span>' : '') + esc(c.printed_name && c.lang !== 'en' ? c.printed_name : c.name) + '</span><br>' +
            '<span class="sub">' + esc(c.set_name || '') + (c.collector_number ? ' · #' + esc(c.collector_number) : '') + (c.is_foil ? ' · Foil' : '') + '</span></span>' +
            '<span class="sub">' + (c.quantity - 1) + ' spare · ' + priceLabel(c.unit_price, ' ea') + (c.price_source ? ' · ' + esc(c.price_source) : '') + '</span>';
          wrap.appendChild(row);
        });
        sparesBlock.hidden = false;
      }
    }
    const { data: wants } = await sb.from('wants').select('*')
      .eq('owner_id', profile.id).order('created_at', { ascending: true });
    if (wants && wants.length) {
      const wrap = $('#member-wants');
      wrap.innerHTML = '';
      wants.forEach(w => {
        const row = document.createElement('div');
        row.className = 'mini-row';
        row.innerHTML =
          (w.image_uri ? '<img src="' + esc(w.image_uri) + '" alt="">' : '') +
          '<span class="grow"><span class="nm">' + esc(w.name) + '</span><br>' +
          '<span class="sub">' + esc(w.set_name || '') + (w.collector_number ? ' · #' + esc(w.collector_number) : '') +
          (w.is_foil === true ? ' · Foil' : w.is_foil === false ? ' · Non-foil' : ' · Any finish') + '</span></span>' +
          (w.note ? '<span class="sub">' + esc(w.note) + '</span>' : '');
        wrap.appendChild(row);
      });
      wantsBlock.hidden = false;
    }
  } catch (err) {
    console.warn('Member extras failed:', err);
  }
}

/* ---- trades ---- */
async function loadTrades() {
  $('#trades-loading').hidden = false;
  $('#trades-error').hidden = true;
  try {
    await ensureProfiles();
    const { data: trades, error } = await sb.from('trades')
      .select('*')
      .or('proposer_id.eq.' + state.user.id + ',partner_id.eq.' + state.user.id)
      .order('created_at', { ascending: false });
    if (error) throw error;
    const list = trades || [];
    let itemsByTrade = {};
    if (list.length) {
      const { data: items } = await sb.from('trade_items')
        .select('*').in('trade_id', list.map(t => t.id));
      (items || []).forEach(it => {
        (itemsByTrade[it.trade_id] = itemsByTrade[it.trade_id] || []).push(it);
      });
    }
    const open = list.filter(t => t.status === 'open');
    const closed = list.filter(t => t.status !== 'open');
    const openWrap = $('#open-trades');
    openWrap.innerHTML = '';
    // Trades waiting on YOUR decision go to the very top (Jakson's ask),
    // under their own heading; trades you proposed follow.
    const incoming = open.filter(t => t.proposer_id !== state.user.id);
    const outgoing = open.filter(t => t.proposer_id === state.user.id);
    const subHead = (text) => {
      const h = document.createElement('h4');
      h.className = 'family-title';
      h.textContent = text;
      return h;
    };
    if (incoming.length) {
      openWrap.appendChild(subHead('⏳ Waiting on you'));
      incoming.forEach(t => openWrap.appendChild(tradeCard(t, itemsByTrade[t.id] || [], true)));
      if (outgoing.length) openWrap.appendChild(subHead('Waiting on them'));
    }
    outgoing.forEach(t => openWrap.appendChild(tradeCard(t, itemsByTrade[t.id] || [], true)));
    $('#trades-empty').hidden = open.length > 0;
    const q = String($('#trade-log-search').value || '').trim().toLowerCase();
    const logWrap = $('#trade-log');
    logWrap.innerHTML = '';
    closed.filter(t => {
      if (!q) return true;
      const other = profileById(t.proposer_id === state.user.id ? t.partner_id : t.proposer_id);
      return String((other && other.display_name) || '').toLowerCase().includes(q);
    }).forEach(t => logWrap.appendChild(tradeCard(t, itemsByTrade[t.id] || [], false)));
    if (!logWrap.children.length) {
      logWrap.innerHTML = '<p class="empty">No closed trades yet.</p>';
    }
  } catch (err) {
    const e = $('#trades-error');
    e.textContent = 'Could not load trades: ' + friendlyError(err);
    e.hidden = false;
  } finally {
    $('#trades-loading').hidden = true;
  }
}

function tradeSideHTML(items, ownerId, label) {
  const mine = items.filter(i => i.side === ownerId);
  const total = mine.reduce((s, i) => s + (Number(i.unit_price) || 0) * (i.quantity || 1), 0);
  const rows = mine.length ? mine.map(i =>
    '<div class="mini-row">' +
      (i.image_uri ? '<img src="' + esc(i.image_uri) + '" alt="">' : '') +
      '<span class="grow"><span class="nm">' + esc(i.name) + '</span><br>' +
      '<span class="sub">' + esc(i.set_name || '') + (i.collector_number ? ' · #' + esc(i.collector_number) : '') + (i.is_foil ? ' · Foil' : '') + '</span></span>' +
      '<span class="sub">×' + (i.quantity || 1) + ' · ' + (i.unit_price == null ? 'No price' : money((Number(i.unit_price) || 0) * (i.quantity || 1))) + (i.price_source ? ' · ' + esc(i.price_source) : '') + '</span>' +
    '</div>').join('')
    : '<p class="muted small">Nothing</p>';
  return '<div class="trade-side"><h4>' + esc(label) + ' — ' + money(total) + '</h4>' + rows + '</div>';
}

function tradeCard(t, items, isOpen) {
  const iAmProposer = t.proposer_id === state.user.id;
  const other = profileById(iAmProposer ? t.partner_id : t.proposer_id);
  const otherName = (other && other.display_name) || 'Member';
  const card = document.createElement('div');
  card.className = 'trade-card';
  const chip = t.status === 'open'
    ? '<span class="chip chip-open">Open</span>'
    : t.status === 'completed'
      ? '<span class="chip chip-done">Completed</span>'
      : t.status === 'countered'
        ? '<span class="chip">Countered</span>'
        : '<span class="chip">Cancelled</span>';
  const when = new Date(t.created_at).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
  let actions = '';
  if (isOpen) {
    if (!iAmProposer) actions = '<button type="button" class="btn btn-accent" data-act="accept">Accept — swap the cards</button> <button type="button" class="btn btn-ghost" data-act="counter">↩️ Edit / Counter</button> <button type="button" class="btn btn-danger" data-act="decline">Decline</button>';
    else actions = '<span class="muted small">Waiting for ' + esc(otherName) + '…</span> <button type="button" class="btn btn-danger" data-act="cancel">Cancel trade</button>';
  }
  card.innerHTML =
    '<div class="trade-head"><span class="avatar"></span><strong>' + esc(otherName) + '</strong>' + chip +
      '<span class="muted small">' + (iAmProposer ? 'You proposed' : 'They proposed') + ' · ' + when + '</span></div>' +
    // Action buttons at the TOP of the card only — no scrolling past both
    // card lists to accept, and no duplicate buttons (the old top+bottom
    // repeat looked broken to Jakson, 2026-11-27, so v26 keeps one set).
    (actions ? '<div class="row-gap" style="margin:.6rem 0;">' + actions + '</div>' : '') +
    (t.note ? '<p class="muted">“' + esc(t.note) + '”</p>' : '') +
    '<div class="trade-sides">' +
      tradeSideHTML(items, state.user.id, 'You give') +
      tradeSideHTML(items, iAmProposer ? t.partner_id : t.proposer_id, 'You get') +
    '</div>' +
    // Per-trade chat (Phase 6): talk right on the trade while you haggle.
    '<div class="trade-chat-wrap">' +
      '<button type="button" class="btn btn-ghost" data-chat-toggle>💬 Chat</button>' +
      '<div class="trade-chat" hidden>' +
        '<div class="chat-log"><p class="muted small">Loading…</p></div>' +
        (isOpen ? '<div class="chat-form"><input type="text" maxlength="2000" placeholder="Message about this trade…"><button type="button" class="btn btn-accent" data-chat-send>Send</button></div>' : '') +
      '</div>' +
    '</div>';
  paintAvatar($('.avatar', card), other);
  $$('button[data-act]', card).forEach(btn => {
    btn.addEventListener('click', async () => {
      const act = btn.getAttribute('data-act');
      if (act === 'accept') await completeTrade(t.id);
      else if (act === 'counter') counterTrade(t, items);
      else await cancelTrade(t.id, act === 'decline' ? 'Trade declined' : 'Proposal cancelled');
    });
  });
  // Chat wiring: load the thread the first time it's opened.
  const chatPanel = $('.trade-chat', card);
  let chatLoaded = false;
  $('[data-chat-toggle]', card).addEventListener('click', async () => {
    chatPanel.hidden = !chatPanel.hidden;
    if (!chatPanel.hidden && !chatLoaded) { chatLoaded = true; await loadTradeChat(t.id, chatPanel); }
  });
  const chatSend = $('[data-chat-send]', card);
  if (chatSend) {
    const chatInput = $('input', chatPanel);
    const sendChat = async () => {
      const body = chatInput.value.trim();
      if (!body) return;
      chatSend.disabled = true;
      try {
        const { error } = await sb.from('trade_messages')
          .insert({ trade_id: t.id, sender_id: state.user.id, body });
        if (error) throw error;
        chatInput.value = '';
        await loadTradeChat(t.id, chatPanel);
      } catch (err) {
        showNotice('Could not send the message: ' + friendlyError(err), 6000);
      } finally { chatSend.disabled = false; }
    };
    chatSend.addEventListener('click', sendChat);
    chatInput.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); sendChat(); } });
  }
  return card;
}

/* Counter-offer entry point: stash the trade, then open the composer against
   its proposer — openCompose flips the perspective and prefills the items. */
function counterTrade(t, items) {
  const proposer = profileById(t.proposer_id);
  if (!proposer) { showNotice('Could not find that member.', 5000); return; }
  state.pendingCounter = { tradeId: t.id, note: t.note || '', items: items || [] };
  openCompose(proposer);
}

async function loadTradeChat(tradeId, panel) {
  const log = $('.chat-log', panel);
  try {
    const { data, error } = await sb.from('trade_messages').select('*')
      .eq('trade_id', tradeId).order('created_at', { ascending: true }).limit(200);
    if (error) throw error;
    if (!data || !data.length) {
      log.innerHTML = '<p class="muted small">No messages yet — say hi and haggle.</p>';
      return;
    }
    log.innerHTML = data.map(m => {
      const mine = m.sender_id === state.user.id;
      const who = mine ? 'You' : ((profileById(m.sender_id) || {}).display_name || 'Member');
      const when = new Date(m.created_at).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
      return '<div class="chat-msg' + (mine ? ' chat-mine' : '') + '"><div class="chat-meta">' +
        esc(who) + ' · ' + esc(when) + '</div><div>' + esc(m.body) + '</div></div>';
    }).join('');
    log.scrollTop = log.scrollHeight;
  } catch (err) {
    log.innerHTML = '<p class="error">Could not load messages: ' + esc(friendlyError(err)) + '</p>';
  }
}

async function completeTrade(tradeId) {
  try {
    const { error } = await sb.rpc('complete_trade', { p_trade_id: tradeId });
    if (error) throw error;
    showNotice('Trade completed — the cards have swapped Main Collections.');
    await loadTrades();
    loadMyBinders();
  } catch (err) {
    showNotice('Could not complete the trade: ' + friendlyError(err), 7000);
  }
}

async function cancelTrade(tradeId, doneMsg) {
  try {
    const { error } = await sb.from('trades')
      .update({ status: 'cancelled', closed_at: new Date().toISOString() })
      .eq('id', tradeId).eq('status', 'open');
    if (error) throw error;
    showNotice(doneMsg);
    await loadTrades();
  } catch (err) {
    showNotice('Could not update the trade: ' + friendlyError(err), 6000);
  }
}

/* ---- trade composer ---- */
async function openCompose(partner) {
  if (!partner || partner.id === state.user.id) return;
  // Counter mode (Phase 6): state.pendingCounter carries the trade being
  // answered; the composer opens prefilled with its items from the other
  // side's point of view, and sending supersedes the original trade.
  const counter = state.pendingCounter || null;
  state.pendingCounter = null;
  state.compose = { partner: partner, give: new Map(), get: new Map(), myCards: [], theirCards: [], counterOf: counter ? counter.tradeId : null };
  $('#compose-title').textContent = (counter ? 'Counter-offer to ' : 'Propose a trade with ') + (partner.display_name || 'Member');
  $('#compose-note').value = counter ? (counter.note || '') : '';
  $('#compose-send').textContent = counter ? 'Send counter-offer' : 'Send proposal';
  $('#compose-status').textContent = '';
  showPage('compose');
  try {
    // My cards across all my binders, minus copies already promised in my open trades.
    const { data: myCards, error } = await sb.from('binder_cards')
      .select('*').eq('owner_id', state.user.id).order('name', { ascending: true });
    if (error) throw error;
    const reserved = {};
    const { data: myOpen } = await sb.from('trades').select('id')
      .eq('status', 'open')
      .or('proposer_id.eq.' + state.user.id + ',partner_id.eq.' + state.user.id);
    const openForReserved = (myOpen || []).filter(t => !counter || t.id !== counter.tradeId);
    if (openForReserved.length) {
      const { data: promised } = await sb.from('trade_items')
        .select('binder_card_id, quantity').eq('side', state.user.id)
        .in('trade_id', openForReserved.map(t => t.id));
      (promised || []).forEach(p => {
        if (p.binder_card_id) reserved[p.binder_card_id] = (reserved[p.binder_card_id] || 0) + (p.quantity || 1);
      });
    }
    state.compose.myCards = (myCards || []).map(c => Object.assign({}, c, {
      available: Math.max(0, (c.quantity || 1) - (reserved[c.id] || 0))
    })).filter(c => c.available > 0);

    // Their cards: only what I can see — their public binders.
    const { data: theirBinders } = await sb.from('binders')
      .select('id').eq('owner_id', partner.id).eq('is_public', true);
    state.compose.theirBinderIds = (theirBinders || []).map(b => b.id);
    if (state.compose.theirBinderIds.length) {
      const { data: theirCards } = await sb.from('binder_cards')
        .select('*').in('binder_id', state.compose.theirBinderIds).order('name', { ascending: true });
      state.compose.theirCards = (theirCards || []).map(c => Object.assign({}, c, { available: c.quantity || 1 }));
    }
    if (counter) {
      // Prefill both sides from the original trade. Cards that aren't in the
      // loaded lists (e.g. their binder isn't public) are synthesized from
      // the trade's own snapshots so the offer can be edited as-is.
      (counter.items || []).forEach(item => {
        if (!item.binder_card_id) return;
        const mine = item.side === state.user.id;
        const list = mine ? state.compose.myCards : state.compose.theirCards;
        let row = list.find(x => x.id === item.binder_card_id);
        if (!row) {
          row = {
            id: item.binder_card_id, binder_id: null, owner_id: item.side,
            scryfall_id: item.scryfall_id, name: item.name, printed_name: item.printed_name,
            set_code: item.set_code, set_name: item.set_name, collector_number: item.collector_number,
            lang: item.lang || 'en', is_foil: !!item.is_foil, rarity: item.rarity,
            type_line: item.type_line, image_uri: item.image_uri,
            unit_price: item.unit_price, price_source: item.price_source,
            available: item.quantity || 1
          };
          list.push(row);
        }
        const qty = Math.max(0, Math.min(item.quantity || 1, row.available || 0));
        if (qty > 0) (mine ? state.compose.give : state.compose.get).set(item.binder_card_id, qty);
      });
    }
    renderComposeLists();
  } catch (err) {
    showNotice('Could not open the trade composer: ' + friendlyError(err), 7000);
  }
}

function composePickRow(card, side) {
  const picks = state.compose[side];
  const qty = picks.get(card.id) || 0;
  const row = document.createElement('div');
  row.className = 'pick-item' + (qty > 0 ? ' picked' : '');
  const binderName = side === 'give'
    ? ((state.binders.find(b => b.id === card.binder_id) || {}).name || '')
    : '';
  row.innerHTML =
    (card.image_uri ? '<img src="' + esc(card.image_uri) + '" alt="">' : '') +
    '<span class="grow"><span class="nm">' + esc(card.printed_name && card.lang !== 'en' ? card.printed_name : card.name) + '</span><br>' +
    '<span class="sub">' + esc(card.set_name || '') + (card.collector_number ? ' · #' + esc(card.collector_number) : '') +
      (card.is_foil ? ' · Foil' : '') + (binderName ? ' · ' + esc(binderName) : '') + ' · ' + priceLabel(card.unit_price) + ' · ' + card.available + ' available</span></span>' +
    '<span class="qty-row"><button type="button" class="qty-btn" data-d="-1">−</button>' +
    '<span class="qty-num">×' + qty + '</span>' +
    '<button type="button" class="qty-btn" data-d="1">+</button></span>';
  $$('.qty-btn', row).forEach(btn => {
    btn.addEventListener('click', () => {
      const next = Math.min(card.available, Math.max(0, qty + Number(btn.getAttribute('data-d'))));
      if (next <= 0) picks.delete(card.id); else picks.set(card.id, next);
      renderComposeLists();
    });
  });
  return row;
}

function renderComposeLists() {
  if (!state.compose) return;
  const giveQ = String($('#compose-give-search').value || '').toLowerCase();
  const getQ = String($('#compose-get-search').value || '').toLowerCase();
  const giveWrap = $('#compose-give');
  const getWrap = $('#compose-get');
  giveWrap.innerHTML = '';
  getWrap.innerHTML = '';
  state.compose.myCards
    .filter(c => !giveQ || String(c.name).toLowerCase().includes(giveQ))
    .forEach(c => giveWrap.appendChild(composePickRow(c, 'give')));
  if (!giveWrap.children.length) giveWrap.innerHTML = '<p class="muted small">No cards available to offer.</p>';
  state.compose.theirCards
    .filter(c => !getQ || String(c.name).toLowerCase().includes(getQ))
    .forEach(c => getWrap.appendChild(composePickRow(c, 'get')));
  if (!getWrap.children.length) {
    getWrap.innerHTML = '<p class="muted small">' +
      (state.compose.theirBinderIds && state.compose.theirBinderIds.length
        ? 'No cards match.'
        : 'This member has no public binders, so there are no cards to ask for. You can still offer cards one-way.') + '</p>';
  }
  paintComposeBalance();
}

function composeTotals() {
  const sum = (cards, picks) => {
    let total = 0, count = 0;
    picks.forEach((qty, id) => {
      const c = cards.find(x => x.id === id);
      if (c) { total += (Number(c.unit_price) || 0) * qty; count += qty; }
    });
    return { total: total, count: count };
  };
  return {
    give: sum(state.compose.myCards, state.compose.give),
    get: sum(state.compose.theirCards, state.compose.get)
  };
}

function paintComposeBalance() {
  const t = composeTotals();
  const gap = t.get.total - t.give.total;
  let text = 'You give ' + t.give.count + ' cards (' + money(t.give.total) + ') · You get ' +
    t.get.count + ' cards (' + money(t.get.total) + ')';
  if (t.give.count || t.get.count) {
    if (Math.abs(gap) < 0.005) text += ' · Perfectly even';
    else if (gap > 0) text += ' · ' + money(gap) + ' in your favour';
    else text += ' · ' + money(-gap) + ' in their favour';
  }
  $('#compose-balance').textContent = text;
}

function tradeItemSnapshot(card, qty, sideOwner) {
  return {
    side: sideOwner,
    binder_card_id: card.id,
    scryfall_id: card.scryfall_id,
    name: card.name,
    printed_name: card.printed_name || null,
    set_code: card.set_code || null,
    set_name: card.set_name || null,
    collector_number: card.collector_number || null,
    lang: card.lang || 'en',
    is_foil: !!card.is_foil,
    quantity: qty,
    unit_price: card.unit_price != null ? card.unit_price : null,
    price_source: card.price_source || null,
    image_uri: card.image_uri || null,
    rarity: card.rarity || null,
    type_line: card.type_line || null
  };
}

async function sendProposal() {
  const c = state.compose;
  if (!c) return;
  const t = composeTotals();
  if (!t.give.count && !t.get.count) {
    $('#compose-status').textContent = 'Pick at least one card on either side first.';
    return;
  }
  $('#compose-status').textContent = 'Sending…';
  try {
    const { data: trade, error } = await sb.from('trades')
      .insert({ proposer_id: state.user.id, partner_id: c.partner.id, note: $('#compose-note').value.trim() })
      .select().single();
    if (error) throw error;
    const items = [];
    c.give.forEach((qty, id) => {
      const card = c.myCards.find(x => x.id === id);
      if (card) items.push(Object.assign({ trade_id: trade.id }, tradeItemSnapshot(card, qty, state.user.id)));
    });
    c.get.forEach((qty, id) => {
      const card = c.theirCards.find(x => x.id === id);
      if (card) items.push(Object.assign({ trade_id: trade.id }, tradeItemSnapshot(card, qty, c.partner.id)));
    });
    const { error: iErr } = await sb.from('trade_items').insert(items);
    if (iErr) {
      await sb.from('trades').delete().eq('id', trade.id);
      throw iErr;
    }
    if (c.counterOf) {
      // The counter supersedes the original trade (Phase 6).
      await sb.from('trades')
        .update({ status: 'countered', closed_at: new Date().toISOString() })
        .eq('id', c.counterOf);
      showNotice('Counter-offer sent to ' + (c.partner.display_name || 'them') + ' — your edited trade is now waiting on them.');
    } else {
      showNotice('Trade proposal sent to ' + (c.partner.display_name || 'them') + '.');
    }
    state.compose = null;
    await loadTrades();
    showPage('trades');
  } catch (err) {
    $('#compose-status').textContent = 'Could not send: ' + friendlyError(err);
  }
}

/* ---- spares & wants ---- */
async function loadSpares() {
  $('#spares-loading').hidden = false;
  $('#spares-error').hidden = true;
  try {
    await ensureProfiles();
    await loadMyWants();
    const aim = $('#spares-aim');
    if (aim.options.length <= 1) {
      (state.allMembers || []).filter(p => p.id !== state.user.id).forEach(p => {
        const opt = document.createElement('option');
        opt.value = p.id;
        opt.textContent = p.display_name || 'Member';
        aim.appendChild(opt);
      });
    }
    await renderMySpares();
    renderMyWants();
  } catch (err) {
    const e = $('#spares-error');
    e.textContent = 'Could not load spares: ' + friendlyError(err);
    e.hidden = false;
  } finally {
    $('#spares-loading').hidden = true;
  }
}

async function renderMySpares() {
  const wrap = $('#my-spares');
  wrap.innerHTML = '';
  const main = state.binders.find(b => b.is_main);
  let spares = [];
  if (main) {
    const { data } = await sb.from('binder_cards')
      .select('*').eq('binder_id', main.id).gt('quantity', 1).order('name', { ascending: true });
    spares = data || [];
  }
  let aimWants = [];
  const aimId = $('#spares-aim').value;
  if (aimId) {
    const { data } = await sb.from('wants').select('*').eq('owner_id', aimId);
    aimWants = data || [];
  }
  const aimName = aimId ? ((profileById(aimId) || {}).display_name || 'them') : '';
  const scored = spares.map(c => ({ card: c, wanted: aimWants.some(w => wantMatchesCard(w, c)) }));
  scored.sort((a, b2) => (b2.wanted ? 1 : 0) - (a.wanted ? 1 : 0));
  scored.forEach(({ card: c, wanted }) => {
    const row = document.createElement('div');
    row.className = 'mini-row';
    row.innerHTML =
      (c.image_uri ? '<img src="' + esc(c.image_uri) + '" alt="">' : '') +
      '<span class="grow"><span class="nm">' + (wanted ? '<span class="flag-want">★ Wanted by ' + esc(aimName) + ' — </span>' : '') +
        esc(c.printed_name && c.lang !== 'en' ? c.printed_name : c.name) + '</span><br>' +
      '<span class="sub">' + esc(c.set_name || '') + (c.collector_number ? ' · #' + esc(c.collector_number) : '') + (c.is_foil ? ' · Foil' : '') + '</span></span>' +
      '<span class="sub">' + (c.quantity - 1) + ' spare · ' + priceLabel(c.unit_price, ' ea') + (c.price_source ? ' · ' + esc(c.price_source) : '') + '</span>';
    wrap.appendChild(row);
  });
  $('#spares-empty').hidden = spares.length > 0;
}

function renderMyWants() {
  const wrap = $('#my-wants');
  wrap.innerHTML = '';
  (state.myWants || []).forEach(w => {
    const row = document.createElement('div');
    row.className = 'mini-row';
    row.innerHTML =
      (w.image_uri ? '<img src="' + esc(w.image_uri) + '" alt="">' : '') +
      '<span class="grow"><span class="nm">' + esc(w.name) + '</span><br>' +
      '<span class="sub">' + esc(w.set_name || '') + (w.collector_number ? ' · #' + esc(w.collector_number) : '') +
      (w.is_foil === true ? ' · Foil' : w.is_foil === false ? ' · Non-foil' : ' · Any finish') + '</span></span>' +
      '<button type="button" class="btn btn-ghost">Remove</button>';
    $('button', row).addEventListener('click', async () => {
      const { error } = await sb.from('wants').delete().eq('id', w.id);
      if (error) { showNotice('Could not remove: ' + friendlyError(error), 6000); return; }
      await loadMyWants();
      renderMyWants();
    });
    wrap.appendChild(row);
  });
  if (!wrap.children.length) {
    wrap.innerHTML = '<p class="muted small">Your want list is empty — search above to add cards you are hunting for.</p>';
  }
}

async function searchWants(ev) {
  ev.preventDefault();
  const q = $('#want-search-input').value.trim();
  const box = $('#want-search-results');
  const status = $('#want-search-status');
  if (!q) return;
  status.textContent = 'Searching Scryfall…';
  box.innerHTML = '';
  try {
    const res = await fetch('https://api.scryfall.com/cards/search?unique=prints&order=name&q=' + encodeURIComponent(q),
      { headers: { 'Accept': 'application/json' } });
    if (res.status === 404) { status.textContent = 'No cards matched that search.'; return; }
    if (!res.ok) throw new Error('Scryfall returned ' + res.status);
    const json = await res.json();
    const all = json.data || [];
    const results = all.slice(0, 20);
    status.textContent = results.length ? 'Tap ＋ Want to add a printing to your list.' : 'No cards matched that search.';
    results.forEach(card => {
      const row = document.createElement('div');
      row.className = 'mini-row';
      const img = scryImage(card);
      row.innerHTML =
        (img ? '<img src="' + esc(img) + '" alt="">' : '') +
        '<span class="grow"><span class="nm">' + esc(card.name) + '</span><br>' +
        '<span class="sub">' + esc(card.set_name || '') + ' · #' + esc(card.collector_number || '') + '</span></span>' +
        '<button type="button" class="btn btn-accent">＋ Want</button>';
      $('button', row).addEventListener('click', async () => {
        const { error } = await sb.from('wants').insert({
          owner_id: state.user.id,
          scryfall_id: card.id,
          name: card.name,
          printed_name: card.printed_name || null,
          set_code: card.set || null,
          set_name: card.set_name || null,
          collector_number: card.collector_number || null,
          lang: card.lang || 'en',
          is_foil: null,
          image_uri: scryImage(card)
        });
        if (error) { showNotice('Could not add want: ' + friendlyError(error), 6000); return; }
        showNotice('Added to your want list: ' + card.name);
        await loadMyWants();
        renderMyWants();
      });
      box.appendChild(row);
    });
    appendTruncationNote(box, all.length, 20);
  } catch (err) {
    status.textContent = 'Search failed: ' + friendlyError(err);
  }
}

/* ---------------- Phase 4: decks ---------------- */
async function loadDecks() {
  $('#decks-loading').hidden = false;
  $('#decks-error').hidden = true;
  try {
    const { data: decks, error } = await sb.from('decks')
      .select('*').eq('owner_id', state.user.id).order('created_at', { ascending: true });
    if (error) throw error;
    state.decks = decks || [];
    const stats = {};
    if (state.decks.length) {
      const { data: dcards } = await sb.from('deck_cards')
        .select('deck_id, quantity, unit_price').eq('owner_id', state.user.id);
      (dcards || []).forEach(c => {
        const s = stats[c.deck_id] || (stats[c.deck_id] = { qty: 0, distinct: 0, value: 0 });
        s.qty += c.quantity || 1; s.distinct += 1;
        s.value += (Number(c.unit_price) || 0) * (c.quantity || 1);
      });
    }
    const wrap = $('#deck-list');
    wrap.innerHTML = '';
    state.decks.forEach(d => {
      const s = stats[d.id] || { qty: 0, distinct: 0, value: 0 };
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'binder-card';
      btn.innerHTML = '<h3>' + esc(d.name) +
        (d.is_public ? ' <span class="badge badge-public">Public</span>' : ' <span class="badge">Private</span>') + '</h3>' +
        (d.format ? '<p class="stats">' + esc(d.format) + '</p>' : '') +
        '<p class="stats">' + s.distinct + ' distinct · ' + s.qty + ' cards</p>' +
        '<p class="value">' + money(s.value) + '</p>';
      btn.addEventListener('click', () => openDeck(d, false));
      wrap.appendChild(btn);
    });
    $('#decks-empty').hidden = state.decks.length > 0;
  } catch (err) {
    const e = $('#decks-error');
    e.textContent = 'Could not load decks: ' + friendlyError(err);
    e.hidden = false;
  } finally {
    $('#decks-loading').hidden = true;
  }
}

function openDeckDialog(deck) {
  state.editingDeckId = deck ? deck.id : null;
  $('#deck-dialog-title').textContent = deck ? 'Edit deck' : 'New deck';
  $('#deckf-name').value = deck ? deck.name : '';
  $('#deckf-format').value = deck ? (deck.format || '') : '';
  $('#deckf-notes').value = deck ? (deck.notes || '') : '';
  $('#deckf-public').checked = deck ? !!deck.is_public : false;
  $('#deck-form-error').hidden = true;
  $('#deck-dialog').showModal();
}

async function saveDeck(ev) {
  ev.preventDefault();
  const payload = {
    name: $('#deckf-name').value.trim(),
    format: $('#deckf-format').value.trim(),
    notes: $('#deckf-notes').value.trim(),
    is_public: $('#deckf-public').checked
  };
  if (!payload.name) return;
  try {
    if (state.editingDeckId) {
      const { error } = await sb.from('decks').update(payload).eq('id', state.editingDeckId);
      if (error) throw error;
      if (state.currentDeck && state.currentDeck.id === state.editingDeckId) {
        Object.assign(state.currentDeck, payload);
        // A-8 (v15): repaint from the loaded cards — painting an empty
        // totals object here rendered "undefined cards · $NaN" until
        // the deck was re-opened.
        renderDeck();
      }
      showNotice('Deck updated');
    } else {
      const { error } = await sb.from('decks')
        .insert(Object.assign({ owner_id: state.user.id }, payload));
      if (error) throw error;
      showNotice('Deck created');
    }
    $('#deck-dialog').close();
    await loadDecks();
  } catch (err) {
    const e = $('#deck-form-error');
    e.textContent = 'Could not save: ' + friendlyError(err);
    e.hidden = false;
  }
}

async function deleteCurrentDeck() {
  const d = state.currentDeck;
  if (!d || state.deckReadonly) return;
  if (!window.confirm('Delete deck "' + d.name + '"? The deck list goes away; your cards stay in your binders.')) return;
  try {
    const { error } = await sb.from('decks').delete().eq('id', d.id);
    if (error) throw error;
    showNotice('Deck deleted');
    state.currentDeck = null;
    await loadDecks();
    showPage('decks');
  } catch (err) {
    showNotice('Could not delete: ' + friendlyError(err), 6000);
  }
}

function openDeck(deck, readonly) {
  state.currentDeck = deck;
  state.deckReadonly = !!readonly;
  state.deckBack = readonly ? 'member' : 'decks';
  $('#deck-owner-actions').hidden = !!readonly;
  $('#deck-add-box').hidden = !!readonly;
  $('#deck-search-results').innerHTML = '';
  $('#deck-search-status').textContent = '';
  showPage('deck');
  loadDeckCards();
}

async function myOwnedMap() {
  const { data } = await sb.from('binder_cards')
    .select('scryfall_id, is_foil, quantity').eq('owner_id', state.user.id);
  const map = {};
  (data || []).forEach(c => {
    const key = c.scryfall_id + '|' + (c.is_foil ? 'f' : 'n');
    map[key] = (map[key] || 0) + (c.quantity || 1);
  });
  return map;
}

async function livePricesFor(ids) {
  const map = {};
  const unique = Array.from(new Set(ids));
  for (let i = 0; i < unique.length; i += 75) {
    const chunk = unique.slice(i, i + 75);
    try {
      const res = await fetch('https://api.scryfall.com/cards/collection', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Accept': 'application/json' },
        body: JSON.stringify({ identifiers: chunk.map(id => ({ id: id })) })
      });
      if (!res.ok) continue;
      const json = await res.json();
      (json.data || []).forEach(c => { map[c.id] = c.prices || {}; });
    } catch (e) { /* fall back to snapshot prices */ }
  }
  return map;
}

function deckCardPrice(c, live) {
  const p = live && live[c.scryfall_id];
  if (p) {
    const v = c.is_foil ? (p.usd_foil != null ? p.usd_foil : p.usd) : p.usd;
    if (v != null) return Number(v);
  }
  return Number(c.unit_price) || 0;
}

/* True when a price is actually known for this deck card (live or
   stored) — deckCardPrice() alone can't say, since it falls back to 0
   for the totals. Used by the row display so an unpriced deck card
   reads "No price" instead of a fake $0.00 (v19). */
function deckCardHasPrice(c, live) {
  const p = live && live[c.scryfall_id];
  if (p) {
    const v = c.is_foil ? (p.usd_foil != null ? p.usd_foil : p.usd) : p.usd;
    if (v != null) return true;
  }
  return c.unit_price != null;
}

async function loadDeckCards() {
  const d = state.currentDeck;
  if (!d) return;
  $('#deck-loading').hidden = false;
  $('#deck-error').hidden = true;
  try {
    const { data, error } = await sb.from('deck_cards')
      .select('*').eq('deck_id', d.id)
      .order('board', { ascending: true }).order('name', { ascending: true });
    if (error) throw error;
    state.deckCards = data || [];
    state.deckOwned = await myOwnedMap();
    state.deckLive = await livePricesFor(state.deckCards.map(c => c.scryfall_id));
    renderDeck();
  } catch (err) {
    const e = $('#deck-error');
    e.textContent = 'Could not load this deck: ' + friendlyError(err);
    e.hidden = false;
  } finally {
    $('#deck-loading').hidden = true;
  }
}

function paintDeckHead(totals) {
  const d = state.currentDeck;
  if (!d) return;
  $('#deck-title').innerHTML = esc(d.name) +
    (d.format ? ' <span class="chip">' + esc(d.format) + '</span>' : '') +
    (d.is_public ? ' <span class="badge badge-public">Public</span>' : ' <span class="badge">Private</span>');
  $('#deck-notes').textContent = d.notes || '';
  $('#deck-meta').textContent =
    totals.count + ' cards · ' + totals.distinct + ' distinct · Full deck cost ' + money(totals.full) +
    ' · ' + (state.deckReadonly ? "You'd still need " : 'Still need ') + money(totals.need);
}

function renderDeck() {
  const d = state.currentDeck;
  const live = state.deckLive || {};
  const owned = state.deckOwned || {};
  let full = 0, need = 0, count = 0;
  state.deckCards.forEach(c => {
    const price = deckCardPrice(c, live);
    const qty = c.quantity || 1;
    const have = owned[c.scryfall_id + '|' + (c.is_foil ? 'f' : 'n')] || 0;
    full += price * qty;
    need += price * Math.max(0, qty - have);
    count += qty;
  });
  paintDeckHead({ full: full, need: need, count: count, distinct: state.deckCards.length });

  const wrap = $('#deck-boards');
  wrap.innerHTML = '';
  [['commander', 'Commander'], ['main', 'Main deck'], ['sideboard', 'Sideboard']].forEach(([board, label]) => {
    const cards = state.deckCards.filter(c => c.board === board);
    if (!cards.length) return;
    const h = document.createElement('h3');
    h.className = 'family-title';
    const boardCount = cards.reduce((s, c) => s + (c.quantity || 1), 0);
    h.textContent = label + ' (' + boardCount + ')';
    wrap.appendChild(h);
    const list = document.createElement('div');
    list.className = 'mini-list';
    cards.forEach(c => list.appendChild(deckCardRow(c, live, owned)));
    wrap.appendChild(list);
  });
  if (!state.deckCards.length) {
    wrap.innerHTML = '<p class="empty">No cards in this deck yet.' + (state.deckReadonly ? '' : ' Add some with the search above, or import a list.') + '</p>';
  }
}

function deckCardRow(c, live, owned) {
  const price = deckCardPrice(c, live);
  const qty = c.quantity || 1;
  const have = owned[c.scryfall_id + '|' + (c.is_foil ? 'f' : 'n')] || 0;
  const missing = Math.max(0, qty - have);
  const ownLine = have >= qty
    ? '<span style="color:var(--ok);">In your binders (' + have + ')</span>'
    : have > 0
      ? 'Own ' + have + ' · need ' + missing + ' more'
      : 'Not owned · need ' + missing;
  const row = document.createElement('div');
  row.className = 'mini-row';
  let controls;
  if (state.deckReadonly) {
    controls = '<span class="qty-num">×' + qty + '</span>';
  } else {
    controls = '<span class="qty-row">' +
      '<button type="button" class="qty-btn" data-d="-1">−</button>' +
      '<span class="qty-num">×' + qty + '</span>' +
      '<button type="button" class="qty-btn" data-d="1">+</button></span>' +
      '<button type="button" class="btn btn-ghost" data-rm="1">Remove</button>';
  }
  row.innerHTML =
    (c.image_uri ? '<img src="' + esc(c.image_uri) + '" alt="">' : '') +
    '<span class="grow"><span class="nm">' + esc(c.printed_name && c.lang !== 'en' ? c.printed_name : c.name) + '</span><br>' +
    '<span class="sub">' + esc(c.set_name || '') + (c.collector_number ? ' · #' + esc(c.collector_number) : '') +
      (c.is_foil ? ' · Foil' : '') + ' · ' + (deckCardHasPrice(c, live) ? money(price) + ' ea' : 'No price') + ' · ' + ownLine + '</span></span>' + controls;
  if (!state.deckReadonly) {
    $$('.qty-btn', row).forEach(btn => {
      btn.addEventListener('click', () => changeDeckQty(c, Number(btn.getAttribute('data-d'))));
    });
    $('[data-rm]', row).addEventListener('click', () => removeDeckCard(c));
  }
  return row;
}

async function changeDeckQty(c, delta) {
  const next = (c.quantity || 1) + delta;
  try {
    if (next <= 0) {
      const { error } = await sb.from('deck_cards').delete().eq('id', c.id);
      if (error) throw error;
    } else {
      const { error } = await sb.from('deck_cards').update({ quantity: next }).eq('id', c.id);
      if (error) throw error;
    }
    await loadDeckCards();
  } catch (err) {
    showNotice('Could not update: ' + friendlyError(err), 6000);
  }
}

async function removeDeckCard(c) {
  try {
    const { error } = await sb.from('deck_cards').delete().eq('id', c.id);
    if (error) throw error;
    await loadDeckCards();
  } catch (err) {
    showNotice('Could not remove: ' + friendlyError(err), 6000);
  }
}

function deckSnapshotFromScryfall(card, isFoil, finish) {
  const prices = card.prices || {};
  // v29: an etched pick prices as etched (usd_etched, falling back to
  // the foil price) while still storing is_foil — deck_cards has the
  // same single finish flag as binder_cards.
  const raw = finish === 'etched'
    ? (prices.usd_etched != null ? prices.usd_etched : prices.usd_foil)
    : (isFoil ? prices.usd_foil : prices.usd);
  return {
    scryfall_id: card.id,
    name: card.name,
    printed_name: card.printed_name || null,
    set_code: card.set || null,
    set_name: card.set_name || null,
    collector_number: card.collector_number || null,
    lang: card.lang || 'en',
    is_foil: !!isFoil,
    unit_price: raw != null ? Number(raw) : null,
    price_source: 'Scryfall',
    image_uri: scryImage(card),
    rarity: card.rarity || null,
    type_line: card.type_line || null
  };
}

async function addDeckSnapshot(snap, board, qty) {
  const d = state.currentDeck;
  const { error } = await sb.from('deck_cards').insert(Object.assign(
    { deck_id: d.id, owner_id: state.user.id, board: board, quantity: qty || 1 }, snap));
  if (error) {
    // Already in the deck on that board: just add the copies.
    if (error.code === '23505' || /duplicate|unique/i.test(error.message || '')) {
      const { data: existing } = await sb.from('deck_cards')
        .select('*').eq('deck_id', d.id).eq('scryfall_id', snap.scryfall_id)
        .eq('is_foil', snap.is_foil).eq('board', board).single();
      if (existing) {
        const { error: uErr } = await sb.from('deck_cards')
          .update({ quantity: (existing.quantity || 1) + (qty || 1) }).eq('id', existing.id);
        if (uErr) throw uErr;
        return;
      }
    }
    throw error;
  }
}

async function searchDeckCards(ev) {
  ev.preventDefault();
  const q = $('#deck-search-input').value.trim();
  const box = $('#deck-search-results');
  const status = $('#deck-search-status');
  if (!q) return;
  status.textContent = 'Searching Scryfall…';
  box.innerHTML = '';
  try {
    const res = await fetch('https://api.scryfall.com/cards/search?unique=prints&order=name&q=' + encodeURIComponent(q),
      { headers: { 'Accept': 'application/json' } });
    if (res.status === 404) { status.textContent = 'No cards matched that search.'; return; }
    if (!res.ok) throw new Error('Scryfall returned ' + res.status);
    const json = await res.json();
    const all = json.data || [];
    const results = all.slice(0, 20);
    status.textContent = results.length ? 'Pick a board and finish, then Add.' : 'No cards matched that search.';
    results.forEach(card => {
      const row = document.createElement('div');
      row.className = 'mini-row';
      const img = scryImage(card);
      // A-11 (v15): offer only the finishes this printing actually has,
      // built from card.finishes like the binder panel — a foil-only
      // printing gets foil alone (locked in), a nonfoil-only printing
      // gets no foil option, both finishes keep the normal choice.
      // v29: the shared builder also splits etched out as its own
      // option and labels every finish with its own price.
      const finishes = (card.finishes && card.finishes.length) ? card.finishes : ['nonfoil'];
      row.innerHTML =
        (img ? '<img src="' + esc(img) + '" alt="">' : '') +
        '<span class="grow"><span class="nm">' + esc(card.name) + '</span><br>' +
        '<span class="sub">' + esc(card.set_name || '') + ' · #' + esc(card.collector_number || '') + '</span></span>' +
        '<select class="deck-add-board"><option value="main">Main</option><option value="commander">Commander</option><option value="sideboard">Sideboard</option></select>' +
        '<select class="deck-add-finish">' + finishOptionsHtml(card) + '</select>' +
        (finishes.length === 1 ? '<span class="sub">' + esc(FINISH_LABELS[finishes[0]] || finishes[0]) + ' only</span>' : '') +
        '<button type="button" class="btn btn-accent">Add</button>';
      $('button', row).addEventListener('click', async () => {
        try {
          const board = $('.deck-add-board', row).value;
          const finish = $('.deck-add-finish', row).value;
          const isFoil = finish !== 'nonfoil'; // etched files as foil (single flag)
          await addDeckSnapshot(deckSnapshotFromScryfall(card, isFoil, finish), board, 1);
          showNotice('Added to deck: ' + card.name);
          await loadDeckCards();
        } catch (err) {
          showNotice('Could not add: ' + friendlyError(err), 6000);
        }
      });
      box.appendChild(row);
    });
    appendTruncationNote(box, all.length, 20);
  } catch (err) {
    status.textContent = 'Search failed: ' + friendlyError(err);
  }
}

function parseDecklist(text) {
  const entries = [];
  let board = 'main';
  String(text || '').split(/\r?\n/).forEach(raw => {
    let line = raw.trim();
    if (!line) return;
    if (/^commander\b/i.test(line)) { board = 'commander'; line = line.replace(/^commander\s*:?\s*/i, ''); if (!line) return; }
    else if (/^sideboard\b/i.test(line)) { board = 'sideboard'; line = line.replace(/^sideboard\s*:?\s*/i, ''); if (!line) return; }
    else if (/^deck\b/i.test(line) || /^mainboard\b/i.test(line)) { board = 'main'; line = line.replace(/^(deck|mainboard)\s*:?\s*/i, ''); if (!line) return; }
    let thisBoard = board;
    if (/^sb\s*:/i.test(line)) { thisBoard = 'sideboard'; line = line.replace(/^sb\s*:\s*/i, ''); }
    let qty = 1;
    const qm = line.match(/^(\d+)\s*[xX]?\s+/);
    if (qm) { qty = parseInt(qm[1], 10) || 1; line = line.slice(qm[0].length); }
    // Strip trailing (SET) 123 collector info and foil markers.
    line = line.replace(/\s*\([A-Za-z0-9]{2,6}\)\s*[A-Za-z0-9★*-]*\s*$/, '').replace(/\s*\*F\*\s*$/i, '').trim();
    if (line) entries.push({ qty: qty, name: line, board: thisBoard });
  });
  return entries;
}

async function importDecklist() {
  const d = state.currentDeck;
  if (!d) return;
  const entries = parseDecklist($('#import-text').value);
  const status = $('#import-status');
  if (!entries.length) { status.textContent = 'Nothing to import — paste a decklist first.'; return; }
  status.textContent = 'Importing…';
  const cache = {};
  let added = 0;
  const failed = [];
  for (let i = 0; i < entries.length; i++) {
    const e = entries[i];
    status.textContent = 'Importing ' + (i + 1) + ' of ' + entries.length + ' — ' + e.name;
    try {
      const key = e.name.toLowerCase();
      if (!cache[key]) {
        const res = await fetch('https://api.scryfall.com/cards/search?unique=prints&order=usd&order_direction=asc&q=' +
          encodeURIComponent('!"' + e.name.replace(/"/g, '') + '"'), { headers: { 'Accept': 'application/json' } });
        if (!res.ok) throw new Error('not found');
        const json = await res.json();
        const first = (json.data || [])[0];
        if (!first) throw new Error('not found');
        cache[key] = first;
      }
      await addDeckSnapshot(deckSnapshotFromScryfall(cache[key], false), e.board, e.qty);
      added++;
    } catch (err) {
      failed.push(e.name);
    }
  }
  status.textContent = 'Imported ' + added + ' of ' + entries.length + ' lines.' +
    (failed.length ? ' Could not match: ' + failed.join(', ') : '');
  if (added) {
    showNotice('Decklist imported — ' + added + ' lines added');
    await loadDeckCards();
  }
}

/* ---------------- event wiring ---------------- */
/* ---------------- scanner — fully on-device ----------------
   Identification never leaves the phone and never calls a website:
   camera frames and photos are hashed locally (fingerprint.js, the
   Phase 7a-validated port of the pack builder) and matched against
   fingerprint-pack.bin + fingerprint-meta.json on this device.
   - Live scan: point the camera at ONE card. Each hash comes from a
     burst of 3 consecutive guide-crop frames pixel-averaged together
     (temporal denoise — per-frame sensor grain cancels in the
     average). A printing is presented only when it is the UNIQUE
     best match, wins a 3-of-5 multi-frame consensus, and holds a
     3-sample stability streak — or when the member taps a candidate.
   - Photo: one card per photo; the same hash + pack scan on a still.
   A presented match is filed straight from its panel (finish, qty,
   binder) — no review flow, and the scan itself uploads nothing.
   Prices arrive from the nightly refresh; filing never waits on a
   live source. Foil is invisible to fingerprints, so the finish pick
   stays manual. v29: the pack meta carries no finish list, so once a
   printing is presented its full Scryfall record is fetched by id
   (the match itself stays on-device) and the panel offers that
   printing's real finishes — non-foil / foil / etched — each with
   its own price; and on ties or close matches a number-and-symbol
   check step surfaces the set / collector number / rarity that
   separate look-alike printings. The AUTOMATIC fine-print read the
   Muse app performs needs a server-side reader and is deliberately
   NOT replicated here: the website scanner stays fully local, so
   the member's own eyes do that check, guided by the panel.
   Card art is display only: Scryfall's CDN serves every printing's
   image at a deterministic id-based address — the same URLs the
   rest of the app stores as image_uri. */

const FP_STRONG_D = 10;
const FP_WEAK_D = 26;
const FP_SAMPLE_MS = 300;
const FP_BURST = 3;          // frames averaged into one hash

// Best-frame weighting (v40, Jakson's design: "scanner finds card,
// takes the best picture it can, sends that into the database").
// The burst used to pixel-average its 3 frames blindly, so one
// glare-blown or motion-blurred frame dragged the hash with it.
// Each frame is now scored and the average is quality-weighted:
// sharpness = mean luminance gradient on a coarse grid (blur
// flattens gradients), glare = share of blown-white samples
// (sleeve glare washes the art out). Weight is relative within
// the burst — a low-texture card scores low on every frame and
// the normalised average is unchanged — while a single bad frame
// in a good burst is downweighted to near-nothing instead of a
// third of the hash. Same burst length, same cadence, same hash:
// no extra waiting, presentation rules untouched. Pure function
// of the crop pixels so the harness can score synthetic frames.
function fpFrameQualityParts(px, w, h) {
  const step = 3; // fine detail (text/art edges) is what blur kills
  let gradSum = 0, gradN = 0, glareN = 0, n = 0;
  for (let y = step; y < h - step; y += step) {
    const row = y * w;
    let x = step;
    if (x >= w - step) continue;
    // The right neighbour sampled here is the next grid point's
    // own pixel (the grid advances by exactly step), so its
    // luminance is carried forward instead of recomputed: one of
    // the three luminance evaluations per grid point was a repeat
    // of the previous point's lumR, with identical operands.
    let i = (row + x) * 4;
    let lum = px[i] * 0.299 + px[i + 1] * 0.587 + px[i + 2] * 0.114;
    for (; x < w - step; x += step) {
      i = (row + x) * 4;
      const lumR = px[i + step * 4] * 0.299 + px[i + step * 4 + 1] * 0.587 + px[i + step * 4 + 2] * 0.114;
      const lumD = px[i + step * w * 4] * 0.299 + px[i + step * w * 4 + 1] * 0.587 + px[i + step * w * 4 + 2] * 0.114;
      gradSum += Math.abs(lumR - lum) + Math.abs(lumD - lum);
      gradN++;
      if (lum > 238) glareN++;
      n++;
      lum = lumR;
    }
  }
  if (!n) return { quality: 1, sharp: 0, sharpFactor: 1, glareShare: 0, glareFactor: 1 };
  const sharp = gradSum / Math.max(1, gradN);      // ~2*mean |gradient|
  const glare = glareN / n;                        // blown-white share
  const weight = Math.max(0.12, Math.min(1, sharp / 55)) *
    (1 - Math.min(0.85, glare * 10));
  const sharpFactor = Math.max(0.12, Math.min(1, sharp / 55));
  const glareFactor = 1 - Math.min(0.85, glare * 10);
  return { quality: Math.max(0.05, weight), sharp, sharpFactor, glareShare: glare, glareFactor };
}

function fpFrameQuality(px, w, h) {
  // Display-split (v59): the parts helper carries the exact
  // shipped arithmetic; this stays the single numeric entry point.
  return fpFrameQualityParts(px, w, h).quality;
}

// Match-strength wording (v15, finalize Q3): members decide from a
// word, not a raw Hamming distance — Strong / Close / Weak mapped
// from the same thresholds the presentation logic already uses, with
// the number kept alongside in small print. The tie line mirrors the
// Muse app's honesty rule: when printings tie at the best distance,
// say so and let the member pick — never declare a winner.
function fpStrengthWord(d) {
  // v44 honesty fix: d 11-16 is what degraded/glare hashes score
  // against random cards (Guildgate video) — calling that "Close"
  // misled. Only d<=10 is close; 11-16 is a weak match.
  if (d <= FP_STRONG_D) return 'Close';
  if (d <= 16) return 'Weak';
  return 'Very weak';
}
function fpTieLine(source, d) {
  // The source test is evaluated once here and reused for both
  // tie values: the old code ran source === 'live' in both
  // ternaries on every call (once per renderFpPresent render).
  // source is a plain string argument nothing mutates during
  // this synchronous call, so the local holds exactly the
  // result each ternary re-derived.
  const isLive = source === 'live';
  const n = isLive ? live.tieCount : photoTieCount;
  const td = isLive ? live.tieD : photoTieD;
  if (!n || n < 2 || td !== d) return '';
  return n + ' printings tie at distance ' + td + ' — pick the one that matches';
}

/* ----- fine-print check (v29) -----
   The Muse app's second scanner stage reads the bottom-left
   collector number / set code and the set-symbol colour with a
   server-side reader and resolves the art-match shortlist itself.
   The website scanner is fully local by Jakson's standing direction
   — no server upload path is added — so that automatic read cannot
   honestly happen here. What CAN happen client-side, and does: when
   art matches tie or come close, the candidate rows surface the
   details that actually separate the printings (set, collector
   number, rarity — the pack meta carries no rarity, so it is fetched
   per candidate from Scryfall, by id, only when the member opens the
   check), and an explicit number-and-symbol check step walks the
   member through comparing the physical card's bottom-left number
   and the colour of its set symbol (orange = mythic, gold = rare,
   silver = uncommon, black = common) against each candidate. The
   member's tap stays the decider; nothing is auto-picked. The same
   per-id fetch decorates a presented match with its real finishes
   and per-finish prices (see presentFpMatch). */
const fpCardCache = {};   // scryfall id -> card object | 'err'
const fpCheckOpen = { live: false, photo: false };
async function fpFetchCard(id) {
  // The cached value is read once per check and reused: the old
  // code re-read fpCardCache[id] for the 'err' test and again for
  // the returned value on both the hit path and the post-fetch
  // path. Both segments are synchronous with no await between the
  // reads (the post-fetch read follows the cache assignment in the
  // same synchronous segment), so each local holds exactly what
  // each repeated read returned.
  const hit = fpCardCache[id];
  if (hit) return hit === 'err' ? null : hit;
  try {
    const r = await fetch('https://api.scryfall.com/cards/' + encodeURIComponent(id),
      { headers: { 'Accept': 'application/json' } });
    if (!r.ok) throw new Error('Scryfall ' + r.status);
    fpCardCache[id] = await r.json();
  } catch (e) { fpCardCache[id] = 'err'; }
  const cached = fpCardCache[id];
  return cached === 'err' ? null : cached;
}
function fpCachedCard(id) {
  // The cached value is read once and reused: the old code read
  // fpCardCache[id] up to three times per call (truthiness test,
  // 'err' test, returned value), and this runs once per candidate
  // on every paintFpCandidates paint. The function is synchronous
  // with no await, so the local holds exactly what each repeated
  // read returned.
  const cached = fpCardCache[id];
  return cached && cached !== 'err' ? cached : null;
}
function fpRarityWord(card) {
  const r = card && card.rarity;
  return r ? r.charAt(0).toUpperCase() + r.slice(1) : '';
}
const FP_RARITY_COLOUR = { mythic: 'orange', rare: 'gold', uncommon: 'silver', common: 'black' };
function fpCandidatesClose(source) {
  const list = source === 'live' ? live.candidates : photoCandidates;
  if (!list.length) return false;
  const tieN = source === 'live' ? live.tieCount : photoTieCount;
  return tieN >= 2 || list[0].d > FP_STRONG_D;
}

const live = {
  pack: null, packPromise: null,      // { view, words, count, meta } once loaded
  stream: null, timer: null,
  busy: false,
  canvas: null, ctx: null,           // cached 2d context for canvas (reused per frame)
  videoEl: null, guideEl: null,      // cached #live-video / #live-guide elements (static in index.html, reused per frame)
  statusEl: null,                    // cached #live-status element (static in index.html, reused per status update)
  candidatesEl: null,                // cached #live-candidates element (static in index.html, reused per paint)
  presentEl: null,                   // cached #live-present element (static in index.html, reused per presentation)
  torchEl: null,                     // cached #live-torch element (static in index.html, reused per start/stop/toggle)
  stageEl: null, stopEl: null,       // cached #live-stage / #live-stop elements (static in index.html, reused per start/stop)
  toggleEl: null,                    // cached #live-toggle element (static in index.html, reused per start/stop)
  panelEl: null,                     // cached #live-panel element (static in index.html, reused per start)
  lookupPageEl: null,                // cached #page-lookup element (static in index.html, reused per startLive navigation check)
  burst: null,                        // { sum: Float32Array, n, w }
  burstSum: null, avgBuf: null,       // reusable per-burst pixel buffers (same length check before reuse)
  hold: null,                         // v39 held result (fpHoldStep) — top result stays pinned through flicker
  suppressId: '', suppressMissN: 0,   // presented printing, until it really leaves the frame (v38)
  candidates: [],                     // latest top matches [{ i, d }]
  tieCount: 0, tieD: 0,               // printings tied at the best distance (whole pack)
  torchOn: false,
  detectTimer: null,                  // card-tracking detection loop (v32)
  detectCanvas: null, detectCtx: null, detectGray: null,
  track: null,                        // card-tracking state (createTrackState, v34)
};

/* ----- AI card finder (trial, v41) -----
   DEFAULT ON since v55 (Jakson 2026-12-21: "That should be on by
   default"; candidate (10), adopted 2026-12-21). Profile switch,
   stored per device; an explicit saved OFF ('0') is preserved. When on,
   cardfinder.js + the model lazy-load (never for the default scanner),
   the AI proposes the card outline on picked frames (max 2 model runs
   per check, ~1 check/sec), the quad is straightened into the same
   fingerprint burst, and the existing result UI/picker names it —
   look-alikes are never auto-filed. Partial card = prompt, no filing.
   No sane outline or any AI error = the v40 detector runs as usual. */
const AI_FINDER_KEY = 'spellbinder-ai-cardfinder';
function aiFinderOn() {
  // v55 (candidate 10, adopted 2026-12-21): default ON — only an
  // explicit saved '0' (Profile switch turned off) disables it.
  // Storage errors fall back to the normal scanner, as before.
  try { return localStorage.getItem(AI_FINDER_KEY) !== '0'; } catch (e) { return false; }
}
const aiFinder = {
  scriptPromise: null, busy: false, lastCheck: 0, quad: null, agree: 0,
  partial: false, failed: false, canvas: null, ctx: null, timingEl: null, debugEl: null,
  flipBuf: null, // reused 180°-flip scratch for aiSampleResult (never retained)
  quadAt: 0, // when the quad was last confirmed by a model check (v42)
  debugBase: '', // last art-side debug line, re-rendered when OCR lands (v53)
};
function loadCardfinderScript() {
  if (window.SpellbinderCardfinder) return Promise.resolve(true);
  if (!aiFinder.scriptPromise) {
    aiFinder.scriptPromise = new Promise((resolve) => {
      const el = document.createElement('script');
      el.src = 'cardfinder.js';
      el.onload = () => resolve(!!window.SpellbinderCardfinder);
      el.onerror = () => resolve(false);
      document.head.appendChild(el);
    });
  }
  return aiFinder.scriptPromise;
}
async function aiFinderPreload(onStatus) {
  if (!aiFinderOn() || aiFinder.failed) return false;
  const ok = await loadCardfinderScript();
  if (!ok) { aiFinder.failed = true; return false; }
  const ready = await window.SpellbinderCardfinder.ensureLoaded(onStatus);
  if (!ready) aiFinder.failed = true;
  return ready;
}
function aiFinderTiming(text) {
  if (!aiFinder.timingEl) aiFinder.timingEl = $('#live-ai-timing');
  const el = aiFinder.timingEl;
  if (!el) return;
  el.hidden = !text;
  if (text && el.textContent !== text) el.textContent = text;
}
function aiFinderReset() {
  aiFinder.quad = null; aiFinder.agree = 0; aiFinder.partial = false;
  aiFinder.busy = false; aiFinder.lastCheck = 0; aiFinder.quadAt = 0;
  aiFinder.debugBase = '';
  aiFinderTiming('');
  aiFinderDebug('');
  ocrReset();
}
// Trial debug line (v43): what the AI sample actually saw — top
// name/distance, tie count, margin, hold state — so a wrong-name
// report comes with evidence instead of a guess. AI mode only.
function aiFinderDebug(text) {
  if (!aiFinder.debugEl) aiFinder.debugEl = $('#live-ai-debug');
  const el = aiFinder.debugEl;
  if (!el) return;
  el.hidden = !text;
  if (text && el.textContent !== text) el.textContent = text;
}
// v53 debug-readout fix (display only): the OCR block and cam
// fields are appended at render time, and the line re-renders the
// moment an OCR attempt finishes — previously a strong-present
// froze the pre-OCR line, so a screenshot at presentation lost
// the words evidence, and skip frames dropped OCR/cam entirely.
function ocrDebugSuffix() {
  if (ocrRescue.debugText) return ' · ' + ocrRescue.debugText;
  if (ocrRescue.failed) return ' · OCR failed';
  return '';
}
function renderAiDebug(base) {
  if (base != null) aiFinder.debugBase = base;
  const suffix = ocrDebugSuffix() +
    (live.cameraDebug ? ' · cam ' + live.cameraDebug : '');
  if (!aiFinder.debugBase && !suffix) return;
  aiFinderDebug((aiFinder.debugBase || 'AI debug · ' + APP_VERSION) + suffix);
}
// Capture the visible frame (max 960px on the long side) as pixels.
function aiCaptureFrame(video, maxSide) {
  const vis = liveVisibleRect(video);
  if (!vis) return null;
  const scale = Math.min(1, (maxSide || 960) / Math.max(vis.sw, vis.sh));
  const W = Math.max(2, Math.round(vis.sw * scale));
  const H = Math.max(2, Math.round(vis.sh * scale));
  if (!aiFinder.canvas) { aiFinder.canvas = document.createElement('canvas'); aiFinder.ctx = null; }
  const c = aiFinder.canvas;
  if (c.width !== W || c.height !== H) { c.width = W; c.height = H; aiFinder.ctx = null; }
  if (!aiFinder.ctx) aiFinder.ctx = c.getContext('2d', { willReadFrequently: true });
  aiFinder.ctx.drawImage(video, vis.sx, vis.sy, vis.sw, vis.sh, 0, 0, W, H);
  const img = aiFinder.ctx.getImageData(0, 0, W, H);
  return { data: img.data, width: W, height: H };
}
function aiQuadBox(corners) {
  const xs = corners.map(c => c[0]), ys = corners.map(c => c[1]);
  const x = Math.min.apply(null, xs), y = Math.min.apply(null, ys);
  return { x, y, w: Math.max.apply(null, xs) - x, h: Math.max.apply(null, ys) - y,
           cx: xs.reduce((a, b) => a + b, 0) / 4, cy: ys.reduce((a, b) => a + b, 0) / 4 };
}
// One AI check on a picked frame. Returns true when the AI owns this
// tick (quad locked or partial prompt); false = run v40 detection.
function aiDetectTick(video) {
  if (!aiFinderOn() || aiFinder.failed) return false;
  const cf = window.SpellbinderCardfinder;
  if (!cf || !cf.ready()) {
    aiFinderPreload((m) => liveSetStatus(m)).then((ready) => {
      if (!ready && aiFinderOn()) {
        liveSetStatus('AI finder could not load — using the normal scanner.');
      }
    });
    return false;
  }
  const now = performance.now();
  if (aiFinder.busy || now - aiFinder.lastCheck < 400) return !!aiFinder.quad;
  const frame = aiCaptureFrame(video);
  if (!frame) return false;
  aiFinder.busy = true;
  aiFinder.lastCheck = now;
  cf.check(frame).then((res) => {
    aiFinder.busy = false;
    if (!live.stream || !aiFinderOn()) return;
    aiFinderTiming('AI finder trial · last check ' + (res.ms / 1000).toFixed(1) +
      's · ' + res.runs + (res.runs === 1 ? ' look' : ' looks'));
    if (res.status === 'ok' && res.det) {
      const box = aiQuadBox(res.det.corners);
      const prev = aiFinder.quad ? aiQuadBox(aiFinder.quad) : null;
      // v42: agreement is per-corner, not just centre — a quad whose
      // corners jump while its centre sits still warps a different
      // art window every check. Agreeing quads are averaged (EMA) so
      // the outline the burst warps with stops jittering.
      let cornerErr = Infinity;
      if (aiFinder.quad) {
        cornerErr = Math.sqrt(res.det.corners.reduce((sum, c, i) =>
          sum + (c[0] - aiFinder.quad[i][0]) ** 2 +
                (c[1] - aiFinder.quad[i][1]) ** 2, 0) / 4);
      }
      const near = prev && Math.hypot(box.cx - prev.cx, box.cy - prev.cy) < 0.08 &&
        cornerErr < 0.035;
      aiFinder.agree = near ? aiFinder.agree + 1 : 1;
      // v43: any break in outline continuity drops the held result.
      // The old reset needed a >0.18 centre jump, which a card swap
      // in the same hand position never produces — the wrong pin
      // survived the swap. Centre move >0.08, or agreement reset
      // (corners jumped), both mean: new outline, fresh naming.
      if (prev && (!near ||
          Math.hypot(box.cx - prev.cx, box.cy - prev.cy) > 0.08)) {
        live.hold = null; live.burst = null; ocrReset();
      }
      aiFinder.quad = near
        ? res.det.corners.map((c, i) => [
            aiFinder.quad[i][0] * 0.5 + c[0] * 0.5,
            aiFinder.quad[i][1] * 0.5 + c[1] * 0.5])
        : res.det.corners;
      aiFinder.quadAt = performance.now();
      aiFinder.partial = false;
      if (!live.track) live.track = createTrackState();
      live.track.locked = true;
      live.track.box = box;
      live.track.miss = 0;
      live.track.scanReady = aiFinder.agree >= 2;
      if (!live.track.scanReady) live.burst = null;
      paintTrackGuide();
      liveSetStatus(live.track.scanReady
        ? (ocrRescue.result ? 'AI locked on — hold steady…'
           : ocrRescue.emptyPool
             ? 'Can\'t identify yet — move closer / reduce glare.'
             : 'Reading card text…')
        : 'AI found it — hold steady…');
    } else if (res.status === 'partial') {
      aiFinder.quad = null; aiFinder.agree = 0; aiFinder.partial = true;
      live.burst = null; live.hold = null; ocrReset(); // v43: partial check drops the pin
      if (live.track) { live.track.scanReady = false; }
      liveSetStatus('Card is partly out of frame — show the whole card.');
    } else {
      aiFinder.quad = null; aiFinder.agree = 0; aiFinder.partial = false;
      live.hold = null; ocrReset(); // v43: no-card check drops the pin
    }
  }).catch(() => {
    aiFinder.busy = false;
    aiFinder.failed = true;
    aiFinder.quad = null; aiFinder.agree = 0; live.hold = null;
    liveSetStatus('AI finder hit a problem — using the normal scanner.');
  });
  return !!aiFinder.quad || aiFinder.partial;
}
// v42 AI naming: hash the straightened card at three outline insets
// (-1%, exact, +1%) and keep each printing's BEST distance across
// them. Jakson live 2026-12-13: v41 found the card but named it
// worse than v40 — one exact warp trusts the outline to the pixel,
// and the fingerprint art window shifts enough at a 1-2% outline
// error to lose the card (exam: exact warp 10/46 top-1 name,
// multi-inset 13/46; burst-averaging frames warped with a stale
// quad was worse still, so AI mode no longer burst-averages — each
// sample is one frame, three hashes, and the held-result votes
// across samples exactly as before). Returns an fpSearch-shaped
// { top, tieCount } or null to fall through to the v40 crop.
function aiSampleResult(video) {
  if (!aiFinderOn() || aiFinder.failed || !aiFinder.quad) return null;
  if (!live.track || !live.track.scanReady) return null;
  // A quad the model has not re-confirmed recently is stale: the
  // hand has moved since, and warping today's frame with it shifts
  // the art window. Wait for the next check instead of naming junk.
  if (performance.now() - aiFinder.quadAt > 2500) return null;
  const cf = window.SpellbinderCardfinder;
  if (!cf || !cf.ready()) return null;
  const frame = aiCaptureFrame(video, 1280);
  if (!frame) return null;
  const bestByI = new Map();
  let tieCount = 1;
  let exactPx = null;
  let exactHash = null; // v54 (7): exact-inset hash, captured at inset 0 below
  const hashes = []; // retained for words-narrowed art distance
  for (const inset of [-0.01, 0, 0.01]) {
    // 252x352: exam-identical naming to 504x704 at a third of the
    // warp cost — three insets must fit the 300ms sample tick.
    const px = cf.warpQuad(frame, aiFinder.quad, 252, 352, inset);
    if (!px) continue;
    if (inset === 0) exactPx = px;
    const h = window.Fingerprint.hashCardImage(px, 252, 352);
    // v54 (7): capture the exact-inset hash beside exactPx — hashes[]
    // pushes in inset order but a failed warp skips its push, so
    // hashes[1] is not reliably the inset-0 hash.
    if (inset === 0) exactHash = h;
    hashes.push(h);
    const res = fpSearch(h.hi, h.lo, 10);
    for (const t of res.top) {
      const cur = bestByI.get(t.i);
      if (cur === undefined || t.d < cur) bestByI.set(t.i, t.d);
    }
    if (res.top.length && res.tieCount > 1) {
      tieCount = Math.max(tieCount, res.tieCount);
    }
  }
  if (!bestByI.size || !exactPx) return null;
  // Quality gate (v43): a blurred/glare-washed warp hashes to a
  // random name at a plausible-looking distance (d 12-16) — those
  // samples pinned the vampire. fpFrameQuality on the exact warp:
  // exam stills scored 0.166-0.63 (correct ones >=0.24); below
  // 0.15 the frame is not evidence, so it does not vote at all
  // (skip, not a miss — the hold is neither fed nor starved).
  const qParts = fpFrameQualityParts(exactPx, 252, 352);
  const quality = qParts.quality;
  if (quality < 0.15) {
    return { skip: true, debug: { quality, sharpFactor: qParts.sharpFactor, glareShare: qParts.glareShare, skipped: true } };
  }
  let top = Array.from(bestByI, ([i, d]) => ({ i, d }))
    .sort((a, b) => a.d - b.d).slice(0, 10);
  let flipped = false;
  let fh = null; // v54 (7): hoisted out of the flip-check block so the return can retain it
  // Flip-180 check (v43): the model can hand back an upside-down
  // outline; v40 tried both rotations, AI mode never did. Hash the
  // rotated exact warp and use it only when it beats upright by
  // 4+ (exam: random flip bests sit at d 12-16, so a small win is
  // noise, not orientation evidence).
  {
    // Reuse the flip scratch across samples (the v40 path already
    // does this with live.flipBuf): the loop below rewrites every
    // byte and hashCardImage reads it synchronously without
    // retaining it, so sharing the buffer changes nothing.
    if (!aiFinder.flipBuf || aiFinder.flipBuf.length !== exactPx.length) {
      aiFinder.flipBuf = new Uint8ClampedArray(exactPx.length);
    }
    const fb = aiFinder.flipBuf;
    const nPx = 252 * 352;
    for (let i = 0; i < nPx; i++) {
      const s4 = i * 4, d4 = (nPx - 1 - i) * 4;
      fb[d4] = exactPx[s4]; fb[d4 + 1] = exactPx[s4 + 1];
      fb[d4 + 2] = exactPx[s4 + 2]; fb[d4 + 3] = 255;
    }
    fh = window.Fingerprint.hashCardImage(fb, 252, 352);
    const fres = fpSearch(fh.hi, fh.lo, 10);
    if (fres.top.length && top.length && fres.top[0].d <= top[0].d - 4) {
      top = fres.top;
      tieCount = fres.tieCount;
      flipped = true;
    }
  }
  const aggTies = top.filter((t) => t.d === top[0].d).length;
  return {
    top, hashes, flipHash: fh, exactHash,
    // v46 words-first: OCR re-warps this frame bigger (630x880)
    // on the first stable sample of each presentation.
    warpSource: { frame, quad: aiFinder.quad, flipped, video },
    tieCount: flipped ? tieCount
      : Math.max(aggTies, top[0].d <= FP_STRONG_D ? 1 : tieCount),
    debug: { quality, sharpFactor: qParts.sharpFactor, glareShare: qParts.glareShare, flipped },
  };
}

/* ----- Words first, then art (v46, Jakson's explicit order) -----
   "It needs to start with the words and then do the art."
   (2026-12-13 20:24 EST, superseding v44 words-when-weak: the
   rescue fired late or never, so scanning felt unchanged.) In AI
   mode the tesseract worker preloads in the background when the
   scanner opens (or the trial switch flips on), and OCR runs on
   the FIRST stable sample of every card presentation — before
   fingerprint weakness is even judged. Bottom-left set+collector
   narrows to exact printings; a fuzzy name narrows to that name's
   printings; fingerprint art distance within ONLY the narrowed
   pool picks the printing/art variant. Global fingerprint still
   runs every sample as agreement/fallback: no usable words ->
   current fingerprint flow; words vs strong global art disagree
   -> both candidates shown labelled, never auto-filed.
   Safeguards unchanged: OCR never auto-files; pin needs words+art
   agreement (art d<=16 in pool, or OCR name in global top-5);
   present needs exact-printing OCR with art d<=16, or confident
   name with art d<=10. Otherwise "Read from card text" row.
   Once per stable presentation (cached); re-read only on card
   swap / quad centre move >0.08 / agreement reset (ocrReset),
   throttled >=2 s between reads. Presentation is held while the
   first read is in flight (cap ~3 s) so words genuinely go
   first; easy scans pay the read (~0.35 s VM, est. 0.5-1.5 s
   phone) — that is the order Jakson asked for. v40 mode has no
   trusted straightened warp, so words-first stays AI-mode only;
   switch off loads zero OCR. */
const ocrRescue = {
  scriptPromise: null, index: null, busy: false, failed: false,
  weakSince: 0, weakStreak: 0, lastTry: 0, result: null,
  debugText: '', lastHashes: null, lastTopNames: [],
  emptyPool: false, // v54 (5): words read finished with an empty pool
  lastFlipHash: null, lastExactHash: null, // v54 (7): retained for POOLGATE4
  generation: 0,        // bumped on every presentation reset; stale reads die
  flipBuf: null,        // reused 180°-flip scratch for ocrAttempt (never retained past an attempt)
  attempted: false,     // words already read for this presentation
  pendingSince: 0,      // when the in-flight first read started (present gate)
  preloadPromise: null, prepared: false, lastGlobalD: 99,
};
function ocrReset() {
  ocrRescue.generation++;
  ocrRescue.attempted = false;
  ocrRescue.pendingSince = 0;
  ocrRescue.weakSince = 0; ocrRescue.weakStreak = 0;
  ocrRescue.result = null; ocrRescue.debugText = '';
  ocrRescue.lastHashes = null; ocrRescue.lastTopNames = [];
  ocrRescue.emptyPool = false;
  ocrRescue.lastFlipHash = null; ocrRescue.lastExactHash = null;
}
function loadOcrScript() {
  if (window.SpellbinderOcr) return Promise.resolve(true);
  if (!ocrRescue.scriptPromise) {
    ocrRescue.scriptPromise = new Promise((resolve) => {
      const el = document.createElement('script');
      el.src = 'ocr.js';
      el.onload = () => resolve(!!window.SpellbinderOcr);
      el.onerror = () => resolve(false);
      document.head.appendChild(el);
    });
  }
  return ocrRescue.scriptPromise;
}
// v46: warm the word reader in the background as soon as AI mode
// is on (scanner open / switch flip) so the first card does not
// eat the ~8.8 MB download + worker init. Status shows preparing
// once; switch off never calls this, so zero OCR loads then.
function ocrPreload(onStatus) {
  if (!aiFinderOn() || ocrRescue.failed || ocrRescue.prepared) {
    return Promise.resolve(ocrRescue.prepared);
  }
  if (ocrRescue.preloadPromise) return ocrRescue.preloadPromise;
  ocrRescue.preloadPromise = (async () => {
    try {
      if (!await loadOcrScript()) { ocrRescue.failed = true; return false; }
      const ok = await window.SpellbinderOcr.ensureLoaded(onStatus);
      ocrRescue.prepared = !!ok;
      if (!ok) ocrRescue.failed = true;
      return ocrRescue.prepared;
    } catch (e) { ocrRescue.failed = true; return false; }
    finally { ocrRescue.preloadPromise = null; }
  })();
  return ocrRescue.preloadPromise;
}
// Art distance of one pack printing against the retained sample
// hashes (best across insets) — the name-narrowed comparison.
function fpArtDistance(i, hashes) {
  const words = live.pack.words;
  let best = 64;
  for (const h of hashes || []) {
    const d = fpPopcount((words[i * 2] ^ h.hi) >>> 0) +
              fpPopcount((words[i * 2 + 1] ^ h.lo) >>> 0);
    if (d < best) best = d;
  }
  return best;
}

/* ----- v47 tags (Jakson's idea, soft-only) -----
   tags-sidecar.bin: 2 bytes/printing in pack order, built from
   Scryfall bulk join (120,045/120,045): byte0 colour-identity
   bits WUBRG + P/T + legendary, byte1 type bits. Used ONLY as a
   small soft penalty when the detected frame colour disagrees,
   plus no-pool rescue re-ranking. NEVER a hard filter: detected
   tags hard-filtering measured 14->9 on exam stills, soft
   penalty 2 measured 14->16 (oracle tags would be 14->26). */
const tagSidecar = { data: null, promise: null };
function loadTagSidecar() {
  if (tagSidecar.data || tagSidecar.promise) return tagSidecar.promise;
  tagSidecar.promise = fetch('tags-sidecar.bin')
    .then((r) => (r.ok ? r.arrayBuffer() : null))
    .then((buf) => { if (buf) tagSidecar.data = new Uint8Array(buf); })
    .catch(() => { /* tags are a bonus; absence changes nothing */ });
  return tagSidecar.promise;
}
// Crude frame-colour read from the warp's side frame strips.
// Returns 0-4 (WUBRG), 5 = colourless/gold-ish, or null when not
// confident. Detection is weak on special frames by design of
// the exam; that is exactly why it only ever adds penalty 2.
function detectFrameColor(px, w, h) {
  try {
    let r = 0, g = 0, b = 0, n = 0;
    for (let y = Math.floor(h * 0.25); y < h * 0.75;
         y += Math.max(1, Math.round(7 * h / 1320))) { // v50: y-step scales with warp height (5 at 880, reproduces 945 decisions 46/46)
      for (const fx of [0.035, 0.955]) {
        const x = Math.floor(w * fx);
        const s4 = (y * w + x) * 4;
        r += px[s4]; g += px[s4 + 1]; b += px[s4 + 2]; n++;
      }
    }
    if (!n) return null;
    r /= n; g /= n; b /= n;
    const mx = Math.max(r, g, b), mn = Math.min(r, g, b);
    const sat = mx ? (mx - mn) / mx : 0;
    if (mx > 205 && sat < 0.18) return 0;          // pale/white frame
    if (mx < 70 && sat < 0.35) return 2;           // black frame
    if (sat < 0.14) return 5;                      // grey/colourless
    if (sat < 0.30) return null;                   // not confident
    if (r === mx && g > b + 25 && r > g + 25) return 5; // gold/multicolour
    if (r === mx) return 3;                        // red
    if (g === mx) return 4;                        // green
    return 1;                                      // blue
  } catch (e) { return null; }
}
// v49 type-line soft tag: penalty 2 (same size as frame
// colour; offline sizing on frozen exam pools: 33/46 at every
// penalty 0-10, so it only breaks near-ties) when a detected
// type keyword's bit is missing from the printing's type bits
// (sidecar byte1). Soft only, never a hard filter.
const TYPE_BITS = { creature: 1, land: 2, artifact: 4,
  enchantment: 8, instant: 16, sorcery: 32, planeswalker: 64,
  battle: 128 };
function typePenalty(i, types) {
  if (!types || !types.length || !tagSidecar.data) return 0;
  const tb = tagSidecar.data[i * 2 + 1];
  for (const t of types) {
    const bit = TYPE_BITS[t];
    if (bit && !(tb & bit)) return 2;
  }
  return 0;
}
function tagPenalty(i, frameColor) {
  if (frameColor == null || !tagSidecar.data) return 0;
  const ci = tagSidecar.data[i * 2] & 31;
  if (frameColor === 5) return ci === 0 ? 0 : 2;
  if (ci === 0) return 0; // lands/colourless: frame colour lies
  return (ci & (1 << frameColor)) ? 0 : 2;
}

/* ----- v47 camera readout + manual lens cycle (trial mode) -----
   The grain complaint cannot be settled offline: the debug line
   now shows what the phone actually delivers (resolution/fps/
   lens label), and the lens button cycles rear lenses so a
   silently-wrong ultra-wide pick is empirically testable. */
function updateCameraDebug(stream) {
  try {
    const track = stream && stream.getVideoTracks()[0];
    if (!track) { live.cameraDebug = ''; return; }
    const st = typeof track.getSettings === 'function' ? track.getSettings() : {};
    live.cameraDebug = (st.width || '?') + 'x' + (st.height || '?') +
      (st.frameRate ? '@' + Math.round(st.frameRate) : '') +
      ' "' + String(track.label || st.deviceId || 'lens').slice(0, 42) + '"' +
      (st.facingMode ? ' ' + st.facingMode : '');
  } catch (e) { live.cameraDebug = ''; }
}
async function cycleScannerLens() {
  if (!live.stream) return;
  try {
    const devices = await navigator.mediaDevices.enumerateDevices();
    const inputs = devices.filter((d) => d.kind === 'videoinput' &&
      !/front|user|face/i.test(d.label || ''));
    if (inputs.length < 2) { liveSetStatus('Only one rear lens is visible to the browser.'); return; }
    const cur = live.stream.getVideoTracks()[0];
    const curId = cur && cur.getSettings && cur.getSettings().deviceId;
    let idx = inputs.findIndex((d) => d.deviceId === curId);
    idx = (idx + 1) % inputs.length;
    const size = { width: { ideal: 1920 }, height: { ideal: 1080 } };
    const stream = await navigator.mediaDevices.getUserMedia({
      video: Object.assign({ deviceId: { exact: inputs[idx].deviceId } }, size),
      audio: false });
    applyContinuousCameraModes(stream);
    const old = live.stream;
    live.stream = stream;
    if (old) old.getTracks().forEach((t) => t.stop());
    if (!live.videoEl) live.videoEl = $('#live-video');
    live.videoEl.srcObject = stream;
    try { await live.videoEl.play(); } catch (e) { /* playsinline */ }
    live.hold = null; live.burst = null; live.torchOn = false;
    aiFinderReset(); resetTracking();
    updateCameraDebug(stream);
    liveSetStatus('Lens ' + (idx + 1) + '/' + inputs.length + ': ' + live.cameraDebug);
  } catch (e) {
    liveSetStatus('That lens refused to open — staying on the current one.');
  }
}

/* ----- v55 difference-hunt tiebreaker (candidate 8, adopted
   2026-12-21) -----
   When the words-first pool's best pick is in a near-tie with
   another printing of the SAME name and SAME base collector
   number (e.g. Dream Cache C18 #88 vs PLST #C18-88), compare the
   photo against ONLY those candidates' reference images: a
   reference-vs-reference diff map auto-locates where they
   actually differ, then the photo's differing region is
   template-matched against each candidate's same region
   (normalised MAD, shift search). Closer match wins at margin
   >= 0.10; below that the hunt is UNSETTLED — both stay as
   picks, nothing pins or presents (standing look-alike rule).
   Tie-only, so it fits the 5s/8s budget (offline: 0.015s
   scoring for a pair; plus 2-4 small reference downloads).
   Offline gates (2026-12-20): real Dream Cache photo picked
   C18/truth at margin 0.248, synthetic controls both directions,
   non-differing control unsettled. */
/* DH-PURE-START */
function dhBaseCn(cn) {
  const t = String(cn || '').toUpperCase();
  const tail = t.includes('-') ? t.slice(t.lastIndexOf('-') + 1) : t;
  const m = tail.match(/(\d+)([A-Z★]*)$/);
  return m ? m[1] + m[2] : tail;
}
function dhGrayFromPx(px, w, h) {
  const g = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) {
    const o = i * 4;
    g[i] = 0.299 * px[o] + 0.587 * px[o + 1] + 0.114 * px[o + 2];
  }
  return g;
}
function dhDiffRegion(grays, w, h) {
  // Grid diff map between the candidate references (14x20, as
  // the offline runs): find the cell whose contents differ most
  // across references, then grow a region from it over
  // 8-neighbour cells differing at >= 35% of the top cell (lower
  // thresholds chain through ordinary art/JPEG noise and dilute
  // the signal — measured offline 2026-12-21). Returns the
  // bounding pixel box {x0,y0,x1,y1}, or null when the differing
  // area is diffuse (> 25% of the card: not a local stamp /
  // symbol / frame difference this step can settle).
  const cols = 14, rows = 20;
  const cw = Math.floor(w / cols), ch = Math.floor(h / rows);
  const grid = [];
  let top = { v: -1, cx: 0, cy: 0 };
  for (let cy = 0; cy < rows; cy++) {
    grid[cy] = [];
    for (let cx = 0; cx < cols; cx++) {
      let sum = 0, n = 0;
      for (let a = 0; a < grays.length; a++) {
        for (let b = a + 1; b < grays.length; b++) {
          let d = 0, m = 0;
          for (let y = cy * ch; y < (cy + 1) * ch; y += 2) {
            for (let x = cx * cw; x < (cx + 1) * cw; x += 2) {
              d += Math.abs(grays[a][y * w + x] - grays[b][y * w + x]); m++;
            }
          }
          sum += m ? d / m : 0; n++;
        }
      }
      const v = n ? sum / n : 0;
      grid[cy][cx] = v;
      if (v > top.v) top = { v, cx, cy };
    }
  }
  const seen = new Set([top.cx + ',' + top.cy]);
  const queue = [[top.cx, top.cy]];
  while (queue.length) {
    const [cx, cy] = queue.pop();
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        const nx = cx + dx, ny = cy + dy;
        if (nx < 0 || ny < 0 || nx >= cols || ny >= rows) continue;
        const k = nx + ',' + ny;
        if (seen.has(k)) continue;
        if (grid[ny][nx] >= 0.35 * top.v) { seen.add(k); queue.push([nx, ny]); }
      }
    }
  }
  let x0 = w, y0 = h, x1 = 0, y1 = 0;
  for (const k of seen) {
    const [cx, cy] = k.split(',').map(Number);
    x0 = Math.min(x0, cx * cw); x1 = Math.max(x1, (cx + 1) * cw);
    y0 = Math.min(y0, cy * ch); y1 = Math.max(y1, (cy + 1) * ch);
  }
  if ((x1 - x0) * (y1 - y0) > 0.25 * w * h) return null;
  return { x0, y0, x1: Math.min(w, x1), y1: Math.min(h, y1), cellDiff: top.v };
}
function dhRegionArr(gray, w, x0, y0, x1, y1) {
  const rw = x1 - x0, rh = y1 - y0;
  const out = new Float32Array(rw * rh);
  for (let y = 0; y < rh; y++) {
    for (let x = 0; x < rw; x++) out[y * rw + x] = gray[(y0 + y) * w + (x0 + x)];
  }
  return { a: out, w: rw, h: rh };
}
function dhNorm(a) {
  let mean = 0;
  for (const v of a) mean += v;
  mean /= a.length;
  let sq = 0;
  for (const v of a) sq += (v - mean) * (v - mean);
  const sd = Math.sqrt(sq / a.length) + 1e-9;
  const out = new Float32Array(a.length);
  for (let i = 0; i < a.length; i++) out[i] = (a[i] - mean) / sd;
  return out;
}
function dhTemplateScore(photo, ref, w, h, region) {
  // Faithful port of the offline matcher (2026-12-20, margin
  // 0.248 on the real Dream Cache photo): grayscale region,
  // per-region mean/std normalisation, mean abs difference,
  // minimised over dx,dy in [-6..6 step 2] with the shifted
  // reference compared on a 6px-cropped interior (wraparound
  // edges excluded). Lower = closer. Null when the region is
  // too small to crop.
  const P = dhRegionArr(photo, w, region.x0, region.y0, region.x1, region.y1);
  const Pn = dhNorm(P.a);
  const R = dhRegionArr(ref, w, region.x0, region.y0, region.x1, region.y1);
  const cw = R.w - 12, chh = R.h - 12;
  if (cw <= 4 || chh <= 4) return null;
  let best = Infinity;
  for (let dy = -6; dy <= 6; dy += 2) {
    for (let dx = -6; dx <= 6; dx += 2) {
      const crop = new Float32Array(cw * chh);
      for (let y = 0; y < chh; y++) {
        for (let x = 0; x < cw; x++) {
          const sx = ((x + 6 + dx) % R.w + R.w) % R.w;
          const sy = ((y + 6 + dy) % R.h + R.h) % R.h;
          crop[y * cw + x] = R.a[sy * R.w + sx];
        }
      }
      const cn = dhNorm(crop);
      let sum = 0, n = 0;
      for (let y = 0; y < chh; y++) {
        for (let x = 0; x < cw; x++) {
          sum += Math.abs(Pn[(y + 6) * P.w + (x + 6)] - cn[y * cw + x]); n++;
        }
      }
      const d = sum / n;
      if (d < best) best = d;
    }
  }
  return best;
}
function dhDecide(scores) {
  const order = scores.map((v, k) => ({ v, k })).sort((a, b) => a.v - b.v);
  const best = order[0], second = order[1];
  const margin = second && second.v > 0 ? (second.v - best.v) / second.v : 0;
  return { winner: margin >= 0.10 ? best.k : -1, margin };
}
/* DH-PURE-END */
const dhRefCache = {};
async function dhLoadRefGray(id) {
  if (dhRefCache[id]) return dhRefCache[id];
  const p = (async () => {
    const r = await fetch(fpImageUri(id));
    if (!r.ok) throw new Error('ref ' + r.status);
    const bmp = await createImageBitmap(await r.blob());
    const cv = document.createElement('canvas');
    cv.width = 630; cv.height = 880;
    const cx = cv.getContext('2d', { willReadFrequently: true });
    cx.drawImage(bmp, 0, 0, 630, 880);
    const d = cx.getImageData(0, 0, 630, 880).data;
    return dhGrayFromPx(d, 630, 880);
  })();
  dhRefCache[id] = p;
  p.catch(() => { delete dhRefCache[id]; });
  return p;
}
async function diffHuntTiebreak(px, scored) {
  // Returns null when no tie group applies (clear pick, or the
  // hunt could not run) — the caller then proceeds exactly as
  // v54. On a settled hunt the winner is moved to scored[0].
  try {
    const meta = live.pack.meta;
    const top = scored[0];
    if (!top) return null;
    const base = dhBaseCn(meta[top.i].cn);
    const group = scored.filter((e) => meta[e.i].name === meta[top.i].name &&
      dhBaseCn(meta[e.i].cn) === base);
    if (group.length < 2 || group.length > 4) return null;
    if (group[1].score - top.score > 4) return null; // not a near-tie
    const photoGray = dhGrayFromPx(px, 630, 880);
    const grays = [];
    for (const e of group) grays.push(await dhLoadRefGray(meta[e.i].id));
    const region = dhDiffRegion(grays, 630, 880);
    if (!region) return null; // diffuse difference — not this step's case
    const scores = group.map((e, k) => dhTemplateScore(photoGray, grays[k], 630, 880, region));
    if (scores.some((v) => v == null)) return null;
    const dec = dhDecide(scores);
    const label = group.map((e, k) => meta[e.i].set.toUpperCase() + ' #' +
      meta[e.i].cn + ' ' + scores[k].toFixed(2)).join(' vs ');
    if (dec.winner < 0) {
      return { unsettled: true, debug: ' · diffhunt unsettled (' + label +
        ', margin ' + dec.margin.toFixed(2) + ') — both picks shown' };
    }
    const winEntry = group[dec.winner];
    const at = scored.indexOf(winEntry);
    if (at > 0) { scored.splice(at, 1); scored.unshift(winEntry); }
    return { unsettled: false, debug: ' · diffhunt ' + label + ' -> ' +
      meta[winEntry.i].set.toUpperCase() + ' #' + meta[winEntry.i].cn +
      ' (margin ' + dec.margin.toFixed(2) + ')' };
  } catch (e) { return null; }
}

async function ocrAttempt(warpSource) {
  if (ocrRescue.failed) { renderAiDebug(); return; }
  if (ocrRescue.busy || !live.pack) return;
  const gen = ocrRescue.generation;
  ocrRescue.busy = true;
  ocrRescue.attempted = true;
  ocrRescue.pendingSince = performance.now();
  ocrRescue.lastTry = ocrRescue.pendingSince;
  liveSetStatus('Reading card text…');
  try {
    if (!await loadOcrScript()) { ocrRescue.failed = true; renderAiDebug(); return; }
    const ocr = window.SpellbinderOcr;
    if (!await ocr.ensureLoaded((m) => liveSetStatus(m))) {
      ocrRescue.failed = true; renderAiDebug(); return;
    }
    ocrRescue.prepared = true;
    if (!live.stream || !aiFinderOn() || gen !== ocrRescue.generation) return;
    const cf = window.SpellbinderCardfinder;
    // v50 direct-630 OCR warp (adopted 2026-12-16 with
    // RP-DOWN-0.7): OCR frame stays native-res capture, but the
    // warp returns to 630x880 — the geometry every exam number
    // was measured at. Shipped 945 geometry re-verified at
    // 28/46 vs 33/46 stored; 630 is also cheaper (554k px).
    const ocrFrame = (warpSource.video && aiCaptureFrame(warpSource.video, 2560)) ||
      warpSource.frame;
    let px = cf.warpQuad(ocrFrame, warpSource.quad, 630, 880, 0);
    if (!px) { ocrRescue.debugText = 'OCR failed (no warp)'; renderAiDebug(); return; }
    if (warpSource.flipped) {
      // Reuse the flip scratch across attempts instead of
      // allocating a fresh 630x880x4 buffer per flipped
      // presentation: the loop below rewrites every byte, the
      // busy guard above means only one attempt runs at a time,
      // and px is only read inside this attempt (readCard +
      // detectFrameColor), never retained past it.
      if (!ocrRescue.flipBuf || ocrRescue.flipBuf.length !== px.length) {
        ocrRescue.flipBuf = new Uint8ClampedArray(px.length);
      }
      const fb = ocrRescue.flipBuf, nPx = 630 * 880;
      for (let i = 0; i < nPx; i++) {
        const s4 = i * 4, d4 = (nPx - 1 - i) * 4;
        fb[d4] = px[s4]; fb[d4 + 1] = px[s4 + 1];
        fb[d4 + 2] = px[s4 + 2]; fb[d4 + 3] = 255;
      }
      px = fb;
    }
    if (!ocrRescue.index) ocrRescue.index = ocr.buildIndex(live.pack.meta);
    const read = await ocr.readCard(px, 630, 880, ocrRescue.index);
    if (!read || !live.stream || !aiFinderOn() ||
        gen !== ocrRescue.generation) return;
    const meta = live.pack.meta;
    // v47 union pool: every read contributes candidates; a false
    // bottom hit no longer overrides a correct name read (the
    // shipped fusion flaw). Art distance picks within the union.
    const bottomHits = [];
    for (const t of read.bottomTexts) {
      for (const i of ocr.lookupBottom(ocrRescue.index, ocr.parseBottom(t))) {
        if (!bottomHits.includes(i)) bottomHits.push(i);
      }
    }
    const nameMatches = [];
    for (const t of read.nameTexts) {
      const m = ocr.fuzzyName(ocrRescue.index, t, 0.6);
      if (m && !nameMatches.some((x) => x.name === m.name)) nameMatches.push(m);
    }
    // v48 rescue BASE Paddle read (empty pool only) unions at
    // the 0.6 floor. v50 DOWN read: ungated 0.6 in rescue,
    // sim >= 0.7 gate when the base pool was non-empty.
    // v51 truncated-prefix union: a Paddle read that passes its
    // gate also unions every longer name it is a strict
    // space-stripped prefix of (>= 6 chars) — a truncated title
    // no longer loses truth to a shorter wrong fuzzy match.
    let downDebug = '';
    let baseDebug = '';
    let prefixDebug = '';
    const prefixIdx = [];
    for (const r of read.reads) {
      if (r.kind !== 'paddle-name' && r.kind !== 'paddle-name-down') continue;
      const thr = (r.kind === 'paddle-name-down' && !read.rescue) ? 0.7 : 0.6;
      const m = ocr.fuzzyNameSpaceless(ocrRescue.index, r.text, 0.6);
      const gatedIn = !!(m && m.sim >= thr);
      if (r.kind === 'paddle-name') {
        baseDebug = ' base "' + r.text.replace(/\s+/g, ' ').slice(0, 30) + '"' +
          (m ? ' -> ' + m.name + ' ' + m.sim.toFixed(2) : ' -> no match') +
          (read.rescue ? ' (rescue)' : gatedIn ? ' (gated in)' : ' (gated out)');
      }
      if (r.kind === 'paddle-name-down') {
        downDebug = ' down "' + r.text.replace(/\s+/g, ' ').slice(0, 30) + '"' +
          (m ? ' -> ' + m.name + ' ' + m.sim.toFixed(2) : ' -> no match') +
          (read.rescue ? ' (rescue)' : gatedIn ? ' (gated in)' : ' (gated out)');
      }
      if (gatedIn) {
        if (!nameMatches.some((x) => x.name === m.name)) nameMatches.push(m);
        const pfx = ocr.prefixNamePrintings(ocrRescue.index, r.text);
        if (pfx.names) {
          for (const i of pfx.idx) prefixIdx.push(i);
          prefixDebug += ' prefix "' + pfx.q + '" +' + pfx.names +
            ' names/' + pfx.idx.length + ' printings';
        }
      }
    }
    const nameMatch = nameMatches.slice().sort((a, b) => b.sim - a.sim)[0] || null;
    ocrRescue.debugText = 'OCR ' + read.reads.length + ' reads' +
      (read.earlyExit ? ' (agree, early exit)' : '') +
      (read.rescue ? ' (rescue)' : '') + baseDebug + downDebug + prefixDebug +
      (read.types && read.types.length
        ? ' type ' + read.types.join('+') : '') +
      ' bottom "' + read.bottomTexts.join(' / ').replace(/\s+/g, ' ').slice(0, 50) +
      '" name "' + read.nameTexts.join(' / ').replace(/\s+/g, ' ').slice(0, 50) + '"' +
      (nameMatch ? ' -> ' + nameMatch.name + ' ' + nameMatch.sim.toFixed(2) : '') +
      (bottomHits.length ? ' -> ' + bottomHits.slice(0, 6).map((i) => meta[i].set.toUpperCase() + ' #' + meta[i].cn).join(',') : '') +
      ' · ' + (read.ms / 1000).toFixed(1) + 's';
    renderAiDebug(); // v53: show OCR evidence even if strong-present freezes sampling
    const poolSet = new Set(bottomHits);
    for (const m of nameMatches) for (const i of m.idx) poolSet.add(i);
    for (const i of prefixIdx) poolSet.add(i);
    // v55 name\u2229set-token pool narrowing (candidate 9, adopted
    // 2026-12-21): when the bottom hits and the name flatly
    // disagree (no bottom hit IS the named card) but a real set
    // code was read on the bottom line, the shipped lookup threw
    // the set code away unless set+number arrived together — a
    // misread number (Swamp "299" read as "209") then left the
    // art hash a 933-printing name pool. Narrow the pick pool to
    // the named card's printings IN the read set(s) and let art
    // pick inside it. Empty intersection = change nothing.
    // Offline gates (2026-12-20): Swamp pool 933->6, pick becomes
    // truth C18 #299 (d=14 vs next 26); exam 37/46, 0 regressions.
    let pool = Array.from(poolSet);
    {
      const bottomSets = new Set();
      for (const t of read.bottomTexts) {
        for (const sc of ocr.parseBottom(t).sets) {
          if (ocrRescue.index.realSets.has(sc)) bottomSets.add(sc);
        }
      }
      const namePool = new Set();
      for (const m of nameMatches) for (const i of m.idx) namePool.add(i);
      const overlap = bottomHits.some((i) => namePool.has(i));
      if (namePool.size && bottomSets.size && !overlap) {
        const inter = [...namePool].filter((i) => bottomSets.has(meta[i].set));
        if (inter.length) {
          ocrRescue.debugText += ' \u00b7 pool narrowed by set ' +
            [...bottomSets].join('+') + ': ' + pool.length + '\u2192' + inter.length;
          renderAiDebug();
          pool = inter;
        }
      }
    }
    const hashes = ocrRescue.lastHashes;
    // v47 tags, SOFT ONLY: frame-colour mismatch adds a small
    // penalty in scoring; never a hard filter (detected-tag hard
    // filtering measured 14->9, soft penalty 14->16).
    const frameColor = detectFrameColor(px, 630, 880);
    if (!pool.length) {
      // v54 (5): the words read finished and found nothing at all —
      // guidance may fire at read completion instead of waiting out
      // the 10 s weak timer (still suppressed if the no-pool
      // re-rank below sets a result).
      ocrRescue.emptyPool = true;
      // No-pool rescue: re-rank the global art top by soft tag
      // penalty only; no pin, no present, tap-to-pick unchanged.
      if ((frameColor != null || (read.types && read.types.length)) &&
          ocrRescue.lastTopIdx && ocrRescue.lastTopIdx.length) {
        const ranked = ocrRescue.lastTopIdx.map((e) => ({
          i: e.i, d: e.d, score: e.d + tagPenalty(e.i, frameColor) +
            typePenalty(e.i, read.types) }))
          .sort((a, b) => a.score - b.score);
        if (ranked[0].i !== ocrRescue.lastTopIdx[0].i) {
          ocrRescue.result = { entry: { i: ranked[0].i, d: ranked[0].d },
            alternates: [], pin: false, disagree: false, at: performance.now() };
          live.candidates = mergeOcrCandidates(live.candidates);
          paintFpCandidates('live');
        }
      }
      return;
    }
    ocrRescue.emptyPool = false;
    // One map, not two: the old chain built an intermediate
    // { i, d } object (plus its array) for every pool entry, then
    // spread-copied each into the scored object and threw the
    // intermediate away. Name pools run to hundreds of printings
    // (961 for Forest), so that was hundreds of dead objects per
    // OCR read. fpArtDistance and tagPenalty are both pure reads,
    // so interleaving them per entry changes nothing observable.
    // v54 (7) POOLGATE4: if the flipped orientation is decisively
    // better INSIDE this words pool (pool-best flipped distance at
    // least 4 under pool-best upright distance — the same 4-point
    // margin the shipped flip check uses globally), score the pool
    // with the flipped hash. Upright presentations stay on shipped
    // multi-inset scoring unless that margin appears; the gate
    // comparison itself is exact-vs-exact, and the soft tag/type
    // penalties apply unchanged on top of either distance.
    let scoreHashes = hashes;
    let poolFlipped = false;
    if (hashes && ocrRescue.lastFlipHash && ocrRescue.lastExactHash) {
      let upBest = 64, flipBest = 64;
      for (const i of pool) {
        const du = fpArtDistance(i, [ocrRescue.lastExactHash]);
        if (du < upBest) upBest = du;
        const df = fpArtDistance(i, [ocrRescue.lastFlipHash]);
        if (df < flipBest) flipBest = df;
      }
      if (flipBest <= upBest - 4) {
        scoreHashes = [ocrRescue.lastFlipHash];
        poolFlipped = true;
      }
    }
    const scored = pool.map((i) => {
      const d = fpArtDistance(i, scoreHashes);
      return { i, d, score: d + tagPenalty(i, frameColor) +
        typePenalty(i, read.types) };
    }).sort((a, b) => a.score - b.score || a.d - b.d);
    // v55 difference-hunt tiebreaker (candidate 8): only on a
    // same-name + same-base-number near-tie; reorders `scored`
    // in place on a settled hunt, and an unsettled hunt blocks
    // pin/present below so both printings stay tap-picks.
    let diffUnsettled = false;
    const dh = await diffHuntTiebreak(px, scored);
    if (dh) {
      if (!live.stream || !aiFinderOn() || gen !== ocrRescue.generation) return;
      ocrRescue.debugText += dh.debug;
      renderAiDebug();
      if (dh.unsettled) diffUnsettled = true;
    }
    const pick = scored[0];
    if (poolFlipped) {
      // debugText was built and rendered BEFORE scoring (v53), so
      // append the marker and re-render — a retest screenshot then
      // shows whether the pool gate engaged.
      ocrRescue.debugText += ' · poolflip';
      renderAiDebug();
    }
    const pickMeta = meta[pick.i];
    if (pickMeta.id === live.suppressId) return;
    const nameInTop5 = ocrRescue.lastTopNames.includes(pickMeta.name);
    const exactOcr = bottomHits.length === 1 && bottomHits[0] === pick.i;
    // Strong disagreement: global art is confident about a
    // DIFFERENT card while the words point elsewhere. Show both
    // labelled (mergeOcrCandidates), pin/present neither.
    const globalTopName = ocrRescue.lastTopNames[0] || '';
    const disagree = !!globalTopName && globalTopName !== pickMeta.name &&
      ocrRescue.lastGlobalD <= FP_STRONG_D && !nameInTop5;
    const strongPresent = !disagree && !diffUnsettled && ((exactOcr && pick.d <= 16) ||
      (nameMatch && nameMatch.sim >= 0.75 && pick.d <= 10));
    const pin = !disagree && !diffUnsettled && (strongPresent ||
      (pick.d <= 16 && (bottomHits.length > 0 || nameInTop5)));
    ocrRescue.result = {
      entry: { i: pick.i, d: pick.d, ocr: true },
      alternates: scored.slice(1, 4).map((e) => ({ i: e.i, d: e.d, ocr: true })),
      pin, disagree, at: performance.now(),
    };
    if (pin) {
      live.hold = { id: pickMeta.id, i: pick.i, d: pick.d,
        name: pickMeta.name, votes: 4, missN: 0, weakN: 0,
        chalName: '', chalN: 0, bornAt: performance.now() };
    }
    if (strongPresent && !(fpPresent && fpPresent.source === 'live')) {
      const entry = { i: pick.i, d: pick.d };
      ocrRescue.result = null; live.hold = null;
      presentFpMatch(entry, 'live');
      return;
    }
    live.candidates = mergeOcrCandidates(live.candidates);
    paintFpCandidates('live');
    liveSetStatus(disagree
      ? 'Words say ' + pickMeta.name + ', art says ' + globalTopName +
        ' — tap your card.'
      : 'Read from card text: ' + pickMeta.name +
        ' — tap it if that\'s your card.');
  } catch (e) {
    /* OCR failure must never break scanning; v53: say so in the
       debug line so absence means only "still reading". */
    if (gen === ocrRescue.generation && !ocrRescue.debugText) {
      ocrRescue.debugText = 'OCR failed';
      renderAiDebug();
    }
  }
  finally {
    ocrRescue.busy = false;
    if (gen === ocrRescue.generation) ocrRescue.pendingSince = 0;
  }
}
function mergeOcrCandidates(list) {
  const r = ocrRescue.result;
  if (!r) return list;
  const out = [r.entry];
  for (const e of list) {
    if (e.i === r.entry.i) continue;
    // On words-vs-art disagreement the best global-art row is
    // labelled too, so both claims are visible side by side.
    out.push(r.disagree && out.length === 1
      ? { i: e.i, d: e.d, art: true } : e);
  }
  return out.slice(0, 5);
}

let photoCandidates = [];             // photo path's latest top matches
let photoCandidatesEl = null;         // cached #photo-candidates element (static in index.html, reused per paint)
let photoStatusEl = null;             // cached #photo-status element (static in index.html, reused per status update)
let photoPresentEl = null;            // cached #photo-present element (static in index.html, reused per presentation)
let photoCanvas = null, photoCtx = null; // reused canvas + 2d context for the photo path (see onPhotoFile)
let photoPreviewEl = null;            // cached #photo-preview element (static in index.html, reused per photo)
let photoTieCount = 0, photoTieD = 0; // printings tied at the best distance (whole pack)
const fpCandidatesSig = { live: null, photo: null }; // signature of each source's last candidate paint (see paintFpCandidates)
// The one presentation on screen (from either source), or null:
// { source: 'live' | 'photo', i, d, filed }
let fpPresent = null;

function liveSetStatus(msg) {
  // Reuse the cached element: #live-status is static in index.html
  // and never recreated, so re-querying the DOM on every call —
  // including once per completed burst from handleLiveSample and
  // once per download chunk while the pack loads — is pure
  // overhead. A null result is not cached, so a missing element is
  // retried on the next call exactly as the per-call query behaved.
  // The write itself is also skipped when the text is unchanged:
  // this function is the element's only writer, and during a scan
  // the same status ('Seeing … — hold steady…', 'Looking…', …)
  // repeats burst after burst, so most writes were setting the
  // text to the value it already had — a DOM mutation (and the
  // style/layout work it can trigger) that changes nothing.
  if (!live.statusEl) live.statusEl = $('#live-status');
  const el = live.statusEl;
  if (!el) return;
  const text = msg || '';
  if (el.textContent !== text) el.textContent = text;
}

function photoSetStatus(msg) {
  // Reuse the cached element: #photo-status is static in index.html
  // and never recreated, so re-querying the DOM on every call is
  // pure overhead. A null result is not cached, so a missing element
  // is retried on the next call exactly as the per-call query behaved.
  // This mirrors the #live-status cache in liveSetStatus above.
  // The writes are also skipped when they would not change anything:
  // this function is the element's only writer, so when the same
  // status is set twice in a row the hidden flag and text already
  // hold exactly these values, and re-assigning them is a DOM
  // mutation that changes nothing. This mirrors the unchanged-write
  // guard in liveSetStatus.
  if (!photoStatusEl) photoStatusEl = $('#photo-status');
  const el = photoStatusEl;
  if (!el) return;
  const text = msg || '';
  const hidden = !text;
  if (el.hidden !== hidden) el.hidden = hidden;
  if (el.textContent !== text) el.textContent = text;
}

function fpImageUri(id) {
  return 'https://cards.scryfall.io/normal/front/' + id.charAt(0) + '/' + id.charAt(1) + '/' + id + '.jpg';
}

// Streamed fetch with progress where the browser supports it (the pack is
// ~15 MB once; the service worker keeps it cached after the first load).
async function fetchPackFile(url, onProgress) {
  const res = await fetch(url);
  if (!res.ok) throw new Error('Could not download the card library (' + res.status + ').');
  // The response body is read once here and reused for the
  // presence test, the getReader test, and the reader lookup:
  // the old code re-read res.body at all three sites on every
  // pack file fetched with streaming support. Nothing between
  // the read and the lookup reassigns it (res is the fetch
  // result held in a local), so the local holds exactly the
  // body each repeated read returned, and getReader keeps the
  // same receiver.
  const body = res.body;
  if (!body || !body.getReader) return res.arrayBuffer();
  const total = Number(res.headers.get('content-length')) || 0;
  const reader = body.getReader();
  const chunks = [];
  let got = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    got += value.length;
    if (onProgress && total) onProgress(got / total);
  }
  const buf = new Uint8Array(got);
  let off = 0;
  for (const c of chunks) { buf.set(c, off); off += c.length; }
  return buf.buffer;
}

async function loadFingerprintPack() {
  // The loaded pack and any in-flight load are each read once here
  // and reused: the old code re-read live.pack for its return and
  // live.packPromise for its return (and again for the await below
  // on a fresh load) on every scan/photo start. Both segments are
  // synchronous with nothing between a read and its use reassigning
  // the field, so the locals hold exactly what each repeated read
  // returned. The fresh promise is still stored on live.packPromise
  // only after the load IIFE has started, exactly as the old
  // assignment timed it.
  const pack = live.pack;
  if (pack) return pack;
  const pending = live.packPromise;
  if (pending) return pending;
  const promise = (async () => {
    liveSetStatus('Preparing card library… one-time ~15 MB download.');
    const binBuf = await fetchPackFile('fingerprint-pack.bin', (f) => {
      liveSetStatus('Preparing card library… ' + Math.round(f * 18) + '% (one-time ~15 MB download)');
    });
    const metaBuf = await fetchPackFile('fingerprint-meta.json', (f) => {
      liveSetStatus('Preparing card library… ' + (18 + Math.round(f * 82)) + '% (one-time ~15 MB download)');
    });
    const meta = JSON.parse(new TextDecoder().decode(metaBuf));
    const view = new DataView(binBuf);
    const magic = String.fromCharCode(view.getUint8(0), view.getUint8(1), view.getUint8(2), view.getUint8(3));
    const count = view.getUint32(8, true);
    if (magic !== 'SBPK' || count !== meta.length) {
      throw new Error('The card library looks damaged — reload the page to fetch a clean copy.');
    }
    // Precompute the hash words once at load: fpSearch runs a full
    // pack scan per sample, and reading each entry's two big-endian
    // words through DataView on every scan is pure repeated work.
    // A flat Uint32Array of the identical values (hi, lo per entry)
    // turns each scan's reads into plain typed-array indexing.
    const words = new Uint32Array(count * 2);
    for (let i = 0, off = 12 + 16; i < count; i++, off += 24) {
      words[i * 2] = view.getUint32(off, false) >>> 0;
      words[i * 2 + 1] = view.getUint32(off + 4, false) >>> 0;
    }
    live.pack = { view, words, count, meta };
    return live.pack;
  })();
  live.packPromise = promise;
  try { return await promise; }
  catch (e) { live.packPromise = null; throw e; }
}

const FP_PCT = (() => {
  // 16-bit table instead of 8-bit: fpPopcount is called twice per
  // pack entry (240,090 times per fpSearch scan), and a 16-bit
  // table halves it to two lookups per call. Same recurrence, so
  // every entry is the exact popcount the 8-bit table summed to;
  // the one-time build is ~1-2 ms and the table is 64 KB.
  const t = new Uint8Array(65536);
  for (let i = 1; i < 65536; i++) t[i] = t[i >> 1] + (i & 1);
  return t;
})();
function fpPopcount(x) {
  return FP_PCT[x & 65535] + FP_PCT[x >>> 16];
}

// Top-k matches for a query hash, ascending by Hamming distance, plus
// the number of printings tied at the best distance across the whole
// pack. A linear scan of all 120,045 entries measured ~5 ms in
// validation — no index structure needed.
function fpSearch(hi, lo, k) {
  const { words, count } = live.pack;
  // The top-k list is kept as two parallel plain arrays (entry
  // index, distance) while scanning, and the { i, d } objects the
  // callers read are materialised only once, at return. The scan's
  // insertion loop previously compared and shifted object properties
  // (top[pos - 1].d) and allocated a fresh { i, d } object for every
  // qualifying entry; plain number arrays make those comparisons and
  // shifts cheaper and leave only the k returned objects to allocate.
  const topI = [], topD = [];
  let bestD = Infinity, tieCount = 0;
  // The worst distance currently in the top-k, cached in a plain
  // local: the qualifying check below runs once per pack entry, and
  // reading it as topD[topD.length - 1] each time is a length lookup
  // and an index the scan does not need to repeat. The top-k only
  // changes at the insertion below, which refreshes it.
  let worstD = Infinity;
  // Hash words were precomputed into a flat Uint32Array at pack
  // load (hi at 2i, lo at 2i+1 — the same big-endian values the
  // DataView reads returned). The scan iterates that word index
  // directly as its only loop variable and derives the entry index
  // (w >> 1) only inside the qualifying branch below, which a given
  // entry reaches rarely — the old form advanced two counters
  // (i and w) and compared against count on every one of the
  // 120,045 iterations to maintain an index most entries never use.
  const wordEnd = count * 2;
  for (let w = 0; w < wordEnd; w += 2) {
    const d = fpPopcount((words[w] ^ hi) >>> 0) +
              fpPopcount((words[w + 1] ^ lo) >>> 0);
    if (d < bestD) { bestD = d; tieCount = 1; }
    else if (d === bestD) tieCount++;
    // Keep the top-k sorted by inserting each qualifying entry at
    // its place (after any equal distances, matching the stable
    // sort this replaced) instead of push + full sort + pop.
    if (topI.length < k || d < worstD) {
      const i = w >> 1;
      let pos = topI.length;
      while (pos > 0 && topD[pos - 1] > d) pos--;
      topI.splice(pos, 0, i);
      topD.splice(pos, 0, d);
      if (topI.length > k) { topI.pop(); topD.pop(); }
      worstD = topD[topD.length - 1];
    }
  }
  const top = [];
  for (let s = 0; s < topI.length; s++) top.push({ i: topI[s], d: topD[s] });
  return { top, tieCount };
}

/* ----- card-tracking guide (v32, tuned v34) -----
   Jakson's hand shakes, so holding a card inside a fixed centre
   square is the hard part of scanning. Instead the camera looks
   for the card: a downscaled copy of the visible frame is checked
   a few times a second for the dominant card-shaped rectangle
   (long straight edges on all four sides, card aspect 63:88), the
   guide box moves to wrap that rectangle, and the fingerprint crop
   is taken from the detected box — warped into a fixed-size canvas
   so the 3 burst frames line up even while the hand moves. When no
   card is confidently found the guide falls back to the old fixed
   centre square and sampling is exactly the pre-v32 path. The
   presentation rules are untouched: unique best match, consensus
   and stability streak still decide, look-alikes are never
   auto-filed. */
const FP_DETECT_MS = 160;    // detection cadence (~6/s, tiny frames)
const FP_TRACK_W = 504;      // tracked crop is warped to this size…
const FP_TRACK_H = 704;      // …so burst frames align under shake

// MTG card-layout template score (v34). A rectangle is not enough —
// books, boxes, phones and binder pages are rectangles too, and the
// v32 tracker happily locked onto them. A real Magic card has known
// structure at known proportions, so a candidate's interior is scored
// against that layout: outer border ring vs frame ring contrast,
// horizontal band boundaries where the title bar / art window / type
// line / text box / bottom strip meet (v ≈ .105 / .565 / .615 /
// .915 of card height), textured art window, line-structured text
// box, and quiet frame columns down each side. The template is
// generic across sets and colours (grayscale structure, not art);
// full-art/borderless cards match it more weakly by design, so it is
// one weighted signal beside edge support, aspect and tracking
// stability — never the sole gate. (The fingerprint pack holds
// hashes, not card pictures, so the template encodes the standard
// frame proportions directly.) Sampling is in card coordinates, so
// tilted candidates are scored deskewed. Returns 0..1.
function cardTemplateScore(gray, w, h, box) {
  const angled = box.angle !== undefined && box.cx !== undefined;
  const cos = angled ? Math.cos(box.angle) : 1;
  const sin = angled ? Math.sin(box.angle) : 0;
  // The box fields and clamp bounds are read/computed once here and
  // reused by every sample below: sample() runs thousands of times
  // per score (every stats/edgeMean grid), and the old code re-read
  // four box properties and recomputed w - 1 / h - 1 on each call.
  // Nothing in this synchronous function mutates box, w or h, so
  // the locals hold exactly what each repeated read returned, and
  // every arithmetic expression below keeps its original operands
  // and evaluation order.
  const boxX = box.x, boxY = box.y, boxW = box.w, boxH = box.h;
  const boxCx = box.cx, boxCy = box.cy, boxCw = box.cw, boxCh = box.ch;
  const maxX = w - 1, maxY = h - 1;
  function sample(u, v) {
    let x, y;
    if (angled) {
      const dx = (u - 0.5) * boxCw * w, dy = (v - 0.5) * boxCh * h;
      x = boxCx * w + dx * cos - dy * sin;
      y = boxCy * h + dx * sin + dy * cos;
    } else {
      x = (boxX + u * boxW) * w;
      y = (boxY + v * boxH) * h;
    }
    x = Math.max(0, Math.min(maxX, Math.round(x)));
    y = Math.max(0, Math.min(maxY, Math.round(y)));
    return gray[y * w + x];
  }
  function stats(u0, u1, v0, v1, nu, nv) {
    let sum = 0, sum2 = 0, n = 0;
    for (let j = 0; j < nv; j++) for (let i = 0; i < nu; i++) {
      const val = sample(u0 + (u1 - u0) * (nu === 1 ? 0.5 : i / (nu - 1)),
                         v0 + (v1 - v0) * (nv === 1 ? 0.5 : j / (nv - 1)));
      sum += val; sum2 += val * val; n++;
    }
    const mean = sum / n;
    return { mean, std: Math.sqrt(Math.max(0, sum2 / n - mean * mean)) };
  }
  function edgeMean(u0, u1, v0, v1, nu, nv, du, dv) {
    let sum = 0, n = 0;
    for (let j = 0; j < nv; j++) for (let i = 0; i < nu; i++) {
      const u = u0 + (u1 - u0) * (nu === 1 ? 0.5 : i / (nu - 1));
      const v = v0 + (v1 - v0) * (nv === 1 ? 0.5 : j / (nv - 1));
      sum += Math.abs(sample(u + du, v + dv) - sample(u, v)); n++;
    }
    return sum / n;
  }
  // Border ring vs frame ring.
  const borderL = stats(0.008, 0.034, 0.04, 0.96, 2, 24);
  const borderR = stats(0.966, 0.992, 0.04, 0.96, 2, 24);
  const frameL = stats(0.045, 0.070, 0.04, 0.96, 2, 24);
  const frameR = stats(0.930, 0.955, 0.04, 0.96, 2, 24);
  const borderMean = (borderL.mean + borderR.mean) / 2;
  const frameMean = (frameL.mean + frameR.mean) / 2;
  const borderStd = (borderL.std + borderR.std) / 2;
  const frameStd = (frameL.std + frameR.std) / 2;
  const ringScore = Math.min(1, Math.abs(borderMean - frameMean) / 52) * 0.65 +
    (1 - Math.min(1, borderStd / 46)) * 0.35;
  const frameColScore = 1 - Math.min(1, frameStd / 42);
  // Horizontal band boundaries at the standard frame proportions.
  function boundary(vb) {
    return Math.min(1, edgeMean(0.10, 0.90, vb - 0.014, vb - 0.014, 26, 1, 0, 0.028) / 36);
  }
  const bandScore = (boundary(0.105) + boundary(0.565) * 1.2 +
                     boundary(0.615) + boundary(0.915) * 0.8) / 4;
  // Art window: textured, not a blank panel.
  const art = stats(0.12, 0.88, 0.14, 0.53, 20, 20);
  const artEdge = edgeMean(0.12, 0.86, 0.14, 0.53, 20, 20, 0.022, 0);
  const artScore = Math.min(1, art.std / 34) * 0.55 + Math.min(1, artEdge / 26) * 0.45;
  // Text box: stacked text lines make row means oscillate.
  const rowMeans = [];
  for (let j = 0; j < 22; j++) {
    rowMeans.push(stats(0.12, 0.88, 0.65 + j * 0.0115, 0.65 + j * 0.0115, 20, 1).mean);
  }
  const rmMean = rowMeans.reduce((a, b) => a + b, 0) / rowMeans.length;
  const rmStd = Math.sqrt(rowMeans.reduce((a, b) => a + (b - rmMean) * (b - rmMean), 0) / rowMeans.length);
  const textEdge = edgeMean(0.12, 0.86, 0.65, 0.90, 20, 16, 0.022, 0);
  const textScore = Math.min(1, rmStd / 13) * 0.55 + Math.min(1, textEdge / 20) * 0.45;
  // Title bar: text on a band near the top.
  const titleEdge = edgeMean(0.10, 0.86, 0.062, 0.098, 22, 3, 0.022, 0);
  const titleScore = Math.min(1, titleEdge / 22);
  const interior = stats(0.08, 0.92, 0.06, 0.94, 22, 30);
  // Full-height interior vertical lines mean a grid — binder pockets,
  // phone icon columns — not a card, whose only verticals are the
  // frame columns at the edges.
  let vertLine = 0;
  for (let u = 0.18; u <= 0.82; u += 0.04) {
    const s = edgeMean(u - 0.012, u - 0.012, 0.08, 0.92, 1, 26, 0.024, 0);
    if (s > vertLine) vertLine = s;
  }
  let score = bandScore * 0.34 + artScore * 0.16 + textScore * 0.20 +
    ringScore * 0.10 + titleScore * 0.08 + frameColScore * 0.05 +
    Math.min(1, interior.std / 40) * 0.07;
  score *= 1 - 0.55 * Math.min(1, vertLine / 30); // v35: grids (binder/phone) penalised harder
  // A near-uniform interior is not a card however clean its outline.
  score *= 0.12 + 0.88 * Math.min(1, interior.std / 24); // v35: smooth/uniform interiors (book, photo) sink
  // v35: a card has BOTH a textured art window and line-structured
  // text; book covers / photos / envelopes have neither.
  score *= 0.40 + 0.60 * Math.min(1, Math.max(artScore, textScore) / 0.42);
  // v36 fill check (Jakson: box "expanding and getting larger",
  // drifting off the card): a box that has crept bigger than the
  // card still contains the whole card, so layout bands alone kept
  // scoring it. But then the card no longer fills the box — the
  // side columns are desk, not art/text. Compare texture in the
  // left/right columns against the centre (a ratio, so blur and
  // dim light — which flatten everything equally — still pass),
  // plus edge strength across the box perimeter itself. A tight
  // box fills; an oversized box is penalised.
  const occL = stats(0.07, 0.17, 0.14, 0.90, 6, 24).std;
  const occR = stats(0.83, 0.93, 0.14, 0.90, 6, 24).std;
  const occC = stats(0.35, 0.65, 0.14, 0.90, 10, 24).std;
  const occupancy = Math.min(1, Math.min(occL, occR) / Math.max(9, occC * 0.55));
  const perim = [
    edgeMean(-0.018, -0.018, 0.08, 0.92, 1, 26, 0.036, 0),
    edgeMean(1.018, 1.018, 0.08, 0.92, 1, 26, -0.036, 0),
    edgeMean(0.08, 0.92, -0.014, -0.014, 26, 1, 0, 0.028),
    edgeMean(0.08, 0.92, 1.014, 1.014, 26, 1, 0, -0.028)
  ].sort((a, b) => b - a);
  const perimScore = Math.min(1, ((perim[0] + perim[1] + perim[2]) / 3) / 34);
  const fillScore = occupancy * 0.65 + perimScore * 0.35;
  score *= 0.80 + 0.20 * fillScore;
  return Math.max(0, Math.min(1, score));
}

// Border-ring vs frame-ring score on its own (v40), same sampling
// as the ring term inside cardTemplateScore. It peaks when the box
// sides sit on the true card outline (uniform border ring against
// the frame ring), is low on an inner-frame box (frame against
// frame/content), and collapses when the box overshoots into the
// desk (desk against desk/border). The template total oscillates
// with box scale (band aliasing) and can keep rising past the
// outline on blurred/washed cards, so scale refinement judges
// growth by template + 0.3 * ring — the ring term is what stops
// the walk at the outline. Full-art cards have a weak ring at
// every scale, which is fine: a flat term changes nothing.
function cardRingScore(gray, w, h, box) {
  const angled = box.angle !== undefined && box.cx !== undefined;
  const cos = angled ? Math.cos(box.angle) : 1;
  const sin = angled ? Math.sin(box.angle) : 0;
  // The box fields and clamp bounds are read/computed once here and
  // reused by every sample below (same tweak cardTemplateScore got
  // 2026-12-12): sample() runs 192 times per score, and the old code
  // re-read four box properties and recomputed w - 1 / h - 1 on each
  // call. Nothing in this synchronous function mutates box, w or h,
  // so the locals hold exactly what each repeated read returned, and
  // every arithmetic expression below keeps its original operands
  // and evaluation order.
  const boxX = box.x, boxY = box.y, boxW = box.w, boxH = box.h;
  const boxCx = box.cx, boxCy = box.cy, boxCw = box.cw, boxCh = box.ch;
  const maxX = w - 1, maxY = h - 1;
  function sample(u, v) {
    let x, y;
    if (angled) {
      const dx = (u - 0.5) * boxCw * w, dy = (v - 0.5) * boxCh * h;
      x = boxCx * w + dx * cos - dy * sin;
      y = boxCy * h + dx * sin + dy * cos;
    } else {
      x = (boxX + u * boxW) * w;
      y = (boxY + v * boxH) * h;
    }
    x = Math.max(0, Math.min(maxX, Math.round(x)));
    y = Math.max(0, Math.min(maxY, Math.round(y)));
    return gray[y * w + x];
  }
  function stats(u0, u1, v0, v1, nu, nv) {
    let sum = 0, sum2 = 0, n = 0;
    for (let j = 0; j < nv; j++) for (let i = 0; i < nu; i++) {
      const val = sample(u0 + (u1 - u0) * (nu === 1 ? 0.5 : i / (nu - 1)),
                         v0 + (v1 - v0) * (nv === 1 ? 0.5 : j / (nv - 1)));
      sum += val; sum2 += val * val; n++;
    }
    const mean = sum / n;
    return { mean, std: Math.sqrt(Math.max(0, sum2 / n - mean * mean)) };
  }
  const borderL = stats(0.008, 0.034, 0.04, 0.96, 2, 24);
  const borderR = stats(0.966, 0.992, 0.04, 0.96, 2, 24);
  const frameL = stats(0.045, 0.070, 0.04, 0.96, 2, 24);
  const frameR = stats(0.930, 0.955, 0.04, 0.96, 2, 24);
  const borderMean = (borderL.mean + borderR.mean) / 2;
  const frameMean = (frameL.mean + frameR.mean) / 2;
  const borderStd = (borderL.std + borderR.std) / 2;
  return Math.min(1, Math.abs(borderMean - frameMean) / 52) * 0.65 +
    (1 - Math.min(1, borderStd / 46)) * 0.35;
}

// Reusable scratch for detectCardRect's two edge planes: they are
// full-frame Float32Arrays (160 x up to 240 at the live detection
// size) that were allocated — and zero-filled by the engine — on
// every detection tick (~6/s while scanning), then thrown away.
// They are now module-level buffers, reallocated only on a size
// change and reset with fill(0) at the start of each call (a fast
// native memset, far cheaper than allocating and zeroing two fresh
// planes; recording written indices to clear sparsely was measured
// slower once a scene has more than a few hundred edge pixels).
// Detection is synchronous and never re-enters itself
// (detectTiltedCard and the template scorers don't call back
// into detectCardRect), and the planes are read only within the
// call that filled them (prefixFor/sideSupport), so sharing them
// across calls changes nothing observable.
let detectEdgeV = null, detectEdgeH = null;
// Same reuse for the projection scores and the peak-smoothing
// buffer: colScore/rowScore were fresh zero-filled Float32Arrays
// (w and h floats) on every tick, and peaks() allocated its
// smoothed copy (n floats) twice per tick, all thrown away when
// the call returned. The score buffers are reset with fill(0)
// (exactly the state a fresh array starts in); the smoothing
// buffer needs no reset because peaks() writes every entry
// sm[0..n-1] before reading any of them, and it is sized to the
// larger of w/h so both peaks() calls share it in sequence.
// Same synchrony/no-reentry argument as the edge planes above:
// detectCardRect never calls itself, and none of these buffers
// outlive the call that filled them (peaks returns only the
// picked indices).
let detectColScore = null, detectRowScore = null, detectPeakSm = null;

// Pure detection on a grayscale plane -> { x, y, w, h, score } in
// frame fractions, or null. Edge-projection method: vertical-edge
// strength is summed per column and horizontal-edge strength per
// row; a card shows up as two strong columns and two strong rows
// whose spacing matches the card aspect, with edge support along
// most of each side. Interior art/text edges are short and broken,
// so the side-support test is what separates a card outline from
// clutter. Kept dependency-free and side-effect-free so the test
// harness can run it on synthetic frames.
function detectCardRect(gray, w, h) {
  if (!gray || w < 40 || h < 40) return null;
  const planeLen = w * h;
  if (!detectEdgeV || detectEdgeV.length !== planeLen) {
    detectEdgeV = new Float32Array(planeLen);
    detectEdgeH = new Float32Array(planeLen);
  } else {
    detectEdgeV.fill(0);
    detectEdgeH.fill(0);
  }
  const edgeV = detectEdgeV; // |d/dx| where it dominates
  const edgeH = detectEdgeH; // |d/dy| where it dominates
  if (!detectColScore || detectColScore.length !== w) {
    detectColScore = new Float32Array(w);
  } else {
    detectColScore.fill(0);
  }
  if (!detectRowScore || detectRowScore.length !== h) {
    detectRowScore = new Float32Array(h);
  } else {
    detectRowScore.fill(0);
  }
  if (!detectPeakSm || detectPeakSm.length < Math.max(w, h)) {
    detectPeakSm = new Float32Array(Math.max(w, h));
  }
  const colScore = detectColScore;
  const rowScore = detectRowScore;
  for (let y = 1; y < h - 1; y++) {
    const row = y * w;
    for (let x = 1; x < w - 1; x++) {
      const i = row + x;
      const gx = Math.abs(gray[i + 1] - gray[i - 1]);
      const gy = Math.abs(gray[i + w] - gray[i - w]);
      if (gx > 17 && gx > gy * 1.2) {
        edgeV[i] = gx;
        colScore[x] += Math.min(gx, 90);
      } else if (gy > 17 && gy > gx * 1.2) {
        edgeH[i] = gy;
        rowScore[y] += Math.min(gy, 90);
      }
    }
  }
  // Candidate edge lines: smoothed local maxima, strongest first,
  // kept a few pixels apart so one thick edge yields one candidate.
  function peaks(score, n, minSep, maxN) {
    const sm = detectPeakSm; // shared scratch; sm[0..n-1] fully rewritten below
    for (let i = 0; i < n; i++) {
      sm[i] = (score[Math.max(0, i - 1)] + score[i] * 2 + score[Math.min(n - 1, i + 1)]) / 4;
    }
    const order = [];
    for (let i = 2; i < n - 2; i++) {
      if (sm[i] >= sm[i - 1] && sm[i] >= sm[i + 1] && sm[i] > 0) order.push(i);
    }
    order.sort((a, b) => sm[b] - sm[a]);
    const picked = [];
    for (const i of order) {
      if (picked.length >= maxN) break;
      if (picked.every((p) => Math.abs(p - i) >= minSep)) picked.push(i);
    }
    return picked;
  }
  const cols = peaks(colScore, w, 5, 13);
  const rows = peaks(rowScore, h, 5, 13);
  if (cols.length < 2 || rows.length < 2) return null;
  // Fraction of a side's length that has a real edge within ±2 px,
  // via per-line prefix sums so each candidate side is O(1) — this
  // is the hot loop of detection and must stay cheap on a phone.
  const colPrefix = new Map(), rowPrefix = new Map();
  function prefixFor(vertical, fixed) {
    const cache = vertical ? colPrefix : rowPrefix;
    let pre = cache.get(fixed);
    if (pre) return pre;
    const n = vertical ? h : w;
    pre = new Float32Array(n + 1);
    for (let sIdx = 0; sIdx < n; sIdx++) {
      let ok = 0;
      for (let o = -2; o <= 2 && !ok; o++) {
        const pIdx = fixed + o;
        if (vertical) {
          if (pIdx >= 0 && pIdx < w && edgeV[sIdx * w + pIdx] > 19) ok = 1;
        } else if (pIdx >= 0 && pIdx < h && edgeH[pIdx * w + sIdx] > 19) ok = 1;
      }
      pre[sIdx + 1] = pre[sIdx] + ok;
    }
    cache.set(fixed, pre);
    return pre;
  }
  function sideSupport(vertical, fixed, from, to) {
    const pre = prefixFor(vertical, fixed);
    const a = Math.max(0, from), b = Math.min(pre.length - 2, to);
    if (b < a) return 0;
    return (pre[b + 1] - pre[a]) / (b - a + 1);
  }
  // v34: keep the top few distinct candidates, not just the best
  // rectangle — the strongest outline in frame is often a book or
  // box, and the card-layout template (below) gets to judge each.
  const candidates = [];
  // Frame-size thresholds/area are loop-invariant — compute once
  // instead of per column/row pair (up to 13^4 combinations).
  const minBw = w * 0.17, maxBw = w * 0.99;
  const minBh = h * 0.20, maxBh = h * 0.99;
  const frameArea = w * h;
  for (const l of cols) for (const r of cols) {
    const bw = r - l;
    if (bw < minBw || bw > maxBw) continue;
    for (const t of rows) for (const b of rows) {
      const bh = b - t;
      if (bh < minBh || bh > maxBh) continue;
      const aspect = bw / bh;
      // Card aspect is 63/88 = 0.716; a slightly rotated card's
      // bounding box runs wider, so allow up to ~0.86.
      if (aspect < 0.57 || aspect > 0.90) continue;
      const areaFrac = (bw * bh) / frameArea;
      if (areaFrac > 0.88) continue;
      const sL = sideSupport(true, l, t, b);
      const sR = sideSupport(true, r, t, b);
      if (sL < 0.18 && sR < 0.18) continue; // v35: one finger/glare side must not veto
      const sT = sideSupport(false, t, l, r);
      const sB = sideSupport(false, b, l, r);
      const avg = (sL + sR + sT + sB) / 4;
      const minSide = Math.min(sL, sR, sT, sB);
      // v35: real cards in a hand lose a side to fingers, sleeve
      // glare or blur — judge by the best three sides, not all four.
      const top3 = (sL + sR + sT + sB - minSide) / 3;
      if (top3 < 0.52 || avg < 0.40) continue;
      const aspectFit = 1 - Math.min(1, Math.abs(aspect - 0.716) / 0.18);
      // Size keeps counting past the saturation point: a slightly
      // rotated card's true outline is a wide bounding box whose
      // diagonal sides score lower support than the crisp inner
      // frame lines, and without a real area term the detector
      // locks onto that inner rectangle and crops the card short.
      const sizeFit = Math.min(1, areaFrac / 0.55);
      // (v36 note: cutting this size reward made washed-out cards
      // lock onto inner sub-rectangles; growth is capped in the
      // tracker anchor instead — see trackStep.)
      const score = top3 * 0.44 + avg * 0.20 + minSide * 0.06 + aspectFit * 0.10 + sizeFit * 0.20;
      if (score >= 0.54) {
        candidates.push({ x: l / w, y: t / h, w: bw / w, h: bh / h, score });
      }
    }
  }
  candidates.sort((a, b) => b.score - a.score);
  const distinct = [];
  for (const c of candidates) {
    if (distinct.length >= 8) break;
    const dup = distinct.some((d) => {
      const ix = Math.max(0, Math.min(c.x + c.w, d.x + d.w) - Math.max(c.x, d.x));
      const iy = Math.max(0, Math.min(c.y + c.h, d.y + d.h) - Math.max(c.y, d.y));
      const inter = ix * iy;
      return inter / (c.w * c.h + d.w * d.h - inter) > 0.65;
    });
    if (!dup) distinct.push(c);
  }
  // (v40 note: a size-aware dedup that kept inner-frame and
  // full-outline variants side by side was tried and reverted —
  // size variants crowded the larger outline candidate out of the
  // distinct list on tilted cards. The scale refinement below is
  // what recovers the full outline from an inner-frame winner.)
  // Judge each candidate's interior against the MTG layout. A clean
  // rectangle with no card structure inside is rejected however
  // strong its outline; a real card in poor light can still pass on
  // outline + stability with a modest template score.
  let best = null, bestPassing = null;
  for (const c of distinct) {
    c.template = cardTemplateScore(gray, w, h, c);
    c.final = c.score * 0.68 + c.template * 0.32;
    if (!best || c.final > best.final) best = c;
    if (c.template >= 0.28 && c.final >= 0.56 && // v35: real-card-first gates
        (!bestPassing || c.final > bestPassing.final)) bestPassing = c;
  }
  // v40 scale refinement (Jakson: "it doesn't lock onto the outline
  // of the card only like the picture like where the words are and
  // so it's cutting off like the sides of the cards"). When the
  // border blends into the desk (black border on a dark surface,
  // white border on a bright one, sleeve wash), the crisp inner
  // frame/art/text edges outscore the true outline, and the winner
  // is an inner rectangle cropping the card's sides. The layout
  // template knows better — it scores the full outline higher —
  // but the axis path never tried GROWING the winner (the tilted
  // path has since v38), and v36's tight-fit shrink then shrank
  // the inner winner further onto the art/text. So: walk the
  // winner outward in steps around its centre, keeping each step
  // only while template + ring keeps improving, and stop at the
  // first step that doesn't (template alone overshoots at large
  // growth; the ring term collapses past the outline). Only if growth
  // earns nothing may the v36 tight-fit shrink run, and then with
  // a stricter margin than v36's — an inner winner shrinks onto
  // the art with a modest template gain, an oversized desk-margin
  // box gains a lot. Gates are applied AFTER refinement, so a
  // washed card whose inner winner sat under the gate can be
  // rescued by its full outline; a non-card rectangle still has
  // to pass the same gates at its refined size.
  if (best && best.angle === undefined) {
    const cx = best.x + best.w / 2, cy = best.y + best.h / 2;
    // Judged by template + 0.3 * ring (see cardRingScore): the ring
    // term peaks at the true outline and collapses in overshoot,
    // which the template total alone does not reliably do.
    const scaleScore = (b) => b.template + 0.3 * cardRingScore(gray, w, h, b);
    let refined = best, refinedScore = scaleScore(best), grew = false;
    for (const k of [1.07, 1.15, 1.23, 1.32]) {
      const cand = { x: cx - best.w * k / 2, y: cy - best.h * k / 2,
                     w: best.w * k, h: best.h * k, score: best.score };
      if (cand.x < -0.02 || cand.y < -0.02 ||
          cand.x + cand.w > 1.02 || cand.y + cand.h > 1.02) break;
      cand.template = cardTemplateScore(gray, w, h, cand);
      const candScore = scaleScore(cand);
      if (candScore < refinedScore + 0.008) break;
      // Overshoot guard: a grown box whose sides sit in open desk
      // has ~no edge support along them, while a grown box landing
      // on the true outline keeps some even when the border blends
      // into the desk (weak edge + noise). Without this, a white
      // border on a dark desk overshoots: the ring term peaks with
      // desk against white border, past the outline.
      const gl = Math.round(cand.x * w), gr = Math.round((cand.x + cand.w) * w);
      const gt = Math.round(cand.y * h), gb = Math.round((cand.y + cand.h) * h);
      const gs = [sideSupport(true, gl, gt, gb), sideSupport(true, gr, gt, gb),
                  sideSupport(false, gt, gl, gr), sideSupport(false, gb, gl, gr)]
        .sort((a, b) => b - a);
      if ((gs[0] + gs[1] + gs[2]) / 3 < 0.02) break;
      cand.final = cand.score * 0.68 + cand.template * 0.32;
      refined = cand; refinedScore = candScore; grew = true;
    }
    if (!grew) {
      for (const k of [0.94, 0.88, 0.82]) {
        const cand = { x: cx - best.w * k / 2, y: cy - best.h * k / 2,
                       w: best.w * k, h: best.h * k, score: best.score };
        cand.template = cardTemplateScore(gray, w, h, cand);
        const candScore = scaleScore(cand);
        if (candScore < refinedScore + 0.03) break;
        cand.final = cand.score * 0.68 + cand.template * 0.32;
        refined = cand; refinedScore = candScore;
      }
    }
    // Rescue guard: refinement may lift a below-gate winner over
    // the gates only when its outline was already crisp (score
    // ≥ 0.85 — a washed card's inner frame). Without this, growth
    // also rescued desk rectangles (square tile, envelope in the
    // false-scene harness: 5/12 → 7/12 false locks).
    const rescued = best !== bestPassing && best.score < 0.85;
    best = (!rescued && refined.template >= 0.28 && refined.final >= 0.56)
      ? refined : bestPassing;
  }
  // Upright cards score 0.84+ here; a tilted card's axis-aligned
  // outline is weak (~0.75), so only then pay for the tilted search.
  if (best && best.score >= 0.82 && best.template >= 0.44) return best; // v38: upside-down outline is strong too — template must agree
  // v38 upside-down: axis outline strong, template weak — try the
  // same box flipped 180° before paying for the tilted search.
  if (best && best.angle === undefined && best.template < 0.44) {
    const flippedAxis = Object.assign({}, best, {
      angle: Math.PI, cx: best.x + best.w / 2, cy: best.y + best.h / 2,
      cw: best.w, ch: best.h
    });
    const flippedTpl = cardTemplateScore(gray, w, h, flippedAxis);
    if (flippedTpl > best.template + 0.04) {
      flippedAxis.template = flippedTpl;
      flippedAxis.final = flippedAxis.score * 0.68 + flippedTpl * 0.32;
      return flippedAxis;
    }
  }
  const tilted = detectTiltedCard(gray, w, h);
  if (tilted) {
    // Template + orientation already judged in detectTiltedCard (v38).
    if (tilted.template === undefined) {
      tilted.template = cardTemplateScore(gray, w, h, tilted);
      tilted.final = tilted.score * 0.68 + tilted.template * 0.32;
    }
    if (tilted.template >= 0.40 && tilted.final >= 0.57 && // v38: wider angle search must not lock desk rectangles
        (!best || tilted.final > best.final + 0.03 ||
         // v40: axis scale refinement raises a tilted card's axis
         // box final, which used to let it outvote the deskewed
         // tilted candidate and crop the card axis-aligned. When
         // the axis template is weak (tilted territory), a tilted
         // candidate with a clearly better layout wins on a
         // smaller final margin.
         (best.template < 0.44 && tilted.template > best.template + 0.02 &&
          tilted.final > best.final - 0.06))) return tilted;
  }
  return best;
}

// Tilted-card refinement: a card held a few degrees off upright has
// no axis-aligned outline — the axis detector locks onto an inner
// frame rectangle and crops the card short. This scans candidate
// tilt angles, projects strong edge points onto the tilted axes,
// and looks for the same four-sided card rectangle there. It only
// runs when the axis-aligned result is weak, so the common upright
// case pays nothing. Returns the axis-aligned bounding box (for the
// overlay) plus angle/centre/card size (for the deskewed crop).
function detectTiltedCard(gray, w, h) {
  const pts = [];
  for (let y = 1; y < h - 1; y++) {
    const row = y * w;
    for (let x = 1; x < w - 1; x++) {
      const i = row + x;
      const gx = gray[i + 1] - gray[i - 1];
      const gy = gray[i + w] - gray[i - w];
      if (Math.abs(gx) + Math.abs(gy) > 42) pts.push(x, y, gx, gy);
    }
  }
  if (pts.length < 400) return null;
  let best = null;
  const tiltCands = []; // v38: outline alone picks inner rectangles at wrong angles
  // v38 (Jakson: diagonal and sideways cards): geometry angles cover
  // the full half-circle — diagonal (±20–60°), sideways (90°) and
  // upside-down (0° geometry, orientation flipped by the template
  // check in detectCardRect). Coarse 10° steps, then a ±4° refine
  // around the winner below. Only runs when the axis-aligned result
  // is weak, so upright scanning pays nothing.
  const coarseDeg = [-80, -65, -50, -45, -35, -25, -15, 0,
                     15, 25, 35, 45, 50, 65, 80, 90];
  const angleList = coarseDeg.map((d) => d * Math.PI / 180);
  for (let pass = 0; pass < 2; pass++) {
   const angles = pass === 0 ? angleList
     : (best ? [best.angle - 0.07, best.angle - 0.035,
                best.angle + 0.035, best.angle + 0.07] : []);
   for (const a of angles) {
    const cos = Math.cos(a), sin = Math.sin(a);
    const uMin = Math.min(0, w * cos, h * sin, w * cos + h * sin);
    const vMin = Math.min(0, -w * sin, h * cos, -w * sin + h * cos);
    const uBins = Math.ceil((Math.abs(w * cos) + Math.abs(h * sin)) / 2) + 2;
    const vBins = Math.ceil((Math.abs(w * sin) + Math.abs(h * cos)) / 2) + 2;
    const uHist = new Float32Array(uBins);
    const vHist = new Float32Array(vBins);
    for (let k = 0; k < pts.length; k += 4) {
      const x = pts[k], y = pts[k + 1], gx = pts[k + 2], gy = pts[k + 3];
      const u = x * cos + y * sin, v = -x * sin + y * cos;
      const gu = gx * cos - gy * sin, gv = gx * sin + gy * cos;
      // |gu| / |gv| are read once here and reused by both dominance
      // tests and the histogram weight: this loop runs over every
      // strong edge point for each of up to 20 candidate angles, and
      // the old code recomputed Math.abs(gu) / Math.abs(gv) up to
      // three times per point. gu/gv never change within the
      // iteration, so the locals hold exactly what each recomputation
      // returned and every comparison keeps its original operands.
      const absGu = Math.abs(gu), absGv = Math.abs(gv);
      if (absGu > 20 && absGu > absGv * 1.2) {
        const b = Math.floor((u - uMin) / 2);
        if (b >= 0 && b < uBins) uHist[b] += Math.min(absGu, 90);
      } else if (absGv > 20 && absGv > absGu * 1.2) {
        const b = Math.floor((v - vMin) / 2);
        if (b >= 0 && b < vBins) vHist[b] += Math.min(absGv, 90);
      }
    }
    function histPeaks(hist, min, maxN) {
      const order = [];
      for (let i = 1; i < hist.length - 1; i++) {
        if (hist[i] >= hist[i - 1] && hist[i] >= hist[i + 1] && hist[i] > 0) order.push(i);
      }
      order.sort((p, q) => hist[q] - hist[p]);
      const picked = [];
      for (const i of order) {
        if (picked.length >= maxN) break;
        if (picked.every((p) => Math.abs(p.pos - (min + i * 2 + 1)) >= 6)) {
          // Mass in the peak's 3 bins ~ edge strength along the line.
          picked.push({ pos: min + i * 2 + 1, mass: hist[i - 1] + hist[i] + hist[i + 1] });
        }
      }
      return picked;
    }
    // Side support from histogram mass: a full-length card edge
    // contributes roughly 40 strength units per pixel of length.
    function massSupport(line, span) {
      return Math.min(1, line.mass / Math.max(1, span * 40));
    }
    const uLines = histPeaks(uHist, uMin, 10);
    const vLines = histPeaks(vHist, vMin, 10);
    for (const lLine of uLines) for (const rLine of uLines) {
      const l = lLine.pos, r = rLine.pos;
      const bw = r - l;
      if (bw < w * 0.20 || bw > w * 1.05) continue;
      for (const tLine of vLines) for (const bLine of vLines) {
        const t = tLine.pos, b = bLine.pos;
        const bh = b - t;
        if (bh < h * 0.24 || bh > h * 1.05) continue;
        const aspect = bw / bh;
        if (aspect < 0.62 || aspect > 0.83) continue;
        const areaFrac = (bw * bh) / (w * h);
        if (areaFrac > 0.85 || areaFrac < 0.16) continue;
        const sL = massSupport(lLine, bh);
        const sR = massSupport(rLine, bh);
        if (sL < 0.15 && sR < 0.15) continue;
        const sT = massSupport(tLine, bw);
        const sB = massSupport(bLine, bw);
        const avg = (sL + sR + sT + sB) / 4;
        const minSide = Math.min(sL, sR, sT, sB);
        const top3 = (sL + sR + sT + sB - minSide) / 3;
        if (top3 < 0.50 || avg < 0.38) continue;
        const aspectFit = 1 - Math.min(1, Math.abs(aspect - 0.716) / 0.18);
        const sizeFit = Math.min(1, areaFrac / 0.55);
        const score = top3 * 0.44 + avg * 0.20 + minSide * 0.06 + aspectFit * 0.10 + sizeFit * 0.20;
        if (score >= 0.55) {
          const cu = (l + r) / 2, cv = (t + b) / 2;
          // Centre back in screen pixels: [u;v] = M [x;y] with
          // M = [[cos,sin],[-sin,cos]], so [x;y] = M^T [u;v].
          const cx = cu * cos - cv * sin;
          const cy = cu * sin + cv * cos;
          const bboxW = bw * Math.abs(cos) + bh * Math.abs(sin);
          const bboxH = bw * Math.abs(sin) + bh * Math.abs(cos);
          if (cx - bboxW / 2 < -w * 0.03 || cy - bboxH / 2 < -h * 0.03 ||
              cx + bboxW / 2 > w * 1.03 || cy + bboxH / 2 > h * 1.03) continue;
          const cand = {
            x: (cx - bboxW / 2) / w, y: (cy - bboxH / 2) / h,
            w: bboxW / w, h: bboxH / h, score,
            angle: a, cx: cx / w, cy: cy / h, cw: bw / w, ch: bh / h
          };
          tiltCands.push(cand);
          if (!best || score > best.score) best = cand;
        }
      }
    }
   }
  }
  if (!best || best.score < 0.60) return null;
  // v38: judge the top distinct candidates by card layout (both
  // orientations — geometry is modulo 180°, the template's title-top/
  // text-bottom asymmetry picks upright vs upside-down/sideways).
  tiltCands.sort((p, q) => q.score - p.score);
  const distinct = [];
  for (const c of tiltCands) {
    if (distinct.length >= 16) break;
    const dup = distinct.some((d) => {
      let dAng = Math.abs(c.angle - d.angle) % Math.PI;
      if (dAng > Math.PI / 2) dAng = Math.PI - dAng;
      return Math.abs(c.cx - d.cx) < 0.05 && Math.abs(c.cy - d.cy) < 0.05 &&
             Math.abs(c.cw - d.cw) < 0.06 && dAng < 0.16;
    });
    if (!dup) distinct.push(c);
  }
  let winner = null;
  for (const base of distinct) {
    // v38 expansion refinement: the strongest tilted outline is
    // often an INNER rectangle (art/text frame) at roughly the
    // card's angle; scaled up to the real card it template-scores
    // far better. Judge each candidate at its own size and grown
    // around its centre, both orientations. v40: per candidate,
    // take the SMALLEST grown size whose template + ring score is
    // near that candidate's best — template alone keeps rising
    // past the true outline on washed/blurred cards (independent
    // judging overshot to 1.28x card width), while stopping at
    // the first template dip strands the right-angle candidate
    // at inner size. Smallest-near-best threads both.
    const sized = [];
    // |cos| / |sin| of the candidate's angle are read once here and
    // reused for every grown size's bounding box: each c below is a
    // fresh copy of base, so c.angle is base.angle at the bbox
    // computation in every iteration (the orientation flip further
    // down mutates only that iteration's copy), and the old code
    // recomputed both trig values — four Math.cos/Math.sin calls
    // plus four Math.abs — for each of the four grown sizes.
    const absCos = Math.abs(Math.cos(base.angle));
    const absSin = Math.abs(Math.sin(base.angle));
    for (const k of [1, 1.08, 1.16, 1.25, 1.36]) {
      const c = Object.assign({}, base);
      if (k !== 1) {
        c.cw = base.cw * k; c.ch = base.ch * k;
        const bboxW = c.cw * w * absCos + c.ch * h * absSin;
        const bboxH = c.cw * w * absSin + c.ch * h * absCos;
        c.w = bboxW / w; c.h = bboxH / h;
        c.x = c.cx - c.w / 2; c.y = c.cy - c.h / 2;
        if (c.x < -0.03 || c.y < -0.03 || c.x + c.w > 1.03 || c.y + c.h > 1.03) continue;
      }
      c.template = cardTemplateScore(gray, w, h, c);
      const flipped = Object.assign({}, c, { angle: c.angle + Math.PI });
      const flippedTpl = cardTemplateScore(gray, w, h, flipped);
      if (flippedTpl > c.template) { c.angle = flipped.angle; c.template = flippedTpl; }
      c.scaleScore = c.template + 0.3 * cardRingScore(gray, w, h, c);
      c.final = c.score * 0.45 + c.template * 0.55; // v38: layout outweighs outline for tilted candidates
      sized.push(c);
    }
    if (sized.length) {
      const maxScale = Math.max(...sized.map((c) => c.scaleScore));
      const pick = sized.find((c) => c.scaleScore >= maxScale - 0.02);
      if (!winner || pick.final > winner.final) winner = pick;
    }
  }
  return winner;
}

// Exponential smoothing so the box glides with the card instead of
// jittering frame to frame; size moves slower than position. v34
// tuning (Jakson: "jumping around alot"): the v32 alphas (0.5 /
// 0.38 at ~6 detections/s) let the box chase every noisy detection
// halfway. Position now moves 30% of the way, size 16%, sub-0.35%
// wiggles are ignored outright (deadband), and no single detection
// can move the centre more than 3% of the frame or resize it more
// than 1.8% — a real hand move still glides through over a few
// detections, a flickering edge line does not.
function smoothTrackBox(prev, next) {
  if (!prev) return Object.assign({}, next);
  const a = 0.30;
  function step(from, to, alpha, dead, clamp) {
    let d = (to - from) * alpha;
    if (Math.abs(to - from) < dead) return from;
    if (d > clamp) d = clamp;
    if (d < -clamp) d = -clamp;
    return from + d;
  }
  // v36 asymmetric size: growing is slow and tightly clamped,
  // shrinking is faster. Candidate rectangles creep outward a few
  // percent per frame (farther desk/binder lines); symmetric
  // smoothing compounded that into steady expansion. A box that
  // was too big should snap back in; a box growing must earn it.
  function sizeStep(from, to) {
    // v38 (Jakson: box size stuck, takes too much area when he moves
    // the card closer/farther — wants super minor adjustments
    // continuously): growing a little faster (12% of the gap, ≤1%
    // of frame per detection) and shrinking faster still, smaller
    // deadband. Creep is still bounded by the anchor cap in
    // trackStep, which now re-anchors slowly (below).
    return to > from ? step(from, to, 0.22, 0.0025, 0.012)
                     : step(from, to, 0.26, 0.0025, 0.018);
  }
  const out = {
    x: step(prev.x, next.x, a, 0.0035, 0.030),
    y: step(prev.y, next.y, a, 0.0035, 0.030),
    w: sizeStep(prev.w, next.w),
    h: sizeStep(prev.h, next.h)
  };
  if (next.angle !== undefined && prev.angle !== undefined) {
    // Equivalent angle (mod 180°) closest to the locked orientation,
    // so a template orientation flip doesn't spin the box/crop.
    let dAng = (next.angle - prev.angle) % Math.PI;
    if (dAng > Math.PI / 2) dAng -= Math.PI;
    if (dAng < -Math.PI / 2) dAng += Math.PI;
    out.angle = prev.angle + dAng * a;
    out.cx = step(prev.cx, next.cx, a, 0.0035, 0.030);
    out.cy = step(prev.cy, next.cy, a, 0.0035, 0.030);
    out.cw = sizeStep(prev.cw, next.cw);
    out.ch = sizeStep(prev.ch, next.ch);
  } else if (next.angle !== undefined) {
    if (strongCardAngle(next.angle)) {
      // v39: a strong angle reaching smoothing has already passed
      // the 3-detection hysteresis gate in trackStep, so adopt it
      // whole for the crop — the old gradual adoption (27°, 46°…)
      // deskewed by wrong amounts for several frames. The guide
      // never rotates (paintTrackGuide), so nothing visibly snaps.
      out.angle = next.angle;
      out.cx = next.cx; out.cy = next.cy;
      out.cw = next.cw; out.ch = next.ch;
    } else {
      // Adopt small tilt gradually too — snapping the deskew on/off
      // between frames was another source of visible jumping.
      out.angle = next.angle * a;
      out.cx = out.x + out.w / 2; out.cy = out.y + out.h / 2;
      out.cw = out.w; out.ch = out.h;
    }
  } else if (prev.angle !== undefined && Math.abs(prev.angle) > 0.008) {
    if (strongCardAngle(prev.angle)) {
      // v39: hold a believed strong angle steady through a brief
      // upright-looking detection; trackStep's drop hysteresis
      // snaps it upright, instead of a slow visible unwind.
      out.angle = prev.angle;
      out.cx = prev.cx; out.cy = prev.cy;
      out.cw = prev.cw; out.ch = prev.ch;
    } else {
      out.angle = prev.angle * (1 - a);
      out.cx = out.x + out.w / 2; out.cy = out.y + out.h / 2;
      out.cw = out.w; out.ch = out.h;
    }
  }
  if (next.score !== undefined) out.score = next.score;
  if (next.template !== undefined) out.template = next.template;
  return out;
}

// Do two boxes plausibly describe the same card in successive
// detections? Centre within 7.5% of frame, size within ±25%, and
// real overlap. Anything else is a different candidate — possibly
// the card genuinely moved, possibly a book across the desk — and
// must prove itself over consecutive detections before the locked
// box (and the scan crop) follows it. v32 teleported the locked
// box onto any far candidate instantly; that was both the jumping
// and the scanning-things-that-aren't-cards.
function trackBoxesAgree(a, b) {
  if (!a || !b) return false;
  // v38: orientation is modulo 180° for agreement — when the
  // template margin is tiny (sideways card), detections flip
  // 90°/270° frame to frame and treating that as a rival prevented
  // scan-readiness forever. Geometry agreement counts; smoothing
  // keeps the locked orientation, and the fingerprint burst tries
  // both rotations when orientation is ambiguous (liveSampleCrop).
  if (a.angle !== undefined && b.angle !== undefined) {
    let dAng = Math.abs(b.angle - a.angle) % Math.PI;
    if (dAng > Math.PI / 2) dAng = Math.PI - dAng;
    if (dAng > 0.6) return false;
  }
  const dcx = Math.abs((a.x + a.w / 2) - (b.x + b.w / 2));
  const dcy = Math.abs((a.y + a.h / 2) - (b.y + b.h / 2));
  // v38: angled candidates vary more frame to frame (inner vs outer
  // rectangle wins alternate) — wider agreement when either is angled.
  const angled = a.angle !== undefined || b.angle !== undefined;
  const cTol = angled ? 0.15 : 0.11;
  if (dcx > cTol || dcy > cTol) return false; // v35: shaking hand
  const wr = b.w / a.w, hr = b.h / a.h;
  const lo = angled ? 0.55 : 0.68, hi = angled ? 1.80 : 1.45;
  if (wr < lo || wr > hi || hr < lo || hr > hi) return false;
  const ix = Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x));
  const iy = Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));
  const inter = ix * iy;
  return inter / (a.w * a.h + b.w * b.h - inter) >= 0.24;
}

// v39 angle hysteresis (Jakson: scanner "turns sideways", tone it
// down): a STRONG angle — more than ~25° off upright, sideways, or
// upside-down — is only believed after 3 of the last 6 detections
// agree on it, and only dropped when 4 of the last 6 are
// non-strong. One noisy frame can no longer flip the box/crop
// sideways, and a genuinely sideways card still adopts in ~0.5 s
// (3 detections at the 160 ms cadence). Small tilts (≤25°) pass
// straight through: deskewing a slightly tilted card is harmless.
function strongCardAngle(angle) {
  return angle !== undefined &&
    (Math.abs(Math.sin(angle)) > 0.42 || Math.cos(angle) < 0);
}
function anglesAgreeModPi(a, b, tol) {
  let d = Math.abs(a - b) % Math.PI;
  if (d > Math.PI / 2) d = Math.PI - d;
  return d <= tol;
}

function createTrackState() {
  return {
    box: null, locked: false, hits: 0, miss: 0,
    stable: 0,          // consecutive agreeing detections on this box
    scanReady: false,   // locked AND stable enough to scan from
    pending: null, pendingN: 0,  // rival candidate proving itself
    anchor: null,       // v36: box size at lock — growth cap reference
    lowTpl: 0,          // v36: consecutive locked dets with weak template
    history: [],        // last ≤3 accepted detections (median target)
    angleHist: [],      // v39: last ≤6 det angles (null = not strong)
    angleAdopted: false,// v39: strong angle believed (hysteresis latch)
    anglePending: false,// v39: strong angle seen, not yet believed
    event: null         // 'locked' | 'switched' | 'released' this step
  };
}

// One tracking step. Pure state machine (no DOM) so the harness can
// drive it with synthetic detection sequences. Rules:
//  - lock needs 3 mutually agreeing detections (was 2);
//  - scanning needs a 4th agreeing detection (stability gate) —
//    "steady" means the box agrees frame to frame, not that a
//    shaking hand holds pixel-perfect still;
//  - a disagreeing candidate never moves the locked box; it must
//    agree with itself 3 detections running to take over, and
//    scanning pauses while a rival is proving itself;
//  - accepted detections are median-filtered (last 3) before
//    smoothing, so one flickered edge line can't yank the box;
//  - 4 misses release back to the centre guide, as before.
function trackStep(st, det) {
  st.event = null;
  const usable = det && (det.template === undefined || det.template >= 0.24);
  if (!usable) {
    if (det && st.locked && det.template !== undefined && det.template < 0.28) st.lowTpl++;
    st.miss++;
    st.stable = Math.min(st.stable, 1); // brief occlusion: re-prove quickly, don't restart
    st.scanReady = false;
    st.pending = null; st.pendingN = 0;
    if ((st.miss >= 4 || st.lowTpl >= 3) && (st.locked || st.box)) {
      st.box = null; st.locked = false; st.hits = 0; st.miss = 0;
      st.history = []; st.anchor = null; st.lowTpl = 0;
      st.angleAdopted = false; st.angleHist = []; st.anglePending = false; // v39
      st.event = 'released';
    }
    return st;
  }
  st.miss = 0;
  // v36 "clicking onto nothing": a lock whose interior stops
  // looking like a card (template < 0.28 — below every degraded
  // real card in the harness, blur included) loses scan-readiness
  // at once and releases after 3 such detections, instead of
  // sitting on empty desk. Undefined template (harness sequences)
  // is exempt.
  if (st.locked && det.template !== undefined && det.template < 0.28) {
    st.lowTpl++;
    st.scanReady = false;
    if (st.lowTpl >= 3) {
      st.box = null; st.locked = false; st.hits = 0; st.stable = 0;
      st.history = []; st.anchor = null; st.lowTpl = 0;
      st.angleAdopted = false; st.angleHist = []; st.anglePending = false; // v39
      st.pending = null; st.pendingN = 0;
      st.event = 'released';
    }
    return st;
  }
  if (det.template === undefined || det.template >= 0.30) st.lowTpl = 0;
  // v39 angle hysteresis gate (see strongCardAngle): a strong
  // angle is believed only when 3 of the last 6 detections agree
  // on it (mod 180°) — sideways detections legitimately alternate
  // axis/90°/270° frame to frame, so a consecutive streak would
  // never adopt, while one noisy frame still cannot flip the
  // scanner. Until believed, the angle is stripped (axis bounding
  // box tracks, no deskew, no scan). Once believed, it drops only
  // when 4 of the last 6 are non-strong, snapping a lingering box
  // angle upright — no flip-flopping either way.
  st.anglePending = false;
  st.angleHist.push(strongCardAngle(det.angle) ? det.angle : null);
  if (st.angleHist.length > 6) st.angleHist.shift();
  if (!st.angleAdopted && strongCardAngle(det.angle)) {
    // Detector angles on a genuinely sideways card scatter
    // (90°/205°/270° in the harness), so adoption is "strongly
    // rotated, repeatedly" — 3 strong in the window with at
    // least 2 agreeing with the latest — not one exact angle.
    // The crop still deskews by each detection's measured angle.
    let agree = 0, strongN = 0;
    for (const a of st.angleHist) {
      if (a === null) continue;
      strongN++;
      if (anglesAgreeModPi(a, det.angle, 0.6)) agree++;
    }
    if (strongN >= 3 && agree >= 2) st.angleAdopted = true;
  }
  if (st.angleAdopted) {
    let nonStrong = 0;
    for (const a of st.angleHist) if (a === null) nonStrong++;
    if (nonStrong >= 4) {
      st.angleAdopted = false;
      if (st.box && strongCardAngle(st.box.angle)) {
        st.box = Object.assign({}, st.box);
        delete st.box.angle; delete st.box.cx; delete st.box.cy;
        delete st.box.cw; delete st.box.ch;
      }
    }
  }
  if (strongCardAngle(det.angle) && !st.angleAdopted) {
    det = Object.assign({}, det);
    delete det.angle; delete det.cx; delete det.cy;
    delete det.cw; delete det.ch;
    st.anglePending = true;
  }
  if (!st.angleAdopted) {
    // v39: two strong angles in the window means this is probably
    // a sideways card whose axis detections are inner-rectangle
    // misreads — pause scanning until the angle is believed or
    // the window clears, instead of feeding wrong crops to the
    // matcher and flickering the result.
    let strongN = 0;
    for (const a of st.angleHist) if (a !== null) strongN++;
    if (strongN >= 2) st.anglePending = true;
  }
  // v36 growth cap: while locked, a same-centre candidate may not
  // resize the box beyond +10% / −18% of its size at lock, however
  // gradually it creeps (+3%/frame compounded past the old ±45%
  // agreement tolerance). A genuinely bigger/smaller card must
  // re-acquire: card leaves frame (release) or moves centre
  // (rival path) — slow centred creep never re-anchors.
  if (st.locked && st.anchor && st.box) {
    const dcx = Math.abs((det.x + det.w / 2) - (st.box.x + st.box.w / 2));
    const dcy = Math.abs((det.y + det.h / 2) - (st.box.y + st.box.h / 2));
    if (dcx <= 0.07 && dcy <= 0.07) {
      det = Object.assign({}, det);
      const cx = det.x + det.w / 2, cy = det.y + det.h / 2;
      det.w = Math.max(st.anchor.w * 0.74, Math.min(st.anchor.w * 1.18, det.w));
      det.h = Math.max(st.anchor.h * 0.74, Math.min(st.anchor.h * 1.18, det.h));
      det.x = cx - det.w / 2; det.y = cy - det.h / 2;
      if (det.cw !== undefined && st.anchor.cw !== undefined) {
        det.cw = Math.max(st.anchor.cw * 0.74, Math.min(st.anchor.cw * 1.18, det.cw));
        det.ch = Math.max(st.anchor.ch * 0.74, Math.min(st.anchor.ch * 1.18, det.ch));
      }
    }
  }
  if (st.box && trackBoxesAgree(st.box, det)) {
    st.pending = null; st.pendingN = 0;
    st.history.push(det);
    if (st.history.length > 5) st.history.shift();
    const med = {};
    // Position: median of the last 3 (one flickered edge line
    // can't yank the box). Size: MEAN of the last 5 — v40 (Jakson:
    // "I still see the box like flipping a bunch"): when detections
    // alternate inner-frame/outer-outline, a median-of-3 flips
    // with the alternation and the drawn box pulses every
    // detection (18 width direction changes in 20 alternating
    // detections in the harness); a mean settles between the two
    // and holds still, while a sustained genuine size change
    // (card moving closer/farther) still walks through in a few
    // detections, bounded by the smoothing clamp and anchor cap.
    const recent3 = st.history.slice(-3);
    for (const k of ['x', 'y']) {
      const vals = recent3.map((d) => d[k]).sort((p, q) => p - q);
      med[k] = vals[Math.floor(vals.length / 2)];
    }
    for (const k of ['w', 'h']) {
      med[k] = st.history.reduce((s, d) => s + d[k], 0) / st.history.length;
    }
    if (det.angle !== undefined) {
      med.angle = det.angle; med.cx = det.cx; med.cy = det.cy;
      med.cw = det.cw; med.ch = det.ch;
    }
    med.score = det.score; med.template = det.template;
    st.box = st.locked || st.hits >= 1 ? smoothTrackBox(st.box, med) : med;
    st.hits++;
    st.stable++;
    if (!st.locked && st.stable >= 2) { // v35: lock on 2 agreeing
      st.locked = true;
      st.anchor = { w: st.box.w, h: st.box.h, cw: st.box.cw, ch: st.box.ch }; // v36 growth cap
      st.event = 'locked';
    }
    st.scanReady = st.locked && st.stable >= 3 && !st.anglePending &&
      (det.template === undefined || det.template >= 0.28); // v35/v36; v39: no scan from an unproven strong angle
    // v38 slow re-anchor: while locked on a card whose layout still
    // scores strongly (template ≥ 0.52 — the card fills the box, so
    // a size change is the card genuinely moving closer/farther,
    // not desk margin creeping in, which drags the fill/template
    // down), the anchor itself drifts 14% of the way toward the
    // current box each detection. Minor adjustments accumulate;
    // creep with a weakening template never re-anchors and stays
    // capped. Undefined template (harness sequences) is exempt,
    // matching the low-template rule above.
    if (st.locked && st.anchor &&
        (det.template === undefined || det.template >= 0.52)) {
      st.anchor.w += (st.box.w - st.anchor.w) * 0.14;
      st.anchor.h += (st.box.h - st.anchor.h) * 0.14;
      if (st.anchor.cw !== undefined && st.box.cw !== undefined) {
        st.anchor.cw += (st.box.cw - st.anchor.cw) * 0.14;
        st.anchor.ch += (st.box.ch - st.anchor.ch) * 0.14;
      }
    }
    return st;
  }
  // Disagreeing (or first-ever) candidate: it proves itself as a
  // pending rival while the current box stays exactly where it was.
  if (st.box && st.locked) st.stable = Math.min(st.stable, 2); // v38: one rival det shouldn't restart stability
  st.scanReady = false;
  if (st.pending && trackBoxesAgree(st.pending, det)) {
    st.pending = smoothTrackBox(st.pending, det);
    st.pendingN++;
  } else {
    st.pending = Object.assign({}, det);
    st.pendingN = 1;
  }
  if (!st.box) {
    // Acquiring: show nothing until lock, but count agreement.
    st.box = st.pending;
    st.hits = st.pendingN;
    st.stable = st.pendingN;
    st.history = [det];
    if (st.pendingN >= 2) {
      st.locked = true;
      st.anchor = { w: st.box.w, h: st.box.h, cw: st.box.cw, ch: st.box.ch }; // v36
      st.event = 'locked';
      st.pending = null; st.pendingN = 0;
    }
    st.scanReady = false;
  } else if (st.pendingN >= 3) {
    st.box = st.pending;
    st.pending = null; st.pendingN = 0;
    st.history = [det];
    st.stable = 2;
    if (!st.locked) st.event = 'locked';
    else st.event = 'switched';
    st.locked = true;
    st.anchor = { w: st.box.w, h: st.box.h, cw: st.box.cw, ch: st.box.ch }; // v36: re-acquire re-anchors
    st.scanReady = false; // one more agreeing detection to scan
  }
  return st;
}
if (typeof window !== 'undefined') {
  window.SpellbinderScanner = { APP_VERSION, detectCardRect, smoothTrackBox, cardTemplateScore, createTrackState, trackStep, strongCardAngle, fpHoldStep, fpSameNamePrintings, fpFrameQuality, langFullName, fpMetaFromCard, fpFetchLanguages, fpStrengthWord, fpArtDistance, ocrRescue };
}

// The slice of the stream actually visible in the preview element
// (object-fit: cover crops the rest), in source pixels. Detection
// runs on this slice and the overlay is positioned in fractions of
// it, so box, preview and crop always agree.
function liveVisibleRect(video) {
  const vw = video.videoWidth, vh = video.videoHeight;
  if (!vw || !vh) return null;
  const vr = video.getBoundingClientRect();
  if (!vr.width || !vr.height) return null;
  const scale = Math.max(vr.width / vw, vr.height / vh);
  const w = Math.min(vw, vr.width / scale);
  const h = Math.min(vh, vr.height / scale);
  return { sx: (vw - w) / 2, sy: (vh - h) / 2, sw: w, sh: h };
}

function paintTrackGuide() {
  if (!live.guideEl) live.guideEl = $('#live-guide');
  const guide = live.guideEl;
  if (!guide) return;
  const box = live.track && live.track.locked && live.track.miss < 2 ? live.track.box : null; // v35: no box until found, no stale box
  if (box) {
    // v39 (Jakson: "sometimes the whole card scanner turns
    // sideways… tone it down"): the guide NEVER rotates. v38 rotated
    // this element to hug a diagonal/sideways card, but the guide
    // carries the full-stage dimming shadow, so rotating it rotated
    // the clear window and the whole scanner looked sideways —
    // worst when a near-upright card was misjudged as sideways. The
    // guide is now always the axis-aligned bounding box (for a
    // sideways card that is a landscape box, which is truthful);
    // rotation correction lives only in the deskewed fingerprint
    // crop (liveSampleCrop), never in the live view.
    guide.style.left = (box.x * 100).toFixed(2) + '%';
    guide.style.top = (box.y * 100).toFixed(2) + '%';
    guide.style.width = (box.w * 100).toFixed(2) + '%';
    guide.style.height = (box.h * 100).toFixed(2) + '%';
    guide.style.transform = 'none';
    guide.classList.add('tracking');
  } else {
    guide.style.left = ''; guide.style.top = '';
    guide.style.width = ''; guide.style.height = '';
    guide.style.transform = '';
    guide.classList.remove('tracking');
  }
}

function resetTracking() {
  const wasLocked = live.track && live.track.locked;
  live.track = createTrackState();
  if (wasLocked) live.burst = null;
  paintTrackGuide();
}

// One detection pass on a 160px-wide copy of the visible frame —
// a few tens of thousands of pixels, ~6 times a second, so it
// costs the phone almost nothing next to the fingerprint bursts.
// v34: three agreeing detections lock the box on, a fourth makes it
// scan-ready (stability gate), a disagreeing candidate must prove
// itself three detections running before it can take the box over,
// and four misses in a row release back to the centre guide (brief
// occlusions and shake ride through on the last known box).
function detectLiveCard() {
  if (!live.stream) return;
  const present = fpPresent;
  if (present && present.source === 'live') return;
  if (!live.videoEl) live.videoEl = $('#live-video');
  const video = live.videoEl;
  if (!video || !video.videoWidth || video.readyState < 2) return;
  // AI trial owns the tick while it has a quad / partial prompt;
  // otherwise fall through to the v40 detector below.
  try { if (aiDetectTick(video)) return; } catch (e) { /* AI must never break the scanner */ }
  try {
    const vis = liveVisibleRect(video);
    if (!vis) return;
    const W = 160;
    const H = Math.max(90, Math.min(240, Math.round(W * vis.sh / vis.sw)));
    if (!live.detectCanvas) {
      live.detectCanvas = document.createElement('canvas');
      live.detectCtx = null;
    }
    const c = live.detectCanvas;
    if (c.width !== W || c.height !== H) { c.width = W; c.height = H; live.detectCtx = null; }
    if (!live.detectCtx) live.detectCtx = c.getContext('2d', { willReadFrequently: true });
    const ctx = live.detectCtx;
    ctx.drawImage(video, vis.sx, vis.sy, vis.sw, vis.sh, 0, 0, W, H);
    const px = ctx.getImageData(0, 0, W, H).data;
    if (!live.detectGray || live.detectGray.length !== W * H) {
      live.detectGray = new Float32Array(W * H);
    }
    const gray = live.detectGray;
    for (let i = 0, j = 0; j < gray.length; i += 4, j++) {
      gray[j] = (px[i] * 19595 + px[i + 1] * 38470 + px[i + 2] * 7471) >> 16;
    }
    const det = detectCardRect(gray, W, H);
    if (!live.track) live.track = createTrackState();
    const wasScanReady = live.track.scanReady;
    trackStep(live.track, det);
    // Crop source changed (lock / rival takeover / release) or the
    // stability gate closed mid-burst: start a clean burst so frames
    // from two different regions never average together.
    if (live.track.event || (wasScanReady && !live.track.scanReady)) {
      live.burst = null;
    }
    if (live.track.event === 'locked' || live.track.event === 'switched') {
      liveSetStatus('Locked on — hold steady…');
    } else if (live.track.event === 'released') {
      liveSetStatus('Searching — hold a card up, anywhere in frame.');
    }
    paintTrackGuide();
  } catch (e) { /* detection must never break the scanner */ }
}

// Fingerprint crop for this sample: the tracked card box when
// locked (warped to a fixed size), else the measured centre guide
// exactly as before v32.
function liveSampleCrop(video, guide) {
  if (live.track && live.track.locked && live.track.box) {
    // Locked but not yet stable (just locked, rival candidate
    // proving itself, brief occlusion): pause sampling rather than
    // scan a region that hasn't proven it's the card — and rather
    // than fall back to the centre guide mid-lock.
    if (!live.track.scanReady) return null;
    const vis = liveVisibleRect(video);
    if (vis) {
      const b = live.track.box;
      const insetX = b.w * 0.004, insetY = b.h * 0.004;
      const crop = {
        sx: vis.sx + (b.x + insetX) * vis.sw,
        sy: vis.sy + (b.y + insetY) * vis.sh,
        sw: (b.w - insetX * 2) * vis.sw,
        sh: (b.h - insetY * 2) * vis.sh,
        outW: FP_TRACK_W, outH: FP_TRACK_H, tracked: true
      };
      if (b.angle !== undefined && Math.abs(b.angle) > 0.02) {
        // Deskew: rotate the frame back by the card's tilt so the
        // art window lands where the fingerprint expects it.
        // Orientation ambiguous at strong rotation: fingerprint
        // burst also tries the 180°-rotated crop (see sampleLiveFrame).
        crop.tryFlip = Math.abs(Math.sin(b.angle)) > 0.5 || Math.cos(b.angle) < 0;
        crop.deskew = {
          angle: b.angle,
          cx: vis.sx + b.cx * vis.sw,
          cy: vis.sy + b.cy * vis.sh,
          cardW: b.cw * vis.sw * 0.992
        };
      }
      return crop;
    }
  }
  // v35 (Jakson): no box, no scan. The old centre-guide fallback
  // silently scanned whatever sat in the middle — that is why
  // centre "worked" while off-centre seemed not to lock. Scanning
  // now requires a locked, stable tracked box.
  return null;
}

// The sampled crop is MEASURED, not assumed (ported from the Muse
// app's field-proven sampler): the guide overlay's real on-screen
// rect is mapped back into the video's own pixels through the
// object-fit: cover transform, so the pixels hashed are exactly the
// ones the member framed — whatever the layout, the stream's
// orientation, or the browser does to the preview. Sampling is at
// the stream's native resolution, never the displayed size. (The
// earlier version computed an idealised guide rect from the stream
// dimensions and downscaled it to a fixed 336px canvas; the hash is
// so sensitive to a few-% window shift that any divergence between
// the assumed rect and the visible guide presented wrong cards.)
function liveGuideCrop(video, guide) {
  const vw = video.videoWidth, vh = video.videoHeight;
  if (!vw || !vh) return null;
  const vr = video.getBoundingClientRect();
  const gr = guide.getBoundingClientRect();
  // Read each rect size once and reuse it below: the old code read
  // vr.width / vr.height three times each and gr.width / gr.height
  // twice each, on every 300 ms sample. Both rects are snapshots
  // returned by getBoundingClientRect for this synchronous call and
  // nothing here mutates them, so the locals hold exactly what each
  // repeated read returned.
  const vrW = vr.width, vrH = vr.height, grW = gr.width, grH = gr.height;
  if (!vrW || !vrH || !grW || !grH) return null;
  const scale = Math.max(vrW / vw, vrH / vh);
  const offX = (vrW - vw * scale) / 2;
  const offY = (vrH - vh * scale) / 2;
  const sx = Math.max(0, Math.min(vw - 1, (gr.left - vr.left - offX) / scale));
  const sy = Math.max(0, Math.min(vh - 1, (gr.top - vr.top - offY) / scale));
  const sw = Math.max(2, Math.min(vw - sx, grW / scale));
  const sh = Math.max(2, Math.min(vh - sy, grH / scale));
  return { sx, sy, sw, sh };
}

/* ----- camera opening: primary rear lens, clean 1080p, continuous
   focus/exposure/white-balance where offered. Every capability step
   is feature-detected and failure-proof — a device that exposes less
   silently keeps the plain facingMode behaviour. ----- */
function scannerTrackCaps(track) {
  try {
    if (!track || typeof track.getCapabilities !== 'function') return {};
    return track.getCapabilities() || {};
  } catch (e) { return {}; }
}

function applyContinuousCameraModes(stream) {
  try {
    const track = stream.getVideoTracks()[0];
    if (!track) return;
    const caps = scannerTrackCaps(track);
    const advanced = [];
    // Each capability mode list is read once here and reused for
    // its array test and includes test: the old code re-read
    // caps.focusMode / caps.exposureMode / caps.whiteBalanceMode
    // for the includes call on every camera open. caps is the
    // plain snapshot scannerTrackCaps returned for this call and
    // nothing here mutates it, so the locals hold exactly what
    // each repeated read returned.
    const focusModes = caps.focusMode;
    const exposureModes = caps.exposureMode;
    const whiteBalanceModes = caps.whiteBalanceMode;
    if (Array.isArray(focusModes) && focusModes.includes('continuous')) advanced.push({ focusMode: 'continuous' });
    if (Array.isArray(exposureModes) && exposureModes.includes('continuous')) advanced.push({ exposureMode: 'continuous' });
    if (Array.isArray(whiteBalanceModes) && whiteBalanceModes.includes('continuous')) advanced.push({ whiteBalanceMode: 'continuous' });
    if (!advanced.length) return;
    const p = track.applyConstraints({ advanced });
    if (p && p.catch) p.catch(() => { /* a refused mode keeps the plain stream */ });
  } catch (e) { /* capability handling must never break the camera */ }
}

// Labels are only visible after a permission grant and often say
// nothing useful, so this returns a deviceId only on a confident
// pick: exactly one rear camera left after ultra-wide/macro/depth/
// tof/tele lenses are excluded, or one actually labelled main/back.
async function pickMainRearCameraId() {
  try {
    // navigator.mediaDevices is read once here and reused for the
    // presence test, the enumerateDevices type test, and the call
    // itself: the old code re-read it at all three sites on every
    // camera open. The local is the identical object, so the
    // enumerateDevices call keeps the same receiver, and nothing
    // between the read and the call reassigns it.
    const mediaDevices = navigator.mediaDevices;
    if (!mediaDevices || typeof mediaDevices.enumerateDevices !== 'function') return null;
    const devices = await mediaDevices.enumerateDevices();
    const inputs = devices.filter((d) => d.kind === 'videoinput');
    if (!inputs.length) return null;
    if (inputs.length === 1) return inputs[0].deviceId || null;
    if (inputs.every((d) => !d.label)) return null;
    const rear = inputs.filter((d) => !/front|user|face/i.test(d.label));
    if (!rear.length) return null;
    const main = rear.filter((d) => !/ultra|macro|depth|tof|time.of.flight|tele/i.test(d.label));
    if (main.length === 1) return main[0].deviceId || null;
    const labelled = main.find((d) => /main|back|rear|wide/i.test(d.label));
    return (labelled && labelled.deviceId) || null;
  } catch (e) { return null; }
}

async function openScannerCamera() {
  // A clean 1920×1080 stream, as ideals: a device that offers less
  // settles at its own maximum. (Forcing 4K on the Muse app picked
  // noisier sensor modes on multi-lens phones; 1080p is plenty for
  // the guide-sized fingerprint crop.)
  const size = { width: { ideal: 1920 }, height: { ideal: 1080 } };
  const deviceId = await pickMainRearCameraId();
  // navigator.mediaDevices is read once here (after the pick, so
  // the pick still runs first exactly as before) and reused for
  // every getUserMedia attempt below: the old code re-read it on
  // each fallback — twice when the picked lens refused, three
  // times when facingMode refused too. The local is the identical
  // object each read returned, so every call keeps the same
  // receiver, and nothing between the read and the attempts
  // reassigns it. This mirrors the media-devices read-once in
  // pickMainRearCameraId and startLive.
  const mediaDevices = navigator.mediaDevices;
  if (deviceId) {
    try {
      const stream = await mediaDevices.getUserMedia({
        video: Object.assign({ deviceId: { exact: deviceId } }, size), audio: false
      });
      applyContinuousCameraModes(stream);
      return stream;
    } catch (e) { /* the picked lens refused — fall through to facingMode */ }
  }
  try {
    const stream = await mediaDevices.getUserMedia({
      video: Object.assign({ facingMode: 'environment' }, size), audio: false
    });
    applyContinuousCameraModes(stream);
    return stream;
  } catch (e) {
    const stream = await mediaDevices.getUserMedia({ video: true, audio: false });
    applyContinuousCameraModes(stream);
    return stream;
  }
}

// Tap-to-focus: where the track supports points of interest, focus
// on the tapped point (0–1 within the video), preferring single-shot
// when offered. Unsupported: the tap does nothing.
function focusCameraAtPoint(stream, x, y) {
  try {
    if (!stream) return;
    const track = stream.getVideoTracks()[0];
    if (!track) return;
    const caps = scannerTrackCaps(track);
    if (!('pointsOfInterest' in caps)) return;
    const constraint = {
      pointsOfInterest: [{ x: Math.min(1, Math.max(0, x)), y: Math.min(1, Math.max(0, y)) }]
    };
    // The focus mode list is read once here and reused for its
    // array test and includes test: the old code re-read
    // caps.focusMode for the includes call on every tap-to-focus.
    // caps is the plain snapshot scannerTrackCaps returned for
    // this call and nothing here mutates it, so the local holds
    // exactly what each repeated read returned. This mirrors the
    // capability-list read-once in applyContinuousCameraModes.
    const focusModes = caps.focusMode;
    if (Array.isArray(focusModes) && focusModes.includes('single-shot')) constraint.focusMode = 'single-shot';
    const p = track.applyConstraints({ advanced: [constraint] });
    if (p && p.catch) p.catch(() => { /* refusing a focus point is not an error */ });
  } catch (e) { /* progressive enhancement only */ }
}

// Reuse the cached element: #live-torch is static in index.html
// and never recreated, so re-querying the DOM in startLive,
// stopLive and toggleLiveTorch — every scan start, stop and torch
// tap — is pure overhead. A null result is not cached, so a
// missing element is retried on the next call exactly as the
// per-call queries behaved. This mirrors the #live-video /
// #live-status caches above.
function liveTorchEl() {
  if (!live.torchEl) live.torchEl = $('#live-torch');
  return live.torchEl;
}

async function toggleLiveTorch() {
  // The live stream is read once here and reused for the presence
  // test and the track lookup: the old code re-read live.stream
  // for the getVideoTracks call on every torch tap with a stream
  // running. This segment is synchronous and nothing between the
  // read and the lookup reassigns live.stream (its writes live in
  // startLive/stopLive), so the local holds exactly the stream
  // each repeated read returned, and getVideoTracks keeps the
  // same receiver.
  const stream = live.stream;
  const track = stream && stream.getVideoTracks()[0];
  if (!track) return;
  const next = !live.torchOn;
  try {
    await track.applyConstraints({ advanced: [{ torch: next }] });
    live.torchOn = next;
    const btn = liveTorchEl();
    if (btn) btn.textContent = next ? '🔦 Light on' : '🔦 Light';
  } catch (e) { /* a refused torch leaves the toggle where it was */ }
}

async function startLive() {
  // Reuse the cached element: #live-panel is static in index.html
  // and never recreated, so re-querying the DOM on every scan start
  // is pure overhead. A null result is not cached, so a missing
  // element is retried on the next start exactly as the per-start
  // query behaved — and dereferencing a null panel here throws in
  // the same place the old query's result did. This mirrors the
  // #live-stage / #live-stop / #live-toggle caches in this function.
  if (!live.panelEl) live.panelEl = $('#live-panel');
  live.panelEl.hidden = false;
  // The toggle element is fetched once and reused for every
  // branch below, and cached on the live session for stopLive:
  // #live-toggle is static in index.html and querySelector
  // returns the identical object on every call, so the second
  // query on each early-return path (seven query sites in this
  // function, at most two executed per start) and stopLive's
  // own query per stop are pure overhead. Its disabled property
  // is written live on that same object, exactly as before. A
  // null result is not cached, so a missing element is retried
  // on the next start/stop exactly as the per-call queries
  // behaved.
  if (!live.toggleEl) live.toggleEl = $('#live-toggle');
  const liveToggle = live.toggleEl;
  liveToggle.disabled = true;
  dismissFpPresent('photo');
  fpCheckOpen.live = false; // v29: a fresh scan closes the fine-print check
  if (!window.Fingerprint) {
    liveSetStatus('The fingerprint reader did not load — reload the page, or use Photo below.');
    liveToggle.disabled = false;
    return;
  }
  try {
    await loadFingerprintPack();
  } catch (e) {
    liveSetStatus(e.message || String(e));
    liveToggle.disabled = false;
    return;
  }
  // The member may have tapped away while the library downloaded.
  // Reuse the cached element for both navigation checks below:
  // #page-lookup is static in index.html and never recreated, so
  // querySelector returned the identical object on every call.
  // Caching the reference does NOT freeze the check — hidden is
  // still read live off that same object at each check (showPage
  // mutates exactly that object's hidden flag), so a tap-away
  // during either await is observed exactly as before; only the
  // second DOM query is gone. A null result is not cached, so a
  // missing element is retried — and dereferenced, throwing at
  // the identical point — exactly as the per-check queries behaved.
  if (!live.lookupPageEl) live.lookupPageEl = $('#page-lookup');
  if (live.lookupPageEl.hidden) { liveToggle.disabled = false; return; }
  // navigator.mediaDevices is read once here and reused for the
  // presence test and the getUserMedia test: the old code re-read
  // it for the second test on every scan start where it was
  // present. The local is the identical object each read
  // returned, and nothing between the read and the tests
  // reassigns it, so both tests evaluate identically (including
  // the short-circuit when it is missing). This mirrors the
  // media-devices read-once in pickMainRearCameraId.
  const mediaDevices = navigator.mediaDevices;
  if (!mediaDevices || !mediaDevices.getUserMedia) {
    liveSetStatus('This browser cannot open the camera here — Photo below still works.');
    liveToggle.disabled = false;
    return;
  }
  let stream;
  try {
    stream = await openScannerCamera();
  } catch (e) {
    liveSetStatus('Camera unavailable — check the camera permission for this site, or use Photo below.');
    liveToggle.disabled = false;
    return;
  }
  // …or while the camera permission was being answered.
  if (!live.lookupPageEl) live.lookupPageEl = $('#page-lookup');
  if (live.lookupPageEl.hidden) {
    stream.getTracks().forEach(t => t.stop());
    liveToggle.disabled = false;
    return;
  }
  live.stream = stream;
  live.burst = null;
  live.hold = null;
  live.suppressId = ''; live.suppressMissN = 0;
  live.candidates = [];
  paintFpCandidates('live');
  live.torchOn = false;
  // Reuse the sampler's cached #live-video element: it is static
  // in index.html and never recreated, so querying it again on
  // every scan start (here) and stop (stopLive below) is pure
  // overhead. A null result is not cached, so a missing element
  // is retried on the next start/stop exactly as the per-call
  // queries behaved — and dereferencing a null video here throws
  // in the same place the old query's result did.
  if (!live.videoEl) live.videoEl = $('#live-video');
  const video = live.videoEl;
  video.srcObject = stream;
  try { await video.play(); } catch (e) { /* muted + playsinline should satisfy autoplay rules */ }
  // Reuse the cached elements: #live-stage and #live-stop are
  // static in index.html and never recreated, so re-querying the
  // DOM on every scan start (here) and stop (stopLive below) is
  // pure overhead. A null result is not cached, so a missing
  // element is retried on the next start/stop exactly as the
  // per-call queries behaved — and dereferencing a null stage
  // here throws in the same place the old query's result did.
  // This mirrors the #live-torch cache above.
  if (!live.stageEl) live.stageEl = $('#live-stage');
  live.stageEl.hidden = false;
  if (!live.stopEl) live.stopEl = $('#live-stop');
  live.stopEl.hidden = false;
  // Torch toggle only when the running track reports the capability.
  const track = stream.getVideoTracks()[0];
  updateCameraDebug(stream); // v47 delivered-settings readout
  const lensBtn = $('#live-lens');
  if (lensBtn) lensBtn.hidden = !aiFinderOn();
  const torchBtn = liveTorchEl();
  if (torchBtn) {
    torchBtn.hidden = !(track && scannerTrackCaps(track).torch === true);
    torchBtn.textContent = '🔦 Light';
  }
  // The guide overlay is pure CSS now (centred, card aspect, 86% of
  // the preview height — the Muse app's layout), and the sampler
  // measures its real on-screen rect on every sample, so there is
  // no guide geometry left to paint or keep in sync here.
  resetTracking();
  aiFinderReset();
  if (aiFinderOn()) {
    aiFinderPreload((m) => liveSetStatus(m));
    ocrPreload((m) => liveSetStatus(m)); // words-first: warm reader now
    loadTagSidecar(); // v47 soft tags, bonus only
  }
  liveSetStatus('Hold one card up — the box will find it…');
  live.timer = setInterval(sampleLiveFrame, FP_SAMPLE_MS);
  live.detectTimer = setInterval(detectLiveCard, FP_DETECT_MS);
}

function stopLive() {
  // The timer and stream are each read once here and reused for
  // their presence test and the clear/stop call: the old code
  // re-read live.timer for clearInterval and live.stream for
  // getTracks on every stop with either running. Both segments
  // are synchronous and nothing between a read and its use
  // reassigns the field (their writes live in startLive and in
  // the nulling below, after each use), so the locals hold
  // exactly what each repeated read returned, and getTracks
  // keeps the same receiver. This mirrors the stream read-once
  // in toggleLiveTorch.
  const timer = live.timer;
  if (timer) { clearInterval(timer); live.timer = null; }
  if (live.detectTimer) { clearInterval(live.detectTimer); live.detectTimer = null; }
  aiFinderReset();
  resetTracking();
  const stream = live.stream;
  if (stream) { stream.getTracks().forEach(t => t.stop()); live.stream = null; }
  live.torchOn = false;
  live.burst = null;
  if (!live.videoEl) live.videoEl = $('#live-video');
  const video = live.videoEl;
  if (video) video.srcObject = null;
  if (!live.stageEl) live.stageEl = $('#live-stage');
  const stage = live.stageEl; if (stage) stage.hidden = true;
  if (!live.stopEl) live.stopEl = $('#live-stop');
  const stop = live.stopEl; if (stop) stop.hidden = true;
  const torch = liveTorchEl(); if (torch) torch.hidden = true;
  const lensB = $('#live-lens'); if (lensB) lensB.hidden = true;
  if (!live.toggleEl) live.toggleEl = $('#live-toggle');
  const tog = live.toggleEl; if (tog) tog.disabled = false;
  // The presentation record is read once here and reused for its
  // source test: the old code re-read the fpPresent global for
  // the source on every stop with a presentation up. Nothing
  // between the read and the test reassigns fpPresent (its
  // reassignments live in presentFpMatch and dismissFpPresent),
  // so the local holds exactly the record each repeated read
  // returned. This mirrors the presentation-record local in
  // sampleLiveFrame.
  const present = fpPresent;
  if (present && present.source === 'live') dismissFpPresent('live');
  liveSetStatus('');
}

function sampleLiveFrame() {
  if (live.busy || !live.pack || !live.stream) return;
  // The presentation record is read once here and reused for its
  // source test: the old code re-read the fpPresent global for
  // the source on every 300 ms sample with a presentation up.
  // Nothing between the read and the test reassigns fpPresent
  // (its reassignments live in presentFpMatch and
  // dismissFpPresent), so the local holds exactly the record
  // each repeated read returned. This mirrors the
  // presentation-record local in dismissFpPresent.
  const present = fpPresent;
  if (present && present.source === 'live') return; // a presentation is up — the sampler idles
  // Reuse the cached elements: #live-video and #live-guide are
  // static in index.html and never recreated, so re-querying the
  // DOM for them on every 300 ms sample is pure overhead. A null
  // result is not cached, so a missing element is retried next frame
  // exactly as the per-frame query behaved.
  if (!live.videoEl) live.videoEl = $('#live-video');
  const video = live.videoEl;
  if (!video.videoWidth || video.readyState < 2) return;
  if (!live.guideEl) live.guideEl = $('#live-guide');
  const guide = live.guideEl;
  if (!guide) return;
  live.busy = true;
  try {
    // AI trial (v42): multi-inset hash of the straightened card,
    // aggregated in aiSampleResult — no burst averaging (frames
    // warped with a seconds-old quad average into a shifted art
    // window). Held-result voting across samples is unchanged.
    const aiRes = aiSampleResult(video);
    if (aiRes) {
      if (aiRes.skip) {
        renderAiDebug('AI debug · ' + APP_VERSION +
          ' · frame skipped (quality ' +
          (aiRes.debug ? aiRes.debug.quality.toFixed(2) : '?') +
          ' · sharp ' + (aiRes.debug && aiRes.debug.sharpFactor != null ? aiRes.debug.sharpFactor.toFixed(2) : '?') +
          ' · glare ' + (aiRes.debug && aiRes.debug.glareShare != null ? Math.round(aiRes.debug.glareShare * 100) + '%' : '?') + ')');
      } else {
        handleLiveSample(aiRes, true);
      }
      live.busy = false;
      return;
    }
    let px, W, H, tracked, tryFlip = false;
    {
      const crop = liveSampleCrop(video, guide);
      if (!crop) { live.busy = false; return; }
      if (!live.canvas) { live.canvas = document.createElement('canvas'); live.ctx = null; }
      const c = live.canvas;
      const cropSw = crop.sw, cropSh = crop.sh;
      W = crop.outW; H = crop.outH;
      tracked = crop.tracked; tryFlip = !!crop.tryFlip;
      if (c.width !== W || c.height !== H) { c.width = W; c.height = H; live.burst = null; }
      if (!live.ctx) live.ctx = c.getContext('2d', { willReadFrequently: true });
      const ctx = live.ctx;
      if (crop.deskew) {
        const d = crop.deskew;
        const scale = W / d.cardW;
        ctx.save();
        ctx.translate(W / 2, H / 2);
        ctx.rotate(-d.angle);
        ctx.scale(scale, scale);
        ctx.drawImage(video, -d.cx, -d.cy);
        ctx.restore();
      } else {
        ctx.drawImage(video, crop.sx, crop.sy, cropSw, cropSh, 0, 0, W, H);
      }
      px = ctx.getImageData(0, 0, W, H).data;
    }
    // Temporal denoise: accumulate FP_BURST consecutive crops and
    // hash their pixel average — sensor grain is per-frame noise, so
    // it cancels while the held-still card does not.
    if (!live.burst || live.burst.w !== W || live.burst.h !== H || live.burst.tracked !== tracked) {
      // Reuse the accumulation buffer across bursts when the frame
      // size is unchanged: it holds W*H*4 floats, so reallocating it
      // every burst is pure overhead. fill(0) restores the exact
      // all-zero state a fresh Float32Array starts in.
      if (!live.burstSum || live.burstSum.length !== px.length) {
        live.burstSum = new Float32Array(px.length);
      } else {
        live.burstSum.fill(0);
      }
      live.burst = { sum: live.burstSum, n: 0, wSum: 0, w: W, h: H, tracked };
    }
    // The burst object is held in a local for the rest of the
    // frame: the old code re-read live.burst for the sum, the
    // frame count (increment and test) and the reciprocal below —
    // four property accesses in all, on a value nothing changes
    // during this synchronous frame handling (the only writes are
    // the creation above and the reset to null after averaging,
    // both kept on live.burst itself), so the local holds exactly
    // the object each repeated read returned.
    const burst = live.burst;
    const sum = burst.sum;
    // Only the R, G and B bytes are accumulated: the hash pipeline
    // never reads the alpha byte (fillGray in fingerprint.js uses
    // only the first three channels of each pixel), so adding —
    // and below, averaging — every fourth byte was a quarter of
    // these full-frame loops spent on values nothing consumes.
    // The buffers keep their RGBA layout; the alpha slots are
    // simply never written and stay 0. px.length is W*H*4, always
    // a multiple of 4, so j+2 is always in bounds.
    // v40: weighted by frame quality (fpFrameQuality) so the
    // best picture in the burst carries the hash.
    const frameW = fpFrameQuality(px, W, H);
    for (let j = 0; j < px.length; j += 4) {
      sum[j] += px[j] * frameW; sum[j + 1] += px[j + 1] * frameW; sum[j + 2] += px[j + 2] * frameW;
    }
    burst.wSum += frameW;
    burst.n++;
    if (burst.n < FP_BURST) { live.busy = false; return; }
    // Same reuse for the averaged-pixel buffer: every R, G and B
    // element is overwritten by the loop below before use (the
    // alpha slots are never written and never read — see the
    // accumulation loop above), and hashCardImage reads it
    // synchronously without retaining it.
    if (!live.avgBuf || live.avgBuf.length !== sum.length) {
      live.avgBuf = new Uint8ClampedArray(sum.length);
    }
    const avg = live.avgBuf;
    // Multiply by one reciprocal instead of dividing per element:
    // this loop runs over every byte of the crop once per burst,
    // and a division is several times the cost of a multiplication.
    // v40: the divisor is the burst's total quality weight, not
    // the frame count — equal-quality frames weight equally and
    // the average is the old plain average.
    const invN = 1 / Math.max(0.05, burst.wSum);
    for (let j = 0; j < sum.length; j += 4) {
      avg[j] = sum[j] * invN;
      avg[j + 1] = sum[j + 1] * invN;
      avg[j + 2] = sum[j + 2] * invN;
    }
    live.burst = null;
    const h = window.Fingerprint.hashCardImage(avg, W, H);
    let res = fpSearch(h.hi, h.lo, 10);
    if (tryFlip) {
      // 180° rotation of the averaged crop = reversed pixel order.
      if (!live.flipBuf || live.flipBuf.length !== avg.length) {
        live.flipBuf = new Uint8ClampedArray(avg.length);
      }
      const fb = live.flipBuf, nPx = W * H;
      for (let i = 0; i < nPx; i++) {
        const s4 = i * 4, d4 = (nPx - 1 - i) * 4;
        fb[d4] = avg[s4]; fb[d4 + 1] = avg[s4 + 1]; fb[d4 + 2] = avg[s4 + 2];
      }
      const fh = window.Fingerprint.hashCardImage(fb, W, H);
      const fres = fpSearch(fh.hi, fh.lo, 10);
      const bestD = res.top[0] ? res.top[0].d : 999;
      const fBestD = fres.top[0] ? fres.top[0].d : 999;
      if (fBestD < bestD) res = fres;
    }
    handleLiveSample(res);
  } catch (e) { /* one bad frame must never kill the loop */ }
  live.busy = false;
}

// One denoised sample: refresh the candidate picks through the
// held-result step (v39, fpHoldStep). The held card stays pinned
// as top result through burst-to-burst flicker; a challenger must
// prove itself over multiple bursts before it can switch the top
// result, and presentation needs 4 held wins with a unique best —
// a single frame's fluke can neither present nor replace the card.
function handleLiveSample(res, aiMode) {
  const meta = live.pack.meta;
  const resTop = res.top;
  const best = resTop[0] || null;
  const bestI = best ? best.i : -1;
  const bestD = best ? best.d : 0;
  const bestMeta = best ? meta[bestI] : null;
  const bestId = best ? bestMeta.id : '';
  let suppressId = live.suppressId;
  if (suppressId) {
    const step = fpSuppressStep(suppressId, live.suppressMissN, bestId, bestD);
    live.suppressId = step.suppressId; live.suppressMissN = step.missN;
    suppressId = step.suppressId;
  }
  if (best && bestD <= FP_WEAK_D && bestId === suppressId) {
    live.hold = null;
    live.candidates = [];
    live.tieCount = 0; live.tieD = 0;
    paintFpCandidates('live');
    liveSetStatus('Move the card away to scan the next one.');
    return;
  }
  const top = resTop.map((t) => ({ id: meta[t.i].id, i: t.i, d: t.d,
                                   name: meta[t.i].name }));
  // Name-level uniqueness (v43): a tied group that is all one card
  // name is a name win, not an ambiguity. Whole-pack tieCount must
  // fit inside the tied rows we can see, else an unseen name could
  // be in the tie and it stays ambiguous.
  let nameUnique = false, margin = 99;
  if (best) {
    const tied = top.filter((t) => t.d === bestD);
    nameUnique = res.tieCount === 1 ||
      (tied.length >= res.tieCount &&
       tied.every((t) => t.name === bestMeta.name));
    const second = top.find((t) => t.name !== bestMeta.name);
    margin = second ? second.d - bestD : 99;
  }
  const usableBest = best && bestD <= FP_WEAK_D
    ? { id: bestId, i: bestI, d: bestD, name: bestMeta.name,
        unique: res.tieCount === 1, nameUnique, margin }
    : null;
  // AI entry gate (v43): degraded AI warps return random names at
  // d 12-16, so pinning needs d<=14 AND margin>=2 over the second
  // distinct name (exam tuning in the v43 ship notes). v40 keeps
  // its first-decent-result entry; both share name-level takeover
  // and expiry inside fpHoldStep.
  const step = fpHoldStep(live.hold, usableBest, top, aiMode
    ? { now: performance.now(), pinMaxD: 14, pinMargin: 2 }
    : { now: performance.now() });
  live.hold = step.hold;
  live.candidates = mergeOcrCandidates(step.display.slice(0, 5));
  // Tie line only when the displayed top IS the raw tied best —
  // a pinned held card above a tied challenger is not itself tied.
  const topIsRawBest = !!(usableBest && live.hold &&
    live.hold.name === bestMeta.name && !usableBest.unique);
  live.tieCount = topIsRawBest ? res.tieCount : 0;
  live.tieD = topIsRawBest ? bestD : 0;
  paintFpCandidates('live');
  if (aiMode) {
    const dbg = res.debug || {};
    renderAiDebug('AI debug · ' + APP_VERSION + ' · top ' +
      (best ? bestMeta.name + ' d=' + bestD : 'none') +
      ' · ties ' + res.tieCount + ' · margin ' + margin +
      ' · quality ' + (dbg.quality != null ? dbg.quality.toFixed(2) : '?') +
      ' · sharp ' + (dbg.sharpFactor != null ? dbg.sharpFactor.toFixed(2) : '?') +
      ' · glare ' + (dbg.glareShare != null ? Math.round(dbg.glareShare * 100) + '%' : '?') +
      (dbg.flipped ? ' · flipped' : '') +
      ' · hold ' + (live.hold ? live.hold.name : '—'));
  }
  // Words first (v46, AI mode only): OCR fires on the first
  // stable sample of this presentation, whatever the fingerprint
  // distance — no waiting for weakness. Once per presentation
  // (attempted flag, cleared by ocrReset on swap/reset), reads
  // throttled >=2 s apart. Weakness tracking stays only for the
  // ~10 s "can't identify" escalation.
  let escalate = false;
  let wordsPending = false;
  if (aiMode) {
    ocrRescue.lastHashes = res.hashes || ocrRescue.lastHashes;
    // v54 (7): retain the flipped + exact-inset hashes for the
    // POOLGATE4 pool gate (keep-last-good, like lastHashes).
    if (res.flipHash) ocrRescue.lastFlipHash = res.flipHash;
    if (res.exactHash) ocrRescue.lastExactHash = res.exactHash;
    ocrRescue.lastTopNames = top.slice(0, 5).map((t) => t.name);
    ocrRescue.lastTopIdx = top.slice(0, 5).map((t) => ({ i: t.i, d: t.d }));
    ocrRescue.lastGlobalD = best ? bestD : 99;
    const weak = !usableBest || bestD > FP_STRONG_D || !live.hold;
    const nowMs = performance.now();
    if (weak) {
      if (!ocrRescue.weakSince) ocrRescue.weakSince = nowMs;
      ocrRescue.weakStreak++;
    } else {
      ocrRescue.weakSince = 0; ocrRescue.weakStreak = 0;
    }
    if (res.warpSource && !ocrRescue.attempted && !ocrRescue.busy &&
        !ocrRescue.failed && nowMs - ocrRescue.lastTry >= 2000) {
      ocrAttempt(res.warpSource);
    }
    wordsPending = ocrRescue.busy && !!ocrRescue.pendingSince &&
      nowMs - ocrRescue.pendingSince < 5000;
    // v54 (5): an empty-pool read escalates at read completion;
    // the shipped 10 s weak timer stays as the OCR-failed backstop.
    escalate = (ocrRescue.emptyPool || (weak && ocrRescue.weakSince &&
      nowMs - ocrRescue.weakSince >= 10000)) && !ocrRescue.result;
  }
  // Words genuinely first: while the first read of this
  // presentation is in flight (cap ~3 s in wordsPending), the
  // art-only presentation waits. fpHoldStep re-offers present on
  // the next agreeing sample, so nothing is lost by waiting.
  if (step.present && live.hold && !wordsPending) {
    const entry = { i: live.hold.i, d: live.hold.d };
    live.hold = null;
    presentFpMatch(entry, 'live');
    return;
  }
  if (live.hold && live.candidates.length) {
    const heldMeta = meta[live.hold.i];
    if (usableBest && !usableBest.unique &&
        bestMeta.name === live.hold.name) {
      liveSetStatus(bestD <= FP_STRONG_D
        ? 'Close match — tap your printing below.'
        : 'Weak match — tap your printing below, or move closer.');
    } else {
      liveSetStatus('Seeing ' + heldMeta.name + ' — hold steady…');
    }
  } else if (usableBest && live.candidates.length) {
    liveSetStatus('Checking ' + bestMeta.name + ' — hold steady…');
  } else {
    liveSetStatus('Looking… hold one card up, flat and out of glare — the box will find it.');
  }
  if (wordsPending) {
    liveSetStatus('Reading card text…');
  } else if (escalate) {
    liveSetStatus('Can\'t identify yet — move closer / reduce glare.');
  }
}

/* ----- candidate picks + the in-panel presentation (both sources) ----- */

function paintFpCandidates(source) {
  // Reuse the cached wrap elements: #live-candidates and
  // #photo-candidates are static in index.html and never recreated,
  // so re-querying the DOM on every paint — including once per
  // completed burst from handleLiveSample — is pure overhead. A
  // null result is not cached, so a missing element is retried on
  // the next paint exactly as the per-paint query behaved. This
  // mirrors the #live-status / #live-video caches above.
  // The source test is evaluated once here and reused for the
  // wrap, list and tie-state selections below: the old code ran
  // source === 'live' four times per paint (once per completed
  // burst from handleLiveSample, and once per photo). source is
  // a plain string argument nothing mutates during this
  // synchronous paint, so the local holds exactly the result
  // each test re-derived. The remaining source uses below —
  // fpCheckOpen[source], fpCandidatesSig[source], and the click
  // handlers' source argument — are key lookups / passes of the
  // argument itself, not tests, and are untouched.
  const isLive = source === 'live';
  let wrap;
  if (isLive) {
    if (!live.candidatesEl) live.candidatesEl = $('#live-candidates');
    wrap = live.candidatesEl;
  } else {
    if (!photoCandidatesEl) photoCandidatesEl = $('#photo-candidates');
    wrap = photoCandidatesEl;
  }
  if (!wrap) return;
  const list = isLive ? live.candidates : photoCandidates;
  // The list's length is read once here and reused for the
  // empty-list test, the per-entry precompute loop bound, and
  // the fine-print gate below: the old code re-read list.length
  // at all three sites — and once per precompute iteration — on
  // every paint. Nothing in this synchronous paint mutates the
  // candidate list (the click handlers registered below run
  // later and only read it), so the local holds exactly what
  // each repeated read returned.
  const listLen = list.length;
  // Empty-list fast path: with no candidates the rest of this
  // function can only clear the wrap (the row loop, tie line and
  // fine-print box all require a non-empty list), and handleLiveSample
  // paints exactly that state on every burst while no card — or a
  // suppressed card — is in the frame. If the wrap is already empty,
  // the innerHTML clear below is a DOM mutation that changes
  // nothing, so skip it. A non-empty wrap still falls through and
  // is cleared exactly as before.
  if (!listLen && !wrap.childNodes.length) return;
  const meta = live.pack ? live.pack.meta : [];
  // Identical-paint fast path: handleLiveSample repaints on every
  // completed burst, and while the same card is held in the frame
  // the candidate list is the same entries at the same distances
  // burst after burst — rebuilding it each time recreates every
  // row button and its <img> for an identical result. Everything
  // this paint can output is a function of the entries (i, d), the
  // source's tie state, whether the fine-print check is open, and
  // each entry's cached rarity (the only part of a cached
  // Scryfall record the rows or the open check read — both the
  // rarity word and the symbol colour derive from it), so a
  // signature of exactly those inputs identifies the output. If it matches the
  // last paint for this source and the wrap still holds that
  // paint, skip the rebuild. The childNodes check keeps an
  // externally emptied wrap from being skipped, and a missing
  // meta entry contributes the same empty rarity slot the row
  // loop skips over.
  // The source's tie state is read once here and reused below:
  // the signature needs both values, and the fine-print close
  // check at the end of the paint needs the count again — the
  // old code re-read both through fpCandidatesClose(source),
  // which also re-derived the candidate list this paint already
  // holds. Nothing in this synchronous paint mutates the tie
  // state, so the reused values are exactly what that call read.
  const paintTieN = isLive ? live.tieCount : photoTieCount;
  const paintTieD = isLive ? live.tieD : photoTieD;
  // The source's fine-print check-open flag is read once here and
  // reused for the box branch below: the old code indexed
  // fpCheckOpen[source] again there on every rebuild paint.
  // Nothing in this synchronous paint mutates fpCheckOpen (its
  // only writers here are the box's click handler, which runs
  // after the paint, and the photo path's reset in onPhotoFile),
  // so the local holds exactly what each repeated read returned.
  // The click handler's own write still goes through
  // fpCheckOpen[source] itself, untouched.
  const checkOpen = fpCheckOpen[source];
  let paintSig = paintTieN + ':' + paintTieD +
    '|' + (checkOpen ? '1' : '0');
  // The cached card for each entry is looked up once here and
  // reused by the row build (and the open fine-print check) below
  // in this same synchronous paint: the old code re-ran
  // fpCachedCard for every entry two more times in those loops.
  // Nothing between the lookups mutates fpCardCache (no await in
  // this function), so the reused values are exactly the ones the
  // repeated lookups returned.
  const cachedByEntry = [];
  // The pack-meta record for each entry is likewise looked up
  // once here and reused by the per-entry precompute, the row
  // build, and the open fine-print check below in this same
  // synchronous paint: the old code re-indexed meta[entry.i] in
  // each of those loops (four lookups per entry per paint).
  // Nothing between the lookups mutates the pack meta (no await
  // in this function), so the reused records are exactly the
  // ones the repeated lookups returned.
  const metaByEntry = [];
  // The entry's distance is likewise stored here and reused by
  // the row build and the best-entry distance below in this same
  // synchronous paint: the old code re-read entry.d in the row
  // build for every entry and again for the best entry (three
  // reads of the first entry's distance per rebuild paint).
  // Nothing in this paint mutates the entries, so the stored
  // values are exactly what each repeated read returned.
  const distByEntry = [];
  for (const entry of list) {
    // The entry's index is read once here and reused for the
    // signature string below: the old code re-read entry.i there
    // on every paint (including every identical-paint check, which
    // runs per completed burst). Entries are plain { i, d } objects
    // from fpSearch and nothing in this synchronous paint mutates
    // them, so the local holds exactly what each read returned.
    const entryI = entry.i;
    const entryD = entry.d;
    const mm = meta[entryI];
    const cc = mm ? fpCachedCard(mm.id) : null;
    cachedByEntry.push(cc);
    metaByEntry.push(mm);
    distByEntry.push(entryD);
    paintSig += '|' + entryI + ':' + entryD + (entry.ocr ? 'o' : '') + (entry.art ? 'a' : '') + ':' + (cc ? String(cc.rarity || '') : '');
  }
  if (paintSig === fpCandidatesSig[source] && wrap.childNodes.length) return;
  // The set code's upper-case form and the rarity word for each
  // entry are computed once here (after the identical-paint early
  // return, so a skipped paint pays nothing for them) and reused
  // below: the row build uses both for every entry, and the open
  // fine-print check uses both again for the same entries, so the
  // old code built each of them twice per entry on a check-open
  // paint (a String(...).toUpperCase() build and a fpRarityWord
  // call — a property read plus a capitalisation slice/concat —
  // apiece). Both are pure functions of inputs nothing mutates
  // during this synchronous paint (meta[entry.i].set and the
  // cached card's rarity; fpRarityWord only reads card.rarity),
  // so the reused values are exactly what the repeated
  // computations returned.
  // (No setUpperByEntry array: since the escaped forms below were
  // precomputed, nothing reads the raw set-upper values back — the
  // row build and the check both use escSetByEntry — so storing
  // them was a dead allocation and push per entry per rebuild
  // paint. The setUpper local still feeds esc() in the same
  // iteration, exactly as before.)
  const rarityByEntry = [];
  // The escaped forms of the set code, collector number and rarity
  // word are likewise built once per entry here and reused below:
  // the row build escapes all three for every entry, and the open
  // fine-print check escapes the same three again for the same
  // entries, so the old code ran up to three redundant esc scans
  // per entry on a check-open paint. esc is a pure function of its
  // input, and nothing between this point and either use site
  // mutates the meta or the cached cards during this synchronous
  // paint, so the reused strings are exactly what the repeated
  // esc calls returned. (The check list's symbol-colour string is
  // escaped only there, so it is not precomputed.)
  // All four per-entry arrays are filled in this ONE pass: the
  // escaped forms are pure functions of the set/rarity values
  // computed in the same iteration (and of mm / the cached card,
  // which nothing mutates during this synchronous paint), so
  // walking the list a second time — re-reading meta[list[idx].i]
  // for every entry — to build them was pure repeated work.
  const escSetByEntry = [];
  const escCnByEntry = [];
  const escRarityByEntry = [];
  for (let entryIdx = 0; entryIdx < listLen; entryIdx++) {
    const mm = metaByEntry[entryIdx];
    const cc = cachedByEntry[entryIdx];
    const setUpper = mm ? String(mm.set).toUpperCase() : '';
    const rarity = cc ? fpRarityWord(cc) : '';
    rarityByEntry.push(rarity);
    escSetByEntry.push(mm ? esc(setUpper) : '');
    escCnByEntry.push(mm ? esc(mm.cn) : '');
    escRarityByEntry.push(cc ? esc(rarity) : '');
  }
  wrap.innerHTML = '';
  list.forEach((entry, entryIdx) => {
    const m = metaByEntry[entryIdx];
    if (!m) return;
    const cached = cachedByEntry[entryIdx];
    // The entry's distance comes from the per-entry array the
    // signature loop filled above (which read entry.d once for
    // the signature): the row build previously re-read entry.d
    // here — a second read per row on every rebuild paint — even
    // though it only needs the value for the strength word and
    // the distance text below. The click handler still closes
    // over the entry itself, untouched.
    const entryD = distByEntry[entryIdx];
    // The row's language badge is built once here: the old code
    // read m.lang up to three times in the template below (the
    // truthiness test, the 'en' test, and the upper-case build).
    // m is a pack-meta record nothing mutates during this
    // synchronous row build, so the local holds exactly what each
    // repeated read returned, and the badge string is identical.
    const mLang = m.lang;
    const langBadge = mLang && mLang !== 'en' ? ' · ' + esc(String(mLang).toUpperCase()) : '';
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'search-hit';
    // No esc() around the image URI: fpImageUri's output is the
    // fixed 'https://cards.scryfall.io/normal/front/' prefix, two
    // '/' separators, '.jpg', and the pack id — and every id in the
    // shipped pack is a Scryfall UUID (hex digits and dashes only,
    // verified over all 120,045 entries), so the string can never
    // contain a character esc() escapes and esc() always returned
    // it unchanged. This mirrors the esc(col) drop in the check
    // list below.
    b.innerHTML = '<img src="' + fpImageUri(m.id) + '" alt="" onerror="this.style.display=\'none\'">' +
      '<span><span class="hit-name">' + esc(m.name) + '</span>' +
      '<span class="hit-sub" style="display:block">' + escSetByEntry[entryIdx] + ' · #' + escCnByEntry[entryIdx] +
      langBadge +
      (cached ? ' · ' + escRarityByEntry[entryIdx] : '') +
      (entry.ocr ? ' · Read from card text' : '') +
      (entry.art ? ' · Art match' : '') +
      ' · ' + fpStrengthWord(entryD) + ' match · distance ' + entryD + '</span></span>';
    b.addEventListener('click', () => presentFpMatch(entry, source));
    wrap.appendChild(b);
  });
  const bestEntry = list[0];
  // The best entry's distance is taken once here — from the
  // per-entry array the signature loop filled, so this paint
  // does not read the entry's distance a third time — and reused
  // for the tie line and the fine-print gate below (the two
  // sites the 2026-12-09 read-once local already merged). The
  // ternary keeps the empty-list case from reading a distance
  // at all, as before.
  const bestEntryD = bestEntry ? distByEntry[0] : 0;
  // The tie line is built from the tie state already read once
  // above (paintTieN / paintTieD) instead of calling fpTieLine,
  // which re-read both values through the source ternaries again
  // for the same paint. This synchronous paint does not mutate
  // the tie state, so the inlined test below is fpTieLine's body
  // verbatim over the identical values (fpTieLine itself stays
  // for renderFpPresent, which has no such locals).
  const tie = bestEntry
    ? ((!paintTieN || paintTieN < 2 || paintTieD !== bestEntryD)
        ? '' : paintTieN + ' printings tie at distance ' + paintTieD + ' — pick the one that matches')
    : '';
  if (tie) {
    const note = document.createElement('div');
    note.className = 'muted small';
    note.textContent = tie;
    wrap.appendChild(note);
  }
  // Fine-print check step (v29): on a tie or a merely-close match,
  // offer the explicit number-and-symbol check. Candidate rarities
  // load from Scryfall (by id) only when the member opens it.
  // The gate reuses bestEntry (already list[0], read for the tie
  // line above) instead of indexing list[0] again for its distance.
  if (listLen && (paintTieN >= 2 || bestEntryD > FP_STRONG_D)) {
    const box = document.createElement('div');
    box.className = 'muted small';
    box.style.marginTop = '.45rem';
    if (!checkOpen) {
      box.innerHTML = 'Look-alike printings? <button type="button" class="btn btn-ghost" data-fp-check>Check the number &amp; symbol</button>';
      box.querySelector('[data-fp-check]').addEventListener('click', async (ev) => {
        ev.target.disabled = true;
        ev.target.textContent = 'Loading details…';
        await Promise.all(list.map((e, entryIdx) => { const mm = metaByEntry[entryIdx]; return mm ? fpFetchCard(mm.id) : null; }));
        fpCheckOpen[source] = true;
        paintFpCandidates(source);
      });
    } else {
      let html = '<strong>Number &amp; symbol check:</strong> compare the number printed at the ' +
        'bottom-left of your card, and the colour of the set symbol beside its type line, ' +
        'with each printing:<br>';
      list.forEach((e, entryIdx) => {
        const mm = metaByEntry[entryIdx];
        if (!mm) return;
        const card = cachedByEntry[entryIdx];
        const rar = rarityByEntry[entryIdx];
        // The symbol colour is looked up once here: the old code
        // indexed FP_RARITY_COLOUR[card.rarity] twice for the same
        // entry (test + value) and then ran esc() over the result,
        // even though col is '' or ' · symbol is ' plus one of the
        // map's four fixed values (orange/gold/silver/black) — none
        // of which contains a character esc() escapes, so esc(col)
        // always returned col unchanged.
        const colour = card ? FP_RARITY_COLOUR[card.rarity] : undefined;
        const col = colour ? ' · symbol is ' + colour : '';
        html += '· ' + escSetByEntry[entryIdx] + ' #' + escCnByEntry[entryIdx] +
          (rar ? ' · ' + escRarityByEntry[entryIdx] + col : ' · (details unavailable)') + '<br>';
      });
      html += 'Tap the printing whose number and symbol colour match your card.';
      box.innerHTML = html;
    }
    wrap.appendChild(box);
  }
  fpCandidatesSig[source] = paintSig;
}

// v42 language picker: a presented printing may be a language
// version that is NOT in the fingerprint pack (e.g. Japanese FIN —
// the pack holds the English printing whose art matched). Such a
// presentation carries its own meta record (from Scryfall) instead
// of a pack index; filing, rendering and the same-name list all
// read through fpPresentMeta so the chosen language is what files.
function fpPresentMeta(present) {
  return present.meta || live.pack.meta[present.i];
}
function fpMetaFromCard(card) {
  return { id: card.id, name: card.name, set: card.set,
    cn: card.collector_number, lang: card.lang || 'en',
    printed_name: card.printed_name || null };
}
async function presentFpMatch(entry, source, metaOverride, cardOverride, keepSel) {
  // The entry's index is read once here and reused for the
  // presentation record and the Scryfall callback's identity
  // check below: the old code re-read entry.i at all three sites
  // per presentation. Candidate entries are plain { i, d }
  // objects built by fpSearch (or the live handler's literal)
  // and are never mutated anywhere in the tree (grepped: no
  // assignment to an entry's i/d exists in app.js), so the local
  // holds exactly what each repeated read returned, including
  // in the callback, which runs after the fetch.
  const entryI = entry.i;
  const m = metaOverride || live.pack.meta[entryI];
  // The presented printing's id is read once here and reused for
  // the suppression assignment below and the Scryfall fetch at the
  // end: the old code re-read m.id at both sites per presentation.
  // m is a pack-meta record — the pack is loaded once and its meta
  // is never written anywhere in the tree — so the local holds
  // exactly what each repeated read returned, including the fetch
  // after the binder-load await below.
  const mId = m.id;
  // v38: re-tapping the same printing in the candidate picks after
  // filing it must not mint a fresh unfiled presentation — that
  // snapshot the post-filing owned count and warned about the copy
  // just filed. Carry the filed state (and pre-filing snapshot) over.
  const prevPresent = fpPresent;
  const carryFiled = !!(prevPresent && prevPresent.filed && prevPresent.i === entryI &&
    fpPresentMeta(prevPresent).id === m.id);
  fpPresent = { source, i: entryI, d: entry.d,
    meta: metaOverride || null,
    filed: carryFiled,
    card: cardOverride || (carryFiled ? prevPresent.card : null),
    sel: keepSel || (carryFiled ? prevPresent.sel : null),
    ownedBefore: carryFiled ? prevPresent.ownedBefore : null };
  if (source === 'live') {
    // v35 found feedback: short buzz + flash, big-card screen.
    try { if (navigator.vibrate) navigator.vibrate(60); } catch (e) {}
    liveSetStatus('Found it ✓');
  }
  // From the camera, a presented printing is suppressed until it
  // leaves the frame — filed or dismissed alike.
  if (source === 'live') { live.suppressId = mId; live.suppressMissN = 0; live.hold = null; }
  if (!state.binders.length) { try { await loadMyBinders(); } catch (e) { /* the panel explains instead */ } }
  renderFpPresent();
  // v29: fetch the presented printing's full Scryfall record (by id)
  // so the panel can offer its REAL finishes with per-finish prices
  // and state the number-and-symbol check for this exact printing.
  // The match itself was made on-device; this only decorates the
  // presentation, and filing never waits on it.
  fpFetchCard(mId).then(card => {
    if (!card) return;
    // The presentation record is held in a local for the rest of
    // this callback: the old code re-read the fpPresent global for
    // the identity/source/filed guard and again for the sel and
    // card assignments below. This segment is fully synchronous
    // with no await, and nothing in it reassigns fpPresent (its
    // reassignments live in presentFpMatch's creation above and
    // dismissFpPresent, neither of which can run mid-callback),
    // so the local is exactly the record each repeated read
    // returned, and the assignments through it land on that same
    // record. The card test stays first, so a missing card still
    // returns before the record is read at all, as before.
    const present = fpPresent;
    if (!present || present.i !== entryI ||
        present.source !== source || present.filed) return;
    // Preserve whatever the member already picked while it loaded.
    const wrap0 = fpPresentWrap();
    if (wrap0) {
      const f = wrap0.querySelector('[data-fp-finish]');
      const q = wrap0.querySelector('[data-fp-qty]');
      const b = wrap0.querySelector('[data-fp-binder]');
      present.sel = {
        finish: f ? f.value : null,
        qty: q ? q.value : null,
        binder: b ? b.value : null
      };
    }
    present.card = card;
    renderFpPresent();
  });
}

function fpPresentElFor(source) {
  // Reuse the cached wrap elements: #live-present and #photo-present
  // are static in index.html and never recreated, so re-querying the
  // DOM on every presentation lookup — renderFpPresent calls this
  // per render, presentFpMatch's card callback and fileFpMatch call
  // it again, and dismissFpPresent queried once more — is pure
  // overhead. A null result is not cached, so a missing element is
  // retried on the next lookup exactly as the per-call query behaved.
  // This mirrors the #live-candidates / #photo-candidates caches in
  // paintFpCandidates above.
  if (source === 'live') {
    if (!live.presentEl) live.presentEl = $('#live-present');
    return live.presentEl;
  }
  if (!photoPresentEl) photoPresentEl = $('#photo-present');
  return photoPresentEl;
}

function fpPresentWrap() {
  // The presentation record is read once here and reused for the
  // presence test and its source: the old code re-read the
  // fpPresent global for the source on every lookup with a
  // presentation up (per render, in presentFpMatch's card
  // callback, and per filing). This function is synchronous and
  // nothing between the read and the source lookup reassigns
  // fpPresent, so the local holds exactly the record each
  // repeated read returned. This mirrors the presentation-record
  // locals in renderFpPresent and presentFpMatch's callback.
  const present = fpPresent;
  if (!present) return null;
  return fpPresentElFor(present.source);
}


/* Same-name printing picker (v39, Jakson: "once I find the card,
   there should be a button where I can look at all the cards with
   the same name so that I can choose like the number if the
   scanner ends up being wrong with the exact number"). The list
   comes from the on-device pack meta — every printing, every
   language, art-series variants included, instant and offline —
   and is enriched in the background from Scryfall (the source the
   panel already uses for finishes/prices) with set name, rarity
   and finishes when the network answers. Tapping a printing
   replaces the found card through the exact candidate-tap flow. */
const fpSameCache = {};   // name -> { id: scryfallCard } | 'loading' | 'err'
function fpSameNamePrintings(meta, name, currentI) {
  const rows = [];
  for (let i = 0; i < meta.length; i++) {
    if (meta[i].name === name) rows.push(i);
  }
  const cnNum = (cn) => {
    const n = parseInt(String(cn), 10);
    return Number.isNaN(n) ? 1e9 : n;
  };
  rows.sort((a, b) => {
    if (a === currentI) return -1;
    if (b === currentI) return 1;
    const ma = meta[a], mb = meta[b];
    const la = ma.lang === 'en' ? 0 : 1, lb = mb.lang === 'en' ? 0 : 1;
    if (la !== lb) return la - lb;
    if (ma.set !== mb.set) return ma.set < mb.set ? -1 : 1;
    const d = cnNum(ma.cn) - cnNum(mb.cn);
    if (d) return d;
    return String(ma.cn) < String(mb.cn) ? -1 : 1;
  });
  return rows;
}
async function fpFetchSameName(name) {
  if (fpSameCache[name]) return fpSameCache[name] === 'err' ? null : fpSameCache[name];
  fpSameCache[name] = 'loading';
  try {
    const byId = {};
    let url = 'https://api.scryfall.com/cards/search?unique=prints' +
      '&include_multilingual=true&include_variations=true&q=' +
      encodeURIComponent('!"' + name + '"');
    for (let page = 0; page < 8 && url; page++) {
      const r = await fetch(url, { headers: { 'Accept': 'application/json' } });
      if (!r.ok) throw new Error('Scryfall ' + r.status);
      const json = await r.json();
      for (const c of json.data || []) byId[c.id] = c;
      url = json.has_more ? json.next_page : null;
    }
    fpSameCache[name] = byId;
    return byId;
  } catch (e) {
    fpSameCache[name] = 'err';
    return null;
  }
}
let fpPackIdSet = null;
function renderFpSameList(wrap, present, m) {
  const box = wrap.querySelector('[data-fp-same-list]');
  if (!box) return;
  const meta = live.pack.meta;
  const all = fpSameNamePrintings(meta, m.name, present.i);
  const enrich = fpSameCache[m.name];
  const byId = enrich && enrich !== 'loading' && enrich !== 'err' ? enrich : null;
  // v42: language versions that are not in the pack at all (Japanese
  // FIN etc.) arrive via the multilingual Scryfall fetch — merge
  // them in as tappable rows instead of only enriching pack rows.
  if (!fpPackIdSet) fpPackIdSet = new Set(meta.map((mm) => mm.id));
  const extra = byId ? Object.values(byId)
    .filter((c) => !fpPackIdSet.has(c.id))
    .sort((a, b) => (a.set < b.set ? -1 : a.set > b.set ? 1 :
      String(a.collector_number) < String(b.collector_number) ? -1 : 1)) : [];
  box.innerHTML =
    '<div class="muted small" style="margin:.5rem 0 .35rem">All ' + (all.length + extra.length) +
      ' printings of ' + esc(m.name) + ' — tap the one whose set &amp; number match your card.' +
      (byId ? '' : ' Loading set names &amp; rarity…') + '</div>' +
    '<input type="search" data-fp-same-filter placeholder="Filter by set, number, language…" ' +
      'style="width:100%;box-sizing:border-box;padding:.55rem;border-radius:9px;margin-bottom:.45rem">' +
    '<div class="fp-same-rows" data-fp-same-rows></div>' +
    '<button type="button" class="btn btn-ghost" data-fp-same-more hidden>Show more printings</button>';
  const rowsEl = box.querySelector('[data-fp-same-rows]');
  const moreBtn = box.querySelector('[data-fp-same-more]');
  const filterEl = box.querySelector('[data-fp-same-filter]');
  let shown = 120;
  const paint = () => {
    const q = filterEl.value.trim().toLowerCase();
    const rows = q ? all.filter((i) => {
      const mm = meta[i];
      const c = byId ? byId[mm.id] : null;
      return (mm.set + ' #' + mm.cn + ' ' + (mm.lang || '') + ' ' +
        (c ? (c.set_name || '') + ' ' + (c.rarity || '') : '')).toLowerCase().includes(q);
    }) : all;
    rowsEl.innerHTML = '';
    for (const i of rows.slice(0, shown)) {
      const mm = meta[i];
      const c = byId ? byId[mm.id] : null;
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'search-hit fp-same-row';
      const langBadge = mm.lang && mm.lang !== 'en'
        ? ' · ' + esc(langFullName(mm.lang)) : '';
      const finishes = c && Array.isArray(c.finishes) && c.finishes.length
        ? ' · ' + esc(c.finishes.join('/')) : '';
      b.innerHTML = '<img src="' + fpImageUri(mm.id) + '" alt="" loading="lazy" onerror="this.style.display=\'none\'">' +
        '<span><span class="hit-name">' + esc(String(mm.set).toUpperCase()) + ' · #' + esc(mm.cn) +
          langBadge + (i === present.i ? ' · scanner pick' : '') + '</span>' +
        '<span class="hit-sub" style="display:block">' +
          (c ? esc(c.set_name || '') + (c.rarity ? ' · ' + esc(fpRarityWord(c)) : '') + finishes
             : 'Tap to use this printing') + '</span></span>';
      b.addEventListener('click', () => {
        presentFpMatch({ i, d: present.d }, present.source);
      });
      rowsEl.appendChild(b);
    }
    const extraRows = q ? extra.filter((c) =>
      (c.set + ' #' + c.collector_number + ' ' + (c.lang || '') + ' ' +
        langFullName(c.lang) + ' ' + (c.set_name || '')).toLowerCase().includes(q)) : extra;
    for (const c of extraRows.slice(0, Math.max(0, shown - rows.length))) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'search-hit fp-same-row';
      b.innerHTML = '<img src="' + fpImageUri(c.id) + '" alt="" loading="lazy" onerror="this.style.display=\'none\'">' +
        '<span><span class="hit-name">' + esc(String(c.set).toUpperCase()) + ' · #' +
          esc(c.collector_number) + ' · ' + esc(langFullName(c.lang)) + '</span>' +
        '<span class="hit-sub" style="display:block">' +
          esc(c.set_name || '') + (c.rarity ? ' · ' + esc(fpRarityWord(c)) : '') +
          (c.printed_name && c.lang !== 'en' ? ' · ' + esc(c.printed_name) : '') +
        '</span></span>';
      b.addEventListener('click', () => {
        presentFpMatch({ i: present.i, d: present.d }, present.source,
          fpMetaFromCard(c), c);
      });
      rowsEl.appendChild(b);
    }
    if (!rows.length && !extraRows.length) {
      rowsEl.innerHTML = '<div class="muted small">No printings match that filter.</div>';
    }
    moreBtn.hidden = rows.length + extraRows.length <= shown;
    moreBtn.textContent = 'Show more printings (' + (rows.length + extraRows.length - shown) + ' more)';
  };
  filterEl.addEventListener('input', () => { shown = 120; paint(); });
  moreBtn.addEventListener('click', () => { shown += 240; paint(); });
  paint();
  if (!byId && enrich !== 'err') {
    fpFetchSameName(m.name).then(() => {
      // Only repaint if this presentation and list are still up.
      if (fpPresent === present && box.isConnected && !box.hidden) {
        renderFpSameList(wrap, present, m);
      }
    });
  }
}


/* Language versions of one printing (v42, Jakson: Japanese Final
   Fantasy packs matched the English printing and there was no way
   to choose Japanese — and "make sure it's any language", Klingon
   included). The fingerprint pack holds ONE language per printing
   (mostly English; Klingon TRK #437 is in-pack, Japanese FIN is
   not), so the full list comes from Scryfall's multilingual search
   for this exact name + set, filtered to this collector number,
   merged with any pack rows for the same set + number. Choosing a
   language re-presents that exact Scryfall printing; filing then
   stores its id and lang. Default = the detected language. */
const fpLangCache = {}; // name|set|cn -> [card,...] | 'loading' | 'err'
async function fpFetchLanguages(m) {
  const key = m.name + '|' + m.set + '|' + m.cn;
  const hit = fpLangCache[key];
  if (hit) return hit === 'err' || hit === 'loading' ? null : hit;
  fpLangCache[key] = 'loading';
  try {
    const byLang = new Map();
    // Pack rows for the same set + number first (offline truth).
    for (const mm of live.pack.meta) {
      if (mm.set === m.set && String(mm.cn) === String(m.cn) && !byLang.has(mm.lang)) {
        byLang.set(mm.lang, { id: mm.id, name: mm.name, set: mm.set,
          collector_number: mm.cn, lang: mm.lang });
      }
    }
    let url = 'https://api.scryfall.com/cards/search?unique=prints' +
      '&include_multilingual=true&include_variations=true&q=' +
      encodeURIComponent('!"' + m.name + '" s:' + m.set);
    for (let page = 0; page < 4 && url; page++) {
      const r = await fetch(url, { headers: { 'Accept': 'application/json' } });
      if (!r.ok) throw new Error('Scryfall ' + r.status);
      const json = await r.json();
      for (const c of json.data || []) {
        if (String(c.collector_number) !== String(m.cn)) continue;
        if (!byLang.has(c.lang) || c.id === m.id) byLang.set(c.lang, c);
      }
      url = json.has_more ? json.next_page : null;
    }
    if (!byLang.has(m.lang || 'en')) {
      byLang.set(m.lang || 'en', { id: m.id, name: m.name, set: m.set,
        collector_number: m.cn, lang: m.lang || 'en' });
    }
    const cards = Array.from(byLang.values()).sort((a, b) => {
      if ((a.lang === 'en') !== (b.lang === 'en')) return a.lang === 'en' ? -1 : 1;
      return langFullName(a.lang) < langFullName(b.lang) ? -1 : 1;
    });
    fpLangCache[key] = cards;
    return cards;
  } catch (e) {
    fpLangCache[key] = 'err';
    return null;
  }
}
function fpLoadLanguages(wrap, present, m) {
  const sel = wrap.querySelector('[data-fp-lang]');
  if (!sel || present.filed) return;
  fpFetchLanguages(m).then((cards) => {
    if (!cards || fpPresent !== present || !sel.isConnected) return;
    sel.innerHTML = cards.map((c) =>
      '<option value="' + esc(c.id) + '"' + (c.id === m.id ? ' selected' : '') + '>' +
      esc(langFullName(c.lang)) + '</option>').join('');
    sel.disabled = cards.length < 2;
    sel.onchange = () => {
      const card = cards.find((c) => c.id === sel.value);
      if (!card || card.id === m.id) return;
      const keepSel = {
        finish: (wrap.querySelector('[data-fp-finish]') || {}).value || null,
        qty: (wrap.querySelector('[data-fp-qty]') || {}).value || null,
        binder: (wrap.querySelector('[data-fp-binder]') || {}).value || null,
      };
      presentFpMatch({ i: present.i, d: present.d }, present.source,
        fpMetaFromCard(card), card, keepSel);
    };
  });
}

function renderFpPresent() {
  const wrap = fpPresentWrap();
  if (!wrap || !fpPresent) return;
  // The presentation record is held in a local for the rest of
  // this render: the old code re-read the fpPresent global for
  // its index, card, selection, distance, source and filed flag
  // below. This render is fully synchronous and nothing in it
  // reassigns fpPresent (its reassignments live in
  // presentFpMatch / dismissFpPresent, and the listeners
  // registered below run later), so the local is exactly the
  // record each repeated read returned. The dismiss listener
  // deliberately still reads fpPresent.source at click time,
  // untouched.
  const present = fpPresent;
  const m = fpPresentMeta(present);
  const card = present.card || null;
  const sel = present.sel || {};
  wrap.hidden = false;
  wrap.classList.toggle('fp-big', present.source === 'live');
  // The binder list and the saved binder selection are read once
  // here and reused for the options map and the no-binder note
  // below: the old code re-read sel.binder twice per binder inside
  // the map (truthiness test + comparison) and read state.binders
  // again for the note's length test. This render is fully
  // synchronous and nothing in it reassigns state.binders or
  // mutates sel (the option builders only read them), so the
  // locals hold exactly what each repeated read returned. The
  // paintFpHint closure below deliberately still reads
  // state.binders fresh at change time, untouched.
  const binders = state.binders;
  const selBinder = sel.binder;
  // Each binder's id is likewise read once in the map below and
  // reused for the option value and the selected test: the old
  // code re-read b.id for that test whenever a saved selection
  // was set. Binders are plain records nothing mutates during
  // this synchronous render (esc only reads its argument), so
  // the local holds exactly what each repeated read returned.
  const binderOpts = binders.map((b) => {
    const bId = b.id;
    return '<option value="' + esc(bId) + '"' + ((selBinder ? bId === selBinder : b.is_main) ? ' selected' : '') + '>' + esc(b.name) + '</option>';
  }).join('');
  // v29: with the printing's Scryfall record loaded, the finish pick
  // offers its real finishes with per-finish prices; before that (or
  // if the fetch failed) the plain pair stands, exactly as before.
  // The saved finish selection is read once here and reused for
  // the options below: the old code re-read sel.finish at every
  // site (the finishOptionsHtml argument when the card record is
  // loaded, or both selected tests on the plain pair before it).
  // sel is a local snapshot (fpPresent.sel || {}) and this render
  // is fully synchronous — finishOptionsHtml only reads the value
  // passed to it — so the local holds exactly what each repeated
  // read returned.
  const selFinish = sel.finish;
  const finishOpts = card ? finishOptionsHtml(card, selFinish)
    : '<option value="nonfoil"' + (selFinish === 'nonfoil' ? ' selected' : '') + '>Non-foil</option>' +
      '<option value="foil"' + (selFinish === 'foil' ? ' selected' : '') + '>Foil</option>';
  // The tie line is computed once and reused below: it was called
  // three times per render (twice more in the template), each call
  // re-reading the tie state and rebuilding the same string. It is
  // a pure function of fpPresent.source / fpPresent.d and the tie
  // state, none of which changes during this synchronous render,
  // so the cached value is identical at every use site.
  // The presented distance is read once here and reused below:
  // the old code re-read fpPresent.d for the tie line, the check
  // gate, the strength word and the distance text — four property
  // reads of a value nothing mutates during this synchronous
  // render, so the local holds exactly what each read returned.
  const presentD = present.d;
  const tieLine = fpTieLine(present.source, presentD);
  // The set code's upper-case form and the rarity word are each
  // built twice below — once in the check line and once in the
  // header line — from the same unchanged inputs (m.set and
  // card.rarity), and this render is fully synchronous, so compute
  // each once here and reuse it at both sites instead of redoing
  // the string build and the rarity capitalisation per site.
  // The card's rarity itself is likewise read once here and
  // reused: the old code read card.rarity inside fpRarityWord for
  // the rarity word and again for the check line's symbol-colour
  // lookup. The rarity word below is fpRarityWord's body verbatim
  // over that local (capitalise the first letter, '' when there
  // is no rarity or no card), so it is exactly what the helper
  // returned for this card.
  const setUpper = String(m.set).toUpperCase();
  const cardRarity = card ? card.rarity : undefined;
  const rarityWord = cardRarity ? cardRarity.charAt(0).toUpperCase() + cardRarity.slice(1) : '';
  // The presented printing's language badge is built once here:
  // the old code read m.lang up to three times in the header line
  // below (the truthiness test, the 'en' test, and the upper-case
  // build). m is a pack-meta record nothing mutates during this
  // synchronous render, so the local holds exactly what each
  // repeated read returned, and the badge string is identical —
  // including the short-circuit cases (falsy language or 'en'
  // produce an empty badge and no esc/String work, exactly as
  // before). This is the renderFpPresent counterpart of the
  // paintFpCandidates language read-once (2026-12-07 17:10),
  // which deliberately did not touch this function's own line.
  const mLang = m.lang;
  const langBadge = mLang && mLang !== 'en' ? ' · ' + esc(langFullName(mLang)) : '';
  // The escaped forms of the set code and collector number are
  // likewise built once here and reused below: the check line and
  // the header line both escape the same two strings, so the old
  // code ran two redundant esc scans per render whenever the check
  // line was shown. esc is a pure function of its input, and
  // nothing between this point and either use site mutates m
  // during this synchronous render, so the reused strings are
  // exactly what the repeated esc calls returned.
  const escSetUpper = esc(setUpper);
  const escCn = esc(m.cn);
  // Number-and-symbol check for THIS printing (v29): stated when the
  // match needed it — a tie at this distance or a merely-close one.
  let checkLine = '';
  if (card && (tieLine || presentD > FP_STRONG_D)) {
    const col = FP_RARITY_COLOUR[cardRarity];
    checkLine = '<div class="muted small">Number &amp; symbol check: your card\'s bottom-left should read ' +
      escSetUpper + ' · #' + escCn +
      (col ? '; its set symbol is coloured ' + col + ' for ' + esc(rarityWord.toLowerCase()) + '.'
           : '; compare its set symbol with the ' + esc(card.set_name || '') + ' symbol.') + '</div>';
  }
  // (The image URI below is likewise used unescaped: see the
  // fpImageUri note in paintFpCandidates — its output can never
  // contain a character esc() escapes.)
  wrap.innerHTML =
    '<div class="pick-panel">' +
      '<div class="pick-row">' +
        '<img class="fp-art" src="' + fpImageUri(m.id) + '" alt="" onerror="this.style.display=\'none\'">' +
        '<div>' +
          '<div class="hit-name">' + esc(m.printed_name && m.lang !== 'en' ? m.printed_name : m.name) + '</div>' +
          '<div class="muted small">' + escSetUpper + ' · #' + escCn +
            langBadge +
            (card ? ' · ' + esc(rarityWord) : '') +
            ' · ' + fpStrengthWord(presentD) + ' match · distance ' + presentD + '</div>' +
          '<div class="muted small">' + (card ? 'Matched on this device · finishes &amp; prices from Scryfall' : 'On-device match — no internet used') + '</div>' +
          (tieLine
            ? '<div class="muted small">' + esc(tieLine) + '</div>' : '') +
          checkLine +
          // v40 (Jakson: "not seeing the button on the found card
          // screen showing up"): the same-name picker sat in the
          // bottom button row as a muted ghost button — under the
          // big card art, finish/qty/binder fields and hint text,
          // it was below the fold on his phone. It now sits
          // directly under the name/printing, full-width and
          // accent-outlined, visible without scrolling; the list
          // opens right beneath it. Still hidden once filed.
          (present.filed ? '' :
            '<button type="button" class="btn fp-same-btn" data-fp-same>Wrong printing? Same name — pick by number</button>') +
        '</div>' +
      '</div>' +
      '<div data-fp-same-list hidden></div>' +
      '<div class="fp-owned-banner" data-fp-owned hidden></div>' +
      '<div class="row wrap gap" style="margin-top:.6rem">' +
        '<label class="field inline"><span>Finish</span><select data-fp-finish>' +
          finishOpts +
        '</select></label>' +
        // v42: language of THIS printing (set + number) — every
        // language it exists in, filled by fpLoadLanguages.
        (present.filed ? '' :
          '<label class="field inline"><span>Language</span>' +
          '<select data-fp-lang style="max-width:100%">' +
          '<option value="' + esc(m.id) + '" selected>' +
            esc(langFullName(m.lang || 'en')) + '</option>' +
          '</select></label>') +
        '<label class="field inline"><span>Qty</span><input type="number" min="1" max="99" value="' + esc(sel.qty || '1') + '" data-fp-qty style="width:70px"></label>' +
        '<label class="field inline"><span>Binder</span><select data-fp-binder>' + binderOpts + '</select></label>' +
      '</div>' +
      (card ? '' : '<p class="muted small" style="margin:.45rem 0 0">Loading this printing\'s finishes &amp; prices…</p>') +
      '<p class="muted small" data-fp-hint style="margin:.45rem 0 0"></p>' +
      '<div class="row wrap gap" style="margin-top:.6rem">' +
        (present.filed
          ? '<span class="saved-note">Filed ✓</span>'
          : '<button type="button" class="btn btn-accent" data-fp-file>File</button>') +
        '<button type="button" class="btn btn-ghost" data-fp-dismiss>' +
          (present.source === 'live' ? '← Back to camera' : 'Dismiss') + '</button>' +
      '</div>' +
      (binders.length ? '' : '<p class="muted small">You have no binder yet — create one on the home page first.</p>') +
      '<p class="error" data-fp-error hidden></p>' +
    '</div>';
  const fileBtn = wrap.querySelector('[data-fp-file]');
  if (fileBtn) fileBtn.addEventListener('click', fileFpMatch);
  const sameBtn = wrap.querySelector('[data-fp-same]');
  if (sameBtn) sameBtn.addEventListener('click', () => {
    const box = wrap.querySelector('[data-fp-same-list]');
    if (!box) return;
    box.hidden = !box.hidden;
    sameBtn.textContent = box.hidden
      ? 'Wrong printing? Same name — pick by number' : 'Hide same-name printings';
    if (!box.hidden) renderFpSameList(wrap, present, m);
  });
  wrap.querySelector('[data-fp-dismiss]').addEventListener('click', () => dismissFpPresent(fpPresent.source));
  if (present.source === 'live') {
    // Look-alike picks ride inside the big-card screen.
    if (!live.candidatesEl) live.candidatesEl = $('#live-candidates');
    const cand = live.candidatesEl;
    if (cand && cand.parentNode !== wrap) {
      if (!live.candidatesHome) live.candidatesHome = cand.parentNode;
      const panel = wrap.querySelector('.pick-panel');
      if (panel) panel.appendChild(cand);
    }
    // Tap outside the card panel = straight back to camera.
    wrap.onclick = (e) => { if (e.target === wrap) dismissFpPresent('live'); };
  }
  // A-21 hint (v15): signpost what the chosen binder means for Spares.
  const fpBinderSel = wrap.querySelector('[data-fp-binder]');
  const fpHintEl = wrap.querySelector('[data-fp-hint]');
  const paintFpHint = () => {
    if (!fpBinderSel || !fpHintEl) return;
    // The selected binder value is read once here and reused in
    // the find callback: the old code re-read fpBinderSel.value
    // once per binder checked, on every render (paintFpHint runs
    // at the end of each render) and every binder change. Both
    // reads stay inside this closure invocation, so the binder
    // list and the selection are still read fresh at change
    // time exactly as before — only the repeated value reads
    // within one invocation are gone. The length guard keeps
    // the empty-list case from reading the value at all, exactly
    // as the old callback (which never ran) behaved, and the
    // callback only compares binder ids, so nothing between the
    // read and any comparison changes the select's value.
    const hintBinders = state.binders;
    const fpBinderSelValue = hintBinders.length ? fpBinderSel.value : null;
    const chosen = hintBinders.find((b) => b.id === fpBinderSelValue);
    fpHintEl.textContent = chosen && chosen.is_main
      ? 'Filed into your Main Collection, so it counts in Spares and the set binders.'
      : 'Only cards in your Main Collection count in Spares and the set binders.';
  };
  if (fpBinderSel) fpBinderSel.addEventListener('change', paintFpHint);
  paintFpHint();
  // Duplicate-scan guard (v31): if this exact printing in the chosen
  // finish is already in the collection, say so before filing — a
  // banner, never a block; a legitimate second copy files in the
  // same one tap. Re-paints when the finish pick changes.
  // v37: snapshot the owned quantities on this presentation before
  // filing, and never paint the banner from a post-filing count —
  // filing drops the owned cache and re-renders, so a live re-read
  // counts the copy just filed and warns about itself. Once filed,
  // "Filed ✓" replaces the warning.
  const fpOwnedEl = wrap.querySelector('[data-fp-owned]');
  const fpFinishSel = wrap.querySelector('[data-fp-finish]');
  const paintFpOwned = () => {
    if (!fpOwnedEl || !fpFinishSel) return;
    if (!present.filed && !present.ownedBefore && lookupOwnedCache) {
      present.ownedBefore = {
        foil: scanOwnedQty(m.id, 'foil'),
        nonfoil: scanOwnedQty(m.id, 'nonfoil')
      };
    }
    const qty = fpOwnedBannerQty(present, scanOwnedQty(m.id, fpFinishSel.value), fpFinishSel.value);
    if (qty > 0) {
      fpOwnedEl.textContent = 'Already in your collection — filing this adds another copy ' +
        '(you have ×' + qty + ' of this printing in ' +
        (fpFinishSel.value === 'nonfoil' ? 'non-foil' : 'foil') + ').';
      fpOwnedEl.hidden = false;
    } else {
      fpOwnedEl.hidden = true;
    }
  };
  if (fpFinishSel) fpFinishSel.addEventListener('change', paintFpOwned);
  ensureLookupOwned().then(() => {
    // Only paint if this presentation is still the one on screen.
    if (fpPresent === present) paintFpOwned();
  });
  fpLoadLanguages(wrap, present, m);
}

function dismissFpPresent(source) {
  // The presentation record is read once here and reused for the
  // presence test and its source: the old code re-read the
  // fpPresent global for the source on every dismiss with a
  // presentation up (per scan start, photo, filing follow-up, and
  // dismiss tap). This function is synchronous and nothing
  // between the read and the source lookup reassigns fpPresent
  // (the nulling below still writes the global itself), so the
  // local holds exactly the record each repeated read returned.
  // This mirrors the presentation-record local in fpPresentWrap.
  const present = fpPresent;
  if (!present || present.source !== source) return;
  fpPresent = null;
  const wrap = fpPresentElFor(source);
  if (wrap) {
    // Return candidate picks to their home before clearing.
    if (source === 'live' && live.candidatesEl && live.candidatesHome &&
        live.candidatesEl.parentNode === wrap.querySelector('.pick-panel')) {
      live.candidatesHome.appendChild(live.candidatesEl);
    }
    wrap.innerHTML = ''; wrap.hidden = true; wrap.classList.remove('fp-big');
    wrap.onclick = null;
  }
  if (source === 'live') {
    // Straight back to scanning: stream never stopped, box cleared,
    // searching state obvious. Same card stays suppressed until it
    // leaves frame; the next different card locks fresh.
    live.hold = null;
    resetTracking();
    liveSetStatus('Searching — hold the next card up.');
  }
}

// File the presented printing into the chosen binder, from local
// data only: the row carries the pack's identity (name/set/number/
// language) and the deterministic art address; prices stay null and
// the nightly refresh fills them in — filing never waits on a source.
async function fileFpMatch() {
  const wrap = fpPresentWrap();
  if (!wrap || !fpPresent || fpPresent.filed) return;
  const m = fpPresentMeta(fpPresent);
  // The presented printing's id is read once here and reused for
  // the existing-row lookup and the insert below: the old code
  // re-read m.id at all three sites per filing. m is a pack-meta
  // record — the pack is loaded once and its meta is never written
  // anywhere in the tree — and m itself is a local const, so the
  // local holds exactly what each repeated read returned, including
  // the insert's reads after the existing-row await.
  const mId = m.id;
  const errEl = wrap.querySelector('[data-fp-error]');
  const showErr = (msg) => { if (errEl) { errEl.hidden = !msg; errEl.textContent = msg || ''; } };
  const binderSel = wrap.querySelector('[data-fp-binder]');
  // The binder list and the selected binder value are read once
  // here and reused for the selection below: the old code re-read
  // state.binders for each fallback (up to three reads per filing)
  // and re-read binderSel.value inside the find callback, once per
  // binder checked. This segment is synchronous with no await, and
  // the find callbacks only compare ids, so the locals hold exactly
  // what each repeated read returned. The length guard keeps the
  // empty-list case from reading binderSel.value at all, exactly
  // as the old callback (which never ran) behaved.
  const binders = state.binders;
  const binderSelValue = binders.length ? (binderSel && binderSel.value) : null;
  const binder = binders.find((b) => b.id === binderSelValue) ||
    binders.find((b) => b.is_main) || binders[0];
  if (!binder) { showErr('You have no binder yet — create one on the home page first.'); return; }
  // The chosen binder's id is read once here and reused for the
  // existing-row lookup and the insert below: the old code re-read
  // binder.id at both sites per filing. binder is a local const
  // holding a plain binder record nothing mutates (a binder reload
  // replaces state.binders with fresh records; it never writes an
  // existing record's id), so the local holds exactly what each
  // repeated read returned, including the insert's read after the
  // existing-row await.
  const binderId = binder.id;
  const finishSel = wrap.querySelector('[data-fp-finish]');
  const qtyEl = wrap.querySelector('[data-fp-qty]');
  // v29: the select carries Scryfall finish names; binder_cards has a
  // single is_foil flag, so an etched pick files as foil (the Muse
  // app's convention). Prices stay null either way — the nightly
  // refresh prices the row from its stored finish flag.
  const finishVal = finishSel ? finishSel.value : 'nonfoil';
  const isFoil = finishVal !== 'nonfoil';
  const qty = Math.max(1, Math.min(99, Number(qtyEl && qtyEl.value) || 1));
  try {
    const { data: existing, error: exErr } = await sb.from('binder_cards')
      .select('id, quantity')
      .eq('binder_id', binderId).eq('scryfall_id', mId).eq('is_foil', isFoil)
      .maybeSingle();
    if (exErr) throw exErr;
    if (existing) {
      const { error } = await sb.from('binder_cards')
        .update({ quantity: (existing.quantity || 1) + qty }).eq('id', existing.id);
      if (error) throw error;
    } else {
      // The presented card record is read once here and reused for
      // the three fields below: the old code re-read fpPresent.card
      // twice per field (test + value) — six reads in all. The read
      // stays at this point, after the existing-row await above, and
      // the insert object is built synchronously from the local, so
      // it holds exactly the record each repeated read returned.
      const presentCard = fpPresent.card;
      const { error } = await sb.from('binder_cards').insert({
        binder_id: binderId,
        owner_id: state.user.id,
        scryfall_id: mId,
        name: m.name,
        printed_name: m.printed_name || (presentCard ? (presentCard.printed_name || null) : null),
        set_code: m.set || null,
        // v29: when the presentation fetched the printing's Scryfall
        // record (finishes/prices), its set name / rarity / type line
        // ride along; otherwise null, exactly as before.
        set_name: presentCard ? (presentCard.set_name || null) : null,
        collector_number: m.cn || null,
        lang: m.lang || 'en',
        is_foil: isFoil,
        quantity: qty,
        rarity: presentCard ? (presentCard.rarity || null) : null,
        type_line: presentCard ? (presentCard.type_line || null) : null,
        image_uri: fpImageUri(mId),
        price_usd: null,
        price_usd_foil: null,
        price_source: null,
        unit_price: null
      });
      if (error) throw error;
    }
    fpPresent.filed = true;
    lookupOwnedCache = undefined; // v16: a filing changes the Look up owned lines
    renderFpPresent();
    if (fpPresent.source === 'live') liveSetStatus('Filed ✓ — tap Back to camera for the next card.');
    else photoSetStatus('Filed ✓');
  } catch (e) {
    showErr('Filing failed: ' + (e.message || String(e)));
  }
}

/* ---------------- precon deck intake (Package v27) ----------------
   Mirror of the Muse app's Precon Deck Intake, graduated at Jakson's
   request ("Add it to spell binder", 2026-11-28). Search the bundled
   MTGJSON preconstructed-deck catalog (3,144 decks, snapshot
   2026-11-08), preview the deck's exact printings, then file the whole
   deck into the member's Main Collection with one tap on "File this
   deck" — nothing files before that tap.
   Data: precon-index.json (~360 KB) loads lazily on first open; each
   deck's lines live in one of 32 chunk files under precon/ (~300 KB
   each), picked by the same FNV-1a hash the pack builder
   (build-precon-web.py) used, so only the chosen deck's chunk is ever
   fetched. Lines carry exact printings (Scryfall id + set + number +
   finish) from MTGJSON; they resolve to full Scryfall cards through
   the collection endpoint (75 ids per call) and file with the same
   row shape and price chain (chainPriceClient) as fileCardIntoBinder.
   Lines Scryfall cannot resolve are listed as excluded in the preview
   and after filing — never silently dropped. Only the catalog's
   preconstructed decks file this way; tokens/display boards are not
   part of a deck's filable lines (main + commander + sideboard are). */
let preconIndex;            // undefined = not loaded yet, null = failed
let preconPreview = null;   // { meta, groups, resolved, excluded, filed, filing }
const preconChunkCache = {};

function preconChunkFor(fileName) {
  let h = 0x811c9dc5;
  for (let i = 0; i < fileName.length; i++) {
    h ^= fileName.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h % 32;
}

async function preconLoadIndex() {
  if (preconIndex !== undefined) return preconIndex;
  try {
    const r = await fetch('precon-index.json');
    if (!r.ok) throw new Error('catalog HTTP ' + r.status);
    const j = await r.json();
    preconIndex = Array.isArray(j.decks) ? j.decks : [];
  } catch { preconIndex = null; }
  return preconIndex;
}

async function preconLoadDeck(fileName) {
  const n = preconChunkFor(fileName);
  if (!preconChunkCache[n]) {
    const r = await fetch('precon/decks-' + String(n).padStart(2, '0') + '.json');
    if (!r.ok) throw new Error('deck data HTTP ' + r.status);
    preconChunkCache[n] = await r.json();
  }
  return preconChunkCache[n][fileName] || null;
}

/* ---------- precon search (Package v28) ----------
   Port of the Muse app's fixed precon keyword search
   (searchPreconPack + its tiered matcher), graduated the same day
   under Jakson's rule that app fixes also ship to Spellbinder
   (2026-11-28). The old website search only matched a deck-name
   substring, an exact set code, or a type substring, so "fallout 4"
   found nothing (no deck is NAMED that) and commander names were
   unsearchable. Fields here, in priority order: deck name, commander
   name(s), search tags (franchise aliases + derived numeral forms —
   "fallout 4", "warhammer 40k", "ff7" — baked into precon-index.json
   by build-precon-web.py), set code, deck type, and a combined entry
   spanning name + commanders + set code + type + tags so a query
   whose words split across fields ("fallout dogmeat") still matches.
   Ranking is by match strength first (matcher tiers 0–2 strong,
   tier 3 scattered words, tier 4 letter subsequence), then field
   priority, then tier/span/start, then release date desc, then name.
   When the full query matches nothing on a deck, trailing words are
   dropped one at a time ("fallout 4" -> "fallout") and those partial
   matches rank below every full match.
   Two app fields are NOT ported: the set name (the website catalog
   carries only set codes — the franchise tags cover the crossover
   set names, which are the searches that motivated the fix) and the
   per-card-name field (card names live in the per-deck chunks, not
   the index, so a card in the 99 is not searchable here). */
const MATCH_CHAR_EXPANSIONS = {
  'æ': 'ae', 'Æ': 'ae', 'œ': 'oe', 'Œ': 'oe', 'ß': 'ss', 'ẞ': 'ss',
  'ø': 'o', 'Ø': 'o', 'đ': 'd', 'Đ': 'd', 'ð': 'd', 'Ð': 'd',
  'þ': 'th', 'Þ': 'th', 'ł': 'l', 'Ł': 'l', 'ħ': 'h', 'Ħ': 'h',
  'ŋ': 'n', 'Ŋ': 'n', 'ı': 'i', 'ﬀ': 'ff', 'ﬁ': 'fi', 'ﬂ': 'fl',
  'ﬃ': 'ffi', 'ﬄ': 'ffl'
};
function expandMatchChars(s) {
  return s.replace(/[æÆœŒßẞøØđĐðÐþÞłŁħĦŋŊıﬀﬁﬂﬃﬄ]/g, ch => MATCH_CHAR_EXPANSIONS[ch] ?? ch);
}
function normalizeForMatch(s) {
  return expandMatchChars(s.normalize('NFD'))
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}
function wordsForMatch(s) {
  return normalizeForMatch(s).split(/[^a-z0-9]+/).filter(Boolean);
}
function compactForMatch(s) {
  return normalizeForMatch(s).replace(/[^a-z0-9]/g, '');
}
function makeMatchQuery(raw) {
  return { norm: normalizeForMatch(raw), tokens: wordsForMatch(raw), compact: compactForMatch(raw) };
}
function makeCatalogEntry(matchText) {
  const words = wordsForMatch(matchText);
  const wordStartOffsets = new Set();
  let offset = 0;
  for (const w of words) { wordStartOffsets.add(offset); offset += w.length; }
  return { norm: normalizeForMatch(matchText), compact: compactForMatch(matchText), words, wordStartOffsets };
}
/* The tiered matcher, ported unchanged: tier 0 the text starts with
   the query, tier 1 every query word starts a word in the text (in
   order), tier 2 the text contains the query as-is, tier 3 every
   query word appears in order, tier 4 the query's letters appear in
   order skipping letters (span adjusted for word-boundary hits). */
function scoreEntry(q, e) {
  if (!q.compact) return null;
  if (q.norm && e.norm.startsWith(q.norm)) return { tier: 0, span: q.compact.length, start: 0 };
  if (q.tokens.length > 0) {
    let wi = 0, firstW = -1, lastW = -1, ok = true;
    for (const tok of q.tokens) {
      let found = -1;
      for (let j = wi; j < e.words.length; j++) {
        if (e.words[j] && e.words[j].startsWith(tok)) { found = j; break; }
      }
      if (found < 0) { ok = false; break; }
      if (firstW < 0) firstW = found;
      lastW = found;
      wi = found + 1;
    }
    if (ok) return { tier: 1, span: lastW - firstW, start: firstW };
  }
  if (q.norm) {
    const idx = e.norm.indexOf(q.norm);
    if (idx >= 0) return { tier: 2, span: q.compact.length, start: idx };
  }
  if (q.tokens.length > 0) {
    let pos = 0, firstPos = -1, lastEnd = -1, ok = true;
    for (const tok of q.tokens) {
      const idx = e.norm.indexOf(tok, pos);
      if (idx < 0) { ok = false; break; }
      if (firstPos < 0) firstPos = idx;
      lastEnd = idx + tok.length;
      pos = lastEnd;
    }
    if (ok) return { tier: 3, span: lastEnd - firstPos, start: firstPos };
  }
  {
    const positions = [];
    let qi = 0;
    for (let i = 0; i < e.compact.length && qi < q.compact.length; i++) {
      if (e.compact.charAt(i) === q.compact.charAt(qi)) { positions.push(i); qi += 1; }
    }
    if (qi < q.compact.length || positions.length === 0) return null;
    const first = positions[0] ?? 0;
    const last = positions[positions.length - 1] ?? first;
    let boundaryHits = 0, longestWordStartRun = 0;
    for (let k = 0; k < positions.length; k++) {
      const p = positions[k] ?? 0;
      if (!e.wordStartOffsets.has(p)) continue;
      boundaryHits += 1;
      let run = 1;
      while (k + run < positions.length && positions[k + run] === p + run) run += 1;
      if (run > longestWordStartRun) longestWordStartRun = run;
    }
    const adjusted = last - first + 1 - boundaryHits * 2 - longestWordStartRun * 3 -
      (e.wordStartOffsets.has(first) ? 4 : 0) + first;
    return { tier: 4, span: adjusted, start: first };
  }
}

let preconSearchIndex = null;   // built lazily from preconIndex on first search
function preconBuildSearchIndex() {
  if (preconSearchIndex || !Array.isArray(preconIndex)) return preconSearchIndex;
  preconSearchIndex = preconIndex.map(d => {
    const cmd = Array.isArray(d.cmd) ? d.cmd : [];
    const tags = Array.isArray(d.tags) ? d.tags : [];
    const combinedTexts = [
      [d.n, ...cmd, d.c, d.t || '', ...tags],
      [...tags, d.c, d.n, ...cmd, d.t || '']
    ].map(parts => parts.filter(Boolean).join(' '));
    return {
      meta: d,
      nameEntry: makeCatalogEntry(d.n),
      commanderEntries: cmd.map(n => ({ name: n, entry: makeCatalogEntry(n) })),
      tagEntries: tags.map(t => ({ tag: t, entry: makeCatalogEntry(t) })),
      setCodeEntry: makeCatalogEntry(d.c),
      typeEntry: d.t ? makeCatalogEntry(d.t) : null,
      combinedEntries: [...new Set(combinedTexts)].map(t => makeCatalogEntry(t))
    };
  });
  return preconSearchIndex;
}

function searchPrecons(rawQuery) {
  const decks = preconBuildSearchIndex();
  if (!decks) return { hits: [], total: 0 };
  const fullQuery = makeMatchQuery(rawQuery);
  if (!fullQuery.compact) return { hits: [], total: 0 };
  const attempts = [fullQuery];
  for (let n = fullQuery.tokens.length - 1; n >= 1; n--) {
    const sub = makeMatchQuery(fullQuery.tokens.slice(0, n).join(' '));
    if (sub.compact.length >= 3) attempts.push(sub);
  }
  const bandOf = m => (m.tier <= 2 ? 0 : m.tier === 3 ? 1 : 2);
  const ranked = [];
  for (const d of decks) {
    let best = null;
    for (let ai = 0; ai < attempts.length; ai++) {
      const q = attempts[ai];
      let attemptBest = null;
      const consider = (field, m, hint) => {
        if (!m) return;
        const band = bandOf(m);
        if (!attemptBest || band < attemptBest.band ||
          (band === attemptBest.band && (field < attemptBest.field ||
            (field === attemptBest.field && (m.tier < attemptBest.match.tier ||
              (m.tier === attemptBest.match.tier && (m.span < attemptBest.match.span ||
                (m.span === attemptBest.match.span && m.start < attemptBest.match.start)))))))) {
          attemptBest = { partial: ai, band, field, match: m, hint };
        }
      };
      consider(0, scoreEntry(q, d.nameEntry), null);
      for (const c of d.commanderEntries) consider(1, scoreEntry(q, c.entry), 'Commander: ' + c.name);
      for (const t of d.tagEntries) consider(2, scoreEntry(q, t.entry), 'Tag: ' + t.tag);
      consider(3, scoreEntry(q, d.setCodeEntry), 'Set code: ' + d.meta.c);
      if (d.typeEntry) consider(4, scoreEntry(q, d.typeEntry), 'Type: ' + d.meta.t);
      for (const entry of d.combinedEntries) {
        // Tier 4 (letter subsequence) is not scored on the combined
        // entry: over a string that long, scattered letters match by
        // accident and only add noise. Tiers 0–3 all require the
        // query's actual words to appear, which is what a cross-field
        // match means.
        const m = scoreEntry(q, entry);
        consider(5, m && m.tier <= 3 ? m : null, 'Matched across name, commander & set');
      }
      if (attemptBest) { best = attemptBest; break; }
    }
    if (best) ranked.push({ d, ...best });
  }
  ranked.sort((a, b) =>
    a.partial - b.partial || a.band - b.band || a.field - b.field ||
    a.match.tier - b.match.tier || a.match.span - b.match.span || a.match.start - b.match.start ||
    String(b.d.meta.d || '').localeCompare(String(a.d.meta.d || '')) ||
    a.d.meta.n.localeCompare(b.d.meta.n) || a.d.meta.f.localeCompare(b.d.meta.f));
  return { hits: ranked, total: ranked.length };
}

async function togglePreconPanel() {
  const panel = $('#precon-panel');
  if (!panel.hidden) { panel.hidden = true; return; }
  panel.hidden = false;
  const status = $('#precon-status');
  if (preconIndex === undefined) {
    status.textContent = 'Loading the deck catalog…';
    await preconLoadIndex();
  }
  if (preconIndex === null) {
    status.textContent = 'The deck catalog could not be loaded — check your connection and try again.';
    return;
  }
  status.textContent = 'Search ' + preconIndex.length.toLocaleString() + ' preconstructed decks by name, commander, franchise, or set.';
  renderPreconResults();
  $('#precon-input').focus();
}

function renderPreconResults() {
  const box = $('#precon-results');
  const status = $('#precon-status');
  if (!Array.isArray(preconIndex)) return;
  const raw = $('#precon-input').value.trim();
  box.innerHTML = '';
  if (raw.length < 2) {
    status.textContent = 'Search ' + preconIndex.length.toLocaleString() + ' preconstructed decks by name, commander, franchise, or set.';
    return;
  }
  const { hits, total } = searchPrecons(raw);
  if (!total) { status.textContent = 'No decks match “' + raw + '”.'; return; }
  status.textContent = total + (total === 1 ? ' deck' : ' decks') + ' found.';
  hits.slice(0, 30).forEach(h => {
    const d = h.d.meta;
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'search-hit';
    btn.innerHTML = '<div><div class="hit-name">' + esc(d.n) + '</div>' +
      '<div class="hit-sub">' + esc(d.t) + ' · ' + esc(d.c) + ' · ' + esc((d.d || '').slice(0, 4)) +
      ' · ' + d.cards + ' cards</div>' +
      (h.hint ? '<div class="hit-sub">' + esc(h.hint) + '</div>' : '') + '</div>';
    btn.addEventListener('click', () => openPreconPreview(d));
    box.appendChild(btn);
  });
  appendTruncationNote(box, total, 30);
}

/* Resolve a list of Scryfall ids to full card objects via the
   collection endpoint. Returns a Map id -> card; ids Scryfall does
   not know are simply absent from the map. */
async function preconResolve(ids) {
  const byId = new Map();
  const uniq = [...new Set(ids)];
  for (let i = 0; i < uniq.length; i += 75) {
    const batch = uniq.slice(i, i + 75);
    const r = await fetch('https://api.scryfall.com/cards/collection', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Accept': 'application/json' },
      body: JSON.stringify({ identifiers: batch.map(id => ({ id })) })
    });
    if (!r.ok) throw new Error('Scryfall lookup HTTP ' + r.status);
    const j = await r.json();
    (j.data || []).forEach(c => byId.set(c.id, c));
  }
  return byId;
}

const PRECON_BOARDS = [['c', 'Commander'], ['m', 'Main deck'], ['s', 'Sideboard']];

async function openPreconPreview(meta) {
  const panel = $('#precon-preview');
  const status = $('#precon-status');
  panel.hidden = false;
  panel.innerHTML = '<p class="muted">Loading “' + esc(meta.n) + '”…</p>';
  panel.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  try {
    const boards = await preconLoadDeck(meta.f);
    if (!boards) {
      panel.innerHTML = '<p><strong>' + esc(meta.n) + '</strong></p>' +
        '<p class="muted small">This product is only tokens — there is no deck to file.</p>';
      preconPreview = null;
      return;
    }
    const groups = [];
    const ids = [];
    PRECON_BOARDS.forEach(([key, label]) => {
      const lines = boards[key] || [];
      if (lines.length) { groups.push({ key, label, lines }); lines.forEach(ln => ids.push(ln[1])); }
    });
    status.textContent = 'Checking the exact printings…';
    const resolved = await preconResolve(ids);
    const excluded = [];
    groups.forEach(g => g.lines.forEach(ln => { if (!resolved.has(ln[1])) excluded.push(ln); }));
    // v30: filing a precon also puts the deck itself in My decks, so
    // check whether a deck with this name is already there — the
    // preview says so, and filing reuses it instead of duplicating.
    let existingDeck = null;
    try {
      const { data: mine } = await sb.from('decks')
        .select('id, name').eq('owner_id', state.user.id);
      existingDeck = (mine || []).find(d =>
        String(d.name || '').trim().toLowerCase() === String(meta.n || '').trim().toLowerCase()) || null;
    } catch { /* preview still works; filing re-checks */ }
    preconPreview = { meta, groups, resolved, excluded, existingDeck, filed: false, filing: false };
    status.textContent = '';
    renderPreconPreview();
  } catch (err) {
    panel.innerHTML = '<p class="error">Could not load that deck: ' + esc(friendlyError(err)) + '</p>';
  }
}

function preconLinePrice(card, finish) {
  if (!card || !card.prices) return null;
  // v29: an etched line prices as etched (usd_etched) when Scryfall
  // lists one, instead of silently borrowing the foil price.
  const v = finish === 'nonfoil' ? card.prices.usd
    : finish === 'etched' ? (card.prices.usd_etched != null ? card.prices.usd_etched : card.prices.usd_foil)
    : card.prices.usd_foil;
  return v ? Number(v) : null;
}

function renderPreconPreview() {
  const p = preconPreview;
  if (!p) return;
  const panel = $('#precon-preview');
  const totalCards = p.groups.reduce((n, g) => n + g.lines.reduce((m, ln) => m + ln[0], 0), 0);
  let est = 0, unpriced = 0;
  p.groups.forEach(g => g.lines.forEach(ln => {
    const v = preconLinePrice(p.resolved.get(ln[1]), ln[2]);
    if (v == null) unpriced += ln[0]; else est += v * ln[0];
  }));
  let html = '<p><strong>' + esc(p.meta.n) + '</strong> <span class="muted small">' +
    esc(p.meta.t) + ' · ' + esc(p.meta.c) + ' · ' + esc((p.meta.d || '').slice(0, 4)) + '</span></p>' +
    '<p class="muted small">' + totalCards + ' cards · estimated value ' + money(Math.round(est * 100) / 100) +
    (unpriced ? ' (' + unpriced + ' without a listed price)' : '') +
    '. Filing adds the whole deck to your Main Collection — copies stack onto ones you already own — and ' +
    (p.existingDeck
      ? 'this deck is already in your Decks, so it stays there as the same deck.'
      : 'adds “' + esc(p.meta.n) + '” to your Decks as a deck you have.') + '</p>';
  p.groups.forEach(g => {
    html += '<h4 class="family-title">' + esc(g.label) + '</h4><div class="precon-lines">';
    g.lines.forEach(ln => {
      const card = p.resolved.get(ln[1]);
      const v = preconLinePrice(card, ln[2]);
      html += '<div class="precon-line"><span class="pl-name">×' + ln[0] + ' ' + esc(ln[5]) +
        ' <span class="muted">— ' + esc((ln[3] || '').toUpperCase()) + ' #' + esc(ln[4]) +
        (ln[2] === 'nonfoil' ? '' : ' · ' + esc(ln[2])) + '</span></span>' +
        '<span class="pl-price">' + priceLabel(v) + '</span></div>';
    });
    html += '</div>';
  });
  if (p.excluded.length) {
    html += '<h4 class="family-title">Could not be filed</h4><div class="precon-lines">';
    p.excluded.forEach(ln => {
      html += '<div class="precon-line"><span class="pl-name">×' + ln[0] + ' ' + esc(ln[5]) +
        ' <span class="muted">— ' + esc((ln[3] || '').toUpperCase()) + ' #' + esc(ln[4]) +
        '</span></span><span class="pl-price">not found</span></div>';
    });
    html += '</div><p class="muted small">These printings could not be matched, so they are left out — everything else still files.</p>';
  }
  html += '<p id="precon-file-status" class="muted small"></p>' +
    '<div class="row wrap gap"><button type="button" class="btn btn-accent" id="precon-file"' +
    (p.filed ? ' disabled' : '') + '>' + (p.filed ? 'Filed ✓' : 'File this deck') + '</button>' +
    '<button type="button" class="btn btn-ghost" id="precon-close">Close</button></div>';
  panel.innerHTML = html;
  $('#precon-close').addEventListener('click', () => { panel.hidden = true; panel.innerHTML = ''; preconPreview = null; });
  const fileBtn = $('#precon-file');
  if (fileBtn && !p.filed) fileBtn.addEventListener('click', filePreconDeck);
}

/* v30 (Jakson, 2026-12-12): a filed precon is a deck he HAS, so it
   also belongs in My decks — before this, filing only stacked the
   cards into Main Collection and the deck itself never showed up in
   the Decks section. Idempotent: a same-named deck he already has is
   reused (never duplicated), and its lines are topped up to at least
   the precon's quantities rather than stacked, so re-filing a second
   copy can't double the deck list. Runs before the binder filing —
   he owns the physical deck either way, and every step here is safe
   to retry after a partway stop. */
const PRECON_BOARD_NAME = { c: 'commander', m: 'main', s: 'sideboard' };
async function ensurePreconDeck(p, chainById) {
  let deck = p.existingDeck || null;
  if (!deck) {
    const { data: mine, error: readErr } = await sb.from('decks')
      .select('id, name').eq('owner_id', state.user.id);
    if (readErr) throw readErr;
    deck = (mine || []).find(d =>
      String(d.name || '').trim().toLowerCase() === String(p.meta.n || '').trim().toLowerCase()) || null;
  }
  let created = false;
  if (!deck) {
    const { data: inserted, error } = await sb.from('decks').insert({
      owner_id: state.user.id,
      name: p.meta.n,
      format: /commander/i.test(p.meta.t || '') ? 'Commander' : '',
      notes: 'Precon deck — ' + [p.meta.t, p.meta.c, (p.meta.d || '').slice(0, 4)]
        .filter(Boolean).join(' · '),
      is_public: false
    }).select('id, name').single();
    if (error) throw error;
    deck = inserted;
    created = true;
  }
  const { data: haveRows, error: haveErr } = await sb.from('deck_cards')
    .select('id, scryfall_id, is_foil, board, quantity').eq('deck_id', deck.id);
  if (haveErr) throw haveErr;
  const have = new Map();
  (haveRows || []).forEach(r => have.set(r.scryfall_id + '|' + r.is_foil + '|' + r.board, r));
  for (const g of p.groups) {
    const board = PRECON_BOARD_NAME[g.key] || 'main';
    for (const ln of g.lines) {
      const card = p.resolved.get(ln[1]);
      if (!card) continue; // excluded — already shown to the member
      const qty = ln[0];
      const isFoil = ln[2] !== 'nonfoil';
      const hit = have.get(card.id + '|' + isFoil + '|' + board);
      if (hit) {
        if ((hit.quantity || 1) < qty) {
          const { error } = await sb.from('deck_cards')
            .update({ quantity: qty }).eq('id', hit.id);
          if (error) throw error;
          hit.quantity = qty;
        }
      } else {
        const chain = chainById.get(card.id) || {};
        const { data: inserted, error } = await sb.from('deck_cards').insert({
          deck_id: deck.id,
          owner_id: state.user.id,
          board: board,
          scryfall_id: card.id,
          name: card.name,
          printed_name: card.printed_name || null,
          set_code: card.set || null,
          set_name: card.set_name || null,
          collector_number: card.collector_number || null,
          lang: card.lang || 'en',
          is_foil: isFoil,
          quantity: qty,
          unit_price: isFoil ? chain.usd_foil : chain.usd,
          price_source: chain.source || null,
          image_uri: scryImage(card),
          rarity: card.rarity || null,
          type_line: card.type_line || null
        }).select('id').single();
        if (error) throw error;
        have.set(card.id + '|' + isFoil + '|' + board,
          { id: inserted.id, scryfall_id: card.id, is_foil: isFoil, board: board, quantity: qty });
      }
    }
  }
  p.existingDeck = deck;
  return { deck: deck, created: created };
}

/* File the previewed deck into the member's Main Collection, and put
   the deck itself in My decks (ensurePreconDeck above). Same row
   shape and price chain as fileCardIntoBinder, batched: one read of
   the binder's existing rows for these printings, then one write per
   line with quantities stacked. */
async function filePreconDeck() {
  const p = preconPreview;
  if (!p || p.filed || p.filing) return;
  const status = $('#precon-file-status');
  const btn = $('#precon-file');
  const binder = (state.binders || []).find(b => b.is_main) || (state.binders || [])[0];
  if (!binder) { if (status) status.textContent = 'You have no Main Collection yet — create one on the home page first.'; return; }
  p.filing = true;
  if (btn) btn.disabled = true;
  try {
    const ids = [...p.resolved.keys()];
    const { data: existingRows, error: exErr } = await sb.from('binder_cards')
      .select('id, scryfall_id, is_foil, quantity')
      .eq('binder_id', binder.id).in('scryfall_id', ids);
    if (exErr) throw exErr;
    const existing = new Map();
    (existingRows || []).forEach(r => existing.set(r.scryfall_id + '|' + r.is_foil, r));
    const chainById = new Map();
    let filedCards = 0, doneLines = 0;
    const allLines = [];
    p.groups.forEach(g => g.lines.forEach(ln => allLines.push(ln)));
    // Prices first (shared by the deck list and the binder rows),
    // then the deck itself, then the cards into Main Collection.
    for (const ln of allLines) {
      const card = p.resolved.get(ln[1]);
      if (card && !chainById.has(card.id)) chainById.set(card.id, await chainPriceClient(card));
    }
    if (status) status.textContent = 'Adding “' + p.meta.n + '” to your Decks…';
    const deckResult = await ensurePreconDeck(p, chainById);
    for (const ln of allLines) {
      const card = p.resolved.get(ln[1]);
      if (!card) continue; // excluded — already shown to the member
      const qty = ln[0];
      const isFoil = ln[2] !== 'nonfoil';
      if (!chainById.has(card.id)) chainById.set(card.id, await chainPriceClient(card));
      const chain = chainById.get(card.id);
      const hit = existing.get(card.id + '|' + isFoil);
      if (hit) {
        const { error } = await sb.from('binder_cards')
          .update({ quantity: (hit.quantity || 1) + qty }).eq('id', hit.id);
        if (error) throw error;
        hit.quantity = (hit.quantity || 1) + qty;
      } else {
        const { data: inserted, error } = await sb.from('binder_cards').insert({
          binder_id: binder.id,
          owner_id: state.user.id,
          scryfall_id: card.id,
          name: card.name,
          printed_name: card.printed_name || null,
          set_code: card.set || null,
          set_name: card.set_name || null,
          collector_number: card.collector_number || null,
          lang: card.lang || 'en',
          is_foil: isFoil,
          quantity: qty,
          rarity: card.rarity || null,
          type_line: card.type_line || null,
          image_uri: scryImage(card),
          price_usd: chain.usd,
          price_usd_foil: chain.usd_foil,
          price_source: chain.source,
          unit_price: isFoil ? chain.usd_foil : chain.usd
        }).select('id, quantity').single();
        if (error) throw error;
        existing.set(card.id + '|' + isFoil, { id: inserted.id, scryfall_id: card.id, is_foil: isFoil, quantity: qty });
      }
      filedCards += qty;
      doneLines++;
      if (status) status.textContent = 'Filing… ' + doneLines + ' of ' + allLines.length + ' lines';
    }
    p.filed = true;
    lookupOwnedCache = undefined; // v16: a filing changes the Look up owned lines
    if (status) status.textContent = 'Filed ✓ ' + filedCards + ' cards into your Main Collection, and “' +
      p.meta.n + '” ' + (deckResult.created ? 'is now in your Decks.' : 'was already in your Decks.') +
      (p.excluded.length ? ' ' + p.excluded.length + ' line' + (p.excluded.length === 1 ? '' : 's') + ' could not be matched and were left out.' : '');
    if (btn) btn.textContent = 'Filed ✓';
    showNotice('Filed “' + p.meta.n + '” — ' + filedCards + ' cards in your Main Collection, deck in your Decks');
    loadMyBinders();
    loadDecks();
  } catch (err) {
    if (status) status.textContent = 'Filing stopped partway: ' + friendlyError(err) + ' — anything filed before the stop stays filed (the deck list itself is safe to retry), so check your Main Collection before tapping again to avoid filing a card line twice.';
    if (btn) btn.disabled = false;
  } finally {
    p.filing = false;
  }
}

/* ----- Photo: the same local match on a still image ----- */

// Load a photo file into an image element (object URL — works in
// every browser the app supports, Safari included).
function loadPhotoImage(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => resolve({ img, url });
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('That photo could not be read.')); };
    img.src = url;
  });
}

// One card per photo: the whole photo is treated as the card frame,
// exactly like the Muse app's proven local photo path.
async function onPhotoFile(file) {
  if (!file) return;
  dismissFpPresent('photo');
  fpCheckOpen.photo = false; // v29: a fresh photo closes the fine-print check
  if (live.stream) stopLive();
  if (!window.Fingerprint) { photoSetStatus('The fingerprint reader did not load — reload the page.'); return; }
  photoSetStatus('Preparing the on-device card library…');
  try {
    await loadFingerprintPack();
  } catch (e) {
    photoSetStatus(e.message || String(e));
    return;
  }
  photoSetStatus('Matching on this device…');
  try {
    const { img, url } = await loadPhotoImage(file);
    // Read the photo's natural size once and reuse it below: the
    // old code read img.naturalWidth / img.naturalHeight twice
    // each (scale, then scaled width/height) on consecutive lines
    // with no await or mutation between them, so the locals hold
    // exactly what each repeated read returned.
    const natW = img.naturalWidth, natH = img.naturalHeight;
    const scale = Math.min(1, 1600 / Math.max(natW, natH));
    const w = Math.max(1, Math.round(natW * scale));
    const h = Math.max(1, Math.round(natH * scale));
    // Reuse one canvas + context across photos instead of creating
    // a fresh canvas element and fetching its context on every
    // photo: setting width/height below resets the bitmap and
    // context state, so the reused canvas starts blank exactly as
    // a fresh one does, and getContext() returns the same object
    // every call. Nothing retains the canvas or its pixels — the
    // preview copies a data-URL string, getImageData returns a
    // fresh buffer, and the hash reads it synchronously — and
    // there is no await between the draw and those reads, so a
    // second photo cannot interleave into this segment. This
    // mirrors the live sampler's canvas/context reuse above.
    if (!photoCanvas) { photoCanvas = document.createElement('canvas'); photoCtx = null; }
    const canvas = photoCanvas;
    canvas.width = w; canvas.height = h;
    if (!photoCtx) photoCtx = canvas.getContext('2d', { willReadFrequently: true });
    const ctx = photoCtx;
    ctx.drawImage(img, 0, 0, w, h);
    // Reuse the cached element: #photo-preview is static in
    // index.html and never recreated, so re-querying the DOM on
    // every photo is pure overhead. A null result is not cached,
    // so a missing element is retried on the next photo exactly
    // as the per-photo query behaved (and dereferencing it throws
    // into the same catch below, exactly as before).
    if (!photoPreviewEl) photoPreviewEl = $('#photo-preview');
    const prev = photoPreviewEl;
    prev.src = canvas.toDataURL('image/jpeg', 0.85);
    prev.hidden = false;
    URL.revokeObjectURL(url);
    const data = ctx.getImageData(0, 0, w, h);
    const hash = window.Fingerprint.hashCardImage(data.data, w, h);
    const res = fpSearch(hash.hi, hash.lo, 10);
    // The result's top list is read once here and reused for the
    // candidate slice below: the old code re-read res.top there on
    // every matched photo. Nothing between here and that use
    // mutates res (it comes straight from fpSearch and the
    // paints/status calls only read state), so the local holds
    // exactly the array each repeated read returned.
    const resTop = res.top;
    const best = resTop[0];
    // The best entry's distance is read once here and reused below:
    // the old code re-read best.d for the tie distance after the
    // weak-match guard. Nothing between the guard and that use
    // mutates the entry (it comes straight from fpSearch and the
    // paints/status calls only read it), so the local holds exactly
    // what each repeated read returned. The null-best local (0) is
    // never used — that path returns at the guard.
    const bestD = best ? best.d : 0;
    if (!best || bestD > FP_WEAK_D) {
      photoCandidates = [];
      photoTieCount = 0; photoTieD = 0;
      paintFpCandidates('photo');
      photoSetStatus('No match — one card, closer and flatter, less glare.');
      return;
    }
    photoCandidates = resTop.slice(0, 5);
    photoTieCount = res.tieCount; photoTieD = bestD;
    paintFpCandidates('photo');
    photoSetStatus('On-device match — no internet used. Tap your printing.');
  } catch (e) {
    photoSetStatus((e && e.message) || 'That photo could not be read.');
  }
}


/* ================= Play — Phase 1.5 (Package v61) =================
   A solo practice duel against a simple built-in AI, played with
   decks built from the signed-in member's own collection. The game
   is entirely in-memory: it READS decks / binder_cards and never
   writes to Supabase. Phase 1.5 (v61, from Jakson's live playtest
   of v60) adds: a Commander / Regular mode pick at setup (Commander
   = 40 life, command zone, commander tax, 21 commander damage),
   Equipment with a working Equip action, and the simple common
   enter-the-battlefield triggers (look at the top N / scry, draw,
   gain life, damage, simple tokens, +1/+1 counters). v65 (Play
   abilities batch 1) adds: lands entering tapped exactly as
   printed (unconditional, plus the board-checkable "unless you
   control …" conditions; shocklands enter tapped with a note —
   life is never paid silently), and nonland mana — Sol Ring,
   talismans and mana dorks pay costs through the same payment
   planner as lands (summoning sickness applies to creature mana
   sources, talisman coloured mana deals its printed damage, and
   the damage is logged). v66 (Play abilities batch 2) adds the
   FULL TURN STRUCTURE: every turn runs the real phases and steps
   in order — beginning phase (untap step, upkeep step with real
   "at the beginning of your upkeep" triggers, draw step), first
   main, combat phase (beginning of combat, declare attackers,
   declare blockers, a FIRST STRIKE combat damage step, the
   regular combat damage step, end of combat), second main, and
   the ending phase (end step with its triggers, then the cleanup
   step: discard to 7, damage removed, "until end of turn" effects
   end). Spells and triggered abilities resolve through a basic
   visible STACK: simultaneous triggers are ordered APNAP (the
   active player's go on first, so the other player's resolve
   first), and a lone spell or trigger resolves at once — there is
   no priority passing and the AI never responds. The damage steps
   consult first strike / double strike in oracle text (the rest
   of the keyword bundle is batch 3). Remaining simplifications
   (also stated in the Play tab itself): no responses during the
   opponent's turn, no other keyword abilities (flying / haste /
   trample / lifelink …), planeswalkers enter but do nothing, mana
   sources auto-tap to pay costs, X is paid as 0, and anything
   whose text is not mechanically simple is cast for face value
   with a "resolve manually" log note — the full oracle text is
   always one tap away on the zoom view. */

/* PLAY-ENGINE-BEGIN — pure game logic: no DOM, no network, no
   Supabase. The build harness extracts this block verbatim from
   app.js and drives it headlessly, so nothing in here may touch
   document / window / fetch / sb. */
function playParseManaCost(costStr) {
  const cost = { generic: 0, pips: [], x: 0 };
  if (!costStr) return cost;
  const tokens = String(costStr).match(/\{([^}]+)\}/g) || [];
  tokens.forEach(tok => {
    const t = tok.slice(1, -1).toUpperCase();
    if (/^\d+$/.test(t)) cost.generic += parseInt(t, 10);
    else if (t === 'X' || t === 'Y' || t === 'Z') cost.x += 1; // paid as 0 in Phase 1
    else if (t === 'C') cost.pips.push(['C']);
    else if (/^[WUBRG]$/.test(t)) cost.pips.push([t]);
    else if (t.indexOf('/') >= 0) {
      const rawParts = t.split('/');
      const parts = rawParts.filter(p => /^[WUBRG]$/.test(p));
      const numPart = rawParts.find(p => /^\d+$/.test(p));
      if (parts.length === 1 && numPart) {
        /* v70: monocoloured hybrid ({2/G} and friends) — pay the
           one colour OR that much generic mana. The pip carries
           both options; the '#N' marker is the generic amount,
           which the planner's generic phase settles. */
        cost.pips.push([parts[0], '#' + numPart]);
      }
      else if (parts.length) cost.pips.push(parts); // hybrid / phyrexian: any listed colour pays
      else cost.generic += 1; // snow and friends: any mana
    } else cost.generic += 1;
  });
  return cost;
}

const PLAY_BASIC_MANA = { Plains: 'W', Island: 'U', Swamp: 'B', Mountain: 'R', Forest: 'G' };

/* ---- v65 (Play abilities batch 1): enters-tapped + nonland mana ---- */

/* Parse a land's "enters tapped" clause. Returns null when the land
   has none. Otherwise { kind, exact, cond? }:
   - 'always': the plain "This land enters tapped."
   - 'shock': the shockland shape ("As ~ enters, you may pay 2
     life. If you don't, it enters tapped." / "enters tapped unless
     you pay 2 life"). The life payment is a CHOICE — the engine
     never pays life silently, so these enter tapped with a log
     note (see playEvalEntersTapped).
   - 'conditional': "enters tapped unless you control …". When the
     condition is one of the shapes playEvalEntersTapped can check
     exactly from the board (land counts, basic-land counts, "a
     [basic land type] or [basic land type]"), exact:true and cond
     describes it; anything else (reveal-a-card conditions, "unless
     you control a Cleric", …) is exact:false and the land enters
     tapped — the printed main clause — with a log note. */
function playParseEntersTapped(card) {
  if (!card || !card.isLand) return null;
  const text = String(card.oracleText || '').replace(/\s+/g, ' ').trim();
  if (!text) return null;
  const shockM = text.match(/you may pay (\d+) life/i);
  if (shockM && /enters(?: the battlefield)? tapped/i.test(text)) {
    return { kind: 'shock', exact: true, life: parseInt(shockM[1], 10) };
  }
  /* Reveal-a-card conditions ("As ~ enters, you may reveal a …
     card from your hand. If you don't, it enters tapped.") are a
     choice the engine does not make — printed default, with a
     note. Caught before the plain-match below, which would
     otherwise read the trailing "it enters tapped" as
     unconditional and stay silent about the missed choice. */
  if (/you may reveal/i.test(text) && /enters(?: the battlefield)? tapped/i.test(text)) {
    return { kind: 'conditional', exact: false };
  }
  /* The self-reference may be the full name OR just the part
     before the first comma ("Untaidake enters tapped." on
     Untaidake, the Cloud Keeper) — try both. */
  const fullName = String(card.name || '').split(' // ')[0];
  const nameEsc = fullName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const shortEsc = fullName.split(',')[0].replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp('(?:this (?:land|permanent)|' + nameEsc + '|' + shortEsc + ') enters(?: the battlefield)? tapped([^.]*)', 'i');
  const m = text.match(re);
  if (!m) return null;
  const tail = (m[1] || '').trim();
  if (!tail) return { kind: 'always', exact: true };
  const tailShock = tail.match(/^unless you pay (\d+) life/i);
  if (tailShock) return { kind: 'shock', exact: true, life: parseInt(tailShock[1], 10) };
  const um = tail.match(/^unless you control (.+)$/i);
  if (um) {
    const what = um[1].trim();
    const numWords = { one: 1, two: 2, three: 3, four: 4 };
    let nm = what.match(/^(two|three|four) or more (.+)$/i);
    if (nm) {
      const n = numWords[nm[1].toLowerCase()], rest = nm[2].trim();
      if (/^(other )?lands$/i.test(rest)) return { kind: 'conditional', exact: true, cond: { type: 'landCount', n: n } };
      if (/^basic lands$/i.test(rest)) return { kind: 'conditional', exact: true, cond: { type: 'basicLandCount', n: n } };
      return { kind: 'conditional', exact: false };
    }
    nm = what.match(/^(one|two|three) or fewer (.+)$/i);
    if (nm) {
      const n = numWords[nm[1].toLowerCase()], rest = nm[2].trim();
      if (/^(other )?lands$/i.test(rest)) return { kind: 'conditional', exact: true, cond: { type: 'landCountMax', n: n } };
      return { kind: 'conditional', exact: false };
    }
    const am = what.match(/^(?:a|an) (.+)$/i);
    if (am) {
      /* "an Island or a Swamp" — each listed type carries its own
         article, so strip it per part before the single-word
         check. */
      const types = am[1].split(/\s+or\s+/i).map(s => s.trim().replace(/^(?:a|an) /i, ''));
      if (types.length && types.every(t => t && !/\s/.test(t))) {
        return { kind: 'conditional', exact: true, cond: { type: 'subtype', types: types } };
      }
    }
    return { kind: 'conditional', exact: false };
  }
  return { kind: 'conditional', exact: false };
}

/* Evaluate a parsed enters-tapped clause against the live board
   (the new land is NOT on the battlefield yet, so "other lands"
   counts are exact). Returns { tapped, note }. */
function playEvalEntersTapped(G, who, card) {
  const parsed = card ? card.entersTapped : null;
  if (!parsed) return { tapped: false, note: null };
  const P = G.players[who];
  if (parsed.kind === 'always') return { tapped: true, note: null };
  if (parsed.kind === 'shock') {
    const n = parsed.life || 2;
    return { tapped: true, note: card.name + ' could have entered untapped by paying ' + n + ' life — the game never pays life silently, so it entered tapped. Pay the ' + n + ' life by hand if you want it untapped.' };
  }
  if (parsed.kind === 'conditional' && parsed.exact && parsed.cond) {
    const c = parsed.cond;
    const lands = P.battlefield.filter(pm => pm.card.isLand);
    let ok = false;
    if (c.type === 'landCount') ok = lands.length >= c.n;
    else if (c.type === 'landCountMax') ok = lands.length <= c.n;
    else if (c.type === 'basicLandCount') ok = lands.filter(pm => /\bBasic\b/.test(pm.card.typeLine)).length >= c.n;
    else if (c.type === 'subtype') ok = P.battlefield.some(pm => c.types.some(t => pm.card.typeLine.indexOf(t) >= 0));
    return { tapped: !ok, note: null };
  }
  return { tapped: true, note: card.name + ' has an enters-tapped condition the game does not auto-check — it entered tapped (the printed default).' };
}

/* Parse the plain "{T}: Add …" mana abilities of a NONLAND
   permanent (Sol Ring, talismans, mana dorks, signets-without-a-
   mana-cost…). Returns a list of options — one per way the
   permanent can be tapped for mana: { mana: ['C','C'] } for symbol
   runs, { anyColor: true } for "one mana of any color" (including
   the commander's-colour-identity wording), each carrying
   damage: N when the printed ability also deals that much damage
   to its controller (the talismans' coloured mode). Abilities with
   any additional cost ("{1}, {T}: Add …" signets, sacrifice
   costs), variable amounts, or spend-only restrictions in the same
   sentence are NOT claimed — they stay manual, exactly as before.
   Lands don't use this: they pay through producedMana. */
function playParseManaAbility(card) {
  if (!card || card.isLand) return null;
  const options = [];
  String(card.oracleText || '').split('\n').forEach(rawLine => {
    const line = rawLine.replace(/\s+/g, ' ').trim();
    const m = line.match(/^\{T\}:\s*Add (.+)$/i);
    if (!m) return;
    let body = m[1].trim();
    let damage = 0;
    const dm = body.match(/deals (\d+) damage to you/i);
    if (dm) damage = parseInt(dm[1], 10);
    body = body.split('.')[0].trim(); // mana only; later sentences are riders, not mana
    if (/for each/i.test(body)) return;
    /* v76: a "spend this mana only to …" tail on a NONLAND
       source is a restriction like a land's — parsed with the
       same reader and enforced by the same planner rule
       (pre-v76 the whole line was skipped, so the source made
       no mana at all). An unparseable restriction keeps the
       v65 behaviour for this line: skipped, not mis-modelled. */
    let restrict = null;
    const spendM = body.match(/,?\s*spend this mana only (?:to|on)\s+(.+)$/i);
    if (spendM) {
      restrict = playParseSpendRestrict(spendM[1], card);
      if (!restrict) return;
      body = body.slice(0, spendM.index).trim();
    }
    const parts = body.split(/\s+or\s+/i).map(s => s.trim()).filter(Boolean);
    if (!parts.length) return;
    const lineOptions = [];
    let ok = true;
    parts.forEach(part => {
      if (/^one mana of any color/i.test(part)) { lineOptions.push({ anyColor: true, damage: damage }); return; }
      const syms = part.match(/\{([WUBRGC])\}/g);
      if (syms && part.replace(/\{[WUBRGC]\}/g, '').trim() === '') {
        lineOptions.push({ mana: syms.map(s => s.slice(1, -1).toUpperCase()), damage: damage });
        return;
      }
      ok = false;
    });
    if (ok) lineOptions.forEach(o => { if (restrict) o.restrict = restrict; options.push(o); });
  });
  return options.length ? options : null;
}

/* ================= v76 (Play abilities batch 11): RESTRICTED
   LAND MANA + the payment planner's payFor context =================
   Audit pattern ⑦ (51 of Jakson's printings): "Spend this mana
   only to cast …" was previously IGNORED — the mana spent on
   anything. Now a land's "{T}: Add …" lines are parsed whole
   into card.landMana (playParseLandMana): every colour choice
   as its own option, multi-mana lines ({C}{C}), pain damage,
   board-checkable "Activate only if …" conditions, the
   commander-colour-identity and Exotic-Orchard colour pools,
   the chosen-type machinery (Secluded Courtyard / Unclaimed
   Territory), and the spend restriction, which the planner
   enforces per payment: a restricted unit can only pay for a
   spell or ability the restriction names (playRestrictLegal).
   A rider the engine cannot model ("When that mana is spent
   to cast your commander, …") is never silently dropped: the
   mana still flows, but tapping the land logs the rider as a
   note to resolve by hand. A restriction shape that fails to
   parse does the same. A land whose lines ALL fail to parse
   keeps the v65 producedMana fallback exactly as before. */

/* The spend-restriction shapes. `phrase` is the text after
   "spend this mana only to " (or "…only on "), lowercased,
   trailing period stripped. Returns a restriction object or
   null (unmodelled — the caller attaches a tap-time note). */
function playParseSpendRestrict(phrase, card) {
  const s = String(phrase || '').replace(/\s+/g, ' ').trim().replace(/[.,]$/, '');
  let m;
  if (s === 'cast creature spells' || s === 'cast a creature spell') return { kind: 'spellKind', flag: 'isCreature', label: 'creature spells only' };
  if (s === 'cast instant and/or sorcery spells' || s === 'cast instant or sorcery spells' || s === 'cast instant and sorcery spells')
    return { kind: 'spellKind', anyFlag: ['isInstant', 'isSorcery'], label: 'instant and sorcery spells only' };
  if (s === 'cast your commander' || s === 'cast a commander you own') return { kind: 'commander', label: 'your commander only' };
  /* the chosen-type shapes come FIRST — the generic subtype
     reader below would otherwise swallow "creature spell of
     the chosen type" as a plain "creature" subtype. */
  m = s.match(/^cast (?:a |an )?creature spell of the chosen type or activate an ability of a creature source of the chosen type$/);
  if (m) return { kind: 'courtyard', label: 'creature spells of the chosen type, or abilities of a creature source of the chosen type, only' };
  m = s.match(/^cast (?:a |an )?spell of the chosen type$/);
  if (m) return { kind: 'chosenType', label: 'spells of the chosen type only' };
  m = s.match(/^cast (?:a |an )?creature spell of the chosen type$/);
  if (m) return { kind: 'chosenType', creatureToo: true, label: 'creature spells of the chosen type only' };
  m = s.match(/^cast (?:a |an )?([a-z]+) spells?(?: of the chosen type)?$/);
  if (m) {
    const sub = m[1].replace(/s$/, '');
    return { kind: 'spellSubtype', subtype: sub, label: sub + ' spells only' };
  }
  m = s.match(/^cast (?:a |an )?([a-z]+) spells? or (?:to )?activate an ability of (?:a |an )?([a-z]+) source$/);
  if (m && m[1].replace(/s$/, '') === m[2].replace(/s$/, '')) return { kind: 'subtypeAny', subtype: m[1].replace(/s$/, ''), label: m[1].replace(/s$/, '') + ' spells and abilities only' };
  m = s.match(/^activate abilities of (?:a |an )?([a-z]+) source of the chosen type$/);
  if (m) return { kind: 'abilityChosenType', label: 'abilities of a source of the chosen type only' };
  return null;
}

/* Does a payment context satisfy a restriction? payFor is
   { kind: 'spell'|'ability'|'other', card, commander } — the
   thing being paid for. payFor null (a headless / legacy call)
   is treated as legal, exactly as pre-v76: restrictions bite
   only where the engine actually knows what is being bought. */
function playRestrictLegal(restrict, payFor, chosenType) {
  if (!restrict) return true;
  if (!payFor) return true;
  if (payFor.kind === 'other') return false;
  const card = payFor.card;
  if (restrict.kind === 'commander') return !!payFor.commander;
  if (payFor.kind === 'ability') {
    if (restrict.kind === 'subtypeAny') return !!card && playSubtypeIn(card.typeLine, restrict.subtype);
    if (restrict.kind === 'abilityChosenType') return !!card && !!chosenType && playSubtypeIn(card.typeLine, chosenType);
    if (restrict.kind === 'courtyard') return !!card && card.isCreature && !!chosenType && playSubtypeIn(card.typeLine, chosenType);
    return false;
  }
  /* kind 'spell' */
  if (!card) return false;
  if (restrict.kind === 'spellKind') {
    if (restrict.flag) return !!card[restrict.flag];
    return restrict.anyFlag.some(f => !!card[f]);
  }
  if (restrict.kind === 'spellSubtype') return playSubtypeIn(card.typeLine, restrict.subtype);
  if (restrict.kind === 'chosenType') {
    if (restrict.creatureToo && !card.isCreature) return false;
    return !!chosenType && playSubtypeIn(card.typeLine, chosenType);
  }
  if (restrict.kind === 'subtypeAny') return playSubtypeIn(card.typeLine, restrict.subtype);
  if (restrict.kind === 'courtyard') return !!card.isCreature && !!chosenType && playSubtypeIn(card.typeLine, chosenType);
  return false;
}

function playRestrictionLabel(restrict) {
  return restrict ? restrict.label : '';
}

/* Parse one land's whole mana text into options.
   Returns { options: [...], lineInfo: [...] } or null when no
   "{T}: Add" line parses at all (the caller then falls back
   to producedMana, the pre-v76 behaviour). Each option:
   { mana: [symbols] } | { anyColor: true } |
   { commanderOnly: true } | { orchard: true }, plus optional
   damage / restrict / cond / note / chosenType fields.
   lineInfo records, per printed line, how it was read —
   { status: 'auto' | 'note' | 'unparsed', text } — the audit
   classifier credits exactly this. */
function playParseLandMana(card) {
  if (!card || !card.isLand) return null;
  const options = [];
  const lineInfo = [];
  /* the "choose a creature type" instruction is its OWN line
     on these lands, not part of a mana line — scan the whole
     text for it; the flag lands on the restricted options
     after the loop (the {C} option never depends on the type). */
  const hasChooseLine = /as (?:this land|it) enters, choose a creature type/i.test(String(card.oracleText || ''));
  String(card.oracleText || '').split('\n').forEach(rawLine => {
    const line = rawLine.replace(/\s+/g, ' ').trim().replace(/\([^)]*\)/g, ' ').replace(/\s+/g, ' ').trim();
    if (!line) return;
    const m = line.match(/^(?:\{T\}|tap):\s*add (.+)$/i);
    if (!m) return;
    const info = { status: 'unparsed', text: line.slice(0, 120) };
    lineInfo.push(info);
    let rest = m[1].trim();
    /* split into sentences on '. ' (symbol braces contain no
       periods; reminder text was stripped above) */
    const sents = rest.split(/\.\s+/).map(x => x.trim().replace(/\.$/, '')).filter(Boolean);
    if (!sents.length) return;
    let head = sents[0];
    const tail = sents.slice(1);
    let restrict = null, restrictNote = null, cond = null, condNote = null;
    let chosenTypeFlag = false, cantBeCountered = false;
    /* the restriction can trail the mana clause on the same
       sentence (Cavern of Souls: "Add one mana of any color.
       Spend this mana only to cast a creature spell of the
       chosen type, and that spell can't be countered.") or
       share it ("…, spend this mana only to …") */
    const spendIdx = head.search(/,?\s*spend this mana only (?:to|on)\s+/i);
    if (spendIdx >= 0) {
      const phrase = head.slice(spendIdx).replace(/^,?\s*spend this mana only (?:to|on)\s+/i, '');
      head = head.slice(0, spendIdx).trim();
      const r = playParseSpendRestrict(phrase, card);
      if (r) restrict = r; else restrictNote = 'Spend this mana only to ' + phrase + '.';
    }
    tail.forEach(ts => {
      const low = ts.toLowerCase();
      let mm = low.match(/^spend this mana only (?:to|on) (.+)$/);
      if (mm) {
        let phrase = mm[1];
        const cc = phrase.match(/^(.*?), and that spell can'?t be countered$/);
        if (cc) { phrase = cc[1]; cantBeCountered = true; }
        const r = playParseSpendRestrict(phrase, card);
        if (r) restrict = r; else restrictNote = ts + '.';
        return;
      }
      mm = low.match(/^activate only if you control (?:a |an |another )?(.+)$/);
      if (mm) {
        const w = mm[1].trim();
        if (w === 'five or more lands') cond = { minLands: 5 };
        else {
          const f = playCountFilter(w);
          if (f) cond = { controlFilter: f };
          else condNote = ts + '.';
        }
        return;
      }
      mm = low.match(/^as (?:this land|it) enters, choose a creature type$/);
      if (mm) { chosenTypeFlag = true; return; }
      /* the pain sentence is MODELLED (it becomes the
         options' damage) — it is not an unmodelled rider. */
      if (/^this land deals \d+ damage to you$/.test(low)) return;
      /* anything else trailing a mana line is a rider the
         engine does not model — the mana flows, the rider is
         noted at tap time, never silently dropped. */
      restrictNote = (restrictNote ? restrictNote + ' ' : '') + ts + '.';
    });
    /* the mana choices themselves: alternatives split on
       " or " / ", or " at the top level of the head clause */
    const alts = head.split(/\s+or\s+|,\s*or\s+/i).map(x => x.trim()).filter(Boolean);
    const lineOptions = [];
    let ok = alts.length > 0;
    alts.forEach(alt => {
      const low = alt.toLowerCase().replace(/,$/, '');
      if (/^one mana of any colou?r$/.test(low)) { lineOptions.push({ anyColor: true }); return; }
      if (/^one mana of any colou?r in your commander'?s colou?r identity$/.test(low)) { lineOptions.push({ commanderOnly: true }); return; }
      if (/^one mana of any (?:type|colou?r) that a land an opponent controls could produce$/.test(low)) { lineOptions.push({ orchard: true }); return; }
      if (/^one mana of any colou?r among lands you control$/.test(low)) { lineOptions.push({ orchardSelf: true }); return; }
      const syms = alt.match(/\{([WUBRGC])\}/g);
      if (syms && alt.replace(/\{[WUBRGC]\}/g, '').replace(/[\s,]/g, '') === '') {
        lineOptions.push({ mana: syms.map(x => x.slice(1, -1).toUpperCase()) });
        return;
      }
      ok = false;
    });
    if (!ok || !lineOptions.length) return;
    /* pain damage rides the whole line ("This land deals 1
       damage to you" / " deals 2 damage to you") */
    let damage = 0;
    const dm = (head + ' ' + tail.join(' ')).match(/deals (\d+) damage to you/i);
    if (dm) damage = parseInt(dm[1], 10);
    lineOptions.forEach(o => {
      if (damage) o.damage = damage;
      if (restrict) o.restrict = restrict;
      if (restrictNote) o.note = restrictNote;
      if (cond) o.cond = cond;
      if (condNote) o.note = (o.note ? o.note + ' ' : '') + condNote;
      if (chosenTypeFlag) o.chosenType = true;
      if (cantBeCountered) o.note = (o.note ? o.note + ' ' : '') + 'A spell cast with this mana can’t be countered — noted only: the Practice AI never counters your spells.';
      options.push(o);
    });
    info.status = (restrictNote || condNote) ? 'note' : 'auto';
    info.restrict = restrict ? restrict.label : null;
  });
  if (hasChooseLine) options.forEach(o => {
    if (o.restrict && (o.restrict.kind === 'chosenType' || o.restrict.kind === 'courtyard' || o.restrict.kind === 'abilityChosenType')) o.chosenType = true;
  });
  return options.length ? { options: options, lineInfo: lineInfo } : null;
}

/* ---- v67 (Play abilities batch 3): the combat keyword bundle ----
   Keywords are read from the card's OWN oracle text, in the two
   places a card states its own keywords:
   - a keyword LINE: a paragraph made only of keyword terms,
     comma-separated, each a bare keyword name possibly carrying a
     parameter ("Flying", "First strike", "Protection from black",
     "Ward {2}", "Enchant creature"…);
   - a plain self sentence: "<Name> has flying." / "This creature
     has vigilance and trample." — claimed only when the sentence
     carries NO condition ("as long as", "if", "while"…), so a
     conditional ability never reads as an always-on keyword.
   Keywords a card grants to OTHER creatures ("Other creatures you
   control have flying") are never claimed here — static grants are
   a later batch. "Equipped creature has …" is read separately
   (playParseEquipGrants) and applies only while attached.
   Reminder text (parentheses) is stripped before any of this: a
   keyword named only inside a reminder is never claimed. */

/* canonical key -> display name, for the keywords this batch
   implements. 'protection' and 'unblockable' are handled beside
   this map (protection carries its qualities; "can't be blocked"
   is a sentence, not a keyword-list word). */
const PLAY_KEYWORD_INFO = {
  'flying': 'Flying', 'reach': 'Reach', 'haste': 'Haste', 'vigilance': 'Vigilance',
  'trample': 'Trample', 'lifelink': 'Lifelink', 'deathtouch': 'Deathtouch',
  'menace': 'Menace', 'defender': 'Defender', 'indestructible': 'Indestructible',
  'first strike': 'First strike', 'double strike': 'Double strike',
  'fear': 'Fear', 'intimidate': 'Intimidate', 'skulk': 'Skulk', 'shadow': 'Shadow',
  'horsemanship': 'Horsemanship', 'hexproof': 'Hexproof', 'shroud': 'Shroud'
};

/* Keyword names recognised when deciding whether a line is a
   keyword line at all: the implemented ones plus the rest of the
   common keyword vocabulary, so a line mixing a claimed keyword
   with an unclaimed one ("Flying, ward {2}") still parses and the
   claimed half is kept. Unimplemented names are recognised for
   line detection only — they are never claimed. Sorted longest
   first so multi-word names win their prefix. */
const PLAY_KEYWORD_LINE_NAMES = Object.keys(PLAY_KEYWORD_INFO).concat([
  'protection', 'flash', 'prowess', 'ward', 'cycling', 'equip', 'enchant', 'kicker', 'multikicker',
  'landwalk', 'legendary landwalk', 'plainswalk', 'islandwalk', 'swampwalk', 'mountainwalk', 'forestwalk',
  'plainscycling', 'islandcycling', 'swampcycling', 'mountaincycling', 'forestcycling',
  'basic landcycling', 'landcycling', 'wizardcycling', 'slivercycling',
  'flanking', 'banding', 'bushido', 'rampage', 'phasing', 'fading', 'vanishing', 'suspend',
  'morph', 'megamorph', 'manifest', 'cloak', 'disguise', 'ninjutsu', 'soulshift', 'epic',
  'dredge', 'transmute', 'bloodthirst', 'devour', 'unearth', 'graft', 'modular', 'sunburst',
  'entwine', 'overload', 'replicate', 'scavenge', 'undying', 'persist', 'evolve', 'unleash',
  'tribute', 'bestow', 'convoke', 'cascade', 'storm', 'affinity', 'madness', 'flashback',
  'buyback', 'echo', 'cumulative upkeep', 'champion', 'changeling', 'hideaway', 'wither',
  'infect', 'toxic', 'annihilator', 'exalted', 'extort', 'offering', 'partner', 'friends forever',
  'battle cry', 'melee', 'mentor', 'training', 'enlist', 'fabricate', 'improvise', 'afterlife',
  'riot', 'spectacle', 'escape', 'mutate', 'companion', 'boast', 'foretell', 'disturb', 'cleave',
  'daybound', 'nightbound', 'decayed', 'reconfigure', 'blitz', 'casualty', 'prototype',
  'living weapon', 'for mirrodin!', 'job select'
]).sort((a, b) => b.length - a.length);

/* Parse ONE keyword term (already one comma-part of a keyword
   line, or one "and"-part of a self "has …" sentence). Returns
   { name } for a plain keyword, { name, param } for a keyword
   carrying a cost/number parameter, { protection: [qualities] }
   for "protection from …", or null when the text is not a bare
   keyword term at all. */
function playKeywordTerm(rawTerm) {
  const t = String(rawTerm || '').replace(/\s+/g, ' ').trim().replace(/\.$/, '').toLowerCase();
  if (!t) return null;
  if (t.indexOf('protection from ') === 0) {
    const rest = t.slice('protection from '.length).trim();
    if (!rest) return null;
    return { protection: rest.split(/\s+and from\s+/).map(s => s.trim()).filter(Boolean) };
  }
  /* "Hexproof from blue" is a narrower variant — recognised so its
     line still parses, but never claimed as full hexproof. */
  if (t.indexOf('hexproof from ') === 0) return { name: 'hexproof (from)' };
  for (let i = 0; i < PLAY_KEYWORD_LINE_NAMES.length; i++) {
    const n = PLAY_KEYWORD_LINE_NAMES[i];
    if (t === n) return { name: n };
    if (t.indexOf(n + ' ') === 0) {
      const rest = t.slice(n.length + 1).trim();
      if (/^(\{[^}]*\}\s*)+$/.test(rest) || /^\d+$/.test(rest)) return { name: n, param: rest };
      if ((n === 'enchant' || n === 'equip') && /^[a-z]+( [a-z]+){0,2}$/.test(rest) &&
        !/\b(you|control|have|has|gets?|when|whenever|if|as|that)\b/.test(rest)) return { name: n, param: rest };
      return null;
    }
  }
  return null;
}

/* Read a card's own keywords. Returns { keywords: [canonical keys,
   may include 'protection' and 'unblockable'], protection:
   [quality strings, lowercased] }. */
function playParseKeywordInfo(card) {
  const out = { keywords: [], protection: [] };
  if (!card) return out;
  const text = String(card.oracleText || '').replace(/\([^)]*\)/g, ' ');
  const push = k => { if (out.keywords.indexOf(k) < 0) out.keywords.push(k); };
  const pushProt = q => { q = String(q || '').trim().toLowerCase(); if (q && out.protection.indexOf(q) < 0) out.protection.push(q); };
  const claim = t => {
    if (!t) return;
    if (t.protection) { push('protection'); t.protection.forEach(pushProt); }
    else if (PLAY_KEYWORD_INFO[t.name]) push(t.name);
  };
  /* keyword lines */
  text.split('\n').forEach(line => {
    const clean = line.replace(/\s+/g, ' ').trim().replace(/\.$/, '');
    if (!clean || clean.indexOf(':') >= 0) return; // a cost colon means an ability line, not a keyword line
    /* old cards separate the list with semicolons instead
       ("First strike; banding") — split on both */
    const parts = clean.split(/[,;]/).map(s => s.trim()).filter(Boolean);
    if (!parts.length) return;
    const terms = parts.map(playKeywordTerm);
    if (terms.some(t => !t)) return;
    terms.forEach(claim);
  });
  /* plain self sentences */
  const fullName = String(card.name || '').split(' // ')[0];
  const nameEsc = fullName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const shortEsc = fullName.split(',')[0].replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const selfRe = new RegExp('^(?:this [a-z]+|' + nameEsc + '|' + shortEsc + ') ', 'i');
  /* per-line sentences, so a keyword line above a self sentence
     ("Flying" / "This creature has vigilance.") cannot merge
     into it and hide the claim */
  const sentences = [];
  text.split('\n').forEach(line => {
    const clean = line.replace(/\s+/g, ' ').trim();
    if (clean) (clean.match(/[^.]+\./g) || [clean]).forEach(s2 => sentences.push(s2.trim()));
  });
  sentences.forEach(rawS => {
    const s = rawS.trim().replace(/\.$/, '');
    if (!selfRe.test(s)) return;
    if (/\bcan'?t be blocked$/i.test(s) && !/\b(by|except)\b/i.test(s)) { push('unblockable'); return; }
    if (/\b(as long as|if|while|when|whenever|until|during|unless)\b/i.test(s)) return; // conditional — not an always-on keyword
    const m = s.match(/ has (.+)$/i);
    if (!m) return;
    const parts = m[1].replace(/\s+and\s+/gi, ',').split(',').map(x => x.trim()).filter(Boolean);
    if (!parts.length) return;
    const terms = parts.map(p => playKeywordTerm(p.replace(/^from\s+/i, 'protection from ')));
    if (terms.some(t => !t) || terms.some(t => t.param)) return; // bare keywords only
    terms.forEach(claim);
  });
  return out;
}

/* "Equipped creature has …" grants on an Equipment card, in the
   two clean shapes: the standalone sentence, and the rider on the
   P/T bonus ("Equipped creature gets +2/+2 and has trample and
   lifelink."). Returns { keywords, protection } in the same shape
   as playParseKeywordInfo. Applied by playRefreshEquip only while
   the Equipment is attached; conditional grants are not claimed. */
function playParseEquipGrants(card) {
  const out = { keywords: [], protection: [] };
  if (!card || !card.isEquipment) return out;
  const text = String(card.oracleText || '').replace(/\([^)]*\)/g, ' ');
  const push = k => { if (out.keywords.indexOf(k) < 0) out.keywords.push(k); };
  const pushProt = q => { q = String(q || '').trim().toLowerCase(); if (q && out.protection.indexOf(q) < 0) out.protection.push(q); };
  const sentences = text.replace(/\s+/g, ' ').match(/[^.]+\./g) || [];
  sentences.forEach(rawS => {
    const s = rawS.trim().replace(/\.$/, '');
    let obj = null;
    let m = s.match(/^equipped creature has (.+)$/i);
    if (m) obj = m[1];
    else { m = s.match(/equipped creature gets \+\d+\/[+-]?\d+ and has (.+)$/i); if (m) obj = m[1]; }
    if (obj == null) return;
    if (/\b(as long as|if|while|when|unless)\b/i.test(obj)) return;
    if (/\bcan'?t be blocked\b/i.test(obj)) {
      push('unblockable');
      obj = obj.replace(/\s*,?\s*and\s+can'?t be blocked/i, '').replace(/can'?t be blocked/i, '').trim();
    }
    if (!obj) return;
    const parts = obj.replace(/\s+and\s+/gi, ',').split(',').map(x => x.trim()).filter(Boolean);
    if (!parts.length) return;
    const terms = parts.map(p => playKeywordTerm(p.replace(/^from\s+/i, 'protection from ')));
    if (terms.some(t => !t) || terms.some(t => t.param)) return;
    terms.forEach(t => {
      if (t.protection) { push('protection'); t.protection.forEach(pushProt); }
      else if (PLAY_KEYWORD_INFO[t.name]) push(t.name);
    });
  });
  return out;
}

/* ================= v74 (Play abilities batch 9): PLANESWALKERS,
   AURAS, MODAL DOUBLE-FACED CARDS =================
   The three card-type structures the audit left for last.
   Planeswalkers: loyalty counters, loyalty abilities through
   the v70 activated-ability machinery (the cost is new, the
   machinery isn't), combat that can be aimed at a walker, and
   damage that burns loyalty instead of life. Auras: cast onto
   a host through the cast target flow, grants through the v61/
   v67 attachment plumbing + the v72 static layer's rules,
   falling off when the host goes. MDFCs: the v70 split-face
   model, one face per play. Transform DFCs stay front-face
   only (see playNormalizeCard). */

/* An aura's "Enchant …" line as a target spec:
   { kind: 'creature'|'land'|'permanent'|'player'|'artifact'|
     'enchantment'|'planeswalker', youControl, text }.
   Anything fancier ("Enchant creature or land", "Enchant
   nonland permanent", "Enchant creature with flying") returns
   null — that aura casts the old way (face value, unattached,
   manual note), never attached to a guessed host. */
function playParseAuraTarget(card) {
  if (!card || !card.isAura) return null;
  const lines = String(card.oracleText || '').split('\n')
    .map(s => s.replace(/\([^)]*\)/g, ' ').replace(/\s+/g, ' ').trim()).filter(Boolean);
  const line = lines.find(s => /^enchant\b/i.test(s));
  if (!line) return null;
  const m = line.match(/^enchant\s+(.+?)\.?$/i);
  if (!m) return null;
  let phrase = m[1].toLowerCase().trim();
  const youControl = /\byou control$/.test(phrase);
  if (youControl) phrase = phrase.replace(/\s+you control$/, '').trim();
  const kinds = { creature: 'creature', land: 'land', permanent: 'permanent', player: 'player', artifact: 'artifact', enchantment: 'enchantment', planeswalker: 'planeswalker' };
  if (!(phrase in kinds)) return null;
  return { kind: kinds[phrase], youControl: youControl, text: line };
}

/* Does `target` (the shared target shape: {kind:'player',
   player} or {kind:'perm', player, permId}) name a legal host
   for this aura spec, cast by casterWho? Returns { pm, owner }
   for a permanent host, { playerTarget } for a player host,
   or null. Type / control checks only — targeting legality
   (protection / hexproof / shroud) is playTargetLegal's job,
   checked by the callers exactly as for any targeted spell. */
function playAuraHost(G, spec, casterWho, target) {
  if (!spec || !target || !G || !G.players) return null;
  if (spec.kind === 'player') return target.kind === 'player' ? { playerTarget: target.player } : null;
  if (target.kind !== 'perm') return null;
  if (spec.youControl && target.player !== casterWho) return null;
  const P = G.players[target.player];
  const pm = P ? P.battlefield.find(x => x.id === target.permId) : null;
  if (!pm) return null;
  const c = pm.card;
  const okType = spec.kind === 'permanent' ? true :
    spec.kind === 'creature' ? !!c.isCreature :
    spec.kind === 'land' ? !!c.isLand :
    spec.kind === 'artifact' ? !!c.isArtifact :
    spec.kind === 'enchantment' ? !!c.isEnchantment :
    spec.kind === 'planeswalker' ? !!c.isPlaneswalker : false;
  return okType ? { pm: pm, owner: target.player } : null;
}

/* What an aura gives the creature it enchants, in the exact
   shapes the equipment grant parser claims for "Equipped
   creature…": "Enchanted creature gets +N/+M [and has …]" and
   "Enchanted creature has …". Returns { p, t, keywords,
   protection } — zeroes and empty lists when nothing is in a
   claimed shape (a conditional or scaling grant is never
   guessed). Applied by playRefreshEquip while attached. */
function playParseAuraGrants(card) {
  const out = { p: 0, t: 0, keywords: [], protection: [] };
  if (!card || !card.isAura) return out;
  const text = String(card.oracleText || '').replace(/\([^)]*\)/g, ' ');
  const sentences = text.replace(/\s+/g, ' ').match(/[^.]+\./g) || [];
  const absorb = kw => {
    if (!kw) return;
    (kw.keywords || []).forEach(k => { if (out.keywords.indexOf(k) < 0) out.keywords.push(k); });
    (kw.protection || []).forEach(q => { if (out.protection.indexOf(q) < 0) out.protection.push(q); });
  };
  sentences.forEach(rawS => {
    const s = rawS.trim().replace(/\.$/, '');
    /* "Enchant creature" has no full stop, so it glues onto
       the grants sentence when the text is split on periods —
       the grants shapes are matched mid-sentence too. */
    /* v76: the SCALING grant — "Enchanted creature gets +N/+M
       for each <count>" (Strong Back) — claimed only when the
       count parses exactly; it rides out as `scale` and
       playRefreshEquip re-takes the count per host. */
    let m = s.match(/enchanted creature gets ([+-]?\d+)\/([+-]?\d+) for each (.+)$/i);
    if (m) {
      const cnt = playParseCountSpec(m[3]);
      if (cnt) out.scale = { p: parseInt(m[1], 10), t: parseInt(m[2], 10), count: cnt };
      return;
    }
    /* v76: a base-P/T setting on the host — "Enchanted
       creature has base power and toughness N/M" (and the
       Darksteel Mutation shape, "Enchanted creature is a …
       creature with base power and toughness N/M"). Only the
       SETTING is claimed: an accompanying "loses all other
       abilities" is not modelled and stays manual text. The
       "Enchanted artifact is a creature with base …" form
       (Ensoul Artifact) is NOT claimed — making a noncreature
       into a creature is a type change this engine does not
       model. */
    m = s.match(/enchanted creature (?:has|is an? .+? creature with) base power and toughness (\d+)\/(\d+)/i);
    if (m) { out.baseSet = { p: parseInt(m[1], 10), t: parseInt(m[2], 10) }; return; }
    m = s.match(/enchanted creature gets ([+-]?\d+)\/([+-]?\d+)(?:\s+and has (.+))?$/i);
    if (m) {
      out.p += parseInt(m[1], 10);
      out.t += parseInt(m[2], 10);
      if (m[3] != null) absorb(playParseKwList(m[3]));
      return;
    }
    m = s.match(/enchanted creature has (.+)$/i);
    if (m) absorb(playParseKwList(m[1]));
  });
  return out;
}

/* Totem armor: if the enchanted creature would be destroyed,
   destroy this aura instead and remove all damage from the
   creature. Consulted by the two destruction paths (the death
   sweep's damage deaths and the destroy effect). Returns true
   when a totem aura saved the creature. 0-toughness death is
   NOT destruction and never reaches here. */
function playTotemSave(G, who, pm) {
  const P = G.players[who];
  if (!P) return false;
  const aura = P.battlefield.find(x => x.attachedTo === pm.id && x.card.isAura && x.card.totemArmor);
  if (!aura) return false;
  playLog(G, 'Totem armor — ' + aura.card.name + ' is destroyed instead of ' + pm.card.name + ', and all damage is removed from ' + pm.card.name + '.');
  pm.damage = 0; pm.dtDamage = 0;
  playRemovePerm(G, who, aura, 'graveyard');
  return true;
}

/* ================= v75 (Play abilities batch 10): SAGAS,
   VEHICLES + CREW, and ADVENTURE cards =================
   The three remaining card structures Jakson's precons run:
   the Final Fantasy summons are Saga creatures, his Marvel /
   Fallout decks crew Vehicles, and Adventure is one of the
   most common unmodelled layouts in the wider game.

   SAGAS (playParseSaga): a Saga enters with ONE lore counter
   (a replacement effect, like enters-with-counters — the
   counter is simply there) and its chapter I ability goes on
   the stack; at the beginning of its controller's precombat
   main phase — the same window the rad trigger uses
   (playFirePrecombatMain) — it gains another lore counter and
   the matching chapter (II, III…) goes on the stack. After the
   FINAL chapter has resolved, the Saga is sacrificed: that is
   a state-based check inside playSweepDeaths, so it happens
   the moment the chapter finishes resolving, wherever that
   resolution came from. Chapter effects are read with the
   shared trigger vocabulary (plus the clause parser for
   search / removal shapes), so a chapter the vocabulary cannot
   run fires as a manual note at the right moment, exactly
   like an unparsed trigger elsewhere; a chapter carrying a
   printed chapter NAME ("I — Lightning — …") is read with and
   without the name and the better parse wins. A Saga CREATURE
   (the FF summons) is a creature in every way while its
   chapters run — it attacks, blocks, takes damage and dies —
   and is still sacrificed when its story ends. READ AHEAD
   (choose which chapter to start on) is NOT modelled: a
   read-ahead Saga starts at chapter I like any other and the
   choice is named in "How it plays". Lore counters are a real
   counter kind here: proliferate can add them (and the new
   chapter fires), which playProliferateObjects offers.

   VEHICLES + CREW (playParseCrew / playCrewVehicle): a
   Vehicle is an artifact, NOT a creature, until it is crewed.
   Crew N taps any number of the controller's untapped
   creatures with total power N or more — summoning-sick
   creatures CAN crew (crewing is not a {T} ability of the
   creature), exactly as printed. While crewed, the permanent's
   card is swapped for a derived copy that IS a creature (same
   name, text, printed power/toughness — only the creature
   flag changes), so every combat, targeting, static and death
   check in the engine sees the crewed state with no special
   cases; the true card rides on pm.baseCard and is restored
   at cleanup (the Vehicle stops being a creature) or the
   moment it leaves the battlefield (so a graveyard never
   holds a "creature" that was only crewed). The Vehicle's OWN
   summoning sickness is untouched by crewing: a Vehicle that
   entered this turn and is crewed still cannot attack unless
   it has haste — the printed rule, and stated in "How it
   plays". The human crews through a tap flow (tap the
   Vehicle, tap the crew, confirm); the AI crews a Vehicle in
   its first main when the Vehicle could attack and it has
   power to spare (creatures that cannot attack anyway crew
   first).

   ADVENTURE cards (layout 'adventure'): the whole card is
   modelled as its creature face with norm.faces carrying both
   faces (the v70/v74 face machinery). Casting the Adventure
   half is casting that instant/sorcery at its own cost; when
   it resolves, the WHOLE card goes to exile "on an adventure"
   (registered on G.adventures) instead of the graveyard, and
   the creature half can later be cast FROM exile at its own
   cost (playCastFromExile) — or the creature is simply cast
   from hand and no adventure happens. Zone tracking is exact:
   exile → battlefield as the creature; death → graveyard as
   the whole card. OMEN cards (the Tarkir variant on the same
   layout — the spell face is an Omen, not an Adventure) share
   the machinery except the ending: an Omen shuffles into its
   owner's library when it resolves instead of waiting in
   exile, exactly as printed. */

const PLAY_ROMAN = { I: 1, II: 2, III: 3, IV: 4, V: 5, VI: 6, VII: 7, VIII: 8, IX: 9, X: 10 };
function playRomanNum(r) { return PLAY_ROMAN[String(r || '').toUpperCase()] || 0; }
function playNumRoman(n) { const T = ['', 'I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X']; return T[n] || String(n); }

/* Is this oracle line nothing but a keyword list ("Trample,
   haste")? Used to keep a Saga's trailing keyword line from
   being glued onto its last chapter as a continuation. */
function playLineIsKeywords(line) {
  const parts = String(line || '').replace(/\.$/, '').split(/[,;]/).map(x => x.trim()).filter(Boolean);
  return parts.length > 0 && parts.every(p => !!playKeywordTerm(p));
}

/* Read one chapter's effect text with the shared vocabulary.
   Returns { effects, partial, leftover }: effects in printed
   order; partial when something was parsed but a real remainder
   was not (the parsed part resolves, the rest is logged — the
   house rule). A chapter with "you may" is NEVER auto-run
   (effects [] — it fires as a manual note), like every
   optional trigger in this engine. */
function playParseSagaChapter(text, card) {
  const raw = String(text || '').replace(/\s+/g, ' ').trim();
  if (!raw) return { text: raw, effects: [], partial: false, leftover: 0 };
  if (/you may/i.test(raw)) return { text: raw, effects: [], partial: false, leftover: raw.length, optional: true };
  /* a printed chapter NAME ("Lightning — …") is not part of
     the effect: try the text with and without it and keep the
     better parse (more effects, then less leftover). */
  const cands = [raw];
  const nm = raw.match(/^[^.—{}]{1,40}?—\s*(.+)$/);
  if (nm) cands.push(nm[1].trim());
  let best = null;
  cands.forEach(cand => {
    const r = playParseSagaChapterText(cand, card);
    if (!best || r.effects.length > best.effects.length ||
      (r.effects.length === best.effects.length && r.leftover < best.leftover)) best = r;
  });
  return { text: raw, effects: best.effects, partial: best.effects.length > 0 && best.leftover > 3, leftover: best.leftover };
}

function playParseSagaChapterText(text, card) {
  const nameFull = String((card && card.name) || '').split(' // ')[0];
  const esc = x => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const effects = [];
  let leftover = 0;
  const sentences = [];
  (String(text).match(/[^.]+\./g) || [String(text)]).forEach(s2 => { const v = s2.trim(); if (v) sentences.push(v); });
  sentences.forEach(s => {
    let clause = s.replace(/\.$/, '').trim();
    let guard = 0;
    while (clause && guard++ < 3) {
      const parsed = playParseTriggerEffectText(clause);
      if (!parsed) break;
      effects.push(parsed.effect);
      clause = parsed.rest.replace(/^[\s,]+/, '').replace(/^(and|then)\s+/i, '').trim();
    }
    if (clause) {
      /* the clause parser owns the shapes the trigger
         vocabulary does not (library search above all) — but
         only when it consumes the WHOLE remaining clause. */
      const before = effects.length;
      const ce = playParseClauseEffect(clause, nameFull);
      if (ce) { effects.push(ce); clause = ''; }
      if (effects.length === before && clause) {
        let rest = clause;
        [nameFull, nameFull.split(',')[0]].forEach(n2 => { if (n2) rest = rest.replace(new RegExp(esc(n2), 'gi'), ' '); });
        const filler = rest.replace(/\b(and|then|the|a|an|of|your|you|it|its|that|to|on|in|with|from|this|card|cards|creature|saga|permanent)\b/gi, ' ')
          .replace(/[^a-z0-9 ]/gi, ' ').trim();
        leftover += filler.length;
      }
    }
  });
  return { effects: effects, leftover: leftover };
}

/* Parse a Saga's chapters at normalize time. Returns
   { maxChapter, chapters: { n: {text, effects, partial,
   optional} } } or null when the card is not a Saga (or its
   chapters cannot be read at all — the card then plays as a
   plain enchantment/creature with its text, as before v75).
   Chapter lines may name several chapters at once ("I, II —
   …"); a wrapped continuation line joins the open chapter
   only while that chapter's text has not ended a sentence. */
function playParseSaga(card) {
  if (!card || card.isSplit || !/\bSaga\b/.test(card.typeLine || '')) return null;
  const rawText = String(card.oracleText || '');
  if (!rawText) return null;
  let maxChapter = 0;
  const sm = rawText.match(/sacrifice after ([IVX]+)/i);
  if (sm) maxChapter = playRomanNum(sm[1]);
  const rawChapters = {};
  let curNums = null;
  rawText.split('\n').forEach(line0 => {
    const line = line0.replace(/\s+/g, ' ').trim();
    if (!line) return;
    const m = line.match(/^((?:[IVX]+)(?:\s*,\s*[IVX]+)*)\s*—\s*(.+)$/);
    if (m) {
      curNums = m[1].split(',').map(x => playRomanNum(x.trim())).filter(n => n > 0);
      curNums.forEach(n => { rawChapters[n] = m[2].trim(); if (n > maxChapter) maxChapter = n; });
      return;
    }
    if (curNums && curNums.length && !/^\(/.test(line) && !playLineIsKeywords(line)) {
      const cur = rawChapters[curNums[0]];
      if (cur && !/\.$/.test(cur)) curNums.forEach(n => { rawChapters[n] = (rawChapters[n] + ' ' + line).trim(); });
    }
  });
  if (!maxChapter || !Object.keys(rawChapters).length) return null;
  const out = { maxChapter: maxChapter, chapters: {} };
  Object.keys(rawChapters).forEach(k => { out.chapters[k] = playParseSagaChapter(rawChapters[k], card); });
  return out;
}

/* "Crew N" — the printed crew cost of a Vehicle, or null. */
function playParseCrew(card) {
  if (!card || card.isSplit) return null;
  const m = String(card.oracleText || '').match(/\bcrew (\d+)\b/i);
  return m ? parseInt(m[1], 10) : null;
}

/* Put one chapter ability of a Saga on the stack (the caller
   drains). A chapter the vocabulary could not read still goes
   on as an item with no effects — playResolveTriggerEffects
   turns it into a manual note at exactly the right moment. */
function playQueueChapter(G, who, pm, n) {
  const saga = pm.card.saga || (pm.baseCard && pm.baseCard.saga) || null;
  const ch = saga && saga.chapters ? saga.chapters[n] : null;
  if (!ch) return false;
  const item = {
    kind: 'trigger', who: who, sourceName: pm.card.name, sourceCard: pm.card, sourcePermId: pm.id,
    label: pm.card.name + ' — chapter ' + playNumRoman(n),
    effects: ch.effects || [], target: null, partial: !!ch.partial,
    chapter: n, chapterText: ch.text
  };
  item.needsTarget = item.effects.some(playEffectNeedsTarget);
  if (!G.stack) G.stack = [];
  G.stack.push(item);
  playLog(G, 'On the stack: ' + item.label + (item.effects.length ? ' (' + item.effects.map(playDescribeEffect).join(', ') + ')' : ' — not auto-run; resolve it from the card text') + '.');
  return true;
}

/* The beginning of the controller's precombat main phase, for
   Sagas: each of that player's Sagas gains a lore counter and
   its new chapter goes on the stack. Fired from
   playFirePrecombatMain alongside the rad trigger (the same
   printed window); the caller checks for pauses before rad
   fires, so a chapter waiting on a target never has the rad
   trigger jump the queue. */
function playFireSagaTriggers(G, who) {
  const P = G.players[who];
  let queued = false;
  P.battlefield.slice().forEach(pm => {
    if (G.winner) return;
    if (pm.lore == null) return;
    pm.lore += 1;
    playLog(G, pm.card.name + ' gained a lore counter (' + pm.lore + ' now).');
    if (playQueueChapter(G, who, pm, pm.lore)) queued = true;
  });
  if (queued) playResolveStack(G);
}

/* Crew a Vehicle: tap the chosen creatures (their total power
   must meet the crew cost) and make the Vehicle a creature
   until end of turn. Every check runs BEFORE anything taps —
   a refused crew taps nothing. Summoning sickness is no bar
   to crewing (the creatures are not using a {T} ability);
   the Vehicle's own sickness is a separate, untouched fact
   playCanAttack already judges. */
function playCrewVehicle(G, who, vehId, crewIds) {
  const P = G.players[who];
  const veh = P.battlefield.find(pm => pm.id === vehId);
  if (!veh) return { ok: false, reason: 'That Vehicle is not on your battlefield.' };
  if (!veh.card.isVehicle) return { ok: false, reason: veh.card.name + ' is not a Vehicle.' };
  if (veh.card.isCreature) return { ok: false, reason: veh.card.name + ' is already a creature.' };
  if (veh.crewed) return { ok: false, reason: veh.card.name + ' is already crewed.' };
  const need = veh.card.crewN;
  if (need == null) return { ok: false, reason: veh.card.name + ' has no crew cost the game can read.' };
  const crew = [];
  let total = 0;
  const ids = crewIds || [];
  for (let i = 0; i < ids.length; i++) {
    const c = P.battlefield.find(pm => pm.id === ids[i]);
    if (!c || c === veh) return { ok: false, reason: 'You can only crew with your own creatures.' };
    if (crew.indexOf(c) >= 0) continue;
    if (!c.card.isCreature) return { ok: false, reason: c.card.name + ' is not a creature right now — only creatures can crew.' };
    if (c.tapped) return { ok: false, reason: c.card.name + ' is tapped — it cannot crew.' };
    crew.push(c);
    total += playEffPower(c);
  }
  if (!crew.length || total < need) {
    return { ok: false, reason: 'Crew ' + need + ' needs creatures with total power ' + need + ' or more — those have ' + total + '.' };
  }
  crew.forEach(c => { c.tapped = true; });
  veh.baseCard = veh.card;
  veh.card = Object.assign({}, veh.card, { isCreature: true });
  veh.crewed = true;
  playLog(G, P.name + ' crewed ' + veh.baseCard.name + ' with ' + crew.map(c => c.card.name).join(', ') +
    ' (total power ' + total + ') — it is a creature until end of turn.');
  playRefreshStatics(G);
  return { ok: true };
}

/* The AI's crewing, on the stated heuristic: in its first
   main it crews a Vehicle that could attack this turn (not
   tapped, and not summoning sick unless it has haste) when it
   has the power to spare — creatures that cannot attack anyway
   (sick, defender, tapped-down lines) crew first, then the
   smallest others. Called at the top of playAiChooseAttackers
   so a freshly crewed Vehicle is among the candidates. */
function playAiCrewVehicles(G) {
  const P = G.players.ai;
  P.battlefield.slice().forEach(veh => {
    if (G.winner) return;
    if (!veh.card.isVehicle || veh.crewed || veh.card.isCreature || veh.card.crewN == null || veh.tapped) return;
    if (veh.sick && (veh.card.keywords || []).indexOf('haste') < 0) return; /* crewing could not let it attack */
    const cands = P.battlefield.filter(c => c !== veh && !c.tapped && c.card.isCreature)
      .sort((a, b) => ((playCanAttack(a) ? 1 : 0) - (playCanAttack(b) ? 1 : 0)) || (playEffPower(a) - playEffPower(b)));
    const picked = [];
    let total = 0;
    for (let i = 0; i < cands.length && total < veh.card.crewN; i++) { picked.push(cands[i]); total += playEffPower(cands[i]); }
    if (picked.length && total >= veh.card.crewN) playCrewVehicle(G, 'ai', veh.id, picked.map(c => c.id));
  });
}

/* An Adventure card whose spell half resolved waits in exile
   (registered here); an Omen shuffles home instead. */
function playAdventureToExile(G, who, item) {
  const P = G.players[who];
  const whole = item.wholeCard || item.card;
  const creature = whole.faces ? whole.faces[0] : whole;
  if (item.omen) {
    P.library.push(whole);
    playShuffleArr(P.library);
    playLog(G, item.card.name + ' was an Omen — ' + whole.name + ' is shuffled into ' + P.name + '’s library, as printed.');
    return;
  }
  if (P.exile.indexOf(whole) < 0) P.exile.push(whole);
  if (!G.adventures) G.adventures = [];
  if (!G.adventures.some(a => a.who === who && a.card === whole)) G.adventures.push({ who: who, card: whole });
  playLog(G, item.card.name + ' resolved — ' + creature.name + ' is now ON AN ADVENTURE in exile. ' +
    P.name + ' may cast ' + creature.name + ' from exile later, at its own cost.');
}

/* Cast the creature half of an Adventure card FROM exile.
   Mirrors playCast's payment and stack shape for a permanent
   spell; the card leaves exile and the adventure registry the
   moment it is cast, and the permanent that enters is the
   creature face (the whole card rides as pm.wholeCard, so
   death later buries the whole card, as the rules have it). */
function playCastFromExile(G, who, card, target) {
  const P = G.players[who];
  const adv = (G.adventures || []).find(a => a.who === who && a.card === card);
  const ei = P.exile.indexOf(card);
  if (!adv || ei < 0) return { ok: false, reason: 'That card is not on an adventure.' };
  const creature = card.faces ? card.faces[0] : card;
  const etbT = playEtbTargetEffect(creature);
  if (etbT && !target) return { ok: false, reason: 'needs-target' };
  const effCost = playReducedCost(G, who, creature, creature.cost);
  const pay = playPayCost(G, who, effCost, { payFor: { kind: 'spell', card: creature } });
  if (!pay) return { ok: false, reason: 'Not enough mana to pay ' + (creature.manaCost || 'its cost') + '.' };
  P.exile.splice(ei, 1);
  G.adventures = G.adventures.filter(a => a !== adv);
  playLog(G, P.name + ' cast ' + creature.name + ' from exile (it was on an adventure)' + pay.desc + '.');
  if (effCost.reducedBy) playLog(G, 'Its cost was reduced by {' + effCost.reducedBy + '} (' + effCost.reducedNames.join(', ') + ').');
  if (!G.stack) G.stack = [];
  const item = {
    kind: 'spell', who: who, card: creature, wholeCard: card, effect: playParseEffect(creature),
    target: target || null, isPerm: true, commander: false, label: creature.name, fromAdventure: true
  };
  G.stack.push(item);
  playFireEventItems(G, playCollectEventItems(G, { type: 'cast', who: who, card: creature }, playEventWatchers(G)));
  playResolveStack(G);
  return { ok: true };
}

/* ================= v72 (Play abilities batch 7): STATIC /
   CONTINUOUS EFFECTS + ETB round 2 =================
   Audit pattern ② (the biggest remaining family — 151 of
   Jakson's printings) and pattern ⑧ (complex ETBs, 29).

   Statics are parsed ONCE, at normalize time, into descriptors
   on card.statics (playParseStatics), and APPLIED by a refresh
   pass (playRefreshStatics) that recomputes every creature's
   static P/T and static keyword grants from the CURRENT board —
   the same recompute discipline as playRefreshEquip, and it
   rides inside that function's call sites, so a lord dying
   mid-combat stops buffing before the next death check (the
   sweep loops until stable for exactly this reason). Only
   shapes the engine can evaluate EXACTLY are claimed:
   anthems / lords and keyword grants over a strictly parsed
   group phrase, self P/T and self keyword grants behind a
   board-checkable "as long as" condition, and generic-only
   cost reducers with simply printed filters. Anything with an
   uncheckable condition, a scaling count ("for each"), a
   base-P/T setting, or a permission ("play lands from your
   graveyard") is never claimed — it stays on the manual-note
   path, named in "How it plays". */

const PLAY_STATIC_COLORS = { white: 'W', blue: 'U', black: 'B', red: 'R', green: 'G' };
const PLAY_GROUP_KIND_FLAGS = { creature: 'isCreature', creatures: 'isCreature', artifact: 'isArtifact', artifacts: 'isArtifact', enchantment: 'isEnchantment', enchantments: 'isEnchantment', land: 'isLand', lands: 'isLand', planeswalker: 'isPlaneswalker', planeswalkers: 'isPlaneswalker' };

/* Is `sub` (lowercase, singular or plural) one of the words of
   this type line? Used for creature subtypes and graveyard /
   reducer subtype filters. Tolerant of a trailing plural s on
   either side, nothing fancier. */
function playSubtypeIn(typeLine, sub) {
  if (!typeLine || !sub) return false;
  const want = [sub, sub + 's', sub.replace(/s$/, '')];
  return String(typeLine).toLowerCase().split(/[^a-z]+/).some(w => w && want.indexOf(w) >= 0);
}

/* A bare keyword list ("flying and lifelink", "protection from
   red", "can't be blocked") in the exact shapes a grant prints:
   every part must be a bare implemented keyword (or a
   protection quality) with no parameters, or the whole list is
   refused. Returns { keywords, protection } or null. */
function playParseKwList(rawText) {
  const out = { keywords: [], protection: [] };
  const parts = String(rawText || '').replace(/\s+and\s+/gi, ',').split(',').map(x => x.trim()).filter(Boolean);
  if (!parts.length) return null;
  for (let i = 0; i < parts.length; i++) {
    let p = parts[i];
    if (/^can'?t be blocked$/i.test(p)) { if (out.keywords.indexOf('unblockable') < 0) out.keywords.push('unblockable'); continue; }
    const t = playKeywordTerm(p.replace(/^from\s+/i, 'protection from '));
    if (!t) return null;
    if (t.protection) {
      t.protection.forEach(q => { if (out.protection.indexOf(q) < 0) out.protection.push(q); });
      if (out.keywords.indexOf('protection') < 0) out.keywords.push('protection');
    } else {
      if (t.param || !PLAY_KEYWORD_INFO[t.name]) return null;
      if (out.keywords.indexOf(t.name) < 0) out.keywords.push(t.name);
    }
  }
  return (out.keywords.length || out.protection.length) ? out : null;
}

/* Parse the SUBJECT of a group static — "Other Commander
   creatures you control", "Attacking creatures you control",
   "All Slivers", "Creatures your opponents control" — into
   { scope: 'you'|'opp'|'all', excludeSelf, filters }. Strict:
   any word that is not a colour, a card kind, legendary /
   commander / attacking / tapped / token, or a single subtype
   word refuses the whole phrase (so "Enchanted creatures",
   "Modified creatures", "Creatures with flying" and friends
   stay unclaimed). A phrase with neither a control clause nor
   "all" is refused — it is not a printed static subject. */
function playParseGroupPhrase(rawPhrase) {
  let s = ' ' + String(rawPhrase || '').replace(/\s+/g, ' ').trim().toLowerCase() + ' ';
  let scope = null;
  if (s.indexOf(' your opponents control ') >= 0) { scope = 'opp'; s = s.replace(' your opponents control ', ' '); }
  else if (s.indexOf(' an opponent controls ') >= 0) { scope = 'opp'; s = s.replace(' an opponent controls ', ' '); }
  else if (s.indexOf(' you control ') >= 0) { scope = 'you'; s = s.replace(' you control ', ' '); }
  let words = s.trim().split(/\s+/).filter(Boolean);
  let excludeSelf = false, allScope = false;
  if (words[0] === 'other') { excludeSelf = true; words.shift(); }
  if (words[0] === 'all') { allScope = true; words.shift(); }
  if (!words.length) return null;
  const f = { colors: [], subtypes: [], kinds: [], legendary: false, commander: false, attacking: false, tapped: null, token: null, colorless: false };
  const noun = words[words.length - 1];
  let typeWords;
  if (noun === 'creatures' || noun === 'creature') { typeWords = words.slice(0, -1); f.kinds.push('isCreature'); }
  else if (noun === 'tokens' || noun === 'token') { typeWords = words.slice(0, -1); f.kinds.push('isCreature'); f.token = true; }
  else if (words.length === 1) { f.kinds.push('isCreature'); f.subtypes.push(noun); typeWords = []; }
  else return null;
  for (let i = 0; i < typeWords.length; i++) {
    const w = typeWords[i];
    if (PLAY_STATIC_COLORS[w]) { if (f.colors.indexOf(PLAY_STATIC_COLORS[w]) < 0) f.colors.push(PLAY_STATIC_COLORS[w]); }
    else if (w === 'colorless') f.colorless = true;
    else if (w === 'artifact') f.kinds.push('isArtifact');
    else if (w === 'enchantment') f.kinds.push('isEnchantment');
    else if (w === 'legendary') f.legendary = true;
    else if (w === 'commander') f.commander = true;
    else if (w === 'attacking') f.attacking = true;
    else if (w === 'tapped') f.tapped = true;
    else if (w === 'untapped') f.tapped = false;
    else if (w === 'token' || w === 'tokens') f.token = true;
    else if (w === 'nontoken') f.token = false;
    else if (w === 'enchanted' || w === 'equipped' || w === 'modified') return null; // states this engine does not track for groups
    else if (/^[a-z]+$/.test(w)) f.subtypes.push(w);
    else return null;
  }
  if (!scope) scope = allScope ? 'all' : null;
  if (!scope) return null;
  return { scope: scope, excludeSelf: excludeSelf, filters: f };
}

/* Does permanent tgtPm (controlled by tgtWho) belong to the
   group a static from srcPm (controlled by srcWho) names? */
function playGroupMatches(G, group, srcWho, srcPm, tgtWho, tgtPm) {
  if (!group || !tgtPm || !tgtPm.card.isCreature) return false;
  if (group.scope === 'you' && tgtWho !== srcWho) return false;
  if (group.scope === 'opp' && tgtWho === srcWho) return false;
  if (group.excludeSelf && tgtPm === srcPm) return false;
  const f = group.filters, c = tgtPm.card;
  if (f.colors.length && !f.colors.some(col => (c.colors || []).indexOf(col) >= 0)) return false;
  if (f.colorless && (c.colors || []).length) return false;
  for (let i = 0; i < f.kinds.length; i++) { if (f.kinds[i] !== 'isCreature' && !c[f.kinds[i]]) return false; }
  if (f.legendary && !c.isLegendary) return false;
  if (f.commander && !tgtPm.isCommander) return false;
  if (f.attacking && !tgtPm.attacking) return false;
  if (f.tapped !== null && !!tgtPm.tapped !== f.tapped) return false;
  if (f.token !== null && !!c.isToken !== f.token) return false;
  for (let i = 0; i < f.subtypes.length; i++) { if (!playSubtypeIn(c.typeLine, f.subtypes[i])) return false; }
  return true;
}

/* The single-permanent filter inside a control condition —
   "a Swamp", "an artifact", "another creature", "a legendary
   creature", "a blue creature". Returns a filters object (same
   shape as a group's) or null when the words are anything more
   complicated ("a face-down creature", "a creature with
   flying", "two or more lands"…). */
function playCondFilter(rawRest) {
  let words = String(rawRest || '').replace(/\s+/g, ' ').trim().toLowerCase().split(/\s+/).filter(Boolean);
  const f = { colors: [], subtypes: [], kinds: [], legendary: false, commander: false, attacking: false, tapped: null, token: null, colorless: false };
  let excludeSelf = false;
  if (words[0] === 'a' || words[0] === 'an' || words[0] === 'the') words.shift();
  if (words[0] === 'another') { excludeSelf = true; words.shift(); }
  if (!words.length) return null;
  const noun = words[words.length - 1];
  if (!PLAY_GROUP_KIND_FLAGS[noun] && noun !== 'permanent' && noun !== 'permanents') {
    /* the last word must be a card kind or a lone subtype
       ("a Swamp" — Swamp is the noun itself) */
    if (words.length > 2) return null;
    f.subtypes.push(noun);
    words = words.slice(0, -1);
  } else {
    if (PLAY_GROUP_KIND_FLAGS[noun]) f.kinds.push(PLAY_GROUP_KIND_FLAGS[noun]);
    words = words.slice(0, -1);
  }
  for (let i = 0; i < words.length; i++) {
    const w = words[i];
    if (PLAY_STATIC_COLORS[w]) { if (f.colors.indexOf(PLAY_STATIC_COLORS[w]) < 0) f.colors.push(PLAY_STATIC_COLORS[w]); }
    else if (w === 'colorless') f.colorless = true;
    else if (w === 'legendary') f.legendary = true;
    else if (w === 'commander') f.commander = true;
    else if (/^[a-z]+$/.test(w) && !f.subtypes.length) f.subtypes.push(w);
    else return null;
  }
  f.excludeSelf = excludeSelf;
  return f;
}

/* Does this permanent match a control-condition filter? (Any
   permanent type — the condition may be about a land.) */
function playCondFilterMatches(f, selfPm, tgtPm) {
  if (!f || !tgtPm) return false;
  if (f.excludeSelf && tgtPm === selfPm) return false;
  const c = tgtPm.card;
  if (f.colors.length && !f.colors.some(col => (c.colors || []).indexOf(col) >= 0)) return false;
  if (f.colorless && (c.colors || []).length) return false;
  for (let i = 0; i < f.kinds.length; i++) { if (!c[f.kinds[i]]) return false; }
  if (f.legendary && !c.isLegendary) return false;
  if (f.commander && !tgtPm.isCommander) return false;
  for (let i = 0; i < f.subtypes.length; i++) { if (!playSubtypeIn(c.typeLine, f.subtypes[i])) return false; }
  return true;
}

/* Parse an "as long as …" condition into a descriptor the
   engine can evaluate EXACTLY from the board, or null when it
   cannot (life totals, whose turn it is, what you control —
   counted or plain — an opponent's board, the source's own
   attacking / equipped state, and control of a named card are
   the checkable set; "a creature died this turn", "you have
   the city's blessing" and everything else stay unclaimed). */
function playStaticCondShape(rawCond) {
  const orig = String(rawCond || '').replace(/\s+/g, ' ').trim().replace(/\.$/, '').replace(/’/g, "'");
  const t = orig.toLowerCase();
  if (!t) return null;
  if (t === "it's your turn" || t === 'it is your turn') return { type: 'turn', neg: false };
  if (t === "it isn't your turn" || t === "it's not your turn" || t === 'it is not your turn') return { type: 'turn', neg: true };
  if (t === 'this creature is attacking' || t === 'this permanent is attacking') return { type: 'self', what: 'attacking' };
  if (t === 'this creature is equipped' || t === 'this permanent is equipped') return { type: 'self', what: 'equipped' };
  let m = t.match(/^your life total is (\d+) or (less|greater|more)$/);
  if (m) return { type: 'life', op: m[2] === 'less' ? '<=' : '>=', n: parseInt(m[1], 10) };
  m = t.match(/^your life total is (less|greater|more) than (\d+)$/);
  if (m) return { type: 'life', op: m[1] === 'less' ? '<' : '>', n: parseInt(m[2], 10) };
  m = t.match(/^(you control|an opponent controls) (.+)$/);
  if (m) {
    const whoC = m[1] === 'you control' ? 'you' : 'opp';
    let rest = m[2];
    let negated = false;
    if (rest.indexOf('no ') === 0) { negated = true; rest = rest.slice(3); }
    const cm = rest.match(/^(\d+|one|two|three|four|five|six|seven|eight|nine|ten) or more (.+)$/);
    if (cm) {
      const n = playNumWord(cm[1]);
      const f2 = playCondFilter(cm[2]);
      if (n && f2 && !negated) return { type: 'control', who: whoC, filter: f2, min: n, negated: false };
      return null;
    }
    const f = playCondFilter(rest);
    if (f) return { type: 'control', who: whoC, filter: f, min: 1, negated: negated };
    /* "you control [Card Name]" — only when the tail is a bare
       name (no article, capitalised in print). Anything else
       that failed the filter parse stays unclaimed. */
    if (whoC === 'you' && !negated && !/^(a|an|the)\s/i.test(rest) && /^[A-Z]/.test(orig.replace(/^you control\s+/i, ''))) {
      return { type: 'controlName', name: orig.replace(/^you control\s+/i, '') };
    }
    return null;
  }
  return null;
}

/* Evaluate a parsed condition descriptor against the live
   board. `who` is the controller of the static's source;
   selfPm is that source permanent. Returns true / false —
   descriptors only exist for exactly-checkable conditions. */
function playEvalStaticCond(G, who, cond, selfPm) {
  if (!cond || !G || !G.players) return false;
  if (cond.type === 'turn') return (G.active === who) !== !!cond.neg;
  if (cond.type === 'life') {
    const life = G.players[who].life;
    if (cond.op === '<=') return life <= cond.n;
    if (cond.op === '>=') return life >= cond.n;
    if (cond.op === '<') return life < cond.n;
    return life > cond.n;
  }
  if (cond.type === 'self') {
    if (!selfPm) return false;
    if (cond.what === 'attacking') return !!selfPm.attacking;
    if (cond.what === 'equipped') return ['you', 'ai'].some(w => G.players[w].battlefield.some(x => x.attachedTo === selfPm.id));
    return false;
  }
  if (cond.type === 'control') {
    const sides = cond.who === 'you' ? [who] : [who === 'you' ? 'ai' : 'you'];
    let count = 0;
    sides.forEach(w => { G.players[w].battlefield.forEach(pm => { if (playCondFilterMatches(cond.filter, selfPm, pm)) count++; }); });
    return cond.negated ? count === 0 : count >= cond.min;
  }
  if (cond.type === 'controlName') {
    const want = cond.name.toLowerCase();
    return G.players[who].battlefield.some(pm => {
      const nm = String(pm.card.name || '').toLowerCase();
      return nm === want || nm.split(',')[0].trim() === want;
    });
  }
  return false;
}

/* Is this subject phrase the source itself ("this creature",
   "this artifact", the card's own name)? */
function playIsSelfSubject(rawPhrase, card, nameFirst) {
  const p = String(rawPhrase || '').replace(/\s+/g, ' ').trim().toLowerCase();
  if (p === 'it' || p === 'this creature' || p === 'this permanent') return true;
  if (/^this [a-z]+$/.test(p)) return true;
  const nm = String((card && card.name) || '').split(' // ')[0].toLowerCase();
  return !!p && (p === nm || p === nm.split(',')[0].trim() || p === String(nameFirst || '').toLowerCase());
}

/* The filter on a cost reducer's subject — "Creature spells",
   "Equipment and Vehicle spells", "Villain spells", "Red
   spells", "Colorless spells", bare "Spells". Returns
   { types, subtypes, colors, colorless, historic } or null.
   The printed list is a UNION (an Equipment spell or a Vehicle
   spell), which is how the match below reads it. */
function playParseSpellFilter(rawSubject) {
  let s = String(rawSubject || '').replace(/\s+/g, ' ').trim().toLowerCase().replace(/(?:^|\s+)spells?$/, '');
  const out = { types: [], subtypes: [], colors: [], colorless: false, historic: false };
  if (!s) return out;
  const parts = s.split(/\s*(?:,| and )\s*/).map(x => x.trim()).filter(Boolean);
  if (!parts.length) return null;
  for (let i = 0; i < parts.length; i++) {
    const w = parts[i];
    if (PLAY_GROUP_KIND_FLAGS[w] && w !== 'land' && w !== 'lands') out.types.push(PLAY_GROUP_KIND_FLAGS[w]);
    else if (PLAY_STATIC_COLORS[w]) { if (out.colors.indexOf(PLAY_STATIC_COLORS[w]) < 0) out.colors.push(PLAY_STATIC_COLORS[w]); }
    else if (w === 'colorless') out.colorless = true;
    else if (w === 'historic') out.historic = true;
    else if (/^[a-z]+$/.test(w)) out.subtypes.push(w);
    else return null;
  }
  return out;
}

/* Does a reducer with these filters apply to this spell card? */
function playReducerMatches(f, card) {
  if (!f || !card) return false;
  const anyFilter = f.types.length || f.subtypes.length || f.colors.length || f.colorless || f.historic;
  if (!anyFilter) return true;
  if (f.types.some(k => !!card[k])) return true;
  if (f.subtypes.some(sub => playSubtypeIn(card.typeLine, sub))) return true;
  if (f.colors.some(col => (card.colors || []).indexOf(col) >= 0)) return true;
  if (f.colorless && !(card.colors || []).length) return true;
  if (f.historic && (card.isArtifact || card.isLegendary || playSubtypeIn(card.typeLine, 'saga'))) return true;
  return false;
}

/* Read a card's STATIC abilities into descriptors:
   { kind: 'anthem', group, p, t, keywords?, protection?, cond, sentence }
   { kind: 'grant', group, keywords, protection, cond, sentence }
   { kind: 'selfbuff', p, t, cond, sentence }
   { kind: 'selfgrant', keywords, protection, cond, sentence }
   { kind: 'costreduce', generic, filters, sentence }
   Trigger sentences, activated lines (a cost colon), equip
   lines and anything carrying "for each" / "until end of turn"
   / a base-P/T setting are never claimed here. A static whose
   "as long as" condition does not parse exactly is not claimed
   at all — the engine never half-applies a static. */
/* ================= v76 (Play abilities batch 11): SCALING
   STATICS, CHARACTERISTIC-DEFINING ABILITIES, BASE-P/T
   SETTINGS, and RESTRICTED LAND MANA =================
   The three named leftovers of batches 1 and 7.

   SCALING ("for each") and CDA ("power and toughness are
   each equal to …") statics share one COUNT vocabulary
   (playParseCountSpec): a count the engine can take EXACTLY
   from the tracked game state — permanents matching a filter
   on either battlefield, cards in a graveyard (by kind,
   subtype, or distinct card types), counters on the source
   itself, attachments on the source, distinct colours or
   basic land types among your permanents, life totals, hand
   sizes, opponents (this is a two-player game: exactly one,
   and the "below half their starting total" test is
   checkable). Anything outside that vocabulary ("different
   Universes", "the greatest mana value among …", named
   non-+1/+1 counter kinds like soul counters) is NOT claimed
   — the sentence stays manual, never approximated.

   BASE-P/T SETTINGS come in three carriers, all feeding the
   layer stack in playEffPower: continuous statics ("Other
   creatures have base power and toughness 2/2"), attachments
   ("Equipped creature has base power and toughness 7/7",
   "Enchanted creature … base power and toughness 0/1"), and
   until-end-of-turn effects ("Target creature has base power
   and toughness 4/4 until end of turn" — these ride the v73
   pm.baseP slot, which cleanup already clears).

   RESTRICTED LAND MANA: a land's "{T}: Add …" lines are
   parsed whole (playParseLandMana) — every colour choice, the
   multi-mana lines ({C}{C}), pain damage, "Activate only if…"
   conditions the board can check, commander-colour-identity
   and Exotic-Orchard colour pools, and "Spend this mana only
   to…" restrictions, which the payment planner now enforces
   per payment (a restricted unit can only pay for a spell /
   ability its restriction names). A restriction or rider the
   engine cannot model is never silently dropped: the mana
   still flows, but tapping the land logs the unmodelled text
   as a note for the player to check by hand. */

/* Parse the thing being counted in a "for each …" or
   "equal to the number of …" phrase (already lowercased,
   trailing period stripped). Returns a count spec or null. */
function playParseCountSpec(rawPhrase) {
  let s = String(rawPhrase || '').replace(/\s+/g, ' ').trim().replace(/\.$/, '');
  if (!s) return null;
  s = s.replace(/^the number of /, '').replace(/^number of /, '');
  if (s === 'your life total') return { of: 'life', scope: 'you' };
  if (s === "each opponent's life total" || s === 'your starting life total') return null;
  if (s === 'basic land types among lands you control') return { of: 'domain', scope: 'you' };
  if (s === 'colors among permanents you control' || s === 'colours among permanents you control' || s === 'color among permanents you control') return { of: 'distinctColors', scope: 'you' };
  if (s === 'card types among cards in your graveyard') return { of: 'graveyardTypes', scope: 'you' };
  if (s === 'opponents') return { of: 'opponents' };
  if (/^opponents whose life total is less than half/.test(s)) return { of: 'opponentsBelowHalf' };
  let m = s.match(/^cards in (your|an opponent's|each opponent's) hand$/);
  if (m) return { of: 'hand', scope: m[1] === 'your' ? 'you' : 'opp' };
  m = s.match(/^(aura and equipment|auras and equipment|auras?|equipment) attached to (it|this creature|this permanent)$/);
  if (m) return { of: 'attachments' };
  m = s.match(/^(\+1\/\+1 counters?|-1\/-1 counters?|counters?) on (this creature|this permanent|this equipment|this aura|it|this land)$/i);
  if (m) {
    const kind = m[1].indexOf('+1/+1') === 0 ? 'plus' : (m[1].indexOf('-1/-1') === 0 ? 'minus' : 'any');
    return { of: 'countersOnSelf', counterKind: kind };
  }
  /* a NAMED counter kind the engine does not track ("soul
     counters on this Equipment", "charge counters on it") is
     not the same as "counters" — never claim it. */
  if (/counters? on (this|it)\b/.test(s)) return null;
  m = s.match(/^(.+?) cards? in (your|an opponent's) graveyard$/);
  if (m) {
    const f = playCountFilter(m[1]);
    if (f) return { of: 'graveyard', scope: m[2] === 'your' ? 'you' : 'opp', filter: f };
  }
  if (s === 'cards in your graveyard') return { of: 'graveyard', scope: 'you', filter: { kinds: [], subtypes: [], colors: [], legendary: false, token: null, colorless: false, excludeSelf: false } };
  m = s.match(/^other creatures? on the battlefield named (.+)$/);
  if (m) return { of: 'named', name: m[1], excludeSelf: true };
  m = s.match(/^creatures? on the battlefield named (.+)$/);
  if (m) return { of: 'named', name: m[1], excludeSelf: false };
  m = s.match(/^(other )?(.+?) (you control|an opponent controls|your opponents control)$/);
  if (m) {
    const f = playCountFilter(m[2]);
    if (!f) return null;
    if (m[1]) f.excludeSelf = true;
    return { of: 'permanents', scope: m[3] === 'you control' ? 'you' : 'opp', filter: f };
  }
  return null;
}

/* The filter inside a counted phrase — "legendary creatures",
   "Swamps", "artifact and/or enchantment", "permanents".
   Same grammar discipline as playCondFilter: any word the
   filter cannot place exactly fails the whole count. */
function playCountFilter(rawWords) {
  let words = String(rawWords || '').replace(/\s+/g, ' ').trim().toLowerCase().split(/\s+/).filter(Boolean);
  const f = { kinds: [], subtypes: [], colors: [], legendary: false, token: null, colorless: false, excludeSelf: false };
  words = words.filter(w => w !== 'and/or' && w !== 'and' && w !== 'or');
  if (!words.length) return null;
  const noun = words[words.length - 1];
  if (PLAY_GROUP_KIND_FLAGS[noun]) { f.kinds.push(PLAY_GROUP_KIND_FLAGS[noun]); words = words.slice(0, -1); }
  else if (noun === 'permanent' || noun === 'permanents') { words = words.slice(0, -1); }
  else if (words.length === 1) { f.subtypes.push(noun); words = []; }
  else if (noun === 'cards' || noun === 'card') { words = words.slice(0, -1); }
  else return null;
  for (let i = 0; i < words.length; i++) {
    const w = words[i];
    if (PLAY_GROUP_KIND_FLAGS[w]) { if (f.kinds.indexOf(PLAY_GROUP_KIND_FLAGS[w]) < 0) f.kinds.push(PLAY_GROUP_KIND_FLAGS[w]); }
    else if (PLAY_STATIC_COLORS[w]) { if (f.colors.indexOf(PLAY_STATIC_COLORS[w]) < 0) f.colors.push(PLAY_STATIC_COLORS[w]); }
    else if (w === 'colorless') f.colorless = true;
    else if (w === 'legendary') f.legendary = true;
    else if (w === 'token') f.token = true;
    else if (w === 'nontoken') f.token = false;
    else if (/^[a-z]+$/.test(w)) { if (f.subtypes.indexOf(w) < 0) f.subtypes.push(w); }
    else return null;
  }
  return f;
}

function playCountFilterMatches(f, selfPm, pm) {
  if (!f || !pm) return false;
  if (f.excludeSelf && pm === selfPm) return false;
  const c = pm.card || pm;
  /* the kind list is a UNION — a counted phrase names
     alternatives ("artifact and/or enchantment you control"
     counts a permanent that is either), never a conjunction. */
  if (f.kinds.length && !f.kinds.some(k => !!c[k])) return false;
  if (f.colors.length && !f.colors.some(col => (c.colors || []).indexOf(col) >= 0)) return false;
  if (f.colorless && (c.colors || []).length) return false;
  if (f.legendary && !c.isLegendary) return false;
  if (f.token !== null && !!c.isToken !== f.token) return false;
  for (let i = 0; i < f.subtypes.length; i++) { if (!playSubtypeIn(c.typeLine, f.subtypes[i])) return false; }
  return true;
}

/* Take a parsed count against the LIVE game state. `who` is
   the controller of the static's source; selfPm is that
   source permanent (the thing "this creature" / "it" means,
   and the permanent excludeSelf is measured against). */
function playCountOf(G, who, spec, selfPm) {
  if (!spec || !G || !G.players) return 0;
  const foe = who === 'you' ? 'ai' : 'you';
  if (spec.of === 'life') return G.players[spec.scope === 'opp' ? foe : who].life;
  if (spec.of === 'hand') return G.players[spec.scope === 'opp' ? foe : who].hand.length;
  if (spec.of === 'opponents') return 1; /* a two-player game has exactly one opponent */
  if (spec.of === 'opponentsBelowHalf') {
    const o = G.players[foe];
    return (o.life * 2 < (o.startLife || 20)) ? 1 : 0;
  }
  if (spec.of === 'domain') {
    const seen = {};
    G.players[who].battlefield.forEach(pm => {
      if (!pm.card.isLand) return;
      ['plains', 'island', 'swamp', 'mountain', 'forest'].forEach(b => { if (playSubtypeIn(pm.card.typeLine, b)) seen[b] = 1; });
    });
    return Object.keys(seen).length;
  }
  if (spec.of === 'distinctColors') {
    const seen = {};
    G.players[who].battlefield.forEach(pm => { (pm.card.colors || []).forEach(c => { seen[c] = 1; }); });
    return Object.keys(seen).length;
  }
  if (spec.of === 'graveyardTypes') {
    const seen = {};
    G.players[who].graveyard.forEach(c => {
      ['creature', 'artifact', 'enchantment', 'instant', 'sorcery', 'land', 'planeswalker'].forEach(t => {
        if (new RegExp('\\b' + t + '\\b', 'i').test(c.typeLine || '')) seen[t] = 1;
      });
    });
    return Object.keys(seen).length;
  }
  if (spec.of === 'graveyard') {
    const P = G.players[spec.scope === 'opp' ? foe : who];
    return P.graveyard.filter(c => playCountFilterMatches(spec.filter, selfPm, c)).length;
  }
  if (spec.of === 'countersOnSelf') {
    if (!selfPm) return 0;
    if (spec.counterKind === 'plus') return selfPm.counters || 0;
    if (spec.counterKind === 'minus') return selfPm.minusCounters || 0;
    return (selfPm.counters || 0) + (selfPm.minusCounters || 0);
  }
  if (spec.of === 'attachments') {
    if (!selfPm) return 0;
    let n = 0;
    ['you', 'ai'].forEach(w => { G.players[w].battlefield.forEach(pm => { if (pm.attachedTo === selfPm.id) n++; }); });
    return n;
  }
  if (spec.of === 'named') {
    let n = 0;
    ['you', 'ai'].forEach(w => {
      G.players[w].battlefield.forEach(pm => {
        if (spec.excludeSelf && pm === selfPm) return;
        if (pm.card.name === spec.name || String(pm.card.name || '').toLowerCase() === spec.name) n++;
      });
    });
    return n;
  }
  if (spec.of === 'permanents') {
    const scopes = spec.scope === 'opp' ? [foe] : [who];
    let n = 0;
    scopes.forEach(w => { G.players[w].battlefield.forEach(pm => { if (playCountFilterMatches(spec.filter, selfPm, pm)) n++; }); });
    return n;
  }
  return 0;
}

function playParseStatics(card) {
  if (!card || card.isSplit) return [];
  const out = [];
  const sentences = [];
  String(card.oracleText || '').split('\n').forEach(line => {
    const clean = line.replace(/\([^)]*\)/g, ' ').replace(/\s+/g, ' ').trim();
    if (clean) (clean.match(/[^.]+\./g) || [clean]).forEach(s2 => sentences.push(s2.trim()));
  });
  const nameFirst = String(card.name || '').split(' // ')[0];
  sentences.forEach(sRaw => {
    const s = sRaw.replace(/\.$/, '').trim();
    if (!s) return;
    if (/^(when|whenever|at)\b/i.test(s)) return;
    if (s.indexOf(':') >= 0) return;
    if (/^equip\b/i.test(s)) return;
    let body = s, cond = null, condBad = false;
    const am = s.match(/^(.*?)\s+as long as\s+(.+)$/i);
    if (am) {
      body = am[1].trim();
      cond = playStaticCondShape(am[2].trim());
      if (!cond) condBad = true;
    }
    if (!am) {
      const rm = body.match(/^(.+?)\s+you cast cost \{(\d+)\} less to cast$/i);
      if (rm) {
        const f = playParseSpellFilter(rm[1]);
        if (f) out.push({ kind: 'costreduce', generic: parseInt(rm[2], 10), filters: f, sentence: sRaw });
        return;
      }
    }
    /* v76: a characteristic-defining ability — "<Name>'s power
       and toughness are each equal to <count>" (and the
       power-only / toughness-only forms). Self only, and only
       as the sentence's WHOLE claim: a sentence that also does
       something else ("…and its toughness is equal to that
       number plus 1") fails the count parse and stays
       unclaimed rather than half-claimed. */
    if (!cond) {
      let cm = body.match(/^(.+?)'s power and toughness are each equal to (.+)$/i) ||
        body.match(/^(.+?)'s power is equal to (.+)$/i) ||
        body.match(/^(.+?)'s toughness is equal to (.+)$/i);
      if (cm) {
        const subj = cm[1].trim().toLowerCase();
        const shortName = nameFirst.split(',')[0].trim().toLowerCase();
        const isSelf = subj === 'this creature' || subj === 'this token' || subj === 'this permanent' ||
          subj === nameFirst.toLowerCase() || subj === shortName;
        if (isSelf) {
          const cnt = playParseCountSpec(cm[2]);
          if (cnt) {
            const stats = /power and toughness/i.test(cm[0]) ? 'both' : (/power is equal/i.test(cm[0]) ? 'power' : 'toughness');
            out.push({ kind: 'cda', count: cnt, stats: stats, sentence: sRaw });
          }
        }
        return;
      }
    }
    /* v76: SCALING buffs — "<group/self> gets +N/+M for each
       <count>". Claimed only when the count parses exactly
       (playParseCountSpec); the refresh pass re-takes the
       count from the live board every time, so the buff moves
       as the counted things come and go. */
    {
      const sm = body.match(/^(.+?)\s+gets?\s+([+-]?\d+)\/([+-]?\d+)\s+for each\s+(.+?)(?:\s+and\s+(?:have|has)\s+(.+))?$/i);
      if (sm) {
        if (condBad) return;
        const cnt = playParseCountSpec(sm[4]);
        if (!cnt) return;
        let kw = null;
        if (sm[5] != null) { kw = playParseKwList(sm[5]); if (!kw) return; }
        const grp = playParseGroupPhrase(sm[1]);
        if (grp) {
          const d = { kind: 'scale', group: grp, p: parseInt(sm[2], 10), t: parseInt(sm[3], 10), count: cnt, cond: cond, sentence: sRaw };
          if (kw) { d.keywords = kw.keywords; d.protection = kw.protection; }
          out.push(d);
          return;
        }
        if (playIsSelfSubject(sm[1], card, nameFirst)) {
          const d = { kind: 'scaleself', p: parseInt(sm[2], 10), t: parseInt(sm[3], 10), count: cnt, cond: cond, sentence: sRaw };
          if (kw) { d.keywords = kw.keywords; d.protection = kw.protection; }
          out.push(d);
          return;
        }
        return;
      }
    }
    /* v76: base-P/T SETTING statics — "<group> have base power
       and toughness N/M" (Kudo and kin), and the conditional
       self form. An UNCONDITIONAL self form is not a printed
       static shape (it would be a CDA), so — like selfbuff —
       only the conditional self form is claimed. */
    {
      /* Kudo's form carries a type-adding rider ("…and are
         Bears in addition to their other types") — the base
         SETTING is claimed exactly; the type change itself is
         not modelled (it is not a P/T fact) and the audit
         classifier charges it separately. */
      const bm = body.match(/^(.+?)\s+have base power and toughness (\d+)\/(\d+)(?:\s+and are [a-z]+s? in addition to their other types)?$/i) ||
        body.match(/^(.+?)\s+has base power and toughness (\d+)\/(\d+)$/i);
      if (bm) {
        if (condBad) return;
        let grp = playParseGroupPhrase(bm[1]);
        if (!grp) {
          /* Kudo's printed form — "Other creatures have base
             power and toughness 2/2" — names NO controller:
             in the rules that is every other creature on the
             battlefield, both players'. The group-phrase
             reader requires an explicit scope, so the
             scopeless bare-creatures form is built here. */
          const bare = bm[1].trim().toLowerCase();
          if (bare === 'other creatures' || bare === 'all creatures' || bare === 'creatures') {
            grp = { scope: 'all', excludeSelf: bare === 'other creatures', filters: { colors: [], subtypes: [], kinds: ['isCreature'], legendary: false, commander: false, attacking: false, tapped: null, token: null, colorless: false } };
          }
        }
        if (grp) { out.push({ kind: 'baseset', group: grp, p: parseInt(bm[2], 10), t: parseInt(bm[3], 10), cond: cond, sentence: sRaw }); return; }
        if (playIsSelfSubject(bm[1], card, nameFirst)) {
          if (cond) out.push({ kind: 'selfbaseset', p: parseInt(bm[2], 10), t: parseInt(bm[3], 10), cond: cond, sentence: sRaw });
          return;
        }
        return;
      }
    }
    let m = body.match(/^(.+?)\s+gets?\s+([+-]?\d+)\/([+-]?\d+)(?:\s+and\s+(?:have|has)\s+(.+))?$/i);
    if (m) {
      if (condBad) return;
      const grp = playParseGroupPhrase(m[1]);
      if (grp) {
        const d = { kind: 'anthem', group: grp, p: parseInt(m[2], 10), t: parseInt(m[3], 10), cond: cond, sentence: sRaw };
        if (m[4] != null) {
          const kw = playParseKwList(m[4]);
          if (!kw) return;
          d.keywords = kw.keywords; d.protection = kw.protection;
        }
        out.push(d);
        return;
      }
      if (playIsSelfSubject(m[1], card, nameFirst)) {
        /* an unconditional self "gets +N/+M" sentence is not a
           printed static shape (the real ones are conditional
           or scaling) — only the conditional form is claimed */
        if (cond) out.push({ kind: 'selfbuff', p: parseInt(m[2], 10), t: parseInt(m[3], 10), cond: cond, sentence: sRaw });
        return;
      }
      return;
    }
    m = body.match(/^(.+?)\s+(?:have|has)\s+(.+)$/i);
    if (m) {
      if (condBad) return;
      const kw = playParseKwList(m[2]);
      if (!kw) return;
      const grp = playParseGroupPhrase(m[1]);
      if (grp) { out.push({ kind: 'grant', group: grp, keywords: kw.keywords, protection: kw.protection, cond: cond, sentence: sRaw }); return; }
      if (playIsSelfSubject(m[1], card, nameFirst)) {
        /* an unconditional self "has …" is the v67 keyword
           parser's claim, not this one's — only the conditional
           form ("has flying as long as …") is claimed here */
        if (cond) out.push({ kind: 'selfgrant', keywords: kw.keywords, protection: kw.protection, cond: cond, sentence: sRaw });
        return;
      }
      return;
    }
  });
  return out;
}

/* Recompute every creature's static P/T bonus and static
   keyword grants from the CURRENT board. Called at the end of
   playRefreshEquip, so every existing refresh point (entering,
   leaving, equipping, both combat steps) keeps statics current
   too — a lord that dies stops buffing before the next check,
   because the death sweep re-runs this between passes. */
function playRefreshStatics(G) {
  if (!G || !G.players) return;
  const addKw = (tgt, d) => {
    (d.keywords || []).forEach(k => { if (tgt.staticKw.indexOf(k) < 0) tgt.staticKw.push(k); });
    (d.protection || []).forEach(q => { if (tgt.staticProt.indexOf(q) < 0) tgt.staticProt.push(q); });
  };
  ['you', 'ai'].forEach(w => {
    const P = G.players[w];
    if (!P) return;
    P.battlefield.forEach(pm => {
      pm.staticP = 0; pm.staticT = 0; pm.staticKw = []; pm.staticProt = [];
      /* v76: the layered base values are recomputed here too */
      pm.cdaP = null; pm.cdaT = null; pm.baseSetP = null; pm.baseSetT = null;
    });
  });
  ['you', 'ai'].forEach(srcWho => {
    const SP = G.players[srcWho];
    if (!SP) return;
    SP.battlefield.forEach(src => {
      (src.card.statics || []).forEach(d => {
        if (d.kind === 'costreduce') return;
        if (d.cond && !playEvalStaticCond(G, srcWho, d.cond, src)) return;
        if (d.kind === 'selfbuff') { if (src.card.isCreature) { src.staticP += d.p; src.staticT += d.t; } return; }
        if (d.kind === 'selfgrant') { if (src.card.isCreature) addKw(src, d); return; }
        /* v76: a characteristic-defining ability sets the
           SOURCE's own base value from a live count (Serra
           Avatar and kin). It applies to the permanent itself
           whatever its printed type — the count is the value. */
        if (d.kind === 'cda') {
          const v = playCountOf(G, srcWho, d.count, src);
          if (d.stats === 'both' || d.stats === 'power') src.cdaP = v;
          if (d.stats === 'both' || d.stats === 'toughness') src.cdaT = v;
          return;
        }
        if (d.kind === 'scaleself') {
          if (src.card.isCreature) {
            const n = playCountOf(G, srcWho, d.count, src);
            src.staticP += d.p * n; src.staticT += d.t * n;
            if (d.keywords) addKw(src, d);
          }
          return;
        }
        if (d.kind === 'selfbaseset') { if (src.card.isCreature) { src.baseSetP = d.p; src.baseSetT = d.t; } return; }
        ['you', 'ai'].forEach(tWho => {
          G.players[tWho].battlefield.forEach(tgt => {
            if (!playGroupMatches(G, d.group, srcWho, src, tWho, tgt)) return;
            if (d.kind === 'anthem') { tgt.staticP += d.p; tgt.staticT += d.t; }
            /* v76: a scaling anthem — the count is re-taken
               for every target (an "other creatures" count
               differs per target only through excludeSelf,
               which playCountOf measures against the TARGET
               for group counts: the counted set is the
               source's controller's board, self = target). */
            if (d.kind === 'scale') {
              const n = playCountOf(G, srcWho, d.count, tgt);
              tgt.staticP += d.p * n; tgt.staticT += d.t * n;
            }
            /* v76: a base-P/T setting — assignment, not
               addition: when two settings name the same
               creature, the one from the permanent LATER in
               battlefield order wins (the game's stated
               approximation of the timestamp rule). */
            if (d.kind === 'baseset') { tgt.baseSetP = d.p; tgt.baseSetT = d.t; }
            if (d.keywords) addKw(tgt, d);
          });
        });
      });
    });
  });
}

/* The generic cost reduction `who` gets on `card` from every
   reducer permanent they control, with the source names (a
   reduction is never silent). Generic only, floored at 0 by
   the caller; coloured pips and X are never reduced. */
function playCostReduction(G, who, card) {
  if (!G || !G.players || !card) return { amount: 0, names: [] };
  let amount = 0;
  const names = [];
  G.players[who].battlefield.forEach(pm => {
    (pm.card.statics || []).forEach(d => {
      if (d.kind !== 'costreduce') return;
      if (playReducerMatches(d.filters, card)) {
        amount += d.generic;
        if (names.indexOf(pm.card.name) < 0) names.push(pm.card.name);
      }
    });
  });
  return { amount: amount, names: names };
}

function playReducedCost(G, who, card, cost) {
  const red = playCostReduction(G, who, card);
  if (!red.amount || !cost) return cost;
  return { generic: Math.max(0, (cost.generic || 0) - red.amount), pips: cost.pips, x: cost.x, reducedBy: red.amount, reducedNames: red.names };
}

/* playTryPay for a SPELL: the v65 planner over the reduced
   cost, so the UI, the AI and the counter window all quote the
   price the cast will actually charge. */
/* v76: WHY a spell can't be paid for, when the reason is a
   mana RESTRICTION rather than a shortage: if the payment
   succeeds with restrictions ignored but fails with them
   enforced, name the restricted sources. Returns null when
   the payment works, or when it fails for plain lack of mana
   (the caller then shows the usual "Not enough mana yet.").
   This is the v71 rule applied to affordability: a spell the
   planner can't legally pay for says why, in place. */
function playUnpayableReason(G, who, card, cost, payFor) {
  const P = G.players[who];
  if (!P || !cost) return null;
  const eff = playReducedCost(G, who, card, cost);
  if (playPlanPayment(P, eff, { G: G, who: who, payFor: payFor })) return null;
  if (!playPlanPayment(P, eff, { G: G, who: who, payFor: payFor, ignoreRestrict: true })) return null;
  const names = [];
  playManaSources(P, { G: G, who: who }).forEach(s => {
    s.options.forEach(o => {
      if (o.restrict && !playRestrictLegal(o.restrict, payFor, o.chosenType)) {
        const line = s.pm.card.name + ' — ' + o.restrict.label;
        if (names.indexOf(line) < 0) names.push(line);
      }
    });
  });
  if (!names.length) return null;
  return 'Your mana can’t legally pay for this — restricted mana doesn’t fit it: ' + names.join('; ') + '.';
}

function playTryPayCard(G, who, card, cost, payFor) {
  /* v76: payFor (optional) is the planner's restriction
     context — { kind: 'spell', card } for a cast. Without it
     the check is the pre-v76 permissive one. */
  const ctx = { G: G, who: who };
  if (payFor) ctx.payFor = payFor;
  return playTryPay(G.players[who], playReducedCost(G, who, card, cost), ctx);
}

/* Does a source card match a protection quality? Colours by the
   card's colour list, card kinds by its type flags, creature
   types by the type line. Qualities in shapes this cannot check
   exactly ("the chosen color", "your opponents' commanders"…)
   simply never match — the protection then does nothing, rather
   than something wrong. */
function playProtMatches(src, q) {
  if (!src || !q) return false;
  q = String(q).toLowerCase().trim();
  if (q === 'everything') return true;
  const COLORQ = { white: 'W', blue: 'U', black: 'B', red: 'R', green: 'G' };
  if (COLORQ[q]) return (src.colors || []).indexOf(COLORQ[q]) >= 0;
  if (q === 'all colors' || q === 'each color') return (src.colors || []).length > 0;
  if (q.indexOf('spell') >= 0) return (src.isInstant || src.isSorcery) && (src.colors || []).length > 0;
  if (q === 'artifacts') return !!src.isArtifact;
  if (q === 'creatures') return !!src.isCreature;
  if (q === 'enchantments') return !!src.isEnchantment;
  if (q === 'instants') return !!src.isInstant;
  if (q === 'sorceries') return !!src.isSorcery;
  if (q === 'planeswalkers') return !!src.isPlaneswalker;
  if (q === 'lands') return !!src.isLand;
  const sub = q.replace(/s$/, '');
  const cap = sub.charAt(0).toUpperCase() + sub.slice(1);
  return new RegExp('\\b' + cap.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\b').test(src.typeLine || '');
}

/* A permanent's EFFECTIVE keywords: its own, plus any an attached
   Equipment grants (playRefreshEquip keeps pm.grantedKw current).
   Falls back to the v66 first/double strike flags for a card that
   never went through the v67 normalise. */
function playKwOf(pm) {
  let base = pm.card.keywords;
  if (!base) {
    base = [];
    if (pm.card.firstStrike) base.push('first strike');
    if (pm.card.doubleStrike) base.push('double strike');
  }
  const out = base.slice();
  (pm.grantedKw || []).forEach(k => { if (out.indexOf(k) < 0) out.push(k); });
  /* v72: keywords a static ability grants this creature
     (playRefreshStatics keeps pm.staticKw current) count
     exactly like its own — blocking legality, combat, the tile
     badge and the zoom all read through here. */
  (pm.staticKw || []).forEach(k => { if (out.indexOf(k) < 0) out.push(k); });
  return out;
}
function playHasKw(pm, kw) { return !!pm && playKwOf(pm).indexOf(kw) >= 0; }
function playCardHasKw(card, kw) { return !!card && (card.keywords || []).indexOf(kw) >= 0; }
function playProtList(pm) { return (pm.card.protection || []).concat(pm.grantedProt || []).concat(pm.staticProt || []); }
function playHasProtFrom(pm, srcCard) { return playProtList(pm).some(q => playProtMatches(srcCard, q)); }

/* Can a spell or ability controlled by srcWho, from source card
   srcCard, legally target this permanent right now? The targeting
   slice of protection (can't be targeted by matching sources),
   hexproof (opponents' spells/abilities only) and shroud (no
   one's). Used by the UI's target taps, the AI's target picks,
   and as a backstop when an effect resolves. */
function playTargetLegal(G, srcWho, srcCard, tgtWho, tgtPm) {
  if (!tgtPm) return { ok: false, reason: 'That target is already gone.' };
  if (playHasProtFrom(tgtPm, srcCard)) return { ok: false, reason: tgtPm.card.name + ' has protection from that — it can’t be targeted by it.' };
  if (srcWho !== tgtWho && playHasKw(tgtPm, 'hexproof')) return { ok: false, reason: tgtPm.card.name + ' has hexproof — an opponent’s spells and abilities can’t target it.' };
  if (playHasKw(tgtPm, 'shroud')) return { ok: false, reason: tgtPm.card.name + ' has shroud — no spell or ability can target it.' };
  return { ok: true };
}

/* Can blockerPm legally block attackerPm? The evasion table:
   flying (flying/reach only), reach answers flying, shadow (both
   directions), horsemanship, fear (artifact or black), intimidate
   (artifact or shared colour), skulk (no greater power), plain
   "can't be blocked", and protection (a creature can't be blocked
   by a source it has protection from). Menace is NOT here — it is
   a count rule, checked where blocks are totalled. Reasons are
   plain sentences for the UI's notice line. */
function playCanBlock(G, dWho, bPm, aWho, aPm) {
  const no = reason => ({ ok: false, reason: reason });
  if (!bPm || !bPm.card.isCreature) return no('Only a creature can block.');
  if (bPm.tapped) return no(bPm.card.name + ' is tapped — a tapped creature can’t block.');
  if (playHasKw(aPm, 'unblockable')) return no(aPm.card.name + ' can’t be blocked.');
  const aShadow = playHasKw(aPm, 'shadow'), bShadow = playHasKw(bPm, 'shadow');
  if (aShadow && !bShadow) return no(aPm.card.name + ' has shadow — only a creature with shadow can block it.');
  if (bShadow && !aShadow) return no(bPm.card.name + ' has shadow — it can only block creatures with shadow.');
  if (playHasKw(aPm, 'horsemanship') && !playHasKw(bPm, 'horsemanship')) return no(aPm.card.name + ' has horsemanship — only a creature with horsemanship can block it.');
  if (playHasKw(aPm, 'flying') && !playHasKw(bPm, 'flying') && !playHasKw(bPm, 'reach')) return no(aPm.card.name + ' has flying — only a creature with flying or reach can block it.');
  if (playHasKw(aPm, 'fear') && !bPm.card.isArtifact && (bPm.card.colors || []).indexOf('B') < 0) return no(aPm.card.name + ' has fear — only an artifact creature or a black creature can block it.');
  if (playHasKw(aPm, 'intimidate') && !bPm.card.isArtifact && !(bPm.card.colors || []).some(c => (aPm.card.colors || []).indexOf(c) >= 0)) return no(aPm.card.name + ' has intimidate — only an artifact creature or one that shares a colour with it can block it.');
  if (playHasKw(aPm, 'skulk') && playEffPower(bPm) > playEffPower(aPm)) return no(aPm.card.name + ' has skulk — a creature with greater power can’t block it.');
  if (playHasProtFrom(aPm, bPm.card)) return no(aPm.card.name + ' has protection from that — a creature like ' + bPm.card.name + ' can’t block it.');
  return { ok: true };
}

/* Log grammar: the human's name is "You", so name-led lines pick
   the verb form by player — second person for Jakson ("You untap
   everything"), third person for the AI ("Practice AI untaps
   everything"). */
function playVerb(who, second, third) { return who === 'you' ? second : third; }

function playNormalizeCard(raw) {
  let face = raw || {};
  if (!face.image_uris && Array.isArray(raw.card_faces) && raw.card_faces.length) {
    const f0 = raw.card_faces[0];
    face = Object.assign({}, raw, f0, { image_uris: f0.image_uris || raw.image_uris });
    face.name = raw.name; // keep the full card name, not just the front face's
  }
  const typeLine = face.type_line || '';
  const oracle = face.oracle_text || '';
  const isLand = /\bLand\b/.test(typeLine);
  const isCreature = /\bCreature\b/.test(typeLine);
  let produced = null;
  if (isLand) {
    if (Array.isArray(face.produced_mana) && face.produced_mana.length) {
      produced = face.produced_mana.slice();
    } else {
      produced = [];
      Object.keys(PLAY_BASIC_MANA).forEach(sub => {
        if (typeLine.indexOf(sub) >= 0) produced.push(PLAY_BASIC_MANA[sub]);
      });
      if (!produced.length) {
        const m = oracle.match(/\{T\}:\s*Add \{([WUBRGC])\}/i);
        if (m) produced = [m[1].toUpperCase()];
        else if (/add one mana of any color/i.test(oracle)) produced = ['W', 'U', 'B', 'R', 'G'];
        else produced = ['C'];
      }
    }
  }
  const pw = parseInt(face.power, 10), tw = parseInt(face.toughness, 10);
  const norm = {
    name: face.name || 'Unknown card',
    manaCost: face.mana_cost || '',
    cost: playParseManaCost(face.mana_cost || ''),
    cmc: Number(face.cmc) || 0,
    typeLine: typeLine,
    oracleText: oracle,
    power: isNaN(pw) ? null : pw,
    toughness: isNaN(tw) ? null : tw,
    image: (face.image_uris && (face.image_uris.small || face.image_uris.normal)) || '',
    imageLarge: (face.image_uris && (face.image_uris.normal || face.image_uris.large)) || '',
    colors: face.colors || [],
    isLand: isLand,
    isCreature: isCreature,
    isLegendary: /\bLegendary\b/.test(typeLine),
    isEquipment: /\bEquipment\b/.test(typeLine),
    isArtifact: /\bArtifact\b/.test(typeLine),
    isEnchantment: /\bEnchantment\b/.test(typeLine),
    isInstant: /\bInstant\b/.test(typeLine),
    isSorcery: /\bSorcery\b/.test(typeLine),
    isPlaneswalker: /\bPlaneswalker\b/.test(typeLine),
    producedMana: produced
  };
  /* v70: SPLIT cards (layout 'split' — Find // Finality, the
     Duskmourn Rooms) are two half-cards in one physical card.
     Scryfall's top-level object for them carries the COMBINED
     mana cost ("{B/G}{B/G} // {4}{B}{G}"), the combined type
     line and NO oracle text of its own — and because split
     cards DO carry top-level image_uris, the card_faces merge
     at the top of this function never runs for them. Before
     v70 the engine therefore charged the sum of both halves
     (8 mana for Find // Finality, whose halves cost 2 and 6)
     and read no text at all: the live v69 defect, "Find //
     Finality stays uncastable at 4 lands". Now each face is
     normalized on its own and rides along on norm.faces;
     casting picks ONE face and pays that face's own cost (see
     playCast). The whole-card fields stay as display values:
     the combined cost string on the tile, oracleText as the
     two halves' text joined for the zoom view. The ability
     parsers refuse the whole card (the guards below and in
     playParseEffect / playParseEtb / the trigger parsers) —
     a face is the unit they read. */
  norm.isSplit = false;
  norm.faces = null;
  if (raw && raw.layout === 'split' && Array.isArray(raw.card_faces) && raw.card_faces.length >= 2) {
    norm.isSplit = true;
    norm.faces = raw.card_faces.map(f => playNormalizeCard(f));
    norm.oracleText = norm.faces.map(f2 => f2.name + ' (' + (f2.manaCost || 'no mana cost') + ') — ' + f2.oracleText).join('\n');
  }
  /* v74: MODAL double-faced cards (layout 'modal_dfc' — a spell
     on one face, a land on the other, in either order) get the
     same face model as split cards: norm.faces carries each
     face normalised on its own, and play / cast picks ONE face
     at its own cost — the unchosen face simply does not exist
     for that card (playCast / playPlayLand). The whole-card
     fields stay the FRONT face's (the merge at the top of this
     function), which is also what the classifier reads.
     TRANSFORM cards (layout 'transform' — werewolves and kin)
     are deliberately NOT given faces: only the front face ever
     plays. Their triggers are mostly the day/night machinery
     or "if no spells were cast last turn" conditions this
     engine does not track, so transforming is deferred (named
     in "How it plays"); the front face's own text is read
     exactly, and the back face's text never leaks into it —
     the merge above takes card_faces[0] only. */
  norm.isMdfc = false;
  norm.isTransform = !!(raw && raw.layout === 'transform');
  norm.layout = (raw && raw.layout) || 'normal';
  if (raw && raw.layout === 'modal_dfc' && Array.isArray(raw.card_faces) && raw.card_faces.length >= 2) {
    norm.isMdfc = true;
    norm.faces = raw.card_faces.map(f => playNormalizeCard(f));
  }
  /* v74: the printed starting loyalty of a planeswalker face
     (Scryfall carries it as a string; '*'-style loyalties stay
     null and the walker enters with no counter claim). */
  norm.loyalty = (face.loyalty != null && !isNaN(parseInt(face.loyalty, 10))) ? parseInt(face.loyalty, 10) : null;
  /* v65: the two batch-1 ability parses ride on the normalized
     card so every payment / land-play path sees them. */
  norm.entersTapped = norm.isSplit ? null : playParseEntersTapped(norm);
  norm.manaAbility = norm.isSplit ? null : playParseManaAbility(norm);
  /* v76: a commander's colour identity (for Command Tower /
     Path of Ancestry mana) and a land's fully parsed mana —
     restrictions, conditions, pain, riders (playParseLandMana).
     landMana null = the producedMana fallback, unchanged. */
  norm.colorIdentity = (face.color_identity && face.color_identity.length) ? face.color_identity.slice()
    : ((face.colors && face.colors.length) ? face.colors.slice() : []);
  norm.landMana = (norm.isLand && !norm.isSplit) ? playParseLandMana(norm) : null;
  /* v66: the combat damage steps consult first strike / double
     strike. v67: those two booleans are now sourced from the full
     keyword parse (playParseKeywordInfo), so a card whose text
     merely GRANTS a keyword no longer reads as having it itself,
     and the rest of the bundle (evasion, trample, lifelink,
     deathtouch, menace, defender, indestructible, hexproof,
     shroud, protection…) rides along on the same parse. */
  const kwInfo = norm.isSplit
    ? { keywords: norm.faces[0].keywords.slice(), protection: norm.faces[0].protection.slice() }
    : playParseKeywordInfo(norm);
  norm.keywords = kwInfo.keywords;
  norm.protection = kwInfo.protection;
  norm.equipGrants = norm.isSplit ? { keywords: [], protection: [] } : playParseEquipGrants(norm);
  /* v72: static / continuous abilities (anthems, group keyword
     grants, conditional self buffs and grants, cost reducers),
     parsed once here and applied by playRefreshStatics. */
  norm.statics = norm.isSplit ? [] : playParseStatics(norm);
  /* v74: AURAS. The "Enchant …" line becomes a target spec
     (playParseAuraTarget), and the "Enchanted creature gets /
     has …" sentences become a grant bundle (playParseAuraGrants)
     that playRefreshEquip applies to the host while the aura is
     attached — the same plumbing Equipment uses. Totem armor is
     a flag the destruction paths consult. A split whole card is
     never an aura itself (a face could be, and faces carry
     their own parses from their own normalise). */
  norm.isAura = /\bAura\b/.test(typeLine);
  norm.auraTarget = (norm.isSplit || !norm.isAura) ? null : playParseAuraTarget(norm);
  const auraGr = (norm.isSplit || !norm.isAura) ? { p: 0, t: 0, keywords: [], protection: [] } : playParseAuraGrants(norm);
  norm.auraBonus = { p: auraGr.p, t: auraGr.t };
  norm.auraGrants = { keywords: auraGr.keywords, protection: auraGr.protection };
  norm.totemArmor = !!norm.isAura && /\btotem armor\b/i.test(oracle);
  norm.doubleStrike = kwInfo.keywords.indexOf('double strike') >= 0;
  norm.firstStrike = kwInfo.keywords.indexOf('first strike') >= 0;
  /* v75: Saga chapters and Vehicle crew ride on the
     normalised card like every other parse. */
  norm.saga = playParseSaga(norm);
  norm.isSaga = !!norm.saga;
  norm.isVehicle = /\bVehicle\b/.test(typeLine);
  norm.crewN = playParseCrew(norm);
  /* v75: Adventure cards (and Omens — the same layout). The
     whole card PLAYS as its creature face; norm.faces carries
     both faces for the cast chooser. Scryfall prints a
     combined type line and mana cost on the whole card, so
     the scalar fields are taken from the creature face
     outright — the combined "cost" is not a real cost. */
  if (raw.layout === 'adventure' && Array.isArray(raw.card_faces) && raw.card_faces.length >= 2) {
    norm.faces = raw.card_faces.map(f => playNormalizeCard(f));
    const f0 = norm.faces[0];
    ['manaCost', 'cost', 'cmc', 'typeLine', 'oracleText', 'power', 'toughness', 'colors',
      'isLand', 'isCreature', 'isLegendary', 'isEquipment', 'isArtifact', 'isEnchantment',
      'isInstant', 'isSorcery', 'isPlaneswalker', 'producedMana', 'loyalty', 'entersTapped',
      'manaAbility', 'landMana', 'colorIdentity', 'keywords', 'protection', 'equipGrants', 'statics',
      'isAura', 'auraTarget', 'auraBonus', 'auraGrants', 'totemArmor',
      'isVehicle', 'crewN', 'isSaga', 'saga'].forEach(k => { norm[k] = f0[k]; });
    norm.isAdventure = true;
    norm.isOmen = /\bOmen\b/.test(String((raw.card_faces[1] || {}).type_line || ''));
  }
  return norm;
}

/* ================= v69 (Play abilities batch 5): spell parser
   round 2 + modal "choose one" =================
   The instant/sorcery vocabulary grows: destroy / exile / bounce
   for ANY permanent type (through a strict target spec), damage
   sweeps, library-search ramp, hard and soft counterspells, and
   modal "choose one —" spells AND modal enters-the-battlefield
   triggers — the choice always belongs to the player (the v66
   build auto-ran one mode of a modal ETB with no choice offered;
   v67 corrected the claim, this batch builds the real chooser).
   Everything resolves through the v66 stack and the existing
   target-tap flow, with v67's hexproof / shroud / protection
   legality enforced. Divided damage is deliberately NOT here:
   the target flow is single-target, and an allocation UI is a
   subsystem of its own — those spells stay manual, as printed
   below in "How it plays". Regeneration is not modelled. */

/* The target phrase after "destroy target …" / "exile target …" /
   "return target … to its owner's hand", as a spec:
   { types: ['creature', …] } for one or more of the five
   permanent types joined by "or", { any: true } for "permanent",
   { any: true, nonland: true } for "nonland permanent". Anything
   carrying a qualifier ("nonblack creature", "tapped creature",
   "creature you don't control", "creature card from a
   graveyard") returns null — the effect stays manual. */
const PLAY_SPEC_TYPES = { creature: 'isCreature', artifact: 'isArtifact', enchantment: 'isEnchantment', land: 'isLand', planeswalker: 'isPlaneswalker' };
function playParseTargetSpec(rawPhrase) {
  const phrase = String(rawPhrase || '').replace(/\s+/g, ' ').trim().toLowerCase().replace(/\.$/, '');
  if (phrase === 'permanent') return { any: true };
  if (phrase === 'nonland permanent') return { any: true, nonland: true };
  const parts = phrase.split(/\s+or\s+/).map(s => s.trim());
  if (!parts.length || parts.some(p => !PLAY_SPEC_TYPES[p])) return null;
  return { types: parts };
}
function playSpecMatchesPm(spec, pm) {
  if (!spec || !pm) return false;
  if (spec.any) return spec.nonland ? !pm.card.isLand : true;
  return (spec.types || []).some(t => !!pm.card[PLAY_SPEC_TYPES[t]]);
}
function playSpecNoun(spec) {
  if (!spec) return 'a permanent';
  if (spec.any) return spec.nonland ? 'a nonland permanent' : 'a permanent';
  return 'a ' + spec.types.join(' or ');
}

/* "Search your library for …" — the common ramp shapes, parsed
   from ONE sentence: a basic land card / a land card / a card
   with one of the listed basic land types, going onto the
   battlefield (tapped where printed) and/or into the hand, then
   shuffle. Returns { filter, count, upTo, dests } or null.
   dests is the ordered destination list: one entry for the
   single-destination shapes, two for the Cultivate split (the
   first card found goes onto the battlefield, the second into
   the hand). Extra riders on the spell are NOT parsed here —
   playParseEffect flags them partial and the search still
   resolves, with the rider logged as manual. */
function playParseSearchSentence(sentence) {
  const s = String(sentence || '').replace(/\s+/g, ' ').trim().replace(/\.$/, '');
  if (!/^search your library for /i.test(s) || !/\bshuffle\b/i.test(s)) return null;
  const m = s.match(/^search your library for (.+), put (.+)$/i);
  if (!m) return null;
  let obj = m[1].trim().toLowerCase().split(/,\s*reveal\b/i)[0].trim();
  const rest = m[2].trim();
  const cm = obj.match(/^(up to )?(a|an|one|two|three|four|\d+)\s+(.+)$/i);
  if (!cm) return null;
  const count = playNumWord(cm[2]);
  if (!count) return null;
  const upTo = !!cm[1];
  obj = cm[3].trim();
  let filter = null;
  if (obj === 'basic land card' || obj === 'basic land cards') filter = { basic: true };
  else if (obj === 'land card' || obj === 'land cards') filter = { basic: false };
  else {
    const tm = obj.match(/^(.+?) cards?$/);
    if (!tm) return null;
    const types = tm[1].split(/\s*,\s*|\s+or\s+/).map(x => x.trim().replace(/^or\s+/, '')).filter(Boolean);
    const BASIC_TYPES = ['plains', 'island', 'swamp', 'mountain', 'forest'];
    if (!types.length || !types.every(t => BASIC_TYPES.indexOf(t) >= 0)) return null;
    filter = { basic: false, types: types.map(t => t.charAt(0).toUpperCase() + t.slice(1)) };
  }
  let dests = null;
  if (/^one onto the battlefield tapped and the other into your hand/i.test(rest)) dests = [{ to: 'battlefield', tapped: true }, { to: 'hand' }];
  else if (/^one onto the battlefield and the other into your hand/i.test(rest)) dests = [{ to: 'battlefield', tapped: false }, { to: 'hand' }];
  else if (/^(?:that card|it|those cards|them) onto the battlefield tapped/i.test(rest)) dests = [{ to: 'battlefield', tapped: true }];
  else if (/^(?:that card|it|those cards|them) onto the battlefield/i.test(rest)) dests = [{ to: 'battlefield', tapped: false }];
  else if (/^(?:that card|it|those cards|them) into your hand/i.test(rest)) dests = [{ to: 'hand' }];
  if (!dests) return null;
  if (dests.length === 2 && count !== 2) return null;
  return { filter: filter, count: count, upTo: upTo, dests: dests };
}
function playSearchFilterMatches(card, filter) {
  if (!card || !card.isLand || !filter) return false;
  if (filter.basic) return /\bBasic\b/.test(card.typeLine || '');
  if (filter.types) return filter.types.some(t => (card.typeLine || '').indexOf(t) >= 0);
  return true;
}
function playSearchFilterNoun(filter) {
  if (!filter) return 'land';
  if (filter.basic) return 'basic land';
  if (filter.types) return filter.types.join(' or ') + ' card';
  return 'land';
}

/* Parse ONE effect clause — a modal mode, or one clause of a
   spell-shaped trigger — into the shared effect vocabulary.
   Returns the effect only when the clause is FULLY consumed by
   the parse (a qualifier or a second effect makes it null, so
   nothing is ever half-run silently). Removal effects carry a
   target spec (playParseTargetSpec). cardName, when given, is
   stripped from the leftover before judging it (a mode like
   "Kolaghan's Command deals 2 damage…" names its own card). */
function playParseClauseEffect(rawClause, cardName) {
  let s = String(rawClause || '').replace(/\([^)]*\)/g, ' ').replace(/\s+/g, ' ').trim().replace(/\.$/, '').trim();
  if (!s) return null;
  /* A trailing entwine line glued onto the last mode is an
     additional-cost OPTION (choose both modes), not part of the
     mode itself — a single-mode cast is unaffected by it, so the
     mode still parses. playParseModal flags the card partial:
     the choose-both option itself is not offered. */
  s = s.replace(/\.?\s*entwine \{[^}]*\}(\s*\{[^}]*\})?\s*$/i, '').trim();
  if (!s) return null;
  let m = s.match(/^(destroy|exile) target (.+)$/i);
  if (m) {
    const spec = playParseTargetSpec(m[2]);
    if (!spec) return null;
    const eff = { kind: m[1].toLowerCase(), spec: spec };
    eff.target = (spec.types && spec.types.length === 1 && spec.types[0] === 'creature') ? 'creature' : 'perm';
    return eff;
  }
  m = s.match(/^return target (.+?) to its owner[’']s hand$/i);
  if (m) {
    const spec = playParseTargetSpec(m[1]);
    if (!spec) return null;
    const eff = { kind: 'bounce', spec: spec };
    eff.target = (spec.types && spec.types.length === 1 && spec.types[0] === 'creature') ? 'creature' : 'perm';
    return eff;
  }
  if (/^counter target spell$/i.test(s)) return { kind: 'counter', soft: null };
  m = s.match(/^counter target spell unless its controller pays \{(\d+)\}$/i);
  if (m) return { kind: 'counter', soft: { generic: parseInt(m[1], 10), pips: [], x: 0 } };
  const search = playParseSearchSentence(s);
  if (search) return Object.assign({ kind: 'search' }, search);
  /* Damage modes get the spell parser's own shapes, including the
     narrowing the whole engine already applies: "…to target
     player or planeswalker" resolves against players (nothing in
     this engine can damage a planeswalker — they just sit there),
     and "…to each creature and each planeswalker" resolves
     against creatures. Anything else left over — a restriction
     ("with flying"), a second effect ("and you gain 1 life") —
     keeps the mode manual: claiming it would over-run the mode. */
  const dm = s.match(/deals (\d+) damage to (any target|target creature|target player|each creature|each opponent)/i);
  if (dm) {
    let leftover = (s.slice(0, dm.index) + ' ' + s.slice(dm.index + dm[0].length)).replace(/\s+/g, ' ').trim();
    if (cardName) {
      const esc = x => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      [cardName, String(cardName).split(',')[0]].forEach(nm => { if (nm) leftover = leftover.replace(new RegExp(esc(nm), 'gi'), ' '); });
    }
    const restWords = leftover.replace(/[^a-z ]/gi, ' ').split(/\s+/).filter(w => w && ['or', 'and', 'each', 'planeswalker', 'planeswalkers'].indexOf(w) < 0);
    if (!restWords.length) {
      const t = dm[2].toLowerCase();
      return { kind: 'damage', amount: parseInt(dm[1], 10), target: t === 'any target' ? 'any' : t === 'target player' ? 'player' : t === 'target creature' ? 'creature' : t === 'each creature' ? 'eachCreature' : 'eachOpponent' };
    }
  }
  const t = playParseTriggerEffectText(s);
  if (t) {
    if (t.effect.kind === 'token') {
      /* a token mode with a printed keyword ("…token with
         flying") still resolves — the token is created vanilla
         and the dropped keyword is logged at resolution. */
      const kwRest = t.rest.replace(/\b(and|then)\b/gi, ' ').trim();
      if (/^with [a-z, ]+$/i.test(kwRest)) { t.effect.droppedKw = true; return t.effect; }
    }
    let leftover = t.rest;
    if (cardName) {
      const esc = x => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      [cardName, String(cardName).split(',')[0]].forEach(nm => { if (nm) leftover = leftover.replace(new RegExp(esc(nm), 'gi'), ' '); });
    }
    const filler = leftover.replace(/\b(and|then|the|a|an|of|your|you|it|its|that|to|on|in|with|from|this|card|cards)\b/gi, ' ').replace(/[^a-z0-9 ]/gi, ' ').trim();
    if (filler.length <= 3) return t.effect;
  }
  return null;
}

/* Split the bullet modes out of a "choose one —" block. `tail` is
   the text from just after the dash to the end of the card.
   Returns { modes: [{ text, effect }], partial } or null when
   there are fewer than two bullet modes. A non-bullet line glued
   after the modes (an entwine line, a second ability) marks the
   card partial and is cut from the last mode rather than
   corrupting it. */
function playModalModesFromTail(tail, cardName) {
  const chunks = String(tail || '').split('•');
  if (chunks.length < 3) return null;
  let partial = false;
  if (chunks[0].replace(/[\s.]/g, '')) partial = true; // stray text before the first mode
  const modes = [];
  for (let i = 1; i < chunks.length; i++) {
    const lines = chunks[i].split('\n');
    const modeLines = [];
    for (let li = 0; li < lines.length; li++) {
      const clean = lines[li].replace(/\s+/g, ' ').trim();
      if (!clean) continue;
      if (modeLines.length) {
        const parts = clean.replace(/\.$/, '').split(/[,;]/).map(x => x.trim()).filter(Boolean);
        if (parts.length && parts.every(p => playKeywordTerm(p))) { partial = true; break; }
      }
      modeLines.push(clean);
    }
    const t = modeLines.join(' ').replace(/\s+/g, ' ').trim();
    if (!t) continue;
    modes.push({ text: t.replace(/\.$/, ''), effect: playParseClauseEffect(t, cardName) });
  }
  if (modes.length < 2) return null;
  return { modes: modes, partial: partial };
}

/* "Choose one —" on a SPELL (the cast-time choice). Only the
   plain "choose one" header is claimed — "choose one or both",
   "choose one or more" and escalate stay manual. Lines before
   the header must be keyword lines only. A mode whose clause the
   vocabulary cannot fully consume gets effect null: it is still
   OFFERED at cast time (choosing it logs a manual note), never
   silently auto-picked. */
function playParseModal(card) {
  if (!card || card.isLand || card.isSplit) return null; // v70: a modal FACE parses on its own
  const lines = String(card.oracleText || '').split('\n');
  let headIdx = -1;
  for (let i = 0; i < lines.length; i++) {
    const clean = lines[i].replace(/\s+/g, ' ').trim();
    if (/^choose one\s*—/i.test(clean)) { headIdx = i; break; }
    if (!clean) continue;
    const parts = clean.replace(/\.$/, '').split(/[,;]/).map(s => s.trim()).filter(Boolean);
    if (!parts.length || parts.some(p => !playKeywordTerm(p))) return null;
  }
  if (headIdx < 0) return null;
  const headLine = lines[headIdx].replace(/\s+/g, ' ').trim();
  let tail = headLine.replace(/^choose one\s*—\s*/i, '');
  for (let i = headIdx + 1; i < lines.length; i++) tail += '\n' + lines[i];
  const got = playModalModesFromTail(tail, card.name);
  /* an entwine line after the modes: the modes parse, but the
     choose-both option is not offered — the card is partial. */
  if (got && /\bentwine \{/i.test(tail)) got.partial = true;
  return got;
}

/* "Choose one —" on a card's own enters-the-battlefield trigger
   (Charming Prince, Dawnbringer Cleric, Knight of Autumn — three
   of the 23 cards v67 un-claimed). Returns { modes } or null. */
function playParseModalEtb(card) {
  if (!card || card.isLand || card.isSplit) return null; // v70: per face
  const lines = String(card.oracleText || '').split('\n');
  const nameEsc = String(card.name || '').split(' // ')[0].replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  /* v73: legendary cards refer to themselves by their SHORT
     name ("When The Master enters, …" on The Master,
     Transcendent) — accept the part before the first comma as
     well as the full name. */
  const shortEsc = String(card.name || '').split(' // ')[0].split(',')[0].trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const subjRe = new RegExp('^when (this [a-z]+|' + nameEsc + (shortEsc && shortEsc !== nameEsc ? '|' + shortEsc : '') + ') enters', 'i');
  for (let li = 0; li < lines.length; li++) {
    const clean = lines[li].replace(/\s+/g, ' ').trim();
    if (!clean) continue;
    const sentences = clean.match(/[^.]+\./g) || [clean];
    for (let si = 0; si < sentences.length; si++) {
      const s = sentences[si].trim();
      if (!subjRe.test(s) || !/choose one\s*—/i.test(s)) continue;
      let tail = s.replace(/^[\s\S]*?choose one\s*—\s*/i, '');
      for (let j = li + 1; j < lines.length; j++) {
        const l2 = lines[j].replace(/\s+/g, ' ').trim();
        if (!l2) continue;
        if (l2.indexOf('•') === 0) { tail += '\n' + l2; continue; }
        break;
      }
      const got = playModalModesFromTail(tail, card.name);
      return got ? { modes: got.modes } : null;
    }
  }
  return null;
}

/* The rules text of a spell BEYOND the given span (its parsed
   first sentence), reminder text excluded — used to flag the new
   v69 effect kinds partial when a rider rides along (Swords to
   Plowshares' life gain, Beast Within's token). "It can't be
   regenerated." is not a rider: regeneration is not modelled at
   all, so nothing is lost when it is dropped. */
function playAttachRest(card, effect, spanText) {
  const text = String(card.oracleText || '').replace(/\([^)]*\)/g, ' ').replace(/\s+/g, ' ').trim();
  let rest = text;
  if (spanText) {
    const f = String(spanText).replace(/\s+/g, ' ').trim();
    const ix = rest.indexOf(f);
    if (ix >= 0) rest = (rest.slice(0, ix) + ' ' + rest.slice(ix + f.length)).replace(/\s+/g, ' ').trim();
  }
  if (!rest || /^it can'?t be regenerated\.?$/i.test(rest)) return effect;
  effect.partial = true;
  effect.restText = rest.slice(0, 110);
  return effect;
}

/* v73: one clause of an X spell, in the per-X storage
   playMatEffect materialises at resolution (amounts are PER
   point of X). Returns an effect or null — a clause the X
   vocabulary cannot run refuses the whole sentence it sits in
   (see playParseXSpell), never half of it. */
function playParseXClause(raw) {
  const s = String(raw || '').trim().replace(/\.$/, '');
  let m;
  if (/^draw X cards?$/i.test(s)) return { kind: 'draw', n: 1, xScale: 1, who: 'controller' };
  if (/^you gain X life$/i.test(s)) return { kind: 'gainlife', amount: 1, xScale: 1, who: 'controller' };
  if (/^each player gains X life$/i.test(s)) return { kind: 'gainlife', amount: 1, xScale: 1, who: 'each' };
  if (/^each opponent loses X life$/i.test(s)) return { kind: 'loselife', amount: 1, xScale: 1, who: 'opponent' };
  if (/^you get half X rad counters, rounded up$/i.test(s)) return { kind: 'rad', who: 'controller', halfX: true };
  if ((m = s.match(/^(each player|each opponent|you) gets? X rad counters?$/i))) {
    const w = m[1].toLowerCase();
    return { kind: 'rad', n: 1, xScale: 1, who: w === 'you' ? 'controller' : (w === 'each player' ? 'each' : 'opponent') };
  }
  if ((m = s.match(/^.*?deals X damage to (any target|target creature|target player|each creature|each opponent)$/i))) {
    const t = m[1].toLowerCase();
    if (t === 'each creature') return { kind: 'damageall', amount: 1, xScale: 1 };
    if (t === 'each opponent') return { kind: 'damage', amount: 1, xScale: 1, target: 'player', who: 'opponent' };
    return { kind: 'damage', amount: 1, xScale: 1, target: t === 'any target' ? 'any' : (t === 'target player' ? 'player' : 'creature') };
  }
  if ((m = s.match(/^target creature gets ([+-])X\/\1X until end of turn$/i))) {
    const sg = m[1] === '-' ? -1 : 1;
    return { kind: 'pump', p: sg, t: sg, xScale: 1, target: 'creature' };
  }
  /* v76: a base-P/T SETTING as a clause — "Target creature has
     base power and toughness 4/4 until end of turn" (Square Up)
     and the each-creature forms. The setting rides the v73
     pm.baseP slot, which cleanup already clears; counters and
     +/- modifiers still apply on top of it (layer 7b). */
  m = s.match(/^(?:target|another target) creature has base power and toughness (\d+)\/(\d+) until end of turn$/);
  if (m) return { kind: 'baseset', p: parseInt(m[1], 10), t: parseInt(m[2], 10), target: 'creature' };
  m = s.match(/^each creature (you control|your opponents control) has base power and toughness (\d+)\/(\d+) until end of turn$/);
  if (m) return { kind: 'basesetall', scope: m[1] === 'you control' ? 'you' : 'opp', p: parseInt(m[2], 10), t: parseInt(m[3], 10) };
  m = s.match(/^all creatures have base power and toughness (\d+)\/(\d+) until end of turn$/);
  if (m) return { kind: 'basesetall', scope: 'all', p: parseInt(m[1], 10), t: parseInt(m[2], 10) };
  if ((m = s.match(/^each creature gets (twice )?-X\/-X until end of turn$/i))) {
    return { kind: 'pumpall', p: m[1] ? -2 : -1, t: m[1] ? -2 : -1, all: true, xScale: 1 };
  }
  if (/^creatures you control have base power and toughness X\/X until end of turn$/i.test(s)) return { kind: 'setbase', xScale: 1 };
  if (/^put X \+1\/\+1 counters? on target creature$/i.test(s)) return { kind: 'counters', n: 1, xScale: 1, target: 'creature' };
  if ((m = s.match(/^create X (\d+)\/(\d+) ([a-z ]*?)creature tokens?( with .+)?$/i))) {
    /* the same construction the ETB / trigger token patterns
       build (playTokenBits for name / colours / artifact kind,
       the "with …" tail for keywords) — with the count stored
       per-X. */
    const bits = playTokenBits(m[3]);
    const eff = { kind: 'token', n: 1, xScale: 1, p: parseInt(m[1], 10), t: parseInt(m[2], 10), tokenName: bits.tokenName, colors: bits.colors, artifact: bits.artifact };
    if (m[4]) {
      const tail = playTokenWithTail(m[4]);
      if (tail.hadTail) {
        if (tail.kw) { eff.keywords = tail.kw.keywords; eff.protection = tail.kw.protection; }
        else eff.droppedKw = true;
      }
    }
    return eff;
  }
  return null;
}

/* v73: read a whole X spell. Every sentence must parse clause
   by clause (a sentence may join clauses with ", then" / " and"
   — Contaminated Drink's "Draw X cards, then you get half X rad
   counters, rounded up" is one sentence, two clauses). Sentences
   that parse ride as effects; sentences that don't are kept as
   restText and the spell is partial — the parsed clauses still
   resolve with the chosen X, the rest is a logged manual note,
   never silently dropped. Returns null when nothing parses, so
   the normal readers get their turn. Named shapes beyond the
   generic clauses: Nuclear Fallout (mass -X/-X + rad) and
   Biomass Mutation (base P/T X/X) are clauses above; Rampaging
   Yao Guai's "destroy any number… with total mana value X or
   less" is NOT — a multi-target pick this game's single-target
   flow cannot express, and it stays manual on purpose. */
function playParseXSpell(card) {
  const text = String(card.oracleText || '').replace(/\([^)]*\)/g, ' ').replace(/\s+/g, ' ').trim();
  if (!text) return null;
  const sentences = (text.match(/[^.]+\./g) || [text]).map(x => x.trim()).filter(Boolean);
  const effects = [], rest = [];
  sentences.forEach(sent => {
    /* a sentence is tried WHOLE first (Biomass Mutation's
       "power and toughness" contains an "and" that is not a
       clause join); only a sentence that fails whole is split
       on its joins (", then" / " and"). */
    const whole = playParseXClause(sent);
    if (whole) { effects.push(whole); return; }
    const parts = sent.replace(/\.$/, '').split(/,\s*then\s+|\s+and\s+/i);
    const parsed = parts.map(p => playParseXClause(p));
    if (parsed.length > 1 && parsed.every(Boolean)) effects.push.apply(effects, parsed);
    else rest.push(sent);
  });
  if (!effects.length) return null;
  if (!effects.some(e => e.xScale != null || e.halfX)) return null;
  const out = { kind: 'xspell', effects: effects };
  if (rest.length) { out.partial = true; out.restText = rest.join(' ').slice(0, 110); }
  return out;
}

/* Conservative spell-effect reader: only effects that are the
   spell's plain first-order job are auto-resolved. Anything else
   returns kind 'none' and the spell is cast for face value with a
   manual-resolution note. v69: modal is checked FIRST (a modal
   spell must never be read as its first damage mode), then
   counterspells, the v60 damage/destroy/pump/draw shapes, the
   new removal family, damage sweeps, and library search. */
function playParseEffect(card) {
  if (!card || card.isLand || card.isCreature || card.isSplit) return { kind: 'none' }; // v70: a split card is parsed per face
  /* v74: a planeswalker's printed text is its LOYALTY lines
     (a "+1: … deals 2 damage" line is NOT the walker dealing
     damage as it is cast) and an aura's job is attaching —
     both are read by their own parsers; neither is a spell
     effect. (Before v74 a damage-dealing walker was misread
     as a damage spell and demanded a target on cast.) */
  if (card.isPlaneswalker || card.isAura) return { kind: 'none' };
  /* v73: parenthesised reminder text is never rules text —
     strip it before parsing (a proliferate rider followed by
     its own reminder, "Proliferate. (To proliferate, …)", was
     unreadable whole). */
  const text = String(card.oracleText || '').replace(/\([^)]*\)/g, ' ').replace(/\s+/g, ' ').trim();
  if (!text) return { kind: 'none' };
  const modal = playParseModal(card);
  if (modal) return { kind: 'modal', modes: modal.modes, partial: modal.partial };
  /* v73: a spell with {X} in its cost whose text scales with X
     gets the X parser — the chosen X rides the stack item and
     materialises each clause at resolution. If the X parser
     finds nothing it can run, the normal readers below get
     their turn exactly as before. */
  if (card.cost && card.cost.x > 0 && /\bX\b/.test(text)) {
    const xs = playParseXSpell(card);
    if (xs) return xs;
  }
  const dot = text.indexOf('. ');
  const first = dot >= 0 ? text.slice(0, dot + 1) : text;
  let m = first.match(/^counter target spell\.?$/i);
  if (m) return playAttachRest(card, { kind: 'counter', soft: null }, first);
  m = first.match(/^counter target spell unless its controller pays \{(\d+)\}\.?$/i);
  if (m) return playAttachRest(card, { kind: 'counter', soft: { generic: parseInt(m[1], 10), pips: [], x: 0 } }, first);
  m = text.match(/deals (\d+) damage to (any target|target creature|target player)/i);
  if (m) {
    const tgt = m[2].toLowerCase();
    return { kind: 'damage', amount: parseInt(m[1], 10), target: tgt === 'any target' ? 'any' : (tgt === 'target player' ? 'player' : 'creature') };
  }
  m = text.match(/deals (\d+) damage to each creature\b/i);
  if (m) return playAttachRest(card, { kind: 'damage', amount: parseInt(m[1], 10), target: 'eachCreature' }, text.slice(Math.max(0, m.index - 40), m.index + m[0].length));
  m = text.match(/deals (\d+) damage to each opponent\b/i);
  if (m) return playAttachRest(card, { kind: 'damage', amount: parseInt(m[1], 10), target: 'eachOpponent' }, text.slice(Math.max(0, m.index - 40), m.index + m[0].length));
  const clauseEff = playParseClauseEffect(first, card.name);
  if (clauseEff && (clauseEff.kind === 'destroy' || clauseEff.kind === 'exile' || clauseEff.kind === 'bounce')) {
    if (!(clauseEff.kind === 'destroy' && clauseEff.target === 'creature')) {
      /* v73: a trailing keyword-action sentence standing alone
         ("… Proliferate." — Atomize) is a rider the vocabulary
         runs outright, not a partial remainder. */
      const restTxt = text.slice(first.length).trim();
      const riderM = restTxt.match(/^(proliferate|investigate)\.?$/i);
      if (riderM) clauseEff.after = [riderM[1].toLowerCase() === 'proliferate' ? { kind: 'proliferate' } : { kind: 'investigate', n: 1 }];
      else playAttachRest(card, clauseEff, first);
    }
    return clauseEff;
  }
  /* v73: the rad / proliferate / investigate clauses can BE a
     spell's whole job (a "target player gets two rad counters"
     instant, a bare "Proliferate." sorcery) — the clause reader
     claims them and they resolve through the shared resolver. */
  if (clauseEff && (clauseEff.kind === 'rad' || clauseEff.kind === 'proliferate' || clauseEff.kind === 'investigate')) {
    playAttachRest(card, clauseEff, first);
    return clauseEff;
  }
  /* v76: a base-P/T setting can BE a spell's whole job too
     (Square Up) — same shared-resolver routing. */
  if (clauseEff && (clauseEff.kind === 'baseset' || clauseEff.kind === 'basesetall')) {
    playAttachRest(card, clauseEff, first);
    return clauseEff;
  }
  const search = playParseSearchSentence(first);
  if (search) return playAttachRest(card, Object.assign({ kind: 'search' }, search), first);
  m = first.match(/^target creature gets \+(\d+)\/\+(\d+) until end of turn\.?$/i);
  if (m) return { kind: 'pump', p: parseInt(m[1], 10), t: parseInt(m[2], 10), target: 'creature' };
  m = first.match(/^(you )?gain (\d+) life\.?$/i);
  if (m) return { kind: 'gainlife', amount: parseInt(m[2], 10) };
  m = first.match(/^draw (\d+|a|two|three|four|five) cards?\.?$/i);
  if (m) {
    const wordNums = { a: 1, two: 2, three: 3, four: 4, five: 5 };
    const w = m[1].toLowerCase();
    const eff = { kind: 'draw', n: wordNums[w] != null ? wordNums[w] : parseInt(w, 10) };
    /* v73: same rider rule as the removal family — "Draw a
       card. Investigate." (Deduce) runs both halves. */
    const restTxt = text.slice(first.length).trim();
    const riderM = restTxt.match(/^(proliferate|investigate)\.?$/i);
    if (riderM) eff.after = [riderM[1].toLowerCase() === 'proliferate' ? { kind: 'proliferate' } : { kind: 'investigate', n: 1 }];
    return eff;
  }
  /* v73: a spell whose ONLY instruction is a bare keyword
     action standing after a keyword line (Radstorm: "Storm /
     Proliferate.") — claim the action; anything else on the
     card stays the remainder, marked partial (Storm itself is
     not modelled). */
  {
    /* the action may end the text as its own sentence OR trail
       a period-less keyword line ("Storm Proliferate.") — match
       the trailing bare action either way. */
    const tailM = text.match(/(?:^|\s)(proliferate|investigate)\.$/i);
    if (tailM) {
      const kw = playParseClauseEffect(tailM[1] + '.', card.name);
      if (kw) {
        const restAll = text.slice(0, tailM.index).trim();
        if (restAll) { kw.partial = true; kw.restText = restAll.slice(0, 110); }
        return kw;
      }
    }
  }
  return { kind: 'none' };
}

const PLAY_NUMWORDS = { a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7 };
function playNumWord(s) {
  if (/^\d+$/.test(String(s))) return parseInt(s, 10);
  const v = PLAY_NUMWORDS[String(s).toLowerCase()];
  return v != null ? v : null;
}

/* Conservative enter-the-battlefield trigger reader (Phase 1.5).
   Only the simple, common shapes are auto-run: look at the top N
   cards / scry N, draw N, gain N life, deals N damage to a target,
   create simple P/T tokens, and +1/+1 counters (on itself via
   "enters with", or put on itself / a target creature). A "you may"
   trigger is never auto-run, and only the FIRST "When this … enters"
   / "When <Name> enters" sentence is read. Anything else returns []
   and the caller logs a manual-resolution note. */
/* v72: the target phrase of a graveyard return — "creature
   card", "instant or sorcery card", "Aura or Equipment card",
   "Villain card", "historic card", or a bare "card". Type words
   and subtypes form a union, exactly like the printed list.
   Anything qualified ("non-Assassin", "with mana value…")
   refuses the whole spec. */
function playParseGraveSpec(rawPhrase) {
  const phrase = String(rawPhrase || '').replace(/\s+/g, ' ').trim().toLowerCase().replace(/\.$/, '');
  if (!phrase) return null;
  if (phrase === 'card') return { any: true };
  if (/\bnon[- ]|mana value|with |you own|from your hand/.test(phrase)) return null;
  const TYPEFLAGS = { creature: 'isCreature', artifact: 'isArtifact', enchantment: 'isEnchantment', land: 'isLand', planeswalker: 'isPlaneswalker', instant: 'isInstant', sorcery: 'isSorcery' };
  const spec = { types: [], subtypes: [], historic: false };
  const parts = phrase.split(/\s+or\s+/).map(x => x.trim()).filter(Boolean);
  if (!parts.length) return null;
  for (let i = 0; i < parts.length; i++) {
    const w = parts[i];
    if (TYPEFLAGS[w]) { if (spec.types.indexOf(TYPEFLAGS[w]) < 0) spec.types.push(TYPEFLAGS[w]); }
    else if (w === 'historic') spec.historic = true;
    else if (/^[a-z]+$/.test(w)) { if (spec.subtypes.indexOf(w) < 0) spec.subtypes.push(w); }
    else return null;
  }
  return spec;
}

function playParseEtb(card) {
  if (!card || card.isLand || card.isSplit) return []; // v70: per face, never the joined whole
  const text = String(card.oracleText || '').replace(/\s+/g, ' ').trim();
  if (!text) return [];
  const effects = [];
  /* v72: enters-with-counters, three honest shapes. (1) The
     CONDITIONAL form ("…with a +1/+1 counter on it if you
     control a Forest") — the condition is parsed with the same
     exact-shape reader statics use: checkable conditions are
     evaluated as the permanent enters; an uncheckable one
     enters WITHOUT the counters and logs a manual note (never
     silently granted — pre-v72 this regex claimed every
     conditional form unconditionally). (2) A "for each" count
     is scaling and is NOT claimed (pre-v72 it was claimed as
     exactly one counter — Batroc the Leaper's "for each time
     he was kicked" read as a flat 1; that over-claim is
     corrected here and named in the v72 audit summary).
     (3) The plain form, unchanged from v61. */
  let m = null;
  if (/enters(?: the battlefield)? with X \+1\/\+1 counters?/i.test(text)) {
    /* v73: "enters with X +1/+1 counters on it" (Rampaging Yao
       Guai) — the count is the X chosen when the creature was
       cast, carried into playEnterPermanent on the stack item
       (item.xValue). A cast that never chose an X (a reanimated
       copy, say) enters with zero — the honest default. */
    effects.push({ kind: 'counters-self', n: 0, xCount: true });
  } else if ((m = text.match(/enters(?: the battlefield)? with (\d+|a|an|one|two|three|four|five) \+1\/\+1 counters?[^.]*?\bif (.+?)(?=\.|$)/i))) {
    const n = playNumWord(m[1]);
    if (n) {
      const cond = playStaticCondShape(m[2].trim());
      if (cond) effects.push({ kind: 'counters-self', n: n, cond: cond, condChecked: true });
      else effects.push({ kind: 'counters-self', n: n, condUnchecked: true });
    }
  } else if (!/enters(?: the battlefield)? with [^.]*?\+1\/\+1 counters?[^.]*?\bfor each\b/i.test(text)) {
    m = text.match(/enters(?: the battlefield)? with (\d+|a|an|one|two|three|four|five) \+1\/\+1 counters?/i);
    if (m) { const n = playNumWord(m[1]); if (n) effects.push({ kind: 'counters-self', n: n }); }
  }
  /* v67: sentence-split PER LINE of the raw text. A keyword line
     ("Deathtouch") carries no period, so splitting the collapsed
     text merged it into the trigger sentence and the "When …"
     reader never matched — any keyworded creature's ETB was
     silently unparsed. */
  const sentences = [];
  String(card.oracleText || '').split('\n').forEach(line => {
    const clean = line.replace(/\s+/g, ' ').trim();
    if (clean) (clean.match(/[^.]+\./g) || [clean]).forEach(s2 => sentences.push(s2));
  });
  const nameEsc = String(card.name || '').split(' // ')[0].replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  /* v73: legendary cards refer to themselves by their SHORT
     name ("When The Master enters, …" on The Master,
     Transcendent) — accept the part before the first comma as
     well as the full name, as the enters-tapped and event
     parsers already do. */
  const shortEsc = String(card.name || '').split(' // ')[0].split(',')[0].trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const subjRe = new RegExp('^when (this [a-z]+|' + nameEsc + (shortEsc && shortEsc !== nameEsc ? '|' + shortEsc : '') + ') enters', 'i');
  let s = null, sIdx = -1;
  for (let i = 0; i < sentences.length; i++) {
    /* v76: an ABILITY WORD can prefix the whole trigger
       ("Cosmo Memory — When Red XIII enters, return target
       Aura or Equipment card …") — it names the ability, it is
       not part of the trigger, and it hides the "When …"
       subject from the anchored reader above. Strip a leading
       "Word(s) — " when a "when" follows it (the event parser
       has done the equivalent since v68). Red XIII, Proud
       Warrior's real enters trigger was invisible to this
       parser for exactly this reason — the v75 live check
       chased it under a misremembered name and text; see the
       v76 dev folder. */
    const cand = sentences[i].replace(/^[a-z][a-z' ]{0,30}?\s+—\s+(?=when )/i, '');
    if (subjRe.test(cand.trim())) { s = cand; sIdx = i; break; }
  }
  if (!s) return effects;
  if (/you may/i.test(s)) return effects; // optional triggers stay manual
  m = s.match(/look at the top (\d+|a|an|one|two|three|four|five|six|seven) cards? of your library/i);
  if (m) { const n = playNumWord(m[1]); if (n) effects.push({ kind: 'look', n: n }); }
  /* v76: the look-and-take-a-land follow-through — when the
     NEXT two sentences are exactly "You may put a land card
     from among them onto the battlefield tapped." and "Put
     the rest on the bottom of your library in a random/any
     order.", the plain look upgrades to lookland (the panel
     lets the human pick the land; the rest bottom). Any other
     follow-through keeps the plain look, with the remainder
     honestly unrun. */
  if (sIdx >= 0) {
    const li = effects.findIndex(e => e.kind === 'look');
    if (li >= 0) {
      const s2 = (sentences[sIdx + 1] || '').trim(), s3 = (sentences[sIdx + 2] || '').trim();
      if (/^you may put a land card from among them onto the battlefield tapped\.?$/i.test(s2) &&
          /^put the rest on the bottom of your library in (a random|any) order\.?$/i.test(s3)) {
        effects[li] = { kind: 'lookland', n: effects[li].n };
      }
    }
  }
  m = s.match(/\bscry (\d+|one|two|three|four|five)\b/i);
  if (m) { const n = playNumWord(m[1]); if (n) effects.push({ kind: 'scry', n: n }); }
  m = s.match(/draw (\d+|a|an|one|two|three|four|five) cards?\b/i);
  if (m) { const n = playNumWord(m[1]); if (n) effects.push({ kind: 'draw', n: n }); }
  m = s.match(/gain (\d+) life/i);
  if (m) effects.push({ kind: 'gainlife', amount: parseInt(m[1], 10) });
  m = s.match(/deals (\d+) damage to (any target|target creature|target player|target opponent)/i);
  if (m) {
    const t = m[2].toLowerCase();
    effects.push({ kind: 'damage', amount: parseInt(m[1], 10), target: t === 'any target' ? 'any' : (t === 'target creature' ? 'creature' : 'player') });
  }
  m = s.match(/create (\d+|a|an|one|two|three|four|five) (\d+)\/(\d+) ([a-z ]*?)creature tokens?/i);
  if (m && !/for each/i.test(m[4])) {
    const n = playNumWord(m[1]);
    if (n) {
      /* v72: the token carries its printed colours / artifact
         kind and, from a clean "with [keywords]" tail, its
         keywords (an unclean tail creates it vanilla with the
         drop flagged, like modal token modes). */
      const bits = playTokenBits(m[4]);
      const eff = { kind: 'token', n: n, p: parseInt(m[2], 10), t: parseInt(m[3], 10), tokenName: bits.tokenName, colors: bits.colors, artifact: bits.artifact };
      const tail = playTokenWithTail(s.slice(m.index + m[0].length));
      if (tail.hadTail) {
        if (tail.kw) { eff.keywords = tail.kw.keywords; eff.protection = tail.kw.protection; }
        else eff.droppedKw = true;
      }
      effects.push(eff);
    }
  }
  m = s.match(/put (\d+|a|an|one|two|three|four|five) \+1\/\+1 counters? on (target creature|this creature|it)\b/i);
  if (m) { const n = playNumWord(m[1]); if (n) effects.push({ kind: 'counters', n: n, target: m[2].toLowerCase() === 'target creature' ? 'creature' : 'self' }); }
  /* v73: "target player gets N rad counters" (The Master,
     Transcendent) — a player target, collected at cast time
     like a damage ETB (see playEtbTargetEffect). */
  m = s.match(/target player gets (\d+|a|an|one|two|three|four|five) rad counters?/i);
  if (m) { const n = playNumWord(m[1]); if (n) effects.push({ kind: 'rad', n: n, who: 'targetPlayer' }); }
  /* v69: clean-shape ETB removal joins the vocabulary ("When
     this creature enters, destroy target artifact."). The strict
     spec parser keeps qualified shapes ("…an opponent controls",
     "…you control") manual, exactly as the audit requires. */
  m = s.match(/\b(destroy|exile) target (.+?)\.?$/i);
  if (m) {
    const spec = playParseTargetSpec(m[2]);
    if (spec) effects.push({ kind: m[1].toLowerCase(), spec: spec, target: (spec.types && spec.types.length === 1 && spec.types[0] === 'creature') ? 'creature' : 'perm' });
  }
  m = s.match(/\breturn target (.+?) to its owner[’']s hand\.?$/i);
  if (m) {
    const spec = playParseTargetSpec(m[1]);
    if (spec) effects.push({ kind: 'bounce', spec: spec, target: (spec.types && spec.types.length === 1 && spec.types[0] === 'creature') ? 'creature' : 'perm' });
  }
  /* v72 (ETB round 2): counters on each creature in a group. */
  m = s.match(/put (\d+|a|an|one|two|three|four|five) \+1\/\+1 counters? on each ([a-z ]+?)(?=\.|,|$)/i);
  if (m) {
    const n = playNumWord(m[1]);
    const grp = n ? playParseGroupPhrase(m[2].trim()) : null;
    if (n && grp) effects.push({ kind: 'counters-each', n: n, group: grp });
  }
  m = s.match(/put (\d+|a|an|one|two|three|four|five) -1\/-1 counters? on each ([a-z ]+?)(?=\.|,|$)/i);
  if (m) {
    const n = playNumWord(m[1]);
    const grp = n ? playParseGroupPhrase(m[2].trim()) : null;
    if (n && grp) effects.push({ kind: 'counters-minus-each', n: n, group: grp });
  }
  /* v72 (ETB round 2): reanimation — "return target [type]
     card from your/a graveyard to the battlefield / your
     hand". The pick is made when the trigger resolves (the
     human picks from the graveyard panel; the AI takes its
     heuristic pick), so no target is collected at cast time. */
  m = s.match(/\breturn target ([a-z ]+?) cards? from (your|a) graveyard to (the battlefield|your hand)\b/i);
  if (m) {
    const spec = playParseGraveSpec(m[1]);
    if (spec) effects.push({ kind: 'reanimate', spec: spec, graveScope: m[2].toLowerCase(), dest: m[3].toLowerCase() === 'the battlefield' ? 'battlefield' : 'hand' });
  }
  /* v72 (ETB round 2): the Banisher Priest class — "exile
     target [spec] an opponent controls until [this / the card]
     leaves the battlefield". The until-clause must name the
     source itself; other durations ("until an opponent becomes
     the monarch") stay manual. */
  const untilRe = new RegExp('\\bexile target ([a-z ]+?) an opponent controls until (?:this [a-z]+|' + nameEsc + ') leaves(?: the battlefield)?\\b', 'i');
  m = s.match(untilRe);
  if (m) {
    const spec = playParseTargetSpec(m[1]);
    if (spec) effects.push({ kind: 'exile-linked', spec: spec, target: (spec.types && spec.types.length === 1 && spec.types[0] === 'creature') ? 'creature' : 'perm', oppOnly: true });
  }
  /* v72 (ETB round 2): a clause-by-clause fallback through the
     shared trigger vocabulary for the parts of the sentence the
     patterns above did not claim — each-player / each-opponent
     effects, lose life, mill, discard, group pump, tap/untap.
     Clauses the patterns above own, clauses opening a condition
     or a choice, and graveyard clauses (reanimation above owns
     exactly one shape; the rest stay manual) are skipped, so
     the fallback never double-runs an effect and never guesses.
     A "choose one" sentence is the modal reader's, untouched. */
  if (!/choose one/i.test(s)) {
    const effPart = s.replace(/^when [^,]+ enters[^,]*,?\s*/i, '');
    const clauses = effPart.split(/\s*,\s*|\s+and\s+/).map(x => x.trim()).filter(Boolean);
    const OWNED = /(look at the top|scry \d|draw (\d|a|an|one|two|three|four|five) cards?|gain \d+ life|deals \d+ damage to (any target|target creature|target player|target opponent)|create (\d|a|an|one|two|three|four|five)|put .*counters? on (target creature|this creature|it|each )|destroy target|exile target|return target|target player gets (\d|a|an|one|two|three|four|five) rad counters?)/i; /* v73: the targeted rad ETB is owned by the pattern above */
    clauses.forEach(cl => {
      if (OWNED.test(cl)) return;
      if (/^(if|unless|where|as long as)\b/i.test(cl)) return;
      if (/you may/i.test(cl)) return;
      if (/graveyard/i.test(cl)) return;
      const t = playParseTriggerEffectText(cl.replace(/\.$/, ''));
      if (!t) return;
      const filler = t.rest.replace(/\b(and|then|the|a|an|of|your|you|it|its|that|to|on|in|with|from|this|card|cards)\b/gi, ' ').replace(/[^a-z0-9 ]/gi, ' ').trim();
      if (filler.length <= 3) effects.push(t.effect);
    });
  }
  return effects;
}

/* Does the card's text carry an enters-trigger we did NOT auto-run?
   Used only to decide whether to log a manual-resolution note. */
function playHasEtbText(card) {
  const text = String((card && card.oracleText) || '');
  return /when(ever)? [^.]{0,60} enters/i.test(text) || /enters( the battlefield)? with/i.test(text);
}

/* The one targeted ETB effect a cast must collect a target for, if
   any (damage, or counters aimed at a target creature). v72:
   the exile-linked shape collects its target the same way;
   reanimation deliberately does NOT appear here — its pick is
   made from the graveyard when the trigger resolves. */
function playEtbTargetEffect(card) {
  const etb = playParseEtb(card);
  for (let i = 0; i < etb.length; i++) {
    if (etb[i].kind === 'damage') return etb[i];
    if (etb[i].kind === 'destroy' || etb[i].kind === 'exile' || etb[i].kind === 'bounce') return etb[i];
    if (etb[i].kind === 'exile-linked') return etb[i];
    if (etb[i].kind === 'counters' && etb[i].target === 'creature') return etb[i];
    if (etb[i].kind === 'rad' && etb[i].who === 'targetPlayer') return etb[i]; /* v73 */
  }
  return null;
}

/* ---- v66 (Play abilities batch 2): the stack + step triggers ----
   Spells and triggered abilities resolve through G.stack. Items
   are pushed in APNAP order for simultaneous triggers (the active
   player's triggers go on first, so the non-active player's
   resolve first — resolution pops from the top). A lone item
   resolves immediately: there is no priority passing in this
   batch and the AI never responds. Resolution pauses only when
   the HUMAN must choose a target (G.pendingStackTarget — the item
   stays on top of the stack) or order a look/scry (the existing
   G.pendingLook). */

/* Parse ONE simple effect out of a trigger clause (the words after
   "At the beginning of your upkeep,"). Same conservative shapes as
   the ETB reader. Returns { effect, rest } — rest is the clause
   with the matched span removed, so the caller can tell whether
   part of the trigger was left unrun — or null. */
function playParseTriggerEffectText(clause) {
  const s = String(clause || '').replace(/\s+/g, ' ').trim();
  if (!s) return null;
  /* v68: every pattern is tried and the match that appears FIRST
     in the text wins (ties keep pattern order) — effects resolve
     in the order they are written on the card ("target player
     loses 1 life and you gain 1 life" loses first, then gains).
     Single-effect callers (the step parser) see the same result
     as the old first-pattern-wins wherever only one pattern
     matches at all. */
  let best = null;
  const take = (m, effect) => {
    if (m && effect && (!best || m.index < best.idx)) best = { idx: m.index, effect: effect, rest: s.replace(m[0], ' ') };
  };
  let m = s.match(/look at the top (\d+|a|an|one|two|three|four|five) cards? of your library/i);
  if (m) { const n = playNumWord(m[1]); if (n) take(m, { kind: 'look', n: n }); }
  m = s.match(/\bscry (\d+|one|two|three|four|five)\b/i);
  if (m) { const n = playNumWord(m[1]); if (n) take(m, { kind: 'scry', n: n }); }
  m = s.match(/draw (\d+|a|an|one|two|three|four|five) cards?\b/i);
  if (m) { const n = playNumWord(m[1]); if (n) take(m, { kind: 'draw', n: n }); }
  m = s.match(/gain (\d+) life/i);
  if (m) take(m, { kind: 'gainlife', amount: parseInt(m[1], 10) });
  m = s.match(/deals (\d+) damage to (any target|target creature|target player|target opponent)/i);
  if (m) { const t = m[2].toLowerCase(); take(m, { kind: 'damage', amount: parseInt(m[1], 10), target: t === 'any target' ? 'any' : (t === 'target creature' ? 'creature' : 'player') }); }
  m = s.match(/create (\d+|a|an|one|two|three|four|five) (\d+)\/(\d+) ([a-z ]*?)creature tokens?/i);
  if (m && !/for each/i.test(m[4])) {
    const n = playNumWord(m[1]);
    if (n) {
      /* v72: the token's colours / artifact kind come from its
         type words, and a clean "with [keywords]" tail is part
         of the token now — the match is extended over the tail
         so `rest` does not report it as unrun text. An unclean
         tail is consumed too, but flagged droppedKw: the token
         is created vanilla and the drop is logged. */
      const bits = playTokenBits(m[4]);
      const eff = { kind: 'token', n: n, p: parseInt(m[2], 10), t: parseInt(m[3], 10), tokenName: bits.tokenName, colors: bits.colors, artifact: bits.artifact };
      const tail = playTokenWithTail(s.slice(m.index + m[0].length));
      let usedMatch = m;
      if (tail.hadTail) {
        if (tail.kw) { eff.keywords = tail.kw.keywords; eff.protection = tail.kw.protection; }
        else eff.droppedKw = true;
        usedMatch = { index: m.index, 0: m[0] + s.slice(m.index + m[0].length).slice(0, tail.consumed) };
      }
      take(usedMatch, eff);
    }
  }
  /* v72: each-player / each-opponent draw and life gain join
     the vocabulary (the ETB round-2 shapes; spells and modes
     that print them get them too). */
  m = s.match(/each player draws? (\d+|a|an|one|two|three|four|five) cards?/i);
  if (m) { const n = playNumWord(m[1]); if (n) take(m, { kind: 'draw', n: n, who: 'each' }); }
  m = s.match(/each opponent draws? (\d+|a|an|one|two|three|four|five) cards?/i);
  if (m) { const n = playNumWord(m[1]); if (n) take(m, { kind: 'draw', n: n, who: 'opponent' }); }
  m = s.match(/each player gains (\d+) life/i);
  if (m) take(m, { kind: 'gainlife', amount: parseInt(m[1], 10), who: 'each' });
  m = s.match(/put (\d+|a|an|one|two|three|four|five) \+1\/\+1 counters? on (target creature|this creature|it)\b/i);
  if (m) { const n = playNumWord(m[1]); if (n) take(m, { kind: 'counters', n: n, target: m[2].toLowerCase() === 'target creature' ? 'creature' : 'self' }); }
  /* v68 additions (batch 4) — the event-trigger framework shares
     this vocabulary: group damage, -1/-1 counters, pump until end
     of turn, lose life, mill, sacrifice-this, discard. */
  m = s.match(/deals (\d+) damage to each (opponent|player)/i);
  if (m) take(m, { kind: 'damage', amount: parseInt(m[1], 10), target: m[2].toLowerCase() === 'opponent' ? 'eachOpponent' : 'eachPlayer' });
  m = s.match(/put (\d+|a|an|one|two|three|four|five) -1\/-1 counters? on (target creature|this creature|it)\b/i);
  if (m) { const n = playNumWord(m[1]); if (n) take(m, { kind: 'counters-minus', n: n, target: m[2].toLowerCase() === 'target creature' ? 'creature' : 'self' }); }
  m = s.match(/creatures you control get \+(\d+)\/([+-]?\d+) until end of turn/i);
  if (m) take(m, { kind: 'pumpall', p: parseInt(m[1], 10), t: parseInt(m[2], 10) });
  m = s.match(/(this creature|it) gets \+(\d+)\/([+-]?\d+) until end of turn/i);
  if (m) take(m, { kind: 'pump', p: parseInt(m[2], 10), t: parseInt(m[3], 10), target: 'self' });
  m = s.match(/target creature gets \+(\d+)\/([+-]?\d+) until end of turn/i);
  if (m) take(m, { kind: 'pump', p: parseInt(m[1], 10), t: parseInt(m[2], 10), target: 'creature' });
  /* v76: base-P/T settings in trigger / ETB text. */
  m = s.match(/target creature has base power and toughness (\d+)\/(\d+) until end of turn/i);
  if (m) take(m, { kind: 'baseset', p: parseInt(m[1], 10), t: parseInt(m[2], 10), target: 'creature' });
  m = s.match(/each creature (you control|your opponents control) has base power and toughness (\d+)\/(\d+) until end of turn/i);
  if (m) take(m, { kind: 'basesetall', scope: m[1].toLowerCase() === 'you control' ? 'you' : 'opp', p: parseInt(m[2], 10), t: parseInt(m[3], 10) });
  m = s.match(/all creatures have base power and toughness (\d+)\/(\d+) until end of turn/i);
  if (m) take(m, { kind: 'basesetall', scope: 'all', p: parseInt(m[1], 10), t: parseInt(m[2], 10) });
  m = s.match(/(you lose|target player loses|target opponent loses|each opponent loses|each player loses) (\d+) life/i);
  if (m) { const w = m[1].toLowerCase(); take(m, { kind: 'loselife', amount: parseInt(m[2], 10), who: w === 'you lose' ? 'controller' : (w === 'each player loses' ? 'each' : 'opponent') }); }
  m = s.match(/(each opponent mills|target opponent mills|that player mills) (\d+|a|an|one|two|three|four|five|six|seven) cards?/i);
  if (m) { const n = playNumWord(m[2]); if (n) take(m, { kind: 'mill', n: n, who: 'opponent' }); }
  m = s.match(/you mill (\d+|a|an|one|two|three|four|five|six|seven) cards?/i);
  if (m) { const n = playNumWord(m[1]); if (n) take(m, { kind: 'mill', n: n, who: 'controller' }); }
  m = s.match(/put the top (\d+|a|an|one|two|three|four|five|six|seven) cards? of your library into your graveyard/i);
  if (m) { const n = playNumWord(m[1]); if (n) take(m, { kind: 'mill', n: n, who: 'controller' }); }
  /* v73: rad counters join the vocabulary — fixed counts for
     each printed subject ("each player gets a rad counter" is
     The Wise Mothman's enters-or-attacks trigger), the targeted
     form (The Master, Transcendent's ETB), and the two scaling
     forms whose amount is baked in when the triggering event is
     collected: "a number of rad counters equal to its power"
     (Feral Ghoul's dies trigger — the power is the dying
     creature's last known power) and "they get that many rad
     counters" (combat damage — Radroach / Glowing One; "they"
     is the player who was dealt the damage). */
  m = s.match(/(each opponent gets|each player gets|target player gets|target opponent gets|that player gets|you get) (\d+|a|an|one|two|three|four|five|six|seven) rad counters?/i);
  if (m) {
    const n = playNumWord(m[2]);
    if (n) {
      const w = m[1].toLowerCase();
      take(m, { kind: 'rad', n: n, who: w === 'you get' ? 'controller' : (w === 'each player gets' ? 'each' : (w.indexOf('target') === 0 ? 'targetPlayer' : (w === 'that player gets' ? 'eventPlayer' : 'opponent'))) });
    }
  }
  m = s.match(/(each opponent gets|each player gets|you get) a number of rad counters equal to its power/i);
  if (m) { const w = m[1].toLowerCase(); take(m, { kind: 'rad', amountFrom: 'power', who: w === 'you get' ? 'controller' : (w === 'each player gets' ? 'each' : 'opponent') }); }
  m = s.match(/they get that many rad counters/i);
  if (m) take(m, { kind: 'rad', amountFrom: 'damage', who: 'defender' });
  /* "they get four rad counters" — Glowing One's fixed-count
     combat-damage form; "they" is the damaged player. */
  m = s.match(/they get (\d+|a|an|one|two|three|four|five|six|seven) rad counters?/i);
  if (m) { const n = playNumWord(m[1]); if (n) take(m, { kind: 'rad', n: n, who: 'defender' }); }
  /* v75: energy gains — "you get {E}{E}" (count the symbols)
     and "you get N energy counters". Only the GAIN is modelled
     (the v73 player-counter framework carries it); spending
     {E} in a cost is not, and is named in "How it plays". */
  m = s.match(/you get ((?:\{E\}\s*)+)/i);
  if (m) { const n = (m[1].match(/\{E\}/gi) || []).length; if (n) take(m, { kind: 'energy', n: n }); }
  m = s.match(/you get (\d+|a|an|one|two|three|four|five|six|seven|eight|nine|ten) energy counters?/i);
  if (m) { const n = playNumWord(m[1]) || parseInt(m[1], 10); if (n) take(m, { kind: 'energy', n: n }); }
  /* v73: proliferate and investigate, the keyword actions.
     Proliferate is claimed only standing alone as the whole
     clause (its printed form — a spell's last sentence, a
     trigger's whole effect, a mode), never as a word inside a
     larger sentence this vocabulary cannot fully run.
     Investigate's "that many times" form scales with the combat
     damage that caused it (Piper Wright) and is baked in at
     collection like the rad forms above. */
  m = s.match(/^proliferate\.?$/i);
  if (m) take(m, { kind: 'proliferate' });
  m = s.match(/investigate that many times/i);
  if (m) take(m, { kind: 'investigate', amountFrom: 'damage' });
  m = s.match(/\binvestigate\b/i);
  if (m) take(m, { kind: 'investigate', n: 1 });
  m = s.match(/(each opponent discards|that player discards|target player discards|target opponent discards|each player discards|you discard) (\d+|a|an|one|two|three|four) cards?( at random)?/i);
  if (m) { const n = playNumWord(m[2]); if (n) { const w = m[1].toLowerCase(); take(m, { kind: 'discard', n: n, who: w === 'you discard' ? 'controller' : (w === 'each player discards' ? 'each' : 'opponent'), random: !!m[3] }); } }
  m = s.match(/^discard (\d+|a|an|one|two|three|four) cards?( at random)?\.?$/i);
  if (m) { const n = playNumWord(m[1]); if (n) take(m, { kind: 'discard', n: n, who: 'controller', random: !!m[2] }); }
  m = s.match(/^sacrifice (this creature|it|this permanent)$/i);
  if (m) take(m, { kind: 'sacrifice-self' });
  /* v69 additions (batch 5) — the removal family joins the shared
     vocabulary, so spell-shaped ETBs and event/step triggers use
     the same target specs as spells. The spec parser is strict:
     any qualifier in the phrase leaves the clause unparsed. */
  m = s.match(/^(destroy|exile) target (.+)$/i);
  if (m) {
    const spec = playParseTargetSpec(m[2]);
    if (spec) take(m, { kind: m[1].toLowerCase(), spec: spec, target: (spec.types && spec.types.length === 1 && spec.types[0] === 'creature') ? 'creature' : 'perm' });
  }
  m = s.match(/^return target (.+?) to its owner[’']s hand/i);
  if (m) {
    const spec = playParseTargetSpec(m[1]);
    if (spec) take(m, { kind: 'bounce', spec: spec, target: (spec.types && spec.types.length === 1 && spec.types[0] === 'creature') ? 'creature' : 'perm' });
  }
  /* v70 additions (batch 6) — tap / untap a target permanent
     joins the shared vocabulary (activated abilities are its
     main users; clean-shape triggers get it too). The type
     phrase goes through the strict spec parser after comma
     normalisation ("artifact, creature, or land"); any
     qualifier ("target tapped creature") leaves it unparsed,
     and the "tap or untap" CHOICE shape stays manual — the
     engine never picks one side of a printed choice. */
  if (!/tap or untap|untap or tap/i.test(s)) {
    m = s.match(/\b(tap|untap) target ([a-z][a-z, ]*?)(?=\.|$)/i);
    if (m) {
      const spec = playParseTargetSpec(m[2].trim().replace(/,\s*/g, ' or ').replace(/\s+or\s+or\s+/g, ' or '));
      if (spec) take(m, { kind: m[1].toLowerCase(), spec: spec, target: (spec.types && spec.types.length === 1 && spec.types[0] === 'creature') ? 'creature' : 'perm' });
    }
  }
  return best ? { effect: best.effect, rest: best.rest } : null;
}

const PLAY_STEP_TRIGGERS = [
  { re: /^at the beginning of your upkeep\b/i, when: 'upkeep', scope: 'yours' },
  { re: /^at the beginning of each (?:player's )?upkeep\b/i, when: 'upkeep', scope: 'each' },
  { re: /^at the beginning of your draw step\b/i, when: 'draw', scope: 'yours' },
  { re: /^at the beginning of each player's draw step\b/i, when: 'draw', scope: 'each' },
  { re: /^at the beginning of combat on your turn\b/i, when: 'combat', scope: 'yours' },
  { re: /^at the beginning of each combat\b/i, when: 'combat', scope: 'each' },
  { re: /^at the beginning of your end step\b/i, when: 'endstep', scope: 'yours' },
  { re: /^at the beginning of (?:the|each) end step\b/i, when: 'endstep', scope: 'each' },
  { re: /^at the beginning of each player's end step\b/i, when: 'endstep', scope: 'each' },
  { re: /^at end of combat\b/i, when: 'endcombat', scope: 'each' }
];

/* Read a card's step triggers ("At the beginning of your upkeep,
   …" and friends). Returns [{ when, scope, effect, partial,
   optional, sentence }]: effect is the one simple parsed effect
   (null when the trigger's text is beyond the simple shapes, or
   the trigger is optional — "you may" triggers are never
   auto-run); partial means an effect was parsed but part of the
   clause was not, so the engine resolves what it parsed and logs
   a note about the rest. scope 'yours' fires only on the
   controller's own turn step; 'each' fires on every player's. */
function playParseStepTrigger(card) {
  if (!card || card.isSplit) return []; // v70: a split whole card never sits on the battlefield — its faces do
  const text = String(card.oracleText || '').replace(/\s+/g, ' ').trim();
  if (!text) return [];
  /* v67: per-line sentence split, same repair as playParseEtb —
     a keyword line before the trigger sentence must not swallow
     it. */
  const sentences = [];
  String(card.oracleText || '').split('\n').forEach(line => {
    const clean = line.replace(/\s+/g, ' ').trim();
    if (clean) (clean.match(/[^.]+\./g) || [clean]).forEach(s2 => sentences.push(s2));
  });
  const out = [];
  sentences.forEach(rawS => {
    const s = rawS.trim();
    for (let i = 0; i < PLAY_STEP_TRIGGERS.length; i++) {
      const p = PLAY_STEP_TRIGGERS[i];
      const m = s.match(p.re);
      if (!m) continue;
      const clause = s.slice(m[0].length).replace(/^[\s,]+/, '').replace(/\.$/, '').trim();
      if (/you may/i.test(s)) { out.push({ when: p.when, scope: p.scope, effect: null, partial: false, optional: true, sentence: s }); return; }
      const parsed = playParseTriggerEffectText(clause);
      if (!parsed) { out.push({ when: p.when, scope: p.scope, effect: null, partial: false, optional: false, sentence: s }); return; }
      const filler = parsed.rest.replace(/\b(and|then|the|a|an|of|your|you|it|its|that|to|on|in|with|from|this|card|cards)\b/gi, ' ').replace(/[^a-z0-9 ]/gi, ' ').trim();
      out.push({ when: p.when, scope: p.scope, effect: parsed.effect, partial: filler.length > 3, optional: false, sentence: s });
      return;
    }
  });
  return out;
}

/* ================= v68 (Play abilities batch 4): the event-trigger
   framework =================
   A general triggered-ability engine on top of the v66 stack.
   playParseEventTriggers reads "when/whenever [event], [effect]"
   sentences from oracle text and returns descriptors; the game
   code calls playCollectEventItems at the moment an event happens
   (a death inside playRemovePerm, a land drop, a cast, an attack
   declaration, combat damage, a draw, a life gain) with the
   battlefield AS IT IS at that moment, so the matching records are
   pre-matched — a watcher that enters later can never see an event
   from before it arrived. Records queue on G.evQueue and
   playProcessEvents turns them into stack items in APNAP order
   (the active player's triggers are put on first, so the other
   player's resolve first — the same rule the step triggers use),
   and playResolveStack drains them through the one pipeline both
   parsers feed: a sentence is claimed by exactly one parser (the
   step parser owns "at the beginning of…", this one owns
   "when/whenever…", playParseEtb owns a card's own "enters"), so
   nothing can double-fire.
   House rules, same as the older parsers: "you may" triggers are
   NEVER auto-run — when one would fire, the log carries a manual
   note instead; an intervening "if" or an effect tail the simple
   vocabulary cannot parse makes the trigger partial (the clean
   parsed effects resolve, the rest is logged as manual); a
   trigger whose effect is entirely beyond the vocabulary still
   FIRES a manual note at the right moment, so the table knows it
   happened. One trigger fires per occurrence (three deaths = three
   firings) unless the card says "one or more", which is deduped
   per batch. Tokens dying DO fire dies triggers, then cease to
   exist (they never reach a graveyard). Documented
   simplifications: first-strike-step deaths and combat-damage
   triggers resolve after the regular damage step rather than
   between steps; life loss from DAMAGE does not fire "whenever
   you lose life" triggers (only explicit "lose life" effects do,
   via playLoseLife); enters-watchers collected during a spell's
   resolution process at the resolver's closing sweep, so a
   permanent's own ETB resolves before other permanents' enters
   watchers see it (same-controller outcomes are identical; the
   order only differs across controllers). */

const PLAY_EVENT_LABELS = {
  dies: 'dies', leaves: 'leaves-the-battlefield', attacks: 'attacks', declareAttack: 'attacks',
  combatDamage: 'combat-damage', cast: 'cast-spell', entersCreature: 'enters-the-battlefield',
  entersLand: 'landfall', draw: 'draw', gainlife: 'gain-life', loselife: 'lose-life',
  /* v73: milling (rad's home event) and the combined
     enters-or-attacks trigger (The Wise Mothman). */
  mill: 'mill', entersOrAttacks: 'enters-or-attacks'
};

function playEventSubtypeHit(card, subtype) {
  if (!subtype || !card) return false;
  return new RegExp('\\b' + subtype.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\b').test(card.typeLine || '');
}

/* Analyse the subject of a creature-event sentence — "a creature
   you control", "another Zombie", "equipped creature", "this
   creature or another creature you control"… Returns null when the
   subject is not creature-shaped (the sentence then stays
   manual). */
function playEventSubject(rawSubj, card) {
  const out = { scope: 'any', anotherOnly: false, once: false, subtype: null, hostSubject: false, selfPlus: false };
  let s = String(rawSubj || '').replace(/\s+/g, ' ').trim().toLowerCase();
  if (!s) return null;
  /* the ways a card names itself in a subject: the full name, the
     part before a comma ("Urza, …" → "Urza"), the part before
     " the " ("Vela the Night-Clad" → "Vela"), or just "this …" */
  const nm0 = String(card.name || '').split(' // ')[0];
  const selfNames = ['this creature', 'this permanent', nm0.toLowerCase(), nm0.split(',')[0].toLowerCase(), nm0.split(' the ')[0].toLowerCase(), nm0.split(' ')[0].toLowerCase()];
  for (let i = 0; i < selfNames.length; i++) {
    const nm = selfNames[i];
    if (nm && s.indexOf(nm + ' or another ') === 0) { out.selfPlus = true; s = s.slice(nm.length + 4).trim(); break; }
  }
  if (/^equipped creature\b/.test(s)) { out.hostSubject = true; return out; }
  if (/one or more/.test(s)) out.once = true;
  if (/an opponent controls|opponent controls/.test(s)) out.scope = 'opponents';
  else if (/you control/.test(s)) out.scope = 'yours';
  if (/\banother\b/.test(s)) out.anotherOnly = true;
  if (s.indexOf('creature') >= 0 || s.indexOf('permanent') >= 0 || /\blands?\b/.test(s)) return out;
  /* subtype-only subject ("a Goblin", "another Zombie you control") */
  const rawWords = String(rawSubj || '').replace(/\s+/g, ' ').trim()
    .replace(/^(a|an|another|one or more|other)\s+/i, '')
    .replace(/\s+(you control|an opponent controls|opponent controls)$/i, '')
    .trim();
  if (/^[A-Z][A-Za-z'-]*$/.test(rawWords)) { out.subtype = rawWords; return out; }
  return null;
}

/* Parse ONE "when/whenever…" sentence into an event descriptor,
   or null when the sentence is not an event trigger this engine
   claims (the card's own ETB, combined "enters or attacks",
   counting forms like "your second spell", and anything whose
   subject is not understood all stay manual). */
/* v72: does an event-trigger "subject" captured by a lazy match
   actually span a clause boundary? True when it contains a comma
   that is not part of the card's own leading name ("Minotaur,
   Roxxon CEO or another nontoken creature" is one subject;
   "this creature enters, exile … until this creature" is two
   clauses wearing a trenchcoat). */
function playSubjCrossesClause(subj, nameFull) {
  let t = String(subj || '').trim();
  const full = String(nameFull || '').toLowerCase();
  if (full && t.toLowerCase().indexOf(full) === 0) t = t.slice(full.length);
  return t.indexOf(',') >= 0;
}

function playParseEventSentence(card, s) {
  const nameFull = String(card.name || '').split(' // ')[0];
  const esc = x => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const SELF = '(?:this (?:creature|permanent|equipment|enchantment|artifact|land|vehicle)|' + esc(nameFull) + '|' + esc(nameFull.split(',')[0]) + '|' + esc(nameFull.split(' the ')[0]) + ')';
  let m = null, d = null;
  if ((m = s.match(new RegExp('^when(?:ever)? ' + SELF + ' dies\\b', 'i')))) d = { event: 'dies', selfOnly: true };
  else if ((m = s.match(/^when(?:ever)? (.+?) dies\b/i))) { if (playSubjCrossesClause(m[1], nameFull)) return null; const a = playEventSubject(m[1], card); if (!a) return null; d = Object.assign({ event: 'dies' }, a); }
  else if ((m = s.match(new RegExp('^when(?:ever)? ' + SELF + ' leaves the battlefield\\b', 'i')))) d = { event: 'leaves', selfOnly: true };
  /* v72: a comma inside the "subject" means the match ran across
     a clause boundary — e.g. the Banisher Priest class ("When
     this creature enters, exile … until this creature leaves the
     battlefield") is an ETB with an until-clause, NOT a leaves
     trigger; the lazy match used to manufacture a bogus leaves
     descriptor that fired a false manual note whenever anything
     left. The one legitimate comma in a subject is the card's own
     comma-bearing name ("Minotaur, Roxxon CEO or another …
     creature dies"), which playSubjCrossesClause strips first. */
  else if ((m = s.match(/^when(?:ever)? (.+?) leaves the battlefield\b/i))) { if (playSubjCrossesClause(m[1], nameFull)) return null; const a = playEventSubject(m[1], card); if (!a) return null; d = Object.assign({ event: 'leaves' }, a); }
  /* v73: the combined "enters or attacks" self trigger (The
     Wise Mothman) — claimed before the single-event branches,
     whose " or " guards would refuse it. It fires on BOTH
     events (see playEventMatches); the card's own ETB parser
     never sees the sentence (it starts with "whenever"), so
     nothing double-fires. */
  else if ((m = s.match(new RegExp('^when(?:ever)? ' + SELF + ' enters or attacks\\b', 'i')))) d = { event: 'entersOrAttacks', selfOnly: true };
  else if ((m = s.match(new RegExp('^when(?:ever)? ' + SELF + ' attacks\\b', 'i')))) d = { event: 'attacks', selfOnly: true };
  else if ((m = s.match(/^when(?:ever)? you attack\b/i))) d = { event: 'declareAttack', scope: 'yours' };
  else if ((m = s.match(/^when(?:ever)? a creature attacks you\b/i))) d = { event: 'attacks', scope: 'defender' };
  else if ((m = s.match(/^when(?:ever)? (.+?) attacks?\b/i))) {
    if (m[1].indexOf(' or ') >= 0) return null; /* "enters or attacks" and friends stay manual */
    const a = playEventSubject(m[1], card); if (!a) return null; d = Object.assign({ event: 'attacks' }, a);
  }
  else if ((m = s.match(new RegExp('^when(?:ever)? ' + SELF + ' deals combat damage to (a player|an opponent|you)\\b', 'i')))) d = { event: 'combatDamage', selfOnly: true, destYou: /you$/i.test(m[1]) };
  else if ((m = s.match(/^when(?:ever)? (.+?) deals combat damage to (a player|an opponent|you)\b/i))) {
    const a = playEventSubject(m[1], card); if (!a) return null;
    d = Object.assign({ event: 'combatDamage', destYou: /^you$/i.test(m[2]) }, a);
  }
  else if ((m = s.match(/^when(?:ever)? (you cast|an opponent casts|a player casts) ([^,]+)/i))) {
    const restLow = m[2].toLowerCase();
    if (!/spell/.test(restLow)) return null;
    if (/\b(first|second|third)\b/.test(restLow)) return null; /* counting forms stay manual */
    d = { event: 'cast', scope: m[1].toLowerCase() === 'you cast' ? 'yours' : (m[1].toLowerCase().indexOf('opponent') >= 0 ? 'opponents' : 'any'), typeFilter: null };
    if (/noncreature/.test(restLow)) d.typeFilter = 'noncreature';
    else if (/instant or sorcery/.test(restLow)) d.typeFilter = 'instantOrSorcery';
    else if (/instant/.test(restLow)) d.typeFilter = 'instant';
    else if (/sorcery/.test(restLow)) d.typeFilter = 'sorcery';
    else if (/creature/.test(restLow)) d.typeFilter = 'creature';
    else if (/artifact/.test(restLow)) d.typeFilter = 'artifact';
    else if (/enchantment/.test(restLow)) d.typeFilter = 'enchantment';
    else if (/historic/.test(restLow)) d.typeFilter = 'historic';
    const extra = restLow.replace(/[^a-z ]/g, ' ').split(/\s+/).filter(w => ['a', 'an', 'spell', 'spells', 'instant', 'sorcery', 'creature', 'noncreature', 'artifact', 'enchantment', 'historic', 'or'].indexOf(w) < 0);
    if (extra.length) d.partial = true; /* a condition the engine cannot check (mana value, colours…) */
  }
  else if ((m = s.match(/^when(?:ever)? (.+?) enters(?: the battlefield)?\b/i))) {
    if (m[1].indexOf(' or ') >= 0) return null;
    if (new RegExp('^' + SELF + '$', 'i').test(m[1].trim())) return null; /* its own ETB — playParseEtb owns it */
    const a = playEventSubject(m[1], card); if (!a) return null;
    d = Object.assign({ event: /\bland\b/i.test(m[1]) ? 'entersLand' : 'entersCreature' }, a);
  }
  else if ((m = s.match(/^when(?:ever)? (you draw|an opponent draws|a player draws) a card\b/i))) {
    d = { event: 'draw', scope: m[1].toLowerCase() === 'you draw' ? 'yours' : (m[1].toLowerCase().indexOf('opponent') >= 0 ? 'opponents' : 'any') };
  }
  else if ((m = s.match(/^when(?:ever)? (you gain|a player gains|an opponent gains) life\b/i))) {
    d = { event: 'gainlife', scope: m[1].toLowerCase() === 'you gain' ? 'yours' : (m[1].toLowerCase().indexOf('opponent') >= 0 ? 'opponents' : 'any') };
  }
  else if ((m = s.match(/^when(?:ever)? (you lose|a player loses|an opponent loses) life\b/i))) {
    d = { event: 'loselife', scope: m[1].toLowerCase() === 'you lose' ? 'yours' : (m[1].toLowerCase().indexOf('opponent') >= 0 ? 'opponents' : 'any') };
  }
  /* v73: mill watchers. "One or more nonland cards are milled"
     is the batch form (The Wise Mothman — once per mill, however
     many cards it moved; its effect is the counters-milled
     shape handled below). "A player / an opponent / you mill(s)
     a (nonland) card" is the per-card form (Glowing One): one
     firing per qualifying card milled, expanded at collection
     time in playCollectEventItems. A mill sentence carrying a
     zone condition ("…if this creature is in your graveyard" —
     Infesting Radroach) is NOT claimed: its subject is not on
     the battlefield, so no watcher could ever see it honestly. */
  else if ((m = s.match(/^when(?:ever)? one or more nonland cards are milled\b/i))) d = { event: 'mill', scope: 'any', once: true, nonlandOnly: true };
  else if ((m = s.match(/^when(?:ever)? (a player|an opponent|you) mills? (?:an? |one or more )?(nonland )?cards?\b/i))) {
    if (/if this/i.test(s)) return null;
    d = { event: 'mill', perCard: true, nonlandOnly: !!m[2], scope: m[1].toLowerCase() === 'you' ? 'yours' : (m[1].toLowerCase() === 'an opponent' ? 'opponents' : 'any') };
  }
  else return null;
  /* the effect clause is whatever follows the event match */
  const rest0 = s.slice(m[0].length).replace(/^[\s,]+/, '').replace(/\.\s*$/, '').trim();
  if (/^or\b/i.test(rest0)) return null; /* "dies or is exiled", "enters or attacks" tails */
  d.optional = /you may/i.test(s);
  if (d.partial !== true) d.partial = false;
  d.effects = [];
  if (d.optional) { d.sentence = s; return d; }
  if (/^if\b/i.test(rest0)) d.partial = true; /* intervening-if: the parsed clause still resolves, the condition is the table's to check */
  /* effects that name the card ("put a counter on Elenda",
     "Vela gets…") read as self-effects */
  const clause0 = rest0
    .replace(new RegExp(' on ' + esc(nameFull) + '\\b', 'gi'), ' on this creature')
    .replace(new RegExp(' on ' + esc(nameFull.split(',')[0]) + '\\b', 'gi'), ' on this creature')
    .replace(new RegExp('^' + esc(nameFull) + ' gets\\b', 'i'), 'this creature gets')
    .replace(new RegExp('^' + esc(nameFull.split(',')[0]) + ' gets\\b', 'i'), 'this creature gets');
  let clause = clause0, guard = 0;
  /* v73: The Wise Mothman's mill effect — "put a +1/+1 counter
     on each of up to X target creatures, where X is the number
     of nonland cards milled this way". The count is not a
     number at parse time: it is baked into the stack item when
     the mill is collected (item.millNonland) and the picks are
     made at resolution (the human taps creatures in a panel;
     the AI takes its biggest). The "where X is…" tail DEFINES
     that count, so it is consumed here, not left as a partial
     remainder. */
  if (d.event === 'mill' && /put a \+1\/\+1 counter on each of up to X target creatures/i.test(clause)) {
    d.effects.push({ kind: 'counters-milled' });
    clause = clause.replace(/put a \+1\/\+1 counter on each of up to X target creatures/i, ' ')
      .replace(/,?\s*where X is the number of nonland cards milled( this way)?/i, ' ')
      .replace(/^[\s,]+/, '').trim();
  }
  while (clause && guard++ < 3) {
    const parsed = playParseTriggerEffectText(clause);
    if (!parsed) break;
    d.effects.push(parsed.effect);
    clause = parsed.rest.replace(/^[\s,]+/, '').replace(/^(and|then)\s+/i, '').trim();
  }
  if (d.effects.length) {
    /* the leftover may still hold the effect's own SUBJECT
       ("this Equipment deals…", "Niv-Mizzet deals…") — that is
       not an unparsed effect, so names and subject words are
       stripped before judging what is really left over. */
    let leftover = clause;
    [nameFull, nameFull.split(',')[0]].forEach(nm => { if (nm) leftover = leftover.replace(new RegExp(esc(nm), 'gi'), ' '); });
    const filler = leftover.replace(/\b(and|then|the|a|an|of|your|you|it|its|that|to|on|in|with|from|this|card|cards|creature|player|opponent|each|equipment|deals)\b/gi, ' ').replace(/[^a-z0-9 ]/gi, ' ').trim();
    if (filler.length > 3) d.partial = true;
  }
  d.sentence = s;
  return d;
}

/* Read a card's event triggers ("when/whenever…"). Returns
   descriptors [{ event, scope, selfOnly, anotherOnly, selfPlus,
   once, subtype, hostSubject, typeFilter, destYou, effects,
   partial, optional, sentence }]. Reminder text (parentheses) is
   stripped first — a real trigger never lives inside it. */
function playParseEventTriggers(card) {
  if (!card || !card.oracleText || card.isSplit) return []; // v70: per face, never the joined whole
  const out = [];
  String(card.oracleText).replace(/\([^)]*\)/g, ' ').split('\n').forEach(line => {
    const clean = line.replace(/\s+/g, ' ').trim();
    if (!clean) return;
    (clean.match(/[^.]+\./g) || [clean]).forEach(rawS => {
      let s = rawS.trim();
      s = s.replace(/^[A-Z][A-Za-z' -]*? — /, ''); /* ability-word prefix: "Landfall — …" */
      if (!/^when/i.test(s)) return;
      const d = playParseEventSentence(card, s);
      if (d) out.push(d);
    });
  });
  return out;
}

/* Every permanent currently on a battlefield, in APNAP push
   order: the ACTIVE player's permanents first (so theirs go on
   the stack first and resolve last). */
function playEventWatchers(G) {
  const other = G.active === 'you' ? 'ai' : 'you';
  const out = [];
  [G.active, other].forEach(w => G.players[w].battlefield.forEach(pm => out.push({ who: w, pm: pm })));
  return out;
}

function playEventMatches(d, C, W, evt) {
  const scopeHit = sc => sc === 'any' ? true : sc === 'yours' ? evt.who === C : sc === 'opponents' ? evt.who !== C : false;
  switch (d.event) {
    case 'dies': case 'leaves': {
      if (d.hostSubject) return W.pm.attachedTo != null && evt.pm && W.pm.attachedTo === evt.pm.id;
      if (d.selfOnly) return evt.pm && W.pm.id === evt.pm.id;
      if (d.selfPlus && evt.pm && W.pm.id === evt.pm.id) return true;
      if (d.anotherOnly && evt.pm && W.pm.id === evt.pm.id) return false;
      if (d.subtype && !playEventSubtypeHit(evt.card, d.subtype)) return false;
      return scopeHit(d.scope);
    }
    case 'attacks': {
      if (d.hostSubject) return W.pm.attachedTo != null && evt.pm && W.pm.attachedTo === evt.pm.id;
      if (d.selfOnly) return evt.pm && W.pm.id === evt.pm.id;
      if (d.scope === 'defender') return evt.defender === C && evt.who !== C;
      if (d.subtype && !playEventSubtypeHit(evt.card, d.subtype)) return false;
      return scopeHit(d.scope);
    }
    case 'declareAttack': return scopeHit(d.scope || 'yours');
    case 'combatDamage': {
      if (d.destYou && evt.defender !== C) return false;
      if (d.hostSubject) return W.pm.attachedTo != null && evt.pm && W.pm.attachedTo === evt.pm.id;
      if (d.selfOnly) return evt.pm && W.pm.id === evt.pm.id;
      if (d.subtype && !playEventSubtypeHit(evt.card, d.subtype)) return false;
      return scopeHit(d.scope);
    }
    case 'cast': {
      if (!scopeHit(d.scope)) return false;
      const c = evt.card;
      switch (d.typeFilter) {
        case null: return true;
        case 'instant': return !!c.isInstant;
        case 'sorcery': return !!c.isSorcery;
        case 'instantOrSorcery': return !!(c.isInstant || c.isSorcery);
        case 'creature': return !!c.isCreature;
        case 'noncreature': return !c.isCreature;
        case 'artifact': return !!c.isArtifact;
        case 'enchantment': return !!c.isEnchantment;
        case 'historic': return !!(c.isLegendary || c.isArtifact || /\bSaga\b/.test(c.typeLine || ''));
      }
      return true;
    }
    case 'entersCreature': case 'entersLand': {
      if (evt.pm && W.pm.id === evt.pm.id) return false; /* never its own entry — that is its ETB */
      if (d.event === 'entersCreature' && !evt.card.isCreature) return false;
      if (d.event === 'entersLand' && !evt.card.isLand) return false;
      if (d.subtype && !playEventSubtypeHit(evt.card, d.subtype)) return false;
      return scopeHit(d.scope);
    }
    case 'draw': case 'gainlife': case 'loselife': return scopeHit(d.scope);
    /* v73: the combined enters-or-attacks trigger fires on
       either event, but only for the watcher ITSELF (its own
       entry is not its ETB — the event framework collects the
       entry with the new permanent already on the battlefield,
       so the self match is exact). */
    case 'entersOrAttacks': {
      if (evt.type !== 'enters' && evt.type !== 'attacks') return false;
      return evt.pm && W.pm.id === evt.pm.id;
    }
    /* v73: a mill watcher matches the player who milled; the
       nonland forms additionally need at least one nonland card
       in the mill (the per-card expansion happens at
       collection). */
    case 'mill': {
      if (d.nonlandOnly && !(evt.nonland > 0)) return false;
      return scopeHit(d.scope);
    }
  }
  return false;
}

/* Match one event against a watcher list captured at the moment
   the event happened. evt: { type, who, pm, card, defender } —
   who is the event's actor (the dying permanent's controller, the
   attacker, the caster, the drawer…); pm/card are the event's
   subject permanent/card when there is one. */
function playCollectEventItems(G, evt, watchers) {
  const recs = [];
  (watchers || []).forEach(W => {
    playParseEventTriggers(W.pm.card).forEach(d => {
      if (d.event !== evt.type && !(evt.type === 'enters' && (d.event === 'entersCreature' || d.event === 'entersLand')) &&
          !(d.event === 'entersOrAttacks' && (evt.type === 'enters' || evt.type === 'attacks'))) return;
      if (!playEventMatches(d, W.who, W, evt)) return;
      /* v73: effects whose amount is defined by the event
         itself ("that many rad counters", "a number of rad
         counters equal to its power", "investigate that many
         times") are BAKED here, while the event's numbers are
         in hand — combat damage dealt, the dying creature's
         last known power — so the stack item resolves with a
         plain count. The mill's nonland count and the damaged
         player ride along on the record for the same reason. */
      const baked = (d.effects || []).map(e => {
        if (e.amountFrom === 'damage' && evt.amount != null) { const c = Object.assign({}, e); delete c.amountFrom; c.n = evt.amount; return c; }
        if (e.amountFrom === 'power' && evt.power != null) { const c = Object.assign({}, e); delete c.amountFrom; c.n = evt.power; return c; }
        return e;
      });
      const rec = {
        who: W.who, sourceName: W.pm.card.name, sourceCard: W.pm.card, sourcePermId: W.pm.id,
        labelWord: PLAY_EVENT_LABELS[d.event] || 'event', effects: baked, partial: !!d.partial,
        optional: !!d.optional, once: !!d.once, sentence: d.sentence,
        millNonland: evt.type === 'mill' ? (evt.nonland || 0) : null,
        millWho: evt.type === 'mill' ? evt.who : null,
        defender: evt.defender || null
      };
      /* v73: a per-card mill watcher fires once per qualifying
         card in the mill (Glowing One gains 1 life per nonland
         card), not once per mill action. */
      const times = (evt.type === 'mill' && d.perCard) ? Math.max(0, d.nonlandOnly ? (evt.nonland || 0) : (evt.total || 0)) : 1;
      for (let ti = 0; ti < times; ti++) recs.push(rec);
    });
  });
  return recs;
}

function playQueueEventItems(G, recs) {
  if (!recs || !recs.length) return;
  if (!G.evQueue) G.evQueue = [];
  recs.forEach(r => G.evQueue.push(r));
}

/* Turn every queued record into a stack item (or a manual note,
   for "you may" triggers and effects beyond the vocabulary) in
   APNAP order. Records are re-sorted here because one batch can
   mix several event sites; the active player's records go on
   first so the other player's resolve first. */
function playProcessEvents(G) {
  if (!G.evQueue || !G.evQueue.length) return;
  const recs = G.evQueue;
  G.evQueue = [];
  const ordered = recs.filter(r => r.who === G.active).concat(recs.filter(r => r.who !== G.active));
  const seenOnce = {};
  ordered.forEach(r => {
    if (r.once) {
      const key = r.who + '|' + r.sourcePermId + '|' + r.sentence;
      if (seenOnce[key]) return;
      seenOnce[key] = true;
    }
    if (r.optional || !r.effects || !r.effects.length) {
      playLog(G, r.sourceName + ' has a ' + r.labelWord + ' trigger the game does not auto-run — resolve it manually from the card text.');
      return;
    }
    const item = {
      kind: 'trigger', who: r.who, sourceName: r.sourceName, sourceCard: r.sourceCard, sourcePermId: r.sourcePermId,
      label: r.sourceName + '’s ' + r.labelWord + ' trigger',
      effects: r.effects, target: null, partial: !!r.partial,
      /* v73: the mill context the counters-milled effect and
         the defender-scaled rad effects resolve from. */
      millNonland: r.millNonland, millWho: r.millWho, defender: r.defender
    };
    item.needsTarget = item.effects.some(playEffectNeedsTarget);
    if (!G.stack) G.stack = [];
    G.stack.push(item);
    playLog(G, 'On the stack: ' + item.label + ' (' + item.effects.map(playDescribeEffect).join(', ') + ').');
  });
}

function playFireEventItems(G, recs) {
  playQueueEventItems(G, recs);
  playProcessEvents(G);
}

/* Life gain with its event hook: every engine life gain routes
   through here so "whenever you gain life" watchers see it.
   (Direct life SETS and damage are not gains.) */
function playGainLife(G, who, amount) {
  G.players[who].life += amount;
  if (amount > 0) playQueueEventItems(G, playCollectEventItems(G, { type: 'gainlife', who: who }, playEventWatchers(G)));
  playRefreshStatics(G); /* v76: life-total counts (Serra Avatar) track immediately */
}

/* Explicit life loss (an effect that says "lose life") with its
   event hook. Damage-caused life loss does NOT route through
   here — that is the documented simplification above. */
function playLoseLife(G, who, amount) {
  G.players[who].life -= amount;
  if (amount > 0) playQueueEventItems(G, playCollectEventItems(G, { type: 'loselife', who: who }, playEventWatchers(G)));
  playRefreshStatics(G); /* v76: life-total counts track immediately */
}

/* The engine's choice when a player must discard without choosing
   (the AI, or a random discard): lands first, then the most
   expensive card — the cleanup heuristic. playDiscard logs it. */
function playAutoDiscard(G, who, random) {
  const P = G.players[who];
  if (!P.hand.length) return;
  let idx;
  if (random) idx = Math.floor(Math.random() * P.hand.length);
  else {
    idx = P.hand.findIndex(c => c.isLand);
    if (idx < 0) idx = P.hand.reduce((bi, c, i) => (c.cmc > P.hand[bi].cmc ? i : bi), 0);
  }
  playDiscard(G, who, idx);
}

/* The human tapped a hand card to satisfy a pending discard:
   discard it, and when the count is satisfied, keep draining the
   stack. Mirrors playResolveStackTarget. */
function playApplyDiscard(G, handIdx) {
  const pend = G.pendingDiscard;
  if (!pend) return false;
  const P = G.players[pend.player];
  if (handIdx < 0 || handIdx >= P.hand.length) return false;
  playDiscard(G, pend.player, handIdx);
  pend.n -= 1;
  if (pend.n <= 0) {
    G.pendingDiscard = null;
    playResolveStack(G);
  }
  return true;
}

function playEffectNeedsTarget(e) {
  if (!e) return false;
  /* v69: the removal family always targets (by spec). Damage
     targets only in its targeted shapes — the each-creature /
     each-opponent sweeps need no target. */
  if (e.kind === 'destroy' || e.kind === 'exile' || e.kind === 'bounce') return true;
  if (e.kind === 'exile-linked') return true; /* v72 */
  if (e.kind === 'tap' || e.kind === 'untap') return true; /* v70 */
  if (e.kind === 'damage') return e.target === 'any' || e.target === 'creature' || e.target === 'player';
  /* v73: "target player gets N rad counters" (The Master,
     Transcendent) targets a player, collected like damage's. */
  if (e.kind === 'rad') return e.who === 'targetPlayer';
  return (e.kind === 'counters' || e.kind === 'counters-minus' || e.kind === 'pump' || e.kind === 'baseset') && e.target === 'creature';
}
/* Does this effect (a spell's, or a chosen modal mode's) need a
   target chosen at cast time? */
function playSpellNeedsTarget(e) {
  /* v73: an X spell needs a target when any of its clauses does. */
  if (e && e.kind === 'xspell') return (e.effects || []).some(playEffectNeedsTarget);
  return playEffectNeedsTarget(e);
}

function playDescribeEffect(e) {
  if (!e) return 'a trigger';
  if (e.kind === 'draw') return (e.who === 'each' ? 'each player draws ' : e.who === 'opponent' ? 'each opponent draws ' : 'draw ') + e.n + ' card' + (e.n > 1 ? 's' : '');
  if (e.kind === 'gainlife') return (e.who === 'each' ? 'each player gains ' : 'gain ') + e.amount + ' life';
  if (e.kind === 'damage' && e.target === 'eachCreature') return 'deal ' + e.amount + ' damage to each creature';
  if (e.kind === 'damage') return 'deal ' + e.amount + ' damage';
  if (e.kind === 'token') return 'create ' + e.n + ' ' + e.p + '/' + e.t + ' ' + e.tokenName + ' token' + (e.n > 1 ? 's' : '');
  if (e.kind === 'counters') return 'put ' + e.n + ' +1/+1 counter' + (e.n > 1 ? 's' : '');
  if (e.kind === 'look' || e.kind === 'scry') return (e.kind === 'look' ? 'look at' : 'scry') + ' the top ' + e.n;
  if (e.kind === 'lookland') return 'look at the top ' + e.n + ' — you may put a land from among them onto the battlefield tapped, the rest on the bottom';
  /* v68 effect kinds */
  if (e.kind === 'loselife') return (e.who === 'opponent' ? 'an opponent loses ' : e.who === 'each' ? 'each player loses ' : 'you lose ') + e.amount + ' life';
  if (e.kind === 'mill') return (e.who === 'opponent' ? 'an opponent mills ' : 'mill ') + e.n + ' card' + (e.n > 1 ? 's' : '');
  if (e.kind === 'pump') return (e.target === 'creature' ? 'a target creature' : 'this creature') + ' gets +' + e.p + '/+' + e.t + ' until end of turn';
  if (e.kind === 'pumpall') return 'creatures you control get +' + e.p + '/+' + e.t + ' until end of turn';
  if (e.kind === 'counters-minus') return 'put ' + e.n + ' -1/-1 counter' + (e.n > 1 ? 's' : '') + (e.target === 'creature' ? ' on a creature' : '');
  if (e.kind === 'sacrifice-self') return 'sacrifice this permanent';
  if (e.kind === 'discard') return (e.who === 'opponent' ? 'an opponent discards ' : e.who === 'each' ? 'each player discards ' : 'discard ') + e.n + ' card' + (e.n > 1 ? 's' : '') + (e.random ? ' at random' : '');
  /* v69 effect kinds */
  if (e.kind === 'destroy') return 'destroy ' + playSpecNoun(e.spec);
  if (e.kind === 'exile') return 'exile ' + playSpecNoun(e.spec);
  if (e.kind === 'bounce') return 'return ' + playSpecNoun(e.spec) + ' to its owner’s hand';
  if (e.kind === 'tap') return 'tap ' + playSpecNoun(e.spec); /* v70 */
  if (e.kind === 'untap') return 'untap ' + playSpecNoun(e.spec); /* v70 */
  if (e.kind === 'exile-linked') return 'exile ' + playSpecNoun(e.spec) + ' until this leaves the battlefield'; /* v72 */
  if (e.kind === 'counters-each') return 'put ' + e.n + ' +1/+1 counter' + (e.n > 1 ? 's' : '') + ' on each creature in a group'; /* v72 */
  if (e.kind === 'counters-minus-each') return 'put ' + e.n + ' -1/-1 counter' + (e.n > 1 ? 's' : '') + ' on each creature in a group'; /* v72 */
  if (e.kind === 'reanimate') return 'return a card from a graveyard to ' + (e.dest === 'battlefield' ? 'the battlefield' : 'its owner’s hand'); /* v72 */
  if (e.kind === 'search') return 'search for ' + (e.upTo ? 'up to ' : '') + e.count + ' ' + playSearchFilterNoun(e.filter) + ' card' + (e.count > 1 ? 's' : '');
  /* v73 kinds */
  if (e.kind === 'energy') return 'get ' + e.n + ' energy counter' + (e.n === 1 ? '' : 's');
  if (e.kind === 'rad') return (e.who === 'each' ? 'each player gets ' : e.who === 'opponent' ? 'each opponent gets ' : e.who === 'targetPlayer' ? 'target player gets ' : e.who === 'defender' ? 'the damaged player gets ' : 'get ') +
    (e.amountFrom ? 'a number of' : (e.xScale ? 'X' : e.n)) + ' rad counter' + (e.n === 1 && !e.xScale ? '' : 's');
  if (e.kind === 'proliferate') return 'proliferate';
  if (e.kind === 'investigate') return 'investigate' + (e.amountFrom ? ' that many times' : (e.n && e.n > 1 ? ' ' + e.n + ' times' : '')) + ' (create a Clue token)';
  if (e.kind === 'counters-milled') return 'put a +1/+1 counter on each of up to X target creatures (X = the nonland cards milled)';
  if (e.kind === 'radmill') return 'mill for your rad counters, losing life and shedding a counter per nonland card milled';
  if (e.kind === 'setbase') return 'creatures you control have base power and toughness X/X until end of turn';
  if (e.kind === 'baseset') return 'a target creature has base power and toughness ' + e.p + '/' + e.t + ' until end of turn';
  if (e.kind === 'basesetall') return (e.scope === 'all' ? 'all creatures' : (e.scope === 'opp' ? "each creature your opponents control" : 'each creature you control')) + ' has base power and toughness ' + e.p + '/' + e.t + ' until end of turn';
  if (e.kind === 'counter') return e.soft ? 'counter a spell unless its controller pays {' + e.soft.generic + '}' : 'counter a spell';
  return 'an effect';
}

/* Does a legal target exist anywhere for this stack item's
   targeted effect? Checked before pausing for the human, so a
   trigger with no legal target is removed with a note instead of
   soft-locking the game. */
function playTriggerHasLegalTarget(G, item) {
  const eff = (item.effects || []).find(playEffectNeedsTarget);
  if (!eff) return true;
  if (eff.kind === 'damage' && eff.target !== 'creature') return true; // a player is always there
  if (eff.kind === 'rad') return true; /* v73: a player is always there */
  /* v69: spec-targeted removal — any permanent matching the spec
     that is also a legal target for this source. */
  if (eff.spec) {
    /* v72: an opponent-controls-only spec (the exile-linked
       shape) only ever looks at the other side. */
    const sides = eff.oppOnly ? [item.who === 'you' ? 'ai' : 'you'] : ['you', 'ai'];
    return sides.some(w => G.players[w].battlefield.some(pm =>
      playSpecMatchesPm(eff.spec, pm) && playTargetLegal(G, item.who, item.sourceCard, w, pm).ok));
  }
  /* v67: "a creature exists" is not enough — it must be a LEGAL
     target for this source (protection / hexproof / shroud). */
  return ['you', 'ai'].some(w => G.players[w].battlefield.some(pm =>
    pm.card.isCreature && playTargetLegal(G, item.who, item.sourceCard, w, pm).ok));
}

/* The AI's target for one of its own stack triggers: damage at
   the biggest enemy creature it can kill, else at the enemy
   player; counters on its own biggest creature. Mirrors
   playAiEtbTarget. Returns null when there is no legal target. */
function playAiTriggerTarget(G, who, effects, sourceCard) {
  const eff = (effects || []).find(playEffectNeedsTarget);
  if (!eff) return null;
  const foeKey = who === 'you' ? 'ai' : 'you';
  /* v69: spec-targeted removal — the AI hits the opponent's most
     expensive matching permanent (destroy skips indestructible). */
  if (eff.spec) {
    const victims = G.players[foeKey].battlefield.filter(pm => playSpecMatchesPm(eff.spec, pm) &&
      !(eff.kind === 'destroy' && playHasKw(pm, 'indestructible')) &&
      playTargetLegal(G, who, sourceCard, foeKey, pm).ok)
      .sort((a, b) => (b.card.cmc - a.card.cmc) || (playEffPower(b) - playEffPower(a)));
    return victims.length ? { kind: 'perm', player: foeKey, permId: victims[0].id } : null;
  }
  /* v73: rad counters go on the ENEMY — rad mills their library
     and costs them life, so the AI hands them to the foe. */
  if (eff.kind === 'rad') return { kind: 'player', player: foeKey };
  if (eff.kind === 'counters' || eff.kind === 'pump') {
    const own = G.players[who].battlefield.filter(pm => pm.card.isCreature &&
      playTargetLegal(G, who, sourceCard, who, pm).ok)
      .sort((a, b) => playEffPower(b) - playEffPower(a))[0];
    return own ? { kind: 'perm', player: who, permId: own.id } : null;
  }
  /* v70: tap / untap targets — tap the opponent's biggest
     untapped matching permanent; untap your own biggest tapped
     one. (The AI's activated abilities supply their targets at
     activation time; this is the stack-pause fallback.) */
  if (eff.kind === 'tap') {
    const victims = G.players[foeKey].battlefield.filter(pm => playSpecMatchesPm(eff.spec, pm) && !pm.tapped &&
      playTargetLegal(G, who, sourceCard, foeKey, pm).ok)
      .sort((a, b) => playEffPower(b) - playEffPower(a));
    return victims.length ? { kind: 'perm', player: foeKey, permId: victims[0].id } : null;
  }
  if (eff.kind === 'untap') {
    const own = G.players[who].battlefield.filter(pm => playSpecMatchesPm(eff.spec, pm) && pm.tapped &&
      playTargetLegal(G, who, sourceCard, who, pm).ok)
      .sort((a, b) => playEffPower(b) - playEffPower(a))[0];
    return own ? { kind: 'perm', player: who, permId: own.id } : null;
  }
  if (eff.kind === 'counters-minus') {
    const victims = G.players[foeKey].battlefield.filter(pm => pm.card.isCreature &&
      playTargetLegal(G, who, sourceCard, foeKey, pm).ok)
      .sort((a, b) => playEffPower(b) - playEffPower(a));
    const killable = victims.filter(pm => playEffToughness(pm) <= eff.n);
    const pick = killable[0] || victims[0];
    return pick ? { kind: 'perm', player: foeKey, permId: pick.id } : null;
  }
  if (eff.target === 'player') return { kind: 'player', player: foeKey };
  /* v67: only legal targets (protection / hexproof / shroud), and
     damage is never wasted on an indestructible creature. */
  const victims = G.players[foeKey].battlefield.filter(pm => pm.card.isCreature && playEffToughness(pm) <= eff.amount &&
    !playHasKw(pm, 'indestructible') && playTargetLegal(G, who, sourceCard, foeKey, pm).ok)
    .sort((a, b) => playEffPower(b) - playEffPower(a));
  if (victims.length) return { kind: 'perm', player: foeKey, permId: victims[0].id };
  if (eff.target === 'any') return { kind: 'player', player: foeKey };
  return null;
}

/* Resolve one trigger item's effects, in the order they were
   written on the card. */
/* v72: does this card match a graveyard target spec (the
   reanimation shapes)? spec is { any } or { types: [engine
   flags], subtypes: [...], historic } — the same union reading
   as the cost-reducer filters. */
function playGraveSpecMatches(spec, card) {
  if (!spec || spec.any) return true;
  if ((spec.types || []).some(k => !!card[k])) return true;
  if ((spec.subtypes || []).some(sub => playSubtypeIn(card.typeLine, sub))) return true;
  if (spec.historic && (card.isArtifact || card.isLegendary || playSubtypeIn(card.typeLine, 'saga'))) return true;
  return false;
}

/* The legal picks for a reanimation effect, in pick order:
   the controller's own graveyard first (the usual case), then
   the other player's when the text says "a graveyard". */
function playGraveCandidates(G, e, who) {
  const out = [];
  const scopes = e.graveScope === 'any' ? [who, who === 'you' ? 'ai' : 'you'] : [who];
  scopes.forEach(w => {
    G.players[w].graveyard.forEach(c => { if (playGraveSpecMatches(e.spec, c)) out.push({ player: w, card: c }); });
  });
  return out;
}

/* The human's graveyard pick for a paused reanimation trigger:
   move the chosen card out of its graveyard and put it where
   the effect says (the battlefield — its own ETB triggers
   fire — or its controller's hand), then keep draining the
   stack. Mirrors the search pick's contract. */
function playApplyGravePick(G, candIdx) {
  const pend = G.pendingGravePick;
  if (!pend) return { ok: false, reason: 'No graveyard pick is waiting.' };
  const cand = pend.candidates[candIdx];
  if (!cand) return { ok: false, reason: 'That card is not one of the legal picks.' };
  const GP = G.players[cand.player];
  const ix = GP.graveyard.indexOf(cand.card);
  G.pendingGravePick = null;
  if (ix < 0) { playResolveStack(G); return { ok: false, reason: 'That card is no longer in the graveyard.' }; }
  GP.graveyard.splice(ix, 1);
  if (pend.dest === 'battlefield') {
    playLog(G, pend.label + ': ' + cand.card.name + ' returned to the battlefield.');
    playEnterPermanent(G, pend.who, cand.card, null);
  } else {
    G.players[pend.who].hand.push(cand.card);
    playLog(G, pend.label + ': ' + cand.card.name + ' returned to ' + G.players[pend.who].name + '’s hand.');
  }
  playSweepDeaths(G);
  playCheckEnd(G);
  playResolveStack(G);
  return { ok: true };
}

/* Resolve a reanimation effect for the AI (its pick is the
   heuristic: the biggest creature for the battlefield, the
   most expensive card for the hand). */
function playResolveReanimateAi(G, item, e) {
  const cands = playGraveCandidates(G, e, item.who);
  if (!cands.length) { playLog(G, item.label + ' — no matching card in a graveyard to return.'); return; }
  const scored = cands.map(c => ({ c: c, score: e.dest === 'battlefield' ? ((c.card.power || 0) + (c.card.toughness || 0)) : (c.card.cmc || 0) }));
  scored.sort((a, b) => b.score - a.score);
  const pick = scored[0].c;
  const GP = G.players[pick.player];
  GP.graveyard.splice(GP.graveyard.indexOf(pick.card), 1);
  if (e.dest === 'battlefield') {
    playLog(G, item.label + ': ' + pick.card.name + ' returned to the battlefield.');
    playEnterPermanent(G, item.who, pick.card, null);
  } else {
    G.players[item.who].hand.push(pick.card);
    playLog(G, item.label + ': ' + pick.card.name + ' returned to ' + G.players[item.who].name + '’s hand.');
  }
}

/* v73: materialise an X-scaling effect with the chosen X the
   stack item carries. Parsers store PER-X amounts (n / amount
   are the amount per point of X; p / t likewise for pumps —
   Nuclear Fallout's "twice -X/-X" stores -2 per X) plus xScale,
   or halfX for the Contaminated Drink shape ("half X, rounded
   up"). The chosen value also rides as e.xv for effects that
   set something TO X (Biomass Mutation's base P/T). Non-X
   effects pass through as the same object. */
function playMatEffect(e, xValue) {
  if (!e || (e.xScale == null && !e.halfX)) return e;
  const x = Math.max(0, xValue || 0);
  const c = Object.assign({}, e);
  c.xv = x;
  if (e.halfX) { c.n = Math.ceil(x / 2); return c; }
  const mult = x * (e.xScale || 1);
  if (e.kind === 'pump' || e.kind === 'pumpall') {
    if (c.p != null) c.p = c.p * mult;
    if (c.t != null) c.t = c.t * mult;
  } else {
    if (c.n != null) c.n = c.n * mult;
    if (c.amount != null) c.amount = c.amount * mult;
  }
  return c;
}

/* v73: everything proliferate can add to right now — permanents
   carrying +1/+1 or -1/-1 counters (the kinds the engine tracks
   on permanents) and players carrying counters (rad). One
   entry per object with the kinds it already has: proliferate
   adds one more of EACH kind already there. */
function playProliferateObjects(G) {
  const out = [];
  ['you', 'ai'].forEach(w => {
    const P = G.players[w];
    P.battlefield.forEach(pm => {
      const kinds = [];
      if ((pm.counters || 0) > 0) kinds.push('plus');
      if ((pm.minusCounters || 0) > 0) kinds.push('minus');
      if ((pm.lore || 0) > 0) kinds.push('lore'); /* v75: lore counters proliferate like any other kind */
      if (kinds.length) out.push({ key: 'perm:' + w + ':' + pm.id, type: 'perm', player: w, permId: pm.id, name: pm.card.name, kinds: kinds });
    });
    Object.keys(playPlayerCounters(P)).forEach(kind => {
      if (P.counters[kind] > 0) out.push({ key: 'player:' + w + ':' + kind, type: 'player', player: w, counterKind: kind, name: P.name + ' (' + kind + ' counters)', kinds: [kind] });
    });
  });
  return out;
}

/* v73: apply a proliferate to the chosen objects (by key). */
function playApplyProliferate(G, who, chosenKeys, label) {
  const objs = playProliferateObjects(G).filter(o => chosenKeys.indexOf(o.key) >= 0);
  if (!objs.length) { playLog(G, label + ': proliferate — nothing chosen had counters to add to.'); return; }
  const names = [];
  objs.forEach(o => {
    if (o.type === 'perm') {
      const pm = G.players[o.player].battlefield.find(x => x.id === o.permId);
      if (!pm) return;
      if (o.kinds.indexOf('plus') >= 0) pm.counters += 1;
      if (o.kinds.indexOf('minus') >= 0) pm.minusCounters = (pm.minusCounters || 0) + 1;
      /* v75: a proliferated lore counter is a real lore counter
         — the Saga's next chapter goes on the stack (the
         caller's stack drain picks it up right after). */
      if (o.kinds.indexOf('lore') >= 0 && pm.lore != null) {
        pm.lore += 1;
        playLog(G, pm.card.name + ' gained a lore counter from proliferate (' + pm.lore + ' now).');
        playQueueChapter(G, o.player, pm, pm.lore);
      }
      names.push(pm.card.name);
    } else {
      playPlayerCounters(G.players[o.player])[o.counterKind] += 1;
      names.push(G.players[o.player].name + '’s ' + o.counterKind + ' counters');
    }
  });
  playLog(G, label + ': proliferated — ' + names.join(', ') + ' each gained another counter of each kind already there.');
  playSweepDeaths(G);
  playCheckEnd(G);
}

/* v73: the AI's proliferate heuristic (stated in "How it
   plays"): its own permanents carrying +1/+1 counters, and the
   HUMAN player's rad counters — more rad mills the human's
   library and costs them life, which is good for the
   proliferator. It never grows the human's creatures and never
   adds -1/-1 counters to its own (an object holding only
   -1/-1 counters is left alone). */
function playAiProliferatePick(G, who) {
  const foe = who === 'you' ? 'ai' : 'you';
  return playProliferateObjects(G).filter(o => {
    if (o.type === 'perm') return o.player === who && o.kinds.indexOf('plus') >= 0;
    return o.player === foe && o.counterKind === 'rad';
  }).map(o => o.key);
}

/* v73: the human finished choosing for a proliferate (the Done
   button in the chooser panel) — apply and keep draining. */
function playFinishProliferate(G) {
  const pend = G.pendingProliferate;
  if (!pend) return { ok: false, reason: 'No proliferate is waiting.' };
  G.pendingProliferate = null;
  playApplyProliferate(G, pend.who, pend.chosen.slice(), pend.label);
  playResolveStack(G);
  return { ok: true };
}

function playProliferateToggle(G, key) {
  const pend = G.pendingProliferate;
  if (!pend) return;
  const ix = pend.chosen.indexOf(key);
  if (ix >= 0) pend.chosen.splice(ix, 1); else pend.chosen.push(key);
}

/* v73: one of the human's picks for The Wise Mothman's mill
   trigger — a +1/+1 counter on the tapped creature. "Up to X"
   means stopping early is legal: the panel's Done button calls
   playFinishMillPick. */
function playApplyMillPick(G, target) {
  const pend = G.pendingMillPick;
  if (!pend) return { ok: false, reason: 'No mill pick is waiting.' };
  const owner = G.players[target.player];
  const pm = owner ? owner.battlefield.find(x => x.id === target.permId) : null;
  if (!pm || !pm.card.isCreature) return { ok: false, reason: 'That is not a creature.' };
  const legal = playTargetLegal(G, pend.who, pend.sourceCard, target.player, pm);
  if (!legal.ok) return { ok: false, reason: legal.reason };
  pm.counters += 1;
  pend.remaining -= 1;
  pend.picked = (pend.picked || 0) + 1;
  playLog(G, pend.label + ': a +1/+1 counter goes on ' + pm.card.name + (pend.remaining > 0 ? ' (' + pend.remaining + ' left to place)' : '') + '.');
  if (pend.remaining <= 0) {
    G.pendingMillPick = null;
    playSweepDeaths(G);
    playCheckEnd(G);
    playResolveStack(G);
  }
  return { ok: true };
}

function playFinishMillPick(G) {
  const pend = G.pendingMillPick;
  if (!pend) return { ok: false, reason: 'No mill pick is waiting.' };
  G.pendingMillPick = null;
  playLog(G, pend.label + ': ' + (pend.picked ? 'finished placing counters.' : 'no counters placed.'));
  playResolveStack(G);
  return { ok: true };
}

function playResolveTriggerEffects(G, item) {
  const P = G.players[item.who];
  /* v75: a Saga chapter the vocabulary could not read resolves
     as a manual note at exactly the right moment (it still
     went on the stack in the right order). */
  if (item.chapter != null && !(item.effects || []).length) {
    playLog(G, item.label + ' is not auto-run — resolve it manually from the card text: ' + (item.chapterText || ''));
  }
  /* v72: reanimation effects resolve LAST in the item (they
     may pause for the human's graveyard pick; everything else
     on the trigger should already have happened). */
  const mainEffects = (item.effects || []).filter(e => e.kind !== 'reanimate');
  const reanimateEffects = (item.effects || []).filter(e => e.kind === 'reanimate');
  mainEffects.forEach(rawE => {
    /* v73: an X-scaling effect is materialised with the stack
       item's chosen X before it resolves (non-X effects pass
       through untouched). */
    const e = playMatEffect(rawE, item.xValue);
    if (e.kind === 'draw') {
      /* v72: "each player draws" / "each opponent draws" fan
         out; a plain draw is the controller's, as before. */
      const foe = item.who === 'you' ? 'ai' : 'you';
      const drawers = e.who === 'each' ? [item.who, foe] : (e.who === 'opponent' ? [foe] : [item.who]);
      drawers.forEach(w => {
        playLog(G, item.label + ': ' + G.players[w].name + ' drew ' + e.n + ' card' + (e.n > 1 ? 's' : '') + '.');
        playDraw(G, w, e.n);
      });
    } else if (e.kind === 'gainlife') {
      const foe = item.who === 'you' ? 'ai' : 'you';
      const gainers = e.who === 'each' ? [item.who, foe] : (e.who === 'opponent' ? [foe] : [item.who]);
      gainers.forEach(w => {
        playGainLife(G, w, e.amount);
        playLog(G, item.label + ': ' + G.players[w].name + ' gained ' + e.amount + ' life (now ' + G.players[w].life + ').');
      });
    } else if (e.kind === 'damage') {
      /* v68: "deals N damage to each opponent / each player" fans
         out through the same apply-effect path, one player at a
         time. */
      if (e.target === 'eachOpponent' || e.target === 'eachPlayer') {
        const foe = item.who === 'you' ? 'ai' : 'you';
        (e.target === 'eachPlayer' ? [item.who, foe] : [foe]).forEach(v =>
          playApplyEffect(G, item.who, item.sourceCard, { kind: 'damage', amount: e.amount, target: 'player' }, { kind: 'player', player: v }));
      } else {
        playApplyEffect(G, item.who, item.sourceCard, e, item.target);
      }
    } else if (e.kind === 'destroy' || e.kind === 'exile' || e.kind === 'bounce') {
      /* v69: spec-targeted removal, through the same apply-effect
         path as spells (legality backstop included). */
      playApplyEffect(G, item.who, item.sourceCard, e, item.target);
    } else if (e.kind === 'tap' || e.kind === 'untap') {
      /* v70: tap / untap a target permanent (the activated-
         ability batch's new verbs), with the same targeting
         legality backstop as the other targeted effects. */
      const tgt = (item.target && item.target.kind === 'perm') ? G.players[item.target.player].battlefield.find(x => x.id === item.target.permId) : null;
      if (tgt && item.target) {
        const legal = playTargetLegal(G, item.who, item.sourceCard, item.target.player, tgt);
        if (!legal.ok) { playLog(G, item.label + ' fizzled — ' + legal.reason); return; }
      }
      if (tgt) {
        tgt.tapped = (e.kind === 'tap');
        playLog(G, item.label + ': ' + tgt.card.name + (e.kind === 'tap' ? ' was tapped.' : ' was untapped.'));
      } else {
        playLog(G, item.label + ' fizzled — its target was already gone.');
      }
    } else if (e.kind === 'search') {
      /* v69: a search effect inside a trigger or a chosen mode —
         the human picks from their library (the drain pauses);
         the AI takes its heuristic picks at once. */
      playBeginSearch(G, item.who, e, item.sourceName, null);
    } else if (e.kind === 'token') {
      const watchers = playEventWatchers(G);
      for (let i = 0; i < e.n; i++) {
        /* v72: a token's printed keywords / colours / artifact
           kind ride along from the creating text. */
        const tpm = playNewPerm(G, playMakeTokenCard(e.p, e.t, e.tokenName,
          { keywords: e.keywords, protection: e.protection, colors: e.colors, artifact: e.artifact }));
        P.battlefield.push(tpm);
        /* v68: tokens entering fire enters-the-battlefield
           watchers like any creature (queued; they process at
           this resolver's closing sweep). */
        playQueueEventItems(G, playCollectEventItems(G, { type: 'enters', who: item.who, pm: tpm, card: tpm.card }, watchers));
      }
      playLog(G, item.label + ' created ' + e.n + ' ' + e.p + '/' + e.t + ' ' + e.tokenName + ' token' + (e.n > 1 ? 's' : '') +
        (e.keywords && e.keywords.length ? ' with ' + e.keywords.join(' and ') : '') + '.');
      if (e.droppedKw) playLog(G, 'The token’s printed keyword is not applied — the token is vanilla.');
    } else if (e.kind === 'counters') {
      const tgt = e.target === 'self'
        ? P.battlefield.find(x => x.id === item.sourcePermId)
        : (item.target && item.target.kind === 'perm' ? G.players[item.target.player].battlefield.find(x => x.id === item.target.permId) : null);
      /* v67: a targeted counter placement obeys the same targeting
         legality as a spell (protection / hexproof / shroud). */
      if (tgt && e.target !== 'self' && item.target) {
        const legal = playTargetLegal(G, item.who, item.sourceCard, item.target.player, tgt);
        if (!legal.ok) { playLog(G, item.label + ' fizzled — ' + legal.reason); return; }
      }
      if (tgt) {
        tgt.counters += e.n;
        playLog(G, item.label + ' put ' + e.n + ' +1/+1 counter' + (e.n > 1 ? 's' : '') + ' on ' + tgt.card.name + '.');
      } else {
        playLog(G, item.label + ' fizzled — its target was already gone.');
      }
    } else if (e.kind === 'loselife') {
      /* v68: explicit "lose life" effects route through
         playLoseLife so "whenever you lose life" triggers see
         them (damage-caused life loss never reaches here). */
      const foe = item.who === 'you' ? 'ai' : 'you';
      (e.who === 'each' ? [item.who, foe] : [e.who === 'opponent' ? foe : item.who]).forEach(v => {
        playLog(G, item.label + ': ' + G.players[v].name + ' lost ' + e.amount + ' life (' + (G.players[v].life - e.amount) + ' left).');
        playLoseLife(G, v, e.amount);
      });
    } else if (e.kind === 'mill') {
      /* v73: through playMillCards, so mill watchers (Mothman,
         Glowing One) see spell- and trigger-caused mills too —
         the records process at this resolver's closing sweep. */
      const victim = e.who === 'opponent' ? (item.who === 'you' ? 'ai' : 'you') : item.who;
      const VP = G.players[victim];
      const milledCards = playMillCards(G, victim, e.n);
      playLog(G, item.label + ': ' + VP.name + ' milled ' + milledCards.length + ' card' + (milledCards.length === 1 ? '' : 's') + ' (top of the library into the graveyard — milling is not drawing).');
    } else if (e.kind === 'rad') {
      /* v73: rad counters land on players. The targeted form
         resolves against the target chosen when the trigger
         went on the stack; the scaling forms were baked to a
         plain count at collection (see playCollectEventItems). */
      const foe = item.who === 'you' ? 'ai' : 'you';
      let victims = [];
      if (e.who === 'each') victims = [item.who, foe];
      else if (e.who === 'opponent') victims = [foe];
      else if (e.who === 'targetPlayer') victims = (item.target && item.target.kind === 'player') ? [item.target.player] : [];
      else if (e.who === 'defender') victims = item.defender ? [item.defender] : [];
      else if (e.who === 'eventPlayer') victims = item.millWho ? [item.millWho] : (item.defender ? [item.defender] : []);
      else victims = [item.who];
      if (!victims.length || !(e.n > 0)) { playLog(G, item.label + ' fizzled — its target was already gone.'); return; }
      victims.forEach(v => playAddPlayerCounter(G, v, 'rad', e.n));
    } else if (e.kind === 'energy') {
      /* v75: energy counters are gained through the same v73
         player-counter framework (the player bar shows them).
         SPENDING energy ({E} in a cost) is not modelled — it
         is named in "How it plays". */
      playAddPlayerCounter(G, item.who, 'energy', e.n);
    } else if (e.kind === 'radmill') {
      /* v73: the rad phase trigger itself (playFireRadTrigger):
         mill one card per rad counter, then for each nonland
         card milled this way, lose 1 life and remove one rad
         counter — the printed rad rules, in order. The mill
         goes through playMillCards, so mill watchers fire from
         the radiation too (that's the Mothman chain). */
      const radNow = playGetPlayerCounter(P, 'rad');
      if (!radNow) { playLog(G, item.label + ': no rad counters left — nothing happens.'); return; }
      const milled = playMillCards(G, item.who, radNow);
      const nonland = milled.filter(c => !c.isLand);
      playLog(G, item.label + ': ' + P.name + ' milled ' + milled.length + ' card' + (milled.length === 1 ? '' : 's') + ' for ' + radNow + ' rad counter' + (radNow === 1 ? '' : 's') +
        (milled.length ? ' (' + milled.map(c => c.name).join(', ') + ')' : '') + '.');
      nonland.forEach(c => {
        playLoseLife(G, item.who, 1);
        const left = playRemovePlayerCounter(G, item.who, 'rad', 1);
        playLog(G, 'Radiation: the nonland card ' + c.name + ' cost ' + P.name + ' 1 life (' + P.life + ' left) and a rad counter (' + left + ' left).');
      });
      if (!nonland.length && milled.length) playLog(G, 'Only land cards were milled — no life lost and no rad counters removed.');
    } else if (e.kind === 'proliferate') {
      /* v73: proliferate is a CHOICE — the human picks in a
         panel (the stack drain pauses on G.pendingProliferate);
         the AI uses its stated heuristic. */
      const objs = playProliferateObjects(G);
      if (!objs.length) { playLog(G, item.label + ': proliferate — nothing on the table has counters to add to.'); return; }
      if (item.who === 'ai') {
        playApplyProliferate(G, 'ai', playAiProliferatePick(G, 'ai'), item.label);
      } else {
        G.pendingProliferate = {
          who: item.who, label: item.label, sourceName: item.sourceName,
          chosen: objs.length <= 6 ? objs.map(o => o.key) : []
        };
        playLog(G, item.label + ': proliferate — choose which permanents and players get another counter of each kind already there.');
      }
    } else if (e.kind === 'investigate') {
      /* v73: investigate creates Clue tokens — real artifact
         tokens whose printed activated ability works through
         the v70 system (see playMakeClueCard). */
      const watchers = playEventWatchers(G);
      const nClues = e.n || 0;
      for (let i = 0; i < nClues; i++) {
        const tpm = playNewPerm(G, playMakeClueCard());
        P.battlefield.push(tpm);
        playQueueEventItems(G, playCollectEventItems(G, { type: 'enters', who: item.who, pm: tpm, card: tpm.card }, watchers));
      }
      if (nClues) playLog(G, item.label + ': ' + P.name + ' investigated — ' + nClues + ' Clue token' + (nClues === 1 ? '' : 's') + ' created (tap a Clue in a main phase to pay {2}, sacrifice it and draw a card).');
    } else if (e.kind === 'counters-milled') {
      /* v73: The Wise Mothman's mill trigger — one +1/+1
         counter for each of up to X target creatures, X = the
         nonland cards milled by the mill that caused this
         trigger (baked onto the item at collection). The human
         taps the creatures in a panel; the AI takes its biggest
         creatures. */
      const x = item.millNonland || 0;
      if (x <= 0) { playLog(G, item.label + ': no nonland cards were milled, so there are no counters to hand out.'); return; }
      if (item.who === 'ai') {
        const own = P.battlefield.filter(pm => pm.card.isCreature).sort((a, b) => playEffPower(b) - playEffPower(a)).slice(0, x);
        own.forEach(pm => { pm.counters += 1; });
        playLog(G, item.label + ': the Practice AI put a +1/+1 counter on ' + (own.length ? own.map(pm => pm.card.name).join(', ') : 'nothing (it has no creatures)') + '.');
      } else {
        G.pendingMillPick = { who: item.who, remaining: x, picked: 0, label: item.label, sourceName: item.sourceName, sourceCard: item.sourceCard };
        playLog(G, item.label + ': ' + x + ' nonland card' + (x === 1 ? ' was' : 's were') + ' milled — tap up to ' + x + ' creature' + (x === 1 ? '' : 's') + ' to give each a +1/+1 counter.');
      }
    } else if (e.kind === 'setbase') {
      /* v73: Biomass Mutation — base P/T is set (not pumped):
         the override replaces the printed numbers until
         cleanup, and counters / pumps / anthems still apply on
         top, as the rules have it. Only creatures on the
         battlefield at resolution are set — one that enters
         later keeps its printed numbers. */
      let hits = 0;
      P.battlefield.forEach(pm => { if (pm.card.isCreature) { pm.baseP = e.xv || 0; pm.baseT = e.xv || 0; hits++; } });
      playLog(G, item.label + ': creatures ' + P.name + ' controls have base power and toughness ' + (e.xv || 0) + '/' + (e.xv || 0) + ' until end of turn (' + hits + ' creature' + (hits === 1 ? '' : 's') + ' set).');
    } else if (e.kind === 'baseset') {
      /* v76: a single-target base-P/T setting until end of
         turn — same pm.baseP slot as Biomass Mutation, so
         cleanup clears it and counters / pumps / anthems keep
         applying on top in the layered order. */
      const tgt = e.target === 'self'
        ? P.battlefield.find(x => x.id === item.sourcePermId)
        : (item.target && item.target.kind === 'perm' ? G.players[item.target.player].battlefield.find(x => x.id === item.target.permId) : null);
      if (tgt && e.target !== 'self' && item.target) {
        const legal = playTargetLegal(G, item.who, item.sourceCard, item.target.player, tgt);
        if (!legal.ok) { playLog(G, item.label + ' fizzled — ' + legal.reason); return; }
      }
      if (tgt) {
        tgt.baseP = e.p; tgt.baseT = e.t;
        playLog(G, item.label + ': ' + tgt.card.name + ' has base power and toughness ' + e.p + '/' + e.t + ' until end of turn.');
      } else {
        playLog(G, item.label + ' fizzled — its target was already gone.');
      }
    } else if (e.kind === 'basesetall') {
      /* v76: the each-creature base-P/T setting until end of
         turn — only creatures on the battlefield at resolution
         are set, exactly like the X setbase above. */
      const scopes = e.scope === 'all' ? ['you', 'ai'] : (e.scope === 'opp' ? [item.who === 'you' ? 'ai' : 'you'] : [item.who]);
      let hits = 0;
      scopes.forEach(w => G.players[w].battlefield.forEach(pm => { if (pm.card.isCreature) { pm.baseP = e.p; pm.baseT = e.t; hits++; } }));
      playLog(G, item.label + ': ' + (e.scope === 'all' ? 'all creatures have' : 'creatures in scope have') + ' base power and toughness ' + e.p + '/' + e.t + ' until end of turn (' + hits + ' creature' + (hits === 1 ? '' : 's') + ' set).');
    } else if (e.kind === 'pump') {
      const tgt = e.target === 'self'
        ? P.battlefield.find(x => x.id === item.sourcePermId)
        : (item.target && item.target.kind === 'perm' ? G.players[item.target.player].battlefield.find(x => x.id === item.target.permId) : null);
      if (tgt && e.target !== 'self' && item.target) {
        const legal = playTargetLegal(G, item.who, item.sourceCard, item.target.player, tgt);
        if (!legal.ok) { playLog(G, item.label + ' fizzled — ' + legal.reason); return; }
      }
      if (tgt) {
        tgt.pumpP += e.p; tgt.pumpT += e.t;
        playLog(G, item.label + ': ' + tgt.card.name + ' gets +' + e.p + '/+' + e.t + ' until end of turn.');
      } else {
        playLog(G, item.label + ' fizzled — its target was already gone.');
      }
    } else if (e.kind === 'pumpall') {
      /* v73: e.all is the "each creature" scope (Nuclear
         Fallout's -X/-X hits BOTH battlefields); the plain
         shape is the controller's creatures, as before. */
      if (e.all) {
        ['you', 'ai'].forEach(w => G.players[w].battlefield.forEach(pm => { if (pm.card.isCreature) { pm.pumpP += e.p; pm.pumpT += e.t; } }));
        playLog(G, item.label + ': every creature gets ' + (e.p >= 0 ? '+' : '') + e.p + '/' + (e.t >= 0 ? '+' : '') + e.t + ' until end of turn.');
      } else {
        P.battlefield.forEach(pm => { if (pm.card.isCreature) { pm.pumpP += e.p; pm.pumpT += e.t; } });
        playLog(G, item.label + ': creatures ' + P.name + ' controls get +' + e.p + '/+' + e.t + ' until end of turn.');
      }
    } else if (e.kind === 'counters-minus') {
      const tgt = e.target === 'self'
        ? P.battlefield.find(x => x.id === item.sourcePermId)
        : (item.target && item.target.kind === 'perm' ? G.players[item.target.player].battlefield.find(x => x.id === item.target.permId) : null);
      if (tgt && e.target !== 'self' && item.target) {
        const legal = playTargetLegal(G, item.who, item.sourceCard, item.target.player, tgt);
        if (!legal.ok) { playLog(G, item.label + ' fizzled — ' + legal.reason); return; }
      }
      if (tgt) {
        tgt.minusCounters = (tgt.minusCounters || 0) + e.n;
        playLog(G, item.label + ' put ' + e.n + ' -1/-1 counter' + (e.n > 1 ? 's' : '') + ' on ' + tgt.card.name + '.');
      } else {
        playLog(G, item.label + ' fizzled — its target was already gone.');
      }
    } else if (e.kind === 'sacrifice-self') {
      const src = P.battlefield.find(x => x.id === item.sourcePermId);
      if (src) {
        playRemovePerm(G, item.who, src, 'graveyard');
        playLog(G, item.label + ': ' + src.card.name + ' was sacrificed.');
      } else {
        playLog(G, item.label + ': the sacrifice could not happen — ' + item.sourceName + ' is already gone.');
      }
    } else if (e.kind === 'discard') {
      /* v68: the AI (and random discards) use the engine's
         discard heuristic; a human choosing discards pauses on
         G.pendingDiscard and the stack drain returns 'discard'. */
      const foe = item.who === 'you' ? 'ai' : 'you';
      const victims = e.who === 'each' ? [item.who, foe] : [e.who === 'opponent' ? foe : item.who];
      victims.forEach(v => {
        for (let i = 0; i < e.n; i++) {
          if (v === 'you' && !e.random) {
            if (!G.pendingDiscard) G.pendingDiscard = { player: 'you', n: 0, label: item.label };
            G.pendingDiscard.n += 1;
          } else {
            playAutoDiscard(G, v, !!e.random);
          }
        }
      });
      if (G.pendingDiscard) playLog(G, item.label + ' — tap ' + G.pendingDiscard.n + ' card' + (G.pendingDiscard.n > 1 ? 's' : '') + ' in your hand to discard.');
    } else if (e.kind === 'look' || e.kind === 'scry') {
      if (item.who === 'you') {
        G.pendingLook = { player: 'you', n: e.n, kind: e.kind, cardName: item.sourceName };
        playLog(G, item.label + ': look at the top ' + e.n + ' cards of your library — send any of them to the bottom, the rest stay on top.');
      } else {
        playLog(G, item.label + ': ' + P.name + ' looked at the top ' + e.n + ' cards of its library and kept the order.');
      }
    } else if (e.kind === 'lookland') {
      /* v76: look at the top N, MAY put a land from among them
         onto the battlefield tapped, rest on the bottom. The
         human picks through the look panel (pickLand mode);
         the AI takes the first land from the top. */
      if (item.who === 'you') {
        G.pendingLook = { player: 'you', n: e.n, kind: 'look', pickLand: true, pickIdx: -1, cardName: item.sourceName };
        playLog(G, item.label + ': look at the top ' + e.n + ' cards of your library — tap a land to put it onto the battlefield tapped, or tap Done to put them all on the bottom.');
      } else {
        const shown = playPeekTop(G, 'ai', e.n);
        const land = shown.find(c => c.isLand) || null;
        const rest = shown.filter(c => c !== land);
        P.library.splice(Math.max(0, P.library.length - shown.length), shown.length);
        playShuffleArr(rest);
        P.library = rest.concat(P.library);
        if (land) {
          const pm = playEnterPermanent(G, 'ai', land, null);
          if (pm) pm.tapped = true;
          playLog(G, item.label + ': the Practice AI put ' + land.name + ' onto the battlefield tapped from the top of its library; the rest went on the bottom.');
        } else {
          playLog(G, item.label + ': the Practice AI found no land in the top ' + e.n + ' and put them all on the bottom.');
        }
      }
    } else if (e.kind === 'counters-each' || e.kind === 'counters-minus-each') {
      /* v72: "put a +1/+1 counter on each creature you control"
         (and the -1/-1 mirror) — every creature in the printed
         group, counted from the live board. */
      const srcPm = P.battlefield.find(x => x.id === item.sourcePermId) || null;
      let hits = 0;
      ['you', 'ai'].forEach(w => {
        G.players[w].battlefield.forEach(pm => {
          if (!playGroupMatches(G, e.group, item.who, srcPm, w, pm)) return;
          if (e.kind === 'counters-each') pm.counters += e.n; else pm.minusCounters = (pm.minusCounters || 0) + e.n;
          hits++;
        });
      });
      playLog(G, item.label + ' put ' + e.n + ' ' + (e.kind === 'counters-each' ? '+1/+1' : '-1/-1') + ' counter' + (e.n > 1 ? 's' : '') + ' on each of ' + hits + ' creature' + (hits === 1 ? '' : 's') + '.');
    } else if (e.kind === 'exile-linked') {
      /* v72: the Banisher Priest class — exile the target
         until the source leaves the battlefield. The link is
         registered on G.linkedExiles and released inside
         playRemovePerm. If the source has already left, the
         duration never begins and nothing is exiled (the real
         rule). A commander or token never reaches the exile
         zone (playRemovePerm's own rules), so no link is
         registered for them — checked by where the card landed. */
      const tgt = (item.target && item.target.kind === 'perm') ? G.players[item.target.player].battlefield.find(x => x.id === item.target.permId) : null;
      if (!tgt) { playLog(G, item.label + ' fizzled — its target was already gone.'); return; }
      const legal = playTargetLegal(G, item.who, item.sourceCard, item.target.player, tgt);
      if (!legal.ok) { playLog(G, item.label + ' fizzled — ' + legal.reason); return; }
      const src = P.battlefield.find(x => x.id === item.sourcePermId);
      if (!src) { playLog(G, item.label + ': ' + item.sourceName + ' already left the battlefield, so nothing is exiled.'); return; }
      const owner = item.target.player;
      const cardRef = tgt.wholeCard || tgt.card;
      playRemovePerm(G, owner, tgt, 'exile');
      if (G.players[owner].exile.indexOf(cardRef) >= 0) {
        if (!G.linkedExiles) G.linkedExiles = [];
        G.linkedExiles.push({ card: cardRef, owner: owner, sourcePermId: item.sourcePermId, sourceName: item.sourceName });
        playLog(G, item.label + ' exiled ' + cardRef.name + ' until ' + item.sourceName + ' leaves the battlefield.');
      } else {
        playLog(G, item.label + ': ' + cardRef.name + ' did not stay in exile (commander or token) — nothing is linked to ' + item.sourceName + '.');
      }
    }
  });
  /* v72: reanimation, deferred from the main loop above. The
     AI picks at once; the human's pick pauses the game on
     G.pendingGravePick (the stack drain halts on it). */
  reanimateEffects.forEach(e => {
    if (G.pendingGravePick) return;
    if (G.pendingProliferate) return; /* v73 */
    if (G.pendingMillPick) return; /* v73 */
    const cands = playGraveCandidates(G, e, item.who);
    if (!cands.length) { playLog(G, item.label + ' — no matching card in a graveyard to return.'); return; }
    if (item.who === 'ai') { playResolveReanimateAi(G, item, e); return; }
    G.pendingGravePick = {
      who: item.who, dest: e.dest, spec: e.spec, graveScope: e.graveScope,
      sourceName: item.sourceName, label: item.label, candidates: cands
    };
    playLog(G, item.label + ' — pick the card to return ' + (e.dest === 'battlefield' ? 'to the battlefield.' : 'to your hand.'));
  });
  if (item.partial) playLog(G, 'Part of ' + item.sourceName + '’s trigger is not auto-run — the rest is on the card text.');
  /* v75: a resolved chapter is recorded on its Saga BEFORE the
     closing sweep — the state-based sacrifice there only fires
     once the FINAL chapter has finished resolving. */
  if (item.chapter != null && item.sourcePermId != null) {
    const spm = P.battlefield.find(x => x.id === item.sourcePermId);
    if (spm && spm.lore != null) spm.sagaResolved = Math.max(spm.sagaResolved || 0, item.chapter);
  }
  playSweepDeaths(G);
  playCheckEnd(G);
}

/* Resolve the top item of the stack (already popped by
   playResolveStack). A spell item does what playCast used to do
   after payment; a permanent spell's ETB triggers are pushed by
   playEnterPermanent and resolve next, on top of the stack —
   the correct order. */
function playResolveStackItem(G, item) {
  if (item.kind === 'trigger' || item.kind === 'ability') { playResolveTriggerEffects(G, item); return; } /* v70: activated abilities resolve through the same effect vocabulary */
  const who = item.who, card = item.card, P = G.players[who];
  if (item.commander) {
    const pm = playEnterPermanent(G, who, card, item.target, item.xValue);
    pm.isCommander = true;
    P.commanderPermId = pm.id;
  } else if (item.isPerm) {
    /* v73: the chosen X rides along — "enters with X +1/+1
       counters" reads it in playEnterPermanent. */
    const enteredPm = playEnterPermanent(G, who, card, item.target, item.xValue);
    /* v70: a split permanent (a Duskmourn Room) enters as the
       chosen FACE; the physical card is the whole split card,
       which is what later leaves to the graveyard / exile /
       hand (playRemovePerm honours pm.wholeCard). */
    if (item.wholeCard) enteredPm.wholeCard = item.wholeCard;
    /* v74: an AURA enters attached to the host chosen at cast
       time. The host is re-validated NOW: if it left, stopped
       matching the enchant spec, or gained protection from the
       aura while the spell was on the stack, the aura has no
       legal host and goes to the graveyard instead (the real
       rule for an aura spell whose target became illegal). An
       "Enchant player" aura attaches to the player. Its own
       enters-the-battlefield trigger, if any, already went on
       the stack inside playEnterPermanent. */
    if (card.isAura) {
      const spec = card.auraTarget;
      if (!spec) {
        playLog(G, card.name + '’s enchant line is not one the game attaches automatically — it entered unattached; attach it by hand from the card text.');
      } else if (item.target && item.target.kind === 'player' && spec.kind === 'player') {
        enteredPm.attachedToPlayer = item.target.player;
        playLog(G, card.name + ' entered attached to ' + G.players[item.target.player].name + '.');
      } else {
        const host = playAuraHost(G, spec, who, item.target);
        const legal = host && host.pm ? playTargetLegal(G, who, card, item.target.player, host.pm) : { ok: false };
        if (host && host.pm && legal.ok) {
          enteredPm.attachedTo = host.pm.id;
          playRefreshEquip(G);
          playLog(G, card.name + ' entered attached to ' + host.pm.card.name + '.');
        } else {
          playLog(G, card.name + '’s target was no longer legal when it resolved — the aura goes to the graveyard.');
          playRemovePerm(G, who, enteredPm, 'graveyard');
        }
      }
    }
    /* v69: a modal permanent spell applies its CHOSEN mode after
       entering (never an unchosen one). */
    if (item.modeText) playResolveSpellEffect(G, who, card, item);
    else if (item.effect.kind !== 'none' && !card.isCreature) playLog(G, 'Phase 1 note: ' + card.name + '’s ability is not auto-run yet — its text is on the card.');
  } else {
    /* v69: spell effects resolve through the shared resolver
       (removal family, sweeps, search, counters, modes, the
       trigger vocabulary). A search pause defers the graveyard —
       playApplySearch pushes the spell when the pick is made. */
    const deferred = playResolveSpellEffect(G, who, card, item);
    if (item.adventure) {
      /* v75: an Adventure spell does NOT go to the graveyard
         when it resolves — the whole card goes on an adventure
         (exile), or home into the library for an Omen. A search
         pause defers the landing: playFinishSearch consults
         the adventure flag when it places the spell card. */
      if (!deferred) playAdventureToExile(G, who, item);
    } else if (!deferred) P.graveyard.push(item.wholeCard || card); /* v70: a cast split half buries the whole card */
  }
  playSweepDeaths(G);
  playCheckEnd(G);
}

/* Drain the stack. Returns 'done' when it emptied, 'target' when
   it paused on G.pendingStackTarget (the item stays on top of the
   stack), 'look' when it paused on G.pendingLook. AI-controlled
   items get their targets chosen by the AI heuristic; an item
   with no legal target is removed with a note. */
/* ================= v69: library search resolution =================
   playBeginSearch runs a parsed search effect. For the HUMAN with
   at least one legal card in the library it pauses the drain
   (G.pendingSearch) and the look panel presents every legal card;
   the human taps up to `count` of them — order matters for the
   Cultivate split (first pick to the battlefield, second to the
   hand). Finding fewer than the full count — even none — is
   always legal in real Magic ("fail to find"), so Done is never
   blocked. The AI never pauses: it takes the first `count` legal
   cards in library order. Either way the library is shuffled and
   any rider the parser flagged partial is logged as manual. */
function playBeginSearch(G, who, effect, sourceName, spellCard) {
  const P = G.players[who];
  const choices = P.library.filter(c => playSearchFilterMatches(c, effect.filter));
  if (who === 'you' && choices.length) {
    G.pendingSearch = { player: who, effect: effect, sourceName: sourceName, choices: choices, picks: [], spellCard: spellCard || null };
    playLog(G, sourceName + ': search your library for ' + (effect.upTo ? 'up to ' : '') + effect.count + ' ' + playSearchFilterNoun(effect.filter) + ' card' + (effect.count > 1 ? 's' : '') + ' — pick from the list.');
    return true;
  }
  const picks = who === 'ai' ? choices.slice(0, effect.count) : [];
  playFinishSearch(G, who, effect, picks, spellCard, sourceName);
  return false;
}
function playFinishSearch(G, who, effect, picks, spellCard, sourceName) {
  const P = G.players[who];
  const watchers = playEventWatchers(G);
  const foundNames = [];
  picks.forEach((c, i) => {
    const ix = P.library.indexOf(c);
    if (ix < 0) return;
    P.library.splice(ix, 1);
    foundNames.push(c.name);
    const dest = effect.dests[Math.min(i, effect.dests.length - 1)];
    if (dest.to === 'hand') {
      P.hand.push(c);
    } else {
      const pm = playNewPerm(G, c);
      if (dest.tapped) pm.tapped = true;
      P.battlefield.push(pm);
      /* landfall and other enters watchers see the found land
         enter (queued; they process at the closing sweep). The
         land's OWN enters-the-battlefield trigger is not read —
         lands' ETBs are not parsed in this engine at all (the
         same limit as playing a land from hand). */
      playQueueEventItems(G, playCollectEventItems(G, { type: 'enters', who: who, pm: pm, card: c }, watchers));
    }
  });
  playShuffleArr(P.library);
  playLog(G, (sourceName || 'Search') + ' — ' + P.name + ' found ' + (foundNames.length ? foundNames.join(', ') : 'nothing') + '; the library is shuffled.');
  if (effect.partial && effect.restText) {
    playLog(G, 'Part of ' + (sourceName || 'the spell') + ' is not auto-run — resolve it manually from the card text: ' + effect.restText);
  }
  if (spellCard) {
    /* v75: a spell card that was cast as an Adventure/Omen
       half lands in exile (registered) or back in the library
       — never the graveyard. */
    if (G._advSearch && G._advSearch.card === spellCard) {
      playAdventureToExile(G, who, { card: { name: G._advSearch.name }, wholeCard: spellCard, omen: G._advSearch.omen });
      G._advSearch = null;
    } else P.graveyard.push(spellCard);
  }
  playProcessEvents(G);
}
function playApplySearch(G) {
  const pend = G.pendingSearch;
  if (!pend) return false;
  G.pendingSearch = null;
  playFinishSearch(G, pend.player, pend.effect, pend.picks.slice(), pend.spellCard, pend.sourceName);
  playResolveStack(G);
  return true;
}
function playSearchToggle(G, choiceIdx) {
  const pend = G.pendingSearch;
  if (!pend) return false;
  const c = pend.choices[choiceIdx];
  if (!c) return false;
  const ix = pend.picks.indexOf(c);
  if (ix >= 0) pend.picks.splice(ix, 1);
  else {
    if (pend.picks.length >= pend.effect.count) return false;
    pend.picks.push(c);
  }
  return true;
}

/* ================= v69: counterspells =================
   The one response window in the game. When the Practice AI casts
   a spell and the HUMAN is holding a counterspell they can pay
   for (the v65 payment planner decides "can pay"), the drain
   pauses with the AI's spell still on the stack and the human is
   offered the counter. The AI NEVER counters the human's spells
   (stated in "How it plays"). A soft counter ("unless its
   controller pays {N}") gives the AI the pay choice at
   resolution; the heuristic is deliberately simple and stated:
   the AI pays whenever it can. */
function playCounterOptions(G) {
  const P = G.players.you;
  const out = [];
  P.hand.forEach((c, i) => {
    let eff = playParseEffect(c);
    if (eff.kind === 'modal') {
      const cm = eff.modes.find(m2 => m2.effect && m2.effect.kind === 'counter');
      if (cm) eff = cm.effect; else return;
    }
    if (eff.kind !== 'counter') return;
    if (playTryPayCard(G, 'you', c, c.cost, { kind: 'spell', card: c })) out.push({ idx: i, card: c, effect: eff }); /* v72: reducers count here too; v76: restrictions too */
  });
  return out;
}
function playApplyCounter(G, handIdx) {
  const pend = G.pendingCounter;
  if (!pend) return false;
  G.pendingCounter = null;
  if (handIdx == null || handIdx < 0) { playResolveStack(G); return true; }
  const P = G.players.you;
  const opt = playCounterOptions(G).find(o => o.idx === handIdx);
  if (!opt) {
    playLog(G, 'That counterspell can no longer be paid for — ' + pend.spellItem.card.name + ' resolves.');
    playResolveStack(G);
    return true;
  }
  if (!playPayCost(G, 'you', opt.card.cost, { payFor: { kind: 'spell', card: opt.card } })) {
    playLog(G, 'The counterspell could not be paid for — ' + pend.spellItem.card.name + ' resolves.');
    playResolveStack(G);
    return true;
  }
  P.hand.splice(handIdx, 1);
  playLog(G, 'You cast ' + opt.card.name + ' in response to ' + pend.spellItem.card.name + '.');
  if (!G.stack) G.stack = [];
  G.stack.push({ kind: 'spell', who: 'you', card: opt.card, effect: opt.effect, target: null, isPerm: false, commander: false, label: opt.card.name, counterTargetItem: pend.spellItem });
  playFireEventItems(G, playCollectEventItems(G, { type: 'cast', who: 'you', card: opt.card }, playEventWatchers(G)));
  playResolveStack(G);
  return true;
}
function playResolveCounterItem(G, item) {
  const tgt = item.counterTargetItem;
  const ix = tgt ? G.stack.indexOf(tgt) : -1;
  if (!tgt || ix < 0) {
    playLog(G, item.card.name + ' fizzled — the spell it was answering is already gone.');
    return;
  }
  if (item.effect.soft) {
    const cp = G.players[tgt.who];
    if (playTryPay(cp, item.effect.soft, { payFor: { kind: 'other' } })) {
      /* the stated heuristic: the AI pays whenever it can.
         v76: paying a soft counter's cost is not casting a
         spell or activating an ability, so restricted mana
         (which is only ever spendable on what it names) can
         never pay it — the 'other' payment kind. */
      playPayCost(G, tgt.who, item.effect.soft, { payFor: { kind: 'other' } });
      playLog(G, cp.name + ' paid {' + item.effect.soft.generic + '} — ' + tgt.card.name + ' is NOT countered.');
      if (item.effect.partial && item.effect.restText) playLog(G, 'Part of ' + item.card.name + ' is not auto-run — resolve it manually from the card text: ' + item.effect.restText);
      return;
    }
    playLog(G, cp.name + ' could not pay {' + item.effect.soft.generic + '} to save ' + tgt.card.name + '.');
  }
  G.stack.splice(ix, 1);
  G.players[tgt.who].graveyard.push(tgt.card);
  playLog(G, tgt.card.name + ' was countered by ' + item.card.name + ' and went to the graveyard.');
  if (item.effect.partial && item.effect.restText) playLog(G, 'Part of ' + item.card.name + ' is not auto-run — resolve it manually from the card text: ' + item.effect.restText);
}

/* ================= v69: modal choice on the stack =================
   A trigger item carrying modalModes waits for its controller's
   pick. The AI's pick (first resolvable mode) happens inside
   playResolveStack; the human's arrives here. A mode with no
   parsed effect is a legal pick — it resolves as a manual note,
   never as a silently substituted mode. */
function playApplyModeChoice(G, modeIdx) {
  const item = G.pendingModeChoice;
  if (!item) return false;
  const mode = item.modalModes[modeIdx];
  G.pendingModeChoice = null;
  if (!mode) { playResolveStack(G); return true; }
  item.modeChosen = true;
  if (!mode.effect) {
    const ix = G.stack.indexOf(item);
    if (ix >= 0) G.stack.splice(ix, 1);
    playLog(G, 'You chose "' + mode.text + '" — that mode is not auto-run; resolve it manually from the card text.');
    playResolveStack(G);
    return true;
  }
  item.effects = [mode.effect];
  item.needsTarget = playEffectNeedsTarget(mode.effect);
  playLog(G, 'On the stack: ' + item.label + ' (' + playDescribeEffect(mode.effect) + ') — chose: "' + mode.text + '".');
  playResolveStack(G);
  return true;
}

/* Resolve a spell item's (or a chosen modal mode's) effect.
   Returns true only when it paused on a library search — the
   caller must then NOT push the spell to the graveyard yet
   (playApplySearch does it when the pick is made). Kinds the
   apply-effect path doesn't know (the trigger vocabulary:
   tokens, counters, discard, mill, look…) go through the trigger
   resolver with a synthetic item, so one vocabulary serves
   spells, modes and triggers alike. */
function playResolveSpellEffect(G, who, card, item) {
  const effect = item.effect;
  if (effect.kind === 'none') {
    playLog(G, card.name + ' has a complex effect — resolve it manually from the card text. Its text: ' + card.oracleText);
    return false;
  }
  if (effect.kind === 'manual') {
    playLog(G, 'The chosen mode of ' + card.name + ' — "' + (item.modeText || '') + '" — is not auto-run; resolve it manually from the card text.');
    return false;
  }
  if (effect.kind === 'counter') { playResolveCounterItem(G, item); return false; }
  if (effect.kind === 'search') {
    /* v75: an Adventure/Omen spell that searches (Beanstalk
       Giant // Fertile Footsteps is exactly this shape) must
       land in exile / the library when the search finishes,
       not the graveyard — the flag rides to playFinishSearch. */
    if (item.adventure) G._advSearch = { who: who, card: item.wholeCard || card, omen: !!item.omen, name: card.name };
    return playBeginSearch(G, who, effect, card.name, item.isPerm ? null : (item.wholeCard || card)); /* v70: wholeCard, as in playResolveStackItem */
  }
  /* v73: an X spell — its clauses resolve through the shared
     trigger resolver on a pseudo-item carrying the chosen X;
     unparsed clauses stay a logged manual note. */
  if (effect.kind === 'xspell') {
    playResolveTriggerEffects(G, { kind: 'trigger', who: who, sourceName: card.name, sourceCard: card, sourcePermId: null, label: card.name, effects: effect.effects, target: item.target || null, partial: false, xValue: item.xValue });
    if (effect.partial && effect.restText) {
      playLog(G, 'Part of ' + card.name + ' is not auto-run — resolve it manually from the card text: ' + effect.restText);
    }
    return false;
  }
  if (['token', 'counters', 'counters-minus', 'pumpall', 'loselife', 'mill', 'discard', 'look', 'scry', 'rad', 'proliferate', 'investigate', 'basesetall'].indexOf(effect.kind) >= 0) {
    playResolveTriggerEffects(G, { kind: 'trigger', who: who, sourceName: card.name, sourceCard: card, sourcePermId: null, label: card.name, effects: [effect], target: item.target || null, partial: false });
    return false;
  }
  playApplyEffect(G, who, card, effect, item.target);
  /* v73: printed riders the vocabulary runs as a follow-up
     (Atomize's "Proliferate.", Deduce's "Investigate.") resolve
     through the same pipeline, after the spell's main effect. */
  if (effect.after && effect.after.length) {
    playResolveTriggerEffects(G, { kind: 'trigger', who: who, sourceName: card.name, sourceCard: card, sourcePermId: null, label: card.name, effects: effect.after, target: null, partial: false });
  }
  if (effect.partial && effect.restText) {
    playLog(G, 'Part of ' + card.name + ' is not auto-run — resolve it manually from the card text: ' + effect.restText);
  }
  return false;
}

function playResolveStack(G) {
  if (!G.stack) G.stack = [];
  while (G.stack.length && !G.winner) {
    const item = G.stack[G.stack.length - 1];
    /* v69: the counterspell window. An AI spell carrying the
       counterWindow flag pauses the drain when it reaches the
       top, IF the human holds a counterspell they can pay for.
       The flag is consumed when the spell is reached, so a
       counterspell drawn by a trigger higher on the stack still
       gets its window. */
    if (item.kind === 'spell' && item.counterWindow && item.who === 'ai' && !G.pendingCounter) {
      item.counterWindow = false;
      if (playCounterOptions(G).length) {
        G.pendingCounter = { spellItem: item };
        return 'counter';
      }
    }
    /* v69: a modal enters-the-battlefield trigger waits for its
       controller's mode pick. The AI picks its first resolvable
       mode here; the human's pick pauses the drain. A modal item
       with NO resolvable mode resolves as a manual note for the
       AI, and as a chooser of manual modes for the human. */
    if (item.kind === 'trigger' && item.modalModes && !item.modeChosen) {
      const pick = item.modalModes.find(m2 => m2.effect);
      if (item.who === 'ai') {
        if (!pick) {
          G.stack.pop();
          playLog(G, item.label + ' — none of its modes are auto-run; resolve it manually from the card text: ' + item.modalModes.map(m2 => '"' + m2.text + '"').join(' · '));
          continue;
        }
        item.modeChosen = true;
        item.effects = [pick.effect];
        item.needsTarget = playEffectNeedsTarget(pick.effect);
        playLog(G, item.label + ' — the Practice AI chose: "' + pick.text + '".');
      } else {
        G.pendingModeChoice = item;
        return 'mode';
      }
    }
    if (item.needsTarget && !item.target) {
      if (!playTriggerHasLegalTarget(G, item)) {
        G.stack.pop();
        playLog(G, item.label + ' was removed from the stack — it has no legal target.');
        continue;
      }
      if (item.who === 'you') { G.pendingStackTarget = item; return 'target'; }
      item.target = playAiTriggerTarget(G, item.who, item.effects, item.sourceCard);
      if (!item.target) {
        G.stack.pop();
        playLog(G, item.label + ' was removed from the stack — it has no legal target.');
        continue;
      }
    }
    G.stack.pop();
    if (G.pendingStackTarget === item) G.pendingStackTarget = null;
    playResolveStackItem(G, item);
    if (G.pendingStackTarget) return 'target';
    if (G.pendingGravePick) return 'gravepick'; /* v72 */
    if (G.pendingProliferate) return 'proliferate'; /* v73 */
    if (G.pendingMillPick) return 'millpick'; /* v73 */
    if (G.pendingLook) return 'look';
    if (G.pendingDiscard) return 'discard'; /* v68 */
    if (G.pendingSearch) return 'search'; /* v69 */
    if (G.pendingModeChoice) return 'mode'; /* v69 */
    if (G.pendingCounter) return 'counter'; /* v69 */
  }
  if (G.winner) { G.stack.length = 0; G.pendingStackTarget = null; }
  return 'done';
}

/* The human picked a target for the paused stack item: give it
   the target and keep draining. */
function playResolveStackTarget(G, target) {
  const item = G.pendingStackTarget;
  if (!item) return false;
  item.target = target;
  G.pendingStackTarget = null;
  return playResolveStack(G);
}

const PLAY_STEP_LABELS = { upkeep: 'upkeep', draw: 'draw step', combat: 'beginning-of-combat', endstep: 'end step', endcombat: 'end-of-combat' };

/* Collect the step triggers that fire at `when` right now, in
   APNAP push order: the active player's triggers first (so the
   other player's resolve first), each player's in battlefield
   order. 'yours' triggers fire only for the active player (every
   step in this engine belongs to the active player's turn);
   'each' triggers fire for their controller whoever is active. */
function playCollectStepTriggers(G, when) {
  const other = G.active === 'you' ? 'ai' : 'you';
  const found = [];
  [G.active, other].forEach(who => {
    G.players[who].battlefield.forEach(pm => {
      playParseStepTrigger(pm.card).forEach(tr => {
        if (tr.when !== when) return;
        if (tr.scope === 'yours' && who !== G.active) return;
        found.push({ who: who, pm: pm, tr: tr });
      });
    });
  });
  return found;
}

/* Put this step's triggers on the stack (APNAP) and drain it.
   Triggers the engine cannot run (unparsed or optional) get a
   manual-resolution note at the moment they would fire. */
function playFireStepTriggers(G, when) {
  const found = playCollectStepTriggers(G, when);
  found.forEach(f => {
    if (!f.tr.effect) {
      playLog(G, f.pm.card.name + ' has a ' + PLAY_STEP_LABELS[when] + ' trigger the game does not auto-run — resolve it manually from the card text.');
      return;
    }
    const item = {
      kind: 'trigger', who: f.who, sourceName: f.pm.card.name, sourceCard: f.pm.card, sourcePermId: f.pm.id,
      label: f.pm.card.name + '’s ' + PLAY_STEP_LABELS[when] + ' trigger',
      effects: [f.tr.effect], target: null, partial: !!f.tr.partial
    };
    item.needsTarget = item.effects.some(playEffectNeedsTarget);
    if (!G.stack) G.stack = [];
    G.stack.push(item);
    playLog(G, 'On the stack: ' + item.label + ' (' + playDescribeEffect(f.tr.effect) + ').');
  });
  /* v68: also drain when event records processed earlier in this
     step left items on the stack. */
  if (found.length || (G.stack && G.stack.length)) playResolveStack(G);
}

/* The beginning-of-combat step: its triggers fire BEFORE any
   attacker is declared. Returns true when resolution paused
   (human target or look) so the caller can hold the step. */
function playBeginCombat(G) {
  G.step = 'begin-combat';
  playLog(G, 'Beginning of combat step.');
  playFireStepTriggers(G, 'combat');
  return !!(G.pendingStackTarget || G.pendingLook || G.pendingDiscard || G.pendingSearch || G.pendingCounter || G.pendingModeChoice || G.pendingProliferate || G.pendingMillPick);
}

/* The end step: its triggers fire here, before cleanup. Returns
   true when resolution paused. */
function playEndStep(G) {
  G.step = 'end-step';
  playLog(G, 'End step.');
  playFireStepTriggers(G, 'endstep');
  return !!(G.pendingStackTarget || G.pendingLook || G.pendingDiscard || G.pendingSearch || G.pendingCounter || G.pendingModeChoice || G.pendingProliferate || G.pendingMillPick);
}

/* The cleanup step's removals (the discard to 7 happens just
   before this, inside the same step — see the turn flows). If a
   state-based check ends the game here, playCheckEnd says so;
   anything that would trigger FROM cleanup itself is not parsed
   in this batch and stays a manual note on the card, as before. */
function playCleanupStep(G) {
  G.step = 'cleanup';
  playLog(G, 'Cleanup step — damage is removed and “until end of turn” effects end.');
  playCleanup(G);
  playCheckEnd(G);
}

/* The draw step: the active player draws (the first player skips
   the game's first draw), THEN draw-step triggers fire. Pauses
   set G.beginPaused = 'main1'. */
function playDrawStep(G, who) {
  const P = G.players[who];
  G.step = 'draw';
  const skipDraw = (who === 'you' && G.turn === 1);
  playLog(G, skipDraw ? 'Draw step — the first player skips the first draw of the game.' : 'Draw step.');
  if (!skipDraw) playDraw(G, who, 1);
  if (!G.winner) {
    /* v68: "whenever you draw a card" triggers go on the stack
       BEFORE draw-step triggers (they were caused by the draw
       itself) and drain with them. */
    playProcessEvents(G);
    playFireStepTriggers(G, 'draw');
    if (G.pendingStackTarget || G.pendingLook || G.pendingDiscard || G.pendingSearch || G.pendingCounter || G.pendingModeChoice || G.pendingProliferate || G.pendingMillPick) { G.beginPaused = 'main1'; return; }
  }
  G.beginPaused = null;
  if (!G.winner) {
    G.step = 'main1'; playLog(G, 'First main phase.');
    /* v73: the beginning of the precombat main phase is when
       rad counters do their work (they may pause the turn on a
       human mill pick — playFireRadTrigger marks it). v75:
       Sagas add their lore counter in that same window; both
       go through one wrapper — saga chapters first, rad
       second, and a chapter that pauses for a target never
       has the rad trigger jump the queue. */
    playFirePrecombatMain(G, who);
  }
}

/* v75: everything that happens at the beginning of the
   precombat main phase, in one place: first Saga chapters
   (lore counter + chapter ability), then the rad trigger.
   Each step checks the shared pause flags before the next
   fires; a pause parks the turn on G.beginPaused ('saga') and
   playContinueBeginTurn picks it back up. */
function playPrecombatPaused(G) {
  return !!(G.pendingStackTarget || G.pendingLook || G.pendingDiscard || G.pendingSearch ||
    G.pendingCounter || G.pendingModeChoice || G.pendingGravePick || G.pendingMillPick);
}
function playFirePrecombatMain(G, who) {
  if (G.winner) return;
  playFireSagaTriggers(G, who);
  if (G.winner) return;
  if (playPrecombatPaused(G)) { G.beginPaused = 'saga'; return; }
  playFireRadTrigger(G, who);
}

/* Resume a beginning phase that paused on a human target / look
   (UI calls this once the stack has settled). */
function playContinueBeginTurn(G) {
  if (!G.beginPaused || G.winner) { G.beginPaused = null; return; }
  const stage = G.beginPaused;
  G.beginPaused = null;
  if (stage === 'draw') playDrawStep(G, G.active);
  else if (stage === 'main1' && !G.winner) { G.step = 'main1'; playLog(G, 'First main phase.'); playFirePrecombatMain(G, G.active); }
  /* v75: stage 'saga' — the Saga chapters in the precombat
     window settled; the rad trigger still owes its fire (it
     was held behind them), so fire it now. */
  else if (stage === 'saga' && !G.winner) { G.step = 'main1'; playFireRadTrigger(G, G.active); }
  /* v73: stage 'rad' — the turn is already in its first main
     phase; the rad trigger (or a mill pick it caused) has
     settled, so there is nothing left to resume. */
}

/* A simple token creature card, in the same shape playNormalizeCard
   produces. Tokens are game pieces, never collection cards. */
/* v72: the words in front of "creature token" — colours, the
   "artifact" kind word, and the creature type the token is
   named for (the last word that is neither a colour nor
   "artifact", matching the pre-v72 last-word behaviour on every
   simple shape). */
function playTokenBits(wordsStr) {
  const words = String(wordsStr || '').trim().split(/\s+/).filter(Boolean);
  const colors = [];
  let artifact = false;
  words.forEach(w => {
    const lw = w.toLowerCase();
    const c = PLAY_STATIC_COLORS[lw];
    if (c && colors.indexOf(c) < 0) colors.push(c);
    if (lw === 'artifact') artifact = true;
  });
  let nameWord = words.length ? words[words.length - 1] : '';
  for (let i = words.length - 1; i >= 0; i--) {
    const lw = words[i].toLowerCase();
    if (!PLAY_STATIC_COLORS[lw] && lw !== 'artifact' && lw !== 'colorless') { nameWord = words[i]; break; }
  }
  return {
    tokenName: nameWord ? nameWord.charAt(0).toUpperCase() + nameWord.slice(1) : 'Token',
    colors: colors, artifact: artifact
  };
}

/* After a "create … creature token" match, read an optional
   "with [keyword list]" tail. Returns { kw, consumed } — kw is
   a playParseKwList result (null when the tail is not a clean
   keyword list, in which case the caller creates the token
   vanilla and flags droppedKw), consumed is how much of the
   trailing text the tail used. No tail at all: kw null,
   consumed 0, and nothing was dropped. */
function playTokenWithTail(afterText) {
  const wm = String(afterText || '').match(/^\s+with\s+([^.,]+)/i);
  if (!wm) return { kw: null, consumed: 0, hadTail: false };
  const kw = playParseKwList(wm[1]);
  return { kw: kw, consumed: wm[0].length, hadTail: true };
}

function playMakeTokenCard(p, t, typeName, opts) {
  opts = opts || {};
  const keywords = (opts.keywords || []).slice();
  return {
    name: typeName + ' token', manaCost: '', cost: { generic: 0, pips: [], x: 0 }, cmc: 0,
    typeLine: (opts.artifact ? 'Token Artifact Creature — ' : 'Token Creature — ') + typeName,
    oracleText: '(A token created during the game.)',
    power: p, toughness: t, image: '', imageLarge: '', colors: (opts.colors || []).slice(),
    isLand: false, isCreature: true, isLegendary: false, isEquipment: false,
    isArtifact: !!opts.artifact, isEnchantment: false, isInstant: false, isSorcery: false,
    isPlaneswalker: false, producedMana: null, isToken: true, entersTapped: null, manaAbility: null,
    firstStrike: keywords.indexOf('first strike') >= 0, doubleStrike: keywords.indexOf('double strike') >= 0,
    keywords: keywords, protection: (opts.protection || []).slice(),
    equipGrants: { keywords: [], protection: [] }, statics: []
  };
}

/* v73: a Clue token, in the same normalised shape. Its oracle
   text IS its printed ability — "{2}, Sacrifice this token:
   Draw a card" — so the v70 activated-ability system runs it
   unchanged (the "this token" self-sacrifice cost shape is
   claimed in playParseActivatedCost). A Clue is not a creature:
   no summoning sickness, and it never attacks. */
function playMakeClueCard() {
  return {
    name: 'Clue token', manaCost: '', cost: { generic: 0, pips: [], x: 0 }, cmc: 0,
    typeLine: 'Token Artifact — Clue',
    oracleText: '{2}, Sacrifice this token: Draw a card.',
    power: null, toughness: null, image: '', imageLarge: '', colors: [],
    isLand: false, isCreature: false, isLegendary: false, isEquipment: false,
    isArtifact: true, isEnchantment: false, isInstant: false, isSorcery: false,
    isPlaneswalker: false, producedMana: null, isToken: true, entersTapped: null, manaAbility: null,
    firstStrike: false, doubleStrike: false,
    keywords: [], protection: [],
    equipGrants: { keywords: [], protection: [] }, statics: []
  };
}

/* Equipment: the equip cost is the first "Equip {…}" symbol run in
   the text; anything fancier (Equip—pay life, equip to a subtype
   with a different cost…) returns null and stays manual. */
function playParseEquipCost(card) {
  if (!card || !card.isEquipment) return null;
  const m = String(card.oracleText || '').match(/equip ((?:\{[^}]+\}\s*)+)/i);
  if (!m) return null;
  return playParseManaCost(m[1]);
}

/* The simple static bonus "Equipped creature gets +N/+M". Keyword
   grants alongside it are shown as card text but not simulated.
   v76: the SCALING form joins it — "Equipped creature gets
   +N/+M for each <count>" (Nettlecyst, Conqueror's Flail,
   Malefic Scythe) — with the count spec riding along for
   playRefreshEquip to re-take from the live board. A count the
   engine cannot take exactly leaves the bonus unclaimed, as
   before. */
function playParseEquipBonus(card) {
  if (!card || !card.isEquipment) return null;
  const text = String(card.oracleText || '');
  const sm = text.match(/equipped creature gets \+(\d+)\/([+-]?\d+) for each (.+?)(?=\.|$)/i);
  if (sm) {
    const cnt = playParseCountSpec(sm[3]);
    if (cnt) return { p: parseInt(sm[1], 10), t: parseInt(sm[2], 10), count: cnt };
    return null;
  }
  const m = text.match(/equipped creature gets \+(\d+)\/([+-]?\d+)/i);
  if (!m) return null;
  return { p: parseInt(m[1], 10), t: parseInt(m[2], 10) };
}

/* v76: "Equipped creature has base power and toughness N/M"
   (Wrecking Ball Arm) — a base-P/T SETTING that holds while
   the Equipment stays attached, applied by playRefreshEquip
   into the host's equipBase slot (layer 7b, see playEffPower).
   Any rider on the same sentence ("…and can't be blocked by
   creatures with power 2 or less") is NOT part of this claim. */
function playParseEquipBaseSet(card) {
  if (!card || !card.isEquipment) return null;
  const m = String(card.oracleText || '').match(/equipped creature has base power and toughness (\d+)\/(\d+)/i);
  if (!m) return null;
  return { p: parseInt(m[1], 10), t: parseInt(m[2], 10) };
}

/* ================= v70 (Play abilities batch 6): activated
   abilities =================
   "[cost]: [effect]" abilities on permanents, parsed by
   playParseActivatedAbilities and used through
   playActivateAbility — the ability goes on the v66 stack as
   kind 'ability' and resolves through the same effect
   vocabulary as triggers, so a dies trigger caused by paying a
   sacrifice cost fires through the same pipeline.
   COSTS claimed, only in these shapes: a mana cost (the v65
   planner pays it — hybrid pips included), {T} (summoning
   sickness honoured for creatures, haste overrides), sacrificing
   the source itself / one creature / one permanent of a named
   basic type, discarding exactly the stated number of cards,
   paying N life, and removing N +1/+1 counters from the source.
   Anything else in the cost list (an untap-symbol {Q} cost,
   energy, "exile a card from your graveyard", tapping OTHER
   permanents, sacrificing two or more at once, sacrificing a
   Treasure…) leaves the whole ability unclaimed: an ability is
   offered only when its FULL cost can be paid exactly, never
   half-paid. EFFECTS are the shared trigger vocabulary
   (playParseTriggerEffectText, consumed clause by clause) plus
   v70's tap / untap a target permanent; an effect tail the
   vocabulary cannot consume makes the ability PARTIAL — the
   parsed part resolves and the rest is logged as manual, the
   same honesty rule as triggers. A "you may" inside the effect
   leaves the ability unclaimed, as with every other parser
   here. Printed restrictions are honoured: "activate only as a
   sorcery / only any time you could cast a sorcery" restricts
   the ability to the controller's own main phases, and
   "activate only once each turn" is stamped per turn.
   Mana abilities ("{T}: Add …") are NOT here — v65 already
   makes them payable as mana sources. Planeswalker loyalty
   abilities are not this batch (their "+1:" cost shape parses
   as no cost at all, so they are simply never claimed).
   WHEN abilities can be used (also stated in "How it plays"):
   the human uses them from the permanent's panel in their own
   main phases, and instant-speed ones also while choosing
   attackers or blockers — the windows this vs-AI game already
   pauses at. There is no general priority system, and no
   activation during the AI's play outside the blockers window.
   The AI uses its own abilities conservatively
   (playAiUseAbilities / playAiPreCombatPumps): a pinger that
   can kill a worthwhile creature (or finish the human), and a
   mana-only self-pump on a creature that is about to attack. */

/* A stamp identifying the current player's turn (G.turn counts
   the human's turns; the active player disambiguates). */
function playTurnStamp(G) { return G.turn + ':' + G.active; }

/* Does a permanent match a parsed sacrifice spec? `types` are
   the playParseTargetSpec type keys ('creature', 'artifact', …);
   null types = any permanent. */
function playSacMatches(spec, pm) {
  if (!spec || !pm) return false;
  if (!spec.types) return true;
  return spec.types.some(t => !!pm.card[PLAY_SPEC_TYPES[t]]);
}

const PLAY_SAC_NOUNS = { creature: 'isCreature', artifact: 'isArtifact', enchantment: 'isEnchantment', land: 'isLand', planeswalker: 'isPlaneswalker', permanent: 'isPermanent' };

/* Parse the cost side of one activated ability (the text before
   the colon). Returns the cost descriptor, or null when ANY
   part of the cost is a shape this batch does not claim. */
function playParseActivatedCost(costText) {
  const raw = String(costText || '').replace(/\s+/g, ' ').trim();
  if (!raw || /\{E\}/i.test(raw) || /\{Q\}/i.test(raw)) return null; // energy / untap-symbol costs stay manual
  const out = { manaCost: null, manaText: '', tapCost: false, sacrifice: null, discard: 0, payLife: 0, removeCounters: null, parts: [] };
  const chunks = raw.split(/,\s*/).map(s => s.trim()).filter(Boolean);
  if (!chunks.length) return null;
  for (let ci = 0; ci < chunks.length; ci++) {
    const c = chunks[ci];
    let m;
    if (/^(\{[^}]+\}\s*)+$/.test(c)) {
      if (c.replace(/\s+/g, '') === '{T}') { out.tapCost = true; out.parts.push('Tap'); continue; }
      if (/\{T\}/.test(c)) return null; // a tap symbol glued to mana symbols is not a printed cost shape
      /* strictness the spell-cost parser does not need but an
         ACTIVATED cost does: every symbol must be one the
         planner can actually pay — a phyrexian {G/P} or snow
         {S} symbol would otherwise be silently dropped and the
         ability undercharged, so the whole ability stays
         unclaimed instead */
      const syms = c.match(/\{[^}]+\}/g) || [];
      for (let si = 0; si < syms.length; si++) {
        if (syms[si] === '{0}') continue;
        const one = playParseManaCost(syms[si]);
        if (!one.generic && !one.pips.length && !one.x) return null;
      }
      const mc = playParseManaCost(c);
      if (out.manaCost) { out.manaCost.generic += mc.generic; out.manaCost.pips = out.manaCost.pips.concat(mc.pips); out.manaCost.x += mc.x; }
      else { out.manaCost = mc; out.manaText = c.replace(/\s+/g, ''); }
      out.parts.push('Pay ' + c.replace(/\s+/g, ''));
      continue;
    }
    if ((m = c.match(/^sacrifice (this [a-z]+|another [a-z]+|an? [a-z]+|two [a-z]+s|three [a-z]+s)$/i))) {
      const phrase = m[1].toLowerCase();
      if (/^(two|three) /.test(phrase)) return null; // multi-sacrifice costs stay manual (the choice flow picks ONE victim)
      const isSelf = phrase.indexOf('this ') === 0;
      const isAnother = phrase.indexOf('another ') === 0;
      const noun = phrase.replace(/^(this|a|an|another) /, '').replace(/s$/, '');
      /* v73: "Sacrifice this token" (a Clue's printed ability)
         is a self-sacrifice — the token is the permanent the
         ability lives on. */
      if (noun === 'token' && isSelf) {
        out.sacrifice = { scope: 'self', types: null };
        out.parts.push('Sacrifice this token');
        continue;
      }
      if (!(noun in PLAY_SAC_NOUNS)) return null; // "Sacrifice a Treasure", "Sacrifice a Food"… stay manual
      out.sacrifice = { scope: isSelf ? 'self' : (isAnother ? 'another' : 'any'), types: noun === 'permanent' ? null : [noun] };
      out.parts.push('Sacrifice ' + (isSelf ? 'this ' + noun : (isAnother ? 'another ' : 'a ') + noun));
      continue;
    }
    if ((m = c.match(/^discard (a|an|one|two|three|\d+) cards?$/i))) {
      const n = playNumWord(m[1]);
      if (!n) return null;
      out.discard = n;
      out.parts.push('Discard ' + (n === 1 ? 'a card' : n + ' cards'));
      continue;
    }
    if ((m = c.match(/^pay (\d+) life$/i))) {
      out.payLife = parseInt(m[1], 10);
      out.parts.push('Pay ' + out.payLife + ' life');
      continue;
    }
    if ((m = c.match(/^remove (a|an|one|two|three|\d+) \+1\/\+1 counters? from (this [a-z]+|it)$/i))) {
      const n = playNumWord(m[1]);
      if (!n) return null;
      out.removeCounters = { n: n };
      out.parts.push('Remove ' + (n === 1 ? 'a' : n) + ' +1/+1 counter' + (n === 1 ? '' : 's'));
      continue;
    }
    return null; // any other cost shape: the ability stays manual
  }
  return out;
}

/* Parse the effect side of one activated ability into the shared
   vocabulary. The card's own name (and its short form before the
   first comma) is first rewritten to "this creature" / "it" —
   activated effects name their source constantly ("Put a +1/+1
   counter on Carrion Feeder") and the vocabulary's self shapes
   expect the pronoun. Returns { effects, partial } or null when
   nothing parses, or when the effect is optional ("you may" —
   never auto-run, the house rule of every parser here). */
function playParseActivatedEffects(rawClause, card) {
  let s = String(rawClause || '').replace(/\s+/g, ' ').trim();
  if (!s || /you may/i.test(s)) return null;
  const fullName = String(card.name || '').split(' // ')[0];
  const esc = x => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const selfTok = card.isCreature ? 'this creature' : 'it';
  [fullName, fullName.split(',')[0]].forEach(nm => {
    if (nm && nm !== selfTok) s = s.replace(new RegExp('\\b' + esc(nm) + '\\b', 'gi'), selfTok);
  });
  const effects = [];
  let rest = s, guard = 0;
  while (rest && guard++ < 6) {
    const t = playParseTriggerEffectText(rest);
    if (!t) break;
    effects.push(t.effect);
    rest = t.rest.replace(/\s+/g, ' ').trim();
    if (!rest.replace(/[^a-z0-9]/gi, '')) { rest = ''; break; }
  }
  if (!effects.length) return null;
  /* a leading subject remnant ("this creature …" whose verb the
     matched span consumed) is not leftover rules text */
  const filler = rest.replace(/^\s*(this creature|this permanent|this artifact|this enchantment|it)\b/i, ' ')
    .replace(/\b(and|then|the|a|an|of|your|you|it|its|that|to|on|in|with|from|this|card|cards)\b/gi, ' ').replace(/[^a-z0-9 ]/gi, ' ').trim();
  return { effects: effects, partial: filler.length > 3 };
}

/* v74: one loyalty ability of a planeswalker — "[+N]: …",
   "[−N]: …", "[0]: …". The cost is loyalty, not mana: +N ADDS
   that many loyalty counters, −N removes them, 0 is free. The
   effect goes through the same shared vocabulary as every
   activated ability (playParseActivatedEffects — which is why
   an optional "you may" effect, an emblem, or anything outside
   the vocabulary simply isn't claimed and stays manual).
   Loyalty abilities are inherently sorcery-speed and once per
   turn, so the descriptor carries the v70 flags for both — the
   options / activation machinery then enforces the timing and
   the once-per-turn stamp for free. */
function playParseLoyaltyAbility(card, costStr, effectText, cleanLine) {
  const delta = parseInt(String(costStr).replace(/−/g, '-'), 10);
  if (isNaN(delta)) return null;
  /* v74: an emblem ultimate stays MANUAL. The effect reader
     would otherwise dig inside the emblem's quoted text ("…
     this emblem deals 3 damage…") and claim an immediate
     damage effect the activation does not have — the emblem
     itself is not modelled, so the whole ability is honest
     manual, like every other unclaimed loyalty line. */
  if (/\byou get an emblem\b/i.test(String(effectText || ''))) return null;
  const parsed = playParseActivatedEffects(String(effectText || '').trim(), card);
  if (!parsed) return null;
  return {
    loyaltyAbility: true, loyalty: delta,
    manaCost: null, manaText: '', tapCost: false, sacrifice: null, discard: 0, payLife: 0, removeCounters: null,
    effects: parsed.effects, partial: parsed.partial,
    sorceryOnly: true, oncePerTurn: true, text: cleanLine,
    label: (delta > 0 ? '+' + delta : delta < 0 ? '−' + (-delta) : '0') + ' loyalty: ' + parsed.effects.map(playDescribeEffect).join(', then ')
  };
}

/* The loyalty abilities of a planeswalker card (a subset of
   playParseActivatedAbilities' output, idx values preserved). */
function playParseLoyaltyAbilities(card) {
  if (!card || !card.isPlaneswalker) return [];
  return playParseActivatedAbilities(card).filter(a => a.loyaltyAbility);
}

/* Read every activated ability on a permanent's card. Returns
   [{ idx, text, label, manaCost, manaText, tapCost, sacrifice,
   discard, payLife, removeCounters, effects, partial,
   sorceryOnly, oncePerTurn }]. Lines that are mana abilities
   ("{T}: Add …" — v65's territory), equip lines, loyalty lines
   and anything whose cost or effect this batch does not claim
   are simply absent from the list. */
function playParseActivatedAbilities(card) {
  if (!card) return [];
  const out = [];
  String(card.oracleText || '').split('\n').forEach(rawLine => {
    const clean = rawLine.replace(/\([^)]*\)/g, ' ').replace(/\s+/g, ' ').trim();
    if (!clean) return;
    if (/^equip\b/i.test(clean)) return;       // equip is its own flow (v61)
    if (/^\{T\}:\s*add\b/i.test(clean)) return; // a mana ability — v65 pays with it; it is not "used" here
    if (/^add\b/i.test(clean)) return;
    /* v74: a planeswalker's "[±N]: …" line is a loyalty ability
       — its cost never reaches the mana-cost parser below. */
    if (card.isPlaneswalker) {
      const lm = clean.match(/^\[?([+−-]?\d+)\]?:\s*(.+)$/);
      if (lm) {
        const d = playParseLoyaltyAbility(card, lm[1], lm[2], clean);
        if (d) out.push(d);
        return;
      }
    }
    const cm = clean.match(/^(.+?):\s*(.+)$/);
    if (!cm) return;
    const cost = playParseActivatedCost(cm[1]);
    if (!cost) return;
    let effectText = cm[2].trim();
    const sorceryOnly = /activate (this ability )?only (any time you could cast a sorcery|as a sorcery)/i.test(clean);
    const oncePerTurn = /activate (this ability )?only once each turn/i.test(clean);
    effectText = effectText.replace(/\.?\s*activate (this ability )?only[^.]*\.?$/i, '').trim();
    const parsed = playParseActivatedEffects(effectText, card);
    if (!parsed) return;
    const desc = Object.assign({}, cost, {
      effects: parsed.effects, partial: parsed.partial,
      sorceryOnly: sorceryOnly, oncePerTurn: oncePerTurn, text: clean
    });
    desc.label = (cost.parts.join(', ') || 'No cost') + ': ' + parsed.effects.map(playDescribeEffect).join(', then ');
    out.push(desc);
  });
  out.forEach((d, i) => { d.idx = i; });
  return out;
}

/* The abilities of one permanent its controller could use RIGHT
   NOW in the given window ('main' = their own main phase;
   'combat' = the attackers / blockers windows): the printed
   timing restriction fits the window, a once-per-turn ability
   has not been used this turn, and the FULL cost can be paid
   exactly (the same planner that pays for spells decides the
   mana part). Pure check — nothing is tapped or paid. */
function playActivatedOptions(G, who, pm, ctx) {
  const P = G.players[who];
  if (!P || !pm) return [];
  const inMain = G.active === who && (G.step === 'main1' || G.step === 'main2');
  return playParseActivatedAbilities(pm.card)
    .map((ab, idx) => ({ ab: ab, idx: idx }))
    .filter(x => {
      const ab = x.ab;
      if (ab.sorceryOnly) { if (ctx !== 'main' || !inMain) return false; }
      else if (ctx === 'main' && !inMain) return false;
      if (ab.oncePerTurn && pm.abUsed && pm.abUsed[x.idx] === playTurnStamp(G)) return false;
      if (ab.tapCost && (pm.tapped || (pm.card.isCreature && pm.sick && !playHasKw(pm, 'haste')))) return false;
      if (ab.sacrifice && ab.sacrifice.scope !== 'self') {
        const victims = P.battlefield.filter(v => playSacMatches(ab.sacrifice, v) && (ab.sacrifice.scope !== 'another' || v !== pm));
        if (!victims.length) return false;
      }
      if (ab.discard && P.hand.length < ab.discard) return false;
      if (ab.payLife && P.life < ab.payLife) return false;
      if (ab.removeCounters && (pm.counters || 0) < ab.removeCounters.n) return false;
      /* v74: a −N loyalty ability needs N loyalty on the walker
         to pay (a +N or 0 ability is always payable). */
      if (ab.loyaltyAbility && ab.loyalty < 0 && (pm.loyalty || 0) < -ab.loyalty) return false;
      if (ab.manaCost) {
        /* plan with the source pre-tapped when the ability also
           has a {T} cost, so the source cannot pay for itself */
        const wasTapped = pm.tapped;
        if (ab.tapCost) pm.tapped = true;
        const plan = playPlanPayment(P, ab.manaCost, { G: G, who: who, payFor: { kind: 'ability', card: pm.card } });
        pm.tapped = wasTapped;
        if (!plan) return false;
      }
      return true;
    });
}

/* Use one parsed activated ability: validate and pay its full
   cost exactly (tap, mana through the planner, sacrifice,
   discard, life, counters — all validated up front, so a
   refused activation pays nothing), stamp a once-per-turn
   ability, and put the ability on the stack with its target
   (chosen by the caller, like a spell's; with no target
   supplied the stack drain pauses for the human's, exactly
   like a trigger's). opts: { target, sacPermId, discardIdxs }.
   Returns { ok } or { ok: false, reason }. */
function playActivateAbility(G, who, permId, idx, opts) {
  opts = opts || {};
  const P = G.players[who];
  const pm = P.battlefield.find(x => x.id === permId);
  if (!pm) return { ok: false, reason: 'That permanent is no longer on the battlefield.' };
  const ab = playParseActivatedAbilities(pm.card)[idx];
  if (!ab) return { ok: false, reason: 'That ability is not one the game can run automatically — resolve it from the card text.' };
  if (ab.sorceryOnly && !(G.active === who && (G.step === 'main1' || G.step === 'main2')))
    return { ok: false, reason: 'That ability can only be used as a sorcery — during your own main phase.' };
  if (ab.oncePerTurn && pm.abUsed && pm.abUsed[idx] === playTurnStamp(G))
    return { ok: false, reason: 'That ability can only be used once each turn.' };
  if (ab.tapCost && pm.tapped) return { ok: false, reason: pm.card.name + ' is already tapped.' };
  if (ab.tapCost && pm.card.isCreature && pm.sick && !playHasKw(pm, 'haste'))
    return { ok: false, reason: pm.card.name + ' is summoning sick — it cannot tap this turn.' };
  let victim = null;
  if (ab.sacrifice) {
    if (ab.sacrifice.scope === 'self') victim = pm;
    else {
      victim = P.battlefield.find(x => x.id === opts.sacPermId) || null;
      if (!victim || !playSacMatches(ab.sacrifice, victim) || (ab.sacrifice.scope === 'another' && victim === pm))
        return { ok: false, reason: 'That ability needs a legal permanent to sacrifice.' };
    }
  }
  let discardIdxs = null;
  if (ab.discard) {
    discardIdxs = (opts.discardIdxs || []).slice();
    if (discardIdxs.length !== ab.discard || new Set(discardIdxs).size !== ab.discard ||
        discardIdxs.some(i => !P.hand[i]))
      return { ok: false, reason: 'That ability needs ' + ab.discard + ' card' + (ab.discard > 1 ? 's' : '') + ' discarded from your hand.' };
  }
  if (ab.payLife && P.life < ab.payLife) return { ok: false, reason: 'Not enough life to pay ' + ab.payLife + ' life.' };
  if (ab.removeCounters && (pm.counters || 0) < ab.removeCounters.n)
    return { ok: false, reason: pm.card.name + ' does not have ' + ab.removeCounters.n + ' +1/+1 counter' + (ab.removeCounters.n > 1 ? 's' : '') + ' to remove.' };
  /* v74: a −N loyalty cost needs the loyalty on the walker
     before anything is paid (validated again here, like every
     other cost part). */
  if (ab.loyaltyAbility && ab.loyalty < 0 && (pm.loyalty || 0) < -ab.loyalty)
    return { ok: false, reason: pm.card.name + ' has only ' + (pm.loyalty || 0) + ' loyalty — it cannot pay −' + (-ab.loyalty) + '.' };
  /* pay: the tap cost first (so the source cannot also be
     tapped for this ability's mana), then the mana through the
     planner; if the mana cannot be paid, the tap is rolled
     back and nothing was paid. */
  const wasTapped = pm.tapped;
  if (ab.tapCost) pm.tapped = true;
  let payDesc = '';
  if (ab.manaCost) {
    const pay = playPayCost(G, who, ab.manaCost, { payFor: { kind: 'ability', card: pm.card } });
    if (!pay) { pm.tapped = wasTapped; return { ok: false, reason: 'Not enough mana to pay ' + (ab.manaText || 'its cost') + '.' }; }
    payDesc = pay.desc;
  }
  if (ab.payLife) playLoseLife(G, who, ab.payLife);
  /* v74: the loyalty cost is paid on activation — +N adds
     counters, −N removes them. A walker that pays itself to 0
     loyalty is swept to the graveyard when the ability's
     resolution finishes (playResolveTriggerEffects closes with
     the sweep), exactly as a real −ultimate leaves the walker
     spent; the ability itself still resolves. */
  if (ab.loyaltyAbility && ab.loyalty) {
    pm.loyalty = (pm.loyalty || 0) + ab.loyalty;
    playLog(G, pm.card.name + (ab.loyalty > 0 ? ' gained ' + ab.loyalty : ' lost ' + (-ab.loyalty)) + ' loyalty (' + pm.loyalty + ' left).');
  }
  if (ab.removeCounters) pm.counters -= ab.removeCounters.n;
  if (discardIdxs) {
    discardIdxs.sort((a, b) => b - a).forEach(i => {
      const c = P.hand.splice(i, 1)[0];
      if (c) { P.graveyard.push(c); playLog(G, P.name + ' discarded ' + c.name + ' to pay for ' + pm.card.name + '’s ability.'); }
    });
  }
  if (victim) {
    const vname = victim.card.name;
    playRemovePerm(G, who, victim, 'graveyard');
    playLog(G, P.name + ' sacrificed ' + vname + ' to pay for ' + pm.card.name + '’s ability.');
  }
  if (ab.oncePerTurn) { pm.abUsed = pm.abUsed || {}; pm.abUsed[idx] = playTurnStamp(G); }
  if (!G.stack) G.stack = [];
  const item = {
    kind: 'ability', who: who, sourceName: pm.card.name, sourceCard: pm.card, sourcePermId: pm.id,
    label: pm.card.name + '’s ability — ' + ab.label,
    effects: ab.effects, target: opts.target || null, partial: ab.partial
  };
  item.needsTarget = !item.target && item.effects.some(playEffectNeedsTarget);
  G.stack.push(item);
  playLog(G, P.name + ' activated ' + pm.card.name + '’s ability — ' + ab.label + payDesc + '.');
  playResolveStack(G);
  return { ok: true };
}

/* The AI's conservative activated-ability use, run at the end of
   each of its main phases: a damage ability (a "pinger") that
   can kill an opposing creature worth killing (power 2 or more,
   or a commander), or that finishes the human outright. It
   never pays a sacrifice / discard / life cost speculatively,
   and it never taps anything just because it can. */
function playAiUseAbilities(G, who) {
  const P = G.players[who];
  const foeKey = who === 'you' ? 'ai' : 'you';
  const foe = G.players[foeKey];
  let guard = 0;
  while (guard++ < 8 && !G.winner) {
    let acted = false;
    for (let pi = 0; pi < P.battlefield.length && !acted; pi++) {
      const pm = P.battlefield[pi];
      const opts = playActivatedOptions(G, who, pm, 'main');
      for (let oi = 0; oi < opts.length && !acted; oi++) {
        const ab = opts[oi].ab;
        if (ab.sacrifice || ab.discard || ab.payLife) continue;
        const dmg = ab.effects.find(e => e.kind === 'damage' && (e.target === 'any' || e.target === 'creature'));
        if (!dmg) continue;
        const victims = foe.battlefield.filter(v => v.card.isCreature && playEffToughness(v) <= dmg.amount &&
          !playHasKw(v, 'indestructible') && playTargetLegal(G, who, pm.card, foeKey, v).ok &&
          (playEffPower(v) >= 2 || v.isCommander))
          .sort((a, b) => playEffPower(b) - playEffPower(a));
        if (victims.length) {
          playActivateAbility(G, who, pm.id, opts[oi].idx, { target: { kind: 'perm', player: foeKey, permId: victims[0].id } });
          acted = true;
        } else if (dmg.target === 'any' && foe.life <= dmg.amount) {
          playActivateAbility(G, who, pm.id, opts[oi].idx, { target: { kind: 'player', player: foeKey } });
          acted = true;
        }
      }
    }
    if (!acted) break;
  }
}

/* The AI's pre-combat pump: just before it declares attackers, a
   creature that can attack and has a MANA-ONLY self-pump
   activated ability gets pumped once (a tap cost would take the
   creature out of the attack, and any other cost is never paid
   speculatively). */
function playAiPreCombatPumps(G) {
  const who = 'ai';
  const P = G.players[who];
  P.battlefield.filter(pm => playCanAttack(pm)).forEach(pm => {
    const opts = playActivatedOptions(G, who, pm, 'combat');
    const pump = opts.find(o => !o.ab.tapCost && !o.ab.sacrifice && !o.ab.discard && !o.ab.payLife && !o.ab.removeCounters &&
      o.ab.effects.length === 1 && o.ab.effects[0].kind === 'pump' && o.ab.effects[0].target === 'self');
    if (pump) playActivateAbility(G, who, pm.id, pump.idx, {});
  });
}

/* Expand deck entries into a library, capped by how many copies of
   each printing the member actually owns. entries: [{card: raw
   Scryfall object, qty}]; ownedById: {scryfallId: totalOwned}. */
function playBuildLibrary(entries, ownedById) {
  const out = [];
  (entries || []).forEach(e => {
    if (!e || !e.card) return;
    const id = e.card.id;
    const cap = (ownedById && id) ? (ownedById[id] || 0) : (e.qty || 0);
    const n = Math.max(0, Math.min(e.qty || 0, cap));
    for (let i = 0; i < n; i++) out.push(playNormalizeCard(e.card));
  });
  return out;
}

function playLog(G, msg) { G.log.push(msg); }

function playShuffleArr(a) {
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    const t = a[i]; a[i] = a[j]; a[j] = t;
  }
  return a;
}

function playNewPlayer(name, cards, life) {
  return {
    name: name, life: life || 20, startLife: life || 20, library: cards.slice(), hand: [], battlefield: [], graveyard: [], exile: [],
    landsPlayed: 0, lost: false,
    commandZone: null, commanderCasts: 0, commanderPermId: null, cmdrDmgFrom: {},
    /* v73: counters ON THE PLAYER (rad now; the framework is
       general so energy / poison can ride it later). A plain
       { kind: count } map — absent kind = 0. */
    counters: {}
  };
}

/* ================= v73 (Play abilities batch 8): player
   counters, rad, proliferate, investigate / Clues, X costs
   =================
   The mechanics Jakson's Fallout decks actually run on. Player
   counters live on the player object (P.counters) and show in
   the player bar. RAD counters follow the printed rules: at
   the beginning of the controller's precombat main phase they
   mill that many cards, and for each nonland card milled that
   way the player loses 1 life and removes one rad counter —
   implemented as a step-style trigger through the stack
   (playFireRadTrigger, fired when a turn enters its first main
   phase). MILLING is an event in the v68 framework now
   (playMillCards queues it wherever milling happens — rad, mill
   effects, spells), which is what The Wise Mothman's "whenever
   one or more nonland cards are milled" watches; Mothman's own
   "enters or attacks" is a combined descriptor in the event
   parser. PROLIFERATE is a choice, so a human's proliferate
   pauses on a chooser panel (pre-checked when there are few
   counter-bearing objects); the AI proliferates its own
   countered permanents and the HUMAN's rad counters (more rad
   hurts the human — stated in "How it plays"). INVESTIGATE
   creates real Clue tokens whose printed activated ability
   ("{2}, Sacrifice this token: Draw a card") runs through the
   v70 activated-ability system — "this token" is a self-
   sacrifice cost shape there now. X COSTS: the caster picks X
   (the human in a stepper panel, the AI the biggest it can pay
   up to a cap), the planner pays generic X on top of the base
   cost, and the chosen value rides the stack item (item.xValue)
   into every effect that scales with it, plus "enters with X
   +1/+1 counters" through playEnterPermanent. */

/* The player's counter map, lazily initialised (harness fakes
   and older game objects may not carry one). */
function playPlayerCounters(P) {
  if (!P.counters) P.counters = {};
  return P.counters;
}

function playGetPlayerCounter(P, kind) {
  return (P && P.counters && P.counters[kind]) || 0;
}

/* Give a player N counters of a kind (rad is the only kind this
   batch produces). Logged — a counter appearing silently is how
   a player loses track of why they're milling. */
function playAddPlayerCounter(G, who, kind, n) {
  if (!n) return;
  const P = G.players[who];
  const c = playPlayerCounters(P);
  c[kind] = (c[kind] || 0) + n;
  playLog(G, P.name + ' got ' + n + ' ' + kind + ' counter' + (n === 1 ? '' : 's') + ' (' + c[kind] + ' total).');
}

function playRemovePlayerCounter(G, who, kind, n) {
  const P = G.players[who];
  const c = playPlayerCounters(P);
  c[kind] = Math.max(0, (c[kind] || 0) - n);
  return c[kind];
}

/* The library's TOP is its LAST element (draw = pop). v68: each
   card drawn queues "whenever you draw a card" records (matched
   against the battlefield at draw time); callers process them at
   their next sweep — opening hands are safe, no permanents exist
   yet. */
function playDraw(G, who, n) {
  const P = G.players[who];
  const watchers = playEventWatchers(G);
  for (let i = 0; i < n; i++) {
    if (!P.library.length) {
      P.lost = true;
      playLog(G, P.name + ' had to draw from an empty library and ' + playVerb(who, 'lose', 'loses') + ' the game.');
      playCheckEnd(G);
      return;
    }
    P.hand.push(P.library.pop());
    playQueueEventItems(G, playCollectEventItems(G, { type: 'draw', who: who }, watchers));
  }
  playRefreshStatics(G); /* v76: hand-size counts track draws */
}

/* v73: mill N cards off a player's library into their graveyard
   and queue the MILL event (the v68 framework's newest event
   family). Every mill in the game routes through here — the rad
   phase trigger, "target player mills N" effects, spells — so
   "whenever a player mills…" watchers (The Wise Mothman, Glowing
   One) see all of it. Watchers are the battlefield as it stands
   at the moment of the mill. The records queue only; callers
   process them at their next sweep, like draws. Returns the
   milled cards (top first). */
function playMillCards(G, who, n) {
  const P = G.players[who];
  const watchers = playEventWatchers(G);
  const milled = [];
  for (let i = 0; i < n && P.library.length; i++) {
    const c = P.library.pop();
    P.graveyard.push(c);
    milled.push(c);
  }
  if (milled.length) {
    const nonland = milled.filter(c => !c.isLand).length;
    playQueueEventItems(G, playCollectEventItems(G,
      { type: 'mill', who: who, cards: milled, total: milled.length, nonland: nonland }, watchers));
    playRefreshStatics(G); /* v76: graveyard counts track the mill */
  }
  return milled;
}

/* v73: the rad-counter phase trigger. At the beginning of a
   player's precombat main phase, that player's rad counters go
   on the stack as one trigger: mill that many cards, then for
   each nonland card milled this way, lose 1 life and remove
   one rad counter (the printed rad rules). Fired from the two
   places a turn enters its first main phase (playDrawStep's
   tail and playContinueBeginTurn); a game-start keep/mulligan
   can never have rad counters yet, so those entries need no
   hook. If resolution pauses on a human choice (a Mothman mill
   pick), G.beginPaused = 'rad' holds the turn there and
   playContinueBeginTurn simply lets go — the step is already
   main1. */
function playFireRadTrigger(G, who) {
  const P = G.players[who];
  const rad = playGetPlayerCounter(P, 'rad');
  if (!rad || G.winner) return;
  if (!G.stack) G.stack = [];
  const item = {
    kind: 'trigger', who: who, sourceName: 'Rad counters', sourceCard: null, sourcePermId: null,
    label: P.name + '’s rad counters',
    effects: [{ kind: 'radmill' }], target: null, partial: false, needsTarget: false
  };
  G.stack.push(item);
  playLog(G, 'On the stack: ' + item.label + ' (' + rad + ' rad counter' + (rad === 1 ? '' : 's') + ' — mill ' + rad + ', then lose 1 life and remove a rad counter for each nonland card milled).');
  playResolveStack(G);
  if (G.pendingStackTarget || G.pendingLook || G.pendingDiscard || G.pendingSearch || G.pendingCounter || G.pendingModeChoice || G.pendingGravePick || G.pendingProliferate || G.pendingMillPick) {
    G.beginPaused = 'rad';
  }
}

function playNewGame(youCards, aiCards, opts) {
  opts = opts || {};
  const commander = opts.mode === 'commander';
  const life = commander ? 40 : 20;
  const G = {
    turn: 1, active: 'you', step: 'mulligan', winner: null, mode: commander ? 'commander' : 'regular',
    players: { you: playNewPlayer('You', youCards, life), ai: playNewPlayer('Practice AI', aiCards, life) },
    log: [], seq: 1, mulliganUsed: false, pendingCombat: null, pendingLook: null,
    /* v66: the stack and the turn-structure pause/resume flags. */
    stack: [], pendingStackTarget: null, beginPaused: null, aiStage: null, aiEndPaused: false,
    /* v68: queued event-trigger records + the pending-discard pause. */
    evQueue: [], pendingDiscard: null,
    /* v69 pauses: a library search awaiting the human's pick, a
       counterspell window on an AI spell, a modal ETB awaiting
       its mode choice. */
    pendingSearch: null, pendingCounter: null, pendingModeChoice: null,
    /* v72: "exile … until this leaves" links (the exiled card +
       the source permanent holding it), and the graveyard pick
       an ETB reanimation trigger pauses on for the human. */
    linkedExiles: [], pendingGravePick: null,
    /* v73: a proliferate waiting on the human's choice of what
       gets another counter, and The Wise Mothman's mill trigger
       waiting on the human's picks of which creatures get the
       +1/+1 counters the mill earned. */
    pendingProliferate: null, pendingMillPick: null,
    /* v75: Adventure cards waiting in exile — { who, card }
       entries; the card itself sits in that player's exile. */
    adventures: []
  };
  if (commander) {
    if (opts.youCommander) G.players.you.commandZone = opts.youCommander;
    if (opts.aiCommander) G.players.ai.commandZone = opts.aiCommander;
  }
  if (opts.shuffle !== false) { playShuffleArr(G.players.you.library); playShuffleArr(G.players.ai.library); }
  playDraw(G, 'you', 7);
  playDraw(G, 'ai', 7);
  if (commander) {
    playLog(G, 'Commander game started — 40 life each. ' +
      (G.players.you.commandZone ? 'Your commander ' + G.players.you.commandZone.name + ' waits in your command zone; cast it from there any time you could cast it, and it returns there when it dies (costing {2} more each time). ' : '') +
      '21 combat damage from one commander loses the game. You go first, so no draw on your first turn. Keep your hand or take the one free mulligan to 6.');
  } else {
    playLog(G, 'Game started — 20 life each. You go first, so no draw on your first turn (like a real game). Keep your hand or take the one free mulligan to 6.');
  }
  return G;
}

function playMulligan(G) {
  if (G.step !== 'mulligan' || G.mulliganUsed) return false;
  const P = G.players.you;
  P.library = P.library.concat(P.hand);
  P.hand = [];
  playShuffleArr(P.library);
  G.mulliganUsed = true;
  playDraw(G, 'you', 6);
  G.step = 'main1';
  playLog(G, 'You took the free mulligan and drew 6. Your turn — main phase.');
  return true;
}

function playKeepHand(G) {
  if (G.step !== 'mulligan') return;
  G.step = 'main1';
  playLog(G, 'You keep your hand. Your turn — main phase.');
}

/* The beginning phase, in its real order: untap step (nothing
   can be played, no triggers), upkeep step (upkeep triggers fire
   here, BEFORE the draw), draw step (playDrawStep). For the AI
   this always runs straight through — its targets are chosen by
   the AI heuristic. For the human it can pause on an upkeep
   trigger's target or a look: G.beginPaused then says which stage
   playContinueBeginTurn should run once the stack settles. */
function playStartTurn(G, who) {
  const P = G.players[who];
  G.active = who;
  playLog(G, '— Turn ' + G.turn + ': ' + P.name + ' —');
  G.step = 'untap';
  P.battlefield.forEach(pm => { pm.tapped = false; pm.sick = false; });
  P.landsPlayed = 0;
  playLog(G, 'Beginning phase · untap step — ' + P.name + ' ' + playVerb(who, 'untap', 'untaps') + ' everything.');
  /* v72: "as long as it's your turn" statics flip with the turn */
  playRefreshStatics(G);
  G.step = 'upkeep';
  playLog(G, 'Upkeep step.');
  playFireStepTriggers(G, 'upkeep');
  if (G.pendingStackTarget || G.pendingLook || G.pendingDiscard || G.pendingSearch || G.pendingCounter || G.pendingModeChoice || G.pendingProliferate || G.pendingMillPick) { G.beginPaused = 'draw'; return; }
  playDrawStep(G, who);
}

function playNewPerm(G, card) {
  return {
    id: G.seq++, card: card, tapped: false, sick: true, damage: 0, pumpP: 0, pumpT: 0, attacking: false,
    counters: 0, equipP: 0, equipT: 0, attachedTo: null, isCommander: false,
    /* v67: damage marked from deathtouch sources (any amount of it
       is lethal), the keywords/protection an attached Equipment
       currently grants (playRefreshEquip keeps these current), and
       a once-per-damage-state flag so an indestructible creature's
       survival is logged once, not on every state check. */
    dtDamage: 0, grantedKw: [], grantedProt: [], indestructibleNoted: false,
    /* v68: -1/-1 counters (they persist through cleanup, unlike
       pumps; a creature whose toughness drops to 0 dies in the
       sweep, and +1/+1 and -1/-1 counters annihilate only in the
       loose sense that both subtract here — the engine tracks them
       in separate fields). */
    minusCounters: 0,
    /* v70: once-per-turn activated-ability stamps, by ability
       index -> turn stamp (see playParseActivatedAbilities). */
    abUsed: null,
    /* v72: the static P/T bonus and keyword grants this
       permanent currently receives from continuous effects
       (playRefreshStatics recomputes them from the live board;
       they are never stored anywhere else). */
    staticP: 0, staticT: 0, staticKw: [], staticProt: [],
    /* v74: a planeswalker's loyalty counters (playEnterPermanent
       sets them from the printed loyalty; damage and −N costs
       remove them, +N abilities add them; the death sweep sends
       a walker at 0 to the graveyard). Null on anything that is
       not a walker. attachedToPlayer is the aura host for an
       "Enchant player" aura (its attachedTo stays null — there
       is no host permanent). */
    loyalty: null, attachedToPlayer: null,
    /* v75: a Saga's lore counters, its final chapter number,
       and the highest chapter that has RESOLVED (the state-
       based sacrifice in playSweepDeaths reads it); a crewed
       Vehicle's true card rides on baseCard while pm.card is
       the derived creature copy. */
    lore: null, sagaMax: 0, sagaResolved: 0,
    crewed: false, baseCard: null,
    /* v76: the layered base P/T values (see playEffPower):
       cdaP/cdaT — a characteristic-defining "power and toughness
       are each equal to …" value, recomputed by
       playRefreshStatics; baseSetP/baseSetT — a continuous
       base-P/T SETTING from a static ability (Kudo and kin),
       also recomputed there; equipBaseP/equipBaseT — a base-P/T
       setting from an attached Equipment or Aura (Wrecking Ball
       Arm, Darksteel Mutation), recomputed by playRefreshEquip.
       chosenType — the creature type a "choose a creature type"
       land picked as it entered (Unclaimed Territory and kin);
       its restricted mana reads it. */
    cdaP: null, cdaT: null, baseSetP: null, baseSetT: null,
    equipBaseP: null, equipBaseT: null, chosenType: null
  };
}

/* v73: pm.baseP / pm.baseT are a base-power/toughness SETTING
   (Biomass Mutation) — while set they replace the printed
   numbers, and pumps / equipment / statics / counters still
   apply on top, as the rules have it. Cleared at cleanup.
   v76: the full layer stack the game now applies, in the
   order the rules apply them — a characteristic-defining
   value (layer 7a: "power and toughness are each equal to …")
   at the bottom, then base-P/T SETTINGS (layer 7b), then the
   +/- modifiers and counters (7c/7d) on top. Three setting
   slots compete in 7b; with no timestamps tracked, the game
   applies them in this fixed order (a stated approximation):
   an until-end-of-turn effect (pm.baseP, resolved last in
   real time) over a static setting (pm.baseSetP) over an
   attachment setting (pm.equipBaseP) over the CDA value over
   the printed numbers. */
function playBasePower(pm) {
  if (pm.baseP != null) return pm.baseP;
  if (pm.baseSetP != null) return pm.baseSetP;
  if (pm.equipBaseP != null) return pm.equipBaseP;
  if (pm.cdaP != null) return pm.cdaP;
  return pm.card.power || 0;
}
function playBaseToughness(pm) {
  if (pm.baseT != null) return pm.baseT;
  if (pm.baseSetT != null) return pm.baseSetT;
  if (pm.equipBaseT != null) return pm.equipBaseT;
  if (pm.cdaT != null) return pm.cdaT;
  return pm.card.toughness || 0;
}
function playEffPower(pm) { return playBasePower(pm) + (pm.pumpP || 0) + (pm.equipP || 0) + (pm.staticP || 0) + (pm.counters || 0) - (pm.minusCounters || 0); }
function playEffToughness(pm) { return playBaseToughness(pm) + (pm.pumpT || 0) + (pm.equipT || 0) + (pm.staticT || 0) + (pm.counters || 0) - (pm.minusCounters || 0); }

/* Recompute every creature's equipment bonus from the current
   attachments. Called whenever an attachment changes or a permanent
   leaves, so playEffPower/playEffToughness stay simple lookups. */
function playRefreshEquip(G) {
  ['you', 'ai'].forEach(who => {
    const P = G.players[who];
    P.battlefield.forEach(pm => {
      if (!pm.card.isCreature) return;
      let p = 0, t = 0;
      let ebP = null, ebT = null;
      const gk = [], gp = [];
      P.battlefield.forEach(eq => {
        if (eq.attachedTo === pm.id) {
          if (eq.card.isAura) {
            /* v74: an attached AURA's grants ride this same
               recompute — its "Enchanted creature gets +N/+M"
               bonus and "Enchanted creature has …" keywords
               (parsed at normalise into auraBonus / auraGrants)
               apply exactly while it stays attached. */
            const ab = eq.card.auraBonus;
            if (ab) { p += ab.p || 0; t += ab.t || 0; }
            const agr = eq.card.auraGrants;
            if (agr) {
              /* v76: a scaling aura grant re-takes its count
                 against the host (Strong Back counts the
                 host's own attachments). */
              if (agr.scale) { const n = playCountOf(G, who, agr.scale.count, pm); p += agr.scale.p * n; t += agr.scale.t * n; }
              /* v76: an aura's base-P/T setting on its host. */
              if (agr.baseSet) { ebP = agr.baseSet.p; ebT = agr.baseSet.t; }
              (agr.keywords || []).forEach(k => { if (gk.indexOf(k) < 0) gk.push(k); });
              (agr.protection || []).forEach(q => { if (gp.indexOf(q) < 0) gp.push(q); });
            }
            return;
          }
          const b = playParseEquipBonus(eq.card);
          /* v76: a scaling equip bonus re-takes its count
             (the count's "you" is the Equipment's controller;
             a counters-on-source count reads the Equipment
             itself). */
          if (b) { const n = b.count ? playCountOf(G, who, b.count, eq) : 1; p += b.p * n; t += b.t * n; }
          /* v76: an Equipment's base-P/T setting on its host. */
          const ebs = playParseEquipBaseSet(eq.card);
          if (ebs) { ebP = ebs.p; ebT = ebs.t; }
          /* v67: keyword grants from attached Equipment ride the
             same recompute, so they appear and disappear with the
             attachment itself. */
          const gr = eq.card.equipGrants;
          if (gr) {
            (gr.keywords || []).forEach(k => { if (gk.indexOf(k) < 0) gk.push(k); });
            (gr.protection || []).forEach(q => { if (gp.indexOf(q) < 0) gp.push(q); });
          }
        }
      });
      pm.equipP = p; pm.equipT = t;
      /* v76: the base-P/T setting an attachment carries, if
         any (null when no attached card sets a base). */
      pm.equipBaseP = ebP; pm.equipBaseT = ebT;
      pm.grantedKw = gk; pm.grantedProt = gp;
    });
  });
  /* v72: statics ride the same refresh points — every caller
     that keeps equipment bonuses current now keeps anthems,
     group grants and conditional buffs current too. */
  playRefreshStatics(G);
}

/* The one way a permanent leaves the battlefield. Attachments fall
   off (equipment stays behind, unattached); a commander goes back
   to the command zone instead of the graveyard/exile — the simple
   Phase 1.5 rule: it always returns on death, and bounce/exile
   effects are not auto-run anyway, so nothing else reaches here
   for a commander. */
function playRemovePerm(G, who, pm, dest) {
  const P = G.players[who];
  /* v68: leaving is an event. Watchers are captured BEFORE the
     permanent goes (a dies watcher still sees its own death and
     its neighbours'); during a death sweep the caller snapshots
     the watchers once for the whole batch (G._sweepWatchers), so
     simultaneous deaths all see each other. Records queue only —
     they process at the sweep's end. A commander returning to the
     command zone LEAVES the battlefield but does not DIE (the
     real rule), so it collects leaves records only. */
  if (pm.card.isCreature) {
    const watchers = G._sweepWatchers || playEventWatchers(G);
    /* v73: the event carries the permanent's last known power
       — a dies trigger can scale with it ("a number of rad
       counters equal to its power", Feral Ghoul) and the power
       is gone once the permanent has left. */
    const lastPower = playEffPower(pm);
    playQueueEventItems(G, playCollectEventItems(G, { type: 'leaves', who: who, pm: pm, card: pm.card, power: lastPower }, watchers));
    if (dest === 'graveyard' && !pm.isCommander) {
      playQueueEventItems(G, playCollectEventItems(G, { type: 'dies', who: who, pm: pm, card: pm.card, power: lastPower }, watchers));
    }
  }
  /* v74: AURAS attached to the departing permanent fall off to
     the graveyard (an aura with nothing to enchant cannot stay
     on the battlefield) — Equipment, by contrast, just detaches
     and stays. The fallen auras are collected BEFORE the detach
     sweep below erases the attachment information. */
  const fallenAuras = P.battlefield.filter(x => x.attachedTo === pm.id && x.card.isAura);
  P.battlefield.forEach(x => { if (x.attachedTo === pm.id) x.attachedTo = null; });
  pm.attachedTo = null;
  /* v75: a crewed Vehicle that leaves the battlefield stops
     being a creature the moment it goes — the zone it lands in
     receives the TRUE card (the leaves/dies records above were
     collected against the crewed creature first, which is what
     the rules say those triggers see). */
  if (pm.crewed && pm.baseCard) { pm.card = pm.baseCard; pm.baseCard = null; pm.crewed = false; }
  P.battlefield = P.battlefield.filter(x => x !== pm);
  if (pm.isCommander) {
    P.commandZone = pm.card;
    P.commanderPermId = null;
    playLog(G, pm.card.name + ' returned to the command zone instead (commander tax is now +{' + (2 * P.commanderCasts) + '} generic).');
  } else if (pm.card.isToken) {
    /* v68: a token that leaves the battlefield ceases to exist —
       it fires its dies/leaves triggers (collected above) and
       never reaches a graveyard or exile. */
  } else if (dest === 'exile') {
    P.exile.push(pm.wholeCard || pm.card); /* v70: a split face leaves as the whole card */
  } else if (dest === 'hand') {
    /* v69: bounce. Commanders and tokens never reach this branch —
       the commander rule above already sent a commander to the
       command zone (the v61 rule fires on ANY departure from the
       battlefield, death, exile and bounce alike, so no extension
       was needed), and tokens ceased to exist above. */
    P.hand.push(pm.wholeCard || pm.card); /* v70: whole split card, as above */
  } else {
    P.graveyard.push(pm.wholeCard || pm.card); /* v70: whole split card, as above */
  }
  /* v74: the fallen auras go to the graveyard now that their
     host has fully left (each removal is its own departure —
     leaves triggers on the aura itself still fire inside
     playRemovePerm if it is a creature, which an aura normally
     is not). */
  fallenAuras.forEach(aura => {
    if (P.battlefield.indexOf(aura) < 0) return;
    playLog(G, aura.card.name + ' fell off ' + pm.card.name + ' — an aura with nothing to enchant goes to the graveyard.');
    playRemovePerm(G, who, aura, 'graveyard');
  });
  playRefreshEquip(G);
  /* v72: a permanent holding cards in exile under an "exile …
     until this leaves" link (the Banisher Priest class)
     releases them the moment it leaves the battlefield, by any
     route — they return under their owners' control and their
     own enters-the-battlefield triggers fire as normal. The
     return is immediate (the real rules make it a leaves
     trigger; nothing in this engine could respond to it, and
     the simplification is stated in "How it plays"). */
  if (G.linkedExiles && G.linkedExiles.length) {
    const rel = G.linkedExiles.filter(le => le.sourcePermId === pm.id);
    if (rel.length) {
      G.linkedExiles = G.linkedExiles.filter(le => le.sourcePermId !== pm.id);
      rel.forEach(le => {
        playLog(G, pm.card.name + ' left the battlefield — ' + le.card.name + ' returns from exile.');
        playEnterPermanent(G, le.owner, le.card, null);
      });
    }
  }
}

/* ---- v65: payment with nonland mana sources ----
   Every untapped permanent of P's that can be tapped for mana
   right now, as { pm, options }: lands through their producedMana
   (one mana of one listed colour, as always), nonlands through
   their parsed "{T}: Add …" abilities — which may yield several
   mana at once (Sol Ring's {C}{C}), a mana of any colour, or
   coloured mana at the price of damage to the controller
   (talismans). A creature with a mana ability that entered this
   turn is summoning sick and cannot tap yet (a mana dork); a
   non-creature artifact like Sol Ring can — that distinction is
   the v60 live failure this fixes. Lands are tapped freely as
   before, creature lands included (the engine has never made a
   land wait). */
function playManaSources(P, ctx) {
  const sources = [];
  const G = ctx && ctx.G, who = ctx && ctx.who;
  const foeKey = who === 'you' ? 'ai' : 'you';
  P.battlefield.forEach(pm => {
    if (pm.tapped) return;
    if (pm.card.isLand) {
      const lm = pm.card.landMana;
      if (lm && lm.options && lm.options.length) {
        /* v76: the parsed land-mana options. Context pools
           (commander identity / Exotic Orchard) resolve here;
           board-checkable "activate only if" conditions filter
           options out; the chosen type rides each option copy
           (the shared card-level option objects are never
           mutated). Without a game context the pools read as
           any-colour — the permissive reading headless callers
           have always assumed. */
        const chosenType = playLandChosenType(G, who, pm);
        const opts = [];
        lm.options.forEach(opt => {
          if (opt.cond) {
            if (opt.cond.minLands && P.battlefield.filter(x => x.card.isLand).length < opt.cond.minLands) return;
            if (opt.cond.controlFilter && !P.battlefield.some(x => playCountFilterMatches(opt.cond.controlFilter, pm, x))) return;
          }
          const o = Object.assign({}, opt);
          /* A colour POOL of 2–4 colours becomes one option per
             colour (the planner's option = one tap choice, so
             this models the choice exactly); 5 colours is the
             any-colour option; 1 colour is a plain mana option. */
          let poolCols = null;
          if (o.commanderOnly) {
            const cz = P.commandZone;
            const ident = cz && cz.colorIdentity && cz.colorIdentity.length ? cz.colorIdentity : null;
            delete o.commanderOnly;
            if (ident) poolCols = ident.slice();
            else {
              o.anyColor = true;
              if (!o.note) o.note = 'This mana can be any colour of your commander’s colour identity — no commander is known here, so any colour was allowed.';
            }
          } else if (o.orchard) {
            const foe = G && G.players[foeKey];
            const cols = [];
            if (foe) foe.battlefield.forEach(fpm => {
              if (!fpm.card.isLand) return;
              (fpm.card.producedMana || []).forEach(c => { if (c !== 'C' && cols.indexOf(c) < 0) cols.push(c); });
            });
            delete o.orchard;
            if (cols.length) poolCols = cols; else o.anyColor = true;
          } else if (o.orchardSelf) {
            const cols = [];
            P.battlefield.forEach(lpm => {
              if (!lpm.card.isLand || lpm === pm) return;
              (lpm.card.producedMana || []).forEach(c => { if (c !== 'C' && cols.indexOf(c) < 0) cols.push(c); });
            });
            delete o.orchardSelf;
            if (cols.length) poolCols = cols; else o.anyColor = true;
          }
          if (chosenType) o.chosenType = chosenType;
          if (poolCols) {
            if (poolCols.length >= 5) { o.anyColor = true; opts.push(o); }
            else poolCols.forEach(c => { const oc = Object.assign({}, o); oc.mana = [c]; opts.push(oc); });
          } else {
            opts.push(o);
          }
        });
        if (opts.length) sources.push({ pm: pm, options: opts });
        return;
      }
      const cols = (pm.card.producedMana && pm.card.producedMana.length) ? pm.card.producedMana : ['C'];
      sources.push({ pm: pm, options: cols.map(c => ({ mana: [c], damage: 0 })) });
    } else if (pm.card.manaAbility && pm.card.manaAbility.length) {
      if (pm.card.isCreature && pm.sick && !playHasKw(pm, 'haste')) return; // summoning-sick mana dork (haste taps through it, v67)
      sources.push({ pm: pm, options: pm.card.manaAbility });
    }
  });
  return sources;
}

/* v76: when a land whose mana depends on a CHOSEN creature
   type enters, the game picks the controller's most common
   creature subtype and LOGS the pick (changing it isn't
   offered; "How it plays" says so). Called from both entry
   paths: playEnterPermanent and playPlayLand. */
function playChooseLandTypeOnEnter(G, who, pm) {
  const card = pm && pm.card;
  if (!card || !card.isLand || !card.landMana) return;
  if (!card.landMana.options.some(o => o.chosenType)) return;
  pm.chosenType = playPickChosenType(G, who);
  if (pm.chosenType) playLog(G, card.name + ' entered — the game chose ' + pm.chosenType + ' as its creature type (the most common type among ' + G.players[who].name + '’s cards).');
}

/* v76: the creature type a "choose a creature type" land is
   set to. Chosen when the land enters (playChooseLandTypeOnEnter
   logs the pick); this is the lazy fallback for a permanent
   that arrived some other way — the same pick, memoised on
   the permanent, no log line. */
function playLandChosenType(G, who, pm) {
  if (!pm || !pm.card || !pm.card.landMana) return null;
  const needs = pm.card.landMana.options.some(o => o.chosenType || (o.restrict && (o.restrict.kind === 'chosenType' || o.restrict.kind === 'abilityChosenType')));
  if (!needs) return null;
  if (pm.chosenType) return pm.chosenType;
  if (!G || !who || !G.players[who]) return null;
  pm.chosenType = playPickChosenType(G, who);
  return pm.chosenType;
}

/* v76: the game's pick for a chosen-type land: the creature
   subtype appearing on the most of the controller's cards
   (library + hand + battlefield + graveyard, one count per
   card per subtype). Deterministic (alphabetical tiebreak) so
   tests and replays agree. */
function playPickChosenType(G, who) {
  const P = G.players[who];
  const counts = {};
  const tally = c => {
    if (!c) return;
    const tl = String(c.typeLine || '');
    const dash = tl.indexOf('—');
    if (dash < 0) return;
    const subs = tl.slice(dash + 1).toLowerCase().split(/[^a-z]+/).filter(Boolean);
    const seen = {};
    subs.forEach(s2 => { if (!seen[s2]) { seen[s2] = 1; counts[s2] = (counts[s2] || 0) + 1; } });
  };
  P.library.forEach(tally); P.hand.forEach(tally);
  P.battlefield.forEach(pm => tally(pm.card));
  P.graveyard.forEach(tally);
  let best = null, bestN = -1;
  Object.keys(counts).sort().forEach(k => { if (counts[k] > bestN) { bestN = counts[k]; best = k; } });
  return best;
}

/* Work out how P could pay `cost`, or return null. The plan is
   { taps: [{pm, option}], damage } — PURE: it taps nothing and
   deals no damage; playPayCost performs it. Coloured pips are
   settled first, preferring the least flexible source that can
   pay each (an exact-colour single mana before a multi-mana
   producer before an any-colour source; damage-free before
   damaging), so coloured mana is kept for coloured costs and
   colourless producers are spent first where legal. Leftover
   mana from multi-mana producers, then the generic phase's picks
   (damage-free, biggest and colourless producers first, any-
   colour last), pay the generic part. Note a real Magic rule the
   planner honours: "any color" mana is coloured mana — it can
   never pay a {C} pip, which needs true colourless. */
function playPlanPayment(P, cost, ctx) {
  ctx = ctx || {};
  const sources = playManaSources(P, ctx);
  const used = new Array(sources.length).fill(false);
  const taps = [];
  const pool = []; // mana units already produced by chosen taps ('*' = any colour, WUBRG only)
  let flexGeneric = 0; // v70: generic owed by {2/X} pips settled the generic way (see payPip)
  function unitsOf(opt) { return opt.anyColor ? ['*'] : opt.mana.slice(); }
  /* v76: a restricted option can only be spent on a payment
     its restriction names. ctx.payFor says what is being
     bought ({ kind: 'spell'|'ability'|'other', card,
     commander }); ctx.ignoreRestrict lifts the rule (the UI
     uses it to tell "not enough mana" apart from "your mana
     can't legally pay for this"). No payFor = legacy call =
     restrictions don't bite, exactly as pre-v76. */
  function optLegal(opt) {
    if (!opt.restrict || ctx.ignoreRestrict) return true;
    return playRestrictLegal(opt.restrict, ctx.payFor, opt.chosenType);
  }
  function flexScore(opt, opts) {
    if (opt.anyColor) return 90 + (opt.damage ? 100 : 0);
    let score = opt.mana.length; // fewer units wasted = sooner
    if (opt.mana.length === 1 && opts.indexOf(opt.mana[0]) >= 0) score = 0; // exact single
    if (opt.damage) score += 100;
    return score;
  }
  function payPip(i) {
    if (i >= cost.pips.length) return true;
    const opts = cost.pips[i];
    for (let k = 0; k < opts.length; k++) { // a unit already in the pool first
      const ix = pool.indexOf(opts[k]);
      if (ix >= 0) { pool.splice(ix, 1); if (payPip(i + 1)) return true; pool.push(opts[k]); }
    }
    if (opts.some(c => 'WUBRG'.indexOf(c) >= 0)) {
      const ix = pool.indexOf('*');
      if (ix >= 0) { pool.splice(ix, 1); if (payPip(i + 1)) return true; pool.push('*'); }
    }
    const cands = [];
    sources.forEach((s, si) => {
      if (used[si]) return;
      s.options.forEach(opt => {
        if (!optLegal(opt)) return; /* v76: restricted mana can't pay for this */
        const canPay = unitsOf(opt).some(u => opts.indexOf(u) >= 0) ||
          (opt.anyColor && opts.some(c => 'WUBRG'.indexOf(c) >= 0));
        if (canPay) cands.push({ si: si, opt: opt, score: flexScore(opt, opts) });
      });
    });
    cands.sort((a, b) => a.score - b.score);
    for (let ci = 0; ci < cands.length; ci++) {
      const cand = cands[ci];
      if (used[cand.si]) continue;
      used[cand.si] = true;
      taps.push({ pm: sources[cand.si].pm, option: cand.opt });
      const units = unitsOf(cand.opt);
      units.forEach(u => pool.push(u));
      let consumed = null;
      for (let k = 0; k < opts.length && consumed === null; k++) {
        const ix = pool.indexOf(opts[k]);
        if (ix >= 0) consumed = pool.splice(ix, 1)[0];
      }
      if (consumed === null && opts.some(c => 'WUBRG'.indexOf(c) >= 0)) {
        const ix = pool.indexOf('*');
        if (ix >= 0) consumed = pool.splice(ix, 1)[0];
      }
      if (consumed !== null && payPip(i + 1)) return true;
      if (consumed !== null) pool.push(consumed);
      units.forEach(u => { const ix = pool.indexOf(u); if (ix >= 0) pool.splice(ix, 1); });
      taps.pop();
      used[cand.si] = false;
    }
    /* v70: a {2/X} pip can instead be settled with generic mana —
       record the debt and let the generic phase below pay it
       (backtracking restores the debt, like the pool above). */
    const alt = opts.find(o => /^#\d+$/.test(o));
    if (alt) {
      const n = parseInt(alt.slice(1), 10);
      flexGeneric += n;
      if (payPip(i + 1)) return true;
      flexGeneric -= n;
    }
    return false;
  }
  if (!payPip(0)) return null;
  let genericLeft = (cost.generic || 0) + flexGeneric - pool.length;
  if (genericLeft > 0) {
    function genericScore(opt) {
      const units = opt.anyColor ? ['*'] : opt.mana;
      return (opt.damage ? 1000 : 0) + (opt.anyColor ? 40 : 0) - units.length * 10 -
        (units.every(u => u === 'C') ? 5 : 0);
    }
    const rest = [];
    sources.forEach((s, si) => { if (!used[si]) rest.push(si); });
    rest.sort((a, b) => {
      const ga = Math.min.apply(null, sources[a].options.map(genericScore));
      const gb = Math.min.apply(null, sources[b].options.map(genericScore));
      return ga - gb;
    });
    for (let ri = 0; ri < rest.length && genericLeft > 0; ri++) {
      const s = sources[rest[ri]];
      let best = null;
      s.options.forEach(opt => { if (!optLegal(opt)) return; if (!best || genericScore(opt) < genericScore(best)) best = opt; });
      if (!best) continue;
      used[rest[ri]] = true;
      taps.push({ pm: s.pm, option: best });
      genericLeft -= best.anyColor ? 1 : best.mana.length;
    }
  }
  if (genericLeft > 0) return null;
  let damage = 0;
  const notes = [];
  taps.forEach(t => {
    damage += (t.option.damage || 0);
    /* v76: an unmodelled rider on a tapped source is surfaced,
       never silently dropped — playPayCost logs these. */
    if (t.option.note) {
      const line = t.pm.card.name + ': ' + t.option.note;
      if (notes.indexOf(line) < 0) notes.push(line);
    }
  });
  return { taps: taps, damage: damage, notes: notes };
}

/* Can P pay `cost` right now? Returns the permanents that would
   be tapped, or null. Pure affordability check (the UI and the AI
   use it to decide what is castable) — nothing is tapped. */
function playTryPay(P, cost, ctx) {
  const plan = playPlanPayment(P, cost, ctx);
  return plan ? plan.taps.map(t => t.pm) : null;
}

/* Perform a payment for real: tap the planned sources, apply any
   damage the chosen mana abilities deal their controller, and
   describe the taps for the log (nonland sources are named —
   damage is never silent). Returns { taps, desc, damage } or
   null when the cost cannot be paid. */
function playPayCost(G, who, cost, ctx) {
  const P = G.players[who];
  ctx = ctx || {};
  if (!ctx.G) ctx = Object.assign({}, ctx, { G: G, who: who });
  const plan = playPlanPayment(P, cost, ctx);
  if (!plan) return null;
  plan.taps.forEach(t => { t.pm.tapped = true; });
  const rockNames = plan.taps.filter(t => !t.pm.card.isLand).map(t => t.pm.card.name);
  const landCount = plan.taps.length - rockNames.length;
  let desc = '';
  if (plan.taps.length) {
    const parts = [];
    if (landCount) parts.push(landCount + ' land' + (landCount > 1 ? 's' : ''));
    rockNames.forEach(n => parts.push(n));
    desc = ' (tapped ' + parts.join(' and ') + ')';
  }
  if (plan.damage > 0) {
    P.life -= plan.damage;
    const srcNames = plan.taps.filter(t => (t.option.damage || 0) > 0).map(t => t.pm.card.name);
    playLog(G, srcNames.join(' and ') + ' dealt ' + plan.damage + ' damage to ' + P.name + ' for its coloured mana (' + P.life + ' life left).');
    playRefreshStatics(G); /* v76: life-total counts (Serra Avatar) track payment damage too */
  }
  /* v76: riders the engine could not model on mana that was
     actually spent are logged, once per distinct note — the
     honest behaviour for an unmodelled restriction/rider: the
     mana flows, the text is flagged for the player to check. */
  (plan.notes || []).forEach(n => playLog(G, 'Mana note — part of this mana’s text is not auto-run; check it by hand. ' + n));
  return { taps: plan.taps.map(t => t.pm), desc: desc, damage: plan.damage };
}

function playPlayLand(G, who, handIdx, faceIdx) {
  const P = G.players[who];
  const card = P.hand[handIdx];
  if (!card) return { ok: false, reason: 'No card there.' };
  /* v74: a modal double-faced card may be played as its LAND
     face (faceIdx — the caller's choice; the human picks in the
     face chooser). The permanent IS the land face; the physical
     card rides along as pm.wholeCard, as with split cards. With
     no face chosen, a front-face land plays as itself (the only
     case the AI / headless path can reach). */
  let landCard = card, whole = null;
  if (card.isMdfc && card.faces && card.faces.length) {
    if (typeof faceIdx === 'number' && card.faces[faceIdx]) { landCard = card.faces[faceIdx]; whole = card; }
    else if (!card.isLand) {
      const lf = card.faces.findIndex(f => f.isLand);
      if (lf >= 0) { landCard = card.faces[lf]; whole = card; }
    }
  }
  if (!landCard.isLand) return { ok: false, reason: 'That is not a land.' };
  if (P.landsPlayed >= 1) return { ok: false, reason: 'Already played a land this turn.' };
  /* v65: enters-tapped is evaluated BEFORE the land joins the
     battlefield, so "other lands" conditions count exactly. */
  const et = playEvalEntersTapped(G, who, landCard);
  P.hand.splice(handIdx, 1);
  const pm = playNewPerm(G, landCard);
  if (whole) pm.wholeCard = whole;
  if (et.tapped) pm.tapped = true;
  P.battlefield.push(pm);
  P.landsPlayed++;
  playChooseLandTypeOnEnter(G, who, pm); /* v76: a chosen-type land gets its type as it is played */
  playLog(G, P.name + ' played ' + landCard.name + (whole ? ' (the land face of ' + card.name + ' — the other face does not happen)' : '') + (et.tapped ? ' (it entered tapped, as printed)' : '') + '.');
  if (et.note) playLog(G, et.note);
  /* v68: landfall — a land entering fires the enters watchers
     (landfall is the same event family with a land subject);
     they go on the stack and resolve before play continues. */
  playFireEventItems(G, playCollectEventItems(G, { type: 'enters', who: who, pm: pm, card: landCard }, playEventWatchers(G)));
  playResolveStack(G);
  return { ok: true };
}

/* Put a permanent onto the battlefield and run its simple ETB
   effects. `target` is only used by a targeted ETB effect (damage /
   counters on a target creature); the caller has already collected
   it. A look/scry effect for the human pauses the game in
   G.pendingLook until he orders the cards; the AI just keeps the
   order. Returns the new permanent. */
function playEnterPermanent(G, who, card, target, xValue) {
  const P = G.players[who];
  const pm = playNewPerm(G, card);
  P.battlefield.push(pm);
  /* v76: a land whose mana depends on a CHOSEN creature type
     gets its type chosen as it enters (shared with the
     play-a-land path, which builds its permanent itself). */
  playChooseLandTypeOnEnter(G, who, pm);
  /* v74: a planeswalker enters with loyalty counters equal to
     its printed loyalty — that number IS its health: combat
     and spell damage remove them, and at 0 the walker dies
     (playSweepDeaths). */
  if (card.isPlaneswalker) {
    pm.loyalty = card.loyalty != null ? card.loyalty : 0;
    playLog(G, card.name + ' entered with ' + pm.loyalty + ' loyalty counters.');
  }
  /* v75: a Saga enters with ONE lore counter (a replacement
     effect — the counter is simply there, like entering with
     +1/+1 counters); chapter I is queued at the END of this
     function, after its own ETB if it has one. */
  if (card.isSaga && card.saga) {
    pm.lore = 1;
    pm.sagaMax = card.saga.maxChapter;
    playLog(G, card.name + ' enters with a lore counter — chapter I begins.');
  }
  /* v68: other permanents' enters watchers see this entry. The
     records queue only (matched against the battlefield as it now
     stands, the new permanent included — it still never matches
     its own entry); they process at the resolver's closing sweep,
     so this permanent's own ETB resolves first. */
  playQueueEventItems(G, playCollectEventItems(G, { type: 'enters', who: who, pm: pm, card: card }, playEventWatchers(G)));
  const etb = playParseEtb(card);
  /* "Enters with N +1/+1 counters" is not a trigger — it is a
     replacement effect, so it applies as the permanent enters,
     never touching the stack. */
  const triggerEffects = [];
  etb.forEach(e => {
    if (e.kind === 'counters-self') {
      /* v73: the X form — the count is the X chosen when this
         permanent was cast (0 when it arrived any other way). */
      if (e.xCount) {
        const xn = Math.max(0, xValue || 0);
        pm.counters += xn;
        playLog(G, card.name + ' entered with ' + xn + ' +1/+1 counter' + (xn === 1 ? '' : 's') + ' on it (X = ' + xn + ').');
        return;
      }
      /* v72: the conditional forms. A checkable condition is
         evaluated against the board as the permanent enters
         (itself included, as the rules have it); an uncheckable
         one enters WITHOUT the counters and says so — the
         counters are never silently granted. */
      if (e.condUnchecked) {
        playLog(G, card.name + '’s enters-with-counters condition is not one the game auto-checks — it entered without them; resolve the condition manually from the card text.');
      } else if (e.cond && !playEvalStaticCond(G, who, e.cond, pm)) {
        playLog(G, card.name + ' entered without its conditional +1/+1 counter' + (e.n > 1 ? 's' : '') + ' — the printed condition was not met.');
      } else {
        pm.counters += e.n;
        playLog(G, card.name + ' entered with ' + e.n + ' +1/+1 counter' + (e.n > 1 ? 's' : '') + ' on it.');
      }
    } else if (e.kind === 'counters' && e.target === 'self') {
      pm.counters += e.n;
      playLog(G, card.name + ' put ' + e.n + ' +1/+1 counter' + (e.n > 1 ? 's' : '') + ' on itself as it entered.');
    } else if ((e.kind === 'look' || e.kind === 'scry') && triggerEffects.some(x => x.kind === 'look' || x.kind === 'scry')) {
      /* a second look/scry in the same trigger stays folded into
         the first, as before */
    } else {
      triggerEffects.push(e);
    }
  });
  /* v66: the rest of the ETB trigger goes ON THE STACK as one
     trigger item (its effects resolve in card order when the
     stack drains — the caller drains). The target the caster
     chose before casting (the v61 flow) rides along on it. */
  if (triggerEffects.length) {
    const item = {
      kind: 'trigger', who: who, sourceName: card.name, sourceCard: card, sourcePermId: pm.id,
      label: card.name + '’s enter-the-battlefield trigger',
      effects: triggerEffects, target: target || null, partial: false
    };
    item.needsTarget = !item.target && item.effects.some(playEffectNeedsTarget);
    if (!G.stack) G.stack = [];
    G.stack.push(item);
    playLog(G, 'On the stack: ' + item.label + ' (' + triggerEffects.map(playDescribeEffect).join(', ') + ').');
  }
  /* v69: a modal enters-the-battlefield trigger goes on the stack
     as its own item carrying the modes — the controller picks the
     mode when it resolves (playResolveStack / playApplyModeChoice).
     This is the proper build of what v66 faked and v67 un-claimed. */
  const modalEtb = !triggerEffects.length ? playParseModalEtb(card) : null;
  if (modalEtb) {
    const item = {
      kind: 'trigger', who: who, sourceName: card.name, sourceCard: card, sourcePermId: pm.id,
      label: card.name + '’s enter-the-battlefield trigger (choose one)',
      effects: [], modalModes: modalEtb.modes, target: null, partial: false, needsTarget: false
    };
    if (!G.stack) G.stack = [];
    G.stack.push(item);
    playLog(G, 'On the stack: ' + item.label + ' — modes: ' + modalEtb.modes.map(m2 => '"' + m2.text + '"').join(' · ') + '.');
  }
  /* v73: a card whose entry is covered by the combined
     "enters or attacks" event trigger (The Wise Mothman) is
     NOT an un-run ETB — the event framework fires it from the
     enters record this function collects below, so the
     "not auto-run" note would be a lie. */
  const entersTriggerRuns = playParseEventTriggers(card).some(d => d.event === 'entersOrAttacks');
  if (!etb.length && !modalEtb && playHasEtbText(card) && !entersTriggerRuns) {
    playLog(G, card.name + ' has an enter-the-battlefield trigger the game does not auto-run — resolve it manually from the card text.');
  }
  /* v75: chapter I goes on the stack last — after the Saga's
     own ETB if it has one (the chapter IS the entry's main
     event on most Sagas). */
  if (card.isSaga && card.saga) playQueueChapter(G, who, pm, 1);
  playRefreshEquip(G);
  return pm;
}

/* target: null, or {kind:'player', player:'you'|'ai'}, or
   {kind:'perm', player:'you'|'ai', permId}. */
/* v73: the biggest X a player can pay for a card — the AI's
   pick and the human stepper's ceiling share this. X is
   searched downward from the number of mana sources on the
   battlefield (capped at 20) using the real payment planner
   against the reduced total cost. */
function playMaxX(G, who, card, costOverride) {
  const P = G.players[who];
  const base = costOverride || card.cost;
  if (!base || !base.x) return 0;
  let cap = 0;
  playManaSources(P).forEach(s => { cap += Math.max.apply(null, s.options.map(o => o.mana.length).concat([1])); });
  cap = Math.min(cap, 20);
  for (let x = cap; x > 0; x--) {
    const cost = { generic: (base.generic || 0) + x * base.x, pips: (base.pips || []).slice(), x: 0 };
    if (playPlanPayment(P, playReducedCost(G, who, card, cost), { G: G, who: who, payFor: { kind: 'spell', card: card } })) return x;
  }
  return 0;
}

function playAiChooseX(G, who, card) { return playMaxX(G, who, card); }

function playCast(G, who, handIdx, target, modeEffect, faceIdx, xValue) {
  const P = G.players[who];
  const card = P.hand[handIdx];
  if (!card) return { ok: false, reason: 'No card there.' };
  if (card.isLand && !card.isMdfc) return { ok: false, reason: 'Lands are played, not cast.' };
  /* v70: a SPLIT card is cast as ONE of its halves, at that
     half's own cost — the other half simply does not happen.
     faceIdx is the caster's choice (the human picks in the UI
     half-chooser); with no choice supplied — the AI / headless
     path — the first PAYABLE half is used, the same fallback
     modal spells use for an unchosen mode. Fuse (casting both
     halves together for their combined cost) is not modelled:
     that is what the old combined-cost behaviour accidentally
     charged, and it stays out. */
  let castCard = card;
  if ((card.isSplit || card.isMdfc || card.isAdventure) && card.faces && card.faces.length) {
    /* v74: a modal double-faced card casts exactly like a split
       card — ONE face at that face's own cost; the unchosen
       face does not exist for this casting. v75: an ADVENTURE
       card rides the same chooser — face 0 is the creature,
       face 1 the Adventure (or Omen) spell. */
    let fi = (typeof faceIdx === 'number' && card.faces[faceIdx]) ? faceIdx : -1;
    if (fi < 0) {
      fi = card.faces.findIndex(f => !!playPlanPayment(P, f.cost));
      if (fi < 0) fi = 0;
    }
    castCard = card.faces[fi];
  }
  /* v74: the land refusal judges the CHOSEN face — a land-front
     MDFC can still cast its spell back face, and a land face
     itself is never cast (it is played, via playPlayLand). */
  if (castCard.isLand) return { ok: false, reason: 'Lands are played, not cast.' };
  /* v69: a modal spell resolves the mode its caster CHOSE
     (modeEffect, from the UI chooser or the AI's first-resolvable
     rule). With no choice supplied — the headless/AI path — the
     engine falls back to the first resolvable mode; the human UI
     always supplies the choice, so a human's mode is never picked
     for them. A mode with no parsed effect arrives as
     { kind: 'manual' } and resolves as a manual note. */
  let effect = modeEffect || playParseEffect(castCard);
  let modeText = null;
  if (effect.kind === 'modal') {
    const pick = effect.modes.find(m2 => m2.effect);
    modeText = pick ? pick.text : effect.modes[0].text;
    effect = pick ? pick.effect : { kind: 'manual', text: modeText };
  }
  if (effect.kind === 'counter') {
    return { ok: false, reason: 'counter-window' };
  }
  const isPerm = castCard.isCreature || castCard.isArtifact || castCard.isEnchantment || castCard.isPlaneswalker;
  /* v74: an AURA with a parsed enchant spec is cast ONTO its
     host — the target is chosen at cast time, like any targeted
     spell, and validated now (type / control) and again at
     resolution (the host may be gone by then, in which case
     the aura goes to the graveyard, as the rules have it). An
     aura whose enchant line the parser does not claim casts
     the old way — face value, unattached, manual note. */
  const auraSpec = castCard.isAura ? castCard.auraTarget : null;
  const needsTarget = playSpellNeedsTarget(effect) ||
    (isPerm && !!playEtbTargetEffect(castCard)) || !!auraSpec;
  if (needsTarget && !target) return { ok: false, reason: 'needs-target' };
  if (auraSpec && target) {
    const host = playAuraHost(G, auraSpec, who, target);
    if (!host) return { ok: false, reason: castCard.name + ' needs ' + auraSpec.text.toLowerCase() + ' as its target.' };
    if (host.pm) {
      const legal = playTargetLegal(G, who, castCard, target.player, host.pm);
      if (!legal.ok) return { ok: false, reason: legal.reason };
    }
  }
  /* v73: an {X} cost — the caster picks X. The human's pick
     arrives as xValue (the UI stepper); the AI picks the
     biggest X it can pay; a headless call with no pick uses 0.
     X is added to the GENERIC part BEFORE reducers apply — the
     real order of operations: choose X, work out the total
     cost, then apply reductions to that total. */
  let xv = 0;
  const hasX = !!(castCard.cost && castCard.cost.x > 0);
  if (hasX) {
    xv = (typeof xValue === 'number') ? Math.max(0, Math.floor(xValue))
      : (who === 'ai' ? playAiChooseX(G, who, castCard) : 0);
  }
  const costWithX = hasX
    ? { generic: (castCard.cost.generic || 0) + xv * castCard.cost.x, pips: (castCard.cost.pips || []).slice(), x: 0 }
    : castCard.cost;
  /* v72: a cost reducer on the caster's battlefield lowers the
     GENERIC part of the cost (never a coloured pip); the
     reduction and its sources are logged, never silent. */
  const effCost = playReducedCost(G, who, castCard, costWithX);
  const pay = playPayCost(G, who, effCost, { payFor: { kind: 'spell', card: castCard } });
  if (!pay) return { ok: false, reason: 'Not enough mana to pay ' + (castCard.manaCost || 'its cost') + '.' };
  P.hand.splice(handIdx, 1);
  playLog(G, P.name + ' cast ' + castCard.name + (castCard !== card ? ' (one face of ' + card.name + ' — the other face does not happen)' : '') + (hasX ? ' with X = ' + xv : '') + pay.desc + '.');
  if (effCost.reducedBy) playLog(G, 'Its cost was reduced by {' + effCost.reducedBy + '} (' + effCost.reducedNames.join(', ') + ').');
  if (modeText) playLog(G, P.name + ' chose the mode: "' + modeText + '".');
  /* v66: the spell goes on the stack and resolves from there
     (immediately, when nothing else is pending). Its ETB trigger,
     if any, is pushed by playEnterPermanent during resolution and
     resolves on top of the stack, after the spell itself. */
  if (!G.stack) G.stack = [];
  const spellItem = {
    kind: 'spell', who: who, card: castCard, wholeCard: castCard !== card ? card : null, effect: effect, target: target || null,
    isPerm: isPerm, commander: false, label: castCard.name, modeText: modeText,
    /* v73: the chosen X rides the stack item into resolution —
       "enters with X counters" and every X-scaling effect read
       it from here. */
    xValue: xv,
    /* v75: this casting is the Adventure half of an Adventure
       card (its resolution sends the whole card to exile
       instead of the graveyard — see playResolveStackItem);
       an Omen half shuffles home instead. */
    adventure: !!(card.isAdventure && card.faces && castCard === card.faces[1] && !isPerm),
    omen: !!(card.isAdventure && card.isOmen)
  };
  /* v69: an AI spell carries the counterspell window flag — when
     it reaches the top of the stack, the human may be offered a
     chance to counter it (playResolveStack). */
  if (who === 'ai') spellItem.counterWindow = true;
  G.stack.push(spellItem);
  /* v68: "whenever you cast a spell" triggers go on the stack ON
     TOP of the spell, so they resolve before it — the real rule.
     The drain below handles both. v70: for a split cast, the
     event carries the FACE that was cast (its types are the
     spell's types). */
  playFireEventItems(G, playCollectEventItems(G, { type: 'cast', who: who, card: castCard }, playEventWatchers(G)));
  playResolveStack(G);
  return { ok: true, effect: effect };
}

function playApplyEffect(G, who, card, effect, target) {
  const P = G.players[who];
  if (effect.kind === 'gainlife') {
    /* v72: each-player / each-opponent gain fans out, as in
       the trigger resolver. */
    const foe = who === 'you' ? 'ai' : 'you';
    const gainers = effect.who === 'each' ? [who, foe] : (effect.who === 'opponent' ? [foe] : [who]);
    gainers.forEach(w => {
      playGainLife(G, w, effect.amount);
      playLog(G, G.players[w].name + ' gained ' + effect.amount + ' life (now ' + G.players[w].life + ').');
    });
    return;
  }
  if (effect.kind === 'draw') {
    const foe = who === 'you' ? 'ai' : 'you';
    const drawers = effect.who === 'each' ? [who, foe] : (effect.who === 'opponent' ? [foe] : [who]);
    drawers.forEach(w => {
      playLog(G, G.players[w].name + ' drew ' + effect.n + ' card' + (effect.n > 1 ? 's' : '') + '.');
      playDraw(G, w, effect.n);
    });
    return;
  }
  /* v69: damage sweeps have no target — every creature / every
     opponent takes the damage. Protection still prevents (checked
     per creature); deaths are swept by the caller. */
  if (effect.kind === 'damage' && effect.target === 'eachOpponent') {
    const foe = G.players[who === 'you' ? 'ai' : 'you'];
    foe.life -= effect.amount;
    playLog(G, card.name + ' dealt ' + effect.amount + ' damage to ' + foe.name + ' (' + foe.life + ' life left).');
    if (playCardHasKw(card, 'lifelink')) {
      playGainLife(G, who, effect.amount);
      playLog(G, card.name + ' has lifelink — ' + P.name + ' gained ' + effect.amount + ' life (now ' + P.life + ').');
    }
    return;
  }
  if (effect.kind === 'damage' && effect.target === 'eachCreature') {
    let dealtTotal = 0;
    ['you', 'ai'].forEach(w => {
      G.players[w].battlefield.filter(pm => pm.card.isCreature).forEach(pm => {
        if (playHasProtFrom(pm, card)) {
          playLog(G, pm.card.name + ' has protection — the damage from ' + card.name + ' is prevented.');
          return;
        }
        pm.damage = (pm.damage || 0) + effect.amount;
        if (playCardHasKw(card, 'deathtouch')) pm.dtDamage = (pm.dtDamage || 0) + effect.amount;
        dealtTotal += effect.amount;
        playLog(G, card.name + ' dealt ' + effect.amount + ' damage to ' + pm.card.name + '.');
      });
    });
    if (dealtTotal > 0 && playCardHasKw(card, 'lifelink')) {
      playGainLife(G, who, dealtTotal);
      playLog(G, card.name + ' has lifelink — ' + P.name + ' gained ' + dealtTotal + ' life (now ' + P.life + ').');
    }
    return;
  }
  if (!target) return;
  if (target.kind === 'player') {
    const T = G.players[target.player];
    if (effect.kind === 'damage') {
      T.life -= effect.amount;
      playLog(G, card.name + ' dealt ' + effect.amount + ' damage to ' + T.name + ' (' + T.life + ' life left).');
      /* v67: lifelink on the source card — its controller gains
         life equal to the damage dealt. */
      if (playCardHasKw(card, 'lifelink')) {
        playGainLife(G, who, effect.amount);
        playLog(G, card.name + ' has lifelink — ' + P.name + ' gained ' + effect.amount + ' life (now ' + P.life + ').');
      }
    }
    return;
  }
  const owner = G.players[target.player];
  const pm = owner.battlefield.find(x => x.id === target.permId);
  if (!pm) { playLog(G, card.name + ' fizzled — its target was already gone.'); return; }
  /* v67: targeting legality backstop (protection / hexproof /
     shroud). The UI and the AI already refuse illegal targets;
     this is the guarantee at resolution time. Damage from a
     source the target has protection from is PREVENTED, not
     fizzled — the spell resolved, the damage just doesn't land. */
  if (effect.kind === 'damage' || effect.kind === 'destroy' || effect.kind === 'pump' || effect.kind === 'exile' || effect.kind === 'bounce' || effect.kind === 'baseset') {
    playRefreshEquip(G);
    const legal = playTargetLegal(G, who, card, target.player, pm);
    if (!legal.ok) {
      if (effect.kind === 'damage' && playHasProtFrom(pm, card)) {
        playLog(G, pm.card.name + ' has protection — the damage from ' + card.name + ' is prevented.');
      } else {
        playLog(G, card.name + ' fizzled — ' + legal.reason);
      }
      return;
    }
  }
  if (effect.kind === 'damage') {
    /* v74: damage to a PLANESWALKER removes loyalty counters —
       it never marks damage and never touches life. Lifelink on
       the source still gains its controller life equal to the
       damage dealt, as with any damage. The death sweep sends
       a walker reduced to 0 loyalty to the graveyard. */
    if (pm.card.isPlaneswalker) {
      pm.loyalty = Math.max(0, (pm.loyalty || 0) - effect.amount);
      playLog(G, card.name + ' dealt ' + effect.amount + ' damage to ' + pm.card.name + ' — it loses that much loyalty (' + pm.loyalty + ' left).');
      if (playCardHasKw(card, 'lifelink')) {
        playGainLife(G, who, effect.amount);
        playLog(G, card.name + ' has lifelink — ' + P.name + ' gained ' + effect.amount + ' life (now ' + P.life + ').');
      }
      return;
    }
    pm.damage = (pm.damage || 0) + effect.amount;
    const dt = playCardHasKw(card, 'deathtouch');
    if (dt) pm.dtDamage = (pm.dtDamage || 0) + effect.amount;
    playLog(G, card.name + ' dealt ' + effect.amount + ' damage to ' + pm.card.name + (dt ? ' (deathtouch — any amount is lethal)' : '') + '.');
    if (playCardHasKw(card, 'lifelink')) {
      playGainLife(G, who, effect.amount);
      playLog(G, card.name + ' has lifelink — ' + P.name + ' gained ' + effect.amount + ' life (now ' + P.life + ').');
    }
  } else if (effect.kind === 'destroy') {
    /* v67: indestructible — destroy effects don't kill it. */
    if (playHasKw(pm, 'indestructible')) {
      playLog(G, pm.card.name + ' is indestructible — the destroy effect doesn’t kill it.');
      return;
    }
    /* v74: totem armor — the aura is destroyed instead. */
    if (pm.card.isCreature && playTotemSave(G, target.player, pm)) return;
    playRemovePerm(G, target.player, pm, 'graveyard');
    playLog(G, pm.card.name + ' was destroyed.');
  } else if (effect.kind === 'exile') {
    /* v69: exile is a real zone — the card leaves to exile, dies
       triggers do NOT fire, leaves-the-battlefield triggers DO
       (both handled inside playRemovePerm). Indestructible does
       not stop exile. */
    playRemovePerm(G, target.player, pm, 'exile');
    playLog(G, pm.card.name + ' was exiled by ' + card.name + '.');
  } else if (effect.kind === 'bounce') {
    /* v69: back to its owner's hand; tokens cease to exist and
       commanders go to the command zone (playRemovePerm). */
    const nm = pm.card.name;
    playRemovePerm(G, target.player, pm, 'hand');
    playLog(G, nm + ' was returned to its owner’s hand by ' + card.name + '.');
  } else if (effect.kind === 'pump') {
    pm.pumpP += effect.p; pm.pumpT += effect.t;
    playLog(G, pm.card.name + ' gets +' + effect.p + '/+' + effect.t + ' until end of turn.');
  } else if (effect.kind === 'baseset') {
    /* v76: a spell's base-P/T setting (Square Up) — the v73
       pm.baseP slot, cleared at cleanup like any pump. */
    pm.baseP = effect.p; pm.baseT = effect.t;
    playLog(G, pm.card.name + ' has base power and toughness ' + effect.p + '/' + effect.t + ' until end of turn.');
  }
}

function playSweepDeaths(G) {
  /* v68: one watcher snapshot for the whole sweep — simultaneous
     deaths all see each other (a dies watcher that is itself
     dying still fires for the others, and for itself). Queued
     records from every removal in the sweep process together at
     the end, in APNAP order. */
  G._sweepWatchers = playEventWatchers(G);
  /* v76: counts are re-taken before any death is judged, so a
     scaling toughness that just dropped (a land died, life was
     lost in the damage step) is already reflected here. */
  playRefreshStatics(G);
  /* v72: the sweep LOOPS until a full pass removes nothing.
     State-based checks use the CURRENT board: when a lord dies,
     playRemovePerm's refresh drops its anthem at once, and the
     next pass re-checks the creatures it was holding up — which
     is the real rules order too (state-based actions repeat
     until nothing changes), and the reason a creature whose
     toughness came from a dying lord dies in the same sweep,
     one pass later, never from a stale number. */
  let removedAny = true;
  while (removedAny) {
    removedAny = false;
    playRefreshStatics(G);
    /* v74: the non-creature state-based actions, re-checked on
       every pass like the creature deaths below: a planeswalker
       at 0 loyalty dies; the legend rule trims duplicate
       legendary PLANESWALKERS (keep the one with more loyalty,
       ties keep the one that entered first — the choice is the
       game's, and it is stated in "How it plays"; other
       legendary types are not trimmed); an aura whose host is
       gone, no longer matches its enchant type, or has gained
       protection from the aura falls off to the graveyard. */
    ['you', 'ai'].forEach(who => {
      const P = G.players[who];
      P.battlefield.filter(pm => pm.card.isPlaneswalker && pm.loyalty != null && pm.loyalty <= 0)
        .forEach(pm => {
          if (P.battlefield.indexOf(pm) < 0) return;
          playLog(G, pm.card.name + ' ran out of loyalty and died.');
          playRemovePerm(G, who, pm, 'graveyard');
          removedAny = true;
        });
      const byName = {};
      P.battlefield.filter(pm => pm.card.isPlaneswalker && pm.card.isLegendary).forEach(pm => {
        (byName[pm.card.name] = byName[pm.card.name] || []).push(pm);
      });
      Object.keys(byName).forEach(nm => {
        const dups = byName[nm];
        if (dups.length < 2) return;
        const keep = dups.slice().sort((a, b) => ((b.loyalty || 0) - (a.loyalty || 0)) || (a.id - b.id))[0];
        dups.forEach(pm => {
          if (pm === keep || P.battlefield.indexOf(pm) < 0) return;
          playLog(G, 'Legend rule: two legendary planeswalkers named ' + nm + ' — the game keeps the one with more loyalty (' + (keep.loyalty || 0) + ') and ' + pm.card.name + ' goes to the graveyard.');
          playRemovePerm(G, who, pm, 'graveyard');
          removedAny = true;
        });
      });
      P.battlefield.filter(pm => pm.card.isAura && pm.attachedTo != null)
        .forEach(pm => {
          if (P.battlefield.indexOf(pm) < 0) return;
          const host = P.battlefield.find(x => x.id === pm.attachedTo);
          let why = null;
          if (!host) why = 'its host is gone';
          else if (pm.card.auraTarget && pm.card.auraTarget.kind === 'creature' && !host.card.isCreature) why = 'its host is no longer a creature';
          else if (host && playHasProtFrom(host, pm.card)) why = 'its host has protection from it';
          if (why) {
            playLog(G, pm.card.name + ' fell off — ' + why + '.');
            playRemovePerm(G, who, pm, 'graveyard');
            removedAny = true;
          }
        });
      /* v75: a Saga whose FINAL chapter has resolved is
         sacrificed — but only once no chapter ability from it
         is still on the stack (a proliferate can add the last
         lore counter while an earlier chapter is mid-stack,
         and the story ends when the last chapter finishes,
         not before). */
      P.battlefield.filter(pm => pm.lore != null && pm.sagaMax > 0 && pm.lore >= pm.sagaMax && (pm.sagaResolved || 0) >= pm.sagaMax)
        .forEach(pm => {
          if (P.battlefield.indexOf(pm) < 0) return;
          const onStack = (G.stack || []).some(it => it.chapter != null && it.sourcePermId === pm.id);
          if (onStack) return;
          playLog(G, pm.card.name + '’s final chapter is complete — the Saga is sacrificed.');
          playRemovePerm(G, who, pm, 'graveyard');
          removedAny = true;
        });
    });
    ['you', 'ai'].forEach(who => {
      const P = G.players[who];
      P.battlefield.filter(pm => pm.card.isCreature)
        .forEach(pm => {
          if (P.battlefield.indexOf(pm) < 0) return; // already removed this pass
          const tough = playEffToughness(pm);
          const dmg = pm.damage || 0, dt = pm.dtDamage || 0;
          /* v67: lethal damage is damage >= toughness OR any damage
             from a deathtouch source. A creature reduced to 0 or less
             toughness dies regardless (that is neither damage nor a
             destroy effect). Indestructible ignores damage-based
             death entirely — logged once per damage state. */
          if (tough > 0 && !(dmg >= tough || dt >= 1)) return;
          if (tough > 0 && playHasKw(pm, 'indestructible')) {
            if (!pm.indestructibleNoted) {
              pm.indestructibleNoted = true;
              playLog(G, pm.card.name + ' is indestructible — the damage doesn’t kill it.');
            }
            return;
          }
          /* v74: totem armor — destruction by DAMAGE destroys an
             attached totem aura instead and clears the damage
             (a 0-toughness death is not destruction and never
             reaches this check). */
          if (tough > 0 && playTotemSave(G, who, pm)) { removedAny = true; return; }
          playLog(G, pm.card.name + ' died (' + dmg + ' damage marked' + (dt >= 1 && dmg < tough ? ' — deathtouch makes any amount lethal' : '') + ').');
          playRemovePerm(G, who, pm, 'graveyard');
          removedAny = true;
        });
    });
  }
  G._sweepWatchers = null;
  /* v68: every resolver path closes with a sweep, so processing
     the queue here is what makes event triggers fire from every
     effect in the game through the one pipeline. */
  playProcessEvents(G);
}

/* ---- Commander (Phase 1.5) ---- */
function playCommanderCost(G, who) {
  const P = G.players[who];
  if (!P.commandZone) return null;
  const base = P.commandZone.cost;
  return { generic: base.generic + 2 * P.commanderCasts, pips: base.pips.slice(), x: base.x };
}

function playCastCommander(G, who, target, xValue) {
  const P = G.players[who];
  if (!P.commandZone) return { ok: false, reason: 'Your commander is not in the command zone.' };
  const card = P.commandZone;
  if (playEtbTargetEffect(card) && !target) return { ok: false, reason: 'needs-target' };
  /* v73: a commander with {X} in its cost picks X the same way
     a hand cast does (the human's stepper value arrives as
     xValue; the AI takes the biggest it can pay). */
  const baseCmdCost = playCommanderCost(G, who);
  let xv = 0;
  const hasX = !!(baseCmdCost && baseCmdCost.x > 0);
  if (hasX) {
    xv = (typeof xValue === 'number') ? Math.max(0, Math.floor(xValue))
      : (who === 'ai' ? playMaxX(G, who, card, baseCmdCost) : 0);
  }
  const costWithX = hasX
    ? { generic: baseCmdCost.generic + xv * baseCmdCost.x, pips: baseCmdCost.pips.slice(), x: 0 }
    : baseCmdCost;
  /* v72: cost reducers apply to a commander cast too (the
     reduction comes off the total, tax included, as printed). */
  const cmdCost = playReducedCost(G, who, card, costWithX);
  const pay = playPayCost(G, who, cmdCost, { payFor: { kind: 'spell', card: card, commander: true } });
  if (pay && cmdCost.reducedBy) playLog(G, 'Its cost was reduced by {' + cmdCost.reducedBy + '} (' + cmdCost.reducedNames.join(', ') + ').');
  if (!pay) return { ok: false, reason: 'Not enough mana to pay ' + (card.manaCost || 'its cost') + (P.commanderCasts ? ' plus the commander tax of {' + (2 * P.commanderCasts) + '}' : '') + '.' };
  P.commandZone = null;
  P.commanderCasts++;
  playLog(G, P.name + ' cast ' + (who === 'you' ? 'your' : 'their') + ' commander ' + card.name + ' from the command zone' + (hasX ? ' with X = ' + xv : '') + (P.commanderCasts > 1 ? ' (commander tax +{' + (2 * (P.commanderCasts - 1)) + '} paid)' : '') + '.');
  /* v66: through the stack, like any other spell (the commander
     flag rides on the item; resolution marks the permanent). */
  if (!G.stack) G.stack = [];
  const cmdItem = {
    kind: 'spell', who: who, card: card, effect: { kind: 'none' }, target: target || null,
    isPerm: true, commander: true, label: card.name, xValue: xv
  };
  if (who === 'ai') cmdItem.counterWindow = true; /* v69: a commander cast can be countered too */
  G.stack.push(cmdItem);
  /* v68: casting a commander is casting a spell — cast triggers
     fire on top of it, as for any cast. */
  playFireEventItems(G, playCollectEventItems(G, { type: 'cast', who: who, card: card }, playEventWatchers(G)));
  playResolveStack(G);
  return { ok: true };
}

/* ---- Equipment (Phase 1.5) ---- */
/* Attach (or move) an Equipment you control to one of your
   creatures, paying its equip cost by auto-tapping mana sources. */
function playEquip(G, who, equipPermId, creaturePermId) {
  const P = G.players[who];
  const eq = P.battlefield.find(x => x.id === equipPermId);
  if (!eq || !eq.card.isEquipment) return { ok: false, reason: 'That is not an Equipment on your battlefield.' };
  const cr = P.battlefield.find(x => x.id === creaturePermId);
  if (!cr || !cr.card.isCreature) return { ok: false, reason: 'Equipment can only go on a creature you control.' };
  const cost = playParseEquipCost(eq.card);
  if (!cost) return { ok: false, reason: 'no-equip-cost' };
  if (eq.attachedTo === cr.id) return { ok: false, reason: 'It is already equipped to that creature.' };
  const pay = playPayCost(G, who, cost, { payFor: { kind: 'ability', card: eq.card } });
  if (!pay) return { ok: false, reason: 'Not enough mana to pay the equip cost.' };
  eq.attachedTo = cr.id;
  playRefreshEquip(G);
  const b = playParseEquipBonus(eq.card);
  playLog(G, P.name + ' equipped ' + eq.card.name + ' to ' + cr.card.name + (b ? ' (now ' + playEffPower(cr) + '/' + playEffToughness(cr) + ')' : ' (its bonus, if any, is on the card text)') + '.');
  playCheckEnd(G); // a talisman-paid equip could have dealt its controller lethal damage
  return { ok: true };
}

function playUnequip(G, who, equipPermId) {
  const P = G.players[who];
  const eq = P.battlefield.find(x => x.id === equipPermId);
  if (!eq || !eq.card.isEquipment) return { ok: false, reason: 'That is not an Equipment on your battlefield.' };
  if (eq.attachedTo == null) return { ok: false, reason: 'It is not attached to anything.' };
  const cost = playParseEquipCost(eq.card);
  if (!cost) return { ok: false, reason: 'no-equip-cost' };
  const pay = playPayCost(G, who, cost, { payFor: { kind: 'ability', card: eq.card } });
  if (!pay) return { ok: false, reason: 'Not enough mana to pay the equip cost.' };
  eq.attachedTo = null;
  playRefreshEquip(G);
  playLog(G, P.name + ' unequipped ' + eq.card.name + ' (it stays on the battlefield, unattached).');
  playCheckEnd(G);
  return { ok: true };
}

/* ---- Look at the top N / scry (Phase 1.5) ---- */
/* The top N cards of who's library, TOP card first. */
function playPeekTop(G, who, n) {
  const P = G.players[who];
  return P.library.slice(Math.max(0, P.library.length - n)).reverse();
}

/* v76: finish a pending LOOK-AND-TAKE-A-LAND (Elvish
   Rejuvenator, Ignis Scientia, the Red XIII shape the v75
   live check chased). G.pendingLook carries pickLand: true and
   pickIdx — the index (into playPeekTop's top-first order) of
   the land the human tapped, or -1 for none. The picked land
   enters the battlefield TAPPED; every other shown card goes
   on the bottom of the library (the printed text says "in a
   random order" — the bottom pile is shuffled here, which the
   player cannot observe anyway). Taking no land is legal: the
   printed "you may" is honoured by the Done button. */
function playApplyLookLand(G) {
  const pend = G.pendingLook;
  if (!pend || !pend.pickLand) return false;
  const P = G.players[pend.player];
  const shown = playPeekTop(G, pend.player, pend.n);
  const pick = (pend.pickIdx != null && pend.pickIdx >= 0) ? shown[pend.pickIdx] : null;
  const taken = pick && pick.isLand ? pick : null;
  const rest = shown.filter(c => c !== taken);
  P.library.splice(Math.max(0, P.library.length - shown.length), shown.length);
  playShuffleArr(rest);
  P.library = rest.concat(P.library);
  G.pendingLook = null;
  if (taken) {
    const pm = playEnterPermanent(G, pend.player, taken, null);
    if (pm) pm.tapped = true;
    playLog(G, P.name + ' put ' + taken.name + ' onto the battlefield tapped from the top of the library; the rest went on the bottom.');
  } else {
    playLog(G, P.name + ' put all ' + shown.length + ' looked-at cards on the bottom of the library.');
  }
  playResolveStack(G);
  return true;
}

/* Finish a pending look/scry: bottomPositions are indices into the
   playPeekTop display order (0 = the top card). Bottomed cards go
   under the whole library; the rest stay on top in the same order. */
function playApplyLook(G, bottomPositions) {
  const pend = G.pendingLook;
  if (!pend) return false;
  const P = G.players[pend.player];
  const shown = playPeekTop(G, pend.player, pend.n);
  const bottomSet = new Set(bottomPositions || []);
  const bottomed = [], kept = [];
  shown.forEach((c, i) => { if (bottomSet.has(i)) bottomed.push(c); else kept.push(c); });
  P.library.splice(Math.max(0, P.library.length - shown.length), shown.length);
  P.library = bottomed.concat(P.library, kept.slice().reverse());
  G.pendingLook = null;
  playLog(G, P.name + ' looked at the top ' + shown.length + ' card' + (shown.length > 1 ? 's' : '') +
    (bottomed.length ? ' and put ' + bottomed.length + ' on the bottom of the library.' : ' and kept them all on top.'));
  /* v66: a look can pause the stack mid-drain — resume it now
     that the ordering is settled. */
  playResolveStack(G);
  return true;
}

/* v67: haste attacks (and taps) through summoning sickness;
   defender never attacks. */
function playCanAttack(pm) {
  if (!pm.card.isCreature || pm.tapped) return false;
  if (playHasKw(pm, 'defender')) return false;
  if (pm.sick && !playHasKw(pm, 'haste')) return false;
  return true;
}

function playDeclareAttackers(G, who, permIds, targets) {
  const P = G.players[who];
  const chosen = [];
  for (let i = 0; i < permIds.length; i++) {
    const pm = P.battlefield.find(x => x.id === permIds[i]);
    if (!pm || !playCanAttack(pm)) return { ok: false, reason: 'A chosen attacker cannot attack (tapped, summoning sick, or it has defender).' };
    chosen.push(pm);
  }
  /* v67: vigilance — attacking doesn't cause it to tap. */
  chosen.forEach(pm => { pm.attacking = true; if (!playHasKw(pm, 'vigilance')) pm.tapped = true; });
  /* v72: "attacking creatures you control get…" statics and
     "as long as this creature is attacking" buffs switch on
     with the declaration — refresh before blockers are chosen. */
  playRefreshStatics(G);
  /* v74: per-attacker AIM. `targets` maps an attacker's perm id
     to the defending player's PLANESWALKER perm id it attacks
     instead of the player. An entry that does not name a walker
     on the defending side is dropped — that attacker aims at
     the player, as every attacker did before v74. Blockers
     block the creature either way, exactly as the rules have
     it; only where unblocked / trample damage LANDS changes. */
  const aim = {};
  if (targets) {
    const D = G.players[who === 'you' ? 'ai' : 'you'];
    Object.keys(targets).forEach(aid => {
      const w = D.battlefield.find(pm => pm.id === Number(targets[aid]) && pm.card.isPlaneswalker);
      if (w && chosen.some(pm => pm.id === Number(aid))) aim[Number(aid)] = w.id;
    });
  }
  G.pendingCombat = { attacker: who, defender: who === 'you' ? 'ai' : 'you', attackers: chosen.map(pm => pm.id), targets: aim };
  playLog(G, P.name + ' ' + playVerb(who, 'attack', 'attacks') + ' with ' + (chosen.length ? chosen.map(pm => pm.card.name).join(', ') : 'nothing') + '.');
  chosen.forEach(pm => {
    if (aim[pm.id] != null) {
      const w = G.players[G.pendingCombat.defender].battlefield.find(x => x.id === aim[pm.id]);
      if (w) playLog(G, pm.card.name + ' is attacking ' + w.card.name + ' (the planeswalker — its damage will burn loyalty, not life).');
    }
  });
  /* v68: attack triggers fire as attackers are declared — each
     attacker is its own occurrence, plus one "you attack" event
     for the declaration itself — and resolve before blockers are
     chosen. */
  const watchers = playEventWatchers(G);
  const atkRecs = [];
  chosen.forEach(pm => {
    playCollectEventItems(G, { type: 'attacks', who: who, pm: pm, card: pm.card, defender: G.pendingCombat.defender }, watchers).forEach(r => atkRecs.push(r));
  });
  playCollectEventItems(G, { type: 'declareAttack', who: who, defender: G.pendingCombat.defender }, watchers).forEach(r => atkRecs.push(r));
  playFireEventItems(G, atkRecs);
  playResolveStack(G);
  return { ok: true };
}

/* blocks: {blockerPermId: attackerPermId}. v67: ANY number of
   blockers may block one attacker (real Magic, and menace needs
   it). Blocks are validated against the evasion table
   (playCanBlock) — an illegal block is dropped with a log note —
   and a menace attacker left with exactly one blocker is not
   blocked at all.
   v66: combat damage resolves in the real two steps. FIRST the
   first strike step — only creatures with first strike or double
   strike deal damage; anything that dies is removed before the
   regular step and deals no damage there. THEN the regular step —
   surviving creatures without first strike deal theirs, and
   double strikers deal again. A blocked attacker whose blocker
   died in the first step deals nothing in the regular step unless
   it has trample. Creatures stay flagged "attacking" until the
   cleanup step, as the rules have it. */
function playDealsStrike(card, firstStep) {
  const fs = !!(card && card.firstStrike), ds = !!(card && card.doubleStrike);
  return firstStep ? (fs || ds) : (!fs || ds);
}

/* The same question for a permanent on the battlefield, using its
   EFFECTIVE keywords (its own plus attached Equipment's grants). */
function playDealsStrikePm(pm, firstStep) {
  const fs = playHasKw(pm, 'first strike'), ds = playHasKw(pm, 'double strike');
  return firstStep ? (fs || ds) : (!fs || ds);
}

/* One combat damage step. A blocked attacker assigns its damage
   among its blockers in the order they were declared: lethal to
   each in turn (with deathtouch, 1 damage is lethal), any
   remainder to the last blocker — or, with trample, over the top
   to the defending player. Damage from a source a creature has
   protection from is prevented. Lifelink turns any damage a
   creature actually deals into life for its controller, in both
   steps; commander damage (including trample excess) still counts
   separately. Blockers that are still alive deal their damage
   back in the same step — damage within a step is simultaneous,
   and deaths are only swept after the whole step. */
function playCombatDamageStep(G, pc, firstStep) {
  const A = G.players[pc.attacker], D = G.players[pc.defender];
  playRefreshEquip(G);
  const attackers = pc.attackers.map(id => A.battlefield.find(pm => pm.id === id)).filter(Boolean);
  attackers.forEach(a => {
    const declared = pc.blockersByAttacker[a.id] || [];
    const alive = declared.filter(b => D.battlefield.indexOf(b) >= 0);
    const deals = playDealsStrikePm(a, firstStep);
    let toPlayer = 0, dealt = 0;
    /* v74: this attacker's aim — a defending planeswalker it is
       attacking (pc.targets), or the defending player. A walker
       that has already left (killed in the first strike step)
       takes the damage nowhere: a blocked attacker stays
       blocked, an unblocked one was swinging at something that
       no longer exists. */
    const aimedAtWalker = !!(pc.targets && pc.targets[a.id] != null);
    const aimWalker = aimedAtWalker ? (D.battlefield.find(pm => pm.id === pc.targets[a.id] && pm.card.isPlaneswalker) || null) : null;
    if (!declared.length) {
      if (deals) toPlayer = playEffPower(a);
    } else if (deals) {
      let remaining = playEffPower(a);
      alive.forEach((b, i) => {
        if (remaining <= 0) return;
        if (playHasProtFrom(b, a.card)) {
          playLog(G, b.card.name + ' has protection — ' + a.card.name + '’s damage to it is prevented.');
          return;
        }
        let lethal;
        if (playHasKw(a, 'deathtouch')) lethal = (b.dtDamage || 0) > 0 ? 0 : 1;
        else lethal = Math.max(0, playEffToughness(b) - (b.damage || 0));
        let assign = Math.min(remaining, lethal);
        if (i === alive.length - 1 && !playHasKw(a, 'trample')) assign = remaining;
        if (assign > 0) {
          b.damage = (b.damage || 0) + assign;
          if (playHasKw(a, 'deathtouch')) b.dtDamage = (b.dtDamage || 0) + assign;
          dealt += assign; remaining -= assign;
          playLog(G, a.card.name + ' dealt ' + assign + ' damage to ' + b.card.name + (playHasKw(a, 'deathtouch') ? ' (deathtouch — any amount is lethal)' : '') + '.');
        }
      });
      if (remaining > 0 && playHasKw(a, 'trample')) {
        toPlayer = remaining;
        playLog(G, a.card.name + ' tramples over for ' + remaining + ' more damage to ' + D.name + '.');
      }
    }
    if (toPlayer > 0 && aimedAtWalker) {
      /* v74: the damage lands on the planeswalker — loyalty,
         not life. It is NOT combat damage to a player: no
         combat-damage-to-a-player triggers, no commander
         damage. Lifelink (below) still counts it as damage the
         creature dealt. */
      if (aimWalker) {
        aimWalker.loyalty = Math.max(0, (aimWalker.loyalty || 0) - toPlayer);
        dealt += toPlayer;
        playLog(G, a.card.name + ' hit ' + aimWalker.card.name + ' for ' + toPlayer + ' — the planeswalker loses that much loyalty (' + aimWalker.loyalty + ' left).');
      } else {
        playLog(G, a.card.name + ' was attacking a planeswalker that is no longer on the battlefield — its damage goes nowhere.');
      }
    } else if (toPlayer > 0) {
      D.life -= toPlayer; dealt += toPlayer;
      playLog(G, a.card.name + ' hit ' + D.name + ' for ' + toPlayer + ' (' + D.life + ' life left).');
      /* v68: combat damage to a player is an event — the
         attacker's combat-damage triggers queue here (watchers
         as they stand mid-step) and process at the step's closing
         sweep. Trample excess counts: the creature dealt combat
         damage to the player. */
      /* v73: the amount dealt rides the event — "they get that
         many rad counters" and "investigate that many times"
         scale with it and are baked in at collection. */
      playQueueEventItems(G, playCollectEventItems(G, { type: 'combatDamage', who: pc.attacker, pm: a, card: a.card, defender: pc.defender, amount: toPlayer, power: playEffPower(a) }, playEventWatchers(G)));
      if (a.isCommander && G.mode === 'commander') {
        D.cmdrDmgFrom[pc.attacker] = (D.cmdrDmgFrom[pc.attacker] || 0) + toPlayer;
        playLog(G, 'Commander damage: ' + D.name + ' has taken ' + D.cmdrDmgFrom[pc.attacker] + ' from ' + a.card.name + ' (21 loses the game).');
      }
    }
    if (dealt > 0 && playHasKw(a, 'lifelink')) {
      playGainLife(G, pc.attacker, dealt);
      playLog(G, a.card.name + ' has lifelink — ' + A.name + ' gained ' + dealt + ' life (now ' + A.life + ').');
    }
    alive.forEach(b => {
      if (!playDealsStrikePm(b, firstStep)) return;
      const pw = playEffPower(b);
      if (pw <= 0) return;
      if (playHasProtFrom(a, b.card)) {
        playLog(G, a.card.name + ' has protection — ' + b.card.name + '’s damage to it is prevented.');
        return;
      }
      a.damage = (a.damage || 0) + pw;
      if (playHasKw(b, 'deathtouch')) a.dtDamage = (a.dtDamage || 0) + pw;
      playLog(G, b.card.name + ' dealt ' + pw + ' damage back to ' + a.card.name + (playHasKw(b, 'deathtouch') ? ' (deathtouch — any amount is lethal)' : '') + '.');
      if (playHasKw(b, 'lifelink')) {
        playGainLife(G, pc.defender, pw);
        playLog(G, b.card.name + ' has lifelink — ' + D.name + ' gained ' + pw + ' life (now ' + D.life + ').');
      }
    });
  });
}

function playResolveCombat(G, blocks) {
  const pc = G.pendingCombat;
  if (!pc) return { ok: false, reason: 'No combat to resolve.' };
  blocks = blocks || {};
  const A = G.players[pc.attacker], D = G.players[pc.defender];
  const attackers = pc.attackers.map(id => A.battlefield.find(pm => pm.id === id)).filter(Boolean);
  playRefreshEquip(G);
  const blockersByAttacker = {};
  Object.keys(blocks).forEach(bid => {
    const b = D.battlefield.find(pm => pm.id === Number(bid));
    const a = attackers.find(pm => pm.id === Number(blocks[bid]));
    if (!b || !a || !b.card.isCreature || b.tapped) return;
    const chk = playCanBlock(G, pc.defender, b, pc.attacker, a);
    if (!chk.ok) { playLog(G, b.card.name + ' can’t block ' + a.card.name + ' — ' + chk.reason); return; }
    (blockersByAttacker[a.id] = blockersByAttacker[a.id] || []).push(b);
  });
  /* Menace: exactly one blocker is no block at all. */
  Object.keys(blockersByAttacker).forEach(aid => {
    const a = attackers.find(pm => pm.id === Number(aid));
    if (a && playHasKw(a, 'menace') && blockersByAttacker[aid].length === 1) {
      playLog(G, a.card.name + ' has menace — it can only be blocked by two or more creatures, so ' + blockersByAttacker[aid][0].card.name + '’s block doesn’t count.');
      delete blockersByAttacker[aid];
    }
  });
  pc.blockersByAttacker = blockersByAttacker;
  Object.keys(blockersByAttacker).forEach(aid => {
    blockersByAttacker[aid].forEach(b => {
      playLog(G, b.card.name + ' blocks ' + A.battlefield.find(pm => pm.id === Number(aid)).card.name + '.');
    });
  });
  G.step = 'first-strike';
  playLog(G, 'First strike combat damage step — only first strike and double strike creatures deal damage.');
  playCombatDamageStep(G, pc, true);
  playSweepDeaths(G);
  if (!G.winner) {
    G.step = 'combat-damage';
    playLog(G, 'Regular combat damage step — the surviving creatures without first strike deal damage; double strikers deal again.');
    playCombatDamageStep(G, pc, false);
    playSweepDeaths(G);
  }
  G.pendingCombat = null;
  /* v68: event triggers raised during the damage steps (deaths,
     combat damage) were processed by the sweeps; anything still
     queued or stacked drains explicitly here, before the end of
     combat step — see the framework note on the first-strike
     simplification. */
  playProcessEvents(G);
  playResolveStack(G);
  if (!G.winner) {
    G.step = 'end-combat';
    playLog(G, 'End of combat step.');
    playFireStepTriggers(G, 'endcombat');
  }
  playCheckEnd(G);
  return { ok: true };
}

/* The AI's blocking: protect its life when behind, take free blocks
   that survive, and trade up when it is behind. v67: only LEGAL
   blocks are ever offered (the evasion table — no ground creature
   on a flyer, menace gets its two blockers or none), and the
   survive / trade maths know deathtouch (1 power kills) and
   indestructible (never dies to damage). */
function playAiBlockAssignments(G) {
  const pc = G.pendingCombat;
  if (!pc || pc.defender !== 'ai') return {};
  const A = G.players[pc.attacker], D = G.players.ai;
  const attackers = pc.attackers.map(id => A.battlefield.find(pm => pm.id === id)).filter(Boolean)
    .sort((x, y) => playEffPower(y) - playEffPower(x));
  const free = D.battlefield.filter(pm => pm.card.isCreature && !pm.tapped);
  const blocks = {};
  const used = new Set();
  const behind = D.life <= 12;
  const kills = (b, a) => playEffPower(b) >= playEffToughness(a) || (playHasKw(b, 'deathtouch') && playEffPower(b) >= 1);
  const survives = (b, a) => playHasKw(b, 'indestructible') || (playEffToughness(b) > playEffPower(a) && !playHasKw(a, 'deathtouch'));
  attackers.forEach(a => {
    const cands = free.filter(b => !used.has(b.id) && playCanBlock(G, 'ai', b, pc.attacker, a).ok)
      .sort((x, y) => playEffPower(x) - playEffPower(y));
    const need = playHasKw(a, 'menace') ? 2 : 1;
    if (cands.length < need) return;
    const survivesPick = cands.find(b => survives(b, a));
    const tradesPick = cands.find(b => kills(b, a));
    /* v74: an attacker aimed at the AI's planeswalker that can
       kill it is worth a chump block, same as a lethal hit to
       the AI's own life. */
    const wTarget = (pc.targets && pc.targets[a.id] != null) ? D.battlefield.find(pm => pm.id === pc.targets[a.id]) : null;
    const walkerDies = !!wTarget && playEffPower(a) >= (wTarget.loyalty || 0);
    let picks = [];
    if (survivesPick && (behind || playEffPower(a) >= 3)) picks = [survivesPick];
    else if (tradesPick && (behind || playEffPower(a) >= 2)) picks = [tradesPick];
    else if (D.life <= playEffPower(a) || walkerDies) picks = [cands[0]]; // chump-block to stay alive / save the planeswalker
    if (!picks.length) return;
    if (need === 2) {
      const rest = cands.filter(b => b !== picks[0]);
      if (!rest.length) return;
      picks.push(rest[0]); // menace: the cheapest second legal blocker
    }
    picks.forEach(b => { blocks[b.id] = a.id; used.add(b.id); });
  });
  return blocks;
}

function playCleanup(G) {
  ['you', 'ai'].forEach(who => {
    G.players[who].battlefield.forEach(pm => {
      pm.damage = 0; pm.pumpP = 0; pm.pumpT = 0; pm.attacking = false; pm.dtDamage = 0; pm.indestructibleNoted = false; pm.baseP = null; pm.baseT = null; /* v73: base P/T settings end with the turn */
      /* v75: a crewed Vehicle stops being a creature at
         cleanup — its true card comes back. */
      if (pm.crewed && pm.baseCard) { pm.card = pm.baseCard; pm.baseCard = null; pm.crewed = false; }
    });
  });
  /* v72: attacking-state statics switch back off with the flags */
  playRefreshStatics(G);
}

function playDiscard(G, who, handIdx) {
  const P = G.players[who];
  const c = P.hand.splice(handIdx, 1)[0];
  if (c) { P.graveyard.push(c); playLog(G, P.name + ' discarded ' + c.name + '.'); playRefreshStatics(G); /* v76: graveyard / hand counts track the discard */ }
}

function playCheckEnd(G) {
  if (G.winner) return;
  const y = G.players.you, a = G.players.ai;
  if ((y.cmdrDmgFrom.ai || 0) >= 21) { G.winner = 'ai'; playLog(G, 'You have taken 21 commander damage from the Practice AI’s commander — in Commander, that loses the game.'); }
  else if ((a.cmdrDmgFrom.you || 0) >= 21) { G.winner = 'you'; playLog(G, 'Your commander has dealt 21 damage to the Practice AI — that wins a Commander game on its own!'); }
  else if (y.life <= 0 || y.lost) { G.winner = 'ai'; playLog(G, 'You lose this one — the Practice AI wins. Rematch any time.'); }
  else if (a.life <= 0 || a.lost) { G.winner = 'you'; playLog(G, 'You win! The Practice AI is beaten.'); }
  if (G.winner) G.step = 'over';
}

/* A sensible target for one of the AI's own targeted ETB effects:
   damage goes at the biggest enemy creature it can kill, else at
   the enemy player; counters go on its own biggest creature. */
function playAiEtbTarget(G, who, card) {
  const eff = playEtbTargetEffect(card);
  if (!eff) return null;
  const foeKey = who === 'you' ? 'ai' : 'you';
  if (eff.kind === 'counters') {
    const own = G.players[who].battlefield.filter(pm => pm.card.isCreature &&
      playTargetLegal(G, who, card, who, pm).ok)
      .sort((a, b) => playEffPower(b) - playEffPower(a))[0];
    return own ? { kind: 'perm', player: who, permId: own.id } : { kind: 'perm', player: who, permId: -1 };
  }
  /* v67: legal targets only, and never burn damage on an
     indestructible creature. */
  const victims = G.players[foeKey].battlefield.filter(pm => pm.card.isCreature && playEffToughness(pm) <= eff.amount &&
    !playHasKw(pm, 'indestructible') && playTargetLegal(G, who, card, foeKey, pm).ok)
    .sort((a, b) => playEffPower(b) - playEffPower(a));
  if (victims.length) return { kind: 'perm', player: foeKey, permId: victims[0].id };
  return { kind: 'player', player: foeKey };
}

/* The AI's main phase: a land if it has one, its commander from the
   command zone when it can afford it, then the most expensive
   castable creatures, then a simple spell only with a good target
   (or a targetless draw / life spell). */
function playAiMain(G, who) {
  const P = G.players[who];
  const foeKey = who === 'you' ? 'ai' : 'you';
  /* v68: a human-controlled event trigger can pause mid-main (a
     target, a look, a discard choice). The AI stops there and the
     staged turn flow resumes it when the stack settles — it never
     plays on through a pending human decision. */
  const paused = () => !!(G.pendingStackTarget || G.pendingLook || G.pendingDiscard || G.pendingSearch || G.pendingCounter || G.pendingModeChoice ||
    G.pendingSearch || G.pendingCounter || G.pendingModeChoice || G.pendingGravePick || G.pendingProliferate || G.pendingMillPick); /* v69 pauses join the list; v72 adds the grave pick */
  const li = P.hand.findIndex(c => c.isLand);
  if (li >= 0 && P.landsPlayed < 1) { playPlayLand(G, who, li); if (paused()) return; }
  if (P.commandZone) {
    const cc = playCommanderCost(G, who);
    if (cc && playTryPayCard(G, who, P.commandZone, cc, { kind: 'spell', card: P.commandZone, commander: true })) { playCastCommander(G, who, playAiEtbTarget(G, who, P.commandZone)); if (paused()) return; }
  }
  /* v75: a creature waiting on an adventure in the AI's exile
     is cast from there when the AI can pay for it — before the
     hand scan, so a stranded creature comes back promptly. */
  (G.adventures || []).filter(a => a.who === who && P.exile.indexOf(a.card) >= 0).forEach(a => {
    if (G.winner || paused()) return;
    const cr = a.card.faces ? a.card.faces[0] : a.card;
    if (playTryPayCard(G, who, cr, cr.cost, { kind: 'spell', card: cr })) playCastFromExile(G, who, a.card, playAiEtbTarget(G, who, cr));
  });
  if (paused()) return;
  let guard = 0;
  while (guard++ < 24 && !G.winner && !paused()) {
    const creatures = P.hand.map((c, i) => ({ c: c, i: i }))
      .filter(x => x.c.isCreature && playTryPayCard(G, who, x.c, x.c.cost, { kind: 'spell', card: x.c }))
      .sort((a, b) => b.c.cmc - a.c.cmc);
    /* v75: the AI always plays an Adventure card as its
       CREATURE (face 0) — it never sends one on an adventure. */
    if (creatures.length) { playCast(G, who, creatures[0].i, playAiEtbTarget(G, who, creatures[0].c), null, creatures[0].c.isAdventure ? 0 : undefined); continue; }
    const perms = P.hand.map((c, i) => ({ c: c, i: i }))
      .filter(x => (x.c.isArtifact || x.c.isEnchantment || x.c.isPlaneswalker) &&
        /* v70: a split permanent (a Room) is payable if either half is;
           v72: affordability counts the AI's own cost reducers too */
        (x.c.isSplit ? x.c.faces.some(f => !!playTryPayCard(G, who, f, f.cost, { kind: 'spell', card: f })) : !!playTryPayCard(G, who, x.c, x.c.cost, { kind: 'spell', card: x.c })))
      .sort((a, b) => b.c.cmc - a.c.cmc);
    if (perms.length) {
      /* v74: an aura is cast onto its host, not at an ETB
         target — with no legal host the AI holds it (falling
         through to the spell scan below rather than looping). */
      const tgt = perms[0].c.isAura ? playAiAuraTarget(G, who, perms[0].c) : playAiEtbTarget(G, who, perms[0].c);
      if (!perms[0].c.isAura || tgt) { playCast(G, who, perms[0].i, tgt); continue; }
    }
    let acted = false;
    const spells = P.hand.map((c, i) => {
      /* v70: a split spell is planned by its first PAYABLE half —
         that half's effect is what the branches below judge, and
         playCast's own fallback casts that same half. */
      let eff = playParseEffect(c), payable = !!playTryPayCard(G, who, c, c.cost, { kind: 'spell', card: c });
      if (c.isSplit && c.faces) {
        const fi = c.faces.findIndex(f => !!playTryPayCard(G, who, f, f.cost, { kind: 'spell', card: f }));
        payable = fi >= 0;
        eff = payable ? playParseEffect(c.faces[fi]) : { kind: 'none' };
      }
      return { c: c, i: i, eff: eff, payable: payable };
    }).filter(x => (x.c.isInstant || x.c.isSorcery) && x.payable);
    for (let s = 0; s < spells.length && !acted; s++) {
      const sp = spells[s];
      let eff = sp.eff;
      /* v69: the AI never casts a counterspell (it never responds —
         stated), and plans a modal spell by its first resolvable
         mode, the same pick playCast falls back to. */
      if (eff.kind === 'counter') continue;
      if (eff.kind === 'modal') {
        const pick = eff.modes.find(mm => mm.effect);
        if (!pick) continue;
        eff = pick.effect;
      }
      if (eff.kind === 'gainlife' || eff.kind === 'draw' || eff.kind === 'search' || eff.kind === 'token') { playCast(G, who, sp.i, null); acted = true; break; }
      /* v73: plain proliferate / investigate spells are simply
         good for the AI (its proliferate heuristic runs at
         resolution); a rad spell goes at the foe by the same
         targeting the trigger path uses. */
      if (eff.kind === 'proliferate' || eff.kind === 'investigate') { playCast(G, who, sp.i, null); acted = true; break; }
      if (eff.kind === 'rad') { playCast(G, who, sp.i, playAiTriggerTarget(G, who, [eff], sp.c)); acted = true; break; }
      /* v73: an X spell — cast it when it has a targetless clause
         worth having (draw / tokens / life / rad / setbase), or
         a damage clause with a victim (the AI's X, picked inside
         playCast, is assumed lethal for the targeting call). */
      if (eff.kind === 'xspell') {
        const clauses = eff.effects || [];
        const free = clauses.some(e2 => !playEffectNeedsTarget(e2) && e2.kind !== 'pumpall');
        const dmg = clauses.find(e2 => e2.kind === 'damage' && e2.target !== 'player');
        if (free && !playSpellNeedsTarget(eff)) { playCast(G, who, sp.i, null); acted = true; break; }
        if (dmg) {
          const victims = G.players[foeKey].battlefield.filter(pm => pm.card.isCreature &&
            !playHasKw(pm, 'indestructible') && playTargetLegal(G, who, sp.c, foeKey, pm).ok)
            .sort((a, b) => playEffPower(b) - playEffPower(a));
          if (victims[0]) { playCast(G, who, sp.i, { kind: 'perm', player: foeKey, permId: victims[0].id }); acted = true; break; }
        }
        continue;
      }
      if (eff.kind === 'damage' && eff.target === 'eachOpponent') { playCast(G, who, sp.i, null); acted = true; break; }
      if (eff.kind === 'damage' && eff.target === 'eachCreature') {
        /* cast a sweeper only when it costs the opponent more
           power than it costs the AI */
        const loss = k => G.players[k].battlefield.filter(pm => pm.card.isCreature && !playHasKw(pm, 'indestructible') &&
          !playHasProtFrom(pm, sp.c) && playEffToughness(pm) <= eff.amount)
          .reduce((sum, pm) => sum + playEffPower(pm), 0);
        if (loss(foeKey) > 0 && loss(foeKey) > loss(who)) { playCast(G, who, sp.i, null); acted = true; }
        if (acted) break;
        continue;
      }
      if (eff.kind === 'damage' || eff.kind === 'destroy') {
        /* v67: legal targets only (protection / hexproof / shroud),
           and never spend removal on an indestructible creature. */
        const victims = G.players[foeKey].battlefield.filter(pm => pm.card.isCreature &&
          !playHasKw(pm, 'indestructible') && playTargetLegal(G, who, sp.c, foeKey, pm).ok)
          .sort((a, b) => playEffPower(b) - playEffPower(a));
        const v = victims[0];
        if (v && (eff.kind === 'destroy' || playEffToughness(v) <= eff.amount)) {
          playCast(G, who, sp.i, { kind: 'perm', player: foeKey, permId: v.id });
          acted = true;
        }
      }
      /* v69: generalized removal — destroy any type, exile,
         bounce, aimed by the effect's spec at the opponent's
         most expensive matching permanent. */
      if (!acted && (eff.kind === 'destroy' || eff.kind === 'exile' || eff.kind === 'bounce') && eff.spec) {
        const victims = G.players[foeKey].battlefield.filter(pm => playSpecMatchesPm(eff.spec, pm) &&
          !(eff.kind === 'destroy' && playHasKw(pm, 'indestructible')) &&
          playTargetLegal(G, who, sp.c, foeKey, pm).ok)
          .sort((a, b) => (b.card.cmc - a.card.cmc) || (playEffPower(b) - playEffPower(a)));
        const v = victims[0];
        const worth = v && (eff.kind === 'destroy' ||
          (eff.kind === 'exile' && (v.card.cmc >= 2 || (v.card.isCreature && playEffPower(v) >= 2))) ||
          (eff.kind === 'bounce' && ((v.card.isCreature && playEffPower(v) >= 2) || v.card.cmc >= 4)));
        if (worth) {
          playCast(G, who, sp.i, { kind: 'perm', player: foeKey, permId: v.id });
          acted = true;
        }
      }
    }
    if (!acted) break;
  }
  /* v70: the AI's own simple activated abilities — a pinger that
     kills something worthwhile, or a lethal ping (conservative
     by design; see playAiUseAbilities). */
  if (!G.winner && !paused()) playAiUseAbilities(G, who);
  /* v74: and its planeswalkers' loyalty abilities, on the same
     conservative terms (see playAiUseWalkers). */
  if (!G.winner && !paused()) playAiUseWalkers(G, who);
}

/* The AI attacks with everything that is not clearly suicidal:
   a blocker that kills it AND survives stops it, unless it trades
   or the hit would be lethal. v67: only creatures that can
   LEGALLY block it count (a flyer over ground creatures attacks
   freely; a menace creature facing a single possible blocker
   can't be blocked at all), and the kill/survive maths know
   deathtouch and indestructible. */
function playAiChooseAttackers(G) {
  const P = G.players.ai, D = G.players.you;
  /* v75: crew first — a Vehicle the AI crews now is among the
     attackers judged below. */
  playAiCrewVehicles(G);
  const defs = D.battlefield.filter(pm => pm.card.isCreature && !pm.tapped);
  return P.battlefield.filter(pm => playCanAttack(pm)).filter(a => {
    if (!defs.length) return true;
    const legal = defs.filter(b => playCanBlock(G, 'you', b, 'ai', a).ok);
    if (!legal.length) return true;
    if (playHasKw(a, 'menace') && legal.length < 2) return true;
    const kills = (b) => playEffPower(b) >= playEffToughness(a) || (playHasKw(b, 'deathtouch') && playEffPower(b) >= 1);
    const survives = (b) => playHasKw(b, 'indestructible') || (playEffToughness(b) > playEffPower(a) && !playHasKw(a, 'deathtouch'));
    const suicidal = legal.some(b => kills(b) && survives(b));
    if (!suicidal) return true;
    const trades = legal.some(b => playEffPower(a) >= playEffToughness(b) || (playHasKw(a, 'deathtouch') && playEffPower(a) >= 1));
    return trades || D.life <= playEffPower(a);
  }).map(pm => pm.id);
}

/* v74: the AI's planeswalker aim — a deliberately simple,
   stated heuristic: an attacker goes at the human's
   planeswalker when it can KILL that walker this turn (its
   power meets the loyalty), or when the walker is at 5 or more
   loyalty (building toward an ultimate is threatening even if
   this swing cannot finish it). Among qualifying walkers it
   picks the one with the most loyalty. Everything else attacks
   the player, as before. Returns the targets map
   playDeclareAttackers takes. */
function playAiAttackTargets(G, atkIds) {
  const A = G.players.ai, D = G.players.you;
  const targets = {};
  const walkers = D.battlefield.filter(pm => pm.card.isPlaneswalker && pm.loyalty != null);
  if (!walkers.length) return targets;
  (atkIds || []).forEach(id => {
    const a = A.battlefield.find(pm => pm.id === id);
    if (!a) return;
    const pw = playEffPower(a);
    const byLoyalty = walkers.slice().sort((x, y) => (y.loyalty || 0) - (x.loyalty || 0));
    const pick = byLoyalty.find(w => pw >= (w.loyalty || 0)) || byLoyalty.find(w => (w.loyalty || 0) >= 5);
    if (pick) targets[id] = pick.id;
  });
  return targets;
}

/* v74: the AI's aura target. A beneficial aura (its parsed
   grants total positive, or it grants keywords) goes on the
   AI's biggest legal creature; a detrimental one (negative
   P/T total) goes on the human's biggest legal creature.
   "Enchant player" auras go on the human. Returns the shared
   target shape, or null when there is no legal host — the AI
   then simply does not cast the aura. */
function playAiAuraTarget(G, who, card) {
  const spec = card.auraTarget;
  if (!spec) return null;
  const foeKey = who === 'you' ? 'ai' : 'you';
  if (spec.kind === 'player') return { kind: 'player', player: foeKey };
  const bonus = card.auraBonus || { p: 0, t: 0 };
  const kwGift = (card.auraGrants && card.auraGrants.keywords.length) ? 1 : 0;
  const detrimental = (bonus.p + bonus.t) < 0 && !kwGift;
  const side = detrimental ? foeKey : who;
  const cands = G.players[side].battlefield.filter(pm =>
    !!playAuraHost(G, spec, who, { kind: 'perm', player: side, permId: pm.id }) &&
    playTargetLegal(G, who, card, side, pm).ok)
    .sort((a, b) => playEffPower(b) - playEffPower(a));
  return cands.length ? { kind: 'perm', player: side, permId: cands[0].id } : null;
}

/* v74: the AI uses its planeswalkers' loyalty abilities in its
   main phases, conservatively like its other ability use: a
   −N damage ability that kills a worthwhile creature (power 2+
   or a commander) or finishes the human; otherwise the first
   +N / 0 ability whose effects need no target (draw, life,
   tokens, self counters…) — building loyalty toward the
   ultimate is just good play. Once per turn is enforced by the
   ability system itself. */
function playAiUseWalkers(G, who) {
  const P = G.players[who];
  const foeKey = who === 'you' ? 'ai' : 'you';
  const foe = G.players[foeKey];
  P.battlefield.filter(pm => pm.card.isPlaneswalker).forEach(pm => {
    if (G.winner) return;
    const opts = playActivatedOptions(G, who, pm, 'main').filter(o => o.ab.loyaltyAbility);
    if (!opts.length) return;
    for (let oi = 0; oi < opts.length; oi++) {
      const ab = opts[oi].ab;
      const dmg = ab.effects.find(e => e.kind === 'damage' && (e.target === 'any' || e.target === 'creature'));
      if (!dmg) continue;
      const victims = foe.battlefield.filter(v => v.card.isCreature && playEffToughness(v) <= dmg.amount &&
        !playHasKw(v, 'indestructible') && playTargetLegal(G, who, pm.card, foeKey, v).ok &&
        (playEffPower(v) >= 2 || v.isCommander))
        .sort((a, b) => playEffPower(b) - playEffPower(a));
      if (victims.length) { playActivateAbility(G, who, pm.id, opts[oi].idx, { target: { kind: 'perm', player: foeKey, permId: victims[0].id } }); return; }
      if (dmg.target === 'any' && foe.life <= dmg.amount) { playActivateAbility(G, who, pm.id, opts[oi].idx, { target: { kind: 'player', player: foeKey } }); return; }
    }
    const build = opts.find(o => o.ab.loyalty >= 0 && o.ab.effects.length && o.ab.effects.every(e => !playEffectNeedsTarget(e)));
    if (build) playActivateAbility(G, who, pm.id, build.idx, {});
  });
}

/* Runs the AI's turn up to its attack declaration, through the
   same step structure as the human's: beginning phase (inside
   playStartTurn), first main, beginning of combat (its triggers
   fire BEFORE attackers are declared), declare attackers.
   Returns 'blockers' when the human must assign blockers
   (G.step is 'blockers'), 'paused' when a HUMAN-controlled
   trigger is waiting on its target / a look (the UI resumes with
   playAiRunTurn once the stack settles), otherwise 'done'.
   Staged on G.aiStage so a paused turn resumes where it stopped. */
function playAiBeginTurn(G) {
  if (!G.aiStage) G.aiStage = 'start';
  return playAiRunTurn(G);
}

function playAiRunTurn(G) {
  if (G.winner) { G.aiStage = null; return 'done'; }
  if (G.aiStage === 'start') {
    playStartTurn(G, 'ai');
    if (G.pendingStackTarget || G.pendingLook || G.pendingDiscard || G.pendingSearch || G.pendingCounter || G.pendingModeChoice || G.beginPaused) return 'paused';
    if (G.winner) { G.aiStage = null; return 'done'; }
    G.aiStage = 'main1';
  }
  if (G.aiStage === 'main1') {
    playAiMain(G, 'ai');
    if (G.winner) { G.aiStage = null; return 'done'; }
    /* v68: the AI's main can pause on a human event trigger now. */
    if (G.pendingStackTarget || G.pendingLook || G.pendingDiscard || G.pendingSearch || G.pendingCounter || G.pendingModeChoice || G.pendingProliferate || G.pendingMillPick) return 'paused';
    if (playBeginCombat(G)) return 'paused';
    G.aiStage = 'attack';
  }
  if (G.aiStage === 'attack') {
    G.aiStage = null;
    /* v70: a mana-only self-pump on a creature about to attack
       is the one clearly-good pre-combat activation. */
    playAiPreCombatPumps(G);
    const atk = playAiChooseAttackers(G);
    if (atk.length) {
      playDeclareAttackers(G, 'ai', atk, playAiAttackTargets(G, atk)); /* v74: some attackers may aim at your planeswalker */
      G.step = 'blockers';
      return 'blockers';
    }
  }
  return 'done';
}

/* After combat (or when there was none): the AI's second main,
   end step (its triggers fire), cleanup step (discard down to 7
   first, then damage and "until end of turn" effects clear), and
   the human's next turn begins through its own beginning phase.
   Returns 'paused' when a human-controlled end-step trigger is
   waiting on its target / a look (G.aiEndPaused; call again once
   the stack settles), otherwise 'done'. */
function playAiFinishTurn(G) {
  if (!G.winner && !G.aiEndPaused && !G.aiMain2Paused) {
    G.step = 'main2';
    playLog(G, 'Second main phase.');
    playAiMain(G, 'ai');
    /* v68: the second main can pause on a human event trigger;
       resuming re-enters here and goes straight to the end step. */
    if (!G.winner && (G.pendingStackTarget || G.pendingLook || G.pendingDiscard || G.pendingSearch || G.pendingCounter || G.pendingModeChoice || G.pendingProliferate || G.pendingMillPick)) { G.aiMain2Paused = true; return 'paused'; }
    if (!G.winner && playEndStep(G)) { G.aiEndPaused = true; return 'paused'; }
  } else if (!G.winner && G.aiMain2Paused) {
    G.aiMain2Paused = false;
    if (playEndStep(G)) { G.aiEndPaused = true; return 'paused'; }
  }
  G.aiEndPaused = false;
  if (!G.winner) {
    G.step = 'cleanup';
    const P = G.players.ai;
    while (P.hand.length > 7) {
      let idx = P.hand.findIndex(c => c.isLand);
      if (idx < 0) idx = P.hand.reduce((bi, c, i) => (c.cmc > P.hand[bi].cmc ? i : bi), 0);
      playDiscard(G, 'ai', idx);
    }
    playCleanupStep(G);
  } else {
    playCleanup(G);
  }
  if (!G.winner) {
    G.turn++;
    playStartTurn(G, 'you');
  }
  return 'done';
}

/* v63: hand-grid tile sizing — pure arithmetic (no DOM) so the
   harness can prove the fit. The hand is a wrapped grid, never a
   sideways strip: given the hand size n, the board's inner width
   and the hand zone's height budget (px), and the tile label's
   height allowance, return the tile width that lays all n cards
   out in at most 3 wrapped rows with every card visible — the
   largest width (fewest rows) whose tiles fit BOTH the width per
   column and the height per row, clamped to [34, 68]. If no row
   count fits at 34px the minimum is returned and the hand zone's
   internal vertical scroll remains as a last-resort safety valve
   (it can never scroll sideways: the grid wraps). */
function playHandTileWidth(n, innerW, handH, labelH) {
  const GAP = 7, MINW = 34, MAXW = 68;
  if (!n || n < 1 || !(innerW > 60) || !(handH > 40)) return MAXW;
  let best = 0;
  for (let rows = 1; rows <= 3; rows++) {
    const cols = Math.ceil(n / rows);
    const wCols = (innerW - (cols - 1) * GAP) / cols;
    const wRows = ((handH - (rows - 1) * GAP) / rows - labelH) * 63 / 88;
    const w = Math.min(wCols, wRows, MAXW);
    if (w >= MINW && w > best) best = w;
  }
  return best ? Math.floor(best) : MINW;
}
/* PLAY-ENGINE-END */

/* PLAY-UI-BEGIN — deck building (reads only) + rendering + input.
   Nothing in here writes to Supabase; the only reads are the
   member's own decks, deck_cards and binder_cards, plus Scryfall
   card data fetched the same way the rest of the app fetches it. */
const playUI = {
  game: null, selHand: -1, attackers: new Set(), blocks: {},
  selBlocker: null, pendingCast: null, modeCast: null, deckSizeNote: '', busy: false,
  /* v70: splitCast = the half-chooser for a split card in hand;
     pendingAbility = a multi-part activated-ability cost being
     collected ({ permId, idx, label, stage, sacPermId,
     discardIdxs }). */
  splitCast: null, pendingAbility: null,
  /* v75: pendingCrew = a crew cost being collected by taps
     ({ vehId, picked: [permIds] }) — the Vehicle's panel opens
     it, creature taps toggle the picks, "Crew it" confirms. */
  pendingCrew: null,
  /* v74: attackTargets = { attackerPermId: walkerPermId } —
     which of your chosen attackers are aimed at an enemy
     planeswalker instead of the enemy player (attackers step). */
  attackTargets: {},
  /* v73: xCast = the X picker open for a cast ({ idx, card, x,
     max, faceIdx, commander }) — X is chosen BEFORE the target /
     mode flows, and the pick rides playUI.pendingCast /
     modeCast into playCast. */
  xCast: null,
  selPerm: null, pendingEquip: null, lookBottom: new Set(), deckCommanders: {}, deckCommanderCards: {},
  /* v66: what to do once a paused stack fully settles
     ('attackers' after begin-combat triggers, 'end-turn' after
     end-step triggers, 'after-blocks' / 'to-main2' after combat). */
  afterStack: null
};

/* v66: plain-language names for the game's steps, shown in the
   pinned turn line so Jakson can watch the order working. */
const PLAY_UI_STEP_LABELS = {
  mulligan: 'Opening hand', untap: 'Untap step', upkeep: 'Upkeep step', draw: 'Draw step',
  main1: 'First main phase', 'begin-combat': 'Beginning of combat', attackers: 'Declare attackers',
  blockers: 'Declare blockers', 'first-strike': 'First strike damage', 'combat-damage': 'Combat damage',
  'end-combat': 'End of combat', main2: 'Second main phase', 'end-step': 'End step',
  cleanup: 'Cleanup step', discard: 'Cleanup — discard down to 7', ai: 'Practice AI is playing'
};

/* The practice opponent's commander in Commander mode: one simple
   legendary creature, fetched by name like the rest of its deck. */
const PLAY_AI_COMMANDER = 'Isamaru, Hound of Konda';

/* The practice opponent: real, simple cards fetched from Scryfall by
   name. Basic lands + vanilla-ish creatures; it is NOT built from
   Jakson's collection and is labelled as the practice deck in the UI. */
const PLAY_AI_CREATURES = [
  ['Runeclaw Bear', 3], ['Grizzly Bears', 3], ['Hill Giant', 3], ['Centaur Courser', 3],
  ['Elite Vanguard', 3], ['Savannah Lions', 3], ["Mons's Goblin Raiders", 3], ['Giant Spider', 3],
  ['Air Elemental', 3], ['Serra Angel', 3], ['Bog Imp', 3], ['Craw Wurm', 3]
];
const PLAY_AI_LANDS = [['Plains', 6], ['Island', 4], ['Swamp', 3], ['Mountain', 4], ['Forest', 7]];

async function playFetchByIds(ids) {
  const map = {};
  const unique = Array.from(new Set((ids || []).filter(Boolean)));
  for (let i = 0; i < unique.length; i += 75) {
    const chunk = unique.slice(i, i + 75);
    try {
      const res = await fetch('https://api.scryfall.com/cards/collection', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Accept': 'application/json' },
        body: JSON.stringify({ identifiers: chunk.map(id => ({ id: id })) })
      });
      if (!res.ok) continue;
      const json = await res.json();
      (json.data || []).forEach(c => { map[c.id] = c; });
    } catch (e) { /* missing ids just don't resolve */ }
  }
  return map;
}

async function playFetchByNames(names) {
  const map = {};
  const unique = Array.from(new Set((names || []).filter(Boolean)));
  for (let i = 0; i < unique.length; i += 75) {
    const chunk = unique.slice(i, i + 75);
    try {
      const res = await fetch('https://api.scryfall.com/cards/collection', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Accept': 'application/json' },
        body: JSON.stringify({ identifiers: chunk.map(name => ({ name: name })) })
      });
      if (!res.ok) continue;
      const json = await res.json();
      (json.data || []).forEach(c => { map[c.name] = c; });
    } catch (e) { /* unresolved names are skipped by the builder */ }
  }
  return map;
}

async function playOwnedById() {
  const { data } = await sb.from('binder_cards')
    .select('scryfall_id, quantity').eq('owner_id', state.user.id);
  const map = {};
  (data || []).forEach(c => { if (c.scryfall_id) map[c.scryfall_id] = (map[c.scryfall_id] || 0) + (c.quantity || 1); });
  return map;
}

/* One of his saved decks, quantities capped by the copies he
   actually owns (per printing). Phase 1.5: the commander board is
   returned separately (commanderCards) so Commander mode can start
   the commander in the command zone; in Regular mode the caller
   shuffles them into the library like v60 did. */
async function playBuildSavedDeck(deckId) {
  const { data: rows, error } = await sb.from('deck_cards')
    .select('scryfall_id, quantity, board').eq('deck_id', deckId);
  if (error) throw error;
  const wantedMain = {}, wantedCmd = {};
  (rows || []).forEach(r => {
    if (!r.scryfall_id) return;
    if (r.board === 'main') wantedMain[r.scryfall_id] = (wantedMain[r.scryfall_id] || 0) + (r.quantity || 1);
    else if (r.board === 'commander') wantedCmd[r.scryfall_id] = (wantedCmd[r.scryfall_id] || 0) + (r.quantity || 1);
  });
  const ids = Object.keys(wantedMain).concat(Object.keys(wantedCmd));
  const byId = await playFetchByIds(ids);
  const owned = await playOwnedById();
  const cards = playBuildLibrary(ids.filter(id => wantedMain[id] && byId[id]).map(id => ({ card: byId[id], qty: wantedMain[id] })), owned);
  const commanderCards = playBuildLibrary(ids.filter(id => wantedCmd[id] && byId[id]).map(id => ({ card: byId[id], qty: wantedCmd[id] })), owned);
  const wantedTotal = ids.reduce((s, id) => s + (wantedMain[id] || 0) + (wantedCmd[id] || 0), 0);
  return { cards: cards, commanderCards: commanderCards, wantedTotal: wantedTotal };
}

/* Auto-built test deck from the Main Collection: basics and other
   lands for the mana base, creatures and mechanically simple spells
   for the rest, never more copies than he owns (max 4 of a name,
   basics exempt). */
async function playBuildAutoDeck() {
  let binders = state.binders || [];
  if (!binders.length) {
    const { data } = await sb.from('binders').select('*').eq('owner_id', state.user.id);
    binders = data || [];
  }
  const main = binders.find(b => b.is_main);
  if (!main) throw new Error('No Main Collection found.');
  const { data: rows, error } = await sb.from('binder_cards')
    .select('scryfall_id, quantity').eq('binder_id', main.id);
  if (error) throw error;
  const ownedQty = {};
  (rows || []).forEach(r => { if (r.scryfall_id) ownedQty[r.scryfall_id] = (ownedQty[r.scryfall_id] || 0) + (r.quantity || 1); });
  const ids = Object.keys(ownedQty);
  const byId = await playFetchByIds(ids);
  const TARGET = 40, LAND_TARGET = 16;
  const picked = {}; // scryfall_id -> qty picked
  const nameCount = {};
  function take(id, maxQty) {
    const raw = byId[id];
    if (!raw) return 0;
    const norm = playNormalizeCard(raw);
    const isBasic = /\bBasic\b/.test(norm.typeLine);
    const room = isBasic ? Infinity : Math.max(0, 4 - (nameCount[norm.name] || 0));
    const n = Math.max(0, Math.min(ownedQty[id] || 0, maxQty, room));
    if (n > 0) { picked[id] = (picked[id] || 0) + n; nameCount[norm.name] = (nameCount[norm.name] || 0) + n; }
    return n;
  }
  const lands = ids.filter(id => byId[id] && playNormalizeCard(byId[id]).isLand)
    .sort((a, b) => (/\bBasic\b/.test(byId[b].type_line || '') ? 1 : 0) - (/\bBasic\b/.test(byId[a].type_line || '') ? 1 : 0));
  let landCount = 0;
  for (let i = 0; i < lands.length && landCount < LAND_TARGET; i++) landCount += take(lands[i], LAND_TARGET - landCount);
  const creatures = ids.filter(id => byId[id] && !picked[id])
    .map(id => playNormalizeCard(byId[id]))
    .filter(n => n.isCreature)
    .sort((a, b) => a.cmc - b.cmc)
    .map(n => ids.find(id => byId[id] && byId[id].name === n.name));
  let total = Object.keys(picked).reduce((s, id) => s + picked[id], 0);
  for (let i = 0; i < creatures.length && total < TARGET; i++) {
    if (creatures[i]) total += take(creatures[i], TARGET - total);
  }
  if (total < TARGET) { // top up with simple spells, then anything nonland
    const spells = ids.filter(id => byId[id] && !picked[id])
      .map(id => playNormalizeCard(byId[id]))
      .filter(n => !n.isLand && (n.isInstant || n.isSorcery) && playParseEffect(n).kind !== 'none')
      .map(n => ids.find(id => byId[id] && byId[id].name === n.name));
    for (let i = 0; i < spells.length && total < TARGET; i++) {
      if (spells[i]) total += take(spells[i], TARGET - total);
    }
  }
  const entries = Object.keys(picked).map(id => ({ card: byId[id], qty: picked[id] }));
  const cards = playBuildLibrary(entries, ownedQty);
  return { cards: cards, wantedTotal: cards.length };
}

/* Returns {cards, commander}: in Commander mode the AI also gets a
   simple legendary as its commander (59 library cards + commander);
   in Regular mode it is the plain 60-card practice deck. */
async function playBuildAiDeck(commanderMode) {
  const names = PLAY_AI_CREATURES.concat(PLAY_AI_LANDS).map(x => x[0]);
  if (commanderMode) names.push(PLAY_AI_COMMANDER);
  const byName = await playFetchByNames(names);
  const out = [];
  PLAY_AI_CREATURES.concat(PLAY_AI_LANDS).forEach(([name, qty]) => {
    const raw = byName[name];
    if (!raw) return;
    for (let i = 0; i < qty; i++) out.push(playNormalizeCard(raw));
  });
  let commander = null;
  if (commanderMode && byName[PLAY_AI_COMMANDER]) {
    commander = playNormalizeCard(byName[PLAY_AI_COMMANDER]);
    if (out.length) out.pop(); // keep the practice deck at 60 cards total
  }
  return { cards: out, commander: commander };
}

async function loadPlaySetup() {
  if (playUI.game) { renderPlay(); return; }
  const box = $('#play-deck-options');
  const status = $('#play-setup-status');
  if (!box) return;
  box.innerHTML = '<p class="muted">Loading your decks…</p>';
  try {
    const { data: decks, error } = await sb.from('decks')
      .select('*').eq('owner_id', state.user.id).order('created_at', { ascending: true });
    if (error) throw error;
    const counts = {};
    playUI.deckCommanders = {};
    playUI.deckCommanderCards = {};
    if ((decks || []).length) {
      const { data: dc } = await sb.from('deck_cards')
        .select('deck_id, quantity, board, scryfall_id').eq('owner_id', state.user.id);
      const cmdrIds = {};
      (dc || []).forEach(c => {
        if (c.board === 'main' || c.board === 'commander') counts[c.deck_id] = (counts[c.deck_id] || 0) + (c.quantity || 1);
        if (c.board === 'commander') {
          playUI.deckCommanders[c.deck_id] = (playUI.deckCommanders[c.deck_id] || 0) + (c.quantity || 1);
          if (c.scryfall_id) (cmdrIds[c.deck_id] = cmdrIds[c.deck_id] || []).push(c.scryfall_id);
        }
      });
      /* v63: resolve the commander-board cards (the same cards the
         v61 deck builder puts in the command zone) so the setup row
         can show the commander's picture and name. Best-effort: if
         a commander can't be fetched, the row falls back to the
         plain "(has a commander)" note below. */
      const allCmdrIds = Object.keys(cmdrIds).reduce((a, k) => a.concat(cmdrIds[k]), []);
      if (allCmdrIds.length) {
        try {
          const byId = await playFetchByIds(allCmdrIds);
          Object.keys(cmdrIds).forEach(deckId => {
            const cards = cmdrIds[deckId].map(id => byId[id]).filter(Boolean).map(r => playNormalizeCard(r));
            if (cards.length) playUI.deckCommanderCards[deckId] = cards;
          });
        } catch (e) { /* setup still renders with the fallback note */ }
      }
    }
    let html = '';
    (decks || []).forEach((d, i) => {
      const n = counts[d.id] || 0;
      const cmdrs = playUI.deckCommanderCards[d.id] || [];
      let cmdrHtml = '';
      if (cmdrs.length) {
        cmdrHtml = '<span class="play-deck-cmdr">' +
          cmdrs.slice(0, 2).map(c => '<span class="play-tile play-cmdr-thumb">' + playTileArt(c) + '</span>').join('') +
          '<span>Commander: <strong>' + cmdrs.slice(0, 2).map(c => esc(c.name)).join(' & ') + '</strong></span></span>';
      } else if (playUI.deckCommanders[d.id]) {
        cmdrHtml = ' <span class="muted">(has a commander)</span>';
      }
      html += '<label class="play-deck-row">' +
        '<input type="radio" name="play-deck-choice" value="' + esc(d.id) + '"' + (i === 0 ? ' checked' : '') + '>' +
        '<span><strong>' + esc(d.name) + '</strong> — ' + n + ' cards' +
        (n < 20 ? ' <span class="muted">(too small to play — a game needs at least 20)</span>' : '') +
        (n > 0 && n < 60 ? ' <span class="muted">(plays as a ' + n + '-card deck)</span>' : '') +
        cmdrHtml +
        '</span></label>';
    });
    html += '<label class="play-deck-row">' +
      '<input type="radio" name="play-deck-choice" value="auto"' + ((decks || []).length ? '' : ' checked') + '>' +
      '<span><strong>Auto-build a test deck</strong> from my Main Collection (40 cards — lands, creatures and simple spells I own)</span></label>';
    box.innerHTML = html || '<p class="empty">No decks yet — the auto-build option still works.</p>';
    if (status) status.textContent = '';
  } catch (err) {
    box.innerHTML = '';
    if (status) status.textContent = 'Could not load your decks: ' + friendlyError(err);
  }
}

async function playStartGame() {
  if (playUI.busy) return;
  const status = $('#play-setup-status');
  const choice = document.querySelector('input[name="play-deck-choice"]:checked');
  if (!choice) { if (status) status.textContent = 'Pick a deck first.'; return; }
  const modeChoice = document.querySelector('input[name="play-mode-choice"]:checked');
  let mode = modeChoice ? modeChoice.value : 'regular';
  playUI.busy = true;
  if (status) status.textContent = 'Building the decks — fetching card data from Scryfall…';
  try {
    let built, label;
    if (choice.value === 'auto') {
      built = await playBuildAutoDeck();
      built.commanderCards = [];
      label = 'Auto-built test deck from your Main Collection';
    } else {
      built = await playBuildSavedDeck(choice.value);
      const deck = (state.decks || []).find(d => String(d.id) === String(choice.value));
      label = deck ? deck.name : 'Your deck';
    }
    let youCommander = null;
    let modeNote = '';
    if (mode === 'commander') {
      if (built.commanderCards && built.commanderCards.length) {
        youCommander = built.commanderCards[0];
        if (built.commanderCards.length > 1) {
          built.cards = built.cards.concat(built.commanderCards.slice(1));
          modeNote = ' Extra commander-board cards were shuffled into the library.';
        }
      } else {
        mode = 'regular';
        modeNote = ' That deck has no commander on its commander board, so this game runs as Regular (20 life, no command zone).';
      }
    } else {
      built.cards = built.cards.concat(built.commanderCards || []);
    }
    if (built.cards.length < 20) {
      if (status) status.textContent = 'That deck only gives ' + built.cards.length + ' playable cards from your collection (a game needs at least 20). Cards the deck lists but you don’t own copies of are left out.';
      return;
    }
    const aiBuilt = await playBuildAiDeck(mode === 'commander');
    if (aiBuilt.cards.length < 20) {
      if (status) status.textContent = 'Could not build the practice opponent’s deck — Scryfall did not answer. Check your connection and try again.';
      return;
    }
    playUI.game = playNewGame(built.cards, aiBuilt.cards, { mode: mode, youCommander: youCommander, aiCommander: aiBuilt.commander });
    playUI.deckSizeNote = (mode === 'commander' ? 'Commander game — 40 life, commander in the command zone. ' : 'Regular game — 20 life, no commander. ') +
      label + ' — ' + built.cards.length + ' cards in the library' +
      (built.wantedTotal > built.cards.length + (youCommander ? 1 : 0) ? ' (' + (built.wantedTotal - built.cards.length - (youCommander ? 1 : 0)) + ' listed copies left out — you don’t own them)' : '') +
      '. Practice AI — 60-card practice deck (basic lands + simple creatures, not from your collection).' + modeNote;
    playUI.game.log.push(playUI.deckSizeNote);
    playUI.selHand = -1; playUI.attackers = new Set(); playUI.blocks = {}; playUI.selBlocker = null; playUI.pendingCast = null; playUI.modeCast = null;
    playUI.splitCast = null; playUI.pendingAbility = null;
    playUI.selPerm = null; playUI.pendingEquip = null; playUI.pendingCrew = null; playUI.lookBottom = new Set();
    $('#play-setup').hidden = true;
    $('#play-game').hidden = false;
    playLockScroll(true);
    renderPlay();
  } catch (err) {
    if (status) status.textContent = 'Could not start the game: ' + friendlyError(err);
  } finally {
    playUI.busy = false;
  }
}

/* Phase 1.5, per Jakson: NO scrolling while playing. While a game
   is up, the page becomes one fixed board sized to the viewport
   (see the play-locked / play-active rules in styles.css); the
   setup screen scrolls normally.
   v62 hardening — Jakson's phone STILL scrolled under the v61 lock:
   v61 set overflow:hidden on <body> only, but on phones the
   document scroller is <html>, so the page underneath kept moving.
   Now the lock class goes on BOTH elements (with overscroll-behavior:
   none in CSS), and a touchmove guard swallows any drag that does
   not start inside one of the board's own scroll strips (the two
   battlefields, the hand, the look panel, the actions box, the log,
   the zoom card), so the board itself can never be dragged around.
   The lock is applied once in playStartGame and removed only in
   playQuitGame — nothing else in the app touches these classes. */
function playTouchGuard(e) {
  if (e.target && e.target.closest &&
      e.target.closest('#play-ai-field, #play-you-field, #play-hand, #play-look, .play-actions, .play-log, .play-zoom-card')) return;
  /* v65: drags that start on the v64 board chrome — the .play-half
     panels, the .play-divider band, and the bars/zones inside the
     halves — are swallowed explicitly here, like every other
     surface that is not one of the board's own scroll strips. The
     panels are layout, never scroll pockets: in v64 a drag on a
     panel could still nudge a crushed field underneath it. */
  if (e.target && e.target.closest && e.target.closest('.play-half, .play-divider')) { e.preventDefault(); return; }
  e.preventDefault();
}
function playLockScroll(on) {
  document.documentElement.classList.toggle('play-locked', !!on);
  document.body.classList.toggle('play-locked', !!on);
  const page = $('#page-play');
  if (page) page.classList.toggle('play-active', !!on);
  if (on) document.addEventListener('touchmove', playTouchGuard, { passive: false });
  else document.removeEventListener('touchmove', playTouchGuard);
}

function playQuitGame() {
  playUI.game = null;
  playUI.selHand = -1; playUI.pendingCast = null; playUI.attackers = new Set(); playUI.blocks = {}; playUI.selBlocker = null; playUI.modeCast = null;
  playUI.splitCast = null; playUI.pendingAbility = null;
  playUI.selPerm = null; playUI.pendingEquip = null; playUI.pendingCrew = null; playUI.lookBottom = new Set();
  const zoom = $('#play-zoom'); if (zoom) zoom.hidden = true;
  const look = $('#play-look'); if (look) look.hidden = true;
  playLockScroll(false);
  $('#play-game').hidden = true;
  $('#play-setup').hidden = false;
  loadPlaySetup();
}

/* ---------- rendering ---------- */
function playTileLabel(pm, P) {
  const c = pm.card;
  let s = c.name;
  if (pm.isCommander) s += ' ★';
  if (c.isCreature) s += ' · ' + playEffPower(pm) + '/' + playEffToughness(pm);
  /* v74: a planeswalker's loyalty is its health — it rides the
     tile label like a creature's power/toughness does. */
  if (c.isPlaneswalker) s += ' · ' + (pm.loyalty != null ? pm.loyalty : (c.loyalty || 0)) + ' loyalty';
  if (pm.counters) s += ' · +' + pm.counters + ' counter' + (pm.counters > 1 ? 's' : '');
  if (pm.minusCounters) s += ' · -' + pm.minusCounters + ' counter' + (pm.minusCounters > 1 ? 's' : '');
  /* v75: a Saga's lore counters ride the label (chapter
     playNumRoman(lore) of sagaMax), and a crewed Vehicle says
     so (its P/T above comes from the derived creature card). */
  if (pm.lore != null) s += ' · ' + pm.lore + ' lore';
  if (pm.crewed) s += ' · crewed';
  if (P && pm.attachedTo != null) {
    const host = P.battlefield.find(x => x.id === pm.attachedTo);
    if (host) s += ' · on ' + host.card.name;
  }
  if (P && pm.attachedToPlayer) s += ' · on ' + (pm.attachedToPlayer === 'you' ? 'you' : 'the Practice AI');
  if (P && c.isCreature && P.battlefield.some(x => x.attachedTo === pm.id && x.card.isEquipment)) s += ' · equipped';
  if (P && c.isCreature && P.battlefield.some(x => x.attachedTo === pm.id && x.card.isAura)) s += ' · enchanted';
  if (pm.tapped) s += ' · tapped';
  if (pm.damage) s += ' · ' + pm.damage + ' dmg';
  if (pm.sick && c.isCreature) s += ' · sick';
  return s;
}

/* v62: every Play tile renders through this fixed-shape picture box.
   The box keeps the card aspect ratio whether or not the image has
   loaded, the card NAME is always rendered as text inside it, and
   the <img> (eager — never lazy, so a hand card starts loading the
   moment it is dealt) fills the box on top of the name once it
   arrives. A tile can never collapse to zero size waiting on an
   image, which is what made the opening hand invisible in v61. */
function playTileArt(c, badge) {
  return '<span class="play-tile-art"><span class="play-tile-artname">' + esc(c.name) + '</span>' +
    (c.image ? '<img src="' + esc(c.image) + '" alt="" decoding="async">' : '') +
    (badge ? '<span class="play-tile-kw">' + esc(badge) + '</span>' : '') + '</span>';
}

/* v67: compact keyword hints on battlefield tiles — short forms
   along the bottom edge of the art box (an overlay, so the tile's
   size never changes), with the full keyword words in the tile's
   title and in the zoom view. Effective keywords: the creature's
   own plus anything its Equipment grants. */
const PLAY_KW_SHORT = {
  'flying': 'FLY', 'reach': 'RCH', 'haste': 'HST', 'vigilance': 'VIG', 'trample': 'TRM',
  'lifelink': 'LIFE', 'deathtouch': 'DT', 'menace': 'MEN', 'defender': 'DEF',
  'indestructible': 'IND', 'first strike': 'FS', 'double strike': 'DS', 'fear': 'FEAR',
  'intimidate': 'INT', 'skulk': 'SKULK', 'shadow': 'SHDW', 'horsemanship': 'HORSE',
  'hexproof': 'HEX', 'shroud': 'SHRD', 'protection': 'PROT', 'unblockable': 'UNBLK'
};
function playKwBadge(pm) {
  if (!pm.card.isCreature) return '';
  return playKwOf(pm).map(k => PLAY_KW_SHORT[k] || k.toUpperCase()).join(' · ');
}
function playKwWords(keywords, protection) {
  return (keywords || []).map(k => k === 'protection'
    ? 'Protection from ' + (protection || []).join(', ')
    : (PLAY_KEYWORD_INFO[k] || k)).join(', ');
}
function playKwTitle(pm) {
  const kws = playKwOf(pm);
  if (!kws.length) return '';
  return 'Keywords: ' + playKwWords(kws, playProtList(pm));
}

function playPermTile(pm, side, extraClass, P) {
  const c = pm.card;
  const kwTitle = c.isCreature ? playKwTitle(pm) : '';
  return '<button type="button" class="play-tile' + (pm.tapped ? ' tapped' : '') + (extraClass ? ' ' + extraClass : '') +
    '"' + (kwTitle ? ' title="' + esc(kwTitle) + '"' : '') + ' data-pact="perm" data-side="' + side + '" data-pid="' + pm.id + '">' +
    playTileArt(c, playKwBadge(pm)) +
    '<span class="play-tile-label">' + esc(playTileLabel(pm, P)) + '</span></button>';
}

function playFieldHtml(P, side) {
  const lands = P.battlefield.filter(pm => pm.card.isLand);
  const others = P.battlefield.filter(pm => !pm.card.isLand);
  const othersRow = others.length ? '<div class="play-row">' + others.map(pm => {
    let cls = '';
    const G = playUI.game;
    if (G && G.step === 'attackers' && side === 'you' && playUI.attackers.has(pm.id)) cls = 'sel';
    if (G && G.step === 'blockers' && side === 'you' && playUI.selBlocker === pm.id) cls = 'sel';
    if (G && G.step === 'blockers' && side === 'you' && playUI.blocks[pm.id]) cls = 'blocking';
    if (G && G.step === 'blockers' && side === 'ai' && Object.keys(playUI.blocks).some(bid => playUI.blocks[bid] === pm.id)) cls = 'blocked';
    if (G && (G.step === 'main1' || G.step === 'main2') && side === 'you' && playUI.selPerm === pm.id) cls = 'sel';
    /* v74: while you are choosing attackers, an enemy
       planeswalker your chosen attackers are aimed at is lit
       like a selection — the aim is visible before you commit. */
    if (G && G.step === 'attackers' && side === 'ai' && pm.card.isPlaneswalker && playUI.attackTargets &&
      Object.keys(playUI.attackTargets).some(k => playUI.attackTargets[k] === pm.id)) cls = 'sel';
    return playPermTile(pm, side, cls, P);
  }).join('') + '</div>' : '';
  const landsRow = lands.length ? '<div class="play-row play-lands">' + lands.map(pm => playPermTile(pm, side, '', P)).join('') + '</div>' : '';
  /* v64: presentation order mirrors a real duel across the table.
     The opponent's half shows their lands at the BACK (top, furthest
     from the divider) and their creatures on the front line (just
     above the divider); your half shows your creatures on the front
     line (just below the divider) and your lands behind them. The
     two creature rows face each other across the divider. Only the
     render order changes — the permanents and game state are the
     same objects either way. */
  const html = side === 'ai' ? landsRow + othersRow : othersRow + landsRow;
  /* v75: cards waiting "on an adventure" in exile get a
     visible strip of their own (exile otherwise has no display
     at all) — the creature face's name, ready to be cast from
     the actions panel. */
  const G2 = playUI.game;
  const advs = G2 && G2.adventures ? G2.adventures.filter(a => a.who === side && P.exile.indexOf(a.card) >= 0) : [];
  const advRow = advs.length ? '<div class="play-row play-adv-row"><span class="play-zone-label">On an adventure:</span>' + advs.map(a => {
    const creature = a.card.faces ? a.card.faces[0] : a.card;
    return '<span class="play-tile play-zone-tile">' + playTileArt(a.card) + '<span class="play-tile-label">' + esc(creature.name) + ' · in exile</span></span>';
  }).join('') + '</div>' : '';
  return (html || '<p class="muted small play-none">Nothing on the battlefield yet.</p>') + advRow;
}

/* The command zone strip for one player (Commander mode only):
   shows the commander waiting there, or notes it is on the field. */
function playZoneHtml(P, side) {
  const G = playUI.game;
  if (!G || G.mode !== 'commander') return '';
  const foe = side === 'you' ? 'ai' : 'you';
  const cd = P.cmdrDmgFrom[foe] || 0;
  let html = '<span class="play-zone-label">Command zone:</span>';
  if (P.commandZone) {
    const c = P.commandZone;
    html += '<button type="button" class="play-tile play-zone-tile" data-pact="zone" data-side="' + side + '">' +
      playTileArt(c) +
      '<span class="play-tile-label">' + esc(c.name) + ' ★' + (P.commanderCasts ? ' · tax +{' + (2 * P.commanderCasts) + '}' : '') + '</span></button>' +
      /* v65: on the compressed board the zone tile's own label is
         hidden, so the commander's name and the tax ride as plain
         spans beside the tile and are never lost. */
      '<span class="small">' + esc(c.name) + ' ★</span>' +
      (P.commanderCasts ? '<span class="muted small">tax +{' + (2 * P.commanderCasts) + '}</span>' : '');
  } else {
    html += '<span class="muted small">commander is on the battlefield</span>';
  }
  if (cd > 0) html += '<span class="play-cmdr-dmg">Commander damage taken: ' + cd + ' / 21</span>';
  return html;
}

function playBarHtml(P, side) {
  return '<button type="button" class="play-bar-main" data-pact="player" data-side="' + side + '">' +
    '<span class="play-bar-name">' + esc(P.name) + '</span>' +
    '<span class="play-life">' + P.life + ' life</span>' +
    /* v73: counters ON the player (rad) show in the bar — a
       player should never have to guess why they're milling. */
    (Object.keys(playPlayerCounters(P)).filter(k => P.counters[k] > 0).map(k =>
      '<span class="small"><strong>' + (k === 'rad' ? '☢ ' : '') + k.charAt(0).toUpperCase() + k.slice(1) + ' counters: ' + P.counters[k] + '</strong></span>').join('')) +
    '<span class="muted small">Library ' + P.library.length + ' · Hand ' + P.hand.length + ' · Graveyard ' + P.graveyard.length + '</span></button>';
}

/* The look-at-the-top-N panel: shown while G.pendingLook is set.
   Tap cards to mark them for the bottom; Done puts the marked ones
   under the library and leaves the rest on top in the same order. */
function renderPlayLook() {
  const G = playUI.game;
  const box = $('#play-look');
  if (!box) return;
  if (G && G.pendingSearch) { renderPlaySearch(box); return; }
  if (G && G.pendingGravePick) { renderPlayGravePick(box); return; }
  if (G && G.pendingProliferate) { box.hidden = false; renderPlayProliferate(box); return; } /* v73 */
  if (G && G.pendingMillPick) { box.hidden = false; renderPlayMillPick(box); return; } /* v73 */
  if (!G || !G.pendingLook) { box.hidden = true; box.innerHTML = ''; return; }
  const cards = playPeekTop(G, 'you', G.pendingLook.n);
  /* v76: pickLand mode — the look-and-take-a-land panel. Tap a
     LAND to choose it for the battlefield (tapped); everything
     else goes on the bottom when Done is tapped. Non-lands
     can't be picked and say so on their label. */
  if (G.pendingLook.pickLand) {
    box.innerHTML = '<p><strong>' + esc(G.pendingLook.cardName) + '</strong> — the top ' + cards.length + ' cards of your library. ' +
      'Tap a <strong>land</strong> to put it onto the battlefield tapped; the rest go on the <strong>bottom</strong>. ' +
      'Done with no land picked puts them all on the bottom.</p>' +
      '<div class="play-row">' + cards.map((c, i) =>
        '<button type="button" class="play-tile play-hand-tile' + (G.pendingLook.pickIdx === i ? ' sel' : '') + '" data-pact="look" data-idx="' + i + '">' +
        playTileArt(c) +
        '<span class="play-tile-label">' + esc(c.name) + (G.pendingLook.pickIdx === i ? ' · → battlefield (tapped)' : (c.isLand ? ' · land — tap to take it' : ' · not a land')) + '</span></button>'
      ).join('') + '</div>' +
      '<div class="row wrap gap"><button type="button" class="btn btn-accent" data-pact="btn" data-act="look-done">Done</button></div>';
    box.hidden = false;
    return;
  }
  box.innerHTML = '<p><strong>' + esc(G.pendingLook.cardName) + '</strong> — the top ' + cards.length + ' cards of your library. ' +
    'Tap any you want on the <strong>bottom</strong>; the rest stay on top in this order.</p>' +
    '<div class="play-row">' + cards.map((c, i) =>
      '<button type="button" class="play-tile play-hand-tile' + (playUI.lookBottom.has(i) ? ' sel' : '') + '" data-pact="look" data-idx="' + i + '">' +
      playTileArt(c) +
      '<span class="play-tile-label">' + esc(c.name) + (playUI.lookBottom.has(i) ? ' · → bottom' : ' · stays on top') + '</span></button>'
    ).join('') + '</div>' +
    '<div class="row wrap gap"><button type="button" class="btn btn-accent" data-pact="btn" data-act="look-done">Done</button></div>';
  box.hidden = false;
}

/* v69: the library-search picker, in the look panel's place. Every
   legal card in the library is a tile; tapping toggles the pick
   (the engine caps the count). Pick order is shown on the tile —
   it decides the Cultivate split: first pick to the battlefield,
   second to the hand. Done is always available: finding fewer
   cards than the spell asks for — even none — is legal. */
function renderPlaySearch(box) {
  const G = playUI.game;
  const pend = G.pendingSearch;
  const eff = pend.effect;
  const destLabel = d => d.to === 'hand' ? '→ your hand' : '→ battlefield' + (d.tapped ? ' (tapped)' : '');
  box.innerHTML = '<p><strong>' + esc(pend.sourceName) + '</strong> — search your library for ' +
    (eff.upTo ? 'up to ' : '') + eff.count + ' ' + esc(playSearchFilterNoun(eff.filter)) + ' card' + (eff.count > 1 ? 's' : '') + '. ' +
    'Tap to pick (' + pend.picks.length + ' of ' + eff.count + ' picked)' +
    (eff.dests.length > 1 ? ' — pick order matters: 1st ' + destLabel(eff.dests[0]) + ', 2nd ' + destLabel(eff.dests[1]) + '.' :
      ' — picked cards go ' + destLabel(eff.dests[0]) + '.') + '</p>' +
    '<div class="play-row">' + pend.choices.map((c, i) => {
      const pickIx = pend.picks.indexOf(c);
      return '<button type="button" class="play-tile play-hand-tile' + (pickIx >= 0 ? ' sel' : '') + '" data-pact="search" data-idx="' + i + '">' +
        playTileArt(c) +
        '<span class="play-tile-label">' + esc(c.name) + (pickIx >= 0 ? ' · pick #' + (pickIx + 1) : '') + '</span></button>';
    }).join('') + '</div>' +
    '<div class="row wrap gap"><button type="button" class="btn btn-accent" data-pact="btn" data-act="search-done">Done — shuffle</button></div>';
  box.hidden = false;
}

/* v72: the graveyard picker for an ETB reanimation trigger, in
   the look panel's place (same panel discipline as the library
   search). Every legal card is a tile — your graveyard first,
   the Practice AI's too when the text says "a graveyard".
   Tapping one IS the pick: the card leaves the graveyard and
   goes where the effect says. There is no Done button — the
   trigger must choose a legal target while one exists. */
function renderPlayGravePick(box) {
  const G = playUI.game;
  const pend = G.pendingGravePick;
  box.innerHTML = '<p><strong>' + esc(pend.sourceName) + '</strong> — return one card from ' +
    (pend.graveScope === 'any' ? 'a graveyard' : 'your graveyard') + ' to ' +
    (pend.dest === 'battlefield' ? 'the battlefield' : 'your hand') + '. Tap the card to pick it:</p>' +
    '<div class="play-row">' + pend.candidates.map((cand, i) =>
      '<button type="button" class="play-tile play-hand-tile" data-pact="grave" data-idx="' + i + '">' +
      playTileArt(cand.card) +
      '<span class="play-tile-label">' + esc(cand.card.name) + (cand.player === 'ai' ? ' · Practice AI’s graveyard' : '') + '</span></button>'
    ).join('') + '</div>';
  box.hidden = false;
}

/* v73: the proliferate chooser — every counter-bearing object
   (permanents with +1/+1 or -1/-1 counters, players with rad)
   as a toggle tile. Ticked objects get another counter of each
   kind they already have when Done is tapped; unticking is how
   a player declines for that object (proliferate is a choice,
   object by object). */
function renderPlayProliferate(box) {
  const G = playUI.game, pend = G.pendingProliferate;
  const objs = playProliferateObjects(G);
  let html = '<p><strong>' + esc(pend.label) + '</strong> — proliferate: choose what gets another counter of each kind already there.</p><div class="play-row">';
  objs.forEach(o => {
    const on = pend.chosen.indexOf(o.key) >= 0;
    html += '<button type="button" class="play-tile play-hand-tile' + (on ? ' sel' : '') + '" data-pact="prolif" data-key="' + esc(o.key) + '">' +
      '<span class="play-tile-label">' + esc(o.name) + '<br><span class="muted small">' + (o.type === 'player'
        ? 'player — ' + o.counterKind + ' counters: ' + playGetPlayerCounter(G.players[o.player], o.counterKind)
        : o.kinds.map(k => k === 'plus' ? '+1/+1' : '-1/-1').join(' and ') + ' counter' + (o.kinds.length > 1 ? 's' : '')) +
      (on ? ' · ✓ gets another' : '') + '</span></span></button>';
  });
  html += '</div><div class="play-actions">' +
    '<button type="button" class="btn btn-primary" data-pact="btn" data-act="prolif-done">Proliferate the ticked ones</button></div>';
  box.innerHTML = html;
  box.hidden = false;
}

/* v73: The Wise Mothman's mill pick — an instruction panel; the
   picks themselves are taps on creatures, routed by
   playHandlePermTap while G.pendingMillPick stands ("up to X
   target creatures" — any player's creatures are legal picks,
   and finishing early is legal too). */
function renderPlayMillPick(box) {
  const pend = playUI.game.pendingMillPick;
  box.innerHTML = '<p><strong>' + esc(pend.label) + '</strong> — ' +
    pend.remaining + ' +1/+1 counter' + (pend.remaining === 1 ? '' : 's') + ' to place: tap creatures on the battlefield to give each one a counter, or finish early.</p>' +
    '<div class="play-actions"><button type="button" class="btn btn-primary" data-pact="btn" data-act="millpick-done">Done placing counters</button></div>';
  box.hidden = false;
}

function renderPlay() {
  const G = playUI.game;
  if (!G) return;
  const you = G.players.you, ai = G.players.ai;
  $('#play-ai-bar').innerHTML = playBarHtml(ai, 'ai');
  $('#play-you-bar').innerHTML = playBarHtml(you, 'you');
  const aiZone = $('#play-ai-zone'), youZone = $('#play-you-zone');
  if (aiZone) { aiZone.innerHTML = playZoneHtml(ai, 'ai'); aiZone.hidden = G.mode !== 'commander'; }
  if (youZone) { youZone.innerHTML = playZoneHtml(you, 'you'); youZone.hidden = G.mode !== 'commander'; }
  $('#play-ai-field').innerHTML = playFieldHtml(ai, 'ai');
  $('#play-you-field').innerHTML = playFieldHtml(you, 'you');
  renderPlayLook();
  /* v62: play-mid lives in the pinned top bar now, so it carries only
     the turn line; the long deck-size note was pushed into the game
     log once at start (see playStartGame).
     v66: the turn line also names the current phase/step, so the
     turn structure is visible as it runs, plus a compact stack
     indicator while anything sits on the stack. */
  $('#play-mid').innerHTML = '<span class="play-turn">Turn ' + G.turn + ' — ' +
    (G.step === 'over' ? 'game over' : (G.active === 'you' ? 'your turn' : 'Practice AI’s turn')) +
    (G.step !== 'over' && PLAY_UI_STEP_LABELS[G.step] ? ' · ' + PLAY_UI_STEP_LABELS[G.step] : '') +
    (G.stack && G.stack.length ? ' · ⧉ Stack: ' + G.stack.length : '') + '</span>';
  const hand = $('#play-hand');
  /* v63: the hand is a wrapped grid — size its tiles from the hand
     count and the live viewport so every card stays visible at
     once (see playHandTileWidth). The hand zone's height budget
     matches its CSS max-height (v65: 15dvh — the v65 board-fit
     compression; the label allowance is the capped 30px the
     play-active label rule now guarantees). */
  hand.style.setProperty('--htw', playHandTileWidth(
    you.hand.length, Math.max(200, window.innerWidth - 16),
    Math.round(window.innerHeight * 0.15), 30) + 'px');
  hand.innerHTML = you.hand.map((c, i) => {
    const cls = (i === playUI.selHand) ? 'sel' : '';
    return '<button type="button" class="play-tile play-hand-tile ' + cls + '" data-pact="hand" data-idx="' + i + '">' +
      playTileArt(c) +
      '<span class="play-tile-label">' + esc(c.name) + (c.manaCost ? ' · ' + esc(c.manaCost) : '') + '</span></button>';
  }).join('') || '<p class="muted small play-none">Your hand is empty.</p>';
  renderPlayActions();
  const log = $('#play-log');
  log.innerHTML = G.log.slice(-60).map(m => '<div>' + esc(m) + '</div>').join('');
  log.scrollTop = log.scrollHeight;
}

/* v70: the activated-ability buttons for one of your permanents
   — one per ability usable RIGHT NOW in the current window,
   labelled with its cost and effect in plain words ("Tap: deal 1
   damage"). An ability whose cost cannot be paid exactly, or
   whose timing restriction does not fit, is simply not offered.
   v71: the listing and the activation run the SAME checks
   (playActivatedOptions mirrors playActivateAbility's timing,
   once-per-turn, tap and full-cost validation), so a listed
   ability is always usable in the window it is listed in; if
   the board changes between render and tap, the tap answers
   with the reason on screen instead of silence. */
function playAbilityButtonsHtml(G, pm, ctx) {
  const opts = playActivatedOptions(G, 'you', pm, ctx);
  if (!opts.length) return '';
  return opts.map(o => '<button type="button" class="btn btn-accent" data-pact="btn" data-act="activate" data-pid="' + pm.id + '" data-aidx="' + o.idx + '">' +
    esc(o.ab.label) + (o.ab.partial ? ' <span class="muted">(partly manual)</span>' : '') + '</button>').join('');
}

/* v70: finish collecting an activated ability's choices and use
   it. Shared by the 'activate' button (no choices needed) and
   the last tap of a multi-part cost (sacrifice / discard /
   target). */
function playFinishPendingAbility() {
  const G = playUI.game;
  const pa = playUI.pendingAbility;
  if (!G || !pa) return;
  playUI.pendingAbility = null;
  const res = playActivateAbility(G, 'you', pa.permId, pa.idx, {
    target: pa.target || null, sacPermId: pa.sacPermId, discardIdxs: pa.discardIdxs || []
  });
  if (!res.ok) showNotice(res.reason, 4500);
  if (G.pendingLook) playUI.lookBottom = new Set();
  renderPlay();
}

function playSelectedCard() {
  const G = playUI.game;
  if (!G || playUI.selHand < 0) return null;
  return G.players.you.hand[playUI.selHand] || null;
}

function renderPlayActions() {
  const G = playUI.game;
  const box = $('#play-actions');
  if (!G || !box) return;
  const you = G.players.you;
  let html = '';
  /* v66: while anything sits on the stack, say so (top first —
     the top is what resolves next). */
  const stackHtml = (G.stack && G.stack.length)
    ? '<p class="muted small">⧉ <strong>Stack</strong> (resolves top first): ' +
      G.stack.slice().reverse().map(it => esc(it.label)).join(' · ') + '</p>'
    : '';
  if (G.pendingCounter) {
    /* v69: the counterspell window — the Practice AI's spell is on
       the stack and you hold a counterspell you can pay for. This
       outranks every other panel: the game is waiting on YOU. */
    const opts = playCounterOptions(G);
    html = '<p>⚡ The Practice AI is casting <strong>' + esc(G.pendingCounter.spellItem.card.name) + '</strong> — counter it?</p>' +
      '<div class="row wrap gap">' +
      opts.map(o => '<button type="button" class="btn btn-accent" data-pact="btn" data-act="counter-cast" data-midx="' + o.idx + '">Counter with ' + esc(o.card.name) + (o.card.manaCost ? ' (' + esc(o.card.manaCost) + ')' : '') + '</button>').join('') +
      '<button type="button" class="btn" data-pact="btn" data-act="counter-pass">Let it resolve</button></div>';
  } else if (G.pendingModeChoice) {
    /* v69: your modal enters-the-battlefield trigger is on the
       stack waiting for its mode. Resolvable modes are solid;
       manual modes are ghosted and marked — picking one logs it
       as a manual resolution, it is never swapped for another. */
    const it = G.pendingModeChoice;
    html = '<p><strong>' + esc(it.label) + '</strong> — choose one:</p><div class="row wrap gap">' +
      it.modalModes.map((mm, mi) => mm.effect
        ? '<button type="button" class="btn btn-accent" data-pact="btn" data-act="stack-mode" data-midx="' + mi + '">' + esc(mm.text) + '</button>'
        : '<button type="button" class="btn btn-ghost" data-pact="btn" data-act="stack-mode" data-midx="' + mi + '">' + esc(mm.text) + ' <span class="muted">(manual)</span></button>').join('') +
      '</div>';
  } else if (G.pendingSearch) {
    html = '<p><strong>' + esc(G.pendingSearch.sourceName) + '</strong> — finish picking from your library in the panel above your hand first.</p>';
  } else if (G.pendingGravePick) {
    /* v72: an ETB reanimation trigger is waiting on your
       graveyard pick (the panel above your hand). */
    html = '<p><strong>' + esc(G.pendingGravePick.label) + '</strong> — pick the card from the graveyard in the panel above your hand.</p>';
  } else if (G.pendingProliferate) {
    /* v73: a proliferate is waiting on your choices (the panel
       above your hand). */
    html = '<p><strong>' + esc(G.pendingProliferate.label) + '</strong> — choose what proliferates in the panel above your hand.</p>';
  } else if (G.pendingMillPick) {
    /* v73: The Wise Mothman's mill trigger is waiting on your
       counter placements — tap creatures. */
    html = '<p><strong>' + esc(G.pendingMillPick.label) + '</strong> — tap creatures to place its +1/+1 counters (' + G.pendingMillPick.remaining + ' left), or finish in the panel above your hand.</p>';
  } else if (G.pendingStackTarget) {
    /* v66: a trigger of YOURS is on the stack waiting for its
       target — this outranks every other action panel. */
    const it = G.pendingStackTarget;
    const eff = (it.effects || []).find(playEffectNeedsTarget);
    html = '<p><strong>' + esc(it.label) + '</strong> is on the stack and needs a target — tap ' +
      (eff && eff.spec ? playSpecNoun(eff.spec) + ' on either battlefield.' :
        eff && eff.kind === 'rad' ? 'a player (tap a name bar).' :
        eff && (eff.kind === 'counters' || eff.kind === 'counters-minus') ? 'a creature to put the counter' + (eff.n > 1 ? 's' : '') + ' on.' :
        eff && eff.target === 'creature' ? 'a creature.' : 'a creature or a player’s life total (tap a name bar).') + '</p>';
  } else if (G.pendingDiscard) {
    /* v68: a trigger is making you discard — tap cards in your
       hand. This outranks every panel except a stack target. */
    html = '<p><strong>' + esc(G.pendingDiscard.label || 'A trigger') + '</strong> — tap ' + G.pendingDiscard.n +
      ' card' + (G.pendingDiscard.n > 1 ? 's' : '') + ' in your hand to discard.</p>';
  } else if (playUI.pendingAbility) {
    /* v70: collecting the choices of an activated ability whose
       cost or effect needs taps (a sacrifice victim, discards, a
       target). Nothing is paid until every choice is made. */
    const pa = playUI.pendingAbility;
    const stageText = pa.stage === 'sac' ? 'tap the permanent to sacrifice for it (on your side). Nothing is paid yet.' :
      pa.stage === 'discard' ? 'tap ' + (pa.discardLeft || 1) + ' more card' + ((pa.discardLeft || 1) > 1 ? 's' : '') + ' in your hand to discard for it. Nothing is paid yet.' :
      'tap its target' + (pa.targetSpec ? ' — ' + playSpecNoun(pa.targetSpec) + ' on either battlefield.' : pa.targetKind === 'any' ? ' — a creature or a player’s life total (tap a name bar).' : ' — a creature on either battlefield.');
    html = '<p>Using <strong>' + esc(pa.label) + '</strong> — ' + stageText + '</p>' +
      '<div class="row wrap gap"><button type="button" class="btn" data-pact="btn" data-act="cancel-ability">Cancel</button></div>';
  } else if (G.step === 'over') {
    html = '<p class="play-result">' + (G.winner === 'you' ? '🏆 You win!' : 'The Practice AI wins this one.') + '</p>' +
      '<button type="button" class="btn btn-accent" data-pact="btn" data-act="again">Back to deck choice</button>';
  } else if (G.step === 'mulligan') {
    html = '<p>Your opening hand is above. Keep it, or take the one free mulligan to 6.</p>' +
      '<div class="row wrap gap"><button type="button" class="btn btn-accent" data-pact="btn" data-act="keep">Keep hand</button>' +
      '<button type="button" class="btn" data-pact="btn" data-act="mulligan">Mulligan to 6 (free)</button></div>';
  } else if (G.step === 'attackers') {
    html = '<p>Tap your creatures to choose attackers (they tap to attack; a creature that just came in can’t attack yet).</p>';
    /* v74: planeswalker aim — say how, and show the current aim. */
    if (G.players.ai.battlefield.some(pm => pm.card.isPlaneswalker)) {
      html += '<p class="muted small">To attack their <strong>planeswalker</strong> instead of them: choose attackers first, then tap the planeswalker — every chosen attacker aims at it (tap it again to aim them back at the player).</p>';
    }
    const aimList = Object.keys(playUI.attackTargets || {}).map(aid => {
      const a = you.battlefield.find(pm => pm.id === Number(aid));
      const w = G.players.ai.battlefield.find(pm => pm.id === playUI.attackTargets[aid]);
      return a && w ? a.card.name + ' → ' + w.card.name : '';
    }).filter(Boolean);
    if (aimList.length) html += '<p class="muted small">Aimed at a planeswalker: ' + esc(aimList.join(' · ')) + '</p>';
    html += '<div class="row wrap gap"><button type="button" class="btn btn-accent" data-pact="btn" data-act="confirm-attack">Attack with ' + playUI.attackers.size + ' chosen</button>' +
      '<button type="button" class="btn" data-pact="btn" data-act="no-attack">No attacks</button></div>';
    /* v70: instant-speed activated abilities can also be used
       while choosing attackers (sorcery-speed ones cannot). */
    const atkAbils = you.battlefield.map(pm => playAbilityButtonsHtml(G, pm, 'combat')).filter(Boolean).join('');
    if (atkAbils) html += '<p class="muted small" style="margin-top:6px;">Abilities you can use right now:</p><div class="row wrap gap">' + atkAbils + '</div>';
  } else if (G.step === 'blockers') {
    const names = Object.keys(playUI.blocks).map(bid => {
      const b = you.battlefield.find(pm => pm.id === Number(bid));
      const a = G.players.ai.battlefield.find(pm => pm.id === playUI.blocks[bid]);
      return b && a ? b.card.name + ' blocks ' + a.card.name : '';
    }).filter(Boolean);
    html = '<p>The Practice AI is attacking. Tap one of your untapped creatures, then tap the attacker it blocks.' +
      (names.length ? '<br>' + esc(names.join(' · ')) : '') + '</p>';
    /* v74: name the attackers aimed at YOUR planeswalker —
       blockers block the creature exactly the same either way. */
    const wAims = (G.pendingCombat && G.pendingCombat.targets) ? Object.keys(G.pendingCombat.targets).map(aid => {
      const a = G.players.ai.battlefield.find(pm => pm.id === Number(aid));
      const w = you.battlefield.find(pm => pm.id === G.pendingCombat.targets[aid]);
      return a && w ? a.card.name + ' → your ' + w.card.name : '';
    }).filter(Boolean) : [];
    if (wAims.length) html += '<p class="muted small">Aimed at your planeswalker: ' + esc(wAims.join(' · ')) + ' — if unblocked, their damage burns its loyalty, not your life.</p>';
    html +=
      '<div class="row wrap gap"><button type="button" class="btn btn-accent" data-pact="btn" data-act="done-block">Done — resolve combat</button>' +
      '<button type="button" class="btn" data-pact="btn" data-act="clear-block">Clear blocks</button></div>';
    /* v70: instant-speed activated abilities can also be used
       while choosing blockers. */
    const blkAbils = you.battlefield.map(pm => playAbilityButtonsHtml(G, pm, 'combat')).filter(Boolean).join('');
    if (blkAbils) html += '<p class="muted small" style="margin-top:6px;">Abilities you can use right now:</p><div class="row wrap gap">' + blkAbils + '</div>';
  } else if (G.step === 'discard') {
    html = '<p>You have ' + you.hand.length + ' cards — tap ' + (you.hand.length - 7) + ' to discard down to 7.</p>';
  } else if (G.step === 'ai') {
    html = '<p>The Practice AI is playing…</p>';
  } else if (['untap', 'upkeep', 'draw', 'begin-combat', 'end-step', 'cleanup', 'first-strike', 'combat-damage', 'end-combat'].indexOf(G.step) >= 0) {
    /* v66: transient steps rest here only while a target or a
       look is being chosen (handled above / in the look panel);
       otherwise they pass in the log. */
    html = '<p class="muted">' + (PLAY_UI_STEP_LABELS[G.step] || 'Playing') + '…</p>';
  } else { // main1 / main2
    if (G.pendingLook) {
      html = '<p>Finish the look at the top of your library first — use the panel above your hand.</p>';
    } else if (playUI.splitCast) {
      /* v70: the half-chooser for a SPLIT card — you cast ONE
         half at that half's own cost; the other half does not
         happen. An unpayable half is shown disabled; a half
         whose effect the game cannot run is marked manual (it
         still casts, at face value, like any manual spell). */
      const sc = playUI.splitCast;
      html = '<p><strong>' + esc(sc.card.name) + '</strong> ' +
        (sc.card.isAdventure
          ? (sc.card.isOmen
            ? 'is an Omen card — cast the creature, or cast the Omen spell first (it resolves, then the card shuffles into your library):'
            : 'is an Adventure card — cast the creature, or cast the Adventure spell first (it resolves, then the card waits in exile and the creature can be cast from there):')
          : sc.card.isMdfc
          ? 'is a modal double-faced card — play ONE face; the other face does not happen:'
          : 'is a split card — cast ONE half at its own cost:') +
        '</p><div class="row wrap gap">' +
        sc.card.faces.map((f, fi) => {
          const firstLine = String(f.oracleText || '').split('\n')[0];
          /* v74: a land face is played as a land, not cast —
             its button says so, and it is disabled once the
             turn's land has been played. */
          if (f.isLand) {
            const canLand = you.landsPlayed < 1;
            return '<button type="button" class="btn ' + (canLand ? 'btn-accent' : 'btn-ghost') + '" data-pact="btn" data-act="cast-face" data-midx="' + fi + '"' + (canLand ? '' : ' disabled') + '>' +
              esc(f.name) + ' — play as a land' +
              '<br><span class="small">' + esc(firstLine || f.typeLine) + '</span></button>';
          }
          const fEff = playParseEffect(f);
          const fAfford = !!playTryPayCard(G, 'you', f, f.cost, { kind: 'spell', card: f }); /* v72: reducers count; v76: restrictions too */
          return '<button type="button" class="btn ' + (fAfford ? 'btn-accent' : 'btn-ghost') + '" data-pact="btn" data-act="cast-face" data-midx="' + fi + '"' + (fAfford ? '' : ' disabled') + '>' +
            esc(f.name) + (f.manaCost ? ' (' + esc(f.manaCost) + ')' : '') +
            (sc.card.isAdventure && fi === 1 ? ' — ' + (sc.card.isOmen ? 'Omen' : 'Adventure') : '') +
            (fEff.kind === 'none' ? ' <span class="muted">(manual effect)</span>' : '') +
            '<br><span class="small">' + esc(firstLine) + '</span></button>';
        }).join('') +
        '<button type="button" class="btn" data-pact="btn" data-act="cancel-cast">Cancel</button></div>';
    } else if (playUI.modeCast) {
      /* v69: the cast-time mode chooser for a "choose one —"
         spell. Resolvable modes are solid; manual modes are
         ghosted and marked, and casting one logs the manual note
         — a mode is never picked for you in secret. */
      const mc = playUI.modeCast;
      html = '<p>Casting <strong>' + esc(mc.card.name) + '</strong> — choose one:</p><div class="row wrap gap">' +
        mc.modal.modes.map((mm, mi) => mm.effect
          ? '<button type="button" class="btn btn-accent" data-pact="btn" data-act="cast-mode" data-midx="' + mi + '">' + esc(mm.text) + '</button>'
          : '<button type="button" class="btn btn-ghost" data-pact="btn" data-act="cast-mode" data-midx="' + mi + '">' + esc(mm.text) + ' <span class="muted">(manual)</span></button>').join('') +
        '<button type="button" class="btn" data-pact="btn" data-act="cancel-cast">Cancel</button></div>';
    } else if (playUI.xCast) {
      /* v73: the X picker — X is chosen before modes and
         targets. The stepper is capped at the biggest X the
         player can actually pay (playMaxX), so a shown X is
         always a payable X. */
      const xc = playUI.xCast;
      html = '<p>Casting <strong>' + esc(xc.card.name) + '</strong> — pick X (the generic mana you’ll pay for it). ' +
        'Biggest X you can pay right now: <strong>' + xc.max + '</strong>.</p><div class="row wrap gap">' +
        '<button type="button" class="btn" data-pact="btn" data-act="x-minus"' + (xc.x <= 0 ? ' disabled' : '') + '>−</button>' +
        '<span><strong>X = ' + xc.x + '</strong></span>' +
        '<button type="button" class="btn" data-pact="btn" data-act="x-plus"' + (xc.x >= xc.max ? ' disabled' : '') + '>+</button>' +
        '<button type="button" class="btn btn-accent" data-pact="btn" data-act="x-confirm">Cast with X = ' + xc.x + '</button>' +
        '<button type="button" class="btn" data-pact="btn" data-act="cancel-cast">Cancel</button></div>';
    } else if (playUI.pendingCast) {
      const c = playUI.pendingCast.card;
      html = '<p>' + (playUI.pendingCast.etb ? '<strong>' + esc(c.name) + '</strong> enters and its trigger needs a target — tap it: ' :
        playUI.pendingCast.commander ? 'Casting your commander <strong>' + esc(c.name) + '</strong> — its enter trigger needs a target, tap it: ' :
        'Casting <strong>' + esc(c.name) + '</strong> — tap its target: ') +
        (playUI.pendingCast.aura ? playUI.pendingCast.effect.auraSpec.text + ' — tap it (a name bar for a player).' :
          playUI.pendingCast.effect.spec ? playSpecNoun(playUI.pendingCast.effect.spec) + ' on either battlefield.' :
          playUI.pendingCast.effect.kind === 'rad' ? 'a player (tap a name bar).' :
          playUI.pendingCast.effect.target === 'creature' ? 'a creature on either battlefield.' : 'a creature or a player’s life total (tap a name bar).') + '</p>' +
        '<div class="row wrap gap"><button type="button" class="btn" data-pact="btn" data-act="cancel-cast">Cancel</button></div>';
    } else if (playUI.pendingEquip != null) {
      const eq = you.battlefield.find(pm => pm.id === playUI.pendingEquip);
      html = '<p>Equipping <strong>' + esc(eq ? eq.card.name : 'that Equipment') + '</strong> — tap one of your creatures to attach it to.</p>' +
        '<div class="row wrap gap"><button type="button" class="btn" data-pact="btn" data-act="cancel-equip">Cancel</button></div>';
    } else {
      const sel = playSelectedCard();
      const selPm = playUI.selPerm != null ? you.battlefield.find(pm => pm.id === playUI.selPerm) : null;
      if (sel) {
        const eff = playParseEffect(sel);
        const etbT = playEtbTargetEffect(sel);
        /* v70: a split card is affordable if ANY half is — the
           Cast button opens the half-chooser. v74: same for a
           modal double-faced card, whose land face counts as
           affordable while the turn's land play is unused. */
        const afford = (sel.isSplit || sel.isMdfc || sel.isAdventure) ? sel.faces.some(f => f.isLand ? you.landsPlayed < 1 : !!playTryPayCard(G, 'you', f, f.cost, { kind: 'spell', card: f })) : !!playTryPayCard(G, 'you', sel, sel.cost, { kind: 'spell', card: sel }); /* v72: reducers count; v76: restrictions too */
        html = '<p><strong>' + esc(sel.name) + '</strong> — ' + esc(sel.typeLine) + (sel.manaCost ? ' · ' + esc(sel.manaCost) : '') + '</p><div class="row wrap gap">';
        if (sel.isLand) {
          html += '<button type="button" class="btn btn-accent" data-pact="btn" data-act="play-land"' + (you.landsPlayed >= 1 ? ' disabled' : '') + '>Play land</button>';
          if (you.landsPlayed >= 1) html += '<span class="muted small">Already played a land this turn.</span>';
        } else {
          html += '<button type="button" class="btn btn-accent" data-pact="btn" data-act="cast"' + (afford && eff.kind !== 'counter' ? '' : ' disabled') + '>Cast</button>';
          if (!afford) {
            /* v76: when the blocker is a mana restriction, say
               so (and name it) instead of the bare shortage
               line — the v71 no-silent-dead-button rule. */
            const whyNot = (sel.isSplit || sel.isMdfc || sel.isAdventure) ? null : playUnpayableReason(G, 'you', sel, sel.cost, { kind: 'spell', card: sel });
            html += '<span class="muted small">' + esc(whyNot || 'Not enough mana yet.') + '</span>';
          }
          if (sel.isSplit) html += '<span class="muted small">A split card — you cast ONE half at that half’s own cost; the other half does not happen.</span>';
          if (sel.isMdfc) html += '<span class="muted small">A modal double-faced card — you play ONE face at that face’s own cost (a land face is played as a land); the other face does not happen.</span>';
          if (sel.isAdventure && !sel.isOmen) html += '<span class="muted small">An Adventure card — Cast opens both halves: the creature itself, or the Adventure spell first. After the spell resolves the card waits in exile “on an adventure” and the creature can be cast from there later.</span>';
          if (sel.isAdventure && sel.isOmen) html += '<span class="muted small">An Omen card — Cast opens both halves: the creature itself, or the Omen spell first. After the spell resolves the card shuffles back into your library, as printed.</span>';
          if (sel.isAura && sel.auraTarget) html += '<span class="muted small">An aura — you’ll tap the ' + esc(sel.auraTarget.text.replace(/^Enchant\s+/i, '')) + ' it enchants after tapping Cast.</span>';
          if (etbT) html += '<span class="muted small">Its enter effect needs a target — you’ll tap it after tapping Cast.</span>';
          if (eff.kind === 'modal') html += '<span class="muted small">Choose one — you’ll pick which mode happens when you cast it.</span>';
          if (eff.kind === 'counter') html += '<span class="muted small">A counterspell is cast in answer to a spell — when the Practice AI casts one you can stop, the game will offer this card.</span>';
          if (eff.kind === 'search') html += '<span class="muted small">You’ll pick the card from your library yourself when it resolves.</span>';
          if (!sel.isCreature && eff.kind === 'none') html += '<span class="muted small">Complex effect — Phase 1 casts it for face value and notes it in the log.</span>';
        }
        html += '<button type="button" class="btn" data-pact="btn" data-act="view-sel">View card</button>' +
          '<button type="button" class="btn btn-ghost" data-pact="btn" data-act="deselect">Put back</button></div>';
      } else if (selPm && selPm.card.isEquipment) {
        const cost = playParseEquipCost(selPm.card);
        const affordEq = cost ? !!playTryPay(you, cost, { G: G, who: 'you', payFor: { kind: 'ability', card: selPm.card } }) : false;
        html = '<p><strong>' + esc(selPm.card.name) + '</strong> — Equipment' +
          (selPm.attachedTo != null ? ' (attached)' : ' (unattached)') + '</p><div class="row wrap gap">';
        if (cost) {
          html += '<button type="button" class="btn btn-accent" data-pact="btn" data-act="equip-start"' + (affordEq ? '' : ' disabled') + '>Equip…</button>';
          if (selPm.attachedTo != null) html += '<button type="button" class="btn" data-pact="btn" data-act="unequip"' + (affordEq ? '' : ' disabled') + '>Unequip</button>';
          if (!affordEq) html += '<span class="muted small">Not enough mana for the equip cost.</span>';
        } else {
          html += '<span class="muted small">This Equipment’s equip cost isn’t a plain mana cost — equip it by hand using the card text.</span>';
        }
        html += playAbilityButtonsHtml(G, selPm, 'main') +
          '<button type="button" class="btn" data-pact="btn" data-act="view-perm">View card</button>' +
          '<button type="button" class="btn btn-ghost" data-pact="btn" data-act="deselect-perm">Put back</button></div>';
      } else if (playUI.pendingCrew) {
        /* v75: the crew flow — tap your untapped creatures to
           pick the crew; the total must reach the crew cost. */
        const pc = playUI.pendingCrew;
        const veh = you.battlefield.find(pm => pm.id === pc.vehId);
        const need = veh ? (veh.card.crewN || 0) : 0;
        const pickedPms = pc.picked.map(id => you.battlefield.find(pm => pm.id === id)).filter(Boolean);
        const total = pickedPms.reduce((s, pm) => s + playEffPower(pm), 0);
        html = '<p><strong>Crewing ' + esc(veh ? veh.card.name : 'the Vehicle') + '</strong> — tap your untapped creatures to crew it. ' +
          'Picked power: ' + total + ' / ' + need + ' needed.' +
          (pickedPms.length ? ' (' + pickedPms.map(pm => pm.card.name).join(', ') + ')' : '') +
          ' Summoning-sick creatures CAN crew — crewing is not a tap ability of theirs.</p>' +
          '<div class="row wrap gap">' +
          '<button type="button" class="btn btn-accent" data-pact="btn" data-act="crew-confirm"' + (total >= need && pickedPms.length ? '' : ' disabled') + '>🚗 Crew it</button>' +
          '<button type="button" class="btn btn-ghost" data-pact="btn" data-act="cancel-crew">Cancel</button></div>';
      } else if (selPm) {
        const hosts = you.battlefield.filter(pm => pm.attachedTo === selPm.id).map(pm => pm.card.name);
        /* v75: an uncrewed Vehicle gets its Crew button here —
           main phases only (the stated simplification: no
           crewing in the blockers step). */
        const crewBtn = (selPm.card.isVehicle && !selPm.crewed && !selPm.card.isCreature && selPm.card.crewN != null)
          ? '<button type="button" class="btn btn-accent" data-pact="btn" data-act="crew-start">🚗 Crew ' + selPm.card.crewN + '…</button>' : '';
        const crewNote = selPm.crewed ? '<span class="muted small">Crewed — it is a creature until end of turn.</span>' : '';
        html = '<p><strong>' + esc(selPm.card.name) + '</strong>' + (hosts.length ? ' — carrying ' + esc(hosts.join(', ')) : '') + '</p>' +
          '<div class="row wrap gap">' + crewBtn + playAbilityButtonsHtml(G, selPm, 'main') + crewNote +
          '<button type="button" class="btn" data-pact="btn" data-act="view-perm">View card</button>' +
          '<button type="button" class="btn btn-ghost" data-pact="btn" data-act="deselect-perm">Put back</button></div>';
      } else {
        html = '<p class="muted">Tap a card in your hand to play or cast it. Lands and mana rocks auto-tap to pay for spells. Tap your Equipment on the battlefield to equip it.</p>';
      }
      if (G.mode === 'commander' && you.commandZone) {
        const cc = playCommanderCost(G, 'you');
        const affordC = cc ? !!playTryPayCard(G, 'you', you.commandZone, cc, { kind: 'spell', card: you.commandZone, commander: true }) : false; /* v72: reducers count; v76: restrictions too */
        html += '<div class="row wrap gap" style="margin-top:8px;">' +
          '<button type="button" class="btn btn-accent" data-pact="btn" data-act="cast-commander"' + (affordC ? '' : ' disabled') + '>' +
          '★ Cast commander — ' + esc(you.commandZone.name) + ' (' + esc(you.commandZone.manaCost || 'no cost') + (you.commanderCasts ? ' + tax {' + (2 * you.commanderCasts) + '}' : '') + ')</button>' +
          (affordC ? '' : '<span class="muted small">' + esc((cc && playUnpayableReason(G, 'you', you.commandZone, cc, { kind: 'spell', card: you.commandZone, commander: true })) || 'Not enough mana yet.') + '</span>') + '</div>';
      }
      /* v75: creatures waiting on an adventure in your exile
         can be cast from there, at their own cost. */
      (G.adventures || []).filter(a => a.who === 'you' && you.exile.indexOf(a.card) >= 0).forEach(a => {
        const creature = a.card.faces ? a.card.faces[0] : a.card;
        const affordA = !!playTryPayCard(G, 'you', creature, creature.cost, { kind: 'spell', card: creature });
        html += '<div class="row wrap gap" style="margin-top:8px;">' +
          '<button type="button" class="btn btn-accent" data-pact="btn" data-act="cast-adventure" data-midx="' + you.exile.indexOf(a.card) + '"' + (affordA ? '' : ' disabled') + '>' +
          '🧭 Cast ' + esc(creature.name) + ' from exile — on an adventure (' + esc(creature.manaCost || 'no cost') + ')</button>' +
          (affordA ? '' : '<span class="muted small">Not enough mana yet.</span>') + '</div>';
      });
      html += '<div class="row wrap gap" style="margin-top:8px;">' +
        (G.step === 'main1' ? '<button type="button" class="btn btn-accent" data-pact="btn" data-act="go-combat">⚔ Go to combat</button>' : '') +
        '<button type="button" class="btn" data-pact="btn" data-act="end-turn">End turn →</button></div>';
    }
  }
  box.innerHTML = stackHtml + html;
}

/* ---------- game flow (UI side) ---------- */
/* v66: run the AI's turn from wherever it currently is, handling
   the pauses the step structure can produce (a human-controlled
   trigger waiting on its target or a look — the prompt is already
   on screen; playAfterStack resumes from there). */
function playRunAiTurn() {
  const G = playUI.game;
  if (!G || G.winner) { renderPlay(); return; }
  const r = playAiBeginTurn(G);
  if (G.winner) { renderPlay(); return; }
  if (r === 'paused') { renderPlay(); return; }
  if (r === 'blockers') {
    playUI.blocks = {}; playUI.selBlocker = null;
    renderPlay();
  } else {
    playAiFinishTurn(G);
    renderPlay();
  }
}

/* v66: the human's cleanup step (any discard already happened in
   the discard step just before), then the AI's whole turn. */
function playFinishHumanTurn() {
  const G = playUI.game;
  if (!G || G.winner) { renderPlay(); return; }
  playCleanupStep(G);
  if (G.winner) { renderPlay(); return; }
  G.step = 'ai';
  playUI.selHand = -1; playUI.pendingCast = null; playUI.selPerm = null; playUI.pendingEquip = null; playUI.modeCast = null;
  playUI.splitCast = null; playUI.pendingAbility = null; playUI.xCast = null;
  renderPlay();
  setTimeout(() => {
    if (playUI.game !== G) return; // quit mid-wait
    playRunAiTurn();
  }, 650);
}

function playAfterBlocks() {
  const G = playUI.game;
  if (!G) return;
  G.step = 'ai';
  renderPlay();
  setTimeout(() => {
    if (playUI.game !== G) return;
    playAiFinishTurn(G);
    renderPlay();
  }, 650);
}

/* v66: after end-step triggers settle, the rest of ending the
   turn: discard down to 7 first (that IS the cleanup step's first
   job), then the cleanup removals and the AI's turn. */
function playProceedEndTurn() {
  const G = playUI.game;
  if (!G) return;
  if (G.winner) { renderPlay(); return; }
  if (G.players.you.hand.length > 7) { G.step = 'discard'; renderPlay(); return; }
  playFinishHumanTurn();
}

/* v66: called whenever something that can pause the stack is
   settled (a stack target chosen, a look finished). If the stack
   still has work or another pause, just re-render; otherwise run
   whichever continuation the pause interrupted. */
function playAfterStack() {
  const G = playUI.game;
  if (!G) return;
  if (G.pendingLook || G.pendingStackTarget || G.pendingDiscard || G.pendingSearch || G.pendingCounter || G.pendingModeChoice || G.pendingGravePick || G.pendingProliferate || G.pendingMillPick || (G.stack && G.stack.length)) { renderPlay(); return; }
  if (G.beginPaused) {
    playContinueBeginTurn(G);
    if (G.pendingStackTarget || G.pendingLook || G.pendingDiscard || G.pendingSearch || G.pendingCounter || G.pendingModeChoice || G.pendingGravePick || G.pendingProliferate || G.pendingMillPick) { renderPlay(); return; }
    if (G.active === 'you') { renderPlay(); return; }
    /* the AI's beginning phase just finished — move its stage
       past 'start' so playRunAiTurn does not run the phase twice. */
    if (G.aiStage === 'start') G.aiStage = 'main1';
  }
  /* v68: the AI's second main paused on one of your event
     triggers — resume into its end step. */
  if (G.aiMain2Paused) { playAiFinishTurn(G); renderPlay(); return; }
  if (G.aiEndPaused) { playAiFinishTurn(G); renderPlay(); return; }
  if (G.aiStage) { playRunAiTurn(); return; }
  const cont = playUI.afterStack;
  playUI.afterStack = null;
  if (cont === 'your-combat') { playFinishYourCombat(); return; }
  if (cont === 'attackers') {
    G.step = 'attackers';
    playUI.attackers = new Set();
    playUI.selHand = -1;
    renderPlay();
    return;
  }
  if (cont === 'end-turn') { playProceedEndTurn(); return; }
  if (cont === 'after-blocks') { playAfterBlocks(); return; }
  if (cont === 'to-main2') {
    if (!G.winner) { G.step = 'main2'; playLog(G, 'Second main phase.'); }
    renderPlay();
    return;
  }
  renderPlay();
}

function playZoom(card, pm) {
  if (!card) return;
  $('#play-zoom-img').src = card.imageLarge || card.image || '';
  $('#play-zoom-img').hidden = !(card.imageLarge || card.image);
  $('#play-zoom-name').textContent = card.name;
  $('#play-zoom-type').textContent = card.typeLine + (card.manaCost ? ' · ' + card.manaCost : '');
  $('#play-zoom-oracle').textContent = card.oracleText || '';
  /* v67: the zoom view lists the card's keywords in words.
     v72: opened from a battlefield tile (pm given), the zoom
     shows the creature's EFFECTIVE power/toughness and its
     effective keywords — anthems, static grants and equipment
     grants included — with the printed values noted when they
     differ. From hand / the command zone it shows the printed
     card, as before. */
  let ptLine = '';
  if (card.isPlaneswalker) {
    /* v74: a walker's zoom line is its loyalty — current on the
       battlefield, printed from hand / the command zone. */
    ptLine = 'Loyalty ' + (pm && pm.loyalty != null ? pm.loyalty : (card.loyalty != null ? card.loyalty : '—'));
  }
  if (card.isCreature && pm) {
    const ep = playEffPower(pm), et = playEffToughness(pm);
    ptLine = 'Power ' + ep + ' · Toughness ' + et;
    if (ep !== card.power || et !== card.toughness) ptLine += ' (printed ' + card.power + '/' + card.toughness + ')';
    const kwWords = playKwWords(playKwOf(pm), playProtList(pm));
    if (kwWords) ptLine += ' · Keywords: ' + kwWords;
  } else if (card.isCreature) {
    ptLine = 'Power ' + card.power + ' · Toughness ' + card.toughness;
    const kwWords = playKwWords(card.keywords, card.protection);
    if (kwWords) ptLine += ' · Keywords: ' + kwWords;
  }
  $('#play-zoom-pt').textContent = ptLine;
  $('#play-zoom').hidden = false;
}

/* Finish a pending targeted cast (a spell, a permanent's ETB
   trigger, or the commander) with the target that was just tapped. */
function playResolvePendingCast(target) {
  const G = playUI.game;
  const pc = playUI.pendingCast;
  if (!G || !pc) return;
  playUI.pendingCast = null;
  let res;
  if (pc.commander) res = playCastCommander(G, 'you', target, pc.xValue);
  else if (pc.adventureCard) res = playCastFromExile(G, 'you', pc.adventureCard, target); /* v75: a creature cast from exile, off an adventure */
  else res = playCast(G, 'you', pc.idx, target, pc.modeEffect || null, pc.faceIdx, pc.xValue); /* v69: a chosen modal mode rides along; v70: a chosen split half rides along too; v73: a chosen X rides along too */
  if (!res.ok) showNotice(res.reason === 'needs-target' ? 'That still needs a target.' : res.reason, 4000);
  playUI.selHand = -1;
  if (G.pendingLook) playUI.lookBottom = new Set();
  renderPlay();
}

function playHandleZoneTap(side) {
  const G = playUI.game;
  if (!G) return;
  const P = G.players[side];
  if (P.commandZone) playZoom(P.commandZone);
}

function playHandlePermTap(side, pid) {
  const G = playUI.game;
  if (!G) return;
  const owner = G.players[side];
  const pm = owner.battlefield.find(x => x.id === pid);
  /* v73: the Mothman mill pick outranks everything — while it
     stands, a creature tap IS a counter placement. */
  if (G.pendingMillPick) {
    if (!pm) return;
    const r = playApplyMillPick(G, { kind: 'perm', player: side, permId: pid });
    if (!r.ok) showNotice(r.reason, 3500);
    if (!G.pendingMillPick) playAfterStack();
    else renderPlay();
    return;
  }
  /* v66: a paused stack trigger of yours outranks everything —
     a creature tap is its target. */
  if (G.pendingStackTarget) {
    const eff = (G.pendingStackTarget.effects || []).find(playEffectNeedsTarget);
    /* v73: a player-targeted trigger (rad) wants a name bar,
       not a creature — say so instead of the creature notice. */
    if (eff && eff.kind === 'rad') { showNotice('That trigger targets a player — tap a name bar.', 3500); return; }
    /* v69: spec-targeted removal can target any permanent type. */
    if (pm && eff && eff.spec) {
      if (!playSpecMatchesPm(eff.spec, pm)) { showNotice('That needs ' + playSpecNoun(eff.spec) + '.', 3500); return; }
      const legal = playTargetLegal(G, G.pendingStackTarget.who, G.pendingStackTarget.sourceCard, side, pm);
      if (!legal.ok) { showNotice(legal.reason, 4000); return; }
      playResolveStackTarget(G, { kind: 'perm', player: side, permId: pid });
      playAfterStack();
      return;
    }
    if (pm && eff && (eff.kind === 'counters' || eff.target === 'creature' || eff.target === 'any') &&
      (pm.card.isCreature || (eff.kind === 'damage' && eff.target === 'any' && pm.card.isPlaneswalker))) {
      /* v67: protection / hexproof / shroud can make a creature an
         illegal target — say so instead of letting it fizzle.
         v74: "any target" damage may also pick a planeswalker. */
      const legal = playTargetLegal(G, G.pendingStackTarget.who, G.pendingStackTarget.sourceCard, side, pm);
      if (!legal.ok) { showNotice(legal.reason, 4000); return; }
      playResolveStackTarget(G, { kind: 'perm', player: side, permId: pid });
      playAfterStack();
    } else {
      showNotice('That trigger needs a creature target.', 3500);
    }
    return;
  }
  if (playUI.pendingAbility) {
    /* v70: a tap is a choice for the ability being collected —
       the sacrifice victim, or its target. */
    const pa = playUI.pendingAbility;
    if (pa.stage === 'sac') {
      if (side !== 'you' || !pm) { showNotice('Tap one of your own permanents to sacrifice.', 3500); return; }
      if (!playSacMatches(pa.sacSpec, pm) || (pa.sacSpec.scope === 'another' && pm.id === pa.permId)) {
        showNotice('That ability needs ' + (pa.sacSpec.types ? 'a ' + pa.sacSpec.types[0] : 'a permanent') + ' to sacrifice.', 3500);
        return;
      }
      pa.sacPermId = pid;
      const ab = playParseActivatedAbilities((G.players.you.battlefield.find(x => x.id === pa.permId) || {}).card || {})[pa.idx];
      if (ab && ab.discard) { pa.stage = 'discard'; pa.discardLeft = ab.discard; renderPlay(); return; }
      const te = ab ? ab.effects.find(playEffectNeedsTarget) : null;
      if (te) {
        pa.stage = 'target';
        pa.targetSpec = te.spec || null;
        pa.targetKind = te.kind === 'damage' ? te.target : (te.spec ? 'perm' : 'creature');
        renderPlay();
        return;
      }
      playFinishPendingAbility();
      return;
    }
    if (pa.stage === 'target') {
      if (pa.targetSpec) {
        if (!pm) { showNotice('That needs a target on the battlefield.'); return; }
        if (!playSpecMatchesPm(pa.targetSpec, pm)) { showNotice('That ability needs ' + playSpecNoun(pa.targetSpec) + '.', 3500); return; }
      } else if (!pm || (!pm.card.isCreature && !(pa.targetKind === 'any' && pm.card.isPlaneswalker))) { showNotice('That needs a creature target.'); return; }
      const srcPm = G.players.you.battlefield.find(x => x.id === pa.permId);
      const legal = srcPm ? playTargetLegal(G, 'you', srcPm.card, side, pm) : { ok: false, reason: 'That permanent is gone.' };
      if (!legal.ok) { showNotice(legal.reason, 4000); return; }
      pa.target = { kind: 'perm', player: side, permId: pid };
      playFinishPendingAbility();
      return;
    }
    return;
  }
  if (playUI.pendingCast) {
    const eff = playUI.pendingCast.effect;
    /* v74: an aura is cast onto its host — the tap must name a
       permanent the enchant spec fits (checked exactly), and
       the host must be a legal target for the aura. */
    if (playUI.pendingCast.aura) {
      const spec = eff.auraSpec;
      if (spec.kind === 'player') { showNotice('That aura enchants a player — tap a name bar.', 3500); return; }
      if (!pm) { showNotice('That needs a target on the battlefield.'); return; }
      if (!playAuraHost(G, spec, 'you', { kind: 'perm', player: side, permId: pid })) {
        showNotice('That aura needs ' + spec.text.toLowerCase() + '.', 3500); return;
      }
      const legalA = playTargetLegal(G, 'you', playUI.pendingCast.card, side, pm);
      if (!legalA.ok) { showNotice(legalA.reason, 4000); return; }
      playResolvePendingCast({ kind: 'perm', player: side, permId: pid });
      return;
    }
    /* v73: a player-targeted spell (rad) wants a name bar. */
    if (eff.kind === 'rad') { showNotice('That spell targets a player — tap a name bar.', 3500); return; }
    /* v73: an X spell's targeted clause may aim at a creature
       from here only when the clause says "any target". */
    if (eff.kind === 'xspell') {
      const te = (eff.effects || []).find(playEffectNeedsTarget);
      if (te && (te.target === 'creature' || te.target === 'any')) {
        if (!pm || !pm.card.isCreature) { showNotice('That needs a creature target.', 3500); return; }
        const legal = playTargetLegal(G, 'you', playUI.pendingCast.card, side, pm);
        if (!legal.ok) { showNotice(legal.reason, 4000); return; }
        playResolvePendingCast({ kind: 'perm', player: side, permId: pid });
      } else {
        showNotice('That spell targets a player — tap a name bar.', 3500);
      }
      return;
    }
    /* v69: spec-targeted removal (destroy / exile / bounce any
       permanent type) — the tap must match the spec. */
    if (eff.spec) {
      if (!pm) { showNotice('That needs a target on the battlefield.'); return; }
      if (!playSpecMatchesPm(eff.spec, pm)) { showNotice('That spell needs ' + playSpecNoun(eff.spec) + '.', 3500); return; }
      const legal = playTargetLegal(G, 'you', playUI.pendingCast.card, side, pm);
      if (!legal.ok) { showNotice(legal.reason, 4000); return; }
      playResolvePendingCast({ kind: 'perm', player: side, permId: pid });
      return;
    }
    /* v74: "any target" damage can also aim at a planeswalker
       (its loyalty burns instead of a life total). */
    if (!pm || (!pm.card.isCreature && !(eff.kind === 'damage' && eff.target === 'any' && pm.card.isPlaneswalker))) { showNotice('That needs a creature target.'); return; }
    if (eff.kind === 'pump' || eff.kind === 'counters' || eff.target === 'creature' || eff.target === 'any') {
      const legal = playTargetLegal(G, 'you', playUI.pendingCast.card, side, pm);
      if (!legal.ok) { showNotice(legal.reason, 4000); return; }
      playResolvePendingCast({ kind: 'perm', player: side, permId: pid });
    }
    return;
  }
  if (playUI.pendingEquip != null && (G.step === 'main1' || G.step === 'main2')) {
    if (side === 'you' && pm && pid === playUI.pendingEquip) { playUI.pendingEquip = null; renderPlay(); return; }
    if (side === 'you' && pm && pm.card.isCreature) {
      const res = playEquip(G, 'you', playUI.pendingEquip, pid);
      if (!res.ok) showNotice(res.reason === 'no-equip-cost' ? 'That Equipment’s equip cost isn’t a plain mana cost — equip it by hand from the card text.' : res.reason, 4000);
      playUI.pendingEquip = null;
      playUI.selPerm = null;
      renderPlay();
    }
    return;
  }
  /* v75: picking the crew — taps on your creatures toggle them
     in the crew list (the panel shows the running power total);
     "Crew it" in the panel confirms. Main phases only. */
  if (playUI.pendingCrew && (G.step === 'main1' || G.step === 'main2')) {
    if (side === 'you' && pm) {
      const pc = playUI.pendingCrew;
      if (pid === pc.vehId) { showNotice('That’s the Vehicle being crewed — tap your creatures to crew it, or Cancel.', 3500); return; }
      const ix = pc.picked.indexOf(pid);
      if (ix >= 0) pc.picked.splice(ix, 1);
      else if (!pm.card.isCreature) showNotice(pm.card.name + ' is not a creature right now — only creatures can crew.', 4000);
      else if (pm.tapped) showNotice(pm.card.name + ' is tapped — it cannot crew.', 4000);
      else pc.picked.push(pid);
      renderPlay();
    }
    return;
  }
  /* v74: aiming chosen attackers at an enemy PLANESWALKER.
     Tap the walker to send every chosen attacker at it; tap it
     again (when they all already aim there) to send them back
     at the player. Per-attacker aim is chosen by choosing
     attackers in groups — pick some, aim them, pick more. */
  if (G.step === 'attackers' && side === 'ai' && pm && pm.card.isPlaneswalker) {
    if (!playUI.attackers.size) { showNotice('First tap your creatures to choose attackers, then tap the planeswalker they should attack.', 4000); return; }
    const allOn = Array.from(playUI.attackers).every(id => playUI.attackTargets[id] === pid);
    playUI.attackers.forEach(id => { if (allOn) delete playUI.attackTargets[id]; else playUI.attackTargets[id] = pid; });
    renderPlay();
    return;
  }
  if (G.step === 'attackers' && side === 'you' && pm) {
    if (!playCanAttack(pm)) {
      showNotice(playHasKw(pm, 'defender') ? pm.card.name + ' has defender — it can’t attack.' :
        pm.tapped ? 'That creature is tapped.' : 'Summoning sick — it can attack next turn.', 3500);
      return;
    }
    if (playUI.attackers.has(pid)) playUI.attackers.delete(pid); else playUI.attackers.add(pid);
    if (!playUI.attackers.has(pid)) delete playUI.attackTargets[pid];
    renderPlay();
    return;
  }
  if (G.step === 'blockers') {
    if (side === 'you' && pm) {
      if (playUI.blocks[pid]) { delete playUI.blocks[pid]; playUI.selBlocker = null; renderPlay(); return; }
      if (pm.tapped || !pm.card.isCreature) { showNotice('Only an untapped creature can block.', 3500); return; }
      playUI.selBlocker = pid;
      renderPlay();
      return;
    }
    if (side === 'ai' && pm && playUI.selBlocker != null) {
      /* v67: an illegal block is refused here with the reason, in
         plain words — the blocker stays selected for another try. */
      const b = G.players.you.battlefield.find(x => x.id === playUI.selBlocker);
      const chk = b ? playCanBlock(G, 'you', b, 'ai', pm) : { ok: false, reason: 'Pick one of your creatures first.' };
      if (!chk.ok) { showNotice(chk.reason, 4000); return; }
      playUI.blocks[playUI.selBlocker] = pid;
      playUI.selBlocker = null;
      renderPlay();
      return;
    }
  }
  if ((G.step === 'main1' || G.step === 'main2') && side === 'you' && pm && !G.pendingLook) {
    playUI.selPerm = (playUI.selPerm === pid) ? null : pid;
    playUI.selHand = -1;
    renderPlay();
    return;
  }
  if (pm) playZoom(pm.card, pm);
}

function playHandlePlayerTap(side) {
  const G = playUI.game;
  if (!G) return;
  /* v70: a player tap can be the target of an activated ability
     being collected (a pinger aimed at a life total). */
  if (playUI.pendingAbility && playUI.pendingAbility.stage === 'target') {
    if (playUI.pendingAbility.targetKind !== 'any' && playUI.pendingAbility.targetKind !== 'player') {
      showNotice('That ability can’t target a player.', 3500);
      return;
    }
    playUI.pendingAbility.target = { kind: 'player', player: side };
    playFinishPendingAbility();
    return;
  }
  /* v66: a player tap can be the target of a paused stack trigger. */
  if (G.pendingStackTarget) {
    const eff = (G.pendingStackTarget.effects || []).find(playEffectNeedsTarget);
    /* v73: rad targets a player, like damage's player shapes. */
    if (eff && ((eff.kind === 'damage' && (eff.target === 'any' || eff.target === 'player')) || eff.kind === 'rad')) {
      playResolveStackTarget(G, { kind: 'player', player: side });
      playAfterStack();
    } else {
      showNotice('That trigger can’t target a player.', 3500);
    }
    return;
  }
  /* v74: an "Enchant player" aura takes a name bar as its host. */
  if (playUI.pendingCast && playUI.pendingCast.aura) {
    if (playUI.pendingCast.effect.auraSpec.kind === 'player') {
      playResolvePendingCast({ kind: 'player', player: side });
    } else {
      showNotice('That aura enchants a permanent — tap the permanent it should attach to.', 3500);
    }
    return;
  }
  if (!playUI.pendingCast) return;
  const eff = playUI.pendingCast.effect;
  /* v73: rad spells and X spells with a player/any-target
     clause take a player tap too. */
  const playerOk = (eff.kind === 'damage' && (eff.target === 'any' || eff.target === 'player')) || eff.kind === 'rad' ||
    (eff.kind === 'xspell' && (eff.effects || []).some(e2 => playEffectNeedsTarget(e2) && (e2.target === 'any' || e2.target === 'player')));
  if (!playerOk) {
    showNotice('That can’t target a player.', 3500);
    return;
  }
  playResolvePendingCast({ kind: 'player', player: side });
}

function playHandleHandTap(idx) {
  const G = playUI.game;
  if (!G) return;
  const you = G.players.you;
  /* v68: a pending trigger-discard takes hand taps before
     anything else (it can land in any step). */
  if (G.pendingDiscard) {
    playApplyDiscard(G, idx);
    if (!G.pendingDiscard) playAfterStack(); else renderPlay();
    return;
  }
  /* v70: a hand tap can be a discard CHOICE for an activated
     ability's cost — the cards are only actually discarded when
     every choice is in and the cost is paid. */
  if (playUI.pendingAbility && playUI.pendingAbility.stage === 'discard') {
    const pa = playUI.pendingAbility;
    if (pa.discardIdxs.indexOf(idx) >= 0) { showNotice('That card is already picked.', 3000); return; }
    pa.discardIdxs.push(idx);
    pa.discardLeft = (pa.discardLeft || 1) - 1;
    if (pa.discardLeft > 0) { renderPlay(); return; }
    const srcPm = you.battlefield.find(x => x.id === pa.permId);
    const ab = srcPm ? playParseActivatedAbilities(srcPm.card)[pa.idx] : null;
    const te = ab ? ab.effects.find(playEffectNeedsTarget) : null;
    if (te) {
      pa.stage = 'target';
      pa.targetSpec = te.spec || null;
      pa.targetKind = te.kind === 'damage' ? te.target : (te.spec ? 'perm' : 'creature');
      renderPlay();
      return;
    }
    playFinishPendingAbility();
    return;
  }
  if (G.step === 'discard') {
    playDiscard(G, 'you', idx);
    if (you.hand.length <= 7) playFinishHumanTurn(); else renderPlay();
    return;
  }
  if (G.step === 'main1' || G.step === 'main2') {
    playUI.selHand = (playUI.selHand === idx) ? -1 : idx;
    if (playUI.selHand >= 0) playUI.selPerm = null;
    renderPlay();
    return;
  }
  const c = you.hand[idx];
  if (c) playZoom(c);
}

/* v68: the tail of confirming your attack, split out because
   declaring attackers can now pause on one of your attack
   triggers (a target, a look, a discard). playAfterStack resumes
   here ('your-combat') once the stack settles: the AI blocks,
   combat resolves, and play moves to your second main. */
function playFinishYourCombat() {
  const G = playUI.game;
  if (!G) return;
  const you = G.players.you;
  const blocks = playAiBlockAssignments(G);
  Object.keys(blocks).forEach(bid => {
    const b = G.players.ai.battlefield.find(pm => pm.id === Number(bid));
    const a = you.battlefield.find(pm => pm.id === blocks[bid]);
    if (b && a) playLog(G, 'Practice AI: ' + b.card.name + ' blocks ' + a.card.name + '.');
  });
  playResolveCombat(G, blocks);
  playUI.attackers = new Set();
  playUI.attackTargets = {}; /* v74 */
  if (G.winner) { renderPlay(); return; }
  /* an end-of-combat trigger of yours may be waiting on a target */
  if (G.pendingStackTarget || G.pendingLook || G.pendingDiscard || G.pendingSearch || G.pendingCounter || G.pendingModeChoice || G.pendingProliferate || G.pendingMillPick) { playUI.afterStack = 'to-main2'; renderPlay(); return; }
  G.step = 'main2';
  playLog(G, 'Second main phase.');
  renderPlay();
}

function playHandleButton(act, midx, pid, aidx) {
  const G = playUI.game;
  if (!G) return;
  const you = G.players.you;
  if (act === 'again' || act === 'quit') { playQuitGame(); return; }
  /* v69 actions: the counterspell window, the stack mode choice,
     and the library-search finish. */
  if (act === 'counter-cast') { playApplyCounter(G, Number(midx)); playAfterStack(); return; }
  if (act === 'counter-pass') { playApplyCounter(G, null); playAfterStack(); return; }
  if (act === 'stack-mode') { playApplyModeChoice(G, Number(midx)); playAfterStack(); return; }
  if (act === 'search-done') { playApplySearch(G); playAfterStack(); return; }
  if (act === 'cast-mode') {
    const mc = playUI.modeCast;
    if (!mc) return;
    const mode = mc.modal.modes[Number(midx)];
    playUI.modeCast = null;
    if (!mode) { renderPlay(); return; }
    if (!mode.effect) {
      /* a manual mode: cast it as-is — resolution logs the note */
      const res = playCast(G, 'you', mc.idx, null, { kind: 'manual', text: mode.text }, mc.faceIdx, mc.xValue);
      if (!res.ok) showNotice(res.reason, 4000);
      playUI.selHand = -1;
      renderPlay();
      return;
    }
    if (playSpellNeedsTarget(mode.effect)) {
      playUI.pendingCast = { idx: mc.idx, card: mc.card, effect: mode.effect, modeEffect: mode.effect, modeText: mode.text, faceIdx: mc.faceIdx, xValue: mc.xValue };
      renderPlay();
    } else {
      const res = playCast(G, 'you', mc.idx, null, mode.effect, mc.faceIdx, mc.xValue);
      if (!res.ok) showNotice(res.reason, 4000);
      playUI.selHand = -1;
      if (G.pendingLook) playUI.lookBottom = new Set();
      renderPlay();
    }
    return;
  }
  if (act === 'cast-face') {
    /* v70: a half was picked in the split chooser. A modal half
       opens the mode chooser for that half; a targeted half goes
       to the target tap; anything else casts straight away. */
    const sc = playUI.splitCast;
    if (!sc) return;
    const fi = Number(midx);
    const face = sc.card.faces[fi];
    playUI.splitCast = null;
    if (!face) { renderPlay(); return; }
    /* v74: a modal double-faced card's LAND face is played as a
       land for the turn, never cast. */
    if (face.isLand) {
      const res = playPlayLand(G, 'you', sc.idx, fi);
      if (!res.ok) showNotice(res.reason, 4000);
      playUI.selHand = -1;
      renderPlay();
      return;
    }
    /* v73: an {X} half picks X first, like a whole card. */
    if (face.cost && face.cost.x > 0) {
      playUI.xCast = { idx: sc.idx, card: face, faceIdx: fi, x: 0, max: playMaxX(G, 'you', face) };
      renderPlay();
      return;
    }
    const fEff = playParseEffect(face);
    if (fEff.kind === 'modal') {
      playUI.modeCast = { idx: sc.idx, card: face, modal: fEff, faceIdx: fi };
      renderPlay();
    } else if (playSpellNeedsTarget(fEff)) {
      playUI.pendingCast = { idx: sc.idx, card: face, effect: fEff, faceIdx: fi };
      renderPlay();
    } else if (playEtbTargetEffect(face)) {
      playUI.pendingCast = { idx: sc.idx, card: face, effect: playEtbTargetEffect(face), etb: true, faceIdx: fi };
      renderPlay();
    } else {
      const res = playCast(G, 'you', sc.idx, null, null, fi);
      if (!res.ok) showNotice(res.reason, 4000);
      playUI.selHand = -1;
      if (G.pendingLook) playUI.lookBottom = new Set();
      renderPlay();
    }
    return;
  }
  if (act === 'activate') {
    /* v70: an activated-ability button on one of your permanents.
       Choices are collected in order — sacrifice victim, then
       discards, then the target — and NOTHING is paid until every
       choice is made and playActivateAbility validates the whole
       cost at once.
       v71 FIX: this branch opened with `const aidx =
       Number(aidx)` — a block-scoped const shadowing the aidx
       PARAMETER, so the initialiser read the const in its own
       temporal dead zone and EVERY activate click threw a
       ReferenceError inside the delegated listener: the buttons
       rendered, the tap did nothing, no notice, no log. The
       local is now abIdx, and the two early returns say why on
       screen instead of returning silently — a shown button
       must never be a dead click. */
    const pm = you.battlefield.find(x => x.id === Number(pid));
    if (!pm) { showNotice('That permanent is no longer on the battlefield.', 4000); return; }
    const abIdx = Number(aidx);
    const ab = playParseActivatedAbilities(pm.card)[abIdx];
    if (!ab) { showNotice('That ability is not one the game can run automatically — resolve it from the card text.', 4500); return; }
    const pa = { permId: pm.id, idx: abIdx, label: pm.card.name + ' — ' + ab.label, stage: null, sacPermId: null, discardIdxs: [], target: null };
    if (ab.sacrifice && ab.sacrifice.scope !== 'self') pa.stage = 'sac';
    else if (ab.discard) { pa.stage = 'discard'; pa.discardLeft = ab.discard; }
    else {
      const te = ab.effects.find(playEffectNeedsTarget);
      if (te) {
        pa.stage = 'target';
        pa.targetSpec = te.spec || null;
        pa.targetKind = te.kind === 'damage' ? te.target : (te.spec ? 'perm' : 'creature');
      }
    }
    if (!pa.stage) { playUI.pendingAbility = pa; playFinishPendingAbility(); return; }
    if (pa.stage === 'sac') pa.sacSpec = ab.sacrifice;
    playUI.pendingAbility = pa;
    renderPlay();
    return;
  }
  if (act === 'keep') { playKeepHand(G); renderPlay(); return; }
  if (act === 'mulligan') { playMulligan(G); renderPlay(); return; }
  if (act === 'play-land') {
    const res = playPlayLand(G, 'you', playUI.selHand);
    if (!res.ok) showNotice(res.reason, 4000);
    playUI.selHand = -1;
    renderPlay();
    return;
  }
  if (act === 'cast') {
    const idx = playUI.selHand;
    const card = you.hand[idx];
    if (!card) return;
    if (card.isSplit || card.isMdfc || card.isAdventure) {
      /* v70: a split card opens the half-chooser — you cast ONE
         half at its own cost; the whole-card cost is never what
         a half costs. v74: a modal double-faced card opens the
         same chooser for its faces (a land face is played as a
         land from there). v75: an Adventure card opens it too —
         creature face, or the Adventure/Omen spell face. */
      playUI.splitCast = { idx: idx, card: card };
      renderPlay();
      return;
    }
    /* v73: a spell with {X} in its cost opens the X picker
       first — X is chosen before modes and targets, as the
       rules have it (the pick then rides the normal flows). */
    if (card.cost && card.cost.x > 0) {
      playUI.xCast = { idx: idx, card: card, x: 0, max: playMaxX(G, 'you', card) };
      renderPlay();
      return;
    }
    const eff = playParseEffect(card);
    const etbT = playEtbTargetEffect(card);
    /* v74: an aura with a parsed enchant spec is cast onto its
       host — collect the host tap before anything else (its own
       ETB target, if it also has one, is collected by the
       engine's normal ETB flow after it enters attached). */
    if (card.isAura && card.auraTarget) {
      playUI.pendingCast = { idx: idx, card: card, effect: { kind: 'aura', auraSpec: card.auraTarget }, aura: true };
      renderPlay();
      return;
    }
    if (eff.kind === 'modal') {
      /* v69: the mode chooser comes first — the mode is picked
         before any target, and never for the player. */
      playUI.modeCast = { idx: idx, card: card, modal: eff };
      renderPlay();
    } else if (eff.kind === 'counter') {
      showNotice('A counterspell is cast in answer to a spell — when the Practice AI casts one you can stop, the game pauses and offers this card.', 5000);
    } else if (playSpellNeedsTarget(eff)) {
      playUI.pendingCast = { idx: idx, card: card, effect: eff };
      renderPlay();
    } else if (etbT) {
      playUI.pendingCast = { idx: idx, card: card, effect: etbT, etb: true };
      renderPlay();
    } else {
      const res = playCast(G, 'you', idx, null);
      if (!res.ok) showNotice(res.reason === 'counter-window' ? 'A counterspell is cast in answer to a spell — the game will offer it when the Practice AI casts one you can stop.' : res.reason, 4000);
      playUI.selHand = -1;
      if (G.pendingLook) playUI.lookBottom = new Set();
      renderPlay();
    }
    return;
  }
  if (act === 'cast-commander') {
    if (!you.commandZone) return;
    const card = you.commandZone;
    /* v73: an {X} commander picks X first, like a hand cast. */
    if (card.cost && card.cost.x > 0) {
      playUI.xCast = { commander: true, card: card, x: 0, max: playMaxX(G, 'you', card, playCommanderCost(G, 'you')) };
      renderPlay();
      return;
    }
    const etbT = playEtbTargetEffect(card);
    if (etbT) {
      playUI.pendingCast = { commander: true, card: card, effect: etbT, etb: true };
      renderPlay();
    } else {
      const res = playCastCommander(G, 'you', null);
      if (!res.ok) showNotice(res.reason, 4000);
      if (G.pendingLook) playUI.lookBottom = new Set();
      renderPlay();
    }
    return;
  }
  if (act === 'equip-start') {
    if (playUI.selPerm != null) { playUI.pendingEquip = playUI.selPerm; renderPlay(); }
    return;
  }
  if (act === 'unequip') {
    if (playUI.selPerm != null) {
      const res = playUnequip(G, 'you', playUI.selPerm);
      if (!res.ok) showNotice(res.reason === 'no-equip-cost' ? 'That Equipment’s equip cost isn’t a plain mana cost — move it by hand from the card text.' : res.reason, 4000);
      playUI.selPerm = null;
      renderPlay();
    }
    return;
  }
  if (act === 'cancel-equip') { playUI.pendingEquip = null; renderPlay(); return; }
  /* v75: the crew flow's buttons. */
  if (act === 'crew-start') {
    if (playUI.selPerm != null) { playUI.pendingCrew = { vehId: playUI.selPerm, picked: [] }; playUI.selPerm = null; renderPlay(); }
    return;
  }
  if (act === 'crew-confirm') {
    const pc = playUI.pendingCrew;
    if (pc) {
      const res = playCrewVehicle(G, 'you', pc.vehId, pc.picked.slice());
      if (!res.ok) showNotice(res.reason, 4000);
      playUI.pendingCrew = null;
      renderPlay();
    }
    return;
  }
  if (act === 'cancel-crew') { playUI.pendingCrew = null; renderPlay(); return; }
  /* v75: cast a creature from exile — it was on an adventure.
     A creature whose enter effect needs a target collects the
     tap first, like a hand cast. */
  if (act === 'cast-adventure') {
    const card = you.exile[Number(midx)];
    if (!card || !(G.adventures || []).some(a => a.who === 'you' && a.card === card)) { showNotice('That card is no longer on an adventure.', 4000); return; }
    const creature = card.faces ? card.faces[0] : card;
    const etbT = playEtbTargetEffect(creature);
    if (etbT) {
      playUI.pendingCast = { adventureCard: card, card: creature, effect: etbT, etb: true };
      renderPlay();
    } else {
      const res = playCastFromExile(G, 'you', card, null);
      if (!res.ok) showNotice(res.reason, 4000);
      if (G.pendingLook) playUI.lookBottom = new Set();
      renderPlay();
    }
    return;
  }
  if (act === 'deselect-perm') { playUI.selPerm = null; renderPlay(); return; }
  if (act === 'view-perm') {
    const pm = you.battlefield.find(x => x.id === playUI.selPerm);
    if (pm) playZoom(pm.card, pm);
    return;
  }
  if (act === 'look-done') {
    if (G.pendingLook && G.pendingLook.pickLand) playApplyLookLand(G);
    else playApplyLook(G, Array.from(playUI.lookBottom));
    playUI.lookBottom = new Set();
    playAfterStack();
    return;
  }
  /* v73: the proliferate chooser's Done — apply the ticked
     objects and let the stack / turn flow resume. */
  if (act === 'prolif-done') {
    playFinishProliferate(G);
    playAfterStack();
    return;
  }
  /* v73: finish the Mothman mill pick early ("up to X"). */
  if (act === 'millpick-done') {
    playFinishMillPick(G);
    playAfterStack();
    return;
  }
  /* v73: the X picker — step X within what can be paid, then
     confirm into the normal target / mode flows (the pick rides
     pendingCast / modeCast into playCast). */
  if (act === 'x-minus' || act === 'x-plus') {
    const xc = playUI.xCast;
    if (xc) {
      xc.x = Math.max(0, Math.min(xc.max, xc.x + (act === 'x-plus' ? 1 : -1)));
      renderPlay();
    }
    return;
  }
  if (act === 'x-confirm') {
    const xc = playUI.xCast;
    if (!xc) return;
    playUI.xCast = null;
    if (xc.commander) {
      const etbT = playEtbTargetEffect(xc.card);
      if (etbT) {
        playUI.pendingCast = { commander: true, card: xc.card, effect: etbT, xValue: xc.x };
        renderPlay();
        return;
      }
      const res = playCastCommander(G, 'you', null, xc.x);
      if (!res.ok) showNotice(res.reason, 4000);
      renderPlay();
      return;
    }
    const eff = playParseEffect(xc.card);
    if (eff.kind === 'modal') {
      playUI.modeCast = { idx: xc.idx, card: xc.card, modal: eff, faceIdx: xc.faceIdx, xValue: xc.x };
      renderPlay();
      return;
    }
    const etbT = playEtbTargetEffect(xc.card);
    if (playSpellNeedsTarget(eff) || etbT) {
      playUI.pendingCast = { idx: xc.idx, card: xc.card, effect: playSpellNeedsTarget(eff) ? eff : etbT, faceIdx: xc.faceIdx, xValue: xc.x };
      renderPlay();
      return;
    }
    const res = playCast(G, 'you', xc.idx, null, null, xc.faceIdx, xc.x);
    if (!res.ok && res.reason !== 'needs-target') showNotice(res.reason, 4000);
    playUI.selHand = -1;
    renderPlay();
    return;
  }
  if (act === 'cancel-cast') { playUI.pendingCast = null; playUI.modeCast = null; playUI.splitCast = null; playUI.xCast = null; renderPlay(); return; }
  if (act === 'cancel-ability') { playUI.pendingAbility = null; renderPlay(); return; }
  if (act === 'deselect') { playUI.selHand = -1; renderPlay(); return; }
  if (act === 'view-sel') { const c = playSelectedCard(); if (c) playZoom(c); return; }
  if (act === 'go-combat') {
    /* v66: the beginning-of-combat step comes first — its
       triggers fire (and settle) before attackers are declared. */
    if (playBeginCombat(G)) { playUI.afterStack = 'attackers'; renderPlay(); return; }
    G.step = 'attackers'; playUI.attackers = new Set(); playUI.selHand = -1; renderPlay(); return;
  }
  if (act === 'no-attack') { G.step = 'main2'; playLog(G, 'Second main phase.'); renderPlay(); return; }
  if (act === 'confirm-attack') {
    const res = playDeclareAttackers(G, 'you', Array.from(playUI.attackers), playUI.attackTargets); /* v74: per-attacker planeswalker aim */
    playUI.attackTargets = {};
    if (!res.ok) { showNotice(res.reason, 4000); return; }
    /* v68: your attack triggers may be waiting on you — the
       combat itself resumes through playAfterStack. */
    if (G.pendingStackTarget || G.pendingLook || G.pendingDiscard || G.pendingSearch || G.pendingCounter || G.pendingModeChoice || G.pendingGravePick || G.pendingProliferate || G.pendingMillPick) { playUI.afterStack = 'your-combat'; renderPlay(); return; }
    playFinishYourCombat();
    return;
  }
  if (act === 'done-block') {
    /* v67: a menace attacker with exactly one blocker is not
       blocked at all — catch it here with a plain explanation
       instead of letting the block silently not count. */
    const blockCounts = {};
    Object.keys(playUI.blocks).forEach(bid => { const aid = playUI.blocks[bid]; blockCounts[aid] = (blockCounts[aid] || 0) + 1; });
    const loneMenace = Object.keys(blockCounts).map(Number).find(aid => {
      const a = G.players.ai.battlefield.find(pm => pm.id === aid);
      return a && playHasKw(a, 'menace') && blockCounts[aid] === 1;
    });
    if (loneMenace != null) {
      const a = G.players.ai.battlefield.find(pm => pm.id === loneMenace);
      showNotice(a.card.name + ' has menace — it can only be blocked by two or more creatures. Add a second blocker, or tap the lone blocker again to take the block back.', 5000);
      return;
    }
    playResolveCombat(G, playUI.blocks);
    playUI.blocks = {}; playUI.selBlocker = null;
    if (G.winner) { renderPlay(); return; }
    if (G.pendingStackTarget || G.pendingLook || G.pendingDiscard || G.pendingSearch || G.pendingCounter || G.pendingModeChoice || G.pendingGravePick || G.pendingProliferate || G.pendingMillPick) { playUI.afterStack = 'after-blocks'; renderPlay(); return; }
    playAfterBlocks();
    return;
  }
  if (act === 'clear-block') { playUI.blocks = {}; playUI.selBlocker = null; renderPlay(); return; }
  if (act === 'end-turn') {
    playUI.selHand = -1; playUI.pendingCast = null; playUI.splitCast = null; playUI.pendingAbility = null;
    /* v66: the end step comes first — its triggers fire (and
       settle) before the cleanup step's discard. */
    if (playEndStep(G)) { playUI.afterStack = 'end-turn'; renderPlay(); return; }
    playProceedEndTurn();
    return;
  }
}

function initPlay() {
  const page = $('#page-play');
  if (!page) return;
  page.addEventListener('click', (e) => {
    const el = e.target.closest('[data-pact]');
    if (!el) return;
    const kind = el.getAttribute('data-pact');
    if (kind === 'perm') playHandlePermTap(el.getAttribute('data-side'), Number(el.getAttribute('data-pid')));
    else if (kind === 'hand') playHandleHandTap(Number(el.getAttribute('data-idx')));
    else if (kind === 'player') playHandlePlayerTap(el.getAttribute('data-side'));
    else if (kind === 'zone') playHandleZoneTap(el.getAttribute('data-side'));
    else if (kind === 'look') {
      const i = Number(el.getAttribute('data-idx'));
      const G2 = playUI.game;
      if (G2 && G2.pendingLook && G2.pendingLook.pickLand) {
        /* v76: pickLand mode — tapping a LAND chooses it for
           the battlefield (tapping it again un-chooses it);
           tapping a non-land says why instead of doing nothing
           (the v71 rule: a shown control never fails silently). */
        const shown = playPeekTop(G2, 'you', G2.pendingLook.n);
        const c = shown[i];
        if (!c) { /* nothing to pick */ }
        else if (!c.isLand) showNotice(c.name + ' is not a land — only a land card can be put onto the battlefield this way.', 3500);
        else G2.pendingLook.pickIdx = (G2.pendingLook.pickIdx === i ? -1 : i);
      } else {
        if (playUI.lookBottom.has(i)) playUI.lookBottom.delete(i); else playUI.lookBottom.add(i);
      }
      renderPlay();
    }
    else if (kind === 'search') {
      /* v69: a library-search pick tile */
      if (playUI.game) playSearchToggle(playUI.game, Number(el.getAttribute('data-idx')));
      renderPlay();
    }
    else if (kind === 'grave') {
      /* v72: a graveyard-pick tile — the pick itself resolves
         the paused reanimation trigger (and says why if the
         card is somehow no longer a legal pick). */
      if (playUI.game) {
        const r = playApplyGravePick(playUI.game, Number(el.getAttribute('data-idx')));
        if (!r.ok) showNotice(r.reason, 4000);
      }
      renderPlay();
    }
    else if (kind === 'prolif') {
      /* v73: a proliferate chooser tile toggles that object. */
      if (playUI.game) playProliferateToggle(playUI.game, el.getAttribute('data-key'));
      renderPlay();
    }
    else if (kind === 'btn') playHandleButton(el.getAttribute('data-act'), el.getAttribute('data-midx'), el.getAttribute('data-pid'), el.getAttribute('data-aidx'));
  });
  /* v63: if the phone rotates or the viewport changes mid-game,
     re-render so the hand grid re-fits (renderPlay is idempotent —
     it is already called after every game action). */
  window.addEventListener('resize', () => { if (playUI.game) renderPlay(); });
  $('#play-start').addEventListener('click', playStartGame);
  $('#play-quit').addEventListener('click', playQuitGame);
  $('#play-zoom-close').addEventListener('click', () => { $('#play-zoom').hidden = true; });
  $('#play-zoom').addEventListener('click', (e) => { if (e.target === e.currentTarget) e.currentTarget.hidden = true; });
}
/* PLAY-UI-END */

document.addEventListener('DOMContentLoaded', () => {
  $('#btn-google').addEventListener('click', signInWithGoogle);
  $('#notify-toggle').addEventListener('click', () => { if (pushSub) disablePush(); else enablePush(); });
  $('#trades-notify-enable').addEventListener('click', enablePush);
  $$('.install-btn').forEach(b => b.addEventListener('click', onInstallClick));
  $$('.share-btn').forEach(b => b.addEventListener('click', () => shareSite(b)));
  $('#btn-signout').addEventListener('click', async () => { await sb.auth.signOut(); enterAuth(); });
  $('#brand-home').addEventListener('click', () => { loadMyBinders(); showPage('home'); });

  $$('.tab').forEach(t => t.addEventListener('click', () => {
    const nav = t.getAttribute('data-nav');
    if (nav !== 'lookup') stopLive();
    if (nav === 'home') { loadMyBinders(); showPage('home'); }
    if (nav === 'members') { loadMembers(); showPage('members'); }
    if (nav === 'trades') { loadTrades(); paintPushState(); showPage('trades'); }
    if (nav === 'decks') { loadDecks(); showPage('decks'); }
    if (nav === 'play') { showPage('play'); loadPlaySetup(); }
    if (nav === 'lookup') { showPage('lookup'); }
    if (nav === 'spares') { loadSpares(); showPage('spares'); }
    if (nav === 'profile') { paintProfileForm(); showPage('profile'); }
  }));

  // ⋯ More menu: opens/closes the dropdown; picking a page closes it;
  // tapping anywhere outside closes it too.
  const tabMenu = $('#tab-menu');
  $('#tab-more').addEventListener('click', (e) => { e.stopPropagation(); tabMenu.hidden = !tabMenu.hidden; });
  document.addEventListener('click', (e) => {
    if (!tabMenu.hidden && !e.target.closest('.tab-menu-wrap')) tabMenu.hidden = true;
  });
  $$('.tab-menu-item').forEach(b => b.addEventListener('click', () => { tabMenu.hidden = true; }));

  /* Phase 2 wiring */
  $('#member-search').addEventListener('input', (e) => renderMemberList(e.target.value));
  $('#btn-propose-trade').addEventListener('click', () => openCompose(state.memberProfile));
  $('#compose-back').addEventListener('click', () => { state.compose = null; showPage('member'); });
  const onPhotoInput = (e) => {
    const file = e.target.files && e.target.files[0];
    e.target.value = ''; // let the same photo be picked again later
    if (file) onPhotoFile(file);
  };
  $('#photo-file-cam').addEventListener('change', onPhotoInput);
  $('#photo-file-pick').addEventListener('change', onPhotoInput);
  $('#live-torch').addEventListener('click', toggleLiveTorch);
  const lensBtnEl = $('#live-lens');
  if (lensBtnEl) lensBtnEl.addEventListener('click', cycleScannerLens);
  $('#live-stage').addEventListener('click', (e) => {
    if (!live.stream) return;
    // Reuse the sampler's cached #live-video element: it is static
    // in index.html and never recreated, so querying it again on
    // every tap-to-focus is pure overhead. A null result is not
    // cached, so a missing element is retried on the next tap
    // exactly as the per-tap query behaved — and dereferencing a
    // null video here throws in the same place the old query's
    // result did. This mirrors the startLive/stopLive reuse.
    if (!live.videoEl) live.videoEl = $('#live-video');
    const v = live.videoEl;
    const r = v.getBoundingClientRect();
    if (!r.width || !r.height) return;
    focusCameraAtPoint(live.stream, (e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height);
  });
  $('#live-toggle').addEventListener('click', startLive);
  $('#live-stop').addEventListener('click', stopLive);
  document.addEventListener('visibilitychange', () => { if (document.hidden) stopLive(); });
  $('#lookup-form').addEventListener('submit', searchLookup);
  $('#lookup-input').addEventListener('input', onLookupType);
  $('#quickfile-toggle').addEventListener('click', toggleQuickFilePanel);
  $('#quickfile-form').addEventListener('submit', (e) => { e.preventDefault(); runQuickFile(); });
  $('#quickfile-batch-review').addEventListener('click', runQuickFileBatch);
  $('#quickfile-batch-file').addEventListener('click', fileQuickFileBatch);
  initQuickFileVoice();
  $('#precon-toggle').addEventListener('click', togglePreconPanel);
  $('#precon-form').addEventListener('submit', (e) => { e.preventDefault(); renderPreconResults(); });
  $('#precon-input').addEventListener('input', renderPreconResults);
  $('#compose-send').addEventListener('click', sendProposal);
  $('#compose-give-search').addEventListener('input', renderComposeLists);
  $('#compose-get-search').addEventListener('input', renderComposeLists);
  $('#trade-log-search').addEventListener('input', () => loadTrades());
  $('#spares-aim').addEventListener('change', renderMySpares);
  $('#want-search-form').addEventListener('submit', searchWants);

  /* Phase 4 wiring — decks */
  $('#btn-new-deck').addEventListener('click', () => openDeckDialog(null));
  $('#deck-form').addEventListener('submit', saveDeck);
  $('#deck-cancel').addEventListener('click', () => $('#deck-dialog').close());
  // v20: card detail dialog — Close button and backdrop tap both dismiss it.
  $('#cd-close').addEventListener('click', () => $('#card-dialog').close());
  $('#cd-flip').addEventListener('click', () => {
    if (cdFaces.length < 2) return;
    cdFaceIdx = (cdFaceIdx + 1) % cdFaces.length;
    const img = $('#cd-img');
    img.src = cdFaces[cdFaceIdx];
    img.hidden = false;
  });
  $('#card-dialog').addEventListener('click', (e) => { if (e.target === e.currentTarget) e.currentTarget.close(); });
  $('#btn-edit-deck').addEventListener('click', () => openDeckDialog(state.currentDeck));
  $('#btn-delete-deck').addEventListener('click', deleteCurrentDeck);
  $('#btn-import-deck').addEventListener('click', () => {
    $('#import-status').textContent = '';
    $('#import-dialog').showModal();
  });
  $('#import-cancel').addEventListener('click', () => $('#import-dialog').close());
  $('#import-go').addEventListener('click', importDecklist);
  $('#deck-back').addEventListener('click', () => {
    if (state.deckBack === 'member' && state.memberProfile) showPage('member');
    else { loadDecks(); showPage('decks'); }
  });
  $('#deck-search-form').addEventListener('submit', searchDeckCards);

  $('#btn-new-binder').addEventListener('click', () => openBinderDialog(null));
  $('#binder-form').addEventListener('submit', saveBinder);
  $('#binder-cancel').addEventListener('click', () => $('#binder-dialog').close());
  $('#btn-edit-binder').addEventListener('click', () => openBinderDialog(state.currentBinder));
  $('#btn-delete-binder').addEventListener('click', deleteCurrentBinder);

  $('#binder-back').addEventListener('click', () => {
    if (state.binderBack === 'member' && state.memberProfile) showPage('member');
    else { loadMyBinders(); showPage('home'); }
  });
  $('#member-back').addEventListener('click', () => { loadMembers(); showPage('members'); });

  $('#sort-select').addEventListener('change', renderCards);
  $('#group-set-toggle').addEventListener('change', renderCards);
  $('#binder-filter').addEventListener('input', renderCards);
  $('#search-form').addEventListener('submit', searchScryfall);

  $('#profile-form').addEventListener('submit', saveProfile);
  $('#profile-ai-finder').addEventListener('change', (e) => {
    try { localStorage.setItem(AI_FINDER_KEY, e.target.checked ? '1' : '0'); } catch (err) {}
    aiFinder.failed = false;
    aiFinderReset();
    const st = $('#ai-finder-status');
    if (e.target.checked) {
      if (st) st.textContent = 'Loading…';
      Promise.all([aiFinderPreload(), ocrPreload()]).then(([ready]) => {
        if (st) st.textContent = ready
          ? 'Ready — it will run in Live scan.'
          : 'Could not load — Live scan will use the normal scanner.';
      });
    } else if (st) st.textContent = '';
  });
  $('#avatar-input').addEventListener('change', (e) => uploadAvatar(e.target.files[0]));
  $('#profile-color-custom').addEventListener('input', (e) => {
    setThemeControl('accent', e.target.value);
  });
  $('#theme-bg-custom').addEventListener('input', (e) => setThemeControl('bg', e.target.value));
  $('#theme-surface-custom').addEventListener('input', (e) => setThemeControl('surface', e.target.value));
  $('#theme-text-custom').addEventListener('input', (e) => setThemeControl('text', e.target.value));
  const bindHex = (sel, key) => {
    $(sel).addEventListener('change', (e) => {
      const hex = normHex(e.target.value);
      if (hex) setThemeControl(key, hex);
      else syncThemeControls(); // not a colour: put the current value back
    });
  };
  bindHex('#theme-bg-hex', 'bg');
  bindHex('#theme-surface-hex', 'surface');
  bindHex('#theme-text-hex', 'text');
  bindHex('#theme-accent-hex', 'accent');
  $('#theme-reset').addEventListener('click', resetThemeDraft);

  initPlay();

  boot();
});
