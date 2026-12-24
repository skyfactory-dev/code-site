// ══════════════════════════════════════════════════════════════════════════
//  PAUSE DU SITE — plage horaire configurable depuis le portail super admin.
//  • Réglage stocké dans la base principale (clé « main » de Turso) → survit
//    aux redémarrages.
//  • Pendant la plage, TOUTE requête (page existante ou non) reçoit la page de
//    pause avec un compte à rebours.
//  • Quelques secondes avant la pause, le serveur sauvegarde les données et
//    l'activité en cours des utilisateurs (dernière page vue).
//  • Déblocage : 10 clics sur l'emoji, puis le code secret. Jeton en cookie,
//    vérifié sur chaque requête et conservé en base.
//  Heures interprétées en Europe/Paris (le serveur peut être en UTC).
// ══════════════════════════════════════════════════════════════════════════
"use strict";
const crypto = require("crypto");

const TZ = "Europe/Paris";
const COOKIE = "sky_pause";
const CODE_DEFAUT = "Skyfactory.7473";
const BYPASS_TTL_MS = 12 * 60 * 60 * 1000; // 12 h
const SNAPSHOT_AVANT_MS = 20 * 1000;       // sauvegarde déclenchée 20 s avant
const MAX_ACTIVITES = 500;

let getDb = () => null;
let saveDb = () => {};
let estAdminSession = () => false; // fourni par index.js (session super admin)
let cfg = normalise({});
const activites = new Map(); // clé visiteur → { page, at }
const tentatives = new Map(); // ip → [timestamps] (anti-bruteforce du code)

function sha256(s) { return crypto.createHash("sha256").update(String(s)).digest("hex"); }

function normalise(brut) {
  const o = brut && typeof brut === "object" ? brut : {};
  const heure = (v, def) => (/^([01]\d|2[0-3]):[0-5]\d$/.test(String(v || "")) ? String(v) : def);
  return {
    enabled: !!o.enabled,
    start: heure(o.start, "22:00"),
    end: heure(o.end, "06:30"),
    codeHash: /^[a-f0-9]{64}$/.test(String(o.codeHash || "")) ? o.codeHash : sha256(CODE_DEFAUT),
    bypass: Array.isArray(o.bypass) ? o.bypass.filter((b) => b && b.token) : [],
    snapshot: o.snapshot || null,
    updatedAt: o.updatedAt || null,
  };
}

// ── Heure de Paris, quel que soit le fuseau du serveur ──
function parisParts(date) {
  const f = new Intl.DateTimeFormat("fr-FR", {
    timeZone: TZ, hour12: false, year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", second: "2-digit",
  });
  const p = {};
  for (const { type, value } of f.formatToParts(date)) p[type] = value;
  return { ymd: p.year + "-" + p.month + "-" + p.day, h: Number(p.hour) % 24, m: Number(p.minute), s: Number(p.second) };
}
const minutesDe = (hhmm) => { const [h, m] = String(hhmm).split(":").map(Number); return h * 60 + m; };

function creneau(date) {
  const t = parisParts(date);
  const nowMin = t.h * 60 + t.m;
  const debut = minutesDe(cfg.start), fin = minutesDe(cfg.end);
  const traverseMinuit = debut > fin;
  const actif = debut === fin ? false : (traverseMinuit ? (nowMin >= debut || nowMin < fin) : (nowMin >= debut && nowMin < fin));
  const resteSecondes = t.s; // secondes déjà écoulées dans la minute courante
  const jusquA = (cible) => {
    let deltaMin = (cible - nowMin + 1440) % 1440;
    let ms = deltaMin * 60000 - resteSecondes * 1000 - 0;
    if (ms <= 0) ms += 24 * 3600 * 1000;
    return ms;
  };
  return {
    actif,
    // Pendant la pause : temps restant jusqu'à la fin. Sinon : jusqu'au début.
    resteMs: actif ? jusquA(fin) : jusquA(debut),
    dateParis: t.ymd,
  };
}

// ── Jeton de déblocage ──
function liresCookies(req) {
  const brut = String(req.headers.cookie || "");
  const out = {};
  for (const morceau of brut.split(";")) {
    const i = morceau.indexOf("=");
    if (i > 0) out[morceau.slice(0, i).trim()] = decodeURIComponent(morceau.slice(i + 1).trim());
  }
  return out;
}
function jetonValide(req, maintenant) {
  const tok = liresCookies(req)[COOKIE];
  if (!tok) return false;
  const rec = cfg.bypass.find((b) => b.token === tok);
  return !!rec && Number(rec.expiresAt || 0) > maintenant;
}
// Derrière un proxy (hébergement), req.ip vaut 127.0.0.1 : l'IP réelle est dans
// X-Forwarded-For. Sert au contournement de développement et au quota du code.
function ipClient(req) {
  const xff = String(req.headers["x-forwarded-for"] || "").split(",")[0].trim();
  return xff || String(req.ip || (req.socket && req.socket.remoteAddress) || "");
}
// Contournement local : uniquement si on le demande explicitement (PAUSE_LOCAL_BYPASS=1).
// Par défaut il est inactif, sinon le site ne serait jamais bloqué derrière un proxy.
function estLocal(req) {
  if (process.env.PAUSE_LOCAL_BYPASS !== "1") return false;
  const ip = ipClient(req).replace("::ffff:", "");
  return ip === "127.0.0.1" || ip === "::1";
}
function setAdminCheck(fn) {
  if (typeof fn === "function") estAdminSession = fn;
}

// ── Page de pause ──
function pagePause(infos) {
  return `<!doctype html>
<html lang="fr"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex">
<link rel="icon" type="image/png" sizes="48x48" href="/favicon-48.png">
<link rel="icon" type="image/png" sizes="192x192" href="/favicon-192.png">
<title>Skyfactory — pause</title>
<style>
  *{box-sizing:border-box;margin:0;padding:0}
  html,body{height:100%}
  body{
    background:radial-gradient(circle at 22% 18%,#1b2a4a 0%,#0b1226 42%,#060a16 100%);
    color:#e6edf7;font-family:Inter,system-ui,-apple-system,"Segoe UI",sans-serif;
    display:flex;align-items:center;justify-content:center;padding:1.2rem;overflow:hidden;
  }
  /* Étoiles : deux couches de points fixes, très discrètes. */
  body::before,body::after{
    content:"";position:fixed;inset:0;pointer-events:none;
    background-repeat:repeat;opacity:.75;
  }
  body::before{
    background-image:radial-gradient(1.2px 1.2px at 20% 30%,#cbd5e1 50%,transparent 51%),
      radial-gradient(1px 1px at 70% 12%,#e2e8f0 50%,transparent 51%),
      radial-gradient(1.4px 1.4px at 42% 74%,#c7d2fe 50%,transparent 51%),
      radial-gradient(1px 1px at 88% 62%,#e2e8f0 50%,transparent 51%),
      radial-gradient(1px 1px at 12% 82%,#cbd5e1 50%,transparent 51%),
      radial-gradient(1.2px 1.2px at 62% 88%,#c7d2fe 50%,transparent 51%);
    background-size:460px 460px;
    animation:scintille 6s ease-in-out infinite alternate;
  }
  body::after{
    background-image:radial-gradient(1px 1px at 33% 55%,#94a3b8 50%,transparent 51%),
      radial-gradient(1px 1px at 78% 38%,#94a3b8 50%,transparent 51%),
      radial-gradient(1px 1px at 55% 22%,#94a3b8 50%,transparent 51%);
    background-size:320px 320px;opacity:.5;
  }
  @keyframes scintille{from{opacity:.45}to{opacity:.9}}
  .carte{
    position:relative;z-index:1;text-align:center;max-width:520px;width:100%;
    background:rgba(15,23,42,.72);border:1px solid rgba(129,140,248,.26);
    border-radius:22px;padding:2.4rem 1.6rem 2rem;
    box-shadow:0 30px 90px rgba(2,6,23,.65);backdrop-filter:blur(8px);
  }
  #lune{font-size:3.4rem;line-height:1;display:inline-block;cursor:pointer;user-select:none;
    filter:drop-shadow(0 0 22px rgba(165,180,252,.55));transition:transform .15s}
  #lune:hover{transform:translateY(-2px) scale(1.03)}
  h1{font-size:1.32rem;font-weight:800;margin:1rem 0 .45rem;letter-spacing:-.01em}
  .sous{color:#94a3b8;font-size:.86rem;line-height:1.6;margin-bottom:1.5rem}
  .compteur{display:flex;justify-content:center;gap:.55rem;margin:0 0 1.3rem}
  .bloc{background:rgba(2,6,23,.55);border:1px solid rgba(99,102,241,.24);border-radius:14px;
    padding:.7rem .5rem;min-width:82px}
  .bloc b{display:block;font-size:1.75rem;font-weight:800;font-variant-numeric:tabular-nums;
    color:#e0e7ff;letter-spacing:.02em}
  .bloc span{font-size:.66rem;color:#818cf8;text-transform:uppercase;letter-spacing:.09em}
  .plage{color:#64748b;font-size:.76rem}
  .pied{margin-top:1.6rem;color:#475569;font-size:.7rem}
  #code-zone{display:none;margin-top:1.2rem}
  #code-zone input{width:100%;padding:.6rem .8rem;border-radius:10px;border:1px solid rgba(99,102,241,.35);
    background:#0b1226;color:#e6edf7;font-size:.9rem;outline:none}
  #code-zone button{margin-top:.6rem;width:100%;padding:.6rem;border:0;border-radius:10px;cursor:pointer;
    background:linear-gradient(135deg,#6366f1,#8b5cf6);color:#fff;font-weight:700;font-size:.85rem}
  #code-msg{color:#fca5a5;font-size:.76rem;margin-top:.5rem;min-height:1em}
  @media(max-width:420px){.carte{padding:1.8rem 1rem 1.6rem}.bloc{min-width:66px}.bloc b{font-size:1.4rem}}
</style></head>
<body>
  <div class="carte">
    <div id="lune" title="🌙">🌙☁️</div>
    <h1>Skyfactory se repose</h1>
    <p class="sous">Le site est en pause pour la nuit. Reprise automatique, rien à faire.</p>
    <div class="compteur">
      <div class="bloc"><b id="h">00</b><span>heures</span></div>
      <div class="bloc"><b id="m">00</b><span>minutes</span></div>
      <div class="bloc"><b id="s">00</b><span>secondes</span></div>
    </div>
    <p class="plage">Pause de ${cfg.start} à ${cfg.end} (heure de Paris)${infos && infos.resteMs ? " · retour à " + new Date(Date.now() + infos.resteMs).toLocaleTimeString("fr-FR", { timeZone: TZ, hour: "2-digit", minute: "2-digit" }) : ""}</p>
    <div id="code-zone">
      <input id="code" type="text" inputmode="text" autocomplete="off" placeholder="Code d'accès">
      <button id="valider">Débloquer</button>
      <div id="code-msg"></div>
    </div>
    <div class="pied">Skyfactory · pause automatique</div>
  </div>
<script>
(function(){
  var reste = ${Number(infos && infos.resteMs ? Math.round(infos.resteMs) : 0)};
  var TZ = ${JSON.stringify(TZ)};
  var $ = function(id){ return document.getElementById(id); };
  function affiche(){
    if (reste <= 0) { location.reload(); return; }
    var total = Math.floor(reste / 1000);
    $("h").textContent = String(Math.floor(total / 3600)).padStart(2, "0");
    $("m").textContent = String(Math.floor((total % 3600) / 60)).padStart(2, "0");
    $("s").textContent = String(total % 60).padStart(2, "0");
  }
  affiche();
  setInterval(function(){ reste -= 1000; affiche(); }, 1000);
  // 10 clics sur l'emoji → demande du code.
  var clics = 0;
  $("lune").addEventListener("click", function(){
    clics++;
    if (clics >= 10) { clics = 0; $("code-zone").style.display = "block"; $("code").focus(); }
  });
  $("valider").addEventListener("click", function(){
    fetch("/api/pause/unlock", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ code: $("code").value })
    }).then(function(r){ return r.json(); }).then(function(d){
      if (d && d.success) { location.reload(); }
      else { $("code-msg").textContent = (d && d.message) || "Code incorrect."; }
    }).catch(function(){ $("code-msg").textContent = "Erreur réseau."; });
  });
  $("code").addEventListener("keydown", function(e){ if (e.key === "Enter") $("valider").click(); });
})();
</script>
</body></html>`;
}

// Robots des moteurs de recherche : pendant la pause, ils gardent l'accès au
// site normal (sinon Google/Bing voient le site comme indisponible).
const ROBOTS_MOTEURS = /googlebot|google-inspectiontool|storebot-google|bingbot|msnbot|adidxbot|slurp|duckduckbot|baiduspider|yandexbot|applebot|sogou|exabot|qwantify/i;
function estRobotMoteur(req) {
  return ROBOTS_MOTEURS.test(String(req.headers["user-agent"] || ""));
}

// ── Middleware : bloque tout pendant la pause ──
function middleware(req, res, next) {
  const maintenant = Date.now();
  enregistreActivite(req);
  if (!cfg.enabled) return next();
  const c = creneau(new Date());
  if (!c.actif) return next();
  if (req.path === "/health" || req.path.startsWith("/api/pause")) return next();
  if (estRobotMoteur(req)) return next();
  if (estLocal(req)) return next();
  if (jetonValide(req, maintenant)) return next();
  try { if (estAdminSession(req)) return next(); } catch (e) { /* session illisible : on bloque */ }
  try { res.set("Cache-Control", "no-store"); } catch (e) { /* non bloquant */ }
  res.status(503).type("html").send(pagePause(c));
}

// Dernière page vue par visiteur (pour la sauvegarde avant la pause).
function enregistreActivite(req) {
  try {
    const chemin = req.path;
    // On ne garde que les pages : ni API, ni fichiers statiques (css, images…).
    const dernier = chemin.split("/").pop() || "";
    if (!chemin.startsWith("/api/") && !/\.[a-z0-9]{2,5}$/i.test(dernier)) {
      const cookies = liresCookies(req);
      const cle = cookies.sky_pause || cookies.token || String(req.headers["authorization"] || "").slice(0, 40) || req.ip || "?";
      activites.set(String(cle).slice(0, 80), { page: req.path.slice(0, 200), at: new Date().toISOString() });
      if (activites.size > MAX_ACTIVITES) activites.delete(activites.keys().next().value);
    }
  } catch (e) { /* l'activité ne doit jamais bloquer une requête */ }
}

// ── Sauvegarde avant la pause ──
let dernierSnapshot = null;
function surveille() {
  // La restauration Turso arrive après l'init : on reprend le réglage du cloud.
  const ref = getDb();
  if (ref && ref.pause && ref.pause.updatedAt && ref.pause.updatedAt !== cfg.updatedAt) cfg = normalise(ref.pause);
  if (!cfg.enabled) return;
  const c = creneau(new Date());
  const cle = c.dateParis + " " + cfg.start;
  if (c.actif || c.resteMs > SNAPSHOT_AVANT_MS || dernierSnapshot === cle) return;
  dernierSnapshot = cle;
  try {
    const db = getDb();
    if (db) {
      db.pause = Object.assign({}, db.pause || {}, {
        snapshot: {
          at: new Date().toISOString(),
          pause: cfg.start + " → " + cfg.end,
          activites: [...activites.entries()].map(([id, a]) => ({ id, page: a.page, at: a.at })),
        },
      });
    }
    saveDb(); // écrit la base principale (fichier + Turso) juste avant la coupure
    console.log("[Pause] Sauvegarde avant pause : " + activites.size + " activité(s) enregistrée(s).");
  } catch (e) {
    console.error("[Pause] Sauvegarde avant pause impossible :", e.message);
  }
}

// ── Configuration persistée ──
function persiste() {
  const db = getDb();
  if (db) db.pause = Object.assign({}, cfg);
  saveDb();
}
function hydrate(db) {
  if (db && db.pause) cfg = normalise(db.pause);
}
function etat() {
  const c = creneau(new Date());
  return { enabled: cfg.enabled, start: cfg.start, end: cfg.end, active: cfg.enabled && c.actif, resteMs: c.resteMs };
}

function init(options) {
  const o = options || {};
  if (typeof o.getDb === "function") getDb = o.getDb;
  if (typeof o.saveDb === "function") saveDb = o.saveDb;
  hydrate(getDb());
  // Pas d'écriture au démarrage : la restauration Turso n'a pas encore eu lieu.
  // Écrire ici pousserait une base encore vide vers le cloud. On n'écrit qu'après
  // une modification réelle du réglage (ou la sauvegarde avant pause).
  const veille = setInterval(surveille, 3000);
  if (veille.unref) veille.unref();
  // Purge des compteurs de tentatives de code (12 max par heure et par IP).
  const purge = setInterval(() => {
    const now = Date.now();
    for (const [ip, liste] of tentatives) {
      const garde = liste.filter((x) => now - x < 60 * 60 * 1000);
      if (garde.length) tentatives.set(ip, garde); else tentatives.delete(ip);
    }
  }, 10 * 60 * 1000);
  if (purge.unref) purge.unref();
}

function initRoutes(app, deps) {
  const requireSuperAdmin = deps && deps.requireSuperAdmin;
  if (typeof requireSuperAdmin !== "function") throw new Error("pause.initRoutes : requireSuperAdmin requis");

  // État public (la page de pause peut l'appeler sans session).
  app.get("/api/pause/state", (req, res) => res.json(Object.assign({ success: true }, etat())));

  // Déblocage : code secret → cookie de contournement valable 12 h.
  app.post("/api/pause/unlock", (req, res) => {
    const ip = ipClient(req);
    const liste = tentatives.get(ip) || [];
    if (liste.length >= 12) return res.status(429).json({ success: false, message: "Trop de tentatives. Réessayez dans une heure." });
    const code = String((req.body && req.body.code) || "").trim();
    if (!code) return res.status(400).json({ success: false, message: "Code vide." });
    if (sha256(code) !== cfg.codeHash) {
      liste.push(Date.now());
      tentatives.set(ip, liste);
      return res.status(401).json({ success: false, message: "Code incorrect." });
    }
    const token = crypto.randomBytes(24).toString("hex");
    const expiresAt = Date.now() + BYPASS_TTL_MS;
    cfg.bypass = cfg.bypass.filter((b) => Number(b.expiresAt || 0) > Date.now());
    cfg.bypass.push({ token, at: new Date().toISOString(), expiresAt, ip: ip.slice(0, 60) });
    persiste();
    res.setHeader("Set-Cookie", COOKIE + "=" + token + "; Path=/; HttpOnly; SameSite=Lax; Max-Age=" + Math.floor(BYPASS_TTL_MS / 1000));
    res.json({ success: true, expiresAt });
  });

  // Lecture / écriture du réglage (super admin uniquement).
  app.get("/api/pause/config", requireSuperAdmin, (req, res) => {
    res.json({ success: true, config: { enabled: cfg.enabled, start: cfg.start, end: cfg.end, updatedAt: cfg.updatedAt, bypass: cfg.bypass.length, snapshot: cfg.snapshot } });
  });

  app.put("/api/pause/config", requireSuperAdmin, (req, res) => {
    const { enabled, start, end, code } = req.body || {};
    const heure = (v) => typeof v === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(v);
    if (start !== undefined && !heure(start)) return res.status(400).json({ success: false, message: "Heure de début invalide (HH:MM)." });
    if (end !== undefined && !heure(end)) return res.status(400).json({ success: false, message: "Heure de fin invalide (HH:MM)." });
    if (code !== undefined && String(code).length < 6) return res.status(400).json({ success: false, message: "Code trop court (6 caractères minimum)." });
    if (enabled !== undefined) cfg.enabled = !!enabled;
    if (start !== undefined) cfg.start = start;
    if (end !== undefined) cfg.end = end;
    if (code !== undefined) cfg.codeHash = sha256(String(code).trim());
    cfg.updatedAt = new Date().toISOString();
    persiste();
    console.log("[Pause] Réglage : " + (cfg.enabled ? "active" : "inactive") + " · " + cfg.start + " → " + cfg.end);
    res.json({ success: true, config: { enabled: cfg.enabled, start: cfg.start, end: cfg.end, updatedAt: cfg.updatedAt } });
  });

  // Révoquer les jetons de déblocage.
  app.delete("/api/pause/bypass", requireSuperAdmin, (req, res) => {
    cfg.bypass = [];
    persiste();
    res.json({ success: true });
  });
}

module.exports = { init, initRoutes, middleware, hydrate, etat, creneau, normalise, setAdminCheck, CODE_DEFAUT };
