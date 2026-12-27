// ══════════════════════════════════════════════════════
//  services/i18n.js — 8 langues du site + ?hl=<langue>
//  • Toute page (y compris 404) est redirigée vers son URL avec ?hl=xx.
//  • Le HTML est localisé côté serveur : html lang/dir, canonical, hreflang
//    (8 langues + x-default), og:url, og:locale, title/description et JSON-LD.
//  • public/lang.js + public/i18n-data.js traduisent l'interface côté client.
// ══════════════════════════════════════════════════════
"use strict";
const fs = require("fs");
const path = require("path");

const DATA = require("../public/i18n-data.js");
const PAGES = require("../public/i18n-pages.js").PAGES;
const LANGS = DATA.LANGS;
const ORDER = DATA.ORDER; // [en, es, de, pt, it, ar, zh]
const DEFAULT_LANG = "en";
const BASE = "https://skyfactory.apps.bot-hosting.cloud";
const PUBLIC_DIR = path.resolve(__dirname, "..", "public");

const BY_CODE = {};
for (const l of LANGS) BY_CODE[l.code] = l;
const LANG_CODES = LANGS.map((l) => l.code);
const ASSET_RE = /\.(?:js|mjs|css|map|png|jpe?g|gif|webp|avif|svg|ico|json|xml|txt|woff2?|ttf|eot|otf|mp4|webm|ogg|mp3|wav|m4a|pdf|zip|apk|aab|crx|xpi|exe|msi|dmg|jar|rar|7z|bin|wasm)$/i;
const ALIASES = {
  "/mail": "/skymail/index.html",
  "/mail/": "/skymail/index.html",
  "/skymail/": "/skymail/index.html",
  "/index.html": "/",
  "/acting/index.html": "/acting/",
  "/skybot/index.html": "/skybot/",
  "/skypointy/index.html": "/skypointy/",
};

function isLang(c) {
  const s = String(c || "").toLowerCase();
  return Object.prototype.hasOwnProperty.call(BY_CODE, s);
}
function langInfo(code) {
  return BY_CODE[isLang(code) ? String(code).toLowerCase() : DEFAULT_LANG];
}
function cookieLang(req) {
  const raw = String((req && req.headers && req.headers.cookie) || "");
  for (const part of raw.split(";")) {
    const i = part.indexOf("=");
    if (i < 0) continue;
    if (part.slice(0, i).trim() !== "sf_lang") continue;
    const v = decodeURIComponent(part.slice(i + 1).trim()).toLowerCase();
    if (isLang(v)) return v;
  }
  return null;
}
function getLang(req) {
  const h = String((req && req.query && req.query.hl) || "").toLowerCase();
  if (isLang(h)) return h;
  return cookieLang(req) || DEFAULT_LANG;
}
function esc(v) {
  return String(v == null ? "" : v).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}
// Ajoute (ou remplace) hl=<langue> et le place en dernier paramètre.
function withHl(raw, lang) {
  const code = isLang(lang) ? String(lang).toLowerCase() : DEFAULT_LANG;
  const s = String(raw || "/");
  try {
    const abs = /^https?:\/\//i.test(s);
    const u = new URL(s, BASE);
    u.searchParams.delete("hl");
    u.searchParams.set("hl", code);
    const rel = u.pathname + u.search + u.hash;
    return abs ? u.origin + rel : rel;
  } catch (e) {
    return s;
  }
}
function isPageRequest(req) {
  if (req.method !== "GET" && req.method !== "HEAD") return false;
  const p = String(req.path || "/");
  if (p.startsWith("/api/") || p === "/health" || p.startsWith("/pw/")) return false;
  if (p === "/sitemap.xml" || p === "/robots.txt" || p.startsWith("/.well-known")) return false;
  if (p.startsWith("/acting/poster/")) return false;
  if (p === "/download" || p === "/downloads" || p.startsWith("/download/") || p.startsWith("/downloads/")) return false;
  if (ASSET_RE.test(p)) return false;
  return true;
}
// Redirige toute page sans ?hl valide vers la même URL avec ?hl=xx
// (langue mémorisée dans le cookie sf_lang, sinon anglais par défaut).
function hlRedirect(req, res, next) {
  if (!isPageRequest(req)) return next();
  const raw = req.query && req.query.hl;
  const val = Array.isArray(raw) ? String(raw[0] || "").toLowerCase() : String(raw || "").toLowerCase();
  const lang = isLang(val) ? val : (cookieLang(req) || DEFAULT_LANG);
  if (isLang(val)) {
    try { res.cookie("sf_lang", lang, { maxAge: 31536000000, sameSite: "lax", path: "/" }); } catch (e) {}
  }
  const original = String(req.originalUrl || req.url || "/").split("#")[0];
  const query = original.indexOf("?") >= 0 ? original.slice(original.indexOf("?") + 1) : "";
  const lastParam = query ? (query.split("&").filter(Boolean).pop() || "") : "";
  // hl doit être valide et être le DERNIER paramètre de l'URL.
  if (raw === lang && lastParam === "hl=" + lang) return next();
  const dest = withHl(original, lang);
  res.setHeader("Cache-Control", "no-cache");
  return res.redirect(302, dest);
}
const LEGAL_SERVICES = { acting: "Acting Studio", skybot: "SkyBot Tournament", mail: "SkyMail", skypointy: "Skypointy" };
const LEGAL_LABELS = {
  cgu: { en: "Terms of Service", es: "Condiciones de uso", de: "Nutzungsbedingungen", pt: "Termos de uso", it: "Termini di servizio", ar: "شروط الاستخدام", zh: "服务条款" },
  reglement: { en: "Rules", es: "Normas", de: "Regeln", pt: "Regras", it: "Regole", ar: "القواعد", zh: "规则" },
  conditions: { en: "Terms of use", es: "Condiciones de uso", de: "Nutzungsbedingungen", pt: "Termos de uso", it: "Termini di utilizzo", ar: "شروط الاستخدام", zh: "使用条款" },
};
const LEGAL_DESC = {
  en: (l, s) => `${l} for ${s}, a SkyFactory service: practical rules and conditions of use.`,
  es: (l, s) => `${l} de ${s}, un servicio de SkyFactory: normas y condiciones prácticas de uso.`,
  de: (l, s) => `${l} für ${s}, einen SkyFactory-Dienst: praktische Regeln und Nutzungsbedingungen.`,
  pt: (l, s) => `${l} do ${s}, um serviço SkyFactory: regras e condições práticas de uso.`,
  it: (l, s) => `${l} di ${s}, un servizio SkyFactory: regole e condizioni pratiche di utilizzo.`,
  ar: (l, s) => `${l} لـ ${s}، إحدى خدمات SkyFactory: قواعد وشروط استخدام عملية.`,
  zh: (l, s) => `${s}（SkyFactory 服务）的${l}：实用规则与使用条件。`,
};
function pageMeta(pathname, lang, status) {
  if (!lang) return null;
  const idx = ORDER.indexOf(lang);
  if (idx < 0) return null;
  let key = String(pathname || "/");
  try { key = decodeURIComponent(key); } catch (e) {}
  if (ALIASES[key]) key = ALIASES[key];
  if (status === 404) key = "__404__";
  if (status !== 404) {
    const lm = /^\/(acting|skybot|mail|skypointy)\/(cgu|reglement|conditions)\.html$/.exec(key);
    if (lm) {
      const svc = LEGAL_SERVICES[lm[1]];
      const label = LEGAL_LABELS[lm[2]][lang];
      return { title: `${label} — ${svc} | SkyFactory`, description: LEGAL_DESC[lang](label, svc) };
    }
  }
  const row = PAGES[key];
  if (!row) return null;
  const item = row[idx];
  if (!item) return null;
  return { title: item[0] || null, description: item[1] || null };
}
function replaceMetaContent(html, attr, value, selectorRe) {
  if (!value) return html;
  return html.replace(selectorRe, (tag) => tag.replace(/content=["'][^"']*["']/i, `content="${esc(value)}"`));
}
function applyHtmlI18n(html, opts) {
  if (typeof html !== "string") return html;
  if (html.indexOf('data-sf-i18n="1"') !== -1) return html;
  const lang = isLang(opts && opts.lang) ? opts.lang : DEFAULT_LANG;
  const info = langInfo(lang);
  const status = Number(opts && opts.status) || 200;
  const pathname = (opts && opts.pathname) || "/";
  const bcp = info.locale.replace("_", "-");

  // <html lang dir>
  if (/<html\b[^>]*>/i.test(html)) {
    html = html.replace(/<html\b[^>]*>/i, `<html lang="${lang}" dir="${info.dir}" data-sf-i18n="1">`);
  } else {
    html = `<html lang="${lang}" dir="${info.dir}" data-sf-i18n="1">` + html;
  }

  // canonical + hreflang (8 langues + x-default)
  const canonRe = /<link\b[^>]*rel=["']canonical["'][^>]*>/i;
  const canonMatch = html.match(canonRe);
  let canonicalBase = "";
  if (canonMatch) {
    const hrefM = canonMatch[0].match(/href=["']([^"']+)["']/i);
    if (hrefM) {
      let href = hrefM[1];
      try {
        const u = new URL(href, BASE);
        canonicalBase = /^https?:\/\//i.test(href) ? u.origin + u.pathname : u.pathname;
      } catch (e) {
        canonicalBase = href.split("?")[0].split("#")[0];
      }
    }
  }
  if (canonicalBase) {
    const canon = withHl(canonicalBase, lang);
    const alts = LANGS.map((l) => `<link rel="alternate" hreflang="${l.code}" href="${esc(withHl(canonicalBase, l.code))}">`).join("\n") + `\n<link rel="alternate" hreflang="x-default" href="${esc(withHl(canonicalBase, DEFAULT_LANG))}">`;
    html = html.replace(/\n?[ \t]*<link\b[^>]*hreflang=["'][^"']*["'][^>]*>/gi, "");
    html = html.replace(canonRe, `<link rel="canonical" href="${esc(canon)}">\n${alts}`);
    html = replaceMetaContent(html, "url", canon, /<meta\b[^>]*property=["']og:url["'][^>]*>/gi);
  }

  // og:locale
  html = html.replace(/(<meta\b[^>]*property=["']og:locale["'][^>]*content=["'])[^"']*(["'])/i, `$1${info.locale}$2`);
  html = html.replace(/(<meta\b[^>]*content=["'])[^"']*(["'][^>]*property=["']og:locale["'])/i, `$1${info.locale}$2`);

  // title + descriptions localisés
  const meta = pageMeta(pathname, lang, status);
  if (meta && meta.title) {
    html = html.replace(/<title>[\s\S]*?<\/title>/i, `<title>${esc(meta.title)}</title>`);
    html = replaceMetaContent(html, "t", meta.title, /<meta\b[^>]*property=["']og:title["'][^>]*>/gi);
    html = replaceMetaContent(html, "t", meta.title, /<meta\b[^>]*name=["']twitter:title["'][^>]*>/gi);
  }
  if (meta && meta.description) {
    html = html.replace(/<meta\b[^>]*name=["']description["'][^>]*>/i, `<meta name="description" content="${esc(meta.description)}">`);
    html = replaceMetaContent(html, "d", meta.description, /<meta\b[^>]*property=["']og:description["'][^>]*>/gi);
    html = replaceMetaContent(html, "d", meta.description, /<meta\b[^>]*name=["']twitter:description["'][^>]*>/gi);
  }

  // JSON-LD : langue du contenu
  html = html.replace(/("inLanguage"\s*:\s*)"fr(?:-[A-Za-z]{2})?"/g, `$1"${bcp}"`);
  html = html.replace(/("availableLanguage"\s*:\s*)\[[^\]]*\]/g, `$1[${LANG_CODES.map((c) => `"${c}"`).join(",")}]`);
  html = html.replace(/("knowsLanguage"\s*:\s*)\[[^\]]*\]/g, `$1[${LANG_CODES.map((c) => `"${c}"`).join(",")}]`);

  // Styles responsives globaux (toutes les pages, y compris 404 et pages dynamiques)
  if (html.indexOf('id="sf-responsive"') === -1) {
    const respCss = "html,body{max-width:100%;overflow-x:clip}img,video,iframe,canvas,svg{max-width:100%}pre,code{white-space:pre-wrap;overflow-wrap:anywhere}@media(max-width:768px){header,.top{flex-wrap:wrap}.nav-links{flex-wrap:wrap;max-width:100%}input,select,textarea,button{max-width:100%}.card{max-width:calc(100% - 1rem)!important}table{display:block;max-width:100%;overflow-x:auto}#sf-feedback{width:calc(100% - 1.5rem)!important}#sf-feedback form{display:block!important;width:100%!important;max-width:100%!important;padding:0!important;margin:0!important;gap:0!important}}";
    if (/<\/head>/i.test(html)) html = html.replace(/<\/head>/i, `<style id="sf-responsive">${respCss}</style>\n</head>`);
    else html = `<style id="sf-responsive">${respCss}</style>\n` + html;
  }

  // Scripts de traduction + sélecteur de langue sur toutes les pages.
  // On ne cherche qu'une vraie balise complète (fermeture littérale </script>)
  // pour ne pas injecter dans un modèle JS contenant « <\/script> ».
  const langTagRe = /<script\b[^>]*src=["']\/lang\.js["'][^>]*>\s*<\/script>/i;
  if (html.indexOf("/i18n-data.js") === -1) {
    const m = html.match(langTagRe);
    if (m) {
      html = html.replace(m[0], () => `<script src="/i18n-data.js"></script>\n` + m[0]);
    } else if (/<\/body>/i.test(html)) {
      html = html.replace(/<\/body>/i, `<script src="/i18n-data.js"></script>\n<script src="/lang.js" defer></script>\n</body>`);
    } else {
      html += `\n<script src="/i18n-data.js"></script>\n<script src="/lang.js" defer></script>`;
    }
  } else if (!langTagRe.test(html)) {
    if (/<\/body>/i.test(html)) html = html.replace(/<\/body>/i, `<script src="/lang.js" defer></script>\n</body>`);
    else html += `\n<script src="/lang.js" defer></script>`;
  }
  return html;
}
// Enveloppe res.send pour localiser toutes les réponses HTML (statiques,
// dynamiques, 404, page de pause…).
function htmlMiddleware(req, res, next) {
  const originalSend = res.send.bind(res);
  res.send = function (body) {
    try {
      if (typeof body === "string" && body.length && body.indexOf('data-sf-i18n="1"') === -1) {
        const ct = String(res.getHeader("Content-Type") || "");
        if (/text\/html/i.test(ct) || /^\s*<!DOCTYPE html/i.test(body) || /^\s*<html\b/i.test(body)) {
          const lang = getLang(req);
          body = applyHtmlI18n(body, { pathname: req.path || "/", lang: lang, status: res.statusCode });
          res.setHeader("Content-Language", lang);
        }
      }
    } catch (e) {
      console.error("i18n HTML:", e.message);
    }
    return originalSend(body);
  };
  next();
}
function resolveHtmlFile(pathname) {
  let p = String(pathname || "/");
  try { p = decodeURIComponent(p); } catch (e) { return null; }
  if (!p || p.indexOf("\0") !== -1 || p.indexOf("..") !== -1) return null;
  if (ALIASES[p]) p = ALIASES[p];
  const rel = p.replace(/^\/+/, "");
  let candidates = [];
  if (rel === "") candidates = ["index.html"];
  else if (p.endsWith("/")) candidates = [rel + "index.html"];
  else if (/\.html?$/i.test(rel)) candidates = [rel];
  else return null;
  for (const c of candidates) {
    const full = path.resolve(PUBLIC_DIR, c);
    if (!full.startsWith(PUBLIC_DIR + path.sep)) continue;
    try {
      if (fs.statSync(full).isFile()) return full;
    } catch (e) {}
  }
  return null;
}
// Sert les fichiers HTML statiques via res.send pour appliquer la localisation.
function staticHtml(req, res, next) {
  if (req.method !== "GET" && req.method !== "HEAD") return next();
  if (req.path === "/" || req.path === "") return next(); // route dédiée /
  const file = resolveHtmlFile(req.path);
  if (!file) return next();
  try {
    const html = fs.readFileSync(file, "utf8");
    res.setHeader("Cache-Control", "public, max-age=300");
    return res.type("html").send(html);
  } catch (e) {
    return next();
  }
}
function sendHtmlFile(req, res, file) {
  const html = fs.readFileSync(file, "utf8");
  return res.type("html").send(html);
}

module.exports = {
  LANGS,
  ORDER,
  LANG_CODES,
  DEFAULT_LANG,
  BASE,
  isLang,
  langInfo,
  getLang,
  withHl,
  pageMeta,
  applyHtmlI18n,
  hlRedirect,
  htmlMiddleware,
  staticHtml,
  sendHtmlFile,
};
