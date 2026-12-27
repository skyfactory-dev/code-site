// ══════════════════════════════════════════════════════
//  services/autopages.js — Pages publiques générées automatiquement
//
//  Objectif : multiplier les pages indexables (SEO) sans créer de fichiers :
//   - /acting/film/<slug-id>           une page complète par film PUBLIC d'Acting Studio
//   - /skypointy/partenaires/          liste + une page par partenaire de sondages
//   - /skypointy/recompenses/          liste + une page par récompense active
//   - /<service>/cgu.html              CGU par service
//   - /<service>/reglement.html        règlement par service
//   - /<service>/conditions.html       conditions d'utilisation par service
//     (services : Acting Studio, SkyBot Tournament, SkyMail, Skypointy)
//
//  Chaque page générée a automatiquement : favicon du service, titre, description,
//  robots index, canonical, hreflang, balises géo, Open Graph, Twitter Card et
//  JSON-LD. Elle est ajoutée au sitemap dynamique (/sitemap.xml), au moteur de
//  recherche interne et aux URL envoyées par IndexNow.
// ══════════════════════════════════════════════════════
"use strict";
const fs = require("fs");
const path = require("path");
const i18n = require("./i18n");

const PUBLIC_DIR = path.join(__dirname, "..", "public");
const BASE = "https://skyfactory.apps.bot-hosting.cloud";

let deps = { getActingProjects: () => [], getSkp: () => ({}), getEvents: () => [] };

const ORG_REF = { "@type": "Organization", "@id": BASE + "/#org", name: "SkyFactory", url: BASE + "/" };
function orgLogoImage() {
  return { "@type": "ImageObject", url: BASE + "/favicon-192.png", contentUrl: BASE + "/favicon-192.png", width: 192, height: 192, caption: "Logo SkyFactory" };
}
function absUrl(u) {
  const s = String(u || "");
  if (!s) return "";
  if (/^https?:\/\//i.test(s)) return s;
  return BASE + (s.startsWith("/") ? s : "/" + s);
}
function imageObject(u, o) {
  const opts = o || {};
  return Object.assign({
    "@type": "ImageObject",
    url: absUrl(u),
    contentUrl: absUrl(u),
    caption: opts.caption || undefined,
    creator: opts.creator || undefined,
    creditText: opts.creditText || "SkyFactory",
    copyrightNotice: opts.copyrightNotice || "© SkyFactory",
  }, opts.width ? { width: opts.width } : {}, opts.height ? { height: opts.height } : {});
}
function videoIsPublic(v) {
  if (!v || !v.url) return false;
  if (v.visibility === "private") return false;
  const kind = String(v.kind || "").toLowerCase();
  if (v.visibility === "public") return true;
  return ["trailer", "casting", "faq"].includes(kind);
}
function publicVideos(p) {
  return (Array.isArray(p && p.videos) ? p.videos : []).filter(videoIsPublic);
}
function videoLd(v, pageUrl, fallbackThumb) {
  const created = v.createdAt ? new Date(v.createdAt) : null;
  const dur = Number(v.duration);
  const ld = {
    "@type": "VideoObject",
    name: v.name || v.originalName || "Vidéo Acting Studio",
    description: v.description || v.name || "Vidéo publique Acting Studio",
    thumbnailUrl: absUrl(fallbackThumb || "/acting/og-image.png"),
    uploadDate: created && !isNaN(created) ? created.toISOString() : new Date().toISOString(),
    contentUrl: absUrl(v.url || v.embedUrl || ""),
    embedUrl: BASE + pageUrl,
    encodingFormat: v.mimetype || "video/mp4",
    publisher: ORG_REF,
  };
  if (v.url && !/^https?:\/\//i.test(String(v.url))) ld.contentUrl = absUrl(v.url);
  if (dur > 0) ld.duration = "PT" + Math.round(dur) + "S";
  return ld;
}

// ── Utilitaires ──
function esc(v) {
  return String(v == null ? "" : v).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}
function slugify(str) {
  return String(str == null ? "" : str).toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60) || "page";
}
function xesc(v) {
  return String(v == null ? "" : v).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}
function truncate(s, n) {
  const t = String(s || "").replace(/\s+/g, " ").trim();
  return t.length <= n ? t : t.slice(0, n - 1).replace(/\s+\S*$/, "") + "…";
}
function fmtEuro(cents) {
  const n = Number(cents) / 100;
  if (!isFinite(n)) return "";
  return n.toFixed(2).replace(".", ",").replace(/,00$/, "") + " €";
}

// ── Configuration des services (favicons, image de partage, couleurs) ──
const SERVICE_PAGES = {
  acting: {
    key: "acting",
    name: "Acting Studio",
    home: "/acting/",
    fav48: "/acting/favicon-48.png",
    fav192: "/acting/icon-192.png",
    og: "/acting/og-image.png",
    theme: "#06030a",
    accent: "#f5d58a",
    accent2: "#dca01e",
    soft: "rgba(220,160,30,.10)",
    border: "rgba(220,160,30,.35)",
  },
  skybot: {
    key: "skybot",
    name: "SkyBot Tournament",
    home: "/skybot/",
    fav48: "/skybot/favicon-48.png",
    fav192: "/skybot/favicon-192.png",
    og: "/skybot/og-image.png",
    theme: "#0a101f",
    accent: "#fbbf24",
    accent2: "#f59e0b",
    soft: "rgba(251,191,36,.10)",
    border: "rgba(251,191,36,.35)",
  },
  skymail: {
    key: "skymail",
    name: "SkyMail",
    home: "/mail/",
    fav48: "/mail/favicon-48.png",
    fav192: "/mail/favicon-192.png",
    og: "/mail/og-image.png",
    theme: "#0a101f",
    accent: "#7dd3fc",
    accent2: "#38bdf8",
    soft: "rgba(56,189,248,.10)",
    border: "rgba(56,189,248,.35)",
  },
  skypointy: {
    key: "skypointy",
    name: "Skypointy",
    home: "/skypointy/",
    fav48: "/skypointy/favicon-48.png",
    fav192: "/skypointy/favicon-192.png",
    og: "/skypointy/og-image.png",
    theme: "#0a101f",
    accent: "#a5b4fc",
    accent2: "#4c6ef5",
    soft: "rgba(76,110,245,.10)",
    border: "rgba(76,110,245,.35)",
  },
};
const SKYFACTORY = {
  key: "skyfactory",
  name: "SkyFactory",
  home: "/",
  fav48: "/favicon-48.png",
  fav192: "/favicon-192.png",
  og: "/og-image.png",
  theme: "#020817",
  accent: "#a5b4fc",
  accent2: "#6366f1",
  soft: "rgba(99,102,241,.10)",
  border: "rgba(99,102,241,.35)",
};

// ── En-tête <head> complet (SEO + GEO + réseaux sociaux + JSON-LD) ──
function headHtml(o) {
  const canonical = BASE + o.url;
  const svc = o.svc;
  const img = BASE + svc.og;
  const jsonLd = o.jsonLd ? JSON.stringify(o.jsonLd).replace(/</g, "\\u003c") : "";
  return `<meta charset="UTF-8">
<meta name="viewport" content="width=device-width,initial-scale=1.0">
<link rel="icon" type="image/png" sizes="48x48" href="${svc.fav48}">
<link rel="icon" type="image/png" sizes="192x192" href="${svc.fav192}">
<link rel="apple-touch-icon" href="${svc.fav192}">
<title>${esc(o.title)}</title>
<meta name="description" content="${esc(o.description)}">
<meta name="robots" content="index, follow, max-image-preview:large">
<link rel="canonical" href="${canonical}">
<link rel="alternate" hreflang="fr" href="${canonical}">
<link rel="alternate" hreflang="x-default" href="${canonical}">
<meta name="geo.region" content="FR">
<meta name="geo.placename" content="France">
<meta name="ICBM" content="46.603354, 1.888334">
<meta name="theme-color" content="${svc.theme}">
<meta property="og:type" content="${o.ogType || "website"}">
<meta property="og:locale" content="fr_FR">
<meta property="og:site_name" content="SkyFactory">
<meta property="og:title" content="${esc(o.title)}">
<meta property="og:description" content="${esc(o.description)}">
<meta property="og:url" content="${canonical}">
<meta property="og:image" content="${img}">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<meta property="og:image:alt" content="${esc(svc.name + " — SkyFactory")}">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:title" content="${esc(o.title)}">
<meta name="twitter:description" content="${esc(o.description)}">
<meta name="twitter:image" content="${img}">
<link rel="preconnect" href="https://fonts.googleapis.com">
<link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;600;700;800;900&display=swap" rel="stylesheet">
${jsonLd ? `<script type="application/ld+json">${jsonLd}</script>` : ""}`;
}

function breadcrumbLd(items) {
  return {
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    itemListElement: items.map((it, i) => ({
      "@type": "ListItem",
      position: i + 1,
      name: it.name,
      item: it.url ? BASE + it.url : undefined,
    })),
  };
}

// ── Gabarit HTML commun ──
function shell(o) {
  const svc = o.svc;
  const css = `
*{box-sizing:border-box;margin:0;padding:0}
body{font-family:'Inter',system-ui,sans-serif;background:${svc.theme};color:#e2e8f0;min-height:100vh;line-height:1.65}
a{color:${svc.accent}}
.top{position:sticky;top:0;z-index:10;display:flex;align-items:center;justify-content:space-between;gap:1rem;padding:.8rem 1.4rem;background:rgba(10,16,31,.92);border-bottom:1px solid ${svc.border};backdrop-filter:blur(14px);flex-wrap:wrap}
.top .brand{display:flex;align-items:center;gap:.55rem;font-weight:900;color:#f8fafc;text-decoration:none}
.top .brand img{width:28px;height:28px;border-radius:7px}
.top nav{display:flex;gap:.5rem;flex-wrap:wrap}
.top nav a{font-size:.82rem;font-weight:600;padding:.42rem .8rem;border-radius:9px;border:1px solid ${svc.border};background:${svc.soft};color:${svc.accent};text-decoration:none}
.top nav a:hover{filter:brightness(1.15)}
.wrap{max-width:900px;margin:0 auto;padding:2rem 1.2rem 3rem}
h1{font-size:clamp(1.55rem,4vw,2.25rem);font-weight:900;line-height:1.2;background:linear-gradient(135deg,${svc.accent},${svc.accent2});-webkit-background-clip:text;background-clip:text;-webkit-text-fill-color:transparent;margin-bottom:.35rem}
.lead{color:#94a3b8;font-size:.95rem;margin-bottom:1.5rem}
.crumbs{font-size:.78rem;color:#64748b;margin-bottom:1rem}
.crumbs a{color:#94a3b8;text-decoration:none}
.badge{display:inline-block;font-size:.72rem;font-weight:700;padding:.2rem .6rem;border-radius:999px;border:1px solid ${svc.border};background:${svc.soft};color:${svc.accent};margin-right:.4rem;margin-bottom:.4rem}
h2{font-size:1.08rem;font-weight:800;color:${svc.accent};margin:1.7rem 0 .55rem}
h3{font-size:.95rem;font-weight:800;color:#e2e8f0;margin:1.1rem 0 .35rem}
p,li{color:#cbd5e1;font-size:.92rem;line-height:1.75}
p{margin-bottom:.7rem}
ul{margin:0 0 .8rem 1.1rem}
li{margin-bottom:.35rem}
.card{background:${svc.soft};border:1px solid ${svc.border};border-radius:14px;padding:1.2rem 1.3rem;margin-bottom:1.1rem}
.grid{display:grid;gap:.9rem;grid-template-columns:repeat(auto-fill,minmax(250px,1fr));margin:1.2rem 0}
.tile{display:flex;gap:.8rem;align-items:flex-start;background:${svc.soft};border:1px solid ${svc.border};border-radius:14px;padding:1rem 1.1rem;text-decoration:none;color:#e2e8f0;transition:filter .15s}
.tile:hover{filter:brightness(1.15)}
.tile .ic{font-size:1.6rem;line-height:1}
.tile b{display:block;font-size:.95rem;margin-bottom:.15rem;color:${svc.accent}}
.tile span{font-size:.8rem;color:#94a3b8}
.meta{display:flex;flex-wrap:wrap;gap:.5rem;margin:.6rem 0 1rem}
.meta span{font-size:.8rem;padding:.25rem .65rem;border-radius:8px;background:rgba(255,255,255,.05);border:1px solid ${svc.border};color:#cbd5e1}
.thumb{width:100%;max-height:360px;object-fit:cover;border-radius:14px;border:1px solid ${svc.border};margin-bottom:1.1rem}
.cta{display:flex;gap:.6rem;flex-wrap:wrap;margin:1.8rem 0 1rem}
.cta a{display:inline-block;padding:.65rem 1.1rem;border-radius:11px;font-weight:800;font-size:.85rem;text-decoration:none;border:1px solid ${svc.border};background:${svc.soft};color:${svc.accent}}
.cta a.primary{background:linear-gradient(135deg,${svc.accent2},${svc.accent});color:#0a101f;border-color:transparent}
.foot{margin-top:2.5rem;padding-top:1rem;border-top:1px solid rgba(148,163,184,.15);font-size:.8rem;color:#64748b;display:flex;gap:.6rem;flex-wrap:wrap}
.foot a{color:#94a3b8;text-decoration:none}
.legal nav{margin:.5rem 0 1.5rem;display:flex;gap:.5rem;flex-wrap:wrap}
.legal nav a{font-size:.8rem;font-weight:700;padding:.4rem .75rem;border-radius:9px;border:1px solid ${svc.border};background:${svc.soft};color:${svc.accent};text-decoration:none}
`;
  const navLinks = (o.nav || []).map((n) => `<a href="${n.url}">${esc(n.label)}</a>`).join("");
  const nav = o.isGlobal
    ? `<a class="brand" href="/"><img src="${svc.fav48}" alt="Logo SkyFactory">SkyFactory</a><nav><a href="/">Accueil</a><a href="/services.html">Services</a><a href="/service.html">Recherche</a><a href="/blog/">Blog</a><a href="/faq.html">FAQ</a><a href="/cgu.html">CGU</a><a href="/reglement.html">Règlement</a><a href="/conditions.html">Conditions</a></nav>`
    : `<a class="brand" href="${svc.home}"><img src="${svc.fav192}" alt="Logo ${esc(svc.name)}">${esc(svc.name)}</a><nav>${navLinks}</nav>`;
  const footLinks = o.isGlobal
    ? `<a href="/blog/">Blog</a><a href="/faq.html">FAQ</a><a href="/evenements.html">Événements</a><a href="/cgu.html">CGU</a><a href="/reglement.html">Règlement</a><a href="/conditions.html">Conditions d'utilisation</a><a href="/privacy.html">Confidentialité</a>`
    : `<a href="${svc.home}">Accueil ${esc(svc.name)}</a><a href="${svc.home}reglement.html">Règlement</a><a href="${svc.home}conditions.html">Conditions d'utilisation</a><a href="/faq.html">FAQ</a><a href="/blog/">Blog</a><a href="/">SkyFactory</a>`;
  return `<!DOCTYPE html>
<html lang="fr">
<head>
${headHtml(o)}
<style>${css}</style>
</head>
<body>
<header class="top">${nav}</header>
<main class="wrap${o.legal ? " legal" : ""}">
${o.crumbs || ""}
${o.body}
<footer class="foot"><span>${esc(svc.name)} · SkyFactory</span>${footLinks}</footer>
</main>
<script src="/feedback-widget.js" defer></script>
</body>
</html>`;
}

function crumbsHtml(items) {
  return `<div class="crumbs">${items.map((it, i) => (i === items.length - 1 ? `<span>${esc(it.name)}</span>` : `<a href="${it.url}">${esc(it.name)}</a> › `)).join("")}</div>`;
}

// ══════════════════════════════════════════════════════
//  1) FILMS ACTING STUDIO — une page par film PUBLIC
// ══════════════════════════════════════════════════════
const FILM_STATUS = { development: "En développement", preproduction: "Pré-production", production: "En tournage", filming: "En tournage", postproduction: "En post-production", "post-production": "En post-production", finished: "Terminé", terminé: "Terminé" };

function publicFilms() {
  let list = [];
  try { list = deps.getActingProjects() || []; } catch (e) { list = []; }
  return list.filter((p) => p && (p.visibility === "public" || p.visibility === "soon"));
}
function filmKey(p) {
  return slugify(p.slug || p.title || "film") + "-" + String(p.id || "").slice(0, 8);
}
function filmUrl(p) {
  return "/acting/film/" + filmKey(p);
}
function findFilm(key) {
  const k = String(key || "");
  const list = publicFilms();
  let p = list.find((x) => filmKey(x) === k) || list.find((x) => x.id === k);
  if (!p) {
    const short = k.split("-").pop();
    if (short && short.length >= 6) {
      const m = list.filter((x) => String(x.id).startsWith(short));
      if (m.length === 1) p = m[0];
    }
  }
  return p || null;
}
function castNames(p) {
  const names = [];
  for (const c of Array.isArray(p.cast) ? p.cast : []) {
    const n = typeof c === "string" ? c : c && (c.actorName || c.name);
    if (n && !names.includes(n)) names.push(n);
  }
  for (const a of Array.isArray(p.actors) ? p.actors : []) {
    const n = typeof a === "string" ? a : a && (a.actorName || a.name);
    if (n && !names.includes(n)) names.push(n);
  }
  return names;
}
function renderFilmPage(p) {
  const svc = SERVICE_PAGES.acting;
  const url = filmUrl(p);
  const soon = p.visibility === "soon";
  const title = p.title || "Film sans titre";
  const genre = p.genre || "";
  const realStatus = FILM_STATUS[p.status] || p.status || "En développement";
  const statut = soon ? "Bientôt disponible" : realStatus;
  const names = castNames(p);
  const synopsis = String(p.synopsis || "").trim();
  const descAuto = synopsis || `${title} : film${genre ? " " + genre : ""} (${soon ? "bientôt disponible" : statut})${p.directorName ? " réalisé par " + p.directorName : ""} sur Acting Studio, la plateforme de création cinématographique de SkyFactory.`;
  const metaDesc = truncate(descAuto, 158);
  const pageTitle = `${title} — ${soon ? "Bientôt disponible — " : ""}Film Acting Studio | SkyFactory`;
  const created = p.createdAt ? new Date(p.createdAt) : null;
  const createdTxt = created && !isNaN(created) ? created.toLocaleDateString("fr-FR", { day: "numeric", month: "long", year: "numeric" }) : "";
  const thumb = p.thumbnail && /^(\/acting\/|https?:\/\/)/i.test(String(p.thumbnail)) ? String(p.thumbnail) : "";
  const videos = publicVideos(p);
  const trailer = videos.find((v) => String(v.kind || "").toLowerCase() === "trailer");
  const posterLd = thumb ? imageObject(thumb, {
    caption: `Affiche du film « ${title} »`,
    creator: p.directorName ? { "@type": "Person", name: p.directorName } : ORG_REF,
    creditText: `Affiche du film « ${title} » — Acting Studio (SkyFactory)`,
    copyrightNotice: `© SkyFactory — Acting Studio`,
  }) : undefined;
  const videosLd = videos.map((v) => videoLd(v, url, thumb));
  const movieLd = {
    "@type": "Movie",
    "@id": BASE + url + "#movie",
    name: title,
    url: BASE + url,
    description: descAuto,
    inLanguage: "fr-FR",
    genre: genre || undefined,
    image: posterLd,
    dateCreated: created && !isNaN(created) ? created.toISOString() : undefined,
    director: p.directorName ? { "@type": "Person", name: p.directorName } : undefined,
    actor: names.slice(0, 15).map((n) => ({ "@type": "Person", name: n })),
    publisher: ORG_REF,
    trailer: trailer ? videosLd[videos.indexOf(trailer)] : undefined,
    video: videosLd.length ? videosLd : undefined,
  };
  const pageLd = {
    "@type": "WebPage",
    "@id": BASE + url + "#page",
    url: BASE + url,
    name: pageTitle,
    description: metaDesc,
    inLanguage: "fr-FR",
    isPartOf: { "@type": "WebSite", name: "SkyFactory", url: BASE + "/" },
    primaryImageOfPage: posterLd,
    mainEntity: { "@id": BASE + url + "#movie" },
  };
  const graphLd = {
    "@context": "https://schema.org",
    "@graph": [
      pageLd,
      movieLd,
      ...videosLd.map((v, i) => Object.assign({ "@id": BASE + url + "#video-" + (i + 1) }, v)),
      breadcrumbLd([
        { name: "SkyFactory", url: "/" },
        { name: "Acting Studio", url: "/acting/" },
        { name: "Films disponibles", url: "/acting/films" },
        { name: title, url },
      ]),
    ],
  };
  const videoBlocks = videos.map((v, i) => {
    const vName = v.name || v.originalName || "Vidéo";
    const label = ["trailer"].includes(String(v.kind || "").toLowerCase()) ? "Bande-annonce" : String(v.kind || "").toLowerCase() === "casting" ? "Vidéo de casting" : String(v.kind || "").toLowerCase() === "faq" ? "FAQ" : "Vidéo";
    return `<div class="card">
  <h3>${esc(vName)}</h3>
  <p class="badge">${esc(label)}</p>
  ${v.description ? `<p>${esc(v.description)}</p>` : ""}
  <video controls preload="metadata" playsinline ${thumb ? `poster="${esc(absUrl(thumb))}"` : ""} src="${esc(absUrl(v.url))}" style="width:100%;border-radius:12px;border:1px solid ${svc.border};background:#000">Votre navigateur ne lit pas la vidéo.</video>
</div>`;
  }).join("\n");
  const body = `
${crumbsHtml([{ name: "SkyFactory", url: "/" }, { name: "Acting Studio", url: "/acting/" }, { name: "Films", url: "/acting/films" }, { name: title }])}
<h1>${esc(title)}</h1>
<div class="meta">${soon ? `<span>🕒 Bientôt disponible</span>` : ""}${genre ? `<span>🎭 ${esc(genre)}</span>` : ""}<span>📌 ${esc(statut)}</span>${p.directorName ? `<span>🎬 Réalisation : ${esc(p.directorName)}</span>` : ""}${names.length ? `<span>👥 ${names.length} acteur(s)</span>` : ""}${createdTxt ? `<span>📅 ${esc(createdTxt)}</span>` : ""}</div>
${thumb ? `<figure style="margin:0 0 1.1rem"><img class="thumb" src="${esc(thumb)}" alt="Affiche du film ${esc(title)} — Acting Studio" loading="eager" width="900" height="506"><figcaption style="font-size:.78rem;color:#94a3b8;margin-top:.35rem">Affiche du film « ${esc(title)} » — Acting Studio, SkyFactory.</figcaption></figure>` : ""}
<div class="card">
  <h2>Synopsis</h2>
  <p>${esc(synopsis || `« ${title} » est un projet ${genre ? "de genre " + genre.toLowerCase() : "cinématographique"} ${statut.toLowerCase()}${p.directorName ? ", réalisé par " + p.directorName : ""}, créé avec Acting Studio. Retrouvez ce film et ses informations sur Acting Studio, la plateforme de création cinématographique de SkyFactory.`)}</p>
${soon ? `<p><strong>Bientôt disponible :</strong> ce film est présenté en avant-première publique sur Acting Studio. Sa sortie complète sera annoncée prochainement.</p>` : ""}
</div>
${videoBlocks ? `<h2>Bandes-annonces et vidéos publiques</h2>${videoBlocks}` : ""}
${names.length ? `<h2>Casting</h2><p>${names.map((n) => esc(n)).join(" · ")}</p>` : ""}
<h2>À propos de ce film</h2>
<p>${esc(`« ${title} » est référencé dans la liste des films publics d'Acting Studio. Sa fiche présente son genre, son statut de production${p.directorName ? ", son réalisateur" : ""} et son équipe de tournage. Les films publics et « bientôt disponibles » peuvent être découverts par tous les visiteurs et par les moteurs de recherche.`)}</p>
<div class="cta">
  <a class="primary" href="/acting/login.html">Rejoindre Acting Studio</a>
  <a href="/acting/films">Tous les films</a>
  <a href="/blog/">Blog SkyFactory</a>
  <a href="/faq.html">FAQ</a>
</div>`;
  return shell({
    svc,
    url,
    title: pageTitle,
    description: metaDesc,
    ogType: "video.movie",
    jsonLd: graphLd,
    nav: [
      { url: "/acting/", label: "Accueil" },
      { url: "/acting/films", label: "Films" },
      { url: "/acting/login.html", label: "Connexion" },
    ],
    body,
  });
}

// ══════════════════════════════════════════════════════
//  2) SKYPOINTY — partenaires de sondages
// ══════════════════════════════════════════════════════
function skpData() {
  try { return deps.getSkp() || {}; } catch (e) { return {}; }
}
function partnerList() {
  const map = skpData().partners || {};
  return Object.keys(map)
    .map((id) => Object.assign({ id }, map[id] || {}))
    .filter((p) => p && (p.name || p.id))
    .sort((a, b) => String(a.name || a.id).localeCompare(String(b.name || b.id), "fr"));
}
function partnerUrl(p) {
  return "/skypointy/partenaires/" + slugify(p.id || p.name);
}
function findPartner(id) {
  const k = slugify(id || "");
  return partnerList().find((p) => slugify(p.id || p.name) === k || p.id === id) || null;
}
function renderPartnerPage(p) {
  const svc = SERVICE_PAGES.skypointy;
  const url = partnerUrl(p);
  const name = p.name || p.id;
  const descBase = p.description || `${name} est un partenaire de sondages rémunérés de Skypointy : répondez à des sondages et gagnez des points virtuels.`;
  const metaDesc = truncate(descBase, 158);
  const enabled = !!p.enabled;
  const pageTitle = `${name} — Partenaire sondages Skypointy | SkyFactory`;
  const bodyHtml = `
${crumbsHtml([{ name: "SkyFactory", url: "/" }, { name: "Skypointy", url: "/skypointy/" }, { name: "Partenaires", url: "/skypointy/partenaires/" }, { name }])}
<h1>${esc(name)}</h1>
<div class="meta"><span>🤝 Partenaire de sondages</span><span>${enabled ? "✅ Disponible sur Skypointy" : "⏳ Bientôt disponible"}</span></div>
<div class="card">
  <h2>Présentation</h2>
  <p>${esc(descBase)}</p>
  <p>${esc(`${name} fait partie des partenaires de sondages de Skypointy, la plateforme de SkyFactory qui récompense les réponses aux sondages en points virtuels. Les points gagnés peuvent ensuite être échangés contre des récompenses dans la boutique Skypointy.`)}</p>
</div>
<h2>Comment ça marche</h2>
<ol style="margin:0 0 .8rem 1.2rem;color:#cbd5e1;font-size:.92rem;line-height:1.75">
  <li>Créez votre compte Skypointy (gratuit).</li>
  <li>Ouvrez l'onglet Sondages et choisissez les offres ${esc(name)} disponibles pour votre pays.</li>
  <li>Complétez les sondages : les points sont crédités après vérification par le partenaire.</li>
  <li>Échangez vos points contre des récompenses dans Skypointy.</li>
</ol>
<h2>Points et récompenses</h2>
<p>Les points Skypointy sont une monnaie virtuelle : ils n'ont pas de valeur monétaire et servent uniquement à obtenir les récompenses proposées sur la plateforme. Le montant de points par sondage et la disponibilité des offres dépendent de ${esc(name)} et du pays de l'utilisateur.</p>
<div class="cta">
  <a class="primary" href="/skypointy/">Répondre aux sondages</a>
  <a href="/skypointy/partenaires/">Tous les partenaires</a>
  <a href="/skypointy/recompenses/">Voir les récompenses</a>
</div>`;
  const ld = {
    "@context": "https://schema.org",
    "@type": "WebPage",
    name: pageTitle,
    url: BASE + url,
    description: metaDesc,
    inLanguage: "fr-FR",
    isPartOf: { "@type": "WebSite", name: "SkyFactory", url: BASE + "/" },
    about: { "@type": "Organization", name, description: descBase },
  };
  return shell({
    svc,
    url,
    title: pageTitle,
    description: metaDesc,
    jsonLd: [ld, breadcrumbLd([{ name: "SkyFactory", url: "/" }, { name: "Skypointy", url: "/skypointy/" }, { name: "Partenaires", url: "/skypointy/partenaires/" }, { name, url }])],
    nav: [
      { url: "/skypointy/", label: "Accueil" },
      { url: "/skypointy/partenaires/", label: "Partenaires" },
      { url: "/skypointy/recompenses/", label: "Récompenses" },
    ],
    body: bodyHtml,
  });
}
function renderPartnersIndex() {
  const svc = SERVICE_PAGES.skypointy;
  const url = "/skypointy/partenaires/";
  const list = partnerList();
  const title = "Partenaires de sondages — Skypointy | SkyFactory";
  const description = "Découvrez les partenaires de sondages rémunérés de Skypointy (TheoremReach, CPX Research, Wannads, RapidoReach) et gagnez des points virtuels sur SkyFactory.";
  const tiles = list.map((p) => `<a class="tile" href="${partnerUrl(p)}"><span class="ic">🤝</span><span><b>${esc(p.name || p.id)}</b><span>${esc(truncate(p.description || "Partenaire de sondages Skypointy", 90))}</span></span></a>`).join("\n");
  const bodyHtml = `
${crumbsHtml([{ name: "SkyFactory", url: "/" }, { name: "Skypointy", url: "/skypointy/" }, { name: "Partenaires" }])}
<h1>Partenaires de sondages</h1>
<p class="lead">Skypointy travaille avec des partenaires de sondages rémunérés : chaque partenaire propose ses propres offres, selon votre pays.</p>
${tiles ? `<div class="grid">${tiles}</div>` : `<div class="card"><p>Aucun partenaire configuré pour le moment.</p></div>`}
<div class="cta"><a class="primary" href="/skypointy/">Accéder à Skypointy</a><a href="/skypointy/recompenses/">Voir les récompenses</a></div>`;
  const ld = {
    "@context": "https://schema.org",
    "@type": "CollectionPage",
    name: "Partenaires de sondages — Skypointy",
    url: BASE + url,
    description,
    inLanguage: "fr-FR",
    mainEntity: {
      "@type": "ItemList",
      numberOfItems: list.length,
      itemListElement: list.map((p, i) => ({ "@type": "ListItem", position: i + 1, name: p.name || p.id, url: BASE + partnerUrl(p) })),
    },
  };
  return shell({
    svc,
    url,
    title,
    description,
    jsonLd: [ld, breadcrumbLd([{ name: "SkyFactory", url: "/" }, { name: "Skypointy", url: "/skypointy/" }, { name: "Partenaires", url }])],
    nav: [
      { url: "/skypointy/", label: "Accueil" },
      { url: "/skypointy/partenaires/", label: "Partenaires" },
      { url: "/skypointy/recompenses/", label: "Récompenses" },
    ],
    body: bodyHtml,
  });
}

// ══════════════════════════════════════════════════════
//  3) SKYPOINTY — récompenses actives
// ══════════════════════════════════════════════════════
function rewardList() {
  let list = [];
  try { list = skpData().rewards || []; } catch (e) { list = []; }
  return list.filter((r) => r && r.id && (!r.status || r.status === "active"));
}
function rewardKey(r) {
  return slugify(r.name || "recompense") + "-" + String(r.id || "").slice(0, 8);
}
function rewardUrl(r) {
  return "/skypointy/recompenses/" + rewardKey(r);
}
function findReward(key) {
  const k = String(key || "");
  const list = rewardList();
  let r = list.find((x) => rewardKey(x) === k) || list.find((x) => x.id === k);
  if (!r) {
    const short = k.split("-").pop();
    if (short && short.length >= 6) {
      const m = list.filter((x) => String(x.id).startsWith(short));
      if (m.length === 1) r = m[0];
    }
  }
  return r || null;
}
function renderRewardPage(r) {
  const svc = SERVICE_PAGES.skypointy;
  const url = rewardUrl(r);
  const name = r.name || "Récompense Skypointy";
  const euro = fmtEuro(r.valueCents);
  const pts = Number(r.pointsNeeded) || 0;
  const available = r.available !== false;
  const descBase = String(r.description || "").trim() || `Échangez ${pts} points Skypointy contre « ${name} »${euro ? ` (valeur ${euro})` : ""} sur Skypointy, la plateforme de sondages rémunérés de SkyFactory.`;
  const metaDesc = truncate(descBase, 158);
  const pageTitle = `${name} — Récompense Skypointy | SkyFactory`;
  const icon = r.icon || "🎁";
  const bodyHtml = `
${crumbsHtml([{ name: "SkyFactory", url: "/" }, { name: "Skypointy", url: "/skypointy/" }, { name: "Récompenses", url: "/skypointy/recompenses/" }, { name }])}
<h1>${esc(icon)} ${esc(name)}</h1>
<div class="meta"><span>⭐ ${pts} points</span>${euro ? `<span>💶 Valeur : ${esc(euro)}</span>` : ""}<span>${available ? "✅ Disponible" : "⏳ Temporairement indisponible"}</span></div>
<div class="card">
  <h2>Description</h2>
  <p>${esc(descBase)}</p>
  <p>${esc(`Cette récompense est proposée dans la boutique Skypointy. Elle s'obtient en cumulant ${pts} points virtuels gagnés en répondant à des sondages partenaires (TheoremReach, CPX Research, Wannads, RapidoReach) sur Skypointy.`)}</p>
</div>
<h2>Comment obtenir cette récompense</h2>
<ol style="margin:0 0 .8rem 1.2rem;color:#cbd5e1;font-size:.92rem;line-height:1.75">
  <li>Connectez-vous à votre compte Skypointy.</li>
  <li>Répondez à des sondages pour gagner au moins ${pts} points.</li>
  <li>Dans l'onglet Récompenses, échangez vos points contre « ${esc(name)} ».</li>
  <li>La demande est ensuite traitée par l'équipe Skypointy.</li>
</ol>
<h2>Bon à savoir</h2>
<p>Les points Skypointy sont virtuels et n'ont pas de valeur monétaire en dehors de la plateforme. Une récompense peut être retirée ou remise en stock à tout moment. Les points obtenus en fraude (multi-comptes, bots, VPN) peuvent être annulés.</p>
<div class="cta">
  <a class="primary" href="/skypointy/">Gagner des points</a>
  <a href="/skypointy/recompenses/">Toutes les récompenses</a>
  <a href="/skypointy/partenaires/">Partenaires sondages</a>
</div>`;
  const ld = {
    "@context": "https://schema.org",
    "@type": "Product",
    name,
    url: BASE + url,
    description: descBase,
    category: "Récompense en points virtuels",
    inLanguage: "fr-FR",
    brand: { "@type": "Brand", name: "Skypointy" },
    offers: {
      "@type": "Offer",
      priceCurrency: "XPT",
      price: String(pts),
      availability: available ? "https://schema.org/InStock" : "https://schema.org/OutOfStock",
      url: BASE + url,
      seller: { "@type": "Organization", name: "SkyFactory", url: BASE + "/" },
    },
  };
  return shell({
    svc,
    url,
    title: pageTitle,
    description: metaDesc,
    jsonLd: [ld, breadcrumbLd([{ name: "SkyFactory", url: "/" }, { name: "Skypointy", url: "/skypointy/" }, { name: "Récompenses", url: "/skypointy/recompenses/" }, { name, url }])],
    nav: [
      { url: "/skypointy/", label: "Accueil" },
      { url: "/skypointy/partenaires/", label: "Partenaires" },
      { url: "/skypointy/recompenses/", label: "Récompenses" },
    ],
    body: bodyHtml,
  });
}
function renderRewardsIndex() {
  const svc = SERVICE_PAGES.skypointy;
  const url = "/skypointy/recompenses/";
  const list = rewardList().slice().sort((a, b) => (Number(a.pointsNeeded) || 0) - (Number(b.pointsNeeded) || 0));
  const title = "Récompenses — Skypointy | SkyFactory";
  const description = "Découvrez toutes les récompenses Skypointy : échangez vos points virtuels gagnés en répondant à des sondages contre des cadeaux et des dons pour SkyFactory.";
  const tiles = list.map((r) => {
    const euro = fmtEuro(r.valueCents);
    return `<a class="tile" href="${rewardUrl(r)}"><span class="ic">${esc(r.icon || "🎁")}</span><span><b>${esc(r.name || "Récompense")}</b><span>${esc(String(Number(r.pointsNeeded) || 0))} points${euro ? " · " + esc(euro) : ""}${r.available === false ? " · indisponible" : ""}</span></span></a>`;
  }).join("\n");
  const bodyHtml = `
${crumbsHtml([{ name: "SkyFactory", url: "/" }, { name: "Skypointy", url: "/skypointy/" }, { name: "Récompenses" }])}
<h1>Récompenses Skypointy</h1>
<p class="lead">Échangez vos points virtuels Skypointy contre les récompenses ci-dessous. Chaque fiche présente le nombre de points requis et la valeur de la récompense.</p>
${tiles ? `<div class="grid">${tiles}</div>` : `<div class="card"><p>Aucune récompense active pour le moment.</p></div>`}
<div class="cta"><a class="primary" href="/skypointy/">Gagner des points</a><a href="/skypointy/partenaires/">Partenaires sondages</a></div>`;
  const ld = {
    "@context": "https://schema.org",
    "@type": "CollectionPage",
    name: "Récompenses — Skypointy",
    url: BASE + url,
    description,
    inLanguage: "fr-FR",
    mainEntity: {
      "@type": "ItemList",
      numberOfItems: list.length,
      itemListElement: list.map((r, i) => ({ "@type": "ListItem", position: i + 1, name: r.name || "Récompense", url: BASE + rewardUrl(r) })),
    },
  };
  return shell({
    svc,
    url,
    title,
    description,
    jsonLd: [ld, breadcrumbLd([{ name: "SkyFactory", url: "/" }, { name: "Skypointy", url: "/skypointy/" }, { name: "Récompenses", url }])],
    nav: [
      { url: "/skypointy/", label: "Accueil" },
      { url: "/skypointy/partenaires/", label: "Partenaires" },
      { url: "/skypointy/recompenses/", label: "Récompenses" },
    ],
    body: bodyHtml,
  });
}

// ══════════════════════════════════════════════════════
//  4) PAGES LÉGALES PAR SERVICE — CGU, règlement, conditions d'utilisation
// ══════════════════════════════════════════════════════
const LEGAL_TYPES = {
  cgu: { file: "cgu.html", nav: "CGU", h1: "Conditions Générales d'Utilisation", short: "CGU", lead: "Les règles générales d'accès et d'utilisation du service." },
  reglement: { file: "reglement.html", nav: "Règlement", h1: "Règlement", short: "règlement", lead: "Les règles de conduite à respecter et les sanctions possibles." },
  conditions: { file: "conditions.html", nav: "Conditions d'utilisation", h1: "Conditions d’utilisation", short: "conditions d'utilisation", lead: "Les conditions pratiques d'utilisation du service au quotidien." },
};
const SERVICE_LEGAL = {
  acting: {
    subject: "Acting Studio, la plateforme de création cinématographique de SkyFactory (films, scripts, personnages, castings, scènes et vidéos).",
    topic: "de création cinématographique",
    access: "L'accès aux fonctions de création (films, scripts, personnages et castings) nécessite un compte Acting Studio. La consultation des films publics se fait sans compte.",
    content: "Les films, scripts, vidéos et images que vous publiez restent votre propriété. En rendant un film public, vous autorisez SkyFactory à l'afficher sur les pages publiques du site et à le référencer dans le moteur de recherche et les moteurs externes.",
    rules: [
      "Utiliser un seul compte par personne.",
      "Respecter les autres membres, les acteurs et l'équipe technique.",
      "Ne publier que des vidéos, scripts, images et sons dont vous détenez les droits.",
      "Ne pas partager les données personnelles d'un autre membre (casting, messages, vidéos privées).",
      "Prévenir l'équipe en cas de contenu choquant ou illégal dans un film public.",
    ],
    conditions: [
      "Créer un compte avec des informations exactes et à jour.",
      "Choisir la visibilité de chaque film : privée, réservée aux acteurs ou publique.",
      "Un film rendu public reçoit une page publique référençable par les moteurs de recherche.",
      "Les vidéos sont stockées sur un espace cloud ; un film supprimé n'est plus accessible.",
      "L'application Android se télécharge sur la page dédiée d'Acting Studio.",
    ],
  },
  skybot: {
    subject: "SkyBot Tournament, le bot Discord de gestion de tournois gaming de SkyFactory.",
    topic: "de tournois gaming Discord",
    access: "SkyBot s'utilise sur Discord via ses commandes à barre oblique, après autorisation sur un serveur. Le tableau de bord en ligne nécessite un compte SkyFactory.",
    content: "Les noms d'équipes, résultats et classements publiés restent la propriété de leurs auteurs. SkyFactory affiche les tournois en cours et terminés sur les pages publiques du site.",
    rules: [
      "Jouer franc jeu : aucune triche, aucun exploit et aucun logiciel tiers pendant un tournoi.",
      "Inscrire une seule équipe par joueur, sauf tournoi en équipe autorisé.",
      "Respecter les organisateurs, les adversaires et les arbitres.",
      "Signaler une erreur de score à l'organisateur au lieu de rejouer un match.",
      "Ne pas utiliser les commandes du bot pour envoyer du spam sur un serveur.",
    ],
    conditions: [
      "Disposer d'un compte Discord et des droits suffisants sur le serveur.",
      "Configurer les rôles et les salons de tournoi avant de lancer un événement.",
      "Les tournois peuvent être modifiés, reportés ou annulés par leur organisateur.",
      "SkyFactory peut suspendre le bot pour maintenance ou en cas d'abus.",
      "Les données de tournoi (équipes, scores, classement) sont conservées pour l'historique.",
    ],
  },
  skymail: {
    subject: "SkyMail, le service de messagerie web de SkyFactory (adresse @skyfactory.mailk.us).",
    topic: "de messagerie électronique",
    access: "L'accès à une boîte SkyMail nécessite un compte. La première boîte est créée par l'équipe ou à l'inscription.",
    content: "Les messages et pièces jointes restent la propriété de l'expéditeur et du destinataire. SkyFactory ne lit pas les messages, sauf obligation légale ou demande de l'utilisateur.",
    rules: [
      "Ne pas envoyer de spam, de phishing ou de contenus en violation de la loi.",
      "Ne pas usurper l'identité d'un autre utilisateur ou d'un service.",
      "Ne pas utiliser SkyMail pour envoyer des fichiers illégaux ou dangereux.",
      "Ne pas partager votre mot de passe ; un mot de passe compromis doit être changé.",
      "Signaler sans délai tout message suspect reçu sur votre boîte.",
    ],
    conditions: [
      "Créer une adresse au format prenom@skyfactory.mailk.us selon disponibilité.",
      "Limiter la taille des pièces jointes et des envois massifs.",
      "Une boîte inactive peut être archivée après une longue période.",
      "Signaler tout abus ou échec de livraison via le support.",
      "La suppression d'une boîte entraîne la perte des messages qu'elle contient.",
    ],
  },
  skypointy: {
    subject: "Skypointy, la plateforme de sondages rémunérés et de récompenses en points virtuels de SkyFactory.",
    topic: "de sondages rémunérés",
    access: "L'accès aux sondages et aux récompenses nécessite un compte Skypointy. Les sondages sont fournis par des partenaires tiers (TheoremReach, CPX Research, Wannads, RapidoReach).",
    content: "Les points Skypointy sont virtuels : ils n'ont pas de cours monétaire et ne peuvent pas être achetés, vendus ou échangés hors de la plateforme. Les récompenses dépendent des stocks et des conditions de chaque offre partenaire.",
    rules: [
      "Utiliser un seul compte par personne et par foyer.",
      "Répondre honnêtement aux sondages, sans VPN, bot ni réponses automatisées.",
      "Ne pas créer plusieurs comptes pour obtenir des points.",
      "Ne pas contourner les règles des partenaires de sondages.",
      "Ne pas revendre les récompenses obtenues contre des points.",
    ],
    conditions: [
      "Les points crédités par un partenaire peuvent rester en attente de vérification.",
      "Une récompense échangée ne peut pas être annulée une fois traitée.",
      "Les offres partenaires varient selon le pays et la disponibilité.",
      "SkyFactory peut annuler des points obtenus en fraude (multi-comptes, bots, VPN).",
      "Les sondages et récompenses sont accessibles depuis la page Skypointy du site.",
    ],
  },
};

function legalUrl(serviceKey, type) {
  const svc = SERVICE_PAGES[serviceKey];
  return svc.home + LEGAL_TYPES[type].file;
}
function renderLegalPage(serviceKey, type) {
  const svc = SERVICE_PAGES[serviceKey];
  const lg = SERVICE_LEGAL[serviceKey];
  const t = LEGAL_TYPES[type];
  const url = legalUrl(serviceKey, type);
  const h1 = `${t.h1} — ${svc.name}`;
  const title = `${t.h1} — ${svc.name} | SkyFactory`;
  const description = truncate(`${t.h1} de ${svc.name}, service ${lg.topic} de SkyFactory : ${t.lead.toLowerCase()}`, 158);
  const bc = [
    { name: "SkyFactory", url: "/" },
    { name: svc.name, url: svc.home },
    { name: t.nav, url },
  ];
  const intro = `Ce document présente les ${t.h1.toLowerCase()} applicables à ${lg.subject} Il complète les pages <a href="/cgu.html">CGU</a>, <a href="/reglement.html">règlement</a> et <a href="/conditions.html">conditions d'utilisation</a> générales de SkyFactory.`;
  let sections = [];
  if (type === "cgu") {
    sections = [
      { h: "1. Objet", html: `<p>${esc(lg.subject)} ${esc("Les présentes Conditions Générales d'Utilisation définissent les règles d'accès et d'utilisation du service par ses utilisateurs.")}</p>` },
      { h: "2. Compte et accès", html: `<p>${esc(lg.access)}</p><p>${esc("Vous êtes responsable de la confidentialité de vos identifiants et de toute action effectuée depuis votre compte. Toute utilisation frauduleuse doit être signalée sans délai.")}</p>` },
      { h: "3. Contenus et propriété intellectuelle", html: `<p>${esc(lg.content)}</p><p>${esc("Les marques, logos, textes et éléments graphiques de SkyFactory restent la propriété de SkyFactory. Toute reproduction non autorisée est interdite.")}</p>` },
      { h: "4. Responsabilité", html: `<p>${esc("Le service est fourni en l'état. SkyFactory fait son possible pour assurer sa disponibilité et sa sécurité, sans garantir une absence totale d'erreur ou d'interruption. SkyFactory ne peut pas être tenue responsable des dommages indirects liés à l'utilisation du service.")}</p>` },
      { h: "5. Modification et droit applicable", html: `<p>${esc("Ces conditions peuvent être mises à jour pour suivre l'évolution du service ou de la loi. La version en ligne fait foi. En cas de litige, le droit français s'applique, sans préjudice des protections légales de votre pays de résidence.")}</p>` },
    ];
  } else if (type === "reglement") {
    sections = [
      { h: "1. Règles à respecter", html: `<ul>${lg.rules.map((r) => `<li>${esc(r)}</li>`).join("")}</ul>` },
      { h: "2. Comportements interdits", html: `<p>${esc("Sont interdits sur le service et dans les échanges liés :")}</p><ul><li>${esc("les propos haineux, harcèlement, menaces ou contenus violents illégaux ;")}</li><li>${esc("les contenus illégaux, trompeurs ou portant atteinte aux droits d'autrui ;")}</li><li>${esc("les tentatives de piratage, de contournement des règles ou d'atteinte à la sécurité ;")}</li><li>${esc("l'usurpation d'identité et la diffusion de données personnelles sans accord.")}</li></ul>` },
      { h: "3. Modération et sanctions", html: `<p>${esc("En cas de manquement à ce règlement, l'équipe peut adresser un avertissement, retirer un contenu, suspendre temporairement un compte ou le fermer définitivement en cas de faute grave. Les décisions sont prises avec proportionnalité et peuvent être contestées via le support.")}</p>` },
      { h: "4. Signalement et contact", html: `<p>${esc("Pour signaler un contenu ou un comportement, contactez l'équipe depuis le support du site (/portal.html ou la page de connexion). Indiquez l'URL du contenu, la date et une description précise des faits.")}</p>` },
    ];
  } else {
    sections = [
      { h: "1. Conditions pratiques", html: `<ul>${lg.conditions.map((r) => `<li>${esc(r)}</li>`).join("")}</ul>` },
      { h: "2. Disponibilité et évolutions", html: `<p>${esc("Le service peut évoluer, être mis en maintenance ou temporairement interrompu, notamment pour des raisons techniques. Les fonctionnalités décrites ici sont indicatives et peuvent changer sans préavis.")}</p>` },
      { h: "3. Âge et capacité juridique", html: `<p>${esc("Vous devez disposer de l'âge minimum requis par la loi de votre pays pour utiliser le service, ou de l'autorisation de votre représentant légal. Les contenus de type sondages et récompenses peuvent être réservés à un public plus âgé.")}</p>` },
      { h: "4. Données personnelles", html: `<p>${esc("Le traitement des données est décrit dans la page confidentialité de SkyFactory. Vous pouvez demander l'accès, la correction ou la suppression de vos données depuis votre espace ou via le support.")}</p>` },
      { h: "5. Liens externes et tiers", html: `<p>${esc("Le service peut renvoyer vers des sites tiers (Discord, partenaires de sondages, téléchargements). SkyFactory n'est pas responsable du contenu ou des règles propres à ces services externes.")}</p>` },
    ];
  }
  const htmlBody = `
${crumbsHtml(bc)}
<h1>${esc(h1)}</h1>
<p class="lead">${esc(t.lead)} Dernière mise à jour : décembre 2026.</p>
<nav aria-label="Pages légales ${esc(svc.name)}">
  <a href="${legalUrl(serviceKey, "cgu")}">CGU</a>
  <a href="${legalUrl(serviceKey, "reglement")}">Règlement</a>
  <a href="${legalUrl(serviceKey, "conditions")}">Conditions d'utilisation</a>
  <a href="${svc.home}">Accueil ${esc(svc.name)}</a>
</nav>
<p>${intro}</p>
${sections.map((s) => `<h2>${esc(s.h)}</h2>${s.html}`).join("\n")}
<div class="cta"><a class="primary" href="${svc.home}">Accueil ${esc(svc.name)}</a><a href="/services.html">Tous les services</a><a href="/cgu.html">CGU générale</a></div>`;
  const ld = {
    "@context": "https://schema.org",
    "@type": "WebPage",
    name: title,
    url: BASE + url,
    description,
    inLanguage: "fr-FR",
    dateModified: "2026-12-24",
    isPartOf: { "@type": "WebSite", name: "SkyFactory", url: BASE + "/" },
    about: { "@type": "Organization", name: svc.name }
  };
  return shell({
    svc,
    url,
    title,
    description,
    legal: true,
    jsonLd: [ld, breadcrumbLd(bc)],
    nav: [
      { url: svc.home, label: "Accueil" },
      { url: legalUrl(serviceKey, "cgu"), label: "CGU" },
      { url: legalUrl(serviceKey, "reglement"), label: "Règlement" },
      { url: legalUrl(serviceKey, "conditions"), label: "Conditions" },
    ],
    body: htmlBody,
  });
}

// ══════════════════════════════════════════════════════
//  5) SITEMAP DYNAMIQUE + RECHERCHE + INDEXNOW
// ══════════════════════════════════════════════════════
function autoUrls() {
  const urls = [];
  for (const key of Object.keys(SERVICE_PAGES)) {
    for (const type of Object.keys(LEGAL_TYPES)) urls.push(legalUrl(key, type));
  }
  urls.push("/skypointy/partenaires/");
  for (const p of partnerList()) urls.push(partnerUrl(p));
  urls.push("/skypointy/recompenses/");
  for (const r of rewardList()) urls.push(rewardUrl(r));
  for (const f of publicFilms()) urls.push(filmUrl(f));
  return urls;
}
function sitemapUrls() {
  const urls = [];
  try {
    const xml = fs.readFileSync(path.join(PUBLIC_DIR, "sitemap.xml"), "utf8");
    for (const m of xml.matchAll(/<loc>([^<]+)<\/loc>/g)) {
      const u = m[1].trim();
      if (u && !urls.includes(u)) urls.push(u);
    }
  } catch (e) { /* fichier absent */ }
  for (const u of autoUrls()) {
    const abs = BASE + u;
    if (!urls.includes(abs)) urls.push(abs);
  }
  return urls;
}
// Images à déclarer dans le sitemap (logo SkyFactory, visuels services, affiches de films, articles).
function sitemapImages(u) {
  const out = [];
  const add = (loc, title, caption) => { if (loc && !out.some((x) => x.loc === loc)) out.push({ loc, title: title || "", caption: caption || "" }); };
  if (u === BASE + "/") {
    add(BASE + "/favicon-192.png", "Logo SkyFactory", "Logo officiel SkyFactory");
    add(BASE + "/og-image.png", "SkyFactory — site, bot, service et hébergement", "Visuel SkyFactory");
    add(BASE + "/acting/icon-512.png", "Logo Acting Studio", "Logo Acting Studio par SkyFactory");
  }
  if (u.startsWith(BASE + "/acting") || u.includes("/acting/")) {
    add(BASE + "/acting/icon-512.png", "Logo Acting Studio", "Logo Acting Studio par SkyFactory");
    add(BASE + "/acting/og-image.png", "Acting Studio — création cinématographique", "Visuel Acting Studio");
  }
  if (u.startsWith(BASE + "/skybot")) add(BASE + "/skybot/og-image.png", "SkyBot Tournament", "Visuel SkyBot Tournament");
  if (u.startsWith(BASE + "/mail")) add(BASE + "/skymail/og-image.png", "SkyMail", "Visuel SkyMail");
  if (u.startsWith(BASE + "/skypointy")) add(BASE + "/skypointy/og-image.png", "Skypointy", "Visuel Skypointy");
  if (u.startsWith(BASE + "/acting/film/")) {
    const key = u.slice((BASE + "/acting/film/").length);
    const film = findFilm(key);
    if (film && film.thumbnail && /^(\/acting\/|https?:\/\/)/i.test(String(film.thumbnail))) add(absUrl(film.thumbnail), `Affiche du film ${film.title || ""}`.trim(), `Affiche du film « ${film.title || "Film"} » — Acting Studio`);
  }
  if (u === BASE + "/acting/films") {
    for (const f of publicFilms()) {
      if (f.thumbnail && /^(\/acting\/|https?:\/\/)/i.test(String(f.thumbnail))) add(absUrl(f.thumbnail), `Affiche du film ${f.title || ""}`.trim(), `Affiche du film « ${f.title || "Film"} » — Acting Studio`);
    }
  }
  if (u.startsWith(BASE + "/blog/")) {
    const slug = u.slice((BASE + "/blog/").length).replace(/\.html$/, "");
    const img = { "acting-studio-creer-un-film": "/acting/og-image.png", "skybot-organiser-un-tournoi-discord": "/skybot/og-image.png", "skypointy-gagner-des-points": "/skypointy/og-image.png" }[slug];
    if (img) add(BASE + img, "Article SkyFactory", "Illustration de l'article SkyFactory");
  }
  return out;
}
function sitemapXml() {
  const urls = sitemapUrls();
  const rows = urls.map((u) => {
    const imgs = sitemapImages(u).map((im) => `    <image:image><image:loc>${xesc(im.loc)}</image:loc>${im.title ? `<image:title>${xesc(im.title)}</image:title>` : ""}${im.caption ? `<image:caption>${xesc(im.caption)}</image:caption>` : ""}</image:image>`).join("\n");
    const loc = i18n.withHl(u, i18n.DEFAULT_LANG);
    const links = i18n.LANGS.map((l) => `    <xhtml:link rel="alternate" hreflang="${l.code}" href="${xesc(i18n.withHl(u, l.code))}"/>`).join("\n") + `\n    <xhtml:link rel="alternate" hreflang="x-default" href="${xesc(loc)}"/>`;
    return `  <url>\n    <loc>${xesc(loc)}</loc>\n${links}${imgs ? "\n" + imgs : ""}\n  </url>`;
  }).join("\n");
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:image="http://www.google.com/schemas/sitemap-image/1.1" xmlns:xhtml="http://www.w3.org/1999/xhtml">\n${rows}\n</urlset>\n`;
}
function eventList() {
  let raw = [];
  try { raw = deps.getEvents() || []; } catch (e) { raw = []; }
  return raw.filter((ev) => ev && ev.name && ev.startAt && !isNaN(new Date(ev.startAt)))
    .sort((a, b) => new Date(b.startAt) - new Date(a.startAt));
}
function renderEventsPage() {
  const svc = SKYFACTORY;
  const url = "/evenements.html";
  const events = eventList();
  const now = Date.now();
  const title = "Événements — Tournois et rendez-vous SkyFactory";
  const description = "Découvrez les tournois et événements SkyFactory : SkyBot Tournament, tournois Matcherino et rendez-vous de la communauté.";
  const clean = (s) => String(s || "").replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim();
  const cards = events.map((ev) => {
    const d = new Date(ev.startAt);
    const dateTxt = d.toLocaleDateString("fr-FR", { day: "numeric", month: "long", year: "numeric", hour: "2-digit", minute: "2-digit" });
    const st = String(ev.status || "").toLowerCase();
    const label = d.getTime() > now ? "À venir" : st === "in-progress" ? "En cours" : st === "complete" ? "Terminé" : "Passé";
    const desc = truncate(clean(ev.description) || `${ev.name} : tournoi ${ev.game || "gaming"} organisé avec SkyBot Tournament et Matcherino.`, 220);
    const href = /^https?:\/\//i.test(String(ev.url || "")) ? ev.url : (/^https?:\/\//i.test(String(ev.adminUrl || "")) ? ev.adminUrl : null);
    return `<article class="card">
  <span class="badge">${esc(label)}${ev.game ? " · " + esc(ev.game) : ""}</span>
  <h2 style="margin-top:.5rem">${esc(ev.name.trim())}</h2>
  <p class="meta-line"><strong>Date :</strong> ${esc(dateTxt)}</p>
  <p>${esc(desc)}</p>
  ${href ? `<p><a href="${esc(href)}" rel="noopener nofollow" target="_blank">Voir l'événement sur Matcherino →</a></p>` : ""}
</article>`;
  }).join("\n");
  const eventsLd = events.map((ev) => {
    const st = String(ev.status || "").toLowerCase();
    const desc = truncate(clean(ev.description) || `${ev.name} : événement gaming SkyFactory.`, 300);
    return {
      "@type": "Event",
      "@id": BASE + url + "#event-" + encodeURIComponent(String(ev.id || ev.name)),
      name: String(ev.name).trim(),
      startDate: new Date(ev.startAt).toISOString(),
      description: desc,
      eventStatus: "https://schema.org/EventScheduled",
      eventAttendanceMode: "https://schema.org/OnlineEventAttendanceMode",
      location: { "@type": "VirtualLocation", url: /^https?:\/\//i.test(String(ev.url || "")) ? ev.url : BASE + "/skybot/" },
      image: [BASE + "/skybot/og-image.png"],
      organizer: ORG_REF,
      performer: undefined,
      about: ev.game ? { "@type": "Thing", name: ev.game } : undefined,
      isAccessibleForFree: ev.entryFee === 0 ? true : undefined,
      url: /^https?:\/\//i.test(String(ev.url || "")) ? ev.url : BASE + url,
    };
  });
  const graph = {
    "@context": "https://schema.org",
    "@graph": [
      { "@type": "CollectionPage", "@id": BASE + url + "#page", url: BASE + url, name: title, description, inLanguage: "fr-FR", isPartOf: { "@type": "WebSite", name: "SkyFactory", url: BASE + "/" }, mainEntity: { "@type": "ItemList", numberOfItems: events.length, itemListElement: events.map((ev, i) => ({ "@type": "ListItem", position: i + 1, name: String(ev.name).trim(), url: BASE + url + "#event-" + encodeURIComponent(String(ev.id || ev.name)) })) } },
      ...eventsLd,
      breadcrumbLd([{ name: "SkyFactory", url: "/" }, { name: "Événements", url }]),
    ],
  };
  const body = `
${crumbsHtml([{ name: "SkyFactory", url: "/" }, { name: "Événements" }])}
<h1>Événements SkyFactory</h1>
<p class="lead">Tournois et rendez-vous de la communauté SkyFactory : événements Matcherino organisés avec SkyBot Tournament.</p>
${cards || `<div class="card"><p>Aucun événement publié pour le moment. Les prochains tournois seront annoncés ici et sur SkyBot Tournament.</p></div>`}
<div class="cta">
  <a class="primary" href="/skybot/">Découvrir SkyBot Tournament</a>
  <a href="/blog/">Lire le blog</a>
  <a href="/faq.html">FAQ</a>
</div>`;
  return shell({ svc, url, title, description, isGlobal: true, jsonLd: graph, body });
}

function searchDocs() {
  const docs = [];
  docs.push({
    url: "/evenements.html",
    title: "Événements — Tournois et rendez-vous SkyFactory",
    description: "Tournois et événements SkyFactory : tournois Matcherino et rendez-vous de la communauté.",
    keywords: "événements evenements tournois matcherino skybot événement gaming",
    headings: "Événements SkyFactory tournois",
    text: "événements tournois matcherino skybot " + eventList().map((ev) => `${ev.name} ${ev.game || ""}`).join(" "),
    service: "skyfactory",
  });
  // Pages légales par service
  for (const key of Object.keys(SERVICE_PAGES)) {
    const svc = SERVICE_PAGES[key];
    const lg = SERVICE_LEGAL[key];
    for (const type of Object.keys(LEGAL_TYPES)) {
      const t = LEGAL_TYPES[type];
      const url = legalUrl(key, type);
      const title = `${t.h1} — ${svc.name}`;
      const description = `${t.h1} de ${svc.name} : ${t.lead}`;
      const rulesText = type === "reglement" ? (lg.rules || []).join(" ") : type === "conditions" ? (lg.conditions || []).join(" ") : lg.content;
      docs.push({
        url,
        title,
        description,
        keywords: `${svc.name} ${t.nav} ${t.h1} ${lg.topic} skyfactory`,
        headings: `${t.h1} ${svc.name} ${t.nav}`,
        text: [title, description, lg.subject, lg.access, lg.content, rulesText].filter(Boolean).join(" "),
        service: svc.key,
      });
    }
  }
  // Skypointy : partenaires, récompenses et listes
  docs.push({
    url: "/skypointy/partenaires/",
    title: "Partenaires de sondages — Skypointy",
    description: "Liste des partenaires de sondages rémunérés de Skypointy.",
    keywords: "partenaires sondages sondage skypointy theoremreach cpx wannads rapidoreach",
    headings: "Partenaires de sondages Skypointy",
    text: "partenaires sondages rémunérés skypointy " + partnerList().map((p) => `${p.name || p.id} ${p.description || ""}`).join(" "),
    service: "skypointy",
  });
  for (const p of partnerList()) {
    const name = p.name || p.id;
    docs.push({
      url: partnerUrl(p),
      title: `${name} — Partenaire sondages Skypointy`,
      description: p.description || `${name}, partenaire de sondages rémunérés de Skypointy.`,
      keywords: `partenaire sondages ${name} skypointy points récompenses`,
      headings: `${name} partenaire de sondages`,
      text: [name, p.description, "partenaire sondages rémunérés skypointy points récompenses"].filter(Boolean).join(" "),
      service: "skypointy",
    });
  }
  docs.push({
    url: "/skypointy/recompenses/",
    title: "Récompenses — Skypointy",
    description: "Toutes les récompenses Skypointy à échanger contre des points virtuels.",
    keywords: "récompenses recompenses boutique échange points skypointy",
    headings: "Récompenses Skypointy",
    text: "récompenses boutique échange points skypointy " + rewardList().map((r) => r.name || "").join(" "),
    service: "skypointy",
  });
  for (const r of rewardList()) {
    const name = r.name || "Récompense Skypointy";
    docs.push({
      url: rewardUrl(r),
      title: `${name} — Récompense Skypointy`,
      description: r.description || `Échangez ${Number(r.pointsNeeded) || 0} points Skypointy contre ${name}.`,
      keywords: `récompense ${name} points skypointy échange boutique`,
      headings: `${name} récompense`,
      text: [name, r.description, `${Number(r.pointsNeeded) || 0} points`, "récompense skypointy échange"].filter(Boolean).join(" "),
      service: "skypointy",
    });
  }
  return docs;
}

// ══════════════════════════════════════════════════════
//  6) ROUTES EXPRESS
// ══════════════════════════════════════════════════════
function sendHtml(res, html) {
  res.status(200).type("html").setHeader("Cache-Control", "public, max-age=300");
  return res.send(html);
}

function initAutoPages(app, d) {
  deps = Object.assign({}, deps, d || {});

  // Sitemap dynamique : sitemap.xml statique + toutes les pages auto
  app.get("/sitemap.xml", (req, res) => {
    try {
      res.status(200).type("application/xml").setHeader("Cache-Control", "public, max-age=600");
      res.send(sitemapXml());
    } catch (e) {
      res.status(500).type("text").send("Sitemap indisponible");
    }
  });

  // Pages légales par service : /<service>/cgu.html, reglement.html, conditions.html
  for (const key of Object.keys(SERVICE_PAGES)) {
    for (const type of Object.keys(LEGAL_TYPES)) {
      app.get(legalUrl(key, type), (req, res) => sendHtml(res, renderLegalPage(key, type)));
    }
  }

  // Événements (tournois Matcherino publics)
  app.get("/evenements.html", (req, res) => sendHtml(res, renderEventsPage()));

  // Skypointy — partenaires de sondages
  app.get("/skypointy/partenaires/index.html", (req, res) => res.redirect(301, i18n.withHl("/skypointy/partenaires/", i18n.getLang(req))));
  app.get("/skypointy/partenaires/", (req, res) => {
    if (req.path !== "/skypointy/partenaires/") return res.redirect(301, i18n.withHl("/skypointy/partenaires/", i18n.getLang(req)));
    return sendHtml(res, renderPartnersIndex());
  });
  app.get("/skypointy/partenaires/:id", (req, res, next) => {
    const p = findPartner(req.params.id);
    if (!p) return next();
    return sendHtml(res, renderPartnerPage(p));
  });

  // Skypointy — récompenses
  app.get("/skypointy/recompenses/index.html", (req, res) => res.redirect(301, i18n.withHl("/skypointy/recompenses/", i18n.getLang(req))));
  app.get("/skypointy/recompenses/", (req, res) => {
    if (req.path !== "/skypointy/recompenses/") return res.redirect(301, i18n.withHl("/skypointy/recompenses/", i18n.getLang(req)));
    return sendHtml(res, renderRewardsIndex());
  });
  app.get("/skypointy/recompenses/:key", (req, res, next) => {
    const r = findReward(req.params.key);
    if (!r) return next();
    return sendHtml(res, renderRewardPage(r));
  });

  // Acting Studio — une page complète par film PUBLIC
  app.get("/acting/film/:key", (req, res, next) => {
    const p = findFilm(req.params.key);
    if (!p) return next();
    return sendHtml(res, renderFilmPage(p));
  });
}

module.exports = {
  initAutoPages,
  autoUrls,
  sitemapUrls,
  sitemapXml,
  searchDocs,
  filmKey,
  filmUrl,
  publicFilms,
  renderFilmPage,
  renderPartnerPage,
  renderRewardPage,
  renderPartnersIndex,
  renderRewardsIndex,
  renderLegalPage,
  renderEventsPage,
  eventList,
  videoIsPublic,
  publicVideos,
  SERVICE_PAGES,
  SERVICE_LEGAL,
  LEGAL_TYPES,
};
