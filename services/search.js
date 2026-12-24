// ══════════════════════════════════════════════════════
//  services/search.js — Moteur de recherche interne SkyFactory
//  Remplace la page « tableau des services » (/service.html).
//
//  Principe :
//   - Indexe automatiquement les pages publiques de public/ (titre, description,
//     mots-clés du service, titres h1-h3, texte) + les films publics Acting.
//   - Respecte robots.txt (Disallow) et la balise meta robots noindex.
//   - GET /service.html            → page de recherche (rendue côté serveur)
//   - GET /service.html?q=...      → résultats (en-tête noindex, follow)
//   - GET /api/search?q=...&cat=   → résultats JSON (suggestions en direct)
//
//  Les résultats contiennent de vrais liens <a href> vers les pages : les robots
//  Google/Bing peuvent les suivre pour découvrir et indexer le site plus vite.
// ══════════════════════════════════════════════════════
"use strict";
const fs = require("fs");
const path = require("path");

const PUBLIC_DIR = path.join(__dirname, "..", "public");
const BASE_URL = "https://skyfactory.apps.bot-hosting.cloud";
const CACHE_MS = 5 * 60 * 1000;

const SERVICES = {
  acting: { label: "Acting Studio", icon: "🎬", desc: "Plateforme de création cinématographique : films, scènes et castings." },
  skybot: { label: "SkyBot Tournament", icon: "🏆", desc: "Bot Discord de gestion de tournois gaming." },
  sertourn: { label: "Tournely", icon: "🧩", desc: "Extension et panel de gestion de tournois Matcherino." },
  patience: { label: "Patience Bot", icon: "🤖", desc: "Bot multi-plateformes pour Discord, Twitch et TikTok." },
  skymail: { label: "SkyMail", icon: "📧", desc: "Webmail gratuit : créez votre adresse @skyfactory.mailk.us et gérez votre boîte." },
  skypointy: { label: "Skypointy", icon: "🪙", desc: "Sondages rémunérés et récompenses en points virtuels." },
  skyfactory: { label: "SkyFactory", icon: "✨", desc: "Accueil, statut, pages légales et informations du site." },
};
// Tournely (sertourn) et Patience Bot (patience) ne sont pas encore publics :
// exclus du moteur de recherche et des filtres.
const HIDDEN_SERVICES = new Set(["sertourn", "patience"]);
const SERVICE_ORDER = ["acting", "skybot", "skymail", "skypointy", "skyfactory"];

// Pages qui ne viennent pas d'un fichier de public/ (routes dynamiques).
const SPECIAL_PAGES = [
  {
    url: "/acting/films",
    service: "acting",
    title: "Films disponibles — Acting Studio",
    description: "Découvrez les films et projets publics créés avec Acting Studio, la plateforme de création cinématographique de SkyFactory.",
    keywords: "films film disponibles acting studio cinéma cinema réalisateur realisateur acteur acteurs casting projet tournage",
  },
];

// Mots-clés ajoutés aux pages d'un service (synonymes utiles à la recherche).
const EXTRA_KEYWORDS = {
  acting: "film films cinéma cinema acteur acteurs réalisateur realisateur casting scène scene projet tournage script personnage",
  skybot: "tournoi tournois discord bot slash commande commandes équipe equipe joueur joueurs compétition competition classement",
  sertourn: "tournoi tournois matcherino extension tournely équipe equipe bracket panel organisateur arbitre",
  patience: "discord twitch tiktok bot communauté communaute animation modération moderation panel",
  skymail: "mail mails email emails e-mail webmail messagerie boîte boite de réception message messages envoyer recevoir adresse mailkite créer creer compte inscription @skyfactory.mailk.us",
  skypointy: "sondage sondages récompense recompense points virtuel rémunéré remunere offre offres contributeur partenaire",
  skyfactory: "service services skyfactory statut status légal legal cgu règlement reglement confidentialité confidentialite remboursement connexion login sécurité securite",
};

let cache = { at: 0, docs: null };
let extraDocsProvider = null; // docs des pages générées auto (services/autopages.js)

// ── Utilitaires texte ──
function norm(s) {
  return String(s == null ? "" : s).toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
}
function tokens(s) {
  return norm(s).split(/[^a-z0-9]+/).filter((t) => t.length >= 2).slice(0, 8);
}
function esc(v) {
  return String(v == null ? "" : v).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}
function stripTags(html) {
  return String(html || "")
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\s+/g, " ")
    .trim();
}

// ── Indexation ──
function robotsDisallow() {
  const dis = [];
  try {
    const raw = fs.readFileSync(path.join(PUBLIC_DIR, "robots.txt"), "utf8");
    for (const line of raw.split(/\r?\n/)) {
      const m = line.match(/^\s*Disallow:\s*(\S+)/i);
      if (m && m[1] && m[1] !== "/") dis.push(m[1]);
    }
  } catch (e) { /* robots.txt absent : rien de bloqué */ }
  return dis;
}
function isBlocked(urlPath, dis) {
  return dis.some((d) => {
    if (d.endsWith("/")) return urlPath.startsWith(d);
    const clean = d.replace(/\/$/, "");
    return urlPath === d || urlPath === clean || urlPath.startsWith(d + "/");
  });
}
function walkHtml(dir, out) {
  let entries = [];
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch (e) { return out; }
  for (const ent of entries) {
    const p = path.join(dir, ent.name);
    if (ent.isDirectory()) {
      if (ent.name === "uploads" || ent.name === "videos" || ent.name === "kit") continue;
      walkHtml(p, out);
    } else if (ent.isFile() && ent.name.endsWith(".html") && !ent.name.startsWith("_")) {
      out.push(p);
    }
  }
  return out;
}
function fileToUrl(rel) {
  const normRel = rel.split(path.sep).join("/");
  if (normRel === "index.html") return "/";
  if (normRel === "service.html") return null; // page du moteur de recherche (route dynamique)
  if (normRel === "skymail/index.html") return "/mail/"; // SkyMail est servi sur /mail/
  if (normRel.endsWith("/index.html")) return "/" + normRel.slice(0, -"index.html".length);
  return "/" + normRel;
}
function serviceOf(url) {
  const first = String(url || "").split("/")[1] || "";
  if (first === "mail") return "skymail";
  return SERVICES[first] ? first : "skyfactory";
}
function readDoc(file, dis) {
  let html;
  try { html = fs.readFileSync(file, "utf8"); } catch (e) { return null; }
  if (/<meta[^>]+name=["']robots["'][^>]*content=["'][^"']*noindex/i.test(html)) return null;
  const rel = path.relative(PUBLIC_DIR, file);
  const url = fileToUrl(rel);
  if (!url || isBlocked(url, dis)) return null;
  const titleM = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const descM = html.match(/<meta[^>]+name=["']description["'][^>]*content=("([^"]*)"|'([^']*)')/i);
  const description = descM ? (descM[2] || descM[3] || "") : "";
  const headings = [];
  html.replace(/<h[1-3][^>]*>([\s\S]*?)<\/h[1-3]>/gi, (m, t) => {
    const s = stripTags(t);
    if (s && s.length <= 120) headings.push(s);
    return "";
  });
  const bodyM = html.match(/<body[^>]*>([\s\S]*)<\/body>/i);
  const text = stripTags(bodyM ? bodyM[1] : html).slice(0, 6000);
  const service = serviceOf(url);
  return {
    url,
    title: titleM ? stripTags(titleM[1]) : url,
    description: stripTags(description),
    keywords: EXTRA_KEYWORDS[service] || "",
    headings: headings.slice(0, 20).join(" "),
    text,
    service,
  };
}
function filmDocs(getProjects) {
  let list = [];
  try { list = (getProjects ? getProjects() : []) || []; } catch (e) { list = []; }
  return list.filter((p) => p && p.visibility === "public").map((p) => ({
    url: require("./autopages").filmUrl(p),
    title: (p.title || "Film") + " — Film Acting Studio",
    description: String(p.synopsis || "").slice(0, 200),
    keywords: [p.genre, p.directorName, EXTRA_KEYWORDS.acting].filter(Boolean).join(" "),
    headings: [p.genre, p.status].filter(Boolean).join(" "),
    text: [p.title, p.genre, p.synopsis, p.directorName].filter(Boolean).join(" "),
    service: "acting",
  }));
}
function buildDocs(getProjects, force) {
  const now = Date.now();
  if (!force && cache.docs && now - cache.at < CACHE_MS) return cache.docs;
  const dis = robotsDisallow();
  const docs = [];
  for (const f of walkHtml(PUBLIC_DIR, []).sort()) {
    const d = readDoc(f, dis);
    if (d && !HIDDEN_SERVICES.has(d.service)) docs.push(d);
  }
  for (const sp of SPECIAL_PAGES) {
    if (!isBlocked(sp.url, dis) && !HIDDEN_SERVICES.has(sp.service)) docs.push(Object.assign({}, sp));
  }
  for (const fd of filmDocs(getProjects)) {
    if (!HIDDEN_SERVICES.has(fd.service)) docs.push(fd);
  }
  if (extraDocsProvider) {
    try {
      for (const d of extraDocsProvider() || []) {
        if (d && d.url && !HIDDEN_SERVICES.has(d.service)) docs.push(d);
      }
    } catch (e) { /* pages auto indisponibles : on garde le reste */ }
  }
  cache = { at: now, docs };
  return docs;
}

// ── Recherche ──
function scoreDoc(doc, terms, phrase) {
  const title = norm(doc.title);
  const kw = norm(doc.keywords);
  const desc = norm(doc.description);
  const head = norm(doc.headings);
  const url = norm(doc.url);
  const text = norm(doc.text);
  let score = 0;
  let matched = 0;
  for (const term of terms) {
    let hit = false;
    if (title.includes(term)) { score += 8; hit = true; }
    else if (term.length >= 3 && title.split(/\s+/).some((w) => w.startsWith(term))) { score += 5; hit = true; }
    if (kw.includes(term)) { score += 4; hit = true; }
    if (desc.includes(term)) { score += 4; hit = true; }
    if (head.includes(term)) { score += 3; hit = true; }
    if (url.includes(term)) { score += 3; hit = true; }
    if (text.includes(term)) {
      const n = text.split(term).length - 1;
      score += 1 + Math.min(3, n);
      hit = true;
    }
    if (hit) matched++;
  }
  if (!matched) return 0;
  if (matched < terms.length) score = score * (matched / terms.length) * 0.6;
  if (phrase && phrase.includes(" ") && title.includes(phrase)) score += 8;
  else if (phrase && phrase.includes(" ") && text.includes(phrase)) score += 3;
  return score;
}
function makeSnippet(doc, terms) {
  const src = doc.text || doc.description || "";
  const n = norm(src);
  let idx = -1;
  for (const t of terms) {
    const i = n.indexOf(t);
    if (i >= 0 && (idx < 0 || i < idx)) idx = i;
  }
  if (idx < 0) return (doc.description || src).slice(0, 180);
  const start = Math.max(0, idx - 70);
  const end = Math.min(src.length, start + 200);
  return (start > 0 ? "… " : "") + src.slice(start, end).trim() + (end < src.length ? " …" : "");
}
function search(q, opts) {
  const o = opts || {};
  const query = String(q || "").trim().slice(0, 100);
  const terms = tokens(query);
  if (!terms.length) return [];
  const docs = buildDocs(o.getProjects);
  const phrase = norm(query);
  const rawCat = String(o.cat || "");
  if (rawCat === "__hidden__" || HIDDEN_SERVICES.has(rawCat)) return [];
  const cat = rawCat && SERVICES[rawCat] ? rawCat : "";
  const scored = [];
  for (const doc of docs) {
    if (cat && doc.service !== cat) continue;
    const s = scoreDoc(doc, terms, phrase);
    if (s > 0) scored.push({ doc, score: s });
  }
  scored.sort((a, b) => b.score - a.score || a.doc.url.localeCompare(b.doc.url));
  const limit = Math.min(Math.max(parseInt(o.limit, 10) || 20, 1), 50);
  return scored.slice(0, limit).map(({ doc }) => ({
    url: doc.url,
    title: doc.title,
    service: doc.service,
    serviceLabel: (SERVICES[doc.service] || SERVICES.skyfactory).label,
    description: doc.description,
    snippet: makeSnippet(doc, terms),
  }));
}

// ── Page HTML ──
const SUGGESTIONS = ["site", "bot discord", "service", "hébergement", "film", "sondage", "statut"];

function renderPage(q, cat, opts) {
  const o = opts || {};
  const query = String(q || "").trim();
  const selected = cat && SERVICES[cat] ? cat : "";
  const results = query ? search(query, { cat: selected, limit: 20, getProjects: o.getProjects }) : [];
  const docs = buildDocs(o.getProjects);

  const chips = [];
  chips.push(`<a class="chip${selected ? "" : " on"}" href="/service.html${query ? "?q=" + encodeURIComponent(query) : ""}">Tous</a>`);
  for (const k of SERVICE_ORDER) {
    const qs = "?cat=" + encodeURIComponent(k) + (query ? "&q=" + encodeURIComponent(query) : "");
    chips.push(`<a class="chip chip-${k}${selected === k ? " on" : ""}" href="/service.html${qs}">${esc(SERVICES[k].icon + " " + SERVICES[k].label)}</a>`);
  }

  const resCards = results.map((r) => `<a class="res" href="${esc(r.url)}">
      <div class="res-top"><span class="badge b-${esc(r.service)}">${esc(r.serviceLabel)}</span><span class="res-url">${esc(BASE_URL + r.url)}</span></div>
      <div class="res-title">${esc(r.title)}</div>
      <div class="res-desc">${esc(r.snippet || r.description || "")}</div>
    </a>`).join("\n");

  const resultsBlock = query
    ? `<div id="sf-info" class="info">${results.length ? results.length + " résultat(s) pour « " + esc(query) + " »" : "Aucun résultat pour « " + esc(query) + " »"}</div>
       <div id="sf-results" class="results">${results.length ? resCards : '<div class="empty">Essayez : site, bot discord, service, hébergement, film, sondage…</div>'}</div>`
    : "";

  const byService = {};
  for (const d of docs) {
    if (d.url.includes("#film-")) continue;
    (byService[d.service] = byService[d.service] || []).push(d);
  }
  const browse = SERVICE_ORDER.filter((k) => byService[k] && byService[k].length).map((k) => {
    const items = byService[k].sort((a, b) => a.url.localeCompare(b.url)).map((d) =>
      `<li><a href="${esc(d.url)}">${esc(d.title)}</a> <span class="path">${esc(d.url)}</span></li>`).join("\n");
    return `<section class="group"><h2>${esc(SERVICES[k].icon + " " + SERVICES[k].label)}</h2><p class="gdesc">${esc(SERVICES[k].desc)}</p><ul class="plist">${items}</ul></section>`;
  }).join("\n");

  const browseBlock = query ? "" : `<div id="sf-results" class="results"></div>
    <div class="browse">
      <h2 class="bh">Parcourir toutes les pages</h2>
      ${browse}
    </div>`;

  const jsonLd = JSON.stringify({
    "@context": "https://schema.org",
    "@type": "WebSite",
    name: "SkyFactory",
    url: BASE_URL + "/",
    inLanguage: "fr-FR",
    potentialAction: {
      "@type": "SearchAction",
      target: { "@type": "EntryPoint", urlTemplate: BASE_URL + "/service.html?q={search_term_string}" },
      "query-input": "required name=search_term_string",
    },
  }).replace(/</g, "\\u003c");

  return `<!DOCTYPE html>
<html lang="fr">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width,initial-scale=1.0">
<link rel="icon" type="image/png" sizes="48x48" href="/favicon-48.png">
<link rel="icon" type="image/png" sizes="192x192" href="/favicon-192.png">
<link rel="apple-touch-icon" href="/favicon-192.png">
<title>${query ? "Recherche « " + esc(query) + " » — SkyFactory" : "SkyFactory — Services et moteur de recherche"}</title>
<meta name="description" content="SkyFactory, des services pour vos besoins : site web, bot, service et hébergement. Trouvez une page, un service, un film ou une aide (SkyBot Tournament, SkyMail, Skypointy, Acting Studio).">
<meta name="robots" content="${query ? "noindex, follow" : "index, follow, max-image-preview:large"}">
<link rel="canonical" href="${BASE_URL}/service.html">
<link rel="alternate" hreflang="fr" href="${BASE_URL}/service.html">
<link rel="alternate" hreflang="x-default" href="${BASE_URL}/service.html">
<meta name="geo.region" content="FR">
<meta name="geo.placename" content="France">
<meta name="ICBM" content="46.603354, 1.888334">
<meta property="og:type" content="website">
<meta property="og:locale" content="fr_FR">
<meta property="og:site_name" content="SkyFactory">
<meta property="og:title" content="SkyFactory — Services et moteur de recherche">
<meta property="og:description" content="Trouvez un service pour vos besoins — site, bot, service, hébergement — sur SkyFactory.">
<meta property="og:url" content="${BASE_URL}/service.html">
<meta property="og:image" content="${BASE_URL}/og-image.png">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<meta property="og:image:alt" content="SkyFactory — services et moteur de recherche">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:title" content="SkyFactory — Services et moteur de recherche">
<meta name="twitter:description" content="Trouvez un service pour vos besoins — site, bot, service, hébergement — sur SkyFactory.">
<meta name="twitter:image" content="${BASE_URL}/og-image.png">
<meta name="theme-color" content="#020817">
<script type="application/ld+json">${jsonLd}</script>
<link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700;800;900&display=swap" rel="stylesheet">
<style>
*{box-sizing:border-box;margin:0;padding:0}
body{font-family:'Inter',system-ui,-apple-system,'Segoe UI',Roboto,Arial,sans-serif;background:radial-gradient(1000px 500px at 50% -10%,rgba(59,130,246,.12),transparent 60%),#020817;color:#e2e8f0;min-height:100vh;line-height:1.6}
a{color:#93c5fd;text-decoration:none}
.wrap{max-width:860px;margin:0 auto;padding:1.4rem 1.1rem 3.5rem}
.top{display:flex;align-items:center;justify-content:space-between;gap:1rem;margin-bottom:1.8rem}
.brand{font-weight:900;font-size:1.15rem;color:#f1f5f9;display:flex;align-items:center;gap:.5rem}
.brand em{font-style:normal;color:#60a5fa}
.top nav{display:flex;gap:.4rem;flex-wrap:wrap}
.top nav a{font-size:.8rem;font-weight:600;padding:.4rem .75rem;border-radius:8px;border:1px solid rgba(59,130,246,.28);background:rgba(59,130,246,.08);color:#93c5fd}
h1{font-size:clamp(1.5rem,4vw,2.1rem);font-weight:900;margin-bottom:.35rem;background:linear-gradient(135deg,#e2e8f0,#60a5fa);-webkit-background-clip:text;background-clip:text;-webkit-text-fill-color:transparent}
.lead{color:#94a3b8;font-size:.92rem;margin-bottom:1.2rem}
form{display:flex;gap:.55rem;margin-bottom:.9rem}
#sf-q{flex:1;min-width:0;background:rgba(15,23,42,.9);border:1px solid rgba(96,165,250,.3);border-radius:13px;color:#e2e8f0;padding:.85rem 1.05rem;font-size:1rem;font-family:inherit;outline:none}
#sf-q:focus{border-color:#60a5fa;box-shadow:0 0 0 3px rgba(59,130,246,.15)}
button.go{padding:.85rem 1.35rem;border:none;border-radius:13px;background:linear-gradient(135deg,#2563eb,#7c3aed);color:#fff;font-weight:800;font-size:.92rem;cursor:pointer;font-family:inherit}
button.go:hover{filter:brightness(1.1)}
.chips{display:flex;gap:.4rem;flex-wrap:wrap;margin-bottom:1.1rem}
.chip{font-size:.76rem;font-weight:700;padding:.32rem .7rem;border-radius:999px;border:1px solid rgba(148,163,184,.25);background:rgba(148,163,184,.08);color:#94a3b8}
.chip.on{background:rgba(59,130,246,.18);border-color:rgba(96,165,250,.5);color:#bfdbfe}
.sugg{font-size:.78rem;color:#64748b;margin-bottom:1.3rem;display:flex;flex-wrap:wrap;gap:.35rem;align-items:center}
.sugg a{color:#93c5fd;background:rgba(59,130,246,.08);border:1px solid rgba(59,130,246,.2);border-radius:7px;padding:.15rem .5rem}
.info{font-size:.84rem;color:#94a3b8;margin:0 0 .8rem}
.results{display:grid;gap:.7rem}
.res{display:block;padding:.9rem 1rem;border:1px solid rgba(148,163,184,.14);border-radius:13px;background:rgba(15,23,42,.55);transition:border-color .15s}
.res:hover{border-color:rgba(96,165,250,.45)}
.res-top{display:flex;align-items:center;gap:.5rem;margin-bottom:.25rem;flex-wrap:wrap}
.badge{font-size:.66rem;font-weight:800;padding:.1rem .5rem;border-radius:999px;border:1px solid rgba(96,165,250,.35);background:rgba(59,130,246,.1);color:#bfdbfe;white-space:nowrap}
.b-acting{color:#f5d58a;background:rgba(220,160,30,.1);border-color:rgba(220,160,30,.35)}
.b-skybot{color:#fbbf24;background:rgba(245,158,11,.1);border-color:rgba(245,158,11,.35)}
.b-skymail{color:#a5b4fc;background:rgba(99,102,241,.1);border-color:rgba(99,102,241,.35)}
.b-skypointy{color:#c7d2fe;background:rgba(99,102,241,.1);border-color:rgba(99,102,241,.35)}
.res-url{font-size:.7rem;color:#64748b;word-break:break-all}
.res-title{font-size:.98rem;font-weight:700;color:#e2e8f0;margin-bottom:.2rem}
.res-desc{font-size:.82rem;color:#94a3b8}
.empty{padding:1.2rem;border:1px dashed rgba(148,163,184,.25);border-radius:13px;color:#94a3b8;font-size:.85rem;text-align:center}
.browse{margin-top:2rem}
.bh{font-size:1.05rem;margin-bottom:1rem}
.group{margin-bottom:1.3rem;padding:1rem 1.1rem;border:1px solid rgba(148,163,184,.12);border-radius:14px;background:rgba(15,23,42,.4)}
.group h2{font-size:.98rem;margin-bottom:.15rem}
.gdesc{font-size:.78rem;color:#64748b;margin-bottom:.6rem}
.plist{list-style:none;display:grid;gap:.35rem}
.plist li{font-size:.85rem}
.plist a{color:#cbd5e1}
.plist a:hover{color:#93c5fd}
.path{color:#475569;font-size:.72rem;margin-left:.35rem;word-break:break-all}
footer{margin-top:2.5rem;text-align:center;color:#64748b;font-size:.78rem}
footer a{color:#94a3b8}
@media (max-width:560px){form{flex-direction:column}button.go{width:100%}}
</style>
</head>
<body>
<main class="wrap">
  <header class="top">
    <a class="brand" href="/">✨ Sky<em>Factory</em></a>
    <nav aria-label="Accès rapide">
      <a href="/">Accueil</a>
      <a href="/status.html">Statut</a>
      <a href="/login.html">Connexion</a>
    </nav>
  </header>
  <h1>SkyFactory</h1>
  <p class="lead">Des services pour vos besoins : site web, bot, service et hébergement. Le moteur de recherche SkyFactory trouve aussi les pages, les films et l'aide.</p>
  <form id="sf-form" method="get" action="/service.html" role="search">
    <input id="sf-q" name="q" type="search" value="${esc(query)}" placeholder="Rechercher : site, bot, service, hébergement, film, sondage…" aria-label="Rechercher sur SkyFactory" autocomplete="off" maxlength="100">
    ${selected ? `<input type="hidden" name="cat" value="${esc(selected)}">` : ""}
    <button class="go" type="submit">Rechercher</button>
  </form>
  <div class="chips" aria-label="Filtrer par service">${chips.join("")}</div>
  <div class="sugg">Suggestions : ${SUGGESTIONS.map((s) => `<a href="/service.html?q=${encodeURIComponent(s)}">${esc(s)}</a>`).join(" ")}</div>
  ${resultsBlock}
  ${browseBlock}
  <footer>SkyFactory · <a href="/">Accueil</a> · <a href="/sitemap.xml">Plan du site</a> · <a href="/robots.txt">robots.txt</a></footer>
</main>
<script>
(function(){
  var form=document.getElementById('sf-form'), input=document.getElementById('sf-q');
  var box=document.getElementById('sf-results'), info=document.getElementById('sf-info');
  if(!form||!input||!box) return;
  var timer=null, last='';
  function esc(s){return String(s==null?'':s).replace(/[&<>"']/g,function(c){return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c];});}
  function run(){
    var q=input.value.trim();
    if(q.length<2){ return; }
    if(q===last && box.children.length){ return; }
    clearTimeout(timer);
    timer=setTimeout(function(){
      var cat=''; var hid=form.querySelector('input[name=cat]'); if(hid) cat=hid.value;
      fetch('/api/search?q='+encodeURIComponent(q)+(cat?'&cat='+encodeURIComponent(cat):'')+'&limit=20')
        .then(function(r){return r.json();})
        .then(function(d){
          if(!d||!d.success) return;
          last=q;
          var list=d.results||[];
          if(info) info.textContent=list.length?(list.length+' résultat(s) pour « '+q+' »'):('Aucun résultat pour « '+q+' »');
          box.innerHTML=list.length?list.map(function(r){
            return '<a class="res" href="'+esc(r.url)+'"><div class="res-top"><span class="badge b-'+esc(r.service)+'">'+esc(r.serviceLabel)+'</span><span class="res-url">'+esc(location.origin+r.url)+'</span></div><div class="res-title">'+esc(r.title)+'</div><div class="res-desc">'+esc(r.snippet||r.description||'')+'</div></a>';
          }).join(''):'<div class="empty">Essayez : site, bot discord, service, hébergement, film, sondage…</div>';
        }).catch(function(){});
    },220);
  }
  input.addEventListener('input',run);
  form.addEventListener('submit',function(e){
    e.preventDefault();
    var q=input.value.trim();
    input.value=q;
    if(history.replaceState) history.replaceState(null,'','/service.html'+(q?'?q='+encodeURIComponent(q):''));
    last='';
    run();
  });
})();
</script>
</body>
</html>`;
}

// ── Page 404 : suggestions du moteur de recherche pour l'URL demandée ──
function keywordsFromUrl(urlPath) {
  let p = String(urlPath || "").split("?")[0].split("#")[0];
  try { p = decodeURIComponent(p); } catch (e) { /* garde brut */ }
  p = p.replace(/\.(html?|php|aspx?|jsp)$/i, "");
  const stop = new Set(["index", "page", "pages", "html", "htm", "www", "skyfactory"]);
  return p.split(/[\/\-_.+]+/).map((s) => s.trim()).filter((s) => s.length >= 2 && !stop.has(s.toLowerCase())).join(" ").slice(0, 80);
}
function defaultSuggestions(getProjects) {
  const docs = buildDocs(getProjects);
  const map = new Map(docs.map((d) => [d.url, d]));
  const out = [];
  for (const u of ["/", "/service.html", "/acting/", "/skybot/", "/mail/", "/skypointy/"]) {
    const d = map.get(u);
    const svc = d ? d.service : serviceOf(u);
    out.push({
      url: u,
      title: d ? d.title : u,
      service: svc,
      serviceLabel: (SERVICES[svc] || SERVICES.skyfactory).label,
      snippet: d ? String(d.description || "").slice(0, 160) : "",
    });
  }
  return out;
}
function suggestionsForUrl(urlPath, getProjects) {
  const q = keywordsFromUrl(urlPath);
  let results = [];
  let mode = "search";
  if (q) {
    results = search(q, { limit: 6, getProjects });
    if (!results.length) {
      // Tolérance aux fautes simples : essai avec le début des mots ("servies" → "serv")
      const trimmed = tokens(q).map((t) => (t.length > 4 ? t.slice(0, 4) : t)).join(" ");
      if (trimmed && trimmed !== norm(q)) results = search(trimmed, { limit: 6, getProjects });
      if (results.length) mode = "approx";
    }
  }
  if (!results.length) {
    results = defaultSuggestions(getProjects);
    mode = "default";
  }
  return {
    q,
    mode,
    results: results.map((r) => ({
      url: r.url,
      title: r.title,
      service: r.service,
      serviceLabel: r.serviceLabel,
      snippet: r.snippet || r.description || "",
    })),
  };
}
function renderNotFound(urlPath, opts) {
  const o = opts || {};
  const safePath = String(urlPath || "/").slice(0, 160);
  const info = suggestionsForUrl(safePath, o.getProjects);
  const q = info.q;
  const cards = info.results.map((r) => `<a class="res" href="${esc(r.url)}">
      <div class="res-top"><span class="badge b-${esc(r.service)}">${esc(r.serviceLabel)}</span><span class="res-url">${esc(BASE_URL + r.url)}</span></div>
      <div class="res-title">${esc(r.title)}</div>
      <div class="res-desc">${esc(r.snippet || "")}</div>
    </a>`).join("\n");
  const intro = info.mode === "search"
    ? `Le moteur de recherche SkyFactory a cherché des pages qui correspondent à votre demande :`
    : info.mode === "approx"
      ? `Aucune correspondance exacte. Le moteur de recherche SkyFactory propose des pages proches de votre demande :`
      : `Le moteur de recherche SkyFactory n'a rien trouvé pour cette adresse. Voici les pages principales du site :`;
  return `<!DOCTYPE html>
<html lang="fr">
<head>
<link rel="icon" type="image/png" sizes="48x48" href="/favicon-48.png">
<link rel="icon" type="image/png" sizes="192x192" href="/favicon-192.png">
<link rel="apple-touch-icon" href="/favicon-192.png">
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width,initial-scale=1.0">
<meta name="robots" content="noindex, nofollow">
<title>Page introuvable (404) — SkyFactory</title>
<meta name="theme-color" content="#020817">
<style>
*{box-sizing:border-box;margin:0;padding:0}
body{font-family:Inter,system-ui,-apple-system,'Segoe UI',Roboto,Arial,sans-serif;background:radial-gradient(1000px 500px at 50% -10%,rgba(239,68,68,.10),transparent 60%),#020817;color:#e2e8f0;min-height:100vh;line-height:1.6}
a{color:#93c5fd;text-decoration:none}
.wrap{max-width:820px;margin:0 auto;padding:1.4rem 1.1rem 3.5rem}
.top{display:flex;align-items:center;justify-content:space-between;gap:1rem;margin-bottom:1.8rem}
.brand{font-weight:900;font-size:1.15rem;color:#f1f5f9}.brand em{font-style:normal;color:#60a5fa}
.top nav a{font-size:.8rem;font-weight:600;padding:.4rem .75rem;border-radius:8px;border:1px solid rgba(59,130,246,.28);background:rgba(59,130,246,.08);color:#93c5fd;margin-left:.35rem}
.code{font-size:clamp(3.2rem,12vw,5rem);font-weight:900;letter-spacing:-.03em;line-height:1;background:linear-gradient(135deg,#f87171,#60a5fa);-webkit-background-clip:text;background-clip:text;-webkit-text-fill-color:transparent;margin-bottom:.35rem}
h1{font-size:clamp(1.3rem,4vw,1.72rem);font-weight:900;margin-bottom:.4rem}
.lead{color:#94a3b8;font-size:.93rem;margin-bottom:.35rem}
.path{display:inline-block;font-family:ui-monospace,Consolas,monospace;font-size:.8rem;color:#fca5a5;background:rgba(239,68,68,.08);border:1px solid rgba(239,68,68,.25);border-radius:8px;padding:.15rem .5rem;margin-bottom:1.1rem;word-break:break-all}
form{display:flex;gap:.55rem;margin:1rem 0 .9rem}
#nf-q{flex:1;min-width:0;background:rgba(15,23,42,.9);border:1px solid rgba(96,165,250,.3);border-radius:13px;color:#e2e8f0;padding:.8rem 1rem;font-size:.95rem;font-family:inherit;outline:none}
#nf-q:focus{border-color:#60a5fa;box-shadow:0 0 0 3px rgba(59,130,246,.15)}
button.go{padding:.8rem 1.25rem;border:none;border-radius:13px;background:linear-gradient(135deg,#2563eb,#7c3aed);color:#fff;font-weight:800;font-size:.88rem;cursor:pointer;font-family:inherit}
.info{font-size:.82rem;color:#94a3b8;margin:0 0 .7rem}
.results{display:grid;gap:.65rem}
.res{display:block;padding:.85rem 1rem;border:1px solid rgba(148,163,184,.14);border-radius:13px;background:rgba(15,23,42,.55);transition:border-color .15s}
.res:hover{border-color:rgba(96,165,250,.45)}
.res-top{display:flex;align-items:center;gap:.5rem;margin-bottom:.2rem;flex-wrap:wrap}
.badge{font-size:.66rem;font-weight:800;padding:.1rem .5rem;border-radius:999px;border:1px solid rgba(96,165,250,.35);background:rgba(59,130,246,.1);color:#bfdbfe;white-space:nowrap}
.b-acting{color:#f5d58a;background:rgba(220,160,30,.1);border-color:rgba(220,160,30,.35)}
.b-skybot{color:#fbbf24;background:rgba(245,158,11,.1);border-color:rgba(245,158,11,.35)}
.b-skymail{color:#a5b4fc;background:rgba(99,102,241,.1);border-color:rgba(99,102,241,.35)}
.b-skypointy{color:#c7d2fe;background:rgba(99,102,241,.1);border-color:rgba(99,102,241,.35)}
.res-url{font-size:.68rem;color:#64748b;word-break:break-all}
.res-title{font-size:.96rem;font-weight:700;color:#e2e8f0;margin-bottom:.15rem}
.res-desc{font-size:.8rem;color:#94a3b8}
.btns{display:flex;gap:.55rem;flex-wrap:wrap;margin-top:1.3rem}
.btn{padding:.7rem 1.1rem;border-radius:11px;font-weight:800;font-size:.84rem}
.btn.primary{background:linear-gradient(135deg,#2563eb,#7c3aed);color:#fff}
.btn.ghost{border:1px solid rgba(96,165,250,.35);color:#93c5fd;background:rgba(59,130,246,.08)}
footer{margin-top:2.2rem;text-align:center;color:#64748b;font-size:.76rem}
@media (max-width:560px){form{flex-direction:column}button.go{width:100%}}
</style>
</head>
<body>
<main class="wrap">
  <header class="top">
    <a class="brand" href="/">✨ Sky<em>Factory</em></a>
    <nav aria-label="Accès rapide"><a href="/">Accueil</a><a href="/service.html">Recherche</a></nav>
  </header>
  <div class="code">404</div>
  <h1>Cette page n'existe pas</h1>
  <p class="lead">L'adresse demandée est introuvable :</p>
  <span class="path">${esc(safePath)}</span>
  <form id="nf-form" method="get" action="/service.html" role="search">
    <input id="nf-q" name="q" type="search" value="${esc(q)}" placeholder="Rechercher sur SkyFactory…" aria-label="Rechercher sur SkyFactory" autocomplete="off" maxlength="100">
    <button class="go" type="submit">Rechercher</button>
  </form>
  <div id="nf-info" class="info">${esc(intro)}</div>
  <div id="nf-results" class="results">${cards}</div>
  <div class="btns">
    <a class="btn primary" href="/">Retour à l'accueil</a>
    <a class="btn ghost" href="/service.html${q ? "?q=" + encodeURIComponent(q) : ""}">Ouvrir le moteur de recherche</a>
  </div>
  <footer>SkyFactory · <a href="/sitemap.xml">Plan du site</a></footer>
</main>
<script>
(function(){
  var form=document.getElementById('nf-form'), input=document.getElementById('nf-q');
  var box=document.getElementById('nf-results'), info=document.getElementById('nf-info');
  if(!form||!input||!box) return;
  var timer=null, last='';
  function esc(s){return String(s==null?'':s).replace(/[&<>"']/g,function(c){return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c];});}
  function run(){
    var q=input.value.trim();
    if(q.length<2 || q===last) return;
    clearTimeout(timer);
    timer=setTimeout(function(){
      fetch('/api/search?q='+encodeURIComponent(q)+'&limit=6').then(function(r){return r.json();}).then(function(d){
        if(!d||!d.success) return;
        last=q;
        var list=d.results||[];
        if(info) info.textContent=list.length?('Le moteur de recherche SkyFactory a trouvé '+list.length+' page(s) pour « '+q+' » :'):('Aucune page trouvée pour « '+q+' ».');
        box.innerHTML=list.length?list.map(function(r){
          return '<a class="res" href="'+esc(r.url)+'"><div class="res-top"><span class="badge b-'+esc(r.service)+'">'+esc(r.serviceLabel)+'</span><span class="res-url">'+esc(location.origin+r.url)+'</span></div><div class="res-title">'+esc(r.title)+'</div><div class="res-desc">'+esc(r.snippet||r.description||'')+'</div></a>';
        }).join(''):'<div class="res-desc">Essayez un autre mot-clé ou ouvrez le moteur de recherche.</div>';
      }).catch(function(){});
    },220);
  }
  input.addEventListener('input',run);
  form.addEventListener('submit',function(e){ e.preventDefault(); input.value=input.value.trim(); last=''; run(); });
})();
</script>
</body>
</html>`;
}

function initSearch(app, opts) {
  const getProjects = opts && typeof opts.getActingProjects === "function" ? opts.getActingProjects : () => [];
  extraDocsProvider = opts && typeof opts.getExtraDocs === "function" ? opts.getExtraDocs : null;
  const cleanCat = (raw) => {
    const c = String(raw || "");
    if (HIDDEN_SERVICES.has(c)) return "__hidden__";
    return Object.prototype.hasOwnProperty.call(SERVICES, c) ? c : "";
  };
  app.get("/service.html", (req, res) => {
    const q = String(req.query.q || "").trim().slice(0, 100);
    const cat = cleanCat(req.query.cat);
    if (q) res.setHeader("X-Robots-Tag", "noindex, follow");
    res.status(200).type("html").send(renderPage(q, cat === "__hidden__" ? "" : cat, { getProjects }));
  });
  app.get("/api/search", (req, res) => {
    const q = String(req.query.q || "").trim().slice(0, 100);
    const cat = cleanCat(req.query.cat);
    try {
      const results = search(q, { cat, limit: req.query.limit, getProjects });
      res.json({ success: true, q, count: results.length, results });
    } catch (e) {
      res.status(500).json({ success: false, message: e.message, results: [] });
    }
  });
}

module.exports = { initSearch, search, buildDocs, renderNotFound, suggestionsForUrl, keywordsFromUrl, SERVICES };
