// ══════════════════════════════════════════════════════
//  services/indexnow.js — IndexNow (Bing, Yandex, Seznam, Naver)
//
//  Clé publique : public/5c20b99c65d74b27a59c2ebbcaaf0243.txt
//  (nom du fichier = contenu = clé ; servi à
//   https://skyfactory.apps.bot-hosting.cloud/5c20b99c65d74b27a59c2ebbcaaf0243.txt)
//
//  Routes super admin :
//   GET  /api/indexnow/status  → clé, fichier clé, sitemap, analytics
//   POST /api/indexnow/submit  → envoie les URL (sitemap par défaut, ou body.urls)
//
//  L'historique des soumissions est stocké dans db.indexnow (base principale,
//  persistée dans Turso via saveDB).
// ══════════════════════════════════════════════════════
"use strict";
const fs = require("fs");
const path = require("path");

const PUBLIC_DIR = path.join(__dirname, "..", "public");
const SITE = "https://skyfactory.apps.bot-hosting.cloud";
const HOST = "skyfactory.apps.bot-hosting.cloud";
const DEFAULT_KEY = "5c20b99c65d74b27a59c2ebbcaaf0243";
const ENDPOINT = "https://api.indexnow.org/indexnow";
const MAX_URLS_PER_REQUEST = 10000;
const HISTORY_MAX = 100;

let deps = { getDb: () => null, saveDb: () => {}, requireSuperAdmin: null };

function keyInfo() {
  let key = DEFAULT_KEY;
  try {
    const files = fs.readdirSync(PUBLIC_DIR).filter((f) => /^[a-f0-9]{32}\.txt$/i.test(f));
    if (!files.includes(DEFAULT_KEY + ".txt") && files.length) key = files[0].replace(/\.txt$/i, "");
  } catch (e) { /* dossier illisible */ }
  let fileOk = false;
  let contentOk = false;
  try {
    const c = fs.readFileSync(path.join(PUBLIC_DIR, key + ".txt"), "utf8").trim();
    fileOk = true;
    contentOk = c === key;
  } catch (e) { /* fichier absent */ }
  return { key, keyLocation: SITE + "/" + key + ".txt", fileOk, contentOk };
}

function sitemapUrls() {
  const urls = [];
  try {
    const xml = fs.readFileSync(path.join(PUBLIC_DIR, "sitemap.xml"), "utf8");
    for (const m of xml.matchAll(/<loc>([^<]+)<\/loc>/g)) {
      const u = m[1].trim();
      if (u && !urls.includes(u)) urls.push(u);
    }
  } catch (e) { /* sitemap absent */ }
  // Pages générées automatiquement (films publics, partenaires, récompenses,
  // pages légales par service) fournies par services/autopages.js.
  try {
    if (typeof deps.getExtraUrls === "function") {
      for (const u of deps.getExtraUrls() || []) {
        const s = String(u || "").trim();
        if (s && !urls.includes(s)) urls.push(s);
      }
    }
  } catch (e) { /* non bloquant */ }
  return urls;
}

function state() {
  let db = null;
  try { db = deps.getDb ? deps.getDb() : null; } catch (e) { db = null; }
  if (!db) return { history: [] };
  if (!db.indexnow || typeof db.indexnow !== "object") db.indexnow = { history: [] };
  if (!Array.isArray(db.indexnow.history)) db.indexnow.history = [];
  return db.indexnow;
}

function analytics() {
  const st = state();
  const hist = st.history.slice();
  const totalSubmissions = hist.length;
  const totalUrls = hist.reduce((a, h) => a + (Number(h.count) || 0), 0);
  const success = hist.filter((h) => h.ok).length;
  const failed = totalSubmissions - success;
  const last = hist[hist.length - 1] || null;
  const byStatus = {};
  for (const h of hist) byStatus[h.status] = (byStatus[h.status] || 0) + 1;
  const today = new Date().toISOString().slice(0, 10);
  const submissionsToday = hist.filter((h) => String(h.at || "").slice(0, 10) === today).length;
  return {
    totalSubmissions,
    totalUrls,
    success,
    failed,
    submissionsToday,
    lastSubmission: last ? last.at : null,
    lastStatus: last ? last.status : null,
    lastOk: last ? !!last.ok : null,
    lastMessage: last ? last.message || "" : "",
    byStatus,
    history: hist.slice(-25).reverse(),
  };
}

function statusMessage(status) {
  if (status === 200 || status === 202) return "URL soumise avec succès";
  if (status === 400) return "Requête incorrecte (format invalide)";
  if (status === 403) return "Clé non valide (clé introuvable ou absente du fichier)";
  if (status === 422) return "Entité non traitable (URL hors de l'hôte ou clé non conforme)";
  if (status === 429) return "Trop de requêtes (spam)";
  return "Erreur HTTP " + status;
}

async function submitUrls(urls, meta) {
  const m = meta || {};
  const list = (Array.isArray(urls) ? urls : [])
    .map((u) => String(u || "").trim())
    .filter((u) => /^https:\/\//i.test(u) && u.includes(HOST));
  if (!list.length) {
    return { success: false, ok: false, status: 0, count: 0, message: "Aucune URL valide à envoyer (domaine " + HOST + " uniquement).", results: [] };
  }
  const ki = keyInfo();
  if (!ki.fileOk || !ki.contentOk) {
    return { success: false, ok: false, status: 0, count: 0, message: "Fichier clé IndexNow manquant ou invalide dans public/.", results: [] };
  }
  const results = [];
  for (let i = 0; i < list.length; i += MAX_URLS_PER_REQUEST) {
    const chunk = list.slice(i, i + MAX_URLS_PER_REQUEST);
    const at = new Date().toISOString();
    let status = 0;
    let ok = false;
    let message = "";
    try {
      const res = await fetch(ENDPOINT, {
        method: "POST",
        headers: { "Content-Type": "application/json; charset=utf-8" },
        body: JSON.stringify({ host: HOST, key: ki.key, keyLocation: ki.keyLocation, urlList: chunk }),
      });
      status = res.status;
      ok = res.ok;
      message = ok ? (status === 202 ? "URL acceptée (HTTP 202)" : "URL soumise avec succès") : statusMessage(status);
    } catch (e) {
      message = "Erreur réseau : " + e.message;
    }
    const st = state();
    st.history.push({
      at,
      count: chunk.length,
      status,
      ok,
      message,
      trigger: m.trigger || "manuel",
      actor: m.actor || null,
      urlSample: chunk.slice(0, 12),
    });
    if (st.history.length > HISTORY_MAX) st.history.splice(0, st.history.length - HISTORY_MAX);
    try { if (typeof deps.saveDb === "function") deps.saveDb(); } catch (e) { /* non bloquant */ }
    results.push({ at, count: chunk.length, status, ok, message });
  }
  const okAll = results.every((r) => r.ok);
  const lastRes = results[results.length - 1];
  return { success: okAll, ok: okAll, status: lastRes.status, count: list.length, message: lastRes.message, results };
}

function init(app, d) {
  deps = Object.assign({}, deps, d || {});
  const requireSuperAdmin = deps.requireSuperAdmin;
  if (typeof requireSuperAdmin !== "function") throw new Error("indexnow.init : requireSuperAdmin requis");

  app.get("/api/indexnow/status", requireSuperAdmin, (req, res) => {
    const ki = keyInfo();
    const urls = sitemapUrls();
    res.json({
      success: true,
      enabled: true,
      host: HOST,
      endpoint: ENDPOINT,
      key: ki.key,
      keyLocation: ki.keyLocation,
      fileOk: ki.fileOk,
      contentOk: ki.contentOk,
      sitemapUrlCount: urls.length,
      sitemapUrls: urls,
      analytics: analytics(),
    });
  });

  app.post("/api/indexnow/submit", requireSuperAdmin, async (req, res) => {
    try {
      const body = req.body || {};
      let urls = sitemapUrls();
      if (typeof body.url === "string" && body.url.trim()) urls = [body.url.trim()];
      else if (Array.isArray(body.urls) && body.urls.length) urls = body.urls;
      const actor = (req.user && (req.user.name || req.user.email)) || req.adminName || req.authUser || null;
      const r = await submitUrls(urls, { trigger: body.trigger || "super admin", actor });
      res.json(Object.assign({}, r, { analytics: analytics() }));
    } catch (e) {
      res.status(500).json({ success: false, ok: false, message: e.message });
    }
  });
}

module.exports = { init, keyInfo, sitemapUrls, analytics, submitUrls };
