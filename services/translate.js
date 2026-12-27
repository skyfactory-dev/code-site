// Traduction automatique gratuite (Google Translate via l'endpoint public
// « clients5.google.com », sans clé) + cache mémoire et repli MyMemory.
// L'interface traduit tous les textes de la page (titres, cartes, boutons,
// placeholders, contenus chargés par l'API) via POST /api/translate.
"use strict";

const TARGETS = new Set(["en", "es", "de", "pt", "it", "ar", "zh"]);
const MAX_TEXTS = 120;
const MAX_CHARS = 20000;
const FLUSH_CACHE_AFTER = 5000;
const cache = new Map();
// Noms de marque à ne pas traduire (comme les noms propres dans Google Traduction).
const BRANDS = [
  "SkyBot Tournament", "Acting Studio", "SkyFactory", "Patience Bot", "TournAdmin",
  "SkyBot", "SkyMail", "Skypointy", "Tournely", "Matcherino", "Discord", "Skweby",
  "Patience", "Acting", "Studio", "Factory", "Sky",
];
const BRAND_RE = new RegExp(BRANDS.map((b) => b.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).sort((a, b) => b.length - a.length).join("|"), "g");
function protectBrands(text) {
  const kept = [];
  const out = text.replace(BRAND_RE, (m) => {
    const id = kept.length;
    kept.push(m);
    return "QQSF" + id + "QQ";
  });
  return { text: out, kept };
}
function restoreBrands(text, kept) {
  if (!kept || !kept.length) return text;
  return text.replace(/QQSF(\d+)QQ/g, (m, i) => (kept[Number(i)] !== undefined ? kept[Number(i)] : m));
}

function cacheKey(lang, text) {
  return lang + "\u0000" + text;
}
function trimCache() {
  if (cache.size <= FLUSH_CACHE_AFTER) return;
  const drop = cache.size - 4000;
  let n = 0;
  for (const k of cache.keys()) {
    cache.delete(k);
    if (++n >= drop) break;
  }
}

function parseGoogle(data) {
  if (typeof data === "string") return [data];
  if (!Array.isArray(data)) return null;
  const out = [];
  for (const item of data) {
    if (typeof item === "string") out.push(item);
    else if (Array.isArray(item) && typeof item[0] === "string") out.push(item[0]);
    else return null;
  }
  return out;
}

async function googleBatch(texts, lang) {
  const url = new URL("https://clients5.google.com/translate_a/t");
  url.searchParams.set("client", "dict-chrome-ex");
  url.searchParams.set("sl", "auto");
  url.searchParams.set("tl", lang);
  for (const t of texts) url.searchParams.append("q", t);
  const res = await fetch(url, {
    signal: AbortSignal.timeout(9000),
    headers: {
      "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/124 Safari/537.36",
      "Accept": "application/json,text/plain,*/*",
    },
  });
  if (!res.ok) throw new Error("google http " + res.status);
  const data = await res.json();
  const out = parseGoogle(data);
  if (!out || out.length !== texts.length) throw new Error("google bad response");
  return out;
}

async function myMemoryOne(text, lang) {
  try {
    const url = new URL("https://api.mymemory.translated.net/get");
    url.searchParams.set("q", text);
    url.searchParams.set("langpair", "fr|" + lang);
    const res = await fetch(url, { signal: AbortSignal.timeout(8000) });
    if (!res.ok) return text;
    const data = await res.json();
    const t = data && data.responseData && data.responseData.translatedText;
    if (typeof t !== "string" || !t.trim() || /MYMEMORY WARNING|INVALID LANGUAGE PAIR/i.test(t)) return text;
    return t;
  } catch (e) {
    return text;
  }
}
async function fallbackBatch(texts, lang) {
  const out = [];
  for (const t of texts) out.push(await myMemoryOne(t, lang));
  return out;
}

function splitLongText(text, max) {
  const parts = [];
  let rest = text;
  while (rest.length > max) {
    let cut = rest.lastIndexOf(". ", max);
    if (cut < Math.floor(max * 0.4)) cut = rest.lastIndexOf(" ", max);
    if (cut < Math.floor(max * 0.4)) cut = max;
    const end = cut + 1;
    parts.push(rest.slice(0, end));
    rest = rest.slice(end);
  }
  if (rest) parts.push(rest);
  return parts;
}

async function translateChunks(texts, lang) {
  // Découpe en petits morceaux (URL courtes + textes longs découpés par phrase).
  const pieces = [];
  for (let i = 0; i < texts.length; i++) {
    const t = texts[i];
    if (t.length <= 1300) pieces.push({ text: t, orig: i });
    else for (const p of splitLongText(t, 1300)) pieces.push({ text: p, orig: i });
  }
  const results = new Array(texts.length).fill(null);
  let idx = 0;
  while (idx < pieces.length) {
    const batch = [];
    const origs = [];
    let chars = 0;
    while (idx < pieces.length && batch.length < 20 && chars < 1300) {
      const p = pieces[idx];
      if (batch.length && chars + p.text.length > 1300) break;
      batch.push(p.text);
      origs.push(p.orig);
      chars += p.text.length;
      idx++;
    }
    const protectedBatch = batch.map(protectBrands);
    const sendBatch = protectedBatch.map((p) => p.text);
    let trs;
    try {
      trs = await googleBatch(sendBatch, lang);
    } catch (e) {
      trs = await fallbackBatch(sendBatch, lang);
    }
    for (let i = 0; i < batch.length; i++) {
      const s = batch[i];
      const tr = trs && typeof trs[i] === "string" && trs[i].trim() ? trs[i] : s;
      const o = origs[i];
      if (results[o] === null) results[o] = "";
      results[o] += restoreBrands(tr, protectedBatch[i].kept);
    }
  }
  return results.map((v, i) => (v === null ? texts[i] : v));
}

function initTranslate(app) {
  app.post("/api/translate", async (req, res) => {
    try {
      const lang = String((req.body && req.body.lang) || "").toLowerCase();
      const raw = req.body && Array.isArray(req.body.texts) ? req.body.texts : [];
      const srcs = raw.map((t) => (typeof t === "string" ? t : ""));
      if (!TARGETS.has(lang) || !srcs.length) {
        return res.json({ success: true, translations: srcs });
      }
      if (srcs.length > MAX_TEXTS || srcs.reduce((n, s) => n + s.length, 0) > MAX_CHARS) {
        return res.status(413).json({ success: false, translations: srcs });
      }
      const out = new Array(srcs.length);
      const missing = new Map();
      for (let i = 0; i < srcs.length; i++) {
        const s = srcs[i];
        if (!s.trim()) { out[i] = s; continue; }
        const k = cacheKey(lang, s);
        if (cache.has(k)) { out[i] = cache.get(k); continue; }
        if (!missing.has(s)) missing.set(s, []);
        missing.get(s).push(i);
      }
      const unique = Array.from(missing.keys());
      if (unique.length) {
        const trs = await translateChunks(unique, lang);
        for (let j = 0; j < unique.length; j++) {
          const s = unique[j];
          const tr = trs[j];
          cache.set(cacheKey(lang, s), tr);
          for (const pos of missing.get(s)) out[pos] = tr;
        }
        trimCache();
      }
      for (let i = 0; i < srcs.length; i++) if (out[i] === undefined) out[i] = srcs[i];
      res.setHeader("Cache-Control", "no-store");
      return res.json({ success: true, translations: out });
    } catch (e) {
      console.error("translate:", e.message);
      const srcs = req.body && Array.isArray(req.body.texts) ? req.body.texts.map((t) => (typeof t === "string" ? t : "")) : [];
      return res.status(500).json({ success: false, translations: srcs });
    }
  });
}

module.exports = { initTranslate };
