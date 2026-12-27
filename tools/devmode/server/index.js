// ⚠️ DEVMODE — généré automatiquement par devmode/sync.cjs
// NE PAS ÉDITER MANUELLEMENT — relancer sync.cjs pour régénérer
// Source : index.js (racine du projet)
// DB sandbox : tools/devmode/server/devdb.json
// Port : 3001
process.env.DEVMODE = 'true';

const ROOT_DIR = require('path').resolve(__dirname, '../../..');
process.chdir(ROOT_DIR);
require('dotenv').config({ path: require('path').join(ROOT_DIR, '.env') });

// Sandbox : aucune session Discord depuis le serveur dev. Deux clients sur le
// même token font tomber la session de production — les bots ne se connectent
// donc jamais ici (les tokens restent dans .env pour la production).
for (const k of Object.keys(process.env)) {
  if (k === 'BOT_TOKEN' || k === 'DISCORD_TOKEN' || k.endsWith('_BOT_TOKEN')) delete process.env[k];
}

const express = require("express");
const fs = require("fs");
const path = require("path");
const { v4: uuidv4 } = require("uuid");
const { Pool } = require("pg");
const { createTursoPool } = require(require('path').join(ROOT_DIR, "services/turso-store"));
function slugify(str){ return String(str).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g,'').replace(/[^a-z0-9]+/g,'-').replace(/^-+|-+$/g,'').substring(0,60)||'film'; }
const cors = require("cors");
const nodemailer = require("nodemailer");
const skybotManager = require(require('path').join(ROOT_DIR, "services/skybot/manager.cjs"));
// Catalogue des rôles (niveau, libellés, onglets, permissions) — source unique.
const roles = require(require('path').join(ROOT_DIR, "services/roles"));
const acttd = require(require('path').join(ROOT_DIR, "services/acttd"));
// Pause du site (plage horaire gérée depuis le portail super admin).
const sitePause = require(require('path').join(ROOT_DIR, "services/pause"));
// 8 langues du site + ?hl=<langue> sur toutes les pages (y compris 404).
const i18n = require(require('path').join(ROOT_DIR, "services/i18n"));
// Traduction automatique gratuite des textes de page (y compris contenus API).
const translator = require(require('path').join(ROOT_DIR, "services/translate"));

const app = express();
// Limite généreuse : la sync Matcherino (readEvent) envoie les tournois avec leurs
// équipes/membres complets (ex. bracket 256 équipes) → le défaut Express (100 kb)
// renvoyait 413 PayloadTooLargeError et la sync échouait silencieusement.
// MailKite inbound : capturer le corps BRUT AVANT les parsers JSON globaux — la
// signature x-mailkite-signature se vérifie sur les octets exacts reçus, jamais sur
// un objet ré-sérialisé (doc mailkite.dev/docs/webhook-security). Ciblé : les autres
// routes gardent les parsers globaux inchangés. Cap 12 Mo → le routeur répondra 413.
const MAILKITE_WEBHOOK_MAX_BYTES = 12 * 1024 * 1024;
app.use("/api/mail/inbound", (req, res, next) => {
  req._body = true; // indique à express.json/urlencoded que le corps est déjà géré ici
  const chunks = [];
  let size = 0, tooLarge = false;
  req.on("data", (c) => {
    size += c.length;
    if (size > MAILKITE_WEBHOOK_MAX_BYTES) { tooLarge = true; return; } // on draine sans stocker
    chunks.push(c);
  });
  req.on("end", () => {
    req.rawBody = tooLarge ? null : Buffer.concat(chunks);
    req.rawBodyTooLarge = tooLarge;
    next();
  });
  req.on("error", () => next());
});
app.use(express.json({ limit: "25mb" }));
app.use(express.urlencoded({ extended: true, limit: "25mb" }));
translator.initTranslate(app);
app.use(
  cors({ origin: "*", methods: ["GET", "POST", "PUT", "DELETE", "OPTIONS"] }),
);
app.options("*", cors());
// Prevent search engines from indexing private panels and API responses.
// Public marketing pages keep the default index/follow behavior.
app.use((req, res, next) => {
  const pathname = req.path;
  // Les pages de connexion (/login.html et /<service>/login.html) restent indexables.
  const privatePath =
    pathname.startsWith("/api/") ||
    pathname === "/admin.html" ||
    pathname === "/portal.html" ||
    pathname.startsWith("/portal/") ||
    pathname === "/dashboard.html" ||
    pathname === "/builder.html" ||
    pathname === "/auto-login.html" ||
    pathname === "/choose-service.html" ||
    pathname === "/patience-admin.html" ||
    pathname.startsWith("/patience/dashboard") ||
    pathname.startsWith("/patience/admin") ||
    pathname.startsWith("/skybot/dashboard") ||
    pathname.startsWith("/skybot/admin") ||
    pathname.startsWith("/tournely/dashboard") ||
    pathname.startsWith("/tournely/admin") ||
    pathname.startsWith("/tournely/panel-organisateur") ||
    // Patience Bot n'est pas public : aucune page de ce service n'est indexée.
    // Tournely : seule la page de présentation /tournely/extension.html est
    // indexable (les accès équipe/dashboard restent en noindex).
    pathname.startsWith("/patience/") ||
    pathname.startsWith("/acting/dashboard") ||
    pathname.startsWith("/acting/panel") ||
    pathname === "/acting/offline.html" ||
    pathname === "/coming-soon.html" ||
    pathname === "/cpx-postback-urls.html" ||
    pathname === "/skweby.html" ||
    pathname === "/skweby-live.html" ||
    pathname === "/skweby-pw.html" ||
    pathname === "/skweby-start.html";
  if (privatePath) res.setHeader("X-Robots-Tag", "noindex, nofollow");
  next();
});
// i18n : redirection vers ?hl=<langue> (toutes les pages, même 404) + HTML localisé.
app.use(i18n.hlRedirect);
app.use(i18n.htmlMiddleware);
// Pause du site : pendant la plage configurée, TOUTE requête (page existante ou
// non, y compris les 404) reçoit la page de pause avec le compte à rebours.
// Exceptions : /health, /api/pause/*, requêtes locales et jeton de déblocage.
app.use(sitePause.middleware);
// Page d'accueil du site (http://localhost:3000). Le navigateur Chromium
// Playwright reste accessible via /skweby-pw.html et les routes /pw/*.

// ══════════════════════════════════════════════════════
//  DEVMODE — Injection barre développeur dans les pages HTML
// ══════════════════════════════════════════════════════
app.use((req, res, next) => {
  const ext = path.extname(req.path);
  if (ext && ext !== '.html') return next();
  const tryPaths = req.path === '/'
    ? [path.join('public','index.html')]
    : [path.join('public', req.path), path.join('public', req.path, 'index.html')];
  const found = tryPaths.find(p => fs.existsSync(p) && fs.statSync(p).isFile());
  if (!found) return next();
  let html = fs.readFileSync(found, 'utf8');
  const devbarTag = '<link rel="stylesheet" href="/devmode-bar.css">';
  const devbarScript =
    '<script>window.__DEVMODE__=true;</script>' +
    '<script src="/devmode-bar.js" defer></script>';
  html = html.includes('</head>')
    ? html.replace('</head>', devbarTag + '</head>')
    : html;
  html = html.includes('</body>')
    ? html.replace('</body>', devbarScript + '</body>')
    : html + devbarScript;
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.send(html);
});
app.get('/', (req, res) => {
  i18n.sendHtmlFile(req, res, path.join(ROOT_DIR, 'public', 'index.html'));
});
// /service.html = recherche SkyFactory (barre de recherche seule, voir services/search.js).
// /services.html = page des services (étiquettes / cartes de service, fichier public/services.html).
app.get('/services', (req, res) => res.redirect(301, i18n.withHl('/services.html', i18n.getLang(req))));
// Sécurité — Google Safe Browsing « Téléchargements nuisibles » : les
// téléchargements de logiciels (APK Acting Studio, extension Tournely) ne sont
// plus distribués par le site. Les anciennes URL répondent 410 Gone pour que
// Google les retire de l'index.
const GONE_DOWNLOADS = [
  "/download/acting-android",
  "/download/tm-extension",
  "/api/sertourn/extension/download",
  "/api/tourn/extension/download",
  "/api/sertourn/extension/file",
  "/sertourn/extension",
  "/sertourn/download",
  "/sertourn/downloads",
];
// Tout le dossier de téléchargements (y compris /downloads/... resté sur le
// serveur après le retrait des fichiers) répond 410 Gone, jamais 404/200.
// Tout fichier de logiciel (APK, archive d'extension, exécutable...) répond
// aussi 410 Gone, même s'il restait sur le serveur dans un autre dossier.
const GONE_SOFTWARE_EXT =
  /\.(apk|aab|apks|xapk|zip|rar|7z|tar|tgz|gz|bz2|xz|crx|xpi|exe|msi|msp|dmg|pkg|deb|rpm|jar|bat|cmd|ps1|vbs|scr|com|dll|iso|img|bin|appimage)$/i;
app.use((req, res, next) => {
  let p = req.path || "/";
  try {
    p = decodeURIComponent(p);
  } catch {
    /* chemin invalide : on garde le chemin brut */
  }
  p = p.toLowerCase();
  if (
    p === "/download" ||
    p === "/downloads" ||
    p.startsWith("/download/") ||
    p.startsWith("/downloads/") ||
    GONE_SOFTWARE_EXT.test(p)
  ) {
    res.setHeader("X-Robots-Tag", "noindex, nofollow");
    return res.status(410).type("text/plain").send("Téléchargement retiré définitivement.");
  }
  next();
});
for (const p of GONE_DOWNLOADS) {
  app.get(p, (req, res) => {
    res.setHeader("X-Robots-Tag", "noindex, nofollow");
    res.status(410).type("text/plain").send("Téléchargement retiré définitivement.");
  });
}
// Pages publiques générées automatiquement : films publics Acting Studio,
// partenaires et récompenses Skypointy, pages légales par service + sitemap
// dynamique (/sitemap.xml = sitemap statique + pages auto).
const autoPages = require(require('path').join(ROOT_DIR, "services/autopages"));
autoPages.initAutoPages(app, {
  getActingProjects: () => actingDB.actingProjects || [],
  getSkp: () => skypointyDB,
  getEvents: () => {
    const list = [];
    for (const owner of (tournDB.matcherinoEvents || [])) {
      for (const ev of (owner.events || [])) list.push(Object.assign({}, ev, { ownerName: owner.matcherinoName || "SkyFactory" }));
    }
    return list;
  },
});
require(require('path').join(ROOT_DIR, "services/search")).initSearch(app, {
  getActingProjects: () => actingDB.actingProjects || [],
  getExtraDocs: () => autoPages.searchDocs(),
});
// Tournely et Patience Bot ne sont pas encore publics : leurs pages publiques
// redirigent vers la page « Bientôt disponible » (les accès équipe/login/dashboard
// restent fonctionnels).
app.get(
  ["/tournely", "/tournely/", "/tournely/index.html", "/tournely/payment.html"],
  (req, res) => res.redirect(302, i18n.withHl("/coming-soon.html?s=tournely", i18n.getLang(req)))
);
app.get(
  ["/patience", "/patience/", "/patience/index.html"],
  (req, res) => res.redirect(302, i18n.withHl("/coming-soon.html?s=patience", i18n.getLang(req)))
);
// Canonicalisation : une seule URL par page (évite les doublons dans Google).
// /acting → /acting/ · /acting/index.html → /acting/ · /index.html → /
app.use((req, res, next) => {
  if (req.method !== "GET" && req.method !== "HEAD") return next();
  const p = req.path;
  const to = (target) => i18n.withHl(target, i18n.getLang(req));
  if (p === "/index.html") return res.redirect(301, to("/"));
  if (p === "/mail" || p === "/skymail" || p === "/skymail/" || p === "/skymail/index.html") return res.redirect(301, to("/mail/"));
  // Ancienne URL Tournely (/sertourn/... avant le renommage) → /tournely/...
  if (p === "/sertourn" || p === "/sertourn/") return res.redirect(301, to("/tournely/"));
  if (p.startsWith("/sertourn/")) return res.redirect(301, to("/tournely" + p.slice("/sertourn".length)));
  for (const d of ["/acting", "/skybot", "/tournely", "/patience", "/skypointy"]) {
    if (p === d) return res.redirect(301, to(d + "/"));
    if (p === d + "/index.html") return res.redirect(301, to(d + "/"));
  }
  next();
});
// Anciennes affiches Acting (/acting/uploads/...) : si le fichier local existe
// encore, on le copie dans Turso avant de le servir (migration automatique).
// Si le disque a été effacé, l'image est relue depuis Turso.
app.get("/acting/uploads/:name", async (req, res, next) => {
  const name = String(req.params.name || "");
  if (!/^[a-zA-Z0-9._-]+$/.test(name) || name.includes("..")) return next();
  const ext = path.extname(name).toLowerCase();
  const mime = ACTING_POSTER_MIME_BY_EXT[ext];
  if (!mime) return next();
  const localPath = path.join(ROOT_DIR, "public", "acting", "uploads", name);
  try {
    if (fs.existsSync(localPath)) {
      if (tursoPostersAvailable()) {
        try {
          await saveActingPoster(ACTING_POSTER_LEGACY_PREFIX + name, fs.readFileSync(localPath), mime);
        } catch (e) {
          console.error("❌ Migration affiche vers Turso:", e.message);
        }
      }
      return next(); // express.static sert le fichier local
    }
    if (tursoPostersAvailable()) {
      const data = await readActingPoster(ACTING_POSTER_LEGACY_PREFIX + name);
      if (data && sendActingPoster(res, data)) return;
    }
  } catch (e) {
    console.error("❌ Lecture affiche:", e.message);
  }
  next();
});
// Pages HTML statiques servies via res.send pour appliquer la localisation.
app.use(i18n.staticHtml);
app.use(express.static("public"));
// Barre devmode : CSS/JS servis depuis devmode/public (chemin Windows-safe)
app.use(express.static(path.join(__dirname, "..", "public")));


// Skweby PW — Chromium/Playwright (routes /pw/* : état, onglets, navigation,
// captures, clics, DOM, CSS, JS, console, réseau). Aucun proxy : Chromium
// charge les sites directement. Facultatif : le serveur démarre sans Playwright
// (ex. conteneur SnapDeploy où seul --omit=dev est installé).
try {
  require(require('path').join(ROOT_DIR, "services/playwright/indexPwBrowser")).initPwBrowser(app);
} catch (err) {
  if (err.code !== "MODULE_NOT_FOUND" || !String(err.message).includes("playwright")) throw err;
  console.warn("[Server] Playwright désactivé : dépendance absente.");
  // Routes /pw/* de secours : l'interface Skweby Chromium reçoit un message
  // clair (JSON) au lieu d'une page 404, et n'affiche plus d'erreur serveur.
  app.use("/pw", (req, res) => {
    res.status(503).json({
      ok: false,
      unavailable: true,
      error: "Skweby Chromium n'est pas disponible sur ce serveur (Playwright n'est pas installé).",
    });
  });
}
// Logos — servis avec le bon Content-Type SVG (nommés .png pour compatibilité HTML)
app.get('/logo/:name(*)', (req, res) => {
  const name = decodeURIComponent(req.params.name);
  const logoPath = path.join(ROOT_DIR, 'logo', name);
  if (fs.existsSync(logoPath)) {
    res.setHeader('Content-Type', 'image/svg+xml');
    res.sendFile(path.resolve(logoPath));
  } else {
    res.status(404).end();
  }
});
console.log("[Server] 📁 Dossier statique : public/");

// Route de santé : réponse immédiate, sans base de données ni authentification.
// Sert aux pings des hébergeurs et aux vérifications de disponibilité.
app.get("/health", (req, res) => {
  res.type("text/plain").send("ok");
});
app.head("/health", (req, res) => res.status(200).end());

// PORT est fourni par la plupart des hébergeurs ; Bot-Hosting utilise SERVER_PORT.
// Certains postes ont un PORT=0 dans les variables système : on l'ignore.
function portValide(v) {
  const n = Number.parseInt(v, 10);
  return Number.isFinite(n) && n > 0 ? n : 0;
}
const PORT = process.env.DEVMODE_PORT || 3001;
// Toutes les bases JSON et fichiers d'état vivent dans data/.
const DATA_DIR = path.join(ROOT_DIR, "data");
if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
const DB_PATH = path.join(ROOT_DIR, "tools", "devmode", "server", "devdb.json");
const ACTING_DB_PATH = path.join(DATA_DIR, "acting-database.json");
const PERSISTENT_STORE_TABLE = "app_json_store";
// Table Turso dédiée à Acting : la clé « acting » de app_json_store restait
// périmée (utilisateurs/acteurs absents au chargement). Acting lit et écrit
// désormais sa propre table, restaurée en priorité au démarrage.
const ACTING_STORE_TABLE = "acting_store";
// Affiches Acting : images stockées dans Turso (le disque de l'hébergeur est
// effacé à chaque redémarrage). Table dédiée, créée automatiquement comme
// acting_store : storage_key / data (data URL base64) / updated_at.
const ACTING_POSTER_TABLE = "acting_posters";
const STORE_TABLES = new Set([PERSISTENT_STORE_TABLE, ACTING_STORE_TABLE]);
// Stockage persistant cloud : Turso (libsql) en priorité, sinon PostgreSQL (Replit),
// sinon null → base JSON locale (le serveur démarre quand même).
// Lecture directe du fichier .env : les variables ne sont pas encore injectées
// dans process.env à ce stade du chargement du module.
const envFileRaw = (() => { try { return fs.readFileSync(".env", "utf8"); } catch { return ""; } })();
const envFileGet = (k) => {
  if (process.env[k]) return process.env[k];
  const m = envFileRaw.match(new RegExp("^" + k + "=(.*)$", "m"));
  return m ? m[1].trim() : "";
};
const persistentPool =
  envFileGet("TURSO_DATABASE_URL") && envFileGet("TURSO_AUTH_TOKEN")
    ? createTursoPool(envFileGet("TURSO_DATABASE_URL"), envFileGet("TURSO_AUTH_TOKEN"), { extraTables: [ACTING_STORE_TABLE, ACTING_POSTER_TABLE] })
    : envFileGet("DATABASE_URL")
      ? new Pool({ connectionString: envFileGet("DATABASE_URL"), max: 5 })
      : null;
const STORE_LABEL = persistentPool && persistentPool.isTurso ? "Turso" : "PostgreSQL";
let persistenceReady = false;
let persistenceReadyPromise = null;
const persistentWriteQueues = new Map();

// ── Statistiques de synchronisation cloud (exposées sur /api/admin/turso) ──
// dernier sync par clé, nombre d'écritures, erreurs et latence.
const cloudSyncStats = {
  store: STORE_LABEL,
  startedAt: new Date().toISOString(),
  lastRestoreAt: null,
  restore: {}, // storageKey → { ok, mode: restored|imported, ms, at, error? }
  writes: {},  // storageKey → écritures tentées
  lastSync: {},// storageKey → ISO du dernier succès
  lastError: {},   // storageKey → { at, message }
  errorCount: {},  // storageKey → total erreurs
  lastLatencyMs: {}, // storageKey → dernière latence (ms)
  avgLatencyMs: {},  // storageKey → moyenne glissante (ms)
  pending: {},       // storageKey → écriture en vol
};

function recordCloudWriteStart(storageKey) {
  cloudSyncStats.pending[storageKey] = true;
  cloudSyncStats.writes[storageKey] = (cloudSyncStats.writes[storageKey] || 0) + 1;
}
function recordCloudWriteEnd(storageKey, ms, ok, errMsg) {
  cloudSyncStats.pending[storageKey] = false;
  cloudSyncStats.lastLatencyMs[storageKey] = ms;
  const prevAvg = cloudSyncStats.avgLatencyMs[storageKey];
  const n = cloudSyncStats.writes[storageKey] || 1;
  cloudSyncStats.avgLatencyMs[storageKey] = prevAvg == null ? ms : Math.round(prevAvg + (ms - prevAvg) / Math.min(n, 50));
  if (ok) {
    cloudSyncStats.lastSync[storageKey] = new Date().toISOString();
    delete cloudSyncStats.lastError[storageKey];
  } else {
    cloudSyncStats.errorCount[storageKey] = (cloudSyncStats.errorCount[storageKey] || 0) + 1;
    cloudSyncStats.lastError[storageKey] = { at: new Date().toISOString(), message: String(errMsg || "").slice(0, 300) };
  }
}

function schedulePersistentWrite(storageKey, getValue, table = PERSISTENT_STORE_TABLE) {
  const targetTable = STORE_TABLES.has(table) ? table : PERSISTENT_STORE_TABLE;
  if (!persistentPool || !persistenceReadyPromise) return;
  const previous = persistentWriteQueues.get(storageKey) || Promise.resolve();
  const next = previous
    .catch(() => {})
    .then(() => persistenceReadyPromise)
    .then(async () => {
      if (!persistenceReady) return;
      recordCloudWriteStart(storageKey);
      const t0 = Date.now();
      try {
        await persistentPool.query(
          `INSERT INTO ${targetTable} (storage_key, data, updated_at)
           VALUES ($1, $2::jsonb, NOW())
           ON CONFLICT (storage_key)
           DO UPDATE SET data = EXCLUDED.data, updated_at = NOW()`,
          [storageKey, JSON.stringify(getValue())],
        );
        recordCloudWriteEnd(storageKey, Date.now() - t0, true);
      } catch (e) {
        recordCloudWriteEnd(storageKey, Date.now() - t0, false, e.message);
        console.error(`❌ Erreur sauvegarde ${STORE_LABEL} (${storageKey}):`, e.message);
      }
    });
  persistentWriteQueues.set(storageKey, next);
}

// ── Affiches Acting : stockage persistant dans Turso ──
// Les images sont enregistrées en data URL base64 dans acting_posters et
// servies par /acting/poster/:id. Les anciennes affiches restées dans
// public/acting/uploads sont migrées vers Turso au premier accès.
const ACTING_POSTER_KEY_PREFIX = "poster:";
const ACTING_POSTER_LEGACY_PREFIX = "legacy:";
const ACTING_POSTER_MIME_BY_EXT = {
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".png": "image/png",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".avif": "image/avif",
};
function actingPosterExtFromMime(mime) {
  const m = String(mime || "").toLowerCase();
  if (m === "image/png") return ".png";
  if (m === "image/webp") return ".webp";
  if (m === "image/gif") return ".gif";
  if (m === "image/avif") return ".avif";
  return ".jpg";
}
function tursoPostersAvailable() {
  return !!(persistentPool && persistentPool.isTurso);
}
async function saveActingPoster(key, buffer, mime) {
  const dataUrl = `data:${mime};base64,${Buffer.from(buffer).toString("base64")}`;
  await persistentPool.query(
    `INSERT INTO ${ACTING_POSTER_TABLE} (storage_key, data, updated_at)
     VALUES ($1, $2::jsonb, NOW())
     ON CONFLICT (storage_key)
     DO UPDATE SET data = EXCLUDED.data, updated_at = NOW()`,
    [key, dataUrl],
  );
  return dataUrl;
}
async function readActingPoster(key) {
  const r = await persistentPool.query(
    `SELECT data FROM ${ACTING_POSTER_TABLE} WHERE storage_key = $1`,
    [key],
  );
  const d = r.rows[0] && r.rows[0].data;
  if (typeof d === "string" && /^data:image\//i.test(d)) return d;
  if (d && typeof d === "object" && typeof d.data === "string") return d.data;
  return null;
}
function sendActingPoster(res, dataUrl) {
  const m = /^data:(image\/[a-z0-9.+-]+);base64,([\s\S]+)$/i.exec(String(dataUrl || ""));
  if (!m) return false;
  const buf = Buffer.from(m[2], "base64");
  if (!buf.length) return false;
  res.setHeader("Content-Type", m[1]);
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Cache-Control", "public, max-age=31536000, immutable");
  res.send(buf);
  return true;
}
async function deleteActingPosterByUrl(url) {
  if (!tursoPostersAvailable()) return;
  const s = String(url || "");
  let key = "";
  let m = /^\/acting\/poster\/([a-zA-Z0-9-]{8,80})$/i.exec(s);
  if (m) key = ACTING_POSTER_KEY_PREFIX + m[1];
  if (!key) {
    m = /^\/acting\/uploads\/([a-zA-Z0-9._-]+)$/i.exec(s);
    if (m) key = ACTING_POSTER_LEGACY_PREFIX + m[1];
  }
  if (!key) return;
  try {
    await persistentPool.query(`DELETE FROM ${ACTING_POSTER_TABLE} WHERE storage_key = $1`, [key]);
  } catch (e) {
    console.error("❌ Suppression affiche Turso:", e.message);
  }
}

async function initializePersistentStorage() {
  if (!persistentPool) {
    throw new Error("DATABASE_URL / TURSO_DATABASE_URL manquant : la base persistante cloud n'est pas configurée");
  }

  const stores = [
    { key: "main", get: () => db, apply: (value) => Object.assign(db, value || {}) },
    { key: "acting", table: ACTING_STORE_TABLE, get: () => actingDB, apply: (value) => Object.assign(actingDB, value || {}) },
    { key: "tournament", get: () => tournDB, apply: (value) => Object.assign(tournDB, value || {}) },
    { key: "skypointy", get: () => skypointyDB, apply: (value) => Object.assign(skypointyDB, value || {}) },
    { key: "mail", get: () => mailDbHandle.current || {}, apply: (value) => {
      if (mailDbHandle.current) Object.assign(mailDbHandle.current, value || {});
      else mailDbHandle.pendingRestore = value || null; // initSkyMail n'a pas encore chargé la base
    } },
  ];

  try {
    cloudSyncStats.lastRestoreAt = new Date().toISOString();
    for (const store of stores) {
      const t0 = Date.now();
      const storeTable = store.table || PERSISTENT_STORE_TABLE;
      const result = await persistentPool.query(
        `SELECT data FROM ${storeTable} WHERE storage_key = $1`,
        [store.key],
      );
      if (result.rows.length > 0) {
        store.apply(result.rows[0].data);
        console.log(`✅ ${STORE_LABEL} : base ${store.key} restaurée (${storeTable})`);
        cloudSyncStats.restore[store.key] = { ok: true, mode: "restored", ms: Date.now() - t0, at: new Date().toISOString() };
        cloudSyncStats.lastSync[store.key] = new Date().toISOString();
      } else {
        await persistentPool.query(
          `INSERT INTO ${storeTable} (storage_key, data, updated_at)
           VALUES ($1, $2::jsonb, NOW())
           ON CONFLICT (storage_key) DO NOTHING`,
          [store.key, JSON.stringify(store.get())],
        );
        console.log(`✅ ${STORE_LABEL} : base ${store.key} importée depuis le fichier existant (${storeTable})`);
        cloudSyncStats.restore[store.key] = { ok: true, mode: "imported", ms: Date.now() - t0, at: new Date().toISOString() };
      }
    }
    persistenceReady = true;
    console.log(`✅ Stockage persistant cloud actif (${STORE_LABEL})`);
  } catch (e) {
    persistenceReady = false;
    for (const store of stores) {
      cloudSyncStats.restore[store.key] = { ok: false, at: new Date().toISOString(), error: e.message };
    }
    throw new Error(`Initialisation ${STORE_LABEL} impossible : ${e.message}`);
  }
}

const USERS_DIR = path.join(ROOT_DIR, "users");

if (!fs.existsSync(USERS_DIR)) fs.mkdirSync(USERS_DIR);

// ══════════════════════════════════════════════════════
//  LOGS (interceptés avant tout pour l'endpoint /api/logs)
// ══════════════════════════════════════════════════════
const serverLogs = [];
const _log = console.log.bind(console);
const _error = console.error.bind(console);
const _warn = console.warn.bind(console);
console.log = (...a) => {
  const m = a.join(" ");
  serverLogs.push({ ts: Date.now(), level: "info", msg: m });
  if (serverLogs.length > 600) serverLogs.shift();
  _log(...a);
};
console.error = (...a) => {
  const m = a.join(" ");
  serverLogs.push({ ts: Date.now(), level: "error", msg: m });
  if (serverLogs.length > 600) serverLogs.shift();
  _error(...a);
};
console.warn = (...a) => {
  const m = a.join(" ");
  serverLogs.push({ ts: Date.now(), level: "warn", msg: m });
  if (serverLogs.length > 600) serverLogs.shift();
  _warn(...a);
};

// ══════════════════════════════════════════════════════
//  BASE DE DONNÉES
// ══════════════════════════════════════════════════════
let db = {
  feedback: [],
  users: [],
  requests: [],
  appeals: [],
  adminMessages: [],
  supportTickets: [],
  activityLog: [],
  botGlobalSettings: {},
  permissions: {},
  rolesConfig: {},
  servicesConfig: {},
  systemCodes: {},
  adminLogs: [],
  builderThemes: {},
  serviceRequests: [],
  staffRequests: [],
};

function loadDB() {
  try {
    const raw = fs.readFileSync(DB_PATH, "utf8");
    const parsed = JSON.parse(raw || "{}");
    db.users = Array.isArray(parsed.users) ? parsed.users : [];
    db.requests = Array.isArray(parsed.requests) ? parsed.requests : [];
    db.appeals = Array.isArray(parsed.appeals) ? parsed.appeals : [];
    db.adminMessages = Array.isArray(parsed.adminMessages)
      ? parsed.adminMessages
      : [];
    db.supportTickets = Array.isArray(parsed.supportTickets)
      ? parsed.supportTickets
      : [];
    db.activityLog = Array.isArray(parsed.activityLog)
      ? parsed.activityLog
      : [];
    db.adminLogs = Array.isArray(parsed.adminLogs) ? parsed.adminLogs : [];
    db.serviceRequests = Array.isArray(parsed.serviceRequests)
      ? parsed.serviceRequests
      : [];
    db.staffRequests = Array.isArray(parsed.staffRequests)
      ? parsed.staffRequests
      : [];
    db.feedback = Array.isArray(parsed.feedback) ? parsed.feedback : [];
    db.botGlobalSettings =
      parsed.botGlobalSettings instanceof Object &&
      !Array.isArray(parsed.botGlobalSettings)
        ? parsed.botGlobalSettings
        : {};
    db.permissions =
      parsed.permissions instanceof Object && !Array.isArray(parsed.permissions)
        ? parsed.permissions
        : {};
    db.rolesConfig =
      parsed.rolesConfig instanceof Object && !Array.isArray(parsed.rolesConfig)
        ? parsed.rolesConfig
        : {};
    db.servicesConfig =
      parsed.servicesConfig instanceof Object &&
      !Array.isArray(parsed.servicesConfig)
        ? parsed.servicesConfig
        : {};
    db.systemCodes =
      parsed.systemCodes instanceof Object && !Array.isArray(parsed.systemCodes)
        ? parsed.systemCodes
        : {};
    db.builderThemes =
      parsed.builderThemes instanceof Object &&
      !Array.isArray(parsed.builderThemes)
        ? parsed.builderThemes
        : {};
    console.log(
      `✅ DB chargée : ${db.users.length} users, ${db.requests.length} requêtes, ${db.activityLog.length} activités`,
    );
  } catch {
    db = {
      users: [],
      requests: [],
      appeals: [],
      adminMessages: [],
      supportTickets: [],
      activityLog: [],
      adminLogs: [],
      botGlobalSettings: {},
      permissions: {},
      rolesConfig: {},
      servicesConfig: {},
      systemCodes: {},
      builderThemes: {},
      serviceRequests: [],
      staffRequests: [],
      feedback: [],
    };
    saveDB();
  }
}

// Pause : lit son réglage dans la base principale (db.pause) et le réécrit avec saveDB.
// Après restauration Turso, la valeur du cloud reprend la main (voir services/pause.js).
sitePause.init({ getDb: () => db, saveDb: () => saveDB() });

function saveDB() {
  try {
    fs.writeFileSync(DB_PATH, JSON.stringify(db, null, 2));
    schedulePersistentWrite("main", () => db);
  } catch (e) {
    console.error("❌ Erreur écriture DB:", e.message);
  }
}

// ══════════════════════════════════════════════════════
//  ACTING DATABASE SÉPARÉE
// ══════════════════════════════════════════════════════
let actingDB = {
  actingUsers: [],
  actingProjects: [],
  actingScripts: [],
  actingCharacters: [],
  actingActors: [],
  actingPaypalConfig: { paypalMe: "", email: "" },
  actingPointPurchaseRequests: [],
  actingVotes: [],
  actingAppointments: [],
  actingRegCodes: [],
  actingApplications: [],
  actingDirectorRequests: [],
  actingNotifications: [],
  actingFeedback: [],
  actingAuditLog: [],
};

function loadActingDB() {
  try {
    if (!fs.existsSync(ACTING_DB_PATH)) {
      saveActingDB();
      return;
    }
    const raw = fs.readFileSync(ACTING_DB_PATH, "utf8");
    const parsed = JSON.parse(raw || "{}");
    actingDB.actingUsers = Array.isArray(parsed.actingUsers) ? parsed.actingUsers : [];
    actingDB.actingProjects = Array.isArray(parsed.actingProjects) ? parsed.actingProjects : [];
    actingDB.actingScripts = Array.isArray(parsed.actingScripts) ? parsed.actingScripts : [];
    actingDB.actingCharacters = Array.isArray(parsed.actingCharacters) ? parsed.actingCharacters : [];
    actingDB.actingActors = Array.isArray(parsed.actingActors) ? parsed.actingActors : [];
    actingDB.actingPaypalConfig = (parsed.actingPaypalConfig && typeof parsed.actingPaypalConfig === "object") ? parsed.actingPaypalConfig : { paypalMe: "", email: "" };
    actingDB.actingPointPurchaseRequests = Array.isArray(parsed.actingPointPurchaseRequests) ? parsed.actingPointPurchaseRequests : [];
    actingDB.actingVotes = Array.isArray(parsed.actingVotes) ? parsed.actingVotes : [];
    actingDB.actingAppointments = Array.isArray(parsed.actingAppointments) ? parsed.actingAppointments : [];
    actingDB.actingRegCodes = Array.isArray(parsed.actingRegCodes) ? parsed.actingRegCodes : [];
    actingDB.actingApplications = Array.isArray(parsed.actingApplications) ? parsed.actingApplications : [];
    actingDB.actingDirectorRequests = Array.isArray(parsed.actingDirectorRequests) ? parsed.actingDirectorRequests : [];
    actingDB.actingNotifications = Array.isArray(parsed.actingNotifications) ? parsed.actingNotifications : [];
    actingDB.actingFeedback = Array.isArray(parsed.actingFeedback) ? parsed.actingFeedback : [];
    actingDB.actingAuditLog = Array.isArray(parsed.actingAuditLog) ? parsed.actingAuditLog : [];
    console.log(`✅ ActingDB chargée : ${actingDB.actingUsers.length} actingUsers, ${actingDB.actingProjects.length} projets`);
  } catch (e) {
    console.error("❌ Erreur chargement ActingDB:", e.message);
    saveActingDB();
  }
}

/** Push une notification vers un ou plusieurs utilisateurs acting */
function pushActingNotification(userIds, title, body, type = "info") {
  if (!Array.isArray(actingDB.actingNotifications)) actingDB.actingNotifications = [];
  const ids = Array.isArray(userIds) ? userIds : [userIds];
  for (const uid of ids) {
    actingDB.actingNotifications.push({
      id: uuidv4(), userId: uid, title, body, type, read: false, createdAt: Date.now()
    });
  }
  // Garder max 200 notifications par utilisateur
  const seen = {};
  actingDB.actingNotifications = actingDB.actingNotifications.filter(n => {
    seen[n.userId] = (seen[n.userId] || 0) + 1;
    return seen[n.userId] <= 200;
  });
}

function saveActingDB() {
  try {
    fs.writeFileSync(ACTING_DB_PATH, JSON.stringify(actingDB, null, 2));
    schedulePersistentWrite("acting", () => actingDB, ACTING_STORE_TABLE);
  } catch (e) {
    console.error("❌ Erreur écriture ActingDB:", e.message);
  }
}

// ══════════════════════════════════════════════════════
//  TOURNAMENT MANAGER (Matcherino Extension) DB
// ══════════════════════════════════════════════════════
const TOURN_DB_PATH = path.join(DATA_DIR, "tourn-database.json");
let tournDB = { users: [], requests: [], tournaments: [], actionLogs: [], settings: {}, matcherinoEvents: [], tournamentRequests: [], discordRequests: [], discordServers: [], tournamentSettings: [], bracketEvents: [], discordMessages: [], payments: [], acceptedUsers: [], tickets: [], announcements: [] };

function loadTournDB() {
  try {
    if (fs.existsSync(TOURN_DB_PATH)) {
      const parsed = JSON.parse(fs.readFileSync(TOURN_DB_PATH, "utf8"));
      tournDB.users = Array.isArray(parsed.users) ? parsed.users : [];
      tournDB.requests = Array.isArray(parsed.requests) ? parsed.requests : [];
      tournDB.tournaments = Array.isArray(parsed.tournaments) ? parsed.tournaments : [];
      tournDB.actionLogs = Array.isArray(parsed.actionLogs) ? parsed.actionLogs : [];
      tournDB.settings = parsed.settings instanceof Object && !Array.isArray(parsed.settings) ? parsed.settings : {};
      tournDB.matcherinoEvents = Array.isArray(parsed.matcherinoEvents) ? parsed.matcherinoEvents : [];
      tournDB.tournamentRequests = Array.isArray(parsed.tournamentRequests) ? parsed.tournamentRequests : [];
      // Étape 16 : structures Discord (demandes de connexion du bot + serveurs connectés) + paramètres des tournois autorisés (panel organisateur)
      tournDB.discordRequests = Array.isArray(parsed.discordRequests) ? parsed.discordRequests : [];
      tournDB.discordServers = Array.isArray(parsed.discordServers) ? parsed.discordServers : [];
      tournDB.tournamentSettings = Array.isArray(parsed.tournamentSettings) ? parsed.tournamentSettings : [];
      // Flux de messages du panel : événements bracket (readEvent) + messages Discord (bot)
      tournDB.bracketEvents = Array.isArray(parsed.bracketEvents) ? parsed.bracketEvents : [];
      tournDB.discordMessages = Array.isArray(parsed.discordMessages) ? parsed.discordMessages : [];
      // Achats (IA / Néon) + utilisateurs acceptés — ABSOLUMENT persistés entre les redémarrages
      tournDB.payments = Array.isArray(parsed.payments) ? parsed.payments : [];
      tournDB.acceptedUsers = Array.isArray(parsed.acceptedUsers) ? parsed.acceptedUsers : [];
      // Tickets du panel (catégories + langues) + annonces (Communication) — cahier des charges panel organisateur
      tournDB.tickets = Array.isArray(parsed.tickets) ? parsed.tickets : [];
      tournDB.announcements = Array.isArray(parsed.announcements) ? parsed.announcements : [];
      // Migration overview v4 : goal stocké en CENTIMES par l'ancien readEvent (150 = $1.50) → dollars.
      // sponsorsCount : ancien code lisait users/sponsors (compteur GLOBAL identique pour tous les
      // événements — faux) → 0 (donorCount réel). On corrige à chaque chargement.
      (tournDB.matcherinoEvents || []).forEach(x => {
        (x.events || []).forEach(e => {
          if (typeof e.goal === "number" && e.goal > 0 && e.goal >= 100) e.goal = Math.round((e.goal / 100) * 100) / 100;
          if (typeof e.sponsorsCount === "number" && e.sponsorsCount > 0 && e.sponsorsCount >= 100) e.sponsorsCount = 0;
        });
      });
      // Migration tickets : messages initial (contenu jamais coupé) + marqueur de lecture 🔔
      (tournDB.tickets || []).forEach(t => {
        if (!Array.isArray(t.messages)) t.messages = [];
        if (!t.messages.length && t.message) {
          t.messages.push({ id: uuidv4(), by: t.userName || "", role: "organisateur", text: t.message, at: t.createdAt || Date.now() });
        }
        if (typeof t.unread !== "boolean") t.unread = !t.lastReadAt; // créé avant le système → nouveau
      });
      // Étape 37 : tier organisateur 0-4 (fonctionnalités extension/panel — indépendant du rôle). Migration : défaut 0.
      // Étape 26-27 : comptes Matcherino associés au compte Tournely (identité vérifiée côté serveur).
      let migrated = false;
      tournDB.users.forEach(u => {
        if (typeof u.tier !== "number") { u.tier = 0; migrated = true; }
        if (!Array.isArray(u.matcherinoAccounts)) { u.matcherinoAccounts = []; migrated = true; }
      });
      if (migrated) saveTournDB();
      console.log(`✅ TournDB chargée : ${tournDB.users.length} users, ${tournDB.requests.length} demandes`);
    } else {
      saveTournDB();
    }
  } catch (e) {
    console.error("❌ Erreur chargement TournDB:", e.message);
    saveTournDB();
  }
}
function saveTournDB() {
  try {
    fs.writeFileSync(TOURN_DB_PATH, JSON.stringify(tournDB, null, 2));
    schedulePersistentWrite("tournament", () => tournDB);
  }
  catch (e) { console.error("❌ Erreur écriture TournDB:", e.message); }
}
function tournLog(action, target, by, details) {
  tournDB.actionLogs.unshift({ id: uuidv4(), action, target, by, details: details || "", at: Date.now() });
  if (tournDB.actionLogs.length > 500) tournDB.actionLogs = tournDB.actionLogs.slice(0, 500);
  saveTournDB();
}
loadTournDB();
// Compte admin Tournely par défaut
(function ensureTournAdmin(){
  const email = "skycatgaming.espore74@gmail.com";
  if(!tournDB.users.find(u => u.email.toLowerCase() === email)){
    tournDB.users.push({ id: uuidv4(), name: "SkyCat Gaming", email, password: "Majoly.7473", role: "admin", discord: "", phone: "", banned: false, bannedReason: "", matcherinoId: "", token: null, lastLogin: null, createdAt: Date.now() });
    saveTournDB();
    console.log("✅ TournDB: compte admin skycatgaming créé");
  }
})();

// ══════════════════════════════════════════════════════
//  T010 — STRUCTURE DOSSIER UTILISATEUR
// ══════════════════════════════════════════════════════

const SERVICES_LIST = ["skybot", "patiencenaw", "sertourn", "acting", "skymail"];

function getUserDir(userId) {
  return path.join(USERS_DIR, userId);
}

function ensureUserFolders(userId, services = []) {
  const userDir = getUserDir(userId);
  const subDirs = [
    userDir,
    path.join(userDir, "images"),
    path.join(userDir, "database"),
    path.join(userDir, "env"),
  ];
  subDirs.forEach((d) => {
    if (!fs.existsSync(d)) fs.mkdirSync(d, { recursive: true });
  });
  SERVICES_LIST.forEach((svc) => {
    const envPath = path.join(userDir, "env", `${svc}.env`);
    if (!fs.existsSync(envPath)) {
      const defaults =
        svc === "skybot"
          ? "BOT_TOKEN=\nGUILD_ID=\nPREFIX=!\n"
          : svc === "patiencenaw"
            ? "DISCORD_TOKEN=\nTWITCH_TOKEN=\nTIKTOK_USERNAME=\nYOUTUBE_CHANNEL=\n"
            : "BOT_TOKEN=\nGUILD_ID=\nAPI_SECRET=\n";
      fs.writeFileSync(envPath, defaults);
    }
  });
}

function saveUserFile(user) {
  try {
    ensureUserFolders(user.id);
    const p = path.join(getUserDir(user.id), "profile.json");
    fs.writeFileSync(p, JSON.stringify(user, null, 2));
  } catch (e) {
    console.error("❌ Erreur fichier user:", e.message);
  }
}

function deleteUserFile(userId) {
  try {
    const userDir = getUserDir(userId);
    if (fs.existsSync(userDir))
      fs.rmSync(userDir, { recursive: true, force: true });
    const oldFlat = path.join(USERS_DIR, `${userId}.json`);
    if (fs.existsSync(oldFlat)) fs.unlinkSync(oldFlat);
  } catch {}
}

// ── Comptes bannis : suppression définitive de la base ──
// Un compte banni ne doit plus exister dans la DB. Avant suppression, on conserve
// une trace HORS base (banned-archive.json) pour investigation — sans le mot de passe.
const BANNED_ARCHIVE_PATH = path.join(ROOT_DIR, "tools", "devmode", "server", "banned-archive.json");
// Rempli plus bas par initSkypointy() : permet de purger l'état Skypointy d'un compte supprimé.
let skypointyApi = null;
function archiveRemovedAccount(user) {
  try {
    let arr = [];
    if (fs.existsSync(BANNED_ARCHIVE_PATH)) {
      const parsed = JSON.parse(fs.readFileSync(BANNED_ARCHIVE_PATH, "utf8") || "[]");
      if (Array.isArray(parsed)) arr = parsed;
    }
    const copy = { ...user };
    delete copy.password;
    arr.push({
      archivedAt: new Date().toISOString(),
      reason: user.banReason || "",
      user: copy,
    });
    fs.writeFileSync(BANNED_ARCHIVE_PATH, JSON.stringify(arr, null, 2));
  } catch (e) {
    console.warn("[ban] archive impossible:", e.message);
  }
}

// Supprime un compte de la base : sessions, historique d'activité et dossier.
function removeAccount(userId) {
  const u = (db.users || []).find((x) => x.id === userId) || null;
  if (!u) return null;
  archiveRemovedAccount(u);
  invalidateUserSessions(userId);
  db.users = db.users.filter((x) => x.id !== userId);
  db.activityLog = (db.activityLog || []).filter((e) => e.userId !== userId);
  deleteUserFile(userId);
  saveDB();
  try { if (skypointyApi) skypointyApi.purgeUser(userId); } catch (e) { /* nettoyage non bloquant */ }
  return u;
}

function migrateUserFiles() {
  let migrated = 0;
  db.users.forEach((user) => {
    const oldFlat = path.join(USERS_DIR, `${user.id}.json`);
    const userDir = getUserDir(user.id);
    const profileFile = path.join(userDir, "profile.json");
    if (fs.existsSync(oldFlat) && !fs.existsSync(profileFile)) {
      ensureUserFolders(user.id);
      fs.copyFileSync(oldFlat, profileFile);
      fs.unlinkSync(oldFlat);
      migrated++;
      console.log(
        `[Migration T010] ✅ ${user.name} → dossier users/${user.id}/`,
      );
    } else {
      ensureUserFolders(user.id);
    }
  });
  if (migrated > 0)
    console.log(
      `[Migration T010] ${migrated} utilisateur(s) migré(s) vers la nouvelle structure.`,
    );
  else console.log("[Migration T010] ✅ Structure utilisateurs vérifiée.");
}

// ── Historique d'activité ──
const ACTIVITY_ICONS = {
  login: "🔐",
  logout: "🚪",
  banned: "⛔",
  unbanned: "✅",
  role_changed: "🛡️",
  profile_edited: "✏️",
  account_created: "🎉",
  appeal_submitted: "📨",
  appeal_accepted: "✅",
  appeal_rejected: "❌",
  message_received: "📣",
  support_sent: "💬",
  support_replied: "💬",
  password_changed: "🔑",
};

function logActivity(
  userId,
  action,
  details,
  performedById = "system",
  performedByName = "Système",
) {
  const entry = {
    id: uuidv4(),
    userId,
    action,
    details,
    icon: ACTIVITY_ICONS[action] || "📋",
    performedById,
    performedByName,
    ts: Date.now(),
  };
  db.activityLog.unshift(entry); // plus récent en premier
  if (db.activityLog.length > 2000) db.activityLog.pop();
  saveDB();
  appendLogFile(entry); // écriture fichier
}

// Journal de sécurité (audit) — conservé dans la base principale (synchro Turso).
// Utilisé notamment pour auditer chaque connexion SANS code (bypass potentiel).
function logSecurityEvent(entry) {
  if (!db.securityLog || !Array.isArray(db.securityLog)) db.securityLog = [];
  db.securityLog.push(Object.assign({ ts: Date.now(), id: uuidv4() }, entry));
  if (db.securityLog.length > 2000) db.securityLog.splice(0, db.securityLog.length - 2000);
  saveDB();
}

loadDB();
loadActingDB();
// Skypointy — base dédiée partagée avec le store persistant Replit (clé "skypointy").
// L'objet est rempli par initSkypointy() (fichier local), puis restauré depuis Postgres.
let skypointyDB = {};
// SkyMail — base dédiée (services/skymail/mail-database.json), persistée en cloud (clé "mail").
// `current` est rempli quand initSkyMail charge sa base ; `pendingRestore` garde les données
// cloud restaurées au boot pour les appliquer dès que la base existe.
const mailDbHandle = { current: null, pendingRestore: null };
persistenceReadyPromise = Promise.resolve(/* DEVMODE : stockage cloud désactivé */).catch((e) => {
  // Sans base cloud (ex: exécution locale sans secrets), on démarre quand même avec la base JSON locale.
  console.warn("⚠️ Stockage cloud non configuré — démarrage avec la base JSON locale :", e.message);
});

// ── Migration : actorId pour tous les utilisateurs sans actorId ──
(function migrateActorIds() {
  let changed = false;
  for (const u of actingDB.actingUsers) {
    if (!u.actorId) {
      let base = (u.name || "user").toLowerCase()
        .normalize("NFD").replace(/[\u0300-\u036f]/g, "")
        .replace(/[^a-z0-9]/g, "_").replace(/_+/g, "_").replace(/^_+|_+$/g, "")
        .substring(0, 20);
      if (!base || base.length < 2) base = "user";
      let candidate = base, i = 1;
      while (actingDB.actingUsers.find(x => x !== u && x.actorId === candidate)) {
        candidate = base + "_" + i++; }
      u.actorId = candidate;
      changed = true;
    }
  }
  if (changed) saveActingDB();
})();

// ── Auto GitPush au démarrage ──
(function startGitPush() {
  const { GITHUB_USER, GITHUB_TOKEN } = process.env;
  if (GITHUB_USER && GITHUB_TOKEN) {
    const { spawn } = require("child_process");
    const gp = spawn("node", ["scripts/gitpush.js"], { stdio: "inherit" });
    gp.on("error", (e) => console.warn("[GitPush] ⚠️ Erreur:", e.message));
    gp.on("exit", (code) => { if (code !== 0) console.warn("[GitPush] process terminé (code", code + ")"); });
    console.log("[GitPush] ✅ Backup automatique démarré (toutes les 5 min)");
  } else {
    console.warn("[GitPush] ⚠️ GITHUB_USER/GITHUB_TOKEN manquants — backup désactivé");
  }
})();

// T010 — Migration + vérification structure dossiers utilisateurs
migrateUserFiles();

// ══════════════════════════════════════════════════════
//  SESSIONS EN MÉMOIRE  token → { userId, role }
// ══════════════════════════════════════════════════════
const sessions = new Map(); // token → session
const userSessions = new Map(); // userId → Set<token>

function createSession(userId, role, meta) {
  const token = uuidv4();
  sessions.set(token, {
    userId,
    role,
    createdAt: Date.now(),
    sid: uuidv4().slice(0, 8), // identifiant public (liste des sessions) — jamais le token
    ip: (meta && meta.ip) || null,
    ua: (meta && meta.ua) || null,
    service: (meta && meta.service) || null,
  });
  if (!userSessions.has(userId)) userSessions.set(userId, new Set());
  userSessions.get(userId).add(token);
  setTimeout(() => {
    sessions.delete(token);
    userSessions.get(userId)?.delete(token);
  }, 86400000);
  return token;
}

function revokeSessionBySid(userId, sid) {
  for (const [token, s] of sessions) {
    if (s.userId === userId && s.sid === sid) {
      sessions.delete(token);
      userSessions.get(userId)?.delete(token);
      return true;
    }
  }
  return false;
}

function listUserSessions(userId, currentToken) {
  const out = [];
  const tokens = userSessions.get(userId);
  if (tokens) {
    for (const token of tokens) {
      const s = sessions.get(token);
      if (!s) continue;
      out.push({
        sid: s.sid,
        createdAt: s.createdAt,
        ip: s.ip,
        ua: s.ua,
        service: s.service,
        current: token === currentToken,
      });
    }
  }
  return out.sort((a, b) => b.createdAt - a.createdAt);
}

function getToken(req) {
  const auth = req.headers.authorization || "";
  return auth.startsWith("Bearer ") ? auth.slice(7) : req.query.token || null;
}

function getSession(req) {
  const token = getToken(req);
  return token ? sessions.get(token) : null;
}

// Pause du site : un super admin connecté garde l'accès pendant la pause
// (le reste du public voit la page de pause ou débloque avec le code).
sitePause.setAdminCheck((req) => {
  const sess = getSession(req);
  if (!sess) return false;
  const u = db.users.find((x) => x.id === sess.userId);
  return !!u && SUPERADMIN_ROLES.includes(u.role);
});

// Invalider TOUTES les sessions d'un utilisateur (ban, etc.)
function invalidateUserSessions(userId) {
  const tokens = userSessions.get(userId);
  if (tokens) {
    tokens.forEach((t) => sessions.delete(t));
    userSessions.delete(userId);
  }
}

// codes de vérification userId → { code, expiresAt }
const verifyCodes = new Map();

// ══════════════════════════════════════════════════════
//  VÉRIFICATION PAR CODE À LA CONNEXION (2e étape email)
//  • Désactivée par défaut sur les comptes « user » (connexion directe)
//  • Exigée par défaut sur les rôles privilégiés (admin / superadmin / builder)
//  • Chacun peut l'activer/désactiver sur son propre compte ; les admins
//    (et super admins) peuvent la modifier sur les autres comptes.
//  • Politique par service : off / auto / forced
//      off    → jamais de code sur ce service
//      auto   → selon le compte (défaut)
//      forced → code exigé pour tout le monde sur ce service
// ══════════════════════════════════════════════════════
const PRIVILEGED_CODE_ROLES = roles.PRIVILEGED_CODE_ROLES;
const VERIFY_POLICY_KEYS = ["portal", "patience", "skybot", "sertourn"];
const VERIFY_POLICY_VALUES = ["off", "auto", "forced"];

// ── MODE DÉVELOPPEMENT (data/devmode.json) ──
// Fichier data/devmode.json : { "devmode": "yes" } → le code de vérification est renvoyé
// dans la réponse de login (devCode) et affiché sur la page, même si l'email n'est
// pas délivrable. { "devmode": "no" } → code par email uniquement.
const DEV_MODE_FILE = path.join(ROOT_DIR, "tools", "devmode", "server", "devmode.json");
function isDevMode() {
  try {
    const j = JSON.parse(fs.readFileSync(DEV_MODE_FILE, "utf8"));
    const v = String(j && j.devmode != null ? j.devmode : (j.devMode || "")).trim().toLowerCase();
    return v === "yes" || v === "true" || v === "1" || v === "on";
  } catch (e) {
    return false;
  }
}

function userRequiresCode(u) {
  // « Skip verification » = bypass ABSOLU : priorité sur requireCode et sur la politique.
  if (u && u.skipVerification === true) return false;
  if (u && u.requireCode === true) return true;
  if (u && u.requireCode === false) return false;
  return PRIVILEGED_CODE_ROLES.includes((u && u.role) || "user");
}

function getVerifyPolicyAll() {
  const p = (db.settings && db.settings.verifyPolicy) || {};
  const out = {};
  for (const k of VERIFY_POLICY_KEYS) {
    out[k] = VERIFY_POLICY_VALUES.includes(p[k]) ? p[k] : "auto";
  }
  return out;
}

function getVerifyPolicy(svc) {
  return getVerifyPolicyAll()[svc] || "auto";
}

// Détermine le service depuis lequel la connexion est faite (header X-Service
// si présent, sinon le Referer — /patience/… et /skybot/…, défaut : portail).
function loginService(req) {
  const hdr = String(req.headers["x-service"] || "").toLowerCase();
  if (VERIFY_POLICY_KEYS.includes(hdr)) return hdr;
  const ref = String(req.headers.referer || req.headers.referrer || "").toLowerCase();
  if (ref.includes("/patience/")) return "patience";
  if (ref.includes("/skybot/")) return "skybot";
  return "portal";
}

function loginNeedsCode(user, svc) {
  // « Skip verification » actif → aucun code, sur TOUS les services avec /login
  // (y compris quand la politique du service est « forced »).
  if (user && user.skipVerification === true) return false;
  const pol = getVerifyPolicy(svc);
  if (pol === "off") return false;
  if (pol === "forced") return true;
  return userRequiresCode(user);
}

// ══════════════════════════════════════════════════════
//  ANTI-ROBOT : captcha à usage unique + rate limiting IP
//  (mesures de sécurité des formulaires d'inscription)
// ══════════════════════════════════════════════════════
const captchaChallenges = new Map(); // nonce → { answer, expiresAt }

function makeCaptcha() {
  let a = Math.floor(2 + Math.random() * 8);
  let b = Math.floor(1 + Math.random() * 9);
  if (a < b) { const t = a; a = b; b = t; } // garantit a ≥ b pour la soustraction
  const ops = [["+", a + b], ["−", a - b], ["×", a * b]];
  const pick = ops[Math.floor(Math.random() * ops.length)];
  const nonce = uuidv4();
  captchaChallenges.set(nonce, { answer: String(pick[1]), expiresAt: Date.now() + 5 * 60 * 1000 });
  return { question: `Combien font ${a} ${pick[0]} ${b} ?`, nonce };
}

function checkCaptcha(nonce, answer) {
  const c = captchaChallenges.get(nonce);
  if (!c) return false;
  captchaChallenges.delete(nonce); // usage unique
  if (Date.now() > c.expiresAt) return false;
  return String(c.answer) === String(answer == null ? "" : answer).trim();
}

setInterval(() => {
  const now = Date.now();
  for (const [k, v] of captchaChallenges) if (v.expiresAt < now) captchaChallenges.delete(k);
}, 5 * 60 * 1000).unref();

// Rate limiting simple par IP (clé, max requêtes, fenêtre ms)
const rateHits = new Map();
function rateLimit(key, max, windowMs) {
  const now = Date.now();
  const e = rateHits.get(key);
  if (!e || e.resetAt < now) {
    rateHits.set(key, { count: 1, resetAt: now + windowMs });
    return true;
  }
  if (e.count >= max) return false;
  e.count++;
  return true;
}
function clientIp(req) {
  const fwd = String(req.headers["x-forwarded-for"] || "");
  return (fwd.split(",")[0] || "").trim() || req.ip || "unknown";
}

// ══════════════════════════════════════════════════════
//  EMAIL
// ══════════════════════════════════════════════════════
const GMAIL_USER = process.env.GMAIL_USER || "interwinogame@gmail.com";
const GMAIL_PASS = process.env.GMAIL_PASS || "";
const SERVER_SECRET =
  process.env.SERVER_SECRET || "tournadmin-super-secret-2025";
const SERVER_URL =
  process.env.SERVER_URL || `http://localhost:${PORT}`;

// ── Logs fichiers ──
const LOGS_DIR = "logs";
if (!fs.existsSync(LOGS_DIR)) fs.mkdirSync(LOGS_DIR, { recursive: true });

function detectLogService(action) {
  if (!action) return "system";
  if (["login","logout","register","password_changed","ban","unban"].includes(action)) return "auth";
  if (String(action).startsWith("skybot")) return "skybot";
  if (String(action).startsWith("patience")) return "patience";
  if (String(action).startsWith("sertourn")) return "sertourn";
  if (String(action).startsWith("acting")) return "acting";
  return "system";
}

function appendLogFile(entry) {
  try {
    const d = new Date(entry.ts);
    const dateStr = d.toISOString().slice(0, 10);
    const service = detectLogService(entry.action);
    const dir = path.join(LOGS_DIR, service);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    fs.appendFileSync(path.join(dir, `${dateStr}.jsonl`), JSON.stringify(entry) + "\n");
  } catch { /* silencieux */ }
}

// Tokens temporaires pour login via Discord bot (token → { userId, expiresAt })
const tempTokens = new Map();

const transporter = nodemailer.createTransport({
  service: "gmail",
  auth: { user: GMAIL_USER, pass: GMAIL_PASS },
});

// Exécuteur d'envois de la plateforme : les emails de connexion/informations sont
// désormais expédiés DEPUIS l'adresse officielle skyfactory@<MAILKITE_DOMAIN>
// (via MailKite) dès que MAILKITE_API_KEY est configurée — sinon repli Gmail.
// Clé lue depuis process.env PUIS .env (index.js ne charge pas dotenv).
function readEnvValue(key) {
  if (process.env[key] !== undefined && process.env[key] !== "") return process.env[key];
  try {
    const s = fs.readFileSync(path.join(process.cwd(), ".env"), "utf8");
    const m = s.match(new RegExp("^" + key + "=(.*)$", "m"));
    return m ? m[1].trim() : "";
  } catch (e) { return ""; }
}
const MAILKITE_FROM_NAME = "Skyfactory";
const MAILKITE_SENDER_DOMAIN = readEnvValue("MAILKITE_DOMAIN") || readEnvValue("MAIL_DOMAIN") || "skyfactory.mailk.us";
const MAILKITE_FROM_ADDRESS = "skyfactory@" + MAILKITE_SENDER_DOMAIN;

// API SkyMail (retournée par initSkyMail) — utilisée par sendMail pour copier
// les emails de la plateforme dans la boîte skyfactory@ (visible au portail via 1515).
let skyMailApi = null;

async function sendMail(to, subject, html) {
  const mkKey = readEnvValue("MAILKITE_API_KEY");
  if (mkKey) {
    try {
      const mailkite = require(require('path').join(ROOT_DIR, "services/skymail/mailkite"));
      const r = await mailkite.sendViaApi(
        { from: MAILKITE_FROM_ADDRESS, to: [to], subject, html },
        mkKey,
      );
      if (r.ok) {
        console.log(`📧 Email envoyé (MailKite · ${MAILKITE_FROM_ADDRESS}) à ${to} : ${subject}`);
        try { if (skyMailApi && skyMailApi.storePlatformSent) skyMailApi.storePlatformSent({ from: MAILKITE_FROM_ADDRESS, to, subject, html }); } catch (e) { /* non bloquant */ }
        return true;
      }
      console.warn(`📧 MailKite échec (${r.status}) → repli SMTP Gmail : ${r.error || ""}`);
    } catch (e) {
      console.warn(`📧 MailKite échec → repli SMTP Gmail : ${e.message}`);
    }
  }
  try {
    await transporter.sendMail({
      from: `"TournAdmin" <${GMAIL_USER}>`,
      to,
      subject,
      html,
    });
    console.log(`📧 Email envoyé à ${to} : ${subject}`);
    try { if (skyMailApi && skyMailApi.storePlatformSent) skyMailApi.storePlatformSent({ from: "skyfactory@" + MAILKITE_SENDER_DOMAIN, to, subject, html }); } catch (e) { /* non bloquant */ }
    return true;
  } catch (e) {
    console.warn(`📧 Email échoué vers ${to} : ${e.message}`);
    return false;
  }
}

function emailHtml(title, body, footer = "") {
  return `<div style="background:#0a0f1e;color:#e2e8f0;padding:2.5rem;font-family:Inter,sans-serif;border-radius:16px;max-width:520px;margin:auto;border:1px solid #1e3a5f">
    <h2 style="color:#3b82f6;margin:0 0 1.5rem;font-size:1.4rem">🏆 TournAdmin</h2>
    <h3 style="color:#f1f5f9;margin:0 0 1rem">${title}</h3>
    ${body}
    ${footer ? `<p style="color:#334155;font-size:.8rem;margin-top:2rem;border-top:1px solid #1e3a5f;padding-top:1rem">${footer}</p>` : ""}
  </div>`;
}

async function sendVerificationEmail(toEmail, code) {
  const html = emailHtml(
    "Code de vérification",
    `<p style="color:#94a3b8;margin:0 0 1.5rem">Votre code de connexion :</p>
     <div style="font-size:3rem;font-weight:900;letter-spacing:.6rem;color:#60a5fa;text-align:center;margin:1.5rem 0;background:rgba(59,130,246,.1);border-radius:12px;padding:1rem">${code}</div>
     <p style="color:#64748b;font-size:.85rem">⏱ Ce code expire dans <strong>10 minutes</strong>.</p>`,
    "Ne partagez jamais ce code.",
  );
  const sent = await sendMail(
    toEmail,
    "🔐 Votre code de vérification — TournAdmin",
    html,
  );
  const dev = isDevMode();
  if (!sent || dev) {
    console.log(`\n🔑 CODE VÉRIFICATION [DEV] : ${code}\n`);
  }
  // devmode=yes → le code est renvoyé dans la réponse (affiché sur la page),
  // même si l'email part normalement. devmode=no → code uniquement si l'email échoue.
  return { sent, code: dev ? code : sent ? undefined : code };
}

async function sendBanEmail(user) {
  const html = emailHtml(
    "⛔ Votre compte a été suspendu",
    `<p style="color:#94a3b8">Bonjour <strong>${user.name}</strong>,</p>
     <p style="color:#94a3b8;margin:.75rem 0">Votre compte TournAdmin a été <span style="color:#ef4444;font-weight:700">suspendu</span>.</p>
     ${user.banReason ? `<div style="background:rgba(239,68,68,.1);border:1px solid rgba(239,68,68,.3);border-radius:8px;padding:1rem;margin:.75rem 0"><p style="color:#f87171;margin:0"><strong>Raison :</strong> ${user.banReason}</p></div>` : ""}
     <p style="color:#64748b;font-size:.85rem">Vous pouvez faire une demande de révision depuis la page de connexion.</p>`,
    "Si vous pensez que c'est une erreur, utilisez le formulaire d'appel sur la page de connexion.",
  );
  await sendMail(user.email, "⛔ Compte suspendu — TournAdmin", html);
}

async function sendUnbanEmail(user) {
  const html = emailHtml(
    "✅ Votre compte a été réactivé",
    `<p style="color:#94a3b8">Bonjour <strong>${user.name}</strong>,</p>
     <p style="color:#94a3b8;margin:.75rem 0">Bonne nouvelle ! Votre compte TournAdmin a été <span style="color:#22c55e;font-weight:700">réactivé</span>.</p>
     <p style="color:#64748b;font-size:.85rem">Vous pouvez vous reconnecter normalement.</p>`,
    "Bienvenue de retour !",
  );
  await sendMail(user.email, "✅ Compte réactivé — TournAdmin", html);
}

async function sendAdminMessageEmail(user, message) {
  const html = emailHtml(
    "📣 Message de l'administration",
    `<p style="color:#94a3b8">Bonjour <strong>${user.name}</strong>,</p>
     <div style="background:rgba(59,130,246,.08);border:1px solid rgba(59,130,246,.25);border-radius:10px;padding:1.25rem;margin:1rem 0">
       <p style="color:#e2e8f0;margin:0;line-height:1.7">${message.content}</p>
     </div>
     <p style="color:#475569;font-size:.8rem">— L'équipe TournAdmin</p>`,
    "Connectez-vous pour répondre via l'assistance.",
  );
  await sendMail(
    user.email,
    "📣 Message de l'administration — TournAdmin",
    html,
  );
}

// ══════════════════════════════════════════════════════
//  MIDDLEWARE AUTH
// ══════════════════════════════════════════════════════
function requireAuth(req, res, next) {
  const sess = getSession(req);
  if (!sess)
    return res
      .status(401)
      .json({ success: false, message: "Non authentifié", banned: false });
  // Vérifier si banni en temps réel
  const user = db.users.find((u) => u.id === sess.userId);
  if (!user)
    return res
      .status(401)
      .json({ success: false, message: "Compte introuvable" });
  if (user.banned) {
    invalidateUserSessions(sess.userId);
    return res
      .status(403)
      .json({ success: false, message: "Compte banni", banned: true });
  }
  req.session = sess;
  req.currentUser = user;
  next();
}

// ── Hiérarchie des rôles (source unique : services/roles.js) ──
// utilisateur < beta testeur < trial modo < modo < admin < super admin = builder
const ROLE_LEVEL = Object.fromEntries(
  Object.entries(roles.ROLES).map(([k, v]) => [k, v.level]),
);
const ADMIN_ROLES = roles.ADMIN_ROLES;
const MODERATOR_ROLES = roles.MODERATOR_ROLES;
const SUPERADMIN_ROLES = roles.SUPERADMIN_ROLES;

function makeRoleMiddleware(allowed, label) {
  return (req, res, next) => {
    const sess = getSession(req);
    if (!sess)
      return res
        .status(401)
        .json({ success: false, message: "Non authentifié" });
    const user = db.users.find((u) => u.id === sess.userId);
    if (!user || user.banned)
      return res.status(403).json({ success: false, message: "Accès refusé" });
    if (!allowed.includes(user.role || "user"))
      return res
        .status(403)
        .json({ success: false, message: `Réservé aux ${label}` });
    req.session = sess;
    req.currentUser = user;
    next();
  };
}

const requireAdmin = makeRoleMiddleware(ADMIN_ROLES, "administrateurs");
const requireModerator = makeRoleMiddleware(MODERATOR_ROLES, "modérateurs");
// Routes de la pause du site (état, déblocage par code, réglage super admin).
sitePause.initRoutes(app, { requireSuperAdmin: makeRoleMiddleware(SUPERADMIN_ROLES, "super administrateurs") });

const requireSuperAdmin = makeRoleMiddleware(
  SUPERADMIN_ROLES,
  "super administrateurs",
);
// IndexNow (Bing, Yandex, Seznam, Naver) : statut, analytics et envoi manuel
// depuis le portail super admin (voir services/indexnow.js).
require(require('path').join(ROOT_DIR, "services/indexnow")).init(app, {
  getDb: () => db,
  saveDb: () => saveDB(),
  requireSuperAdmin,
  // Inclut les pages générées automatiquement (films, partenaires, récompenses,
  // pages légales par service) dans les URL envoyées à IndexNow.
  getExtraUrls: () => autoPages.sitemapUrls(),
});

// ══════════════════════════════════════════════════════
//  REQUEST LOGGER
// ══════════════════════════════════════════════════════
app.use((req, res, next) => {
  console.log(
    `[${new Date().toLocaleTimeString("fr-FR")}] ${req.method} ${req.url}`,
  );
  next();
});

// ══════════════════════════════════════════════════════
//  ROUTES PUBLIQUES
// ══════════════════════════════════════════════════════

app.get("/api/status", (req, res) => {
  res.json({
    status: "online",
    users: db.users.filter((u) => !u.banned).length,
    requests: db.requests.length,
  });
});

// ── Login étape 1 : email + mot de passe ──
// ── Anti-robot : génère un défi captcha (usage unique) ──
app.get("/api/captcha", (req, res) => {
  const c = makeCaptcha();
  res.json({ success: true, question: c.question, nonce: c.nonce });
});

app.post("/api/login", (req, res) => {
  const { email, password } = req.body;
  if (!rateLimit("login:" + clientIp(req), 10, 15 * 60 * 1000))
    return res.status(429).json({ success: false, message: "Trop de tentatives de connexion. Réessayez dans 15 minutes." });
  if (!email || !password)
    return res
      .status(400)
      .json({ success: false, message: "Champs manquants" });

  const user = db.users.find(
    (u) => (u.email === email || u.name === email) && u.password === password,
  );
  if (!user)
    return res
      .status(401)
      .json({ success: false, message: "Identifiants incorrects" });

  if (user.banned) {
    return res.status(403).json({
      success: false,
      message: "Compte suspendu",
      banned: true,
      banReason: user.banReason || "",
      userId: user.id,
    });
  }

  // ── Vérification par code (2e étape) : selon le compte + la politique du service ──
  const svc = loginService(req);
  const needCode = loginNeedsCode(user, svc);

  if (!needCode) {
    ensureUserFolders(user.id);
    const sessMeta = { ip: clientIp(req), ua: String(req.headers["user-agent"] || "").slice(0, 200), service: svc };
    const token = createSession(user.id, user.role || "user", sessMeta);
    let why;
    if (getVerifyPolicy(svc) === "off")
      why = `politique désactivée pour ce service (${svc})`;
    else if (user.skipVerification === true) why = "ancien bypass activé";
    else if (user.requireCode === false) why = "désactivée sur le compte";
    else why = "désactivée par défaut (compte utilisateur)";
    // Audit : chaque connexion sans code (décision de non-vérification)
    logSecurityEvent({
      event: "login_no_code",
      userId: user.id,
      role: user.role || "user",
      service: svc,
      reason: why,
      ip: clientIp(req),
    });
    logActivity(
      user.id,
      "login",
      `Connexion directe (${why}) — rôle : ${user.role || "user"}`,
      user.id,
      user.name,
    );
    return res.json({
      success: true,
      skipVerification: true,
      requireCode: false,
      token,
      role: user.role || "user",
      user: {
        id: user.id,
        name: user.name,
        email: user.email,
        role: user.role || "user",
        services: user.services || [],
        requireCode: false,
      },
    });
  }

  const code = String(Math.floor(100000 + Math.random() * 900000));
  const expires = Date.now() + 10 * 60 * 1000;
  verifyCodes.set(user.id, { code, expiresAt: expires });

  sendVerificationEmail(user.email, code).then((result) => {
    logActivity(
      user.id,
      "login",
      `Tentative de connexion — code envoyé à ${user.email}`,
      user.id,
      user.name,
    );
    res.json({
      success: true,
      userId: user.id,
      emailSent: result.sent,
      devCode: result.code,
    });
  });
});

// ── Login étape 2 : vérification du code ──
app.post("/api/verify", (req, res) => {
  const { userId, code } = req.body;
  if (!userId || !code)
    return res
      .status(400)
      .json({ success: false, message: "Paramètres manquants" });

  const entry = verifyCodes.get(userId);
  if (!entry)
    return res
      .status(400)
      .json({ success: false, message: "Aucun code actif" });
  if (Date.now() > entry.expiresAt)
    return res.status(400).json({ success: false, message: "Code expiré" });
  if (entry.code !== String(code).trim())
    return res.status(400).json({ success: false, message: "Code incorrect" });

  verifyCodes.delete(userId);
  const user = db.users.find((u) => u.id === userId);
  if (!user)
    return res
      .status(404)
      .json({ success: false, message: "Utilisateur introuvable" });
  if (user.banned)
    return res
      .status(403)
      .json({ success: false, message: "Compte suspendu", banned: true });

  // T010 — Vérification/réparation structure dossier à chaque connexion
  ensureUserFolders(user.id);

  const vsvc = loginService(req);
  const token = createSession(userId, user.role || "user", {
    ip: clientIp(req),
    ua: String(req.headers["user-agent"] || "").slice(0, 200),
    service: vsvc,
  });
  logActivity(
    user.id,
    "login",
    `Connexion réussie par code (rôle : ${user.role || "user"})`,
    user.id,
    user.name,
  );
  res.json({
    success: true,
    token,
    role: user.role || "user",
    user: {
      id: user.id,
      name: user.name,
      email: user.email,
      role: user.role || "user",
      services: user.services || [],
    },
  });
});

// ── Profil ──
app.get("/api/me", requireAuth, (req, res) => {
  const u = req.currentUser;
  const role = u.role || "user";
  res.json({
    success: true,
    user: {
      id: u.id,
      name: u.name,
      email: u.email,
      role,
      bio: u.bio || "",
      avatar: u.avatar || null,
      createdAt: u.createdAt,
      requireCode: userRequiresCode(u),
      // Rôles cumulés (beta / builder) et services autorisés — lus par le portail
      // pour adapter ses onglets et ses cartes de service.
      services: Array.isArray(u.services) ? u.services : [],
      supplements: Array.isArray(u.supplements) ? u.supplements : [],
    },
    // Catalogue complet : niveau, libellé, couleur, onglets autorisés, permissions.
    roleMeta: roles.meta(role),
    roles: roles.ROLE_ORDER.map((r) => ({ key: r, ...roles.meta(r) })),
  });
});

// ── Modifier profil (nom, bio) ──
app.put("/api/me", requireAuth, (req, res) => {
  const u = req.currentUser;
  const { name, bio, requireCode } = req.body;
  const changes = [];
  if (name && name.trim() && name.trim() !== u.name) {
    changes.push(`nom : ${u.name} → ${name.trim()}`);
    u.name = name.trim();
  }
  if (bio !== undefined) u.bio = String(bio).trim().substring(0, 300);
  // Vérification par code : chacun peut l'activer/désactiver sur son propre compte
  if (typeof requireCode === "boolean") {
    const before = userRequiresCode(u);
    u.requireCode = requireCode;
    if (before !== userRequiresCode(u)) {
      changes.push(
        `code de connexion : ${before ? "activé" : "désactivé"} → ${userRequiresCode(u) ? "activé" : "désactivé"}`,
      );
    }
  }
  u.updatedAt = Date.now();
  saveDB();
  saveUserFile(u);
  if (changes.length)
    logActivity(
      u.id,
      "profile_edited",
      `Profil modifié — ${changes.join(", ")}`,
      u.id,
      u.name,
    );
  res.json({
    success: true,
    user: {
      id: u.id,
      name: u.name,
      email: u.email,
      role: u.role || "user",
      bio: u.bio || "",
      avatar: u.avatar || null,
      requireCode: userRequiresCode(u),
    },
  });
});

// ── Sécurité du compte : sessions actives + historique de connexion ──
app.get("/api/me/security", requireAuth, (req, res) => {
  const u = req.currentUser;
  const history = (db.activityLog || [])
    .filter((a) => a.userId === u.id && ["login", "logout", "profile_edited"].includes(a.action))
    .slice(0, 25)
    .map((a) => ({
      action: a.action,
      details: a.details,
      ts: a.ts,
    }));
  res.json({
    success: true,
    security: {
      email: u.email,
      name: u.name,
      role: u.role || "user",
      requireCode: userRequiresCode(u),
      sessions: listUserSessions(u.id, getToken(req)),
      history,
    },
  });
});

// Révoquer une session précise (par son sid public)
app.post("/api/me/sessions/revoke", requireAuth, (req, res) => {
  const { sid } = req.body || {};
  if (!sid) return res.status(400).json({ success: false, message: "sid manquant" });
  if (revokeSessionBySid(req.currentUser.id, sid))
    logActivity(req.currentUser.id, "logout", "Session distante révoquée depuis Sécurité du compte", req.currentUser.id, req.currentUser.name);
  res.json({ success: true });
});

// Révoquer TOUTES les sessions sauf la session courante
app.post("/api/me/sessions/revoke-all", requireAuth, (req, res) => {
  const cur = getToken(req);
  const tokens = userSessions.get(req.currentUser.id);
  let n = 0;
  if (tokens) {
    tokens.forEach((t) => {
      if (t !== cur) { sessions.delete(t); n++; }
    });
    userSessions.set(req.currentUser.id, cur ? new Set([cur]) : new Set());
  }
  if (n)
    logActivity(req.currentUser.id, "logout", `Toutes les autres sessions révoquées (${n}) depuis Sécurité du compte`, req.currentUser.id, req.currentUser.name);
  res.json({ success: true, revoked: n });
});

// ── Modifier photo de profil ──
// ── Route publique : servir l'avatar d'un utilisateur ──
app.get("/api/user/:id/avatar", (req, res) => {
  const imgPath = path.join("users", req.params.id, "images", "avatar.jpg");
  if (fs.existsSync(imgPath)) return res.sendFile(path.resolve(imgPath));
  const imgPng = path.join("users", req.params.id, "images", "avatar.png");
  if (fs.existsSync(imgPng)) return res.sendFile(path.resolve(imgPng));
  res.status(404).json({ success: false, message: "Pas d'avatar" });
});

app.post("/api/me/avatar", requireAuth, (req, res) => {
  const u = req.currentUser;
  const { avatar } = req.body;
  if (!avatar)
    return res.status(400).json({ success: false, message: "Image manquante" });
  if (!avatar.startsWith("data:image/"))
    return res
      .status(400)
      .json({ success: false, message: "Format invalide (data URL attendue)" });
  if (avatar.length > 5000000)
    return res
      .status(400)
      .json({ success: false, message: "Image trop lourde (max ~3 MB)" });
  // Extraire le type et les données
  const match = avatar.match(/^data:image\/(\w+);base64,(.+)$/);
  if (!match)
    return res
      .status(400)
      .json({ success: false, message: "Format base64 invalide" });
  const ext = match[1] === "jpeg" ? "jpg" : match[1];
  const imgData = Buffer.from(match[2], "base64");
  // Sauver dans users/{id}/images/avatar.{ext}
  const imgDir = path.join("users", u.id, "images");
  fs.mkdirSync(imgDir, { recursive: true });
  // Supprimer anciens avatars
  ["jpg", "jpeg", "png", "gif", "webp"].forEach((e) => {
    const p = path.join(imgDir, `avatar.${e}`);
    if (fs.existsSync(p)) fs.unlinkSync(p);
  });
  fs.writeFileSync(path.join(imgDir, `avatar.${ext}`), imgData);
  // Stocker l'URL dans le profil (pas le base64)
  u.avatar = `/api/user/${u.id}/avatar`;
  u.updatedAt = Date.now();
  saveDB();
  saveUserFile(u);
  logActivity(
    u.id,
    "profile_edited",
    "Photo de profil mise à jour",
    u.id,
    u.name,
  );
  res.json({ success: true, avatar: u.avatar });
});

// ── Vérifier ban en temps réel (polling côté client) ──
app.get("/api/ban-check", (req, res) => {
  const sess = getSession(req);
  if (!sess) return res.json({ banned: false });
  const user = db.users.find((u) => u.id === sess.userId);
  if (!user || user.banned)
    return res.json({ banned: true, reason: user?.banReason || "" });
  res.json({ banned: false });
});

// ── Logout ──
app.post("/api/logout", (req, res) => {
  const token = getToken(req);
  if (token) {
    const sess = sessions.get(token);
    if (sess) {
      logActivity(sess.userId, "logout", "Déconnexion", sess.userId, "");
      sessions.delete(token);
      userSessions.get(sess.userId)?.delete(token);
    }
  }
  res.json({ success: true });
});

// ── Demande d'inscription (T011 — inscription avancée) ──
app.post("/request", (req, res) => {
  const { name, email, password, services, serviceConfig, discordId, acceptedTerms, acceptedPrivacy, captchaNonce, captchaAnswer, botField, formTimeMs } =
    req.body;

  // Anti-robot : limitation par IP (5 demandes/heure)
  if (!rateLimit("req:" + clientIp(req), 5, 60 * 60 * 1000))
    return res.status(429).json({ success: false, message: "Trop de demandes d'inscription depuis cette adresse. Réessayez plus tard." });
  // Honeypot : un robot remplit le champ caché, un humain non
  if (botField && String(botField).trim() !== "")
    return res.status(400).json({ success: false, message: "Soumission invalide." });
  // Temps de remplissage minimum (anti-automatisation)
  if (!Number.isFinite(Number(formTimeMs)) || Number(formTimeMs) < 3000)
    return res.status(400).json({ success: false, message: "Soumission trop rapide — vérification anti-robot." });
  // Captcha anti-robot (usage unique, TTL 5 min)
  if (!checkCaptcha(captchaNonce, captchaAnswer))
    return res.status(400).json({ success: false, message: "Vérification anti-robot incorrecte ou expirée. Réessayez." });

  if (!name || !email || !password)
    return res
      .status(400)
      .json({ success: false, message: "Champs manquants" });
  if (!acceptedTerms || !acceptedPrivacy)
    return res
      .status(400)
      .json({ success: false, message: "Vous devez accepter les conditions d'utilisation, le règlement, les modalités de remboursement et la politique de confidentialité." });

  const existingUser = db.users.find((u) => u.email === email);
  if (existingUser?.banned)
    return res
      .status(403)
      .json({
        success: false,
        message: "Ce compte est suspendu.",
        banned: true,
        userId: existingUser.id,
      });

  const dupUser = db.users.find((u) => u.email === email || u.name === name);
  const dupReq = db.requests.find(
    (r) => (r.email === email || r.name === name) && r.status === "pending",
  );
  if (dupUser || dupReq)
    return res.json({
      success: false,
      message: "Compte ou demande déjà existant",
    });

  const selectedServices = Array.isArray(services) ? services : [];
  const discordRequired = ["skybot", "patiencenaw"].some((s) =>
    selectedServices.includes(s),
  );
  if (discordRequired && !discordId)
    return res
      .status(400)
      .json({
        success: false,
        message: "Connexion Discord obligatoire pour SkyBot ou PatienceNaw",
      });

  const newReq = {
    id: uuidv4(),
    name,
    email,
    password,
    status: "pending",
    createdAt: Date.now(),
    services: selectedServices,
    serviceConfig: serviceConfig || {},
    discordId: discordId || null,
    acceptedTerms: true,
    acceptedPrivacy: true,
  };
  db.requests.push(newReq);
  saveDB();
  console.log(
    `📝 Nouvelle demande : ${name} (${email}) — services : ${selectedServices.join(", ") || "aucun"}`,
  );
  res.json({ success: true, id: newReq.id });
});

// ── Appel de ban ──
app.post("/api/appeal", (req, res) => {
  const { userId, message } = req.body;
  if (!userId || !message)
    return res
      .status(400)
      .json({ success: false, message: "Champs manquants" });

  const user = db.users.find((u) => u.id === userId);
  if (!user)
    return res
      .status(404)
      .json({ success: false, message: "Utilisateur introuvable" });
  if (!user.banned)
    return res
      .status(400)
      .json({ success: false, message: "Ce compte n'est pas banni" });

  const existing = db.appeals.find(
    (a) => a.userId === userId && a.status === "pending",
  );
  if (existing)
    return res.json({
      success: false,
      message: "Demande déjà envoyée, en attente de réponse",
    });

  const appeal = {
    id: uuidv4(),
    userId,
    userName: user.name,
    userEmail: user.email,
    message,
    status: "pending",
    createdAt: Date.now(),
  };
  db.appeals.push(appeal);
  logActivity(
    userId,
    "appeal_submitted",
    `Demande de rétractation soumise`,
    userId,
    user.name,
  );
  saveDB();
  console.log(`📨 Appel de ban reçu de ${user.name} (${user.email})`);
  res.json({ success: true });
});

// ── Messages admin → utilisateurs ──
app.get("/api/my-messages", requireAuth, (req, res) => {
  const msgs = db.adminMessages.filter(
    (m) => m.targetId === req.currentUser.id || m.targetId === "all",
  );
  res.json(msgs);
});

// ── Tickets support ──
app.post("/api/support", requireAuth, (req, res) => {
  const { message } = req.body;
  if (!message)
    return res.status(400).json({ success: false, message: "Message vide" });
  const u = req.currentUser;
  const ticket = {
    id: uuidv4(),
    userId: u.id,
    userName: u.name,
    userEmail: u.email,
    message,
    status: "open",
    adminReply: null,
    createdAt: Date.now(),
  };
  db.supportTickets.push(ticket);
  logActivity(
    u.id,
    "support_sent",
    `Ticket d'assistance envoyé : "${message.slice(0, 60)}${message.length > 60 ? "…" : ""}"`,
    u.id,
    u.name,
  );
  saveDB();
  console.log(`💬 Support reçu de ${u.name}: ${message}`);
  res.json({ success: true, id: ticket.id });
});

app.get("/api/support/my", requireAuth, (req, res) => {
  const tickets = db.supportTickets.filter(
    (t) => t.userId === req.currentUser.id,
  );
  res.json(tickets);
});

// ══════════════════════════════════════════════════════
//  ROUTES ADMIN
// ══════════════════════════════════════════════════════

app.get("/requests", requireAdmin, (req, res) => res.json(db.requests));
app.get("/users", requireAdmin, (req, res) => res.json(db.users));

// ── Route moderne : liste des utilisateurs ──
// ── Politique de vérification par service (portail / patience / skybot) ──
// off = jamais de code sur ce service · auto = selon chaque compte · forced = code pour tous
app.get("/api/admin/verify-policy", requireSuperAdmin, (req, res) => {
  res.json({ success: true, services: getVerifyPolicyAll() });
});

// Journal de sécurité (audit des connexions sans code) — Super Admin
app.get("/api/admin/security-log", requireSuperAdmin, (req, res) => {
  const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 300, 1), 1000);
  const userId = req.query.userId || null;
  let rows = db.securityLog || [];
  if (userId) rows = rows.filter((r) => String(r.userId) === String(userId));
  rows = rows.slice(-limit).reverse();
  res.json({ success: true, entries: rows, total: (db.securityLog || []).length });
});

app.put("/api/admin/verify-policy", requireSuperAdmin, (req, res) => {
  const svc = req.body && req.body.services;
  if (!svc || typeof svc !== "object" || Array.isArray(svc))
    return res.status(400).json({ success: false, message: "Paramètres invalides" });
  const next = {};
  for (const k of VERIFY_POLICY_KEYS) {
    if (svc[k] === undefined) continue;
    if (!VERIFY_POLICY_VALUES.includes(svc[k]))
      return res.status(400).json({ success: false, message: `Valeur invalide pour ${k}` });
    next[k] = svc[k];
  }
  if (!Object.keys(next).length)
    return res.status(400).json({ success: false, message: "Aucune valeur à appliquer" });
  db.settings = db.settings && typeof db.settings === "object" && !Array.isArray(db.settings) ? db.settings : {};
  db.settings.verifyPolicy = Object.assign({}, db.settings.verifyPolicy || {}, next);
  saveDB();
  logActivity(
    req.currentUser.id,
    "security",
    `Politique de vérification modifiée : ${Object.entries(next).map(([k, v]) => `${k}=${v}`).join(", ")}`,
    req.currentUser.id,
    req.currentUser.name,
  );
  res.json({ success: true, services: getVerifyPolicyAll() });
});

app.get("/api/admin/users", requireAdmin, (req, res) => {
  res.json({
    success: true,
    users: db.users.map((u) => ({
      id: u.id,
      name: u.name,
      email: u.email,
      role: u.role || "user",
      banned: u.banned || false,
      createdAt: u.createdAt,
      services: u.services || [],
      discordId: u.discordId || null,
      requireCode: userRequiresCode(u),
    })),
  });
});

app.post("/accept/:id", requireAdmin, (req, res) => {
  const r = db.requests.find((r) => r.id === req.params.id);
  if (!r) return res.status(404).json({ success: false });
  r.status = "accepted";
  if (!db.users.find((u) => u.email === r.email)) {
    const newUser = {
      id: r.id,
      name: r.name,
      email: r.email,
      password: r.password,
      role: "user",
      banned: false,
      createdAt: Date.now(),
      services: r.services || [],
      serviceConfig: r.serviceConfig || {},
      discordId: r.discordId || null,
    };
    db.users.push(newUser);
    ensureUserFolders(newUser.id, newUser.services);
    if (r.serviceConfig) {
      SERVICES_LIST.forEach((svc) => {
        const cfg = r.serviceConfig[svc];
        if (cfg) {
          const envLines =
            Object.entries(cfg)
              .map(([k, v]) => `${k}=${v}`)
              .join("\n") + "\n";
          const envPath = path.join(
            getUserDir(newUser.id),
            "env",
            `${svc}.env`,
          );
          fs.writeFileSync(envPath, envLines);
        }
      });
    }
    saveUserFile(newUser);
    logActivity(
      newUser.id,
      "account_created",
      `Compte créé — demande acceptée par ${req.currentUser.name}`,
      req.currentUser.id,
      req.currentUser.name,
    );
  }
  saveDB();
  res.json({ success: true });
});

app.post("/reject/:id", requireAdmin, (req, res) => {
  const r = db.requests.find((r) => r.id === req.params.id);
  if (!r) return res.status(404).json({ success: false });
  r.status = "rejected";
  r.rejectedAt = Date.now();
  const cooldownMs = Number(req.body.cooldownMs) || 0;
  r.cooldownUntil = cooldownMs > 0 ? Date.now() + cooldownMs : null;
  saveDB();
  res.json({ success: true });
});

// ── Statut d'une demande (public — pour l'extension) ──
app.get("/api/request-status/:id", (req, res) => {
  const r = db.requests.find((r) => r.id === req.params.id);
  if (!r)
    return res
      .status(404)
      .json({ success: false, message: "Demande introuvable" });
  const now = Date.now();
  const inCooldown =
    r.status === "rejected" && r.cooldownUntil && now < r.cooldownUntil;
  res.json({
    success: true,
    status: r.status,
    cooldownUntil: r.cooldownUntil || null,
    inCooldown: !!inCooldown,
  });
});

app.delete("/request/:id", requireAdmin, (req, res) => {
  db.requests = db.requests.filter((r) => r.id !== req.params.id);
  saveDB();
  res.json({ success: true });
});

app.delete("/requests/rejected", requireAdmin, (req, res) => {
  const before = db.requests.length;
  db.requests = db.requests.filter((r) => r.status !== "rejected");
  saveDB();
  res.json({ success: true, removed: before - db.requests.length });
});

// ── Ban ──
app.post("/ban/:id", requireAdmin, (req, res) => {
  const adminId = req.session.userId;
  if (req.params.id === adminId)
    return res
      .status(400)
      .json({
        success: false,
        message: "Vous ne pouvez pas vous bannir vous-même.",
      });

  const u = db.users.find((u) => u.id === req.params.id);
  if (!u)
    return res
      .status(404)
      .json({ success: false, message: "Utilisateur introuvable" });

  // Bannissement = suppression définitive du compte dans la base (les données
  // Skypointy rattachées disparaissent aussi — voir indexSkypointy).
  u.banReason = String(req.body.reason || "");
  const bannedName = u.name || u.email || u.id;
  sendBanEmail(u).catch(() => {});
  removeAccount(u.id);

  logActivity(
    req.currentUser.id,
    "ban",
    `Compte supprimé définitivement (bannissement) — ${bannedName}${u.banReason ? ` — raison : ${u.banReason}` : ""}`,
    req.currentUser.id,
    req.currentUser.name,
  );

  console.log(`🚫 ${bannedName} banni → supprimé de la base par ${req.currentUser.name}`);
  res.json({ success: true, removed: true });
});

// ── Unban ──
app.post("/unban/:id", requireAdmin, (req, res) => {
  const u = db.users.find((u) => u.id === req.params.id);
  if (!u) return res.status(404).json({ success: false });
  u.banned = false;
  u.bannedAt = null;
  u.banReason = null;
  u.unbannedAt = Date.now();
  saveDB();
  saveUserFile(u);

  logActivity(
    u.id,
    "unbanned",
    `Compte réactivé par ${req.currentUser.name}`,
    req.currentUser.id,
    req.currentUser.name,
  );

  console.log(`✅ ${u.name} a été débanni par ${req.currentUser.name}`);
  sendUnbanEmail(u).catch(() => {});
  res.json({ success: true });
});

app.put("/user/:id", requireAdmin, (req, res) => {
  const u = db.users.find((u) => u.id === req.params.id);
  if (!u) return res.status(404).json({ success: false });
  const { name, email, password, role, avatar, skipVerification, requireCode } = req.body;
  const changes = [];
  const actorRole = req.currentUser.role || "user";
  const isSuperAdmin = ["superadmin", "builder"].includes(actorRole);

  if (name && name.trim() !== u.name) {
    changes.push(`nom : ${u.name} → ${name.trim()}`);
    u.name = name.trim();
  }
  if (email && email.trim() !== u.email) {
    changes.push(`email : ${u.email} → ${email.trim()}`);
    u.email = email.trim().toLowerCase();
  }
  if (password) {
    changes.push("mot de passe modifié");
    u.password = password;
  }
  if (role && role !== u.role) {
    changes.push(`rôle : ${u.role} → ${role}`);
    u.role = role;
  }

  // Vérification par code — admins autorisés ; un admin ne peut pas modifier
  // un compte super admin / builder (réservé aux super admins).
  let reqCodeVal;
  if (typeof requireCode === "boolean") reqCodeVal = requireCode;
  else if (typeof skipVerification === "boolean") reqCodeVal = !skipVerification; // compat ancien flag
  if (reqCodeVal !== undefined) {
    const targetSuper = SUPERADMIN_ROLES.includes(u.role || "user");
    if (!isSuperAdmin && targetSuper) {
      return res.status(403).json({
        success: false,
        message: "Un administrateur ne peut pas modifier la vérification d'un compte super admin ou builder.",
      });
    }
    const before = userRequiresCode(u);
    u.requireCode = reqCodeVal;
    delete u.skipVerification; // remplacé par le nouveau réglage explicite
    if (before !== userRequiresCode(u)) {
      changes.push(
        `code de connexion : ${before ? "activé" : "désactivé"} → ${userRequiresCode(u) ? "activé" : "désactivé"}`,
      );
    }
  }

  // Avatar (admin peut changer l'avatar d'un compte)
  if (avatar) {
    if (avatar === "remove") {
      ["jpg", "jpeg", "png", "gif", "webp"].forEach((e) => {
        const p = path.join("users", u.id, "images", `avatar.${e}`);
        if (fs.existsSync(p)) fs.unlinkSync(p);
      });
      u.avatar = null;
      changes.push("avatar supprimé");
    } else if (avatar.startsWith("data:image/") && avatar.length <= 5000000) {
      const match = avatar.match(/^data:image\/(\w+);base64,(.+)$/);
      if (match) {
        const ext = match[1] === "jpeg" ? "jpg" : match[1];
        const imgDir = path.join("users", u.id, "images");
        fs.mkdirSync(imgDir, { recursive: true });
        ["jpg", "jpeg", "png", "gif", "webp"].forEach((e) => {
          const p = path.join(imgDir, `avatar.${e}`);
          if (fs.existsSync(p)) fs.unlinkSync(p);
        });
        fs.writeFileSync(
          path.join(imgDir, `avatar.${ext}`),
          Buffer.from(match[2], "base64"),
        );
        u.avatar = `/api/user/${u.id}/avatar`;
        changes.push("avatar mis à jour");
      }
    }
  }

  u.updatedAt = Date.now();
  saveDB();
  saveUserFile(u);

  if (changes.length) {
    const action =
      role && role !== req.body._origRole ? "role_changed" : "profile_edited";
    logActivity(
      u.id,
      action,
      `Modifié par ${req.currentUser.name} — ${changes.join(", ")}`,
      req.currentUser.id,
      req.currentUser.name,
    );
  }
  res.json({ success: true, user: u });
});

app.delete("/user/:id", requireAdmin, (req, res) => {
  if (req.params.id === req.session.userId)
    return res
      .status(400)
      .json({
        success: false,
        message: "Impossible de supprimer votre propre compte.",
      });
  invalidateUserSessions(req.params.id);
  db.users = db.users.filter((u) => u.id !== req.params.id);
  db.activityLog = db.activityLog.filter((e) => e.userId !== req.params.id);
  deleteUserFile(req.params.id);
  saveDB();
  res.json({ success: true });
});

// ── Appels de ban (admin) ──
app.get("/api/appeals", requireAdmin, (req, res) => res.json(db.appeals));

app.post("/api/appeal/accept/:id", requireAdmin, (req, res) => {
  const a = db.appeals.find((a) => a.id === req.params.id);
  if (!a) return res.status(404).json({ success: false });
  a.status = "accepted";
  a.resolvedAt = Date.now();
  const u = db.users.find((u) => u.id === a.userId);
  if (u) {
    u.banned = false;
    u.bannedAt = null;
    u.banReason = null;
    u.unbannedAt = Date.now();
    saveUserFile(u);
    sendUnbanEmail(u).catch(() => {});
    logActivity(
      u.id,
      "appeal_accepted",
      `Appel accepté par ${req.currentUser.name} — compte réactivé`,
      req.currentUser.id,
      req.currentUser.name,
    );
  }
  saveDB();
  res.json({ success: true });
});

app.post("/api/appeal/reject/:id", requireAdmin, (req, res) => {
  const a = db.appeals.find((a) => a.id === req.params.id);
  if (!a) return res.status(404).json({ success: false });
  a.status = "rejected";
  a.resolvedAt = Date.now();
  logActivity(
    a.userId,
    "appeal_rejected",
    `Appel refusé par ${req.currentUser.name}`,
    req.currentUser.id,
    req.currentUser.name,
  );
  saveDB();
  res.json({ success: true });
});

// ── Messages admin ──
// ── GET /api/admin/turso — état de la synchronisation cloud (dernier sync, erreurs, latence) ──
app.get("/api/admin/turso", requireAdmin, (req, res) => {
  const keys = {};
  const allKeys = new Set([
    ...Object.keys(cloudSyncStats.writes),
    ...Object.keys(cloudSyncStats.restore),
    ...Object.keys(cloudSyncStats.lastSync),
  ]);
  for (const k of allKeys) {
    keys[k] = {
      writes: cloudSyncStats.writes[k] || 0,
      lastSync: cloudSyncStats.lastSync[k] || null,
      lastError: cloudSyncStats.lastError[k] || null,
      errorCount: cloudSyncStats.errorCount[k] || 0,
      lastLatencyMs: cloudSyncStats.lastLatencyMs[k] ?? null,
      avgLatencyMs: cloudSyncStats.avgLatencyMs[k] ?? null,
      pending: !!cloudSyncStats.pending[k],
      restore: cloudSyncStats.restore[k] || null,
    };
  }
  res.json({
    success: true,
    store: cloudSyncStats.store,
    configured: !!persistentPool,
    ready: persistenceReady,
    startedAt: cloudSyncStats.startedAt,
    lastRestoreAt: cloudSyncStats.lastRestoreAt,
    keys,
  });
});

app.get("/api/admin/messages", requireAdmin, (req, res) =>
  res.json(db.adminMessages),
);

app.post("/api/admin/message", requireAdmin, (req, res) => {
  const { targetId, content, targetName } = req.body;
  if (!content)
    return res.status(400).json({ success: false, message: "Message vide" });

  const msg = {
    id: uuidv4(),
    targetId: targetId || "all",
    targetName: targetId === "all" ? "Tous les utilisateurs" : targetName || "",
    content,
    from: req.currentUser.name,
    createdAt: Date.now(),
  };
  db.adminMessages.push(msg);

  if (targetId && targetId !== "all") {
    const u = db.users.find((u) => u.id === targetId);
    if (u) {
      sendAdminMessageEmail(u, msg).catch(() => {});
      logActivity(
        u.id,
        "message_received",
        `Message de ${req.currentUser.name} : "${content.slice(0, 80)}${content.length > 80 ? "…" : ""}"`,
        req.currentUser.id,
        req.currentUser.name,
      );
    }
  } else {
    // Log pour tous les utilisateurs actifs
    db.users
      .filter((u) => !u.banned && u.id !== req.currentUser.id)
      .forEach((u) => {
        logActivity(
          u.id,
          "message_received",
          `Message collectif de ${req.currentUser.name} : "${content.slice(0, 60)}${content.length > 60 ? "…" : ""}"`,
          req.currentUser.id,
          req.currentUser.name,
        );
      });
  }

  saveDB();
  console.log(`📣 Message admin envoyé à ${msg.targetName}`);
  res.json({ success: true, id: msg.id });
});

app.delete("/api/admin/message/:id", requireAdmin, (req, res) => {
  db.adminMessages = db.adminMessages.filter((m) => m.id !== req.params.id);
  saveDB();
  res.json({ success: true });
});

// ── Support tickets (staff en lecture, réponse admin) ──
// Un modo / trial modo consulte les tickets pour aider les utilisateurs ; la
// réponse (donc l'envoi au nom du support) reste réservée aux admins.
app.get("/api/support", requireModerator, (req, res) =>
  res.json(db.supportTickets),
);

app.post("/api/support/reply/:id", requireAdmin, (req, res) => {
  const t = db.supportTickets.find((t) => t.id === req.params.id);
  if (!t) return res.status(404).json({ success: false });
  t.adminReply = req.body.reply;
  t.status = "closed";
  t.repliedAt = Date.now();
  logActivity(
    t.userId,
    "support_replied",
    `Réponse d'assistance de ${req.currentUser.name} : "${t.adminReply.slice(0, 80)}${t.adminReply.length > 80 ? "…" : ""}"`,
    req.currentUser.id,
    req.currentUser.name,
  );
  saveDB();
  // Email de réponse
  const u = db.users.find((u) => u.id === t.userId);
  if (u) {
    const html = emailHtml(
      "💬 Réponse à votre demande d'assistance",
      `<p style="color:#94a3b8">Bonjour <strong>${u.name}</strong>,</p>
       <div style="background:rgba(34,197,94,.07);border:1px solid rgba(34,197,94,.2);border-radius:10px;padding:1.25rem;margin:1rem 0">
         <p style="color:#e2e8f0;margin:0;line-height:1.7">${t.adminReply}</p>
       </div>`,
      "Reconnectez-vous pour consulter votre historique.",
    );
    sendMail(u.email, "💬 Réponse d'assistance — TournAdmin", html).catch(
      () => {},
    );
  }
  res.json({ success: true });
});

app.delete("/api/support/:id", requireAdmin, (req, res) => {
  db.supportTickets = db.supportTickets.filter((t) => t.id !== req.params.id);
  saveDB();
  res.json({ success: true });
});

// ── Historique d'activité ──
// Tous les logs (admin)
app.get("/api/activity", requireModerator, (req, res) => {
  const { userId, limit = 100 } = req.query;
  let list = db.activityLog;
  if (userId) list = list.filter((e) => e.userId === userId);
  res.json(list.slice(0, Number(limit)));
});

// Mes propres logs (utilisateur)
app.get("/api/activity/me", requireAuth, (req, res) => {
  const list = db.activityLog.filter((e) => e.userId === req.currentUser.id);
  res.json(list.slice(0, 50));
});

// ── Purge sélective (admin) ──
app.post("/api/purge", requireAdmin, (req, res) => {
  const { targets } = req.body;
  if (!Array.isArray(targets) || !targets.length)
    return res
      .status(400)
      .json({ success: false, message: "Aucune cible sélectionnée" });

  const counts = {};
  if (targets.includes("requests")) {
    counts.requests = db.requests.length;
    db.requests = [];
  }
  if (targets.includes("appeals")) {
    counts.appeals = db.appeals.length;
    db.appeals = [];
  }
  if (targets.includes("messages")) {
    counts.messages = db.adminMessages.length;
    db.adminMessages = [];
  }
  if (targets.includes("support")) {
    counts.support = db.supportTickets.length;
    db.supportTickets = [];
  }
  if (targets.includes("activity")) {
    counts.activity = db.activityLog.length;
    db.activityLog = [];
  }

  saveDB();
  console.log(
    `🧹 Purge par ${req.currentUser.name} : ${Object.entries(counts)
      .map(([k, v]) => `${k}(${v})`)
      .join(", ")}`,
  );
  res.json({ success: true, counts });
});

// ── Logs serveur (consultation staff, lecture seule) ──
app.get("/api/logs", requireModerator, (req, res) => res.json(serverLogs));

// ══════════════════════════════════════════════════════
//  ACTTD — Système de statuts (active|lock|soon|maintenance)
// ══════════════════════════════════════════════════════
const ACTTD_FILE = path.join(ROOT_DIR, "tools", "devmode", "server", "acttd", "status.json");

// Catalogue partagé (services/acttd.js) : il définit la liste des services
// verrouillables, les statuts valides et les boutons individuels.
const ACTTD_DEFAULT_SITES = acttd.DEFAULT_SITES;

function loadActtd() {
  const base = { sites: { ...ACTTD_DEFAULT_SITES }, buttons: {}, updatedAt: null, updatedBy: "" };
  try {
    const saved = JSON.parse(fs.readFileSync(ACTTD_FILE, "utf8"));
    // Seules les clés du catalogue sont conservées (nettoyage des anciennes clés
    // et ajout automatique des nouveaux services en « active »).
    const sites = { ...ACTTD_DEFAULT_SITES };
    for (const [k, v] of Object.entries(saved.sites || {}))
      if (acttd.isSiteKey(k) && acttd.isState(v)) sites[k] = v;
    const buttons = {};
    for (const [k, v] of Object.entries(saved.buttons || {}))
      if (acttd.isState(v)) buttons[k] = v;
    return { ...base, ...saved, sites, buttons };
  } catch {
    return base;
  }
}
function saveActtd(data) {
  fs.mkdirSync(path.dirname(ACTTD_FILE), { recursive: true });
  fs.writeFileSync(ACTTD_FILE, JSON.stringify(data, null, 2));
}

// Lecture publique des statuts (+ catalogue pour le portail et le widget)
app.get("/api/acttd", (req, res) =>
  res.json({
    ...loadActtd(),
    catalogue: acttd.SITES,
    buttonCatalogue: acttd.BUTTONS,
    states: acttd.STATES,
    stateLabels: acttd.STATE_LABELS,
  }),
);

// Mise à jour (superadmin seulement).
// Remplacement complet : omettre un service le remet à « active »,
// omettre un bouton le supprime. C'est ce qui permet de tout changer
// depuis le portail en une seule requête.
app.put("/api/acttd", requireSuperAdmin, (req, res) => {
  const { sites, buttons } = req.body || {};
  const cur = loadActtd();

  if (sites !== undefined) {
    if (!sites || typeof sites !== "object" || Array.isArray(sites))
      return res.status(400).json({ success: false, message: "sites doit être un objet" });
    const next = { ...ACTTD_DEFAULT_SITES };
    for (const [k, v] of Object.entries(sites)) {
      if (!acttd.isSiteKey(k))
        return res.status(400).json({ success: false, message: `Service inconnu : ${k}` });
      if (!acttd.isState(v))
        return res.status(400).json({ success: false, message: `Statut invalide pour ${k} : ${v}` });
      next[k] = v;
    }
    cur.sites = next;
  }

  if (buttons !== undefined) {
    if (!buttons || typeof buttons !== "object" || Array.isArray(buttons))
      return res.status(400).json({ success: false, message: "buttons doit être un objet" });
    const next = {};
    for (const [k, v] of Object.entries(buttons)) {
      const key = String(k).trim();
      if (!key) return res.status(400).json({ success: false, message: "Identifiant de bouton vide" });
      if (!acttd.isState(v))
        return res.status(400).json({ success: false, message: `Statut invalide pour ${key} : ${v}` });
      next[key] = v;
    }
    cur.buttons = next;
  }

  cur.updatedAt = Date.now();
  cur.updatedBy = req.currentUser.name;
  saveActtd(cur);

  const changed = acttd.SITE_KEYS.filter((k) => cur.sites[k] !== "active");
  const detail = changed.length
    ? `${changed.length}/${acttd.SITE_KEYS.length} services non actifs : ` +
      changed.map((k) => `${k}→${cur.sites[k]}`).join(", ") +
      ` · boutons : ${Object.keys(cur.buttons).length}`
    : `Tous les services actifs · boutons : ${Object.keys(cur.buttons).length}`;
  logActivity(
    req.currentUser.id,
    "profile_edited",
    `Statuts ACTTD : ${detail}`,
    req.currentUser.id,
    req.currentUser.name,
  );
  res.json({ success: true, status: cur });
});

// Reset complet (superadmin) — tous les services actifs, boutons effacés
app.delete("/api/acttd", requireSuperAdmin, (req, res) => {
  const fresh = {
    sites: { ...ACTTD_DEFAULT_SITES },
    buttons: {},
    updatedAt: Date.now(),
    updatedBy: req.currentUser.name,
  };
  saveActtd(fresh);
  logActivity(
    req.currentUser.id,
    "profile_edited",
    `Statuts ACTTD réinitialisés (${acttd.SITE_KEYS.length} services actifs)`,
    req.currentUser.id,
    req.currentUser.name,
  );
  res.json({ success: true, status: fresh });
});

// ══════════════════════════════════════════════════════
//  INCIDENTS — Historique des incidents/maintenances
// ══════════════════════════════════════════════════════
const INCIDENTS_FILE = path.join(ROOT_DIR, "tools", "devmode", "server", "incidents", "incidents.json");

function loadIncidents() {
  try {
    return JSON.parse(fs.readFileSync(INCIDENTS_FILE, "utf8"));
  } catch {
    return [];
  }
}
function saveIncidents(data) {
  fs.mkdirSync(path.dirname(INCIDENTS_FILE), { recursive: true });
  fs.writeFileSync(INCIDENTS_FILE, JSON.stringify(data, null, 2));
}

// Lecture publique
app.get("/api/incidents", (req, res) => {
  const all = loadIncidents();
  const limit = Number(req.query.limit) || 50;
  res.json(all.slice(0, limit));
});

// Créer un incident (admin+)
app.post("/api/incidents", requireAdmin, (req, res) => {
  const { title, severity, services, message } = req.body;
  if (!title || !severity)
    return res
      .status(400)
      .json({ success: false, message: "title et severity requis" });
  const inc = {
    id: uuidv4(),
    title,
    severity: severity || "minor",
    services: services || [],
    createdAt: Date.now(),
    resolvedAt: null,
    createdBy: req.currentUser.name,
    updates: message
      ? [{ timestamp: Date.now(), status: "investigating", message }]
      : [],
  };
  const all = loadIncidents();
  all.unshift(inc);
  saveIncidents(all);
  res.json({ success: true, incident: inc });
});

// Ajouter une mise à jour à un incident (admin+)
app.post("/api/incidents/:id/updates", requireAdmin, (req, res) => {
  const all = loadIncidents();
  const inc = all.find((i) => i.id === req.params.id);
  if (!inc)
    return res
      .status(404)
      .json({ success: false, message: "Incident introuvable" });
  const { status, message } = req.body;
  if (!status || !message)
    return res
      .status(400)
      .json({ success: false, message: "status et message requis" });
  inc.updates.push({
    timestamp: Date.now(),
    status,
    message,
    by: req.currentUser.name,
  });
  if (status === "resolved") inc.resolvedAt = Date.now();
  saveIncidents(all);
  res.json({ success: true, incident: inc });
});

// Supprimer un incident (superadmin)
app.delete("/api/incidents/:id", requireSuperAdmin, (req, res) => {
  let all = loadIncidents();
  const before = all.length;
  all = all.filter((i) => i.id !== req.params.id);
  if (all.length === before) return res.status(404).json({ success: false });
  saveIncidents(all);
  res.json({ success: true });
});

// ── Changer le rôle d'un utilisateur (superadmin seulement) ──
const VALID_ROLES = [
  "user",
  "beta_tester",
  "trial_moderateur",
  "moderateur",
  "admin",
  "superadmin",
  "builder",
];
// Suppléments de rôle — builder/beta_tester en plus du rôle principal
app.put("/api/admin/user/:id/supplements", requireSuperAdmin, (req, res) => {
  const u = db.users.find((u) => u.id === req.params.id);
  if (!u)
    return res
      .status(404)
      .json({ success: false, message: "Utilisateur introuvable" });
  const { supplements } = req.body;
  if (!Array.isArray(supplements))
    return res
      .status(400)
      .json({ success: false, message: "supplements doit être un tableau" });
  const VALID_SUPP = ["builder", "beta_tester"];
  u.supplements = supplements.filter((s) => VALID_SUPP.includes(s));
  u.updatedAt = Date.now();
  saveDB();
  logActivity(
    u.id,
    "role_changed",
    `Suppléments mis à jour : [${u.supplements.join(", ")}]`,
    req.currentUser.id,
    req.currentUser.name,
  );
  res.json({ success: true, supplements: u.supplements });
});

// requireAuth seulement : la règle fine (super admin, + amorçage du premier super admin)
// est appliquée dans le gestionnaire, sinon l'amorçage serait refusé par le middleware.
app.put("/api/admin/user/:id/role", requireAuth, (req, res) => {
  const u = db.users.find((u) => u.id === req.params.id);
  if (!u)
    return res
      .status(404)
      .json({ success: false, message: "Utilisateur introuvable" });
  const { role } = req.body;
  if (!VALID_ROLES.includes(role))
    return res.status(400).json({ success: false, message: "Rôle invalide" });
  // Seul un super admin peut promouvoir vers super admin ou builder.
  // Exception d'amorçage : tant qu'AUCUN super admin/builder n'existe, un admin
  // peut se promouvoir lui-même (sinon la plateforme resterait sans super admin).
  if (["superadmin", "builder"].includes(role) && !roles.SUPERADMIN_ROLES.includes(req.currentUser.role)) {
    const hasSuper = (db.users || []).some((x) => roles.SUPERADMIN_ROLES.includes(x.role));
    const selfBootstrap = String(u.id) === String(req.currentUser.id) && !hasSuper;
    if (!selfBootstrap)
      return res.status(403).json({ success: false, message: "Seul un super admin peut attribuer ce rôle" });
  }
  const oldRole = u.role;
  u.role = role;
  u.updatedAt = Date.now();
  saveDB();
  saveUserFile(u);
  logActivity(
    u.id,
    "role_changed",
    `Rôle changé : ${oldRole} → ${role} (par ${req.currentUser.name})`,
    req.currentUser.id,
    req.currentUser.name,
  );
  res.json({ success: true, user: { id: u.id, name: u.name, role: u.role } });
});

// ══════════════════════════════════════════════════════
//  T012 — GESTION DES SERVICES PAR PERSONNEL
// ══════════════════════════════════════════════════════
const STAFF_FILE = path.join(ROOT_DIR, "tools", "devmode", "server", "services-staff.json");
function readStaff() {
  try {
    return JSON.parse(fs.readFileSync(STAFF_FILE, "utf8"));
  } catch {
    return { skybot: [], patience: [], sertourn: [], skymail: [] };
  }
}
function writeStaff(d) {
  fs.writeFileSync(STAFF_FILE, JSON.stringify(d, null, 2));
}

app.get("/api/services/staff", requireAdmin, (req, res) => {
  res.json({ success: true, staff: readStaff() });
});

app.put("/api/services/staff", requireAdmin, (req, res) => {
  const { service, userId, action } = req.body;
  const VALID = ["skybot", "patience", "sertourn", "skymail"];
  if (!VALID.includes(service))
    return res
      .status(400)
      .json({ success: false, message: "Service invalide" });
  const staff = readStaff();
  if (!Array.isArray(staff[service])) staff[service] = [];
  if (action === "add") {
    if (!staff[service].includes(userId)) staff[service].push(userId);
  } else if (action === "remove") {
    staff[service] = staff[service].filter((id) => id !== userId);
  }
  writeStaff(staff);
  logActivity(
    `Staff ${action}: user ${userId} → ${service}`,
    req.currentUser?.id,
    req.currentUser?.name,
  );
  res.json({ success: true, staff });
});

// ══════════════════════════════════════════════════════
//  ROUTES PORTAIL — sous-pages par service
// ══════════════════════════════════════════════════════
const VALID_SERVICES = ["skybot", "patience", "sertourn", "tournely"];
const VALID_SECTIONS = ["logs", "support", "acceptations"];

app.get("/portal/:service/:section", (req, res) => {
  const { service, section } = req.params;
  if (!VALID_SERVICES.includes(service) || !VALID_SECTIONS.includes(section))
    return res.redirect(i18n.withHl("/service.html", i18n.getLang(req)));
  res.sendFile(path.resolve("public", "portal", "panel.html"));
});

// ══════════════════════════════════════════════════════
//  (Route / gérée plus haut : sert la page d'accueil page/index.html)
// ══════════════════════════════════════════════════════
//  SSO — Single Sign-On entre les services
//  POST /api/sso/grant  : génère un grant temporaire depuis une session valide
//  GET  /api/sso/verify : échange un grant contre des infos utilisateur
// ══════════════════════════════════════════════════════
const ssoGrants = new Map(); // grantId → { userId, role, issuedAt, expiresAt }

// POST /api/sso/grant — crée un token SSO à partir d'une session authentifiée
app.post("/api/sso/grant", requireAuth, (req, res) => {
  const u = req.currentUser;
  const gid = uuidv4();
  ssoGrants.set(gid, {
    userId: u.id,
    role: u.role || "user",
    name: u.name,
    email: u.email,
    issuedAt: Date.now(),
    expiresAt: Date.now() + 5 * 60 * 1000, // 5 minutes
  });
  // Nettoyage paresseux des grants expirés
  for (const [k, v] of ssoGrants) {
    if (Date.now() > v.expiresAt) ssoGrants.delete(k);
  }
  console.log(`[SSO] Grant créé pour ${u.name} (${u.id}) — gid=${gid}`);
  res.json({
    success: true,
    grant: gid,
    expiresAt: Date.now() + 5 * 60 * 1000,
  });
});

// GET /api/sso/verify?grant=xxx — vérifie un grant et retourne une vraie session
app.get("/api/sso/verify", (req, res) => {
  const { grant } = req.query;
  if (!grant)
    return res.status(400).json({ success: false, message: "Grant manquant" });
  const g = ssoGrants.get(grant);
  if (!g)
    return res
      .status(400)
      .json({ success: false, message: "Grant invalide ou déjà utilisé" });
  if (Date.now() > g.expiresAt) {
    ssoGrants.delete(grant);
    return res.status(400).json({ success: false, message: "Grant expiré" });
  }
  ssoGrants.delete(grant); // one-time use
  const user = db.users.find((u) => u.id === g.userId);
  if (!user || user.banned)
    return res
      .status(403)
      .json({ success: false, message: "Compte invalide ou banni" });
  const token = createSession(user.id, user.role || "user");
  console.log(
    `[SSO] Grant consommé pour ${user.name} — nouvelle session créée`,
  );
  res.json({
    success: true,
    token,
    role: user.role || "user",
    user: {
      id: user.id,
      name: user.name,
      email: user.email,
      role: user.role || "user",
    },
  });
});

// GET /api/sso/status — vérifie si connecté et retourne les infos pour nav inter-services
app.get("/api/sso/status", requireAuth, (req, res) => {
  const u = req.currentUser;
  res.json({
    success: true,
    loggedIn: true,
    user: { id: u.id, name: u.name, role: u.role || "user" },
  });
});

// ══════════════════════════════════════════════════════
//  DISCORD BOT — Routes pour le bot /admin
// ══════════════════════════════════════════════════════

// ══════════════════════════════════════════════════════
//  DISCORD BOT — Accès par discordId → userId (staff)
// ══════════════════════════════════════════════════════

// Fichier de sauvegarde dédié — indépendant de database.json
const BA_BACKUP_PATH = path.join(DATA_DIR, "botaccess.json");

function saveBotAccessBackup() {
  try {
    const data = {
      _info: "Sauvegarde des accès bot portal — ne pas supprimer",
      _updatedAt: new Date().toISOString(),
      entries: db.botAccess || {},
    };
    fs.writeFileSync(BA_BACKUP_PATH, JSON.stringify(data, null, 2));
  } catch (e) {
    console.warn("[BotAccess] Erreur sauvegarde backup:", e.message);
  }
}

function loadBotAccessBackup() {
  try {
    if (!fs.existsSync(BA_BACKUP_PATH)) return null;
    const raw = JSON.parse(fs.readFileSync(BA_BACKUP_PATH, "utf8"));
    return raw.entries || null;
  } catch {
    return null;
  }
}

// Structure botAccess : { discordId: { userId, identity } }
if (!db.botAccess) {
  db.botAccess = {};
  saveDB();
}

// Migration : ancienne structure string → nouvelle structure objet
let botAccessMigrated = false;
Object.entries(db.botAccess).forEach(([discordId, val]) => {
  if (typeof val === "string") {
    db.botAccess[discordId] = { userId: val, identity: "LEGACY_CODE" };
    botAccessMigrated = true;
  }
});
if (botAccessMigrated) {
  saveDB();
  console.log(
    "[BotAccess] Migration vers structure {userId,identity} effectuée",
  );
}

// ── Restauration depuis backup si db.botAccess est vide mais backup existe ──
if (Object.keys(db.botAccess).length === 0) {
  const backup = loadBotAccessBackup();
  if (backup && Object.keys(backup).length > 0) {
    db.botAccess = backup;
    saveDB();
    console.log(
      `[BotAccess] ✅ ${Object.keys(backup).length} accès bot restaurés depuis botaccess.json`,
    );
  }
}

// Écriture du backup initial (pour créer/syncer le fichier si absent)
saveBotAccessBackup();

// Custom commands SkyBot (globales, approuvées par admin)
if (!db.skybotCustomCommands) {
  db.skybotCustomCommands = [];
  saveDB();
}
// Messages personnalisés stockés par fichier utilisateur (users/{id}/database/skybot-messages.json)

// Conserver db.superAdmins pour compatibilité legacy
if (!db.superAdmins) db.superAdmins = {};

// ── Middleware bot : discordId + identity → trouve l'utilisateur TournAdmin lié ──
function verifyBot(req, res, next) {
  const { discordId, identity, serverSecret } = req.body;

  if (!discordId || !serverSecret)
    return res
      .status(400)
      .json({ success: false, error: "Paramètres manquants" });

  if (serverSecret !== SERVER_SECRET) {
    console.warn(`[Bot] ❌ Secret invalide`);
    return res.status(403).json({ success: false, error: "Secret invalide" });
  }

  const entry = db.botAccess[discordId];
  if (!entry) {
    console.warn(`[Bot] Accès refusé — discordId=${discordId} non lié`);
    return res
      .status(403)
      .json({
        success: false,
        error:
          "Discord ID non autorisé. Demandez à un super admin de lier votre compte.",
      });
  }

  // Vérification du code identity si fourni et si pas un code legacy
  if (
    identity &&
    entry.identity &&
    entry.identity !== "LEGACY_CODE" &&
    entry.identity !== identity
  ) {
    console.warn(`[Bot] ❌ Code identity incorrect — discordId=${discordId}`);
    return res
      .status(403)
      .json({ success: false, error: "Code d'identité incorrect." });
  }

  const linkedUser = db.users.find((u) => u.id === entry.userId);
  if (!linkedUser || linkedUser.banned) {
    console.warn(
      `[Bot] Utilisateur lié introuvable ou banni — userId=${entry.userId}`,
    );
    return res
      .status(403)
      .json({
        success: false,
        error: "Utilisateur lié introuvable ou suspendu.",
      });
  }

  const ADMIN_ROLES = [
    "admin",
    "superadmin",
    "builder",
    "moderateur",
    "trial_moderateur",
  ];
  if (!ADMIN_ROLES.includes(linkedUser.role)) {
    return res
      .status(403)
      .json({
        success: false,
        error: "Rôle insuffisant pour accéder au panel.",
      });
  }

  const isSuperAdmin = ["superadmin", "builder"].includes(linkedUser.role);
  req.botSession = {
    discordId,
    userId: linkedUser.id,
    user: linkedUser,
    isSuperAdmin,
  };
  next();
}

// ── GET /api/admin/bot-access — liste des liens discordId → user ──
app.get("/api/admin/bot-access", requireAdmin, (req, res) => {
  const entries = Object.entries(db.botAccess || {}).map(
    ([discordId, entry]) => {
      const userId = typeof entry === "object" ? entry.userId : entry;
      const identity = typeof entry === "object" ? entry.identity : "";
      const user = db.users.find((u) => u.id === userId);
      return {
        discordId,
        userId,
        identity,
        name: user?.name || "?",
        role: user?.role || "?",
      };
    },
  );
  res.json({ success: true, entries });
});

// ── POST /api/admin/bot-access — lier discordId à un userId + identity ──
app.post("/api/admin/bot-access", requireSuperAdmin, (req, res) => {
  const { discordId, userId, identity } = req.body;
  if (!discordId || !userId)
    return res
      .status(400)
      .json({ success: false, message: "discordId + userId requis" });
  if (!identity)
    return res
      .status(400)
      .json({ success: false, message: "Code identity requis" });
  if (!/^\d{17,20}$/.test(discordId))
    return res
      .status(400)
      .json({ success: false, message: "discordId invalide (17-20 chiffres)" });
  const user = db.users.find((u) => u.id === userId);
  if (!user)
    return res
      .status(404)
      .json({ success: false, message: "Utilisateur introuvable" });
  if (!db.botAccess) db.botAccess = {};
  db.botAccess[discordId] = {
    userId,
    identity,
    addedAt: new Date().toISOString(),
    addedBy: req.currentUser.id,
  };
  saveDB();
  saveBotAccessBackup();
  logActivity(
    req.currentUser.id,
    "profile_edited",
    `Accès bot lié : Discord ${discordId} → ${user.name} (identity: ${identity})`,
    req.currentUser.id,
    req.currentUser.name,
  );
  res.json({
    success: true,
    entry: { discordId, userId, identity, name: user.name, role: user.role },
  });
});

// ── DELETE /api/admin/bot-access/:discordId — supprimer un lien ──
app.delete(
  "/api/admin/bot-access/:discordId",
  requireSuperAdmin,
  (req, res) => {
    if (!db.botAccess) db.botAccess = {};
    delete db.botAccess[req.params.discordId];
    saveDB();
    saveBotAccessBackup();
    res.json({ success: true });
  },
);

// ── GET /api/admin/bot-access/backup-status — état du backup ──
app.get("/api/admin/bot-access/backup-status", requireAdmin, (req, res) => {
  try {
    const exists = fs.existsSync(BA_BACKUP_PATH);
    if (!exists)
      return res.json({
        success: true,
        exists: false,
        count: 0,
        updatedAt: null,
      });
    const raw = JSON.parse(fs.readFileSync(BA_BACKUP_PATH, "utf8"));
    res.json({
      success: true,
      exists: true,
      count: Object.keys(raw.entries || {}).length,
      updatedAt: raw._updatedAt,
    });
  } catch (e) {
    res.json({ success: false, exists: false, count: 0, updatedAt: null });
  }
});

// ══════════════════════════════════════════════════════
//  CRÉATION DIRECTE D'UTILISATEUR (SuperAdmin)
// ══════════════════════════════════════════════════════

app.post("/api/admin/create-user", requireSuperAdmin, (req, res) => {
  const { name, email, password, role, services } = req.body;
  if (!name || !email || !password)
    return res
      .status(400)
      .json({ success: false, message: "Nom, email et mot de passe requis" });
  if (db.users.find((u) => u.email === email.trim().toLowerCase()))
    return res
      .status(400)
      .json({ success: false, message: "Email déjà utilisé" });
  if (db.users.find((u) => u.name === name.trim()))
    return res
      .status(400)
      .json({ success: false, message: "Pseudo déjà utilisé" });

  // Token d'invitation à 24 caractères alphanumériques
  const chars =
    "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";
  const inviteToken = Array.from(
    { length: 24 },
    () => chars[Math.floor(Math.random() * chars.length)],
  ).join("");

  const newUser = {
    id: uuidv4(),
    name: name.trim(),
    email: email.trim().toLowerCase(),
    password,
    role: role || "user",
    services: Array.isArray(services) ? services : [],
    createdAt: Date.now(),
    createdBy: req.currentUser.id,
    banned: false,
    skipVerification: false,
    inviteToken,
    inviteUsed: false,
    inviteExpiresAt: Date.now() + 7 * 24 * 60 * 60 * 1000,
    avatar: null,
    bio: "",
  };
  db.users.push(newUser);
  saveDB();
  ensureUserFolders(newUser.id);
  saveUserFile(newUser);
  logActivity(
    newUser.id,
    "account_created",
    `Compte créé directement par ${req.currentUser.name}`,
    req.currentUser.id,
    req.currentUser.name,
  );

  const origin = req.headers.origin || req.headers.host || SERVER_URL;
  const base = origin.startsWith("http") ? origin : `https://${origin}`;
  res.json({
    success: true,
    user: {
      id: newUser.id,
      name: newUser.name,
      email: newUser.email,
      role: newUser.role,
    },
    inviteToken,
    inviteLink: `${base}/auto-login.html?invite=${inviteToken}`,
  });
});

// ── Utiliser un lien d'invitation ──
app.get("/api/invite/:token", (req, res) => {
  const user = db.users.find((u) => u.inviteToken === req.params.token);
  if (!user)
    return res
      .status(404)
      .json({ success: false, message: "Lien d'invitation invalide" });
  if (user.inviteUsed)
    return res
      .status(400)
      .json({ success: false, message: "Lien déjà utilisé" });
  if (user.inviteExpiresAt && Date.now() > user.inviteExpiresAt)
    return res
      .status(400)
      .json({ success: false, message: "Lien expiré (valide 7 jours)" });
  user.inviteUsed = true;
  user.inviteUsedAt = Date.now();
  saveDB();
  ensureUserFolders(user.id);
  const token = createSession(user.id, user.role || "user");
  logActivity(
    user.id,
    "login",
    `Première connexion via lien d'invitation`,
    user.id,
    user.name,
  );
  res.json({
    success: true,
    token,
    role: user.role || "user",
    user: {
      id: user.id,
      name: user.name,
      email: user.email,
      role: user.role || "user",
      services: user.services || [],
    },
  });
});

// ══════════════════════════════════════════════════════
//  DEMANDES D'ACCÈS AUX SERVICES (modo/trial_modo)
// ══════════════════════════════════════════════════════

if (!db.serviceRequests) {
  db.serviceRequests = [];
  saveDB();
}

app.get("/api/service-requests", requireAdmin, (req, res) => {
  res.json({ success: true, requests: db.serviceRequests || [] });
});

app.post("/api/service-requests", requireAuth, (req, res) => {
  const u = req.currentUser;
  const { service, message } = req.body;
  if (!service)
    return res.status(400).json({ success: false, message: "Service requis" });
  const existing = (db.serviceRequests || []).find(
    (r) => r.userId === u.id && r.service === service && r.status === "pending",
  );
  if (existing)
    return res
      .status(400)
      .json({
        success: false,
        message: "Demande déjà en cours pour ce service",
      });
  const reqObj = {
    id: uuidv4(),
    userId: u.id,
    userName: u.name,
    service,
    message: (message || "").substring(0, 300),
    status: "pending",
    createdAt: Date.now(),
  };
  if (!db.serviceRequests) db.serviceRequests = [];
  db.serviceRequests.push(reqObj);
  saveDB();
  logActivity(
    u.id,
    "profile_edited",
    `Demande d'accès au service ${service}`,
    u.id,
    u.name,
  );
  res.json({ success: true });
});

app.put("/api/service-requests/:id/approve", requireAdmin, (req, res) => {
  const r = (db.serviceRequests || []).find((r) => r.id === req.params.id);
  if (!r)
    return res
      .status(404)
      .json({ success: false, message: "Demande introuvable" });
  r.status = "approved";
  r.reviewedAt = Date.now();
  r.reviewedBy = req.currentUser.name;
  if (!db.servicesStaff) db.servicesStaff = {};
  if (!db.servicesStaff[r.service]) db.servicesStaff[r.service] = [];
  if (!db.servicesStaff[r.service].includes(r.userId))
    db.servicesStaff[r.service].push(r.userId);
  saveDB();
  logActivity(
    r.userId,
    "role_changed",
    `Accès service ${r.service} approuvé par ${req.currentUser.name}`,
    req.currentUser.id,
    req.currentUser.name,
  );
  res.json({ success: true });
});

app.put("/api/service-requests/:id/reject", requireAdmin, (req, res) => {
  const r = (db.serviceRequests || []).find((r) => r.id === req.params.id);
  if (!r)
    return res
      .status(404)
      .json({ success: false, message: "Demande introuvable" });
  r.status = "rejected";
  r.reviewedAt = Date.now();
  r.reviewedBy = req.currentUser.name;
  if (req.body.reason) r.reason = String(req.body.reason).substring(0, 200);
  saveDB();
  logActivity(
    r.userId,
    "profile_edited",
    `Demande d'accès ${r.service} refusée par ${req.currentUser.name}`,
    req.currentUser.id,
    req.currentUser.name,
  );
  res.json({ success: true });
});

// ══════════════════════════════════════════════════════
//  T004 — REGISTRE DES SERVICES (users connectés par service)
// ══════════════════════════════════════════════════════

// GET /api/services/registry — liste des users connectés à chaque service
app.get("/api/services/registry", requireAdmin, (req, res) => {
  const registry = {};
  SERVICES_LIST.forEach((svc) => {
    registry[svc] = db.users
      .filter((u) => Array.isArray(u.services) && u.services.includes(svc))
      .map((u) => ({
        id: u.id,
        name: u.name || u.username,
        email: u.email,
        role: u.role || "user",
        banned: u.banned || false,
      }));
  });
  res.json({ success: true, registry, services: SERVICES_LIST });
});

// ── Demandes de modération de service (modo → demande d'être staff sur un service) ──
// POST /api/services/staff-request
app.post("/api/services/staff-request", requireModerator, (req, res) => {
  const u = req.currentUser;
  const { service, message } = req.body;
  if (!service || !SERVICES_LIST.includes(service))
    return res
      .status(400)
      .json({ success: false, message: "Service invalide" });
  const staff = readStaff();
  if ((staff[service] || []).includes(u.id))
    return res
      .status(400)
      .json({ success: false, message: "Vous êtes déjà staff sur ce service" });
  if (!db.staffRequests) db.staffRequests = [];
  const existing = db.staffRequests.find(
    (r) => r.userId === u.id && r.service === service && r.status === "pending",
  );
  if (existing)
    return res
      .status(400)
      .json({ success: false, message: "Demande déjà en cours" });
  const reqObj = {
    id: uuidv4(),
    type: "staff",
    userId: u.id,
    userName: u.name || u.username,
    userRole: u.role,
    service,
    message: (message || "").substring(0, 300),
    status: "pending",
    createdAt: Date.now(),
  };
  db.staffRequests.push(reqObj);
  saveDB();
  console.log(`[StaffRequest] ${u.name} demande accès staff → ${service}`);
  res.json({ success: true });
});

// GET /api/services/staff-requests
app.get("/api/services/staff-requests", requireAdmin, (req, res) => {
  res.json({ success: true, requests: db.staffRequests || [] });
});

// PUT /api/services/staff-requests/:id/approve
app.put(
  "/api/services/staff-requests/:id/approve",
  requireAdmin,
  (req, res) => {
    if (!db.staffRequests) return res.status(404).json({ success: false });
    const r = db.staffRequests.find((r) => r.id === req.params.id);
    if (!r)
      return res
        .status(404)
        .json({ success: false, message: "Demande introuvable" });
    r.status = "approved";
    r.reviewedAt = Date.now();
    r.reviewedBy = req.currentUser.name;
    const staff = readStaff();
    if (!staff[r.service]) staff[r.service] = [];
    if (!staff[r.service].includes(r.userId)) staff[r.service].push(r.userId);
    writeStaff(staff);
    saveDB();
    logActivity(
      r.userId,
      "role_changed",
      `Staff service ${r.service} approuvé par ${req.currentUser.name}`,
      req.currentUser.id,
      req.currentUser.name,
    );
    res.json({ success: true });
  },
);

// PUT /api/services/staff-requests/:id/reject
app.put("/api/services/staff-requests/:id/reject", requireAdmin, (req, res) => {
  if (!db.staffRequests) return res.status(404).json({ success: false });
  const r = db.staffRequests.find((r) => r.id === req.params.id);
  if (!r)
    return res
      .status(404)
      .json({ success: false, message: "Demande introuvable" });
  r.status = "rejected";
  r.reviewedAt = Date.now();
  r.reviewedBy = req.currentUser.name;
  if (req.body.reason) r.reason = String(req.body.reason).substring(0, 200);
  saveDB();
  logActivity(
    r.userId,
    "profile_edited",
    `Staff service ${r.service} refusé par ${req.currentUser.name}`,
    req.currentUser.id,
    req.currentUser.name,
  );
  res.json({ success: true });
});

// GET /api/services/my-staff — services où l'utilisateur est staff
app.get("/api/services/my-staff", requireModerator, (req, res) => {
  const staff = readStaff();
  const myServices = SERVICES_LIST.filter((svc) =>
    (staff[svc] || []).includes(req.currentUser.id),
  );
  const myRequests = (db.staffRequests || []).filter(
    (r) => r.userId === req.currentUser.id,
  );
  res.json({ success: true, services: myServices, requests: myRequests });
});

// ══════════════════════════════════════════════════════
//  SKYBOT MANAGER — Gestion des bots par utilisateur
// ══════════════════════════════════════════════════════

// GET  /api/admin/bots/status — statut de tous les bots
app.get("/api/admin/bots/status", requireAdmin, (req, res) => {
  res.json({ success: true, status: skybotManager.getAllStatus() });
});

// GET  /api/admin/bots/:userId/logs — logs d'un bot
app.get("/api/admin/bots/:userId/logs", requireAdmin, (req, res) => {
  res.json({ success: true, ...skybotManager.getBotStatus(req.params.userId) });
});

// POST /api/admin/bots/:userId/start
app.post("/api/admin/bots/:userId/start", requireAdmin, (req, res) => {
  const result = skybotManager.startBot(req.params.userId);
  res.json(result);
});

// POST /api/admin/bots/:userId/stop
app.post("/api/admin/bots/:userId/stop", requireAdmin, (req, res) => {
  const result = skybotManager.stopBot(req.params.userId);
  res.json(result);
});

// POST /api/admin/bots/:userId/restart
app.post("/api/admin/bots/:userId/restart", requireAdmin, async (req, res) => {
  const result = await skybotManager.restartBot(req.params.userId);
  res.json(result);
});

// ── GET /api/services/configs — configs des services (depuis fichiers JSON) ──
app.get("/api/services/configs", (req, res) => {
  const configs = {};
  ["skybot", "patiencenaw", "sertourn"].forEach((svc) => {
    try {
      const cfgPath = path.join("services", svc, "config.json");
      if (fs.existsSync(cfgPath))
        configs[svc] = JSON.parse(fs.readFileSync(cfgPath, "utf8"));
    } catch {}
  });
  res.json({ success: true, configs });
});

// POST /admin/statusadmin — vérifie accès admin via Discord
app.post("/admin/statusadmin", verifyBot, (req, res) => {
  const u = req.botSession.user;
  console.log(
    `[Bot] ✅ Admin validé — discordId=${req.botSession.discordId} user=${u.name} role=${u.role}`,
  );
  res.json({
    success: true,
    connected: true,
    isSuperAdmin: req.botSession.isSuperAdmin,
    userName: u.name,
    userRole: u.role,
    logs: [],
  });
});

// POST /admin/generate-link — génère un lien temporaire 15 min lié à l'utilisateur TournAdmin
app.post("/admin/generate-link", verifyBot, (req, res) => {
  const linkedUser = req.botSession.user;

  // Purge tokens expirés
  for (const [k, v] of tempTokens) {
    if (Date.now() > v.expiresAt) tempTokens.delete(k);
  }

  const tempToken = uuidv4();
  tempTokens.set(tempToken, {
    userId: linkedUser.id,
    isSuperAdmin: req.botSession.isSuperAdmin,
    expiresAt: Date.now() + 15 * 60 * 1000,
  });

  const link = `${SERVER_URL}/auto-login.html?token=${tempToken}`;
  console.log(
    `[Bot] 🔗 Lien généré pour ${linkedUser.name} (discord:${req.botSession.discordId})`,
  );
  res.json({ success: true, link, userName: linkedUser.name });
});

// GET /api/discord-login — valide le token temp et crée une vraie session
app.get("/api/discord-login", (req, res) => {
  const { token } = req.query;
  if (!token)
    return res.status(400).json({ success: false, message: "Token manquant." });

  const entry = tempTokens.get(token);
  if (!entry)
    return res
      .status(400)
      .json({ success: false, message: "Lien invalide ou déjà utilisé." });
  if (Date.now() > entry.expiresAt) {
    tempTokens.delete(token);
    return res
      .status(400)
      .json({ success: false, message: "Lien expiré (10 min)." });
  }

  tempTokens.delete(token); // one-time use

  const user = db.users.find((u) => u.id === entry.userId);
  if (!user || user.banned)
    return res
      .status(403)
      .json({ success: false, message: "Compte invalide ou banni." });

  const sessionToken = createSession(user.id, user.role || "admin");
  logActivity(
    user.id,
    "login",
    "Connexion via lien Discord bot",
    user.id,
    user.name,
  );
  console.log(`[Bot] ✅ Login Discord pour ${user.name}`);

  res.json({ success: true, token: sessionToken, role: user.role || "admin" });
});

// POST /api/me/discord — lie un compte Discord à un utilisateur
app.post("/api/me/discord", requireAuth, (req, res) => {
  const u = req.currentUser;
  const { discordId, discordIdentity } = req.body;
  if (discordId !== undefined) u.discordId = String(discordId).trim();
  if (discordIdentity !== undefined)
    u.discordIdentity = String(discordIdentity).trim();
  saveDB();
  saveUserFile(u);
  res.json({
    success: true,
    discordId: u.discordId,
    discordIdentity: u.discordIdentity,
  });
});

// ══════════════════════════════════════════════════════
//  BOT SETTINGS
// ══════════════════════════════════════════════════════

// Paramètres bot de l'utilisateur connecté
app.get("/api/bot-settings/:service", requireAuth, (req, res) => {
  const settings =
    (req.currentUser.botSettings || {})[req.params.service] || {};
  res.json({ success: true, settings });
});

app.post("/api/bot-settings/:service", requireAuth, (req, res) => {
  const u = req.currentUser;
  if (!u.botSettings) u.botSettings = {};
  u.botSettings[req.params.service] = req.body;
  saveDB();
  saveUserFile(u);
  res.json({ success: true });
});

// Paramètres globaux bot (admin)
app.get("/api/admin/bot-global/:service", requireAdmin, (req, res) => {
  res.json({
    success: true,
    settings: (db.botGlobalSettings || {})[req.params.service] || {},
  });
});

app.post("/api/admin/bot-global/:service", requireAdmin, (req, res) => {
  if (!db.botGlobalSettings) db.botGlobalSettings = {};
  db.botGlobalSettings[req.params.service] = req.body;
  saveDB();
  res.json({ success: true });
});

// Liste des utilisateurs avec leurs settings bot (admin)
app.get("/api/admin/bot-users/:service", requireAdmin, (req, res) => {
  const list = db.users.map((u) => ({
    id: u.id,
    name: u.name,
    email: u.email,
    role: u.role || "user",
    settings: (u.botSettings || {})[req.params.service] || {},
  }));
  res.json({ success: true, users: list });
});

// ══════════════════════════════════════════════════════
//  T015 — FICHIERS ENV PAR UTILISATEUR
// ══════════════════════════════════════════════════════

function parseEnvFile(content) {
  const obj = {};
  content.split("\n").forEach((line) => {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) return;
    const eqIdx = trimmed.indexOf("=");
    if (eqIdx === -1) return;
    const key = trimmed.slice(0, eqIdx).trim();
    const val = trimmed.slice(eqIdx + 1).trim();
    obj[key] = val;
  });
  return obj;
}

function serializeEnvFile(obj) {
  return (
    Object.entries(obj)
      .map(([k, v]) => `${k}=${v}`)
      .join("\n") + "\n"
  );
}

// Lire les variables ENV d'un service pour l'utilisateur connecté
app.get("/api/me/env/:service", requireAuth, (req, res) => {
  const { service } = req.params;
  if (!SERVICES_LIST.includes(service))
    return res
      .status(400)
      .json({ success: false, message: "Service invalide" });
  const uid = req.currentUser.id;
  const envPath = path.join(getUserDir(uid), "env", `${service}.env`);
  ensureUserFolders(uid);
  try {
    // Restauration automatique depuis skybot.json si le .env a disparu
    if (service === "skybot" && !fs.existsSync(envPath)) {
      const skybotData = _loadSkybotData(uid);
      if (
        skybotData.botConfig &&
        Object.keys(skybotData.botConfig).length > 0
      ) {
        const restored = Object.entries(skybotData.botConfig)
          .map(([k, v]) => `${k}=${v}`)
          .join("\n");
        fs.writeFileSync(envPath, restored);
        console.log(
          `[BotConfig] ✅ skybot.env restauré depuis DB pour user=${uid}`,
        );
      }
    }
    const content = fs.existsSync(envPath)
      ? fs.readFileSync(envPath, "utf8")
      : "";
    const vars = parseEnvFile(content);
    res.json({
      success: true,
      service,
      vars,
      raw: content,
      restoredFromDB: !fs.existsSync(envPath) ? false : undefined,
    });
  } catch (e) {
    res.status(500).json({ success: false, message: e.message });
  }
});

// Écrire les variables ENV d'un service pour l'utilisateur connecté
app.put("/api/me/env/:service", requireAuth, async (req, res) => {
  const { service } = req.params;
  if (!SERVICES_LIST.includes(service))
    return res
      .status(400)
      .json({ success: false, message: "Service invalide" });
  const uid = req.currentUser.id;
  const { vars, raw } = req.body;
  ensureUserFolders(uid);
  const envPath = path.join(getUserDir(uid), "env", `${service}.env`);
  const content =
    raw !== undefined ? String(raw) : vars ? serializeEnvFile(vars) : "";
  try {
    fs.writeFileSync(envPath, content);
    logActivity(
      uid,
      "profile_edited",
      `Config ENV ${service} mise à jour`,
      uid,
      req.currentUser.name,
    );

    // ── Backup skybot dans la database pour ne jamais perdre la config ──
    if (service === "skybot") {
      const parsed = parseEnvFile(content);
      const skybotData = _loadSkybotData(uid);
      // Sauvegarder seulement les clés pertinentes (pas les vars systèmes vides)
      const relevantKeys = [
        "BOT_TOKEN",
        "DISCORD_TOKEN",
        "CLIENT_ID",
        "GUILD_ID",
        "PREFIX",
      ];
      const botConfig = {};
      relevantKeys.forEach((k) => {
        if (parsed[k]) botConfig[k] = parsed[k];
      });
      if (Object.keys(botConfig).length > 0) {
        skybotData.botConfig = botConfig;
        skybotData.botConfigUpdatedAt = Date.now();
        _saveSkybotData(uid, skybotData);
        console.log(
          `[BotConfig] 💾 Config SkyBot sauvegardée en DB pour user=${uid}`,
        );
      }
      // Redémarrer le bot
      skybotManager
        .restartBot(uid)
        .then((r) =>
          console.log(`[Bot] Restart SkyBot user=${uid}: ${r.message}`),
        )
        .catch((e) => console.warn("[Bot] Restart error:", e.message));
    }

    res.json({ success: true, service, vars: parseEnvFile(content) });
  } catch (e) {
    res.status(500).json({ success: false, message: e.message });
  }
});

// Lire les services actifs de l'utilisateur
app.get("/api/me/services", requireAuth, (req, res) => {
  const u = req.currentUser;
  res.json({
    success: true,
    services: u.services || [],
    serviceConfig: u.serviceConfig || {},
  });
});

// Activer un service pour l'utilisateur connecté
app.post("/api/me/activate-service", requireAuth, (req, res) => {
  const u = req.currentUser;
  const { service } = req.body;
  if (!SERVICES_LIST.includes(service))
    return res
      .status(400)
      .json({ success: false, message: "Service invalide" });
  const dbUser = db.users.find((u2) => u2.id === u.id);
  if (!dbUser)
    return res
      .status(404)
      .json({ success: false, message: "Utilisateur introuvable" });
  if (!dbUser.services) dbUser.services = [];
  if (!dbUser.services.includes(service)) {
    dbUser.services.push(service);
    saveDB();
    logActivity(
      u.id,
      "profile_edited",
      `Service activé : ${service}`,
      u.id,
      u.name,
    );
  }
  res.json({ success: true, services: dbUser.services });
});

// URL du serveur DevMode
app.get("/api/devmode-url", (req, res) => {
  const base = (process.env.SERVER_URL || `http://localhost:3000`).replace(
    /\/+$/,
    "",
  );
  const devUrl = base.replace(/:3000$/, ":3001");
  res.json({ url: devUrl + "/devmode/panel" });
});

// Admin : lire les ENV d'un user spécifique
app.get("/api/admin/user/:id/env/:service", requireAdmin, (req, res) => {
  const { id, service } = req.params;
  if (!SERVICES_LIST.includes(service))
    return res
      .status(400)
      .json({ success: false, message: "Service invalide" });
  const envPath = path.join(getUserDir(id), "env", `${service}.env`);
  try {
    const content = fs.existsSync(envPath)
      ? fs.readFileSync(envPath, "utf8")
      : "";
    res.json({
      success: true,
      service,
      vars: parseEnvFile(content),
      raw: content,
    });
  } catch (e) {
    res.status(500).json({ success: false, message: e.message });
  }
});

// Admin : écrire les ENV d'un user spécifique
app.put("/api/admin/user/:id/env/:service", requireAdmin, (req, res) => {
  const { id, service } = req.params;
  if (!SERVICES_LIST.includes(service))
    return res
      .status(400)
      .json({ success: false, message: "Service invalide" });
  const { vars, raw } = req.body;
  const u = db.users.find((u) => u.id === id);
  if (!u)
    return res
      .status(404)
      .json({ success: false, message: "Utilisateur introuvable" });
  ensureUserFolders(id);
  const envPath = path.join(getUserDir(id), "env", `${service}.env`);
  const content =
    raw !== undefined ? String(raw) : vars ? serializeEnvFile(vars) : "";
  try {
    fs.writeFileSync(envPath, content);
    res.json({ success: true, service, vars: parseEnvFile(content) });
  } catch (e) {
    res.status(500).json({ success: false, message: e.message });
  }
});

// Admin : liste de tous les users avec leurs ENV
app.get("/api/admin/envs/:service", requireAdmin, (req, res) => {
  const { service } = req.params;
  if (!SERVICES_LIST.includes(service))
    return res
      .status(400)
      .json({ success: false, message: "Service invalide" });
  const list = db.users.map((u) => {
    const envPath = path.join(getUserDir(u.id), "env", `${service}.env`);
    const content = fs.existsSync(envPath)
      ? fs.readFileSync(envPath, "utf8")
      : "";
    return {
      id: u.id,
      name: u.name,
      email: u.email,
      role: u.role || "user",
      services: u.services || [],
      vars: parseEnvFile(content),
    };
  });
  res.json({ success: true, service, users: list });
});

// ══════════════════════════════════════════════════════
//  SKYBOT — Routes utilisateur (statut, data, restart)
// ══════════════════════════════════════════════════════

// Statut du bot SkyBot de l'utilisateur connecté
app.get("/api/me/bots/skybot/status", requireAuth, (req, res) => {
  const status = skybotManager.getBotStatus(req.currentUser.id);
  res.json({ success: true, ...status });
});

// Données tournois du bot (skybot.json)
app.get("/api/me/bots/skybot/data", requireAuth, (req, res) => {
  const dataFile = path.join(
    getUserDir(req.currentUser.id),
    "database",
    "skybot.json",
  );
  try {
    const data = fs.existsSync(dataFile)
      ? JSON.parse(fs.readFileSync(dataFile, "utf8"))
      : { tournois: {} };
    res.json({ success: true, data });
  } catch (e) {
    res.status(500).json({ success: false, message: e.message });
  }
});

// Démarrer / Arrêter / Redémarrer son propre bot SkyBot
app.post("/api/me/bots/skybot/restart", requireAuth, async (req, res) => {
  const u = req.currentUser;
  if (!(u.services || []).includes("skybot"))
    return res
      .status(403)
      .json({
        success: false,
        message: "Service SkyBot non activé sur votre compte",
      });
  const result = await skybotManager.restartBot(u.id);
  res.json(result);
});

app.post("/api/me/bots/skybot/start", requireAuth, (req, res) => {
  const u = req.currentUser;
  if (!(u.services || []).includes("skybot"))
    return res
      .status(403)
      .json({ success: false, message: "Service SkyBot non activé" });
  const result = skybotManager.startBot(u.id);
  res.json(result);
});

app.post("/api/me/bots/skybot/stop", requireAuth, (req, res) => {
  const u = req.currentUser;
  if (!(u.services || []).includes("skybot"))
    return res
      .status(403)
      .json({ success: false, message: "Service SkyBot non activé" });
  const result = skybotManager.stopBot(u.id);
  res.json(result);
});

// ══════════════════════════════════════════════════════
//  SKYBOT — Gestion des tournois via dashboard web
// ══════════════════════════════════════════════════════

function _getTournoiFile(userId) {
  return path.join(getUserDir(userId), "database", "skybot.json");
}
function _loadSkybotData(userId) {
  const p = _getTournoiFile(userId);
  try {
    return fs.existsSync(p)
      ? JSON.parse(fs.readFileSync(p, "utf8"))
      : { tournois: {} };
  } catch {
    return { tournois: {} };
  }
}
function _saveSkybotData(userId, data) {
  ensureUserFolders(userId);
  fs.writeFileSync(_getTournoiFile(userId), JSON.stringify(data, null, 2));
}

// ── Restauration au démarrage : si skybot.env manquant mais botConfig présent en DB ──
(function restoreSkybotEnvFiles() {
  let restored = 0;
  (db.users || [])
    .filter((u) => (u.services || []).includes("skybot"))
    .forEach((u) => {
      try {
        const envPath = path.join(getUserDir(u.id), "env", "skybot.env");
        if (!fs.existsSync(envPath)) {
          const data = _loadSkybotData(u.id);
          if (
            data.botConfig &&
            (data.botConfig.BOT_TOKEN || data.botConfig.DISCORD_TOKEN)
          ) {
            ensureUserFolders(u.id);
            const content = Object.entries(data.botConfig)
              .map(([k, v]) => `${k}=${v}`)
              .join("\n");
            fs.writeFileSync(envPath, content);
            restored++;
            console.log(
              `[BotConfig] ✅ Restauré skybot.env depuis DB — user=${u.id} (${u.name || u.email})`,
            );
          }
        }
      } catch (e) {
        console.warn(
          `[BotConfig] Erreur restauration user=${u.id}:`,
          e.message,
        );
      }
    });
  if (restored > 0)
    console.log(
      `[BotConfig] 🔄 ${restored} fichier(s) skybot.env restauré(s) depuis la base de données`,
    );
})();

// GET — liste complète des tournois
app.get("/api/me/tournaments", requireAuth, (req, res) => {
  const data = _loadSkybotData(req.currentUser.id);
  const list = Object.entries(data.tournois || {}).map(([id, t]) => ({
    ...t,
    id,
  }));
  res.json({ success: true, tournaments: list });
});

// POST — créer un tournoi
app.post("/api/me/tournaments", requireAuth, (req, res) => {
  const u = req.currentUser;
  const { nom, date, lien, joueurs, niveau, description } = req.body;
  if (!nom)
    return res.status(400).json({ success: false, message: "Nom requis" });
  const data = _loadSkybotData(u.id);
  if (!data.tournois) data.tournois = {};
  const id = nom.trim();
  if (data.tournois[id])
    return res
      .status(400)
      .json({ success: false, message: "Un tournoi avec ce nom existe déjà" });
  data.tournois[id] = {
    nom: id,
    date: date || "",
    lien: lien || "",
    maxJoueurs: parseInt(joueurs) || 2,
    niveau: niveau || "Starter",
    description: (description || "").substring(0, 300),
    createdAt: Date.now(),
    equipes: {},
  };
  _saveSkybotData(u.id, data);
  logActivity(u.id, "profile_edited", `Tournoi créé : ${id}`, u.id, u.name);
  res.json({ success: true, tournament: { ...data.tournois[id], id } });
});

// PUT — modifier un tournoi
app.put("/api/me/tournaments/:id", requireAuth, (req, res) => {
  const u = req.currentUser;
  const id = decodeURIComponent(req.params.id);
  const data = _loadSkybotData(u.id);
  if (!data.tournois?.[id])
    return res
      .status(404)
      .json({ success: false, message: "Tournoi introuvable" });
  const { date, lien, joueurs, niveau, description } = req.body;
  if (date !== undefined) data.tournois[id].date = date;
  if (lien !== undefined) data.tournois[id].lien = lien;
  if (joueurs !== undefined)
    data.tournois[id].maxJoueurs = parseInt(joueurs) || 2;
  if (niveau !== undefined) data.tournois[id].niveau = niveau;
  if (description !== undefined)
    data.tournois[id].description = String(description).substring(0, 300);
  _saveSkybotData(u.id, data);
  res.json({ success: true, tournament: { ...data.tournois[id], id } });
});

// DELETE — supprimer un tournoi
app.delete("/api/me/tournaments/:id", requireAuth, (req, res) => {
  const u = req.currentUser;
  const id = decodeURIComponent(req.params.id);
  const data = _loadSkybotData(u.id);
  if (!data.tournois?.[id])
    return res
      .status(404)
      .json({ success: false, message: "Tournoi introuvable" });
  delete data.tournois[id];
  _saveSkybotData(u.id, data);
  logActivity(u.id, "profile_edited", `Tournoi supprimé : ${id}`, u.id, u.name);
  res.json({ success: true });
});

// GET — détail d'un tournoi (équipes + inscrits)
app.get("/api/me/tournaments/:id/teams", requireAuth, (req, res) => {
  const id = decodeURIComponent(req.params.id);
  const data = _loadSkybotData(req.currentUser.id);
  const t = data.tournois?.[id];
  if (!t)
    return res
      .status(404)
      .json({ success: false, message: "Tournoi introuvable" });
  const teams = Object.entries(t.equipes || {}).map(([name, e]) => ({
    name,
    joueurs: e.joueurs || [],
    maxJoueurs: e.maxJoueurs || t.maxJoueurs || 2,
    chefId: e.chefId || null,
  }));
  res.json({ success: true, tournament: { ...t, id }, teams });
});

// DELETE — retirer un joueur d'une équipe
app.delete(
  "/api/me/tournaments/:id/teams/:team/players/:player",
  requireAuth,
  (req, res) => {
    const u = req.currentUser;
    const id = decodeURIComponent(req.params.id);
    const team = decodeURIComponent(req.params.team);
    const player = decodeURIComponent(req.params.player);
    const data = _loadSkybotData(u.id);
    const eq = data.tournois?.[id]?.equipes?.[team];
    if (!eq)
      return res
        .status(404)
        .json({ success: false, message: "Équipe introuvable" });
    eq.joueurs = (eq.joueurs || []).filter((j) => j !== player);
    _saveSkybotData(u.id, data);
    res.json({ success: true });
  },
);

// DELETE — supprimer une équipe entière
app.delete("/api/me/tournaments/:id/teams/:team", requireAuth, (req, res) => {
  const u = req.currentUser;
  const id = decodeURIComponent(req.params.id);
  const team = decodeURIComponent(req.params.team);
  const data = _loadSkybotData(u.id);
  if (!data.tournois?.[id])
    return res
      .status(404)
      .json({ success: false, message: "Tournoi introuvable" });
  delete data.tournois[id].equipes[team];
  _saveSkybotData(u.id, data);
  res.json({ success: true });
});

// ══════════════════════════════════════════════════════
//  T017 — BASE DE DONNÉES GLOBALE — ROUTES ADDITIONNELLES
// ══════════════════════════════════════════════════════

// Permissions
app.get("/api/admin/permissions", requireAdmin, (req, res) =>
  res.json({ success: true, permissions: db.permissions }),
);
app.put("/api/admin/permissions", requireSuperAdmin, (req, res) => {
  db.permissions = { ...db.permissions, ...(req.body || {}) };
  saveDB();
  res.json({ success: true, permissions: db.permissions });
});

// Rôles config
app.get("/api/admin/roles-config", requireAdmin, (req, res) =>
  res.json({ success: true, rolesConfig: db.rolesConfig }),
);
app.put("/api/admin/roles-config", requireSuperAdmin, (req, res) => {
  db.rolesConfig = { ...db.rolesConfig, ...(req.body || {}) };
  saveDB();
  res.json({ success: true, rolesConfig: db.rolesConfig });
});

// Services config
app.get("/api/admin/services-config", requireAdmin, (req, res) =>
  res.json({ success: true, servicesConfig: db.servicesConfig }),
);
app.put("/api/admin/services-config", requireSuperAdmin, (req, res) => {
  db.servicesConfig = { ...db.servicesConfig, ...(req.body || {}) };
  saveDB();
  res.json({ success: true, servicesConfig: db.servicesConfig });
});

// Codes système
app.get("/api/admin/system-codes", requireSuperAdmin, (req, res) =>
  res.json({ success: true, systemCodes: db.systemCodes }),
);
app.put("/api/admin/system-codes", requireSuperAdmin, (req, res) => {
  db.systemCodes = { ...db.systemCodes, ...(req.body || {}) };
  saveDB();
  res.json({ success: true, systemCodes: db.systemCodes });
});
app.delete("/api/admin/system-codes/:code", requireSuperAdmin, (req, res) => {
  delete db.systemCodes[req.params.code];
  saveDB();
  res.json({ success: true });
});

// Logs admin (T017)
app.get("/api/admin/logs", requireAdmin, (req, res) => {
  const limit = Number(req.query.limit) || 200;
  res.json({ success: true, logs: (db.adminLogs || []).slice(0, limit) });
});

// Snapshot global DB (superadmin)
app.get("/api/admin/db-snapshot", requireSuperAdmin, (req, res) => {
  const snapshot = {
    users: db.users.length,
    requests: db.requests.length,
    appeals: db.appeals.length,
    adminMessages: db.adminMessages.length,
    supportTickets: db.supportTickets.length,
    activityLog: db.activityLog.length,
    adminLogs: (db.adminLogs || []).length,
    permissions: Object.keys(db.permissions).length,
    systemCodes: Object.keys(db.systemCodes).length,
    servicesConfig: Object.keys(db.servicesConfig).length,
    builderThemes: Object.keys(db.builderThemes).length,
    timestamp: Date.now(),
  };
  res.json({ success: true, snapshot });
});

// ══════════════════════════════════════════════════════
//  T014 — BUILDER — API SAUVEGARDE / HISTORIQUE
// ══════════════════════════════════════════════════════

const BUILDER_DIR = path.join(ROOT_DIR, "tools", "devmode", "server", "builder-data");
if (!fs.existsSync(BUILDER_DIR)) fs.mkdirSync(BUILDER_DIR, { recursive: true });

function getBuilderFile(name) {
  return path.join(BUILDER_DIR, `${name}.json`);
}

function loadBuilderData(name) {
  try {
    return JSON.parse(fs.readFileSync(getBuilderFile(name), "utf8"));
  } catch {
    return null;
  }
}

function saveBuilderData(name, data) {
  fs.writeFileSync(getBuilderFile(name), JSON.stringify(data, null, 2));
}

// Lire la config builder d'une page
app.get("/api/builder/page/:name", requireSuperAdmin, (req, res) => {
  const data = loadBuilderData(req.params.name);
  res.json({ success: true, page: data });
});

// Sauvegarder la config builder d'une page
app.put("/api/builder/page/:name", requireSuperAdmin, (req, res) => {
  const { name } = req.params;
  const { config, description } = req.body;
  if (!config)
    return res
      .status(400)
      .json({ success: false, message: "Config manquante" });

  const existing = loadBuilderData(name) || { name, history: [] };
  if (!Array.isArray(existing.history)) existing.history = [];

  const snapshot = {
    ts: Date.now(),
    by: req.currentUser.name,
    description: description || "",
    config: existing.config,
  };
  if (snapshot.config) existing.history.unshift(snapshot);
  if (existing.history.length > 20)
    existing.history = existing.history.slice(0, 20);

  existing.config = config;
  existing.updatedAt = Date.now();
  existing.updatedBy = req.currentUser.name;

  saveBuilderData(name, existing);
  db.builderThemes[name] = {
    updatedAt: existing.updatedAt,
    updatedBy: existing.updatedBy,
  };
  saveDB();

  logActivity(
    req.currentUser.id,
    "profile_edited",
    `Builder : page "${name}" mise à jour`,
    req.currentUser.id,
    req.currentUser.name,
  );
  res.json({ success: true, page: existing });
});

// Restaurer une version du builder
app.post(
  "/api/builder/page/:name/restore/:idx",
  requireSuperAdmin,
  (req, res) => {
    const { name, idx } = req.params;
    const existing = loadBuilderData(name);
    if (!existing || !existing.history || !existing.history[idx])
      return res
        .status(404)
        .json({ success: false, message: "Version introuvable" });

    const snapshot = existing.history[idx];
    existing.history.unshift({
      ts: Date.now(),
      by: req.currentUser.name,
      description: `Avant restauration vers v${idx}`,
      config: existing.config,
    });
    existing.config = snapshot.config;
    existing.updatedAt = Date.now();
    existing.updatedBy = req.currentUser.name;

    saveBuilderData(name, existing);
    logActivity(
      req.currentUser.id,
      "profile_edited",
      `Builder : restauration page "${name}" v${idx}`,
      req.currentUser.id,
      req.currentUser.name,
    );
    res.json({ success: true, page: existing });
  },
);

// Historique d'une page builder
app.get("/api/builder/page/:name/history", requireSuperAdmin, (req, res) => {
  const existing = loadBuilderData(req.params.name);
  if (!existing) return res.json({ success: true, history: [] });
  res.json({ success: true, history: existing.history || [] });
});

// Liste de toutes les pages builder
app.get("/api/builder/pages", requireSuperAdmin, (req, res) => {
  try {
    const files = fs
      .readdirSync(BUILDER_DIR)
      .filter((f) => f.endsWith(".json"));
    const pages = files.map((f) => {
      const data = JSON.parse(
        fs.readFileSync(path.join(BUILDER_DIR, f), "utf8"),
      );
      return {
        name: data.name,
        updatedAt: data.updatedAt,
        updatedBy: data.updatedBy,
      };
    });
    res.json({ success: true, pages });
  } catch {
    res.json({ success: true, pages: [] });
  }
});

// Publier une page builder (copie vers page/)
app.post("/api/builder/page/:name/publish", requireSuperAdmin, (req, res) => {
  const { name } = req.params;
  const data = loadBuilderData(name);
  if (!data || !data.config)
    return res
      .status(400)
      .json({ success: false, message: "Page vide ou inexistante" });

  const targetPath = path.join(ROOT_DIR, "public", `${name}.html`);
  const { html } = data.config;
  if (!html)
    return res
      .status(400)
      .json({ success: false, message: "HTML manquant dans la config" });

  fs.writeFileSync(targetPath, html);
  logActivity(
    req.currentUser.id,
    "profile_edited",
    `Builder : page "${name}" publiée`,
    req.currentUser.id,
    req.currentUser.name,
  );
  res.json({ success: true, published: `/${name}.html` });
});

// ══════════════════════════════════════════════════════
//  SKYBOT — Messages personnalisés par utilisateur
// ══════════════════════════════════════════════════════

function getSkybotMessagesPath(userId) {
  return path.join(getUserDir(userId), "database", "skybot-messages.json");
}

function loadSkybotMessages(userId) {
  const p = getSkybotMessagesPath(userId);
  try {
    return fs.existsSync(p) ? JSON.parse(fs.readFileSync(p, "utf8")) : {};
  } catch {
    return {};
  }
}

app.get("/api/skybot/me/messages", requireAuth, (req, res) => {
  const msgs = loadSkybotMessages(req.currentUser.id);
  res.json({ success: true, messages: msgs });
});

app.put("/api/skybot/me/messages", requireAuth, (req, res) => {
  const u = req.currentUser;
  const { messages } = req.body;
  if (typeof messages !== "object")
    return res.status(400).json({ success: false, message: "Format invalide" });
  ensureUserFolders(u.id);
  // Écrire le fichier messages + le fichier accessible par le bot
  const p = getSkybotMessagesPath(u.id);
  const cleaned = {};
  Object.entries(messages).forEach(([k, v]) => {
    if (k && typeof v === "string") cleaned[k] = v.substring(0, 500);
  });
  fs.writeFileSync(p, JSON.stringify(cleaned, null, 2));
  logActivity(
    u.id,
    "profile_edited",
    "Messages SkyBot personnalisés mis à jour",
    u.id,
    u.name,
  );
  res.json({ success: true, messages: cleaned });
});

// ══════════════════════════════════════════════════════
//  SKYBOT — Commandes personnalisées
// ══════════════════════════════════════════════════════

function getApprovedCmdsPath(userId) {
  return path.join(getUserDir(userId), "database", "skybot-approved-cmds.json");
}

app.get("/api/skybot/me/commands", requireAuth, (req, res) => {
  const userId = req.currentUser.id;
  const cmds = (db.skybotCustomCommands || []).filter(
    (c) => c.userId === userId,
  );
  res.json({ success: true, commands: cmds });
});

app.post("/api/skybot/me/commands", requireAuth, (req, res) => {
  const u = req.currentUser;
  const { trigger, description, response, responseType, embedData } = req.body;
  const isEmbed = responseType === "embed";
  if (!trigger)
    return res.status(400).json({ success: false, message: "trigger requis" });
  if (!isEmbed && !response)
    return res
      .status(400)
      .json({ success: false, message: "response requis pour type texte" });
  if (isEmbed && (!embedData || (!embedData.title && !embedData.description)))
    return res
      .status(400)
      .json({ success: false, message: "embed: titre ou description requis" });
  const clean = trigger
    .toLowerCase()
    .replace(/[^a-z0-9_-]/g, "")
    .substring(0, 32);
  if (!clean)
    return res
      .status(400)
      .json({
        success: false,
        message: "Trigger invalide (lettres/chiffres uniquement)",
      });
  const existing = (db.skybotCustomCommands || []).find(
    (c) => c.userId === u.id && c.trigger === clean && c.status !== "rejected",
  );
  if (existing)
    return res
      .status(400)
      .json({
        success: false,
        message: "Vous avez déjà une commande avec ce déclencheur",
      });
  const cmd = {
    id: uuidv4(),
    userId: u.id,
    userName: u.name,
    trigger: clean,
    description: (description || "").substring(0, 100),
    response: (response || "").substring(0, 500),
    responseType: isEmbed ? "embed" : "text",
    embedData: isEmbed
      ? {
          title: (embedData.title || "").substring(0, 256),
          description: (embedData.description || "").substring(0, 4096),
          color: embedData.color || "#5865F2",
          thumbnail: embedData.thumbnail || "",
        }
      : null,
    status: "pending",
    createdAt: Date.now(),
    reviewedAt: null,
    reviewedBy: null,
  };
  if (!db.skybotCustomCommands) db.skybotCustomCommands = [];
  db.skybotCustomCommands.unshift(cmd);
  saveDB();
  logActivity(
    u.id,
    "profile_edited",
    `Commande personnalisée créée : /${clean}`,
    u.id,
    u.name,
  );
  res.json({ success: true, command: cmd });
});

app.delete("/api/skybot/me/commands/:id", requireAuth, (req, res) => {
  const u = req.currentUser;
  const idx = (db.skybotCustomCommands || []).findIndex(
    (c) => c.id === req.params.id && c.userId === u.id,
  );
  if (idx === -1)
    return res
      .status(404)
      .json({ success: false, message: "Commande introuvable" });
  db.skybotCustomCommands.splice(idx, 1);
  saveDB();
  // Mettre à jour le fichier des commandes approuvées pour le bot
  _rebuildApprovedCmds(u.id);
  res.json({ success: true });
});

function _rebuildApprovedCmds(userId) {
  try {
    ensureUserFolders(userId);
    const approved = (db.skybotCustomCommands || []).filter(
      (c) => c.userId === userId && c.status === "approved",
    );
    fs.writeFileSync(
      getApprovedCmdsPath(userId),
      JSON.stringify(approved, null, 2),
    );
  } catch (e) {
    console.error("[CustomCmds] Erreur rebuild:", e.message);
  }
}

// ── Reconstruire les fichiers de commandes approuvées au démarrage ──
{
  const userIds = [
    ...new Set(
      (db.skybotCustomCommands || [])
        .filter((c) => c.status === "approved")
        .map((c) => c.userId),
    ),
  ];
  if (userIds.length > 0) {
    userIds.forEach((uid) => _rebuildApprovedCmds(uid));
    console.log(
      `[CustomCmds] ✅ Commandes approuvées reconstruites pour ${userIds.length} utilisateur(s)`,
    );
  }
}

// ── ADMIN : gestion des commandes personnalisées ──
app.get("/api/admin/skybot/commands", requireAdmin, (req, res) => {
  const { status } = req.query;
  let cmds = db.skybotCustomCommands || [];
  if (status) cmds = cmds.filter((c) => c.status === status);
  res.json({ success: true, commands: cmds });
});

app.put("/api/admin/skybot/commands/:id/approve", requireAdmin, (req, res) => {
  const cmd = (db.skybotCustomCommands || []).find(
    (c) => c.id === req.params.id,
  );
  if (!cmd)
    return res
      .status(404)
      .json({ success: false, message: "Commande introuvable" });
  cmd.status = "approved";
  cmd.reviewedAt = Date.now();
  cmd.reviewedBy = req.currentUser.name;
  saveDB();
  _rebuildApprovedCmds(cmd.userId);
  skybotManager.restartBot(cmd.userId).catch(() => {});
  logActivity(
    req.currentUser.id,
    "profile_edited",
    `Commande /${cmd.trigger} approuvée pour ${cmd.userName}`,
    req.currentUser.id,
    req.currentUser.name,
  );
  res.json({ success: true, command: cmd });
});

app.put("/api/admin/skybot/commands/:id/reject", requireAdmin, (req, res) => {
  const cmd = (db.skybotCustomCommands || []).find(
    (c) => c.id === req.params.id,
  );
  if (!cmd)
    return res
      .status(404)
      .json({ success: false, message: "Commande introuvable" });
  cmd.status = "rejected";
  cmd.reviewedAt = Date.now();
  cmd.reviewedBy = req.currentUser.name;
  const { reason } = req.body;
  if (reason) cmd.rejectReason = String(reason).substring(0, 200);
  saveDB();
  logActivity(
    req.currentUser.id,
    "profile_edited",
    `Commande /${cmd.trigger} rejetée pour ${cmd.userName}`,
    req.currentUser.id,
    req.currentUser.name,
  );
  res.json({ success: true, command: cmd });
});

app.delete("/api/admin/skybot/commands/:id", requireAdmin, (req, res) => {
  const idx = (db.skybotCustomCommands || []).findIndex(
    (c) => c.id === req.params.id,
  );
  if (idx === -1)
    return res
      .status(404)
      .json({ success: false, message: "Commande introuvable" });
  const [cmd] = db.skybotCustomCommands.splice(idx, 1);
  saveDB();
  _rebuildApprovedCmds(cmd.userId);
  res.json({ success: true });
});

// ── ADMIN : Analytics SkyBot ──
app.get("/api/admin/skybot/analytics", requireAdmin, (req, res) => {
  const botsStatus = skybotManager.getAllStatus
    ? skybotManager.getAllStatus()
    : {};
  const allUsers = db.users.filter((u) =>
    (u.services || []).includes("skybot"),
  );
  const running = Object.values(botsStatus).filter(
    (b) => b.status === "running",
  ).length;
  const cmds = db.skybotCustomCommands || [];
  let totalTournois = 0;
  allUsers.forEach((u) => {
    try {
      const dataFile = path.join(getUserDir(u.id), "database", "skybot.json");
      if (fs.existsSync(dataFile)) {
        const data = JSON.parse(fs.readFileSync(dataFile, "utf8"));
        totalTournois += Object.keys(data.tournois || {}).length;
      }
    } catch {}
  });
  res.json({
    success: true,
    analytics: {
      totalUsers: allUsers.length,
      botsRunning: running,
      totalTournois,
      pendingCmds: cmds.filter((c) => c.status === "pending").length,
      approvedCmds: cmds.filter((c) => c.status === "approved").length,
      rejectedCmds: cmds.filter((c) => c.status === "rejected").length,
      totalCmds: cmds.length,
      botsStatus,
    },
  });
});

// ── ADMIN : Logs service SkyBot ──
app.get("/api/admin/skybot/service-logs", requireAdmin, (req, res) => {
  const limit = Math.min(Number(req.query.limit) || 100, 300);
  const botsStatus = skybotManager.getAllStatus
    ? skybotManager.getAllStatus()
    : {};
  const allLogs = [];
  Object.entries(botsStatus).forEach(([userId, s]) => {
    const u = db.users.find((x) => x.id === userId);
    (s.logs || []).forEach((l) =>
      allLogs.push({ ...l, userId, userName: u?.name || userId }),
    );
  });
  allLogs.sort((a, b) => b.ts - a.ts);
  res.json({ success: true, logs: allLogs.slice(0, limit) });
});

// ── ADMIN : Utilisateurs SkyBot ──
app.get("/api/admin/skybot/service-users", requireAdmin, (req, res) => {
  const botsStatus = skybotManager.getAllStatus
    ? skybotManager.getAllStatus()
    : {};
  const users = db.users
    .filter((u) => (u.services || []).includes("skybot"))
    .map((u) => {
      const bot = botsStatus[u.id] || {};
      let tournois = 0;
      try {
        const df = path.join(getUserDir(u.id), "database", "skybot.json");
        if (fs.existsSync(df))
          tournois = Object.keys(
            JSON.parse(fs.readFileSync(df, "utf8")).tournois || {},
          ).length;
      } catch {}
      const userCmds = (db.skybotCustomCommands || []).filter(
        (c) => c.userId === u.id,
      );
      return {
        id: u.id,
        name: u.name,
        email: u.email,
        role: u.role || "user",
        banned: u.banned || false,
        botStatus: bot.status || "stopped",
        botStartedAt: bot.startedAt || null,
        tournois,
        customCmds: userCmds.length,
        discordId: u.discordId || null,
      };
    });
  res.json({ success: true, users });
});

// ── ADMIN : Logs d'un utilisateur spécifique ──
app.get("/api/admin/skybot/user-logs/:userId", requireAdmin, (req, res) => {
  const s = skybotManager.getBotStatus
    ? skybotManager.getBotStatus(req.params.userId)
    : {};
  res.json({
    success: true,
    logs: s.logs || [],
    status: s.status || "stopped",
  });
});

// ── Logs du bot de l'utilisateur connecté ──
app.get("/api/skybot/me/logs", requireAuth, (req, res) => {
  const limit = Math.min(Number(req.query.limit) || 50, 200);
  const s = skybotManager.getBotStatus
    ? skybotManager.getBotStatus(req.currentUser.id)
    : {};
  res.json({
    success: true,
    logs: (s.logs || []).slice(-limit).reverse(),
    status: s.status || "stopped",
  });
});

// ── Stats du service SkyBot pour l'utilisateur connecté ──
app.get("/api/skybot/me/stats", requireAuth, (req, res) => {
  const u = req.currentUser;
  const s = skybotManager.getBotStatus ? skybotManager.getBotStatus(u.id) : {};
  let tournois = 0;
  try {
    const df = path.join(getUserDir(u.id), "database", "skybot.json");
    if (fs.existsSync(df))
      tournois = Object.keys(
        JSON.parse(fs.readFileSync(df, "utf8")).tournois || {},
      ).length;
  } catch {}
  const cmds = (db.skybotCustomCommands || []).filter((c) => c.userId === u.id);
  const msgs = loadSkybotMessages(u.id);
  const envPath = path.join(getUserDir(u.id), "env", "skybot.env");
  const envVars = fs.existsSync(envPath)
    ? (() => {
        const obj = {};
        fs.readFileSync(envPath, "utf8")
          .split("\n")
          .forEach((line) => {
            const eq = line.indexOf("=");
            if (eq > 0) {
              const k = line.slice(0, eq).trim();
              const v = line.slice(eq + 1).trim();
              if (k) obj[k] = v;
            }
          });
        return obj;
      })()
    : {};
  const configured = !!(envVars.BOT_TOKEN && envVars.GUILD_ID);
  res.json({
    success: true,
    stats: {
      botStatus: s.status || "stopped",
      startedAt: s.startedAt || null,
      restarts: s.restarts || 0,
      tournois,
      customCmds: cmds.length,
      pendingCmds: cmds.filter((c) => c.status === "pending").length,
      approvedCmds: cmds.filter((c) => c.status === "approved").length,
      customMessages: Object.keys(msgs).length,
      configured,
      clientId: envVars.CLIENT_ID || null,
    },
  });
});

// ══════════════════════════════════════════════════════
//  DÉMARRAGE
// ══════════════════════════════════════════════════════
// Démarrer uniquement après restauration des bases depuis PostgreSQL.

// ══════════════════════════════════════════════════════
//  DEVMODE — Routes de la sandbox (aucune auth)
// ══════════════════════════════════════════════════════
const DEVMODE_LABELS = {
  user: 'User Dev', beta_tester: 'Bêta Dev', trial_moderateur: 'Trial Modo Dev',
  moderateur: 'Modérateur Dev', admin: 'Admin Dev', superadmin: 'Super Admin Dev', builder: 'Builder Dev'
};
// Source unique des rôles : le catalogue serveur (services/roles.js).
const DEVMODE_ROLES = roles.ROLE_ORDER;

app.get('/devmode/status', (req, res) => {
  const users = db.users.map(u => ({
    id: u.id, username: u.username || u.name, role: u.role,
    email: u.email, skipVerification: u.skipVerification
  }));
  const pending = (db.serviceRequests || []).filter(r => r.status === 'pending');
  res.json({
    devmode: true, port: PORT, db: DB_PATH, sandbox: true,
    users, roles: DEVMODE_ROLES, pendingRequests: pending.length,
    totalRequests: (db.serviceRequests || []).length
  });
});

app.put('/devmode/role', (req, res) => {
  const { userId, role } = req.body || {};
  if (!DEVMODE_ROLES.includes(role)) return res.status(400).json({ error: 'Rôle invalide' });
  const user = db.users.find(u => u.id === userId);
  if (!user) return res.status(404).json({ error: 'User introuvable' });
  const oldRole = user.role;
  user.role = role;
  saveDB();
  console.log('[DEVMODE] 🔧 Rôle ' + (user.username || user.name) + ' : ' + oldRole + ' → ' + role);
  res.json({ ok: true, user: { id: user.id, username: user.username || user.name, role: user.role } });
});

app.put('/devmode/option', (req, res) => {
  const { userId, option, value } = req.body || {};
  const user = db.users.find(u => u.id === userId);
  if (!user) return res.status(404).json({ error: 'User introuvable' });
  if (!['skipVerification'].includes(option)) return res.status(400).json({ error: 'Option invalide' });
  user[option] = value;
  saveDB();
  res.json({ ok: true });
});

app.post('/devmode/approve-all', (req, res) => {
  if (!db.serviceRequests) db.serviceRequests = [];
  let count = 0;
  db.serviceRequests.forEach(r => {
    if (r.status === 'pending') { r.status = 'approved'; r.resolvedAt = Date.now(); count++; }
  });
  saveDB();
  res.json({ ok: true, count });
});

app.post('/devmode/reject-all', (req, res) => {
  if (!db.serviceRequests) db.serviceRequests = [];
  let count = 0;
  db.serviceRequests.forEach(r => {
    if (r.status === 'pending') { r.status = 'rejected'; r.resolvedAt = Date.now(); count++; }
  });
  saveDB();
  res.json({ ok: true, count });
});

app.post('/devmode/reset-db', (req, res) => {
  try {
    const mainData = fs.readFileSync(path.join(ROOT_DIR, 'data', 'database.json'), 'utf8');
    fs.writeFileSync(path.join(ROOT_DIR, 'tools', 'devmode', 'server', 'devdb.json'), mainData);
    loadDB();
    console.log('[DEVMODE] 🔄 DB sandbox réinitialisée depuis data/database.json');
    res.json({ ok: true, msg: 'DB sandbox réinitialisée depuis data/database.json' });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// Connexion en tant qu'un utilisateur existant (vraie session en mémoire).
app.post('/devmode/login-as', (req, res) => {
  const { userId } = req.body || {};
  const user = db.users.find(u => u.id === userId);
  if (!user) return res.status(404).json({ error: 'User introuvable' });
  const token = createSession(user.id, user.role || 'user');
  console.log('[DEVMODE] 🔑 Login-as: ' + (user.username || user.name) + ' (' + user.role + ')');
  res.json({ ok: true, token, user: {
    id: user.id, name: user.username || user.name, username: user.username || user.name,
    role: user.role, email: user.email, services: user.services || []
  }});
});

// Connexion rapide par rôle (compte sandbox devmode-<role>, sans mot de passe).
app.post('/devmode/login-as-role', (req, res) => {
  const { role } = req.body || {};
  if (!DEVMODE_ROLES.includes(role)) return res.status(400).json({ error: 'Rôle invalide' });
  const devId = 'devmode-' + role;
  let devUser = db.users.find(u => u.id === devId);
  if (!devUser) {
    devUser = {
      id: devId, name: DEVMODE_LABELS[role], username: DEVMODE_LABELS[role],
      email: devId + '@devmode.local', password: uuidv4(), role,
      skipVerification: true, services: ['skybot','patience','sertourn','acting','skweby','skypointy','skymail'],
      createdAt: Date.now()
    };
    db.users.push(devUser);
  } else {
    devUser.role = role;
  }
  saveDB();
  const token = createSession(devId, role);
  console.log('[DEVMODE] 🎭 Login-as-role: ' + role);
  res.json({ ok: true, token, user: {
    id: devId, name: DEVMODE_LABELS[role], username: DEVMODE_LABELS[role],
    role, email: devId + '@devmode.local', services: devUser.services
  }});
});

app.post('/devmode/resync', (req, res) => {
  try {
    require('child_process').execSync('node tools/devmode/sync.cjs', { stdio: 'pipe', cwd: ROOT_DIR });
    res.json({ ok: true, msg: 'Resync effectué — relancez le serveur devmode' });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

app.get('/devmode/logs', (req, res) => {
  res.json({ logs: serverLogs.slice(-200) });
});

app.get('/devmode/panel', (req, res) => {
  const f = path.join(__dirname, '..', 'panel.html');
  if (fs.existsSync(f)) res.sendFile(f);
  else res.send('<h1>Panel not found</h1>');
});


persistenceReadyPromise.then(() => {
  // Bases restaurées : on retire tout compte banni avant d'ouvrir le serveur.
  purgeBannedAccounts();
  app.listen(PORT, "0.0.0.0", () => {
  const base = (process.env.SERVER_URL || `http://localhost:${PORT}`).replace(/\/$/, "");

  console.log("");
  console.log("╔══════════════════════════════════════════════════════╗");
  console.log("║        🏆  SkyBot Services — DÉMARRÉ                 ║");
  console.log("╚══════════════════════════════════════════════════════╝");
  console.log("");
  console.log(`  📡 Port        : ${PORT}`);
  console.log(`  📁 Static dir  : public/`);
  console.log(`  📧 Email       : ${GMAIL_USER}`);
  console.log(
    `  👥 Users       : ${db.users.length}  |  📋 Requêtes : ${db.requests.length}  |  📢 Appels : ${db.appeals.length}`,
  );
  console.log("");
  console.log("  ┌──────────────────────────────────────────────────┐");
  console.log("  │  🌐  PAGES PUBLIQUES                             │");
  console.log("  ├──────────────────────────────────────────────────┤");
  console.log(`  │  🏠  Accueil         → ${base}/`);
  console.log(`  │  🔎  Recherche       → ${base}/service.html`);
  console.log(`  │  🔑  Login général   → ${base}/login.html`);
  console.log("  ├──────────────────────────────────────────────────┤");
  console.log("  │  🤖  PATIENCE BOT                                │");
  console.log("  ├──────────────────────────────────────────────────┤");
  console.log(`  │  🏠  Accueil         → ${base}/patience/`);
  console.log(`  │  🔐  Connexion       → ${base}/patience/login.html`);
  console.log(`  │  📊  Dashboard       → ${base}/patience/dashboard.html`);
  console.log(`  │  🛡️   Admin           → ${base}/patience/admin.html`);
  console.log("  ├──────────────────────────────────────────────────┤");
  console.log("  │  🏆  SKYBOT TOURNAMENT                           │");
  console.log("  ├──────────────────────────────────────────────────┤");
  console.log(`  │  🏠  Accueil         → ${base}/skybot/`);
  console.log(`  │  🔐  Connexion       → ${base}/skybot/login.html`);
  console.log(`  │  📊  Dashboard       → ${base}/skybot/dashboard.html`);
  console.log(`  │  🛡️   Admin           → ${base}/skybot/admin.html`);
  console.log("  ├──────────────────────────────────────────────────┤");
  console.log("  │  🏆  TOURNAMENT MANAGER (Matcherino)             │");
  console.log("  ├──────────────────────────────────────────────────┤");
  console.log(`  │  🏠  Accueil         → ${base}/tournely/`);
  console.log(`  │  🔐  Admin Login     → ${base}/tournely/login.html`);
  console.log(`  │  📊  Admin Panel     → ${base}/tournely/dashboard.html`);
  console.log(`  │  🧩  Extension       → tools/extension-matcherino/ (Firefox/Chrome)`);
  console.log(`  │  🔌  API             → ${base}/api/tourn/`);
  console.log("  ├──────────────────────────────────────────────────┤");
  console.log("  │  🏛️   TOURNADMIN (portail principal)              │");
  console.log("  ├──────────────────────────────────────────────────┤");
  console.log(`  │  📊  Dashboard       → ${base}/dashboard.html`);
  console.log(`  │  🛡️   Portail Admin   → ${base}/portal.html`);
  console.log(`  │  🎮  Admin Tournoi   → ${base}/admin.html`);
  console.log("  ├──────────────────────────────────────────────────┤");
  console.log("  │  🔗  SSO                                         │");
  console.log("  ├──────────────────────────────────────────────────┤");
  console.log(`  │  🔑  Grant SSO       → POST ${base}/api/sso/grant`);
  console.log(`  │  ✅  Verify SSO      → GET  ${base}/api/sso/verify`);
  console.log("  ├──────────────────────────────────────────────────┤");
  console.log("  │  🤖  BOT DISCORD                                 │");
  console.log("  ├──────────────────────────────────────────────────┤");
  console.log(`  │  🔗  Auto-login      → ${base}/auto-login.html`);
  console.log(`  │  📡  /statusadmin    → POST /admin/statusadmin (localhost)`);
  console.log(
    `  │  🔑  /gen-link       → POST /admin/generate-link (localhost)`,
  );
  console.log(
    `  │  🤖  Bot Discord     : ${process.env.BOT_TOKEN ? "✅ ACTIF" : "⚠️  désactivé (BOT_TOKEN manquant)"}`,
  );
  console.log("  └──────────────────────────────────────────────────┘");
  console.log("");
  });
});

// ══════════════════════════════════════════════════════
//  BOT DISCORD — Démarrage optionnel
// ══════════════════════════════════════════════════════
// ── Bot Discord principal (bot admin TournAdmin) ──
if (process.env.BOT_TOKEN) {
  try {
    require(require('path').join(ROOT_DIR, "bot/index.js"));
    console.log("[Bot] 🚀 Bot Discord démarré depuis index.js");
  } catch (e) {
    console.warn("[Bot] ⚠️  Impossible de démarrer le bot :", e.message);
  }
} else {
  console.log("[Bot] ℹ️  BOT_TOKEN absent — bot Discord principal non démarré");
}

// ── SkyBot Manager — démarrage automatique des bots utilisateurs ──
// ══════════════════════════════════════════════════════
//  SYSTÈME DE POINTS
// ══════════════════════════════════════════════════════

app.get("/api/me/points", requireAuth, (req, res) => {
  const u = db.users.find((x) => x.id === req.currentUser.id);
  res.json({ success: true, points: u.points || 0 });
});

app.post("/api/me/redeem-code", requireAuth, (req, res) => {
  const u = db.users.find((x) => x.id === req.currentUser.id);
  const { code } = req.body;
  if (!code)
    return res.status(400).json({ success: false, message: "Code requis" });
  const clean = code.toUpperCase().trim();
  if (!db.pointCodes) db.pointCodes = [];
  const c = db.pointCodes.find((x) => x.code === clean);
  if (!c)
    return res
      .status(404)
      .json({ success: false, message: "Code invalide ou inexistant" });
  if ((c.usedBy || []).includes(u.id))
    return res
      .status(400)
      .json({ success: false, message: "Vous avez déjà utilisé ce code" });
  if (c.expires && Date.now() > c.expires)
    return res.status(400).json({ success: false, message: "Code expiré" });
  if (c.maxUses && (c.usedBy || []).length >= c.maxUses)
    return res
      .status(400)
      .json({ success: false, message: "Code épuisé (limite atteinte)" });
  u.points = (u.points || 0) + (c.points || 0);
  if (!c.usedBy) c.usedBy = [];
  c.usedBy.push(u.id);
  c.lastUsedAt = Date.now();
  saveDB();
  logActivity(
    u.id,
    "points_redeemed",
    `Code ${clean} utilisé (+${c.points} pts)`,
    u.id,
    u.name,
  );
  res.json({ success: true, points: u.points, gained: c.points });
});

// Admin : list codes
app.get("/api/admin/point-codes", requireSuperAdmin, (req, res) => {
  res.json({ success: true, codes: db.pointCodes || [] });
});
// Admin : create code
app.post("/api/admin/point-codes", requireSuperAdmin, (req, res) => {
  const { code, points, maxUses, expires } = req.body;
  if (!code || !points)
    return res
      .status(400)
      .json({ success: false, message: "code et points requis" });
  const clean = code
    .toUpperCase()
    .trim()
    .replace(/[^A-Z0-9_-]/g, "");
  if (!clean)
    return res.status(400).json({ success: false, message: "Code invalide" });
  if ((db.pointCodes || []).find((c) => c.code === clean))
    return res
      .status(400)
      .json({ success: false, message: "Code déjà existant" });
  if (!db.pointCodes) db.pointCodes = [];
  db.pointCodes.push({
    code: clean,
    points: parseInt(points) || 0,
    maxUses: maxUses ? parseInt(maxUses) : null,
    expires: expires ? new Date(expires).getTime() : null,
    usedBy: [],
    createdBy: req.currentUser.id,
    createdByName: req.currentUser.name,
    createdAt: Date.now(),
  });
  saveDB();
  res.json({ success: true });
});
// Admin : delete code
app.delete("/api/admin/point-codes/:code", requireSuperAdmin, (req, res) => {
  const code = req.params.code.toUpperCase();
  const before = (db.pointCodes || []).length;
  db.pointCodes = (db.pointCodes || []).filter((c) => c.code !== code);
  if (db.pointCodes.length === before)
    return res.status(404).json({ success: false, message: "Code non trouvé" });
  saveDB();
  res.json({ success: true });
});
// Admin : grant points directly
app.post("/api/admin/grant-points", requireSuperAdmin, (req, res) => {
  const { userId, points } = req.body;
  if (!userId || !points)
    return res
      .status(400)
      .json({ success: false, message: "userId et points requis" });
  const u = db.users.find((x) => x.id === userId);
  if (!u)
    return res
      .status(404)
      .json({ success: false, message: "Utilisateur non trouvé" });
  u.points = (u.points || 0) + (parseInt(points) || 0);
  saveDB();
  res.json({ success: true, points: u.points });
});

// ══════════════════════════════════════════════════════
//  SERVICE ACTING — AUTH SÉPARÉE + DB DÉDIÉE
// ══════════════════════════════════════════════════════

// ── Middleware acting auth (token dans actingDB) ──
function actingRoleIsAdmin(u) {
  return !!(u && (u.isMainAdmin === true || u.isAdmin === true || u.actingRole === "admin"));
}

// Membre d'un film : réalisateur, acteur du casting, ou membre de l'équipe technique.
function actingIsProjectMember(p, au) {
  if (!p || !au) return false;
  if (p.directorId === au.id || au.isMainAdmin) return true;
  if ((p.cast || []).some((c) => c.actingUserId === au.id || c.userId === au.id)) return true;
  if ((p.crew || []).some((m) => m.userId === au.id)) return true;
  return false;
}

const ACTING_CREW_ROLES = [
  "Réalisateur", "Producteur", "Scénariste", "Scripteur", "Cameraman", "Chef opérateur",
  "Assistant réalisateur", "Scripte", "Ingénieur du son", "Perchman", "Éclairagiste",
  "Monteur", "Compositeur", "Décorateur", "Costumier", "Maquilleur", "Régisseur", "Photographe",
];

// ── Journal d'activité Acting (visible admins) ──
function actingAudit(action, details, user, req) {
  try {
    if (!Array.isArray(actingDB.actingAuditLog)) actingDB.actingAuditLog = [];
    const ip = req ? String((String(req.headers["x-forwarded-for"] || "").split(",")[0] || req.ip || "")).trim() : "";
    actingDB.actingAuditLog.unshift({
      id: uuidv4(),
      at: Date.now(),
      action,
      userId: (user && user.id) || null,
      userName: (user && (user.name || user.actorId)) || "?",
      details: details ? String(details).slice(0, 300) : "",
      ip: ip.replace(/^::ffff:/, ""),
    });
    if (actingDB.actingAuditLog.length > 500) actingDB.actingAuditLog.length = 500;
  } catch (e) {}
}

function requireActingAuth(req, res, next) {
  const auth = req.headers.authorization || "";
  const token = auth.replace("Bearer ", "").trim();
  if (!token) return res.status(401).json({ success: false, message: "Token requis" });
  // Chercher dans actingUsers
  const au = actingDB.actingUsers.find((u) => u.token === token && !u.banned);
  if (au) {
    // Rôle admin Acting : mêmes pouvoirs que l'admin principal, sans restriction.
    req.actingUser = actingRoleIsAdmin(au) ? Object.assign({}, au, { isMainAdmin: true, isAdmin: true }) : au;
    return next();
  }
  // Fallback : admin/superadmin/builder du système principal peuvent accéder
  const sess = sessions && sessions.get(token);
  if (sess) {
    const u = db.users.find((x) => x.id === sess.userId);
    if (u && ["admin","superadmin","builder"].includes(u.role)) {
      req.actingUser = { id: u.id, name: u.name, actingRole: u.actingRole || "realisateur", points: u.points || 0, isMainAdmin: true };
      return next();
    }
  }
  return res.status(401).json({ success: false, message: "Non authentifié" });
}

// ── Inscription Acting ──
// Acteur nouveau : actorId (pseudo unique) + name + password
// Acteur invitation : actorId + tempPassword + newPassword (réclame un compte créé par un réalisateur)
// Réalisateur : email + name + password → crée un compte ACTEUR avec directorPending:true + candidature
app.post("/api/acting/auth/register", (req, res) => {
  const { actingRole, name, email, actorId, password } = req.body;
  if (!["acteur", "realisateur"].includes(actingRole))
    return res.status(400).json({ success: false, message: "Rôle invalide" });
  if (!name || !password)
    return res.status(400).json({ success: false, message: "Nom et mot de passe requis" });

  if (actingRole === "realisateur") {
    if (!email || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(String(email).trim()))
      return res.status(400).json({ success: false, message: "Email obligatoire pour un compte réalisateur" });
    // Crée un compte acteur avec directorPending:true + soumet une candidature
    const autoId = generateActorId(name, actingDB.actingUsers);
    const newUser = {
      id: uuidv4(),
      actingRole: "acteur",
      directorPending: true,
      name: name.trim(),
      email: email ? email.toLowerCase().trim() : null,
      actorId: autoId,
      password,
      points: 0,
      token: uuidv4(),
      banned: false,
      createdAt: Date.now(),
    };
    const candidature = {
      id: uuidv4(), userId: newUser.id, userName: newUser.name,
      userEmail: newUser.email || "", note: "Demande soumise à l'inscription",
      status: "pending", createdAt: Date.now(), fromRegistration: true,
    };
    actingDB.actingUsers.push(newUser);
    actingDB.actingDirectorRequests.unshift(candidature);
    saveActingDB();
    return res.json({ success: true, token: newUser.token, user: sanitizeActingUser(newUser), directorPending: true });
  } else {
    // Acteur
    const cleanId = (actorId || "").trim().toLowerCase().replace(/[^a-z0-9_-]/g, "");
    if (!cleanId || cleanId.length < 3)
      return res.status(400).json({ success: false, message: "ID acteur invalide (3 caractères min, lettres/chiffres)" });
    const exists = actingDB.actingUsers.find((u) => u.actorId === cleanId);
    if (exists)
      return res.status(409).json({ success: false, message: "Cet ID acteur est déjà pris" });
    const newUser = {
      id: uuidv4(),
      actingRole: "acteur",
      name: name.trim(),
      actorId: cleanId,
      password,
      points: 0,
      token: uuidv4(),
      banned: false,
      createdAt: Date.now(),
    };
    actingDB.actingUsers.push(newUser);
    saveActingDB();
    return res.json({ success: true, token: newUser.token, user: sanitizeActingUser(newUser) });
  }
});

// ── Inscription par invitation (actorId + tempPassword donnés par le réalisateur) ──
app.post("/api/acting/auth/register-invite", (req, res) => {
  const { actorId, tempPassword, newPassword, name } = req.body;
  if (!actorId || !tempPassword || !newPassword)
    return res.status(400).json({ success: false, message: "actorId, tempPassword et newPassword requis" });
  if (newPassword.length < 6)
    return res.status(400).json({ success: false, message: "Nouveau mot de passe trop court (6 min)" });

  // Chercher dans tous les castings une entrée avec inviteActorId + inviteTempPassword
  let foundEntry = null;
  for (const p of actingDB.actingProjects) {
    const e = (p.cast || []).find(c => c.inviteActorId === actorId.toLowerCase().trim() && c.inviteTempPassword === tempPassword);
    if (e) { foundEntry = e; break; }
  }
  if (!foundEntry)
    return res.status(401).json({ success: false, message: "Identifiants d'invitation invalides" });
  if (foundEntry.actingUserId)
    return res.status(409).json({ success: false, message: "Ce compte a déjà été activé" });

  const cleanId = actorId.toLowerCase().trim().replace(/[^a-z0-9_-]/g, "");
  if (actingDB.actingUsers.find(u => u.actorId === cleanId))
    return res.status(409).json({ success: false, message: "Cet ID acteur est déjà utilisé" });

  const displayName = (name || foundEntry.actorName || "").trim();
  const newUser = {
    id: uuidv4(), actingRole: "acteur",
    name: displayName, actorId: cleanId,
    password: newPassword, points: 0,
    token: uuidv4(), banned: false, createdAt: Date.now(),
  };
  actingDB.actingUsers.push(newUser);
  // Lier l'entrée casting au nouveau compte
  foundEntry.actingUserId = newUser.id;
  foundEntry.actorName = displayName;
  delete foundEntry.inviteTempPassword; // effacer le mot de passe temporaire
  saveActingDB();
  res.json({ success: true, token: newUser.token, user: sanitizeActingUser(newUser) });
});

// ── Connexion Acting ──
app.post("/api/acting/auth/login", (req, res) => {
  const { actingRole, email, actorId, password } = req.body;
  if (!password)
    return res.status(400).json({ success: false, message: "Mot de passe requis" });

  let user = null;
  if (actingRole === "realisateur" || email) {
    if (!email)
      return res.status(400).json({ success: false, message: "Email requis" });
    user = actingDB.actingUsers.find((u) => u.email === email.toLowerCase().trim() && u.password === password);
  } else {
    const cleanId = (actorId || "").trim().toLowerCase();
    if (!cleanId)
      return res.status(400).json({ success: false, message: "ID acteur requis" });
    user = actingDB.actingUsers.find((u) => u.actorId === cleanId && u.password === password);
  }

  if (!user)
    return res.status(401).json({ success: false, message: "Identifiants incorrects" });
  if (user.banned)
    return res.status(403).json({ success: false, message: "Compte suspendu", banned: true });

  // Renouveler le token
  user.token = uuidv4();
  user.lastLogin = Date.now();
  actingAudit("connexion", `rôle ${user.actingRole}`, user, req);
  saveActingDB();
  res.json({ success: true, token: user.token, user: sanitizeActingUser(user) });
});

// ── Profil acting ──
app.get("/api/acting/auth/me", requireActingAuth, (req, res) => {
  const au = req.actingUser;
  if (au.isMainAdmin) return res.json({ success: true, user: au });
  const fresh = actingDB.actingUsers.find((u) => u.id === au.id);
  if (!fresh) return res.status(404).json({ success: false });
  res.json({ success: true, user: sanitizeActingUser(fresh) });
});

function sanitizeActingUser(u) {
  return {
    id: u.id,
    name: u.name,
    actingRole: u.actingRole,
    directorPending: u.directorPending || false,
    email: u.email || null,
    actorId: u.actorId || null,
    points: u.points || 0,
    createdAt: u.createdAt,
    isAdmin: actingRoleIsAdmin(u),
    banned: u.banned || false,
  };
}

// ── Email du compte (récupération de mot de passe ; obligatoire pour les réalisateurs) ──
app.put("/api/acting/me/email", requireActingAuth, (req, res) => {
  const au = actingDB.actingUsers.find((u) => u.id === req.actingUser.id);
  if (!au) return res.status(404).json({ success: false, message: "Compte introuvable" });
  const email = String(req.body.email || "").trim().toLowerCase();
  if (!email || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email))
    return res.status(400).json({ success: false, message: "Email invalide" });
  if (actingDB.actingUsers.some((u) => u.id !== au.id && u.email === email))
    return res.status(409).json({ success: false, message: "Cet email est déjà utilisé" });
  au.email = email;
  actingAudit("email mis à jour", email, au, req);
  saveActingDB();
  res.json({ success: true, email });
});

// Mot de passe oublié : ID acteur + email enregistré → mot de passe temporaire affiché.
app.post("/api/acting/auth/forgot-password", (req, res) => {
  const cleanId = String(req.body.actorId || "").trim().toLowerCase();
  const email = String(req.body.email || "").trim().toLowerCase();
  if (!cleanId || !email)
    return res.status(400).json({ success: false, message: "ID acteur et email requis" });
  const user = actingDB.actingUsers.find(
    (u) => u.actorId === cleanId && (u.email || "").toLowerCase() === email,
  );
  if (!user)
    return res.status(404).json({ success: false, message: "Aucun compte ne correspond à cet ID et cet email" });
  if (user.isAdmin || user.actingRole === "admin")
    return res.status(403).json({ success: false, message: "Réinitialisation par email indisponible pour les admins" });
  const password = genActingTempPassword();
  user.password = password;
  actingAudit("mot de passe oublié", `${user.name} (${user.actorId})`, user, req);
  saveActingDB();
  res.json({ success: true, password, actorId: user.actorId });
});

// ── ID acteur du compte connecté (obligatoire pour participer à un film) ──
app.put("/api/acting/me/actor-id", requireActingAuth, (req, res) => {
  const au = actingDB.actingUsers.find((u) => u.id === req.actingUser.id);
  if (!au) return res.status(404).json({ success: false, message: "Compte introuvable" });
  const clean = String(req.body.actorId || "").trim().toLowerCase().replace(/[^a-z0-9_-]/g, "");
  if (clean.length < 3)
    return res.status(400).json({ success: false, message: "ID acteur invalide (3 caractères min, lettres/chiffres/-/\_)" });
  if (actingDB.actingUsers.some((u) => u.id !== au.id && u.actorId === clean))
    return res.status(409).json({ success: false, message: "Cet ID acteur est déjà pris" });
  au.actorId = clean;
  saveActingDB();
  res.json({ success: true, actorId: clean });
});

// ── Le réalisateur participe au casting de son propre film ──
app.post("/api/acting/projects/:id/cast/me", requireActingAuth, (req, res) => {
  const au = actingDB.actingUsers.find((u) => u.id === req.actingUser.id);
  if (!au) return res.status(404).json({ success: false, message: "Compte introuvable" });
  const project = actingDB.actingProjects.find((p) => p.id === req.params.id);
  if (!project) return res.status(404).json({ success: false, message: "Film introuvable" });
  if (project.directorId !== au.id && !actingRoleIsAdmin(req.actingUser))
    return res.status(403).json({ success: false, message: "Réservé au réalisateur du film" });
  if (!au.actorId)
    return res.status(400).json({ success: false, code: "actorIdRequired", message: "Renseignez d'abord votre ID acteur" });
  if (!project.cast) project.cast = [];
  if (project.cast.some((c) => c.actingUserId === au.id))
    return res.status(409).json({ success: false, message: "Vous êtes déjà dans le casting" });
  let profile = actingDB.actingActors.find((a) => a.actingUserId === au.id);
  if (!profile) {
    profile = {
      id: uuidv4(), name: au.name, bio: "", age: null, specialties: [], photo: "",
      actingRole: "acteur", userId: au.id, actingUserId: au.id, actorId: au.actorId,
      createdAt: Date.now(),
    };
    actingDB.actingActors.push(profile);
  }
  if (!profile.actorId) profile.actorId = au.actorId;
  const entry = { id: uuidv4(), actorId: profile.id, actingUserId: au.id, actorName: au.name, characterId: null, muted: false, addedBy: au.id, addedAt: Date.now() };
  project.cast.push(entry);
  actingAudit("participation casting", `${au.name} → ${project.title || project.id}`, au, req);
  saveActingDB();
  res.json({ success: true, entry });
});

// ── Réinitialisation du mot de passe d'un acteur (réalisateur du casting ou admin) ──
function genActingTempPassword() {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  let out = "";
  for (let i = 0; i < 8; i++) out += alphabet[Math.floor(Math.random() * alphabet.length)];
  return out.slice(0, 4) + "-" + out.slice(4);
}
app.post("/api/acting/users/:id/reset-password", requireActingAuth, (req, res) => {
  const requestUser = req.actingUser;
  const target = actingDB.actingUsers.find((u) => u.id === req.params.id);
  if (!target) return res.status(404).json({ success: false, message: "Compte introuvable" });
  if (!actingRoleIsAdmin(requestUser)) {
    if (!["realisateur", "directeur"].includes(requestUser.actingRole))
      return res.status(403).json({ success: false, message: "Réservé aux réalisateurs" });
    const shares = actingDB.actingProjects.some((p) =>
      p.directorId === requestUser.id && (p.cast || []).some((c) => c.actingUserId === target.id));
    if (!shares)
      return res.status(403).json({ success: false, message: "Cet acteur n'est pas dans votre casting" });
  }
  const password = genActingTempPassword();
  target.password = password;
  actingAudit("mot de passe réinitialisé", `${target.name} (${target.actorId || target.id})`, requestUser, req);
  saveActingDB();
  res.json({ success: true, password, user: { id: target.id, name: target.name, actorId: target.actorId || null } });
});

// ── Admin Acting : comptes (liste, création, rôle, suppression) ──
app.get("/api/acting/users", requireActingAuth, (req, res) => {
  if (!actingRoleIsAdmin(req.actingUser))
    return res.status(403).json({ success: false, message: "Réservé aux admins" });
  const users = actingDB.actingUsers.map((u) => ({
    id: u.id, name: u.name, email: u.email || null, actorId: u.actorId || null,
    actingRole: u.actingRole, isAdmin: actingRoleIsAdmin(u), banned: !!u.banned,
    points: u.points || 0, lastLogin: u.lastLogin || null, createdAt: u.createdAt,
  }));
  res.json({ success: true, users });
});

app.post("/api/acting/users", requireActingAuth, (req, res) => {
  if (!actingRoleIsAdmin(req.actingUser))
    return res.status(403).json({ success: false, message: "Réservé aux admins" });
  const { name, email, password, actingRole = "acteur", actorId } = req.body;
  if (!name || !password)
    return res.status(400).json({ success: false, message: "Nom et mot de passe requis" });
  if (!["acteur", "realisateur", "admin"].includes(actingRole))
    return res.status(400).json({ success: false, message: "Rôle invalide" });
  if (actingRole !== "acteur" && !email)
    return res.status(400).json({ success: false, message: "Email obligatoire pour un réalisateur/admin" });
  const cleanId = actorId
    ? String(actorId).trim().toLowerCase().replace(/[^a-z0-9_-]/g, "")
    : generateActorId(name, actingDB.actingUsers);
  if (cleanId.length < 3)
    return res.status(400).json({ success: false, message: "ID acteur invalide" });
  if (actingDB.actingUsers.some((u) => u.actorId === cleanId))
    return res.status(409).json({ success: false, message: "Cet ID acteur est déjà pris" });
  const user = {
    id: uuidv4(), name: String(name).trim(), email: email ? String(email).toLowerCase().trim() : null,
    actorId: cleanId, password, actingRole, isAdmin: actingRole === "admin", points: 0,
    token: uuidv4(), banned: false, createdAt: Date.now(),
  };
  actingDB.actingUsers.push(user);
  actingAudit("compte créé", `${user.name} (${cleanId}, ${actingRole})`, req.actingUser, req);
  saveActingDB();
  res.json({ success: true, user: sanitizeActingUser(user) });
});

app.put("/api/acting/users/:id/role", requireActingAuth, (req, res) => {
  if (!actingRoleIsAdmin(req.actingUser))
    return res.status(403).json({ success: false, message: "Réservé aux admins" });
  const target = actingDB.actingUsers.find((u) => u.id === req.params.id);
  if (!target) return res.status(404).json({ success: false, message: "Compte introuvable" });
  const role = String(req.body.actingRole || "").trim();
  if (!["acteur", "realisateur", "admin"].includes(role))
    return res.status(400).json({ success: false, message: "Rôle invalide" });
  // Empêche un admin de se retirer lui-même le rôle admin (verrouillage total).
  if (target.id === req.actingUser.id && actingRoleIsAdmin(target) && role !== "admin")
    return res.status(400).json({ success: false, message: "Impossible de retirer votre propre rôle admin" });
  target.actingRole = role;
  target.isAdmin = role === "admin";
  actingAudit("rôle modifié", `${target.name} → ${role}`, req.actingUser, req);
  saveActingDB();
  res.json({ success: true, user: { id: target.id, actingRole: target.actingRole, isAdmin: target.isAdmin } });
});

app.delete("/api/acting/users/:id", requireActingAuth, (req, res) => {
  if (!actingRoleIsAdmin(req.actingUser))
    return res.status(403).json({ success: false, message: "Réservé aux admins" });
  const target = actingDB.actingUsers.find((u) => u.id === req.params.id);
  if (!target) return res.status(404).json({ success: false, message: "Compte introuvable" });
  if (target.id === req.actingUser.id)
    return res.status(400).json({ success: false, message: "Impossible de supprimer votre propre compte" });
  actingAudit("compte supprimé", `${target.name} (${target.actorId || target.id})`, req.actingUser, req);
  actingDB.actingUsers = actingDB.actingUsers.filter((u) => u.id !== target.id);
  for (const p of actingDB.actingProjects) {
    for (const c of p.cast || []) if (c.actingUserId === target.id) c.actingUserId = null;
  }
  saveActingDB();
  res.json({ success: true });
});

function generateActorId(name, users) {
  let base = (name || "user").toLowerCase()
    .normalize("NFD").replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]/g, "_").replace(/_+/g, "_").replace(/^_+|_+$/g, "")
    .substring(0, 20);
  if (!base || base.length < 2) base = "user";
  let candidate = base, i = 1;
  while (users.find(u => u.actorId === candidate)) { candidate = base + "_" + i++; }
  return candidate;
}

// ── Configuration PayPal (admin principal uniquement) ──
app.get("/api/acting/paypal-config", requireAuth, (req, res) => {
  const u = req.currentUser;
  if (!["admin","superadmin","builder"].includes(u.role))
    return res.status(403).json({ success: false });
  res.json({ success: true, config: actingDB.actingPaypalConfig });
});
app.put("/api/acting/paypal-config", requireAuth, (req, res) => {
  const u = req.currentUser;
  if (!["superadmin","builder"].includes(u.role))
    return res.status(403).json({ success: false });
  const { paypalMe, email } = req.body;
  actingDB.actingPaypalConfig = {
    paypalMe: (paypalMe || "").trim(),
    email: (email || "").trim(),
  };
  saveActingDB();
  res.json({ success: true, config: actingDB.actingPaypalConfig });
});

// ── Achat points (demande PayPal) ──
app.post("/api/acting/points/purchase-request", requireActingAuth, (req, res) => {
  const { packageId, points, euros, transactionId } = req.body;
  if (!points || !euros)
    return res.status(400).json({ success: false, message: "Données manquantes" });
  const req_ = {
    id: uuidv4(),
    userId: req.actingUser.id,
    userName: req.actingUser.name,
    packageId: packageId || "custom",
    points: parseInt(points),
    euros: parseFloat(euros),
    transactionId: (transactionId || "").trim(),
    status: "pending",
    createdAt: Date.now(),
  };
  actingDB.actingPointPurchaseRequests.unshift(req_);
  saveActingDB();
  res.json({ success: true, request: req_ });
});

// ── Liste demandes achat (admin) ──
app.get("/api/acting/points/purchase-requests", requireAuth, (req, res) => {
  const u = req.currentUser;
  if (!["admin","superadmin","builder"].includes(u.role))
    return res.status(403).json({ success: false });
  res.json({ success: true, requests: actingDB.actingPointPurchaseRequests || [] });
});

// ── Valider/refuser demande achat (admin) ──
app.put("/api/acting/points/purchase-requests/:id/approve", requireAuth, (req, res) => {
  const u = req.currentUser;
  if (!["admin","superadmin","builder"].includes(u.role))
    return res.status(403).json({ success: false });
  const r = (actingDB.actingPointPurchaseRequests || []).find((x) => x.id === req.params.id);
  if (!r) return res.status(404).json({ success: false });
  if (r.status !== "pending") return res.status(400).json({ success: false, message: "Déjà traité" });
  const au = actingDB.actingUsers.find((x) => x.id === r.userId);
  if (!au) return res.status(404).json({ success: false, message: "Utilisateur acting introuvable" });
  au.points = (au.points || 0) + r.points;
  r.status = "approved";
  r.processedAt = Date.now();
  r.processedBy = u.name;
  saveActingDB();
  res.json({ success: true });
});
app.put("/api/acting/points/purchase-requests/:id/reject", requireAuth, (req, res) => {
  const u = req.currentUser;
  if (!["admin","superadmin","builder"].includes(u.role))
    return res.status(403).json({ success: false });
  const r = (actingDB.actingPointPurchaseRequests || []).find((x) => x.id === req.params.id);
  if (!r) return res.status(404).json({ success: false });
  r.status = "rejected";
  r.processedAt = Date.now();
  r.processedBy = u.name;
  saveActingDB();
  res.json({ success: true });
});

// ── Points acting (redeem code) ──
app.post("/api/acting/points/redeem-code", requireActingAuth, (req, res) => {
  const { code } = req.body;
  if (!code) return res.status(400).json({ success: false, message: "Code requis" });
  const c = (db.pointCodes || []).find((x) => x.code === code.toUpperCase().trim());
  if (!c) return res.status(404).json({ success: false, message: "Code invalide" });
  if (c.usedBy && c.usedBy.includes(req.actingUser.id))
    return res.status(400).json({ success: false, message: "Code déjà utilisé" });
  const au = actingDB.actingUsers.find((x) => x.id === req.actingUser.id);
  if (!au) return res.status(404).json({ success: false });
  if (!c.usedBy) c.usedBy = [];
  c.usedBy.push(au.id);
  au.points = (au.points || 0) + c.points;
  saveActingDB();
  saveDB();
  res.json({ success: true, gained: c.points, points: au.points });
});

// ── Config PayPal publique (pour le frontend) ──
app.get("/api/acting/paypal-config/public", (req, res) => {
  const cfg = actingDB.actingPaypalConfig || {};
  res.json({ success: true, paypalMe: cfg.paypalMe || "", email: cfg.email || "" });
});

// ── Projets (Films) — actingDB ──
app.get("/api/acting/projects", requireActingAuth, (req, res) => {
  let list = actingDB.actingProjects || [];
  if (req.query.mine === "true" && !actingRoleIsAdmin(req.actingUser)) {
    list = list.filter((p) => actingIsProjectMember(p, req.actingUser));
  }
  res.json({ success: true, projects: list });
});
app.get("/api/acting/projects/:id", requireActingAuth, (req, res) => {
  const p = actingDB.actingProjects.find((x) => x.id === req.params.id);
  if (!p) return res.status(404).json({ success: false, message: "Film introuvable" });
  res.json({ success: true, project: p });
});
// ── Avis / idées bêta + journal admin ──
app.post("/api/acting/feedback", requireActingAuth, (req, res) => {
  const message = String(req.body.message || "").trim();
  if (message.length < 3)
    return res.status(400).json({ success: false, message: "Message trop court" });
  const fb = {
    id: uuidv4(),
    userId: req.actingUser.id,
    userName: req.actingUser.name || req.actingUser.actorId || "?",
    email: String(req.body.email || req.actingUser.email || "").trim(),
    message: message.slice(0, 2000),
    status: "new",
    createdAt: Date.now(),
  };
  if (!Array.isArray(actingDB.actingFeedback)) actingDB.actingFeedback = [];
  actingDB.actingFeedback.unshift(fb);
  actingAudit("avis/idée bêta", message.slice(0, 140), req.actingUser, req);
  saveActingDB();
  res.json({ success: true, feedback: { id: fb.id } });
});
app.get("/api/acting/feedback", requireActingAuth, (req, res) => {
  if (!actingRoleIsAdmin(req.actingUser))
    return res.status(403).json({ success: false, message: "Réservé aux admins" });
  res.json({ success: true, feedback: actingDB.actingFeedback || [] });
});
app.get("/api/acting/logs", requireActingAuth, (req, res) => {
  if (!actingRoleIsAdmin(req.actingUser))
    return res.status(403).json({ success: false, message: "Réservé aux admins" });
  const limit = Math.min(250, Math.max(10, parseInt(req.query.limit, 10) || 100));
  res.json({ success: true, logs: (actingDB.actingAuditLog || []).slice(0, limit) });
});

app.post("/api/acting/projects", requireActingAuth, (req, res) => {
  const { title, genre, synopsis, status, visibility } = req.body;
  if (!title)
    return res.status(400).json({ success: false, message: "Titre requis" });
  const ALLOWED_VISIBILITY = ["public", "soon", "actors", "private"];
  const baseSlug = slugify(title);
  let slug = baseSlug;
  let n = 2;
  while(actingDB.actingProjects.find(x=>x.slug===slug)) slug = baseSlug+'-'+n++;
  const p = {
    id: uuidv4(),
    slug,
    title,
    genre: genre || "",
    synopsis: synopsis || "",
    status: status || "development",
    visibility: ALLOWED_VISIBILITY.includes(visibility) ? visibility : "actors",
    directorId: req.actingUser.id,
    directorName: req.actingUser.name,
    actors: [],
    scenes: [],
    tasks: [],
    announcements: [],
    customQuestions: [],
    createdAt: Date.now(),
  };
  actingDB.actingProjects.unshift(p);
  actingAudit("film créé", `${p.title} (${p.visibility})`, req.actingUser, req);
  saveActingDB();
  res.json({ success: true, project: p });
});
app.put("/api/acting/projects/:id", requireActingAuth, (req, res) => {
  const p = actingDB.actingProjects.find((x) => x.id === req.params.id);
  if (!p) return res.status(404).json({ success: false });
  const au = req.actingUser;
  if (p.directorId !== au.id && !au.isMainAdmin)
    return res.status(403).json({ success: false, message: "Non autorisé" });
  const { title, genre, synopsis, status, actors, visibility, thumbnail, applicationsOpen } = req.body;
  if (title) p.title = title;
  if (genre !== undefined) p.genre = genre;
  if (synopsis !== undefined) p.synopsis = synopsis;
  if (status) p.status = status;
  if (actors) p.actors = actors;
  if (visibility !== undefined && ["public", "soon", "actors", "private"].includes(visibility)) p.visibility = visibility;
  if (thumbnail !== undefined && thumbnail !== p.thumbnail) {
    const oldThumb = p.thumbnail;
    p.thumbnail = thumbnail;
    if (oldThumb) deleteActingPosterByUrl(oldThumb).catch(() => {});
  }
  if (applicationsOpen !== undefined) p.applicationsOpen = applicationsOpen;
  p.updatedAt = Date.now();
  saveActingDB();
  res.json({ success: true, project: p });
});
app.delete("/api/acting/projects/:id", requireActingAuth, (req, res) => {
  const au = req.actingUser;
  const p = actingDB.actingProjects.find((x) => x.id === req.params.id);
  if (!p) return res.status(404).json({ success: false });
  if (p.directorId !== au.id && !au.isMainAdmin)
    return res.status(403).json({ success: false, message: "Non autorisé" });
  actingAudit("film supprimé", p.title, au, req);
  actingDB.actingProjects = actingDB.actingProjects.filter((x) => x.id !== req.params.id);
  if (p.thumbnail) deleteActingPosterByUrl(p.thumbnail).catch(() => {});
  saveActingDB();
  res.json({ success: true });
});

// ── Upload thumbnail image ──
const actingUploadDir = path.join(ROOT_DIR, 'public', 'acting', 'uploads');
if (!fs.existsSync(actingUploadDir)) fs.mkdirSync(actingUploadDir, { recursive: true });
const ACTING_POSTER_ALLOWED_MIMES = new Set(["image/jpeg", "image/png", "image/webp", "image/gif", "image/avif"]);
const multerActing = require('multer')({
  dest: actingUploadDir,
  limits: { fileSize: 8 * 1024 * 1024 }, // 8MB max
  fileFilter: (req, file, cb) => {
    if (!ACTING_POSTER_ALLOWED_MIMES.has(String(file.mimetype || '').toLowerCase()))
      return cb(new Error("Format d'image non pris en charge (JPG, PNG, WebP, GIF)."));
    cb(null, true);
  }
});
app.post("/api/acting/upload/thumbnail", requireActingAuth, (req, res) => {
  multerActing.single('file')(req, res, async (err) => {
    if (err) return res.status(400).json({ success: false, message: err.message });
    if (!req.file) return res.status(400).json({ success: false, message: 'Aucun fichier' });
    const tmpPath = req.file.path;
    const mime = String(req.file.mimetype || 'image/jpeg').toLowerCase();
    try {
      if (tursoPostersAvailable()) {
        const id = uuidv4();
        const buf = fs.readFileSync(tmpPath);
        await saveActingPoster(ACTING_POSTER_KEY_PREFIX + id, buf, mime);
        try { fs.unlinkSync(tmpPath); } catch {}
        return res.json({ success: true, url: '/acting/poster/' + id });
      }
      // Sans Turso configuré (développement local uniquement) : fichier local.
      const ext = actingPosterExtFromMime(mime);
      const newName = req.file.filename + ext;
      fs.renameSync(tmpPath, path.join(actingUploadDir, newName));
      res.json({ success: true, url: '/acting/uploads/' + newName });
    } catch (e) {
      try { fs.unlinkSync(tmpPath); } catch {}
      console.error("❌ Enregistrement affiche:", e.message);
      res.status(500).json({ success: false, message: "Impossible d'enregistrer l'affiche dans le stockage persistant Turso." });
    }
  });
});
// Affiche persistante servie depuis Turso (URL stable : /acting/poster/<id>).
app.get("/acting/poster/:id", async (req, res) => {
  const id = String(req.params.id || "");
  if (!/^[a-zA-Z0-9-]{8,80}$/.test(id)) return res.status(404).end();
  if (!tursoPostersAvailable()) return res.status(404).end();
  try {
    const data = await readActingPoster(ACTING_POSTER_KEY_PREFIX + id);
    if (data && sendActingPoster(res, data)) return;
  } catch (e) {
    console.error("❌ Lecture affiche Turso:", e.message);
    return res.status(502).end();
  }
  res.status(404).end();
});

// ── Scripts — actingDB ──
app.get("/api/acting/scripts", requireActingAuth, (req, res) => {
  let s = actingDB.actingScripts || [];
  const au = req.actingUser;
  if (req.query.projectId) s = s.filter((x) => x.projectId === req.query.projectId);
  if (req.query.mine === "true" && !actingRoleIsAdmin(au)) {
    const directed = new Set(
      (actingDB.actingProjects || []).filter((p) => p.directorId === au.id).map((p) => p.id),
    );
    s = s.filter((x) =>
      (x.assignedUserIds || []).includes(au.id) ||
      x.authorId === au.id ||
      (x.projectId && directed.has(x.projectId))
    );
  }
  res.json({ success: true, scripts: s });
});
app.post("/api/acting/scripts", requireActingAuth, (req, res) => {
  const { title, content, projectId, scenes, assignedUserIds = [], schedule = "" } = req.body;
  if (!title)
    return res.status(400).json({ success: false, message: "Titre requis" });
  const assigned = Array.isArray(assignedUserIds) ? assignedUserIds : [];
  const s = {
    id: uuidv4(),
    title,
    content: content || "",
    projectId: projectId || null,
    scenes: scenes || [],
    assignedUserIds: assigned,
    assignedNames: assigned.map((id) => (actingDB.actingUsers.find((u) => u.id === id) || {}).name).filter(Boolean),
    schedule: schedule || "",
    authorId: req.actingUser.id,
    authorName: req.actingUser.name,
    createdAt: Date.now(),
  };
  actingDB.actingScripts.unshift(s);
  saveActingDB();
  res.json({ success: true, script: s });
});
app.put("/api/acting/scripts/:id", requireActingAuth, (req, res) => {
  const s = actingDB.actingScripts.find((x) => x.id === req.params.id);
  if (!s) return res.status(404).json({ success: false });
  const { title, content, scenes, projectId, assignedUserIds, schedule } = req.body;
  if (title) s.title = title;
  if (content !== undefined) s.content = content;
  if (scenes) s.scenes = scenes;
  if (projectId !== undefined) s.projectId = projectId;
  if (assignedUserIds !== undefined || schedule !== undefined) {
    const project = s.projectId ? actingDB.actingProjects.find((p) => p.id === s.projectId) : null;
    if (project && project.directorId !== req.actingUser.id && !req.actingUser.isMainAdmin)
      return res.status(403).json({ success: false, message: "Seul le réalisateur peut assigner ce script" });
    if (assignedUserIds !== undefined) {
      s.assignedUserIds = Array.isArray(assignedUserIds) ? assignedUserIds : [];
      s.assignedNames = s.assignedUserIds
        .map((id) => (actingDB.actingUsers.find((u) => u.id === id) || {}).name)
        .filter(Boolean);
    }
    if (schedule !== undefined) s.schedule = schedule;
  }
  s.updatedAt = Date.now();
  saveActingDB();
  res.json({ success: true, script: s });
});
app.delete("/api/acting/scripts/:id", requireActingAuth, (req, res) => {
  const s = actingDB.actingScripts.find(x => x.id === req.params.id);
  if (!s) return res.status(404).json({ success: false });
  const project = s.projectId ? actingDB.actingProjects.find(p => p.id === s.projectId) : null;
  const au = req.actingUser;
  if (project && project.directorId !== au.id && s.authorId !== au.id && !au.isMainAdmin)
    return res.status(403).json({ success: false, message: "Non autorisé" });
  actingDB.actingScripts = actingDB.actingScripts.filter((x) => x.id !== req.params.id);
  saveActingDB();
  res.json({ success: true });
});

// PUT /api/acting/scripts/reorder — réorganiser l'ordre des scripts d'un projet
app.put("/api/acting/scripts/reorder", requireActingAuth, (req, res) => {
  const { projectId, orderedIds } = req.body;
  if (!Array.isArray(orderedIds)) return res.status(400).json({ success: false });
  const au = req.actingUser;
  if (projectId) {
    const project = actingDB.actingProjects.find(p => p.id === projectId);
    if (project && project.directorId !== au.id && !au.isMainAdmin)
      return res.status(403).json({ success: false });
  }
  // Réordonner les scripts en suivant orderedIds
  const otherScripts = actingDB.actingScripts.filter(s => s.projectId !== projectId);
  const projectScripts = actingDB.actingScripts.filter(s => s.projectId === projectId);
  const reordered = orderedIds.map(id => projectScripts.find(s => s.id === id)).filter(Boolean);
  // Garder les scripts du projet non listés à la fin
  const unlisted = projectScripts.filter(s => !orderedIds.includes(s.id));
  actingDB.actingScripts = [...otherScripts, ...reordered, ...unlisted];
  saveActingDB();
  res.json({ success: true });
});

// ── Personnages — actingDB ──
app.get("/api/acting/characters", requireActingAuth, (req, res) => {
  let c = actingDB.actingCharacters || [];
  if (req.query.scriptId) c = c.filter((x) => x.scriptId === req.query.scriptId);
  // Personnages du compte = partagés entre tous les films (projectId null) + ceux du film.
  if (req.query.projectId) c = c.filter((x) => !x.projectId || x.projectId === req.query.projectId);
  res.json({ success: true, characters: c });
});
app.post("/api/acting/characters", requireActingAuth, (req, res) => {
  const { name, description, scriptId, projectId, actorId, actorName, notes, role } = req.body;
  if (!name)
    return res.status(400).json({ success: false, message: "Nom requis" });
  const c = {
    id: uuidv4(),
    name,
    description: description || "",
    role: role || "",
    scriptId: scriptId || null,
    projectId: null,
    actorId: actorId || null,
    actorName: actorName || "",
    notes: notes || "",
    createdAt: Date.now(),
  };
  actingDB.actingCharacters.push(c);
  actingAudit("personnage créé", c.name, req.actingUser, req);
  saveActingDB();
  res.json({ success: true, character: c });
});
app.put("/api/acting/characters/:id", requireActingAuth, (req, res) => {
  const c = actingDB.actingCharacters.find((x) => x.id === req.params.id);
  if (!c) return res.status(404).json({ success: false });
  const { name, description, actorId, actorName, notes, role, scriptId, projectId } = req.body;
  if (name) c.name = name;
  if (description !== undefined) c.description = description;
  if (actorId !== undefined) c.actorId = actorId;
  if (actorName !== undefined) c.actorName = actorName;
  if (notes !== undefined) c.notes = notes;
  if (role !== undefined) c.role = role;
  if (scriptId !== undefined) c.scriptId = scriptId;
  if (projectId !== undefined) c.projectId = projectId;
  c.updatedAt = Date.now();
  actingAudit("personnage modifié", c.name, req.actingUser, req);
  saveActingDB();
  res.json({ success: true, character: c });
});
app.delete("/api/acting/characters/:id", requireActingAuth, (req, res) => {
  const gone = (actingDB.actingCharacters || []).find((x) => x.id === req.params.id);
  actingDB.actingCharacters = actingDB.actingCharacters.filter((x) => x.id !== req.params.id);
  actingAudit("personnage supprimé", gone ? gone.name : req.params.id, req.actingUser, req);
  saveActingDB();
  res.json({ success: true });
});

// ── Acteurs (profils) — actingDB ──
app.get("/api/acting/actors", requireActingAuth, (req, res) => {
  res.json({ success: true, actors: actingDB.actingActors || [] });
});
app.post("/api/acting/actors", requireActingAuth, (req, res) => {
  const { name, bio, age, specialties, photo, actingRole } = req.body;
  if (!name)
    return res.status(400).json({ success: false, message: "Nom requis" });
  const a = {
    id: uuidv4(),
    name,
    bio: bio || "",
    age: age || null,
    specialties: specialties || [],
    photo: photo || "",
    actingRole: actingRole || "acteur",
    userId: req.actingUser.id,
    createdAt: Date.now(),
  };
  actingDB.actingActors.push(a);
  saveActingDB();
  res.json({ success: true, actor: a });
});
// Fiche acteur du compte connecté (self-service, comme la page Acteurs mais pour soi)
app.put("/api/acting/actors/me", requireActingAuth, (req, res) => {
  const au = req.actingUser;
  const a = (actingDB.actingActors || []).find((x) => x.actingUserId === au.id || x.userId === au.id);
  if (!a) return res.status(404).json({ success: false, message: "Aucune fiche acteur liée à votre compte" });
  const { name, bio, age, specialties, photo } = req.body;
  if (name) a.name = String(name).trim();
  if (bio !== undefined) a.bio = bio;
  if (age !== undefined) a.age = age;
  if (specialties !== undefined)
    a.specialties = Array.isArray(specialties) ? specialties : String(specialties || "").split(",").map((s) => s.trim()).filter(Boolean);
  if (photo !== undefined) a.photo = photo;
  a.updatedAt = Date.now();
  if (name) {
    for (const p of actingDB.actingProjects || [])
      for (const c of p.cast || []) if (c.actingUserId === au.id || c.actorId === a.id) c.actorName = a.name;
    for (const ch of actingDB.actingCharacters || []) if (ch.actorId === a.id) ch.actorName = a.name;
    const u = actingDB.actingUsers.find((x) => x.id === au.id);
    if (u) u.name = a.name;
  }
  actingAudit("fiche acteur modifiée", a.name, au, req);
  saveActingDB();
  res.json({ success: true, actor: a });
});
app.put("/api/acting/actors/:id", requireActingAuth, (req, res) => {
  const a = actingDB.actingActors.find((x) => x.id === req.params.id);
  if (!a) return res.status(404).json({ success: false });
  const au = req.actingUser;
  if (a.userId !== au.id && a.actingUserId !== au.id && !au.isMainAdmin)
    return res.status(403).json({ success: false, message: "Non autorisé" });
  const { name, bio, age, specialties, photo, actingRole } = req.body;
  if (name) a.name = name;
  if (bio !== undefined) a.bio = bio;
  if (age !== undefined) a.age = age;
  if (specialties) a.specialties = specialties;
  if (photo !== undefined) a.photo = photo;
  if (actingRole) a.actingRole = actingRole;
  a.updatedAt = Date.now();
  actingAudit("acteur modifié", a.name, au, req);
  saveActingDB();
  res.json({ success: true, actor: a });
});
app.delete("/api/acting/actors/:id", requireActingAuth, (req, res) => {
  const au = req.actingUser;
  const a = actingDB.actingActors.find((x) => x.id === req.params.id);
  if (!a) return res.status(404).json({ success: false });
  if (a.userId !== au.id && !au.isMainAdmin)
    return res.status(403).json({ success: false, message: "Non autorisé" });
  actingDB.actingActors = actingDB.actingActors.filter((x) => x.id !== req.params.id);
  saveActingDB();
  res.json({ success: true });
});

// ══════════════════════════════════════════════════════
//  ACTING STUDIO — ROUTES ADMIN
// ══════════════════════════════════════════════════════

// GET liste tous les utilisateurs acting
app.get("/api/acting/admin/users", requireAuth, (req, res) => {
  const u = req.currentUser;
  if (!["admin", "superadmin", "builder"].includes(u.role))
    return res.status(403).json({ success: false, message: "Non autorisé" });
  const users = (actingDB.actingUsers || []).map((au) => ({
    id: au.id,
    name: au.name,
    actingRole: au.actingRole,
    email: au.email || null,
    actorId: au.actorId || null,
    points: au.points || 0,
    createdAt: au.createdAt,
    banned: au.banned || false,
  }));
  res.json({ success: true, users });
});

// PUT ban/unban utilisateur acting
app.put("/api/acting/admin/users/:id/ban", requireAuth, (req, res) => {
  const u = req.currentUser;
  if (!["admin", "superadmin", "builder"].includes(u.role))
    return res.status(403).json({ success: false, message: "Non autorisé" });
  const au = actingDB.actingUsers.find((x) => x.id === req.params.id);
  if (!au) return res.status(404).json({ success: false, message: "Utilisateur introuvable" });
  au.banned = req.body.banned === true;
  saveActingDB();
  res.json({ success: true, banned: au.banned });
});

// PUT attribuer/retirer des points acting
app.put("/api/acting/admin/users/:id/points", requireAuth, (req, res) => {
  const u = req.currentUser;
  if (!["admin", "superadmin", "builder"].includes(u.role))
    return res.status(403).json({ success: false, message: "Non autorisé" });
  const au = actingDB.actingUsers.find((x) => x.id === req.params.id);
  if (!au) return res.status(404).json({ success: false, message: "Utilisateur introuvable" });
  const delta = parseInt(req.body.points) || 0;
  au.points = Math.max(0, (au.points || 0) + delta);
  saveActingDB();
  res.json({ success: true, points: au.points });
});

// GET demandes achat avec filtre statut
app.get("/api/acting/admin/purchase-requests", requireAuth, (req, res) => {
  const u = req.currentUser;
  if (!["admin", "superadmin", "builder"].includes(u.role))
    return res.status(403).json({ success: false, message: "Non autorisé" });
  const status = req.query.status || "pending";
  const requests = (actingDB.actingPointPurchaseRequests || [])
    .filter((r) => r.status === status)
    .map((r) => ({
      id: r.id,
      userId: r.userId,
      userName: r.userName,
      transactionId: r.transactionId,
      amount: r.euros,
      pointsRequested: r.points,
      status: r.status,
      createdAt: r.createdAt,
      processedAt: r.processedAt || null,
      processedBy: r.processedBy || null,
    }));
  res.json({ success: true, requests });
});

// ── Git Push manuel (superadmin) ──
app.post("/api/admin/gitpush", requireAuth, (req, res) => {
  const u = req.currentUser;
  if (!["superadmin", "builder"].includes(u.role))
    return res.status(403).json({ success: false, message: "Non autorisé" });
  const { GITHUB_USER, GITHUB_TOKEN } = process.env;
  if (!GITHUB_USER || !GITHUB_TOKEN)
    return res.status(400).json({ success: false, message: "GITHUB_USER/GITHUB_TOKEN manquants" });
  try {
    const { spawn } = require("child_process");
    const gp = spawn("node", ["scripts/gitpush.js"], { stdio: "inherit", detached: true });
    gp.unref();
    res.json({ success: true, message: "Git push lancé en arrière-plan" });
  } catch (e) {
    res.status(500).json({ success: false, message: e.message });
  }
});

try {
  if (!process.env.DEVMODE) skybotManager.initAll(db.users); // DEVMODE : pas de bots
} catch (e) {
  console.warn("[SkybotManager] ⚠️  Erreur au démarrage :", e.message);
}

// ══════════════════════════════════════════════════════
//  AUTO-PING (keep-alive toutes les 10 sec)
// ══════════════════════════════════════════════════════
(function startKeepAlive() {
  const PING_INTERVAL = 10 * 1000; // 10 secondes
  const url = process.env.SERVER_URL;
  if (!url) return;
  const https = require("https");
  const http = require("http");
  const mod = url.startsWith("https") ? https : http;
  function ping() {
    try {
      const req = mod.get(`${url.replace(/\/$/, "")}/api/status`, (res) => {
        // consommation silencieuse de la réponse
        res.resume();
      });
      req.on("error", () => {});
      req.setTimeout(10000, () => req.destroy());
    } catch {}
  }
  setInterval(ping, PING_INTERVAL);
  console.log("[KeepAlive] ✅ Auto-ping activé (toutes les 10 sec)");
})();

// ══════════════════════════════════════════════════════
//  LOGS FICHIERS — API
// ══════════════════════════════════════════════════════

// GET /api/admin/logs/services — liste des services disponibles
app.get("/api/admin/logs/services", requireAdmin, (req, res) => {
  try {
    if (!fs.existsSync(LOGS_DIR)) return res.json({ success: true, services: [] });
    const services = fs.readdirSync(LOGS_DIR).filter(f =>
      fs.statSync(path.join(LOGS_DIR, f)).isDirectory()
    );
    res.json({ success: true, services });
  } catch (e) {
    res.status(500).json({ success: false, message: e.message });
  }
});

// GET /api/admin/logs/files?service=auth&period=today|hour|15min|week|month|all
app.get("/api/admin/logs/files", requireAdmin, (req, res) => {
  try {
    const { service = "all", period = "today", search = "" } = req.query;
    const now = Date.now();
    let sinceTs = 0;
    if (period === "15min") sinceTs = now - 15 * 60 * 1000;
    else if (period === "1h") sinceTs = now - 60 * 60 * 1000;
    else if (period === "today") sinceTs = new Date().setHours(0, 0, 0, 0);
    else if (period === "week") sinceTs = now - 7 * 24 * 60 * 60 * 1000;
    else if (period === "month") sinceTs = now - 30 * 24 * 60 * 60 * 1000;

    const results = [];
    const services = service === "all"
      ? (fs.existsSync(LOGS_DIR) ? fs.readdirSync(LOGS_DIR).filter(f => fs.statSync(path.join(LOGS_DIR, f)).isDirectory()) : [])
      : [service];

    for (const svc of services) {
      const dir = path.join(LOGS_DIR, svc);
      if (!fs.existsSync(dir)) continue;
      const files = fs.readdirSync(dir).filter(f => f.endsWith(".jsonl")).sort().reverse();
      for (const file of files) {
        const dateStr = file.replace(".jsonl", "");
        const fileDate = new Date(dateStr + "T23:59:59Z").getTime();
        if (sinceTs > 0 && fileDate < sinceTs) break;
        const raw = fs.readFileSync(path.join(dir, file), "utf8");
        const lines = raw.trim().split("\n").filter(Boolean);
        for (const line of lines) {
          try {
            const entry = JSON.parse(line);
            if (entry.ts < sinceTs) continue;
            if (search && !JSON.stringify(entry).toLowerCase().includes(search.toLowerCase())) continue;
            results.push({ ...entry, _service: svc });
          } catch {}
        }
      }
    }
    results.sort((a, b) => b.ts - a.ts);
    res.json({ success: true, total: results.length, logs: results.slice(0, 500) });
  } catch (e) {
    res.status(500).json({ success: false, message: e.message });
  }
});

// ══════════════════════════════════════════════════════
//  ACTING STUDIO — CODES D'INSCRIPTION
// ══════════════════════════════════════════════════════

function generateRegCode() {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  let code = "";
  for (let i = 0; i < 8; i++) code += chars[Math.floor(Math.random() * chars.length)];
  return code;
}

// POST /api/acting/admin/generate-code — génère un code d'invitation acting (admin)
app.post("/api/acting/admin/generate-code", requireAuth, (req, res) => {
  const u = req.currentUser;
  if (!["admin", "superadmin", "builder"].includes(u.role))
    return res.status(403).json({ success: false, message: "Non autorisé" });
  const { actingRole = "acteur", note = "" } = req.body;
  let code;
  do { code = generateRegCode(); }
  while (actingDB.actingRegCodes.some(c => c.code === code));
  const entry = { id: uuidv4(), code, actingRole, note, createdBy: u.id, createdAt: Date.now(), used: false, usedBy: null, usedAt: null };
  actingDB.actingRegCodes.push(entry);
  saveActingDB();
  res.json({ success: true, code: entry });
});

// GET /api/acting/admin/codes — liste des codes d'invitation
app.get("/api/acting/admin/codes", requireAuth, (req, res) => {
  const u = req.currentUser;
  if (!["admin", "superadmin", "builder"].includes(u.role))
    return res.status(403).json({ success: false, message: "Non autorisé" });
  res.json({ success: true, codes: actingDB.actingRegCodes || [] });
});

// DELETE /api/acting/admin/codes/:id — supprimer un code
app.delete("/api/acting/admin/codes/:id", requireAuth, (req, res) => {
  const u = req.currentUser;
  if (!["admin", "superadmin", "builder"].includes(u.role))
    return res.status(403).json({ success: false, message: "Non autorisé" });
  actingDB.actingRegCodes = actingDB.actingRegCodes.filter(c => c.id !== req.params.id);
  saveActingDB();
  res.json({ success: true });
});

// POST /api/acting/register-with-code — inscription acting avec code d'invitation
app.post("/api/acting/register-with-code", (req, res) => {
  const { code, name, email, password } = req.body;
  if (!code || !name || !email || !password)
    return res.status(400).json({ success: false, message: "Champs requis manquants" });
  const codeEntry = actingDB.actingRegCodes.find(c => c.code === code.toUpperCase() && !c.used);
  if (!codeEntry)
    return res.status(400).json({ success: false, message: "Code invalide ou déjà utilisé" });
  if (actingDB.actingUsers.some(u => u.email === email))
    return res.status(400).json({ success: false, message: "Email déjà utilisé" });
  const hashedPwd = require("crypto").createHash("sha256").update(password).digest("hex");
  const newUser = {
    id: uuidv4(), name, email, password: hashedPwd,
    actingRole: codeEntry.actingRole || "acteur",
    points: 0, banned: false, createdAt: Date.now(),
    inviteCode: code.toUpperCase(),
  };
  actingDB.actingUsers.push(newUser);
  codeEntry.used = true;
  codeEntry.usedBy = newUser.id;
  codeEntry.usedAt = Date.now();
  saveActingDB();
  res.json({ success: true, message: "Compte créé avec succès" });
});

// ══════════════════════════════════════════════════════
//  ACTING STUDIO — VOTES DE RÉALISATEURS
// ══════════════════════════════════════════════════════

// GET /api/acting/votes
app.get("/api/acting/votes", requireActingAuth, (req, res) => {
  const au = req.actingUser;
  const myProjectIds = new Set();
  for (const p of actingDB.actingProjects) {
    if (p.directorId === au.id) myProjectIds.add(p.id);
    if ((p.cast || []).some(c => c.actingUserId === au.id)) myProjectIds.add(p.id);
    if ((p.crew || []).some(m => m.userId === au.id)) myProjectIds.add(p.id);
  }
  // Afficher les votes sans projectId (globaux) + ceux des films où la personne est impliquée
  const votes = (actingDB.actingVotes || []).filter(v => !v.projectId || myProjectIds.has(v.projectId));
  res.json({ success: true, votes });
});

// POST /api/acting/votes — créer un vote (réalisateur seulement)
app.post("/api/acting/votes", requireActingAuth, (req, res) => {
  const au = req.actingUser;
  if (!["realisateur", "directeur"].includes(au.actingRole) && !au.isMainAdmin)
    return res.status(403).json({ success: false, message: "Réservé aux réalisateurs" });
  const { title, type = "general", options = [], projectId = null } = req.body;
  if (!title || !Array.isArray(options) || options.length < 2)
    return res.status(400).json({ success: false, message: "Titre et au moins 2 options requis" });
  if (projectId) {
    const proj = (actingDB.actingProjects || []).find(p => p.id === projectId);
    if (!proj) return res.status(404).json({ success: false, message: "Film introuvable" });
    if (proj.directorId !== au.id && !au.isMainAdmin)
      return res.status(403).json({ success: false, message: "Réservé au réalisateur du film" });
  }
  const vote = {
    id: uuidv4(), title, type, projectId,
    options: options.map((label, i) => ({ id: uuidv4(), label: String(label), votes: [] })),
    createdBy: au.id, createdByName: au.name,
    createdAt: Date.now(), status: "open", closedAt: null,
  };
  actingDB.actingVotes.push(vote);
  saveActingDB();
  res.json({ success: true, vote });
});

// POST /api/acting/votes/:id/vote — voter
app.post("/api/acting/votes/:id/vote", requireActingAuth, (req, res) => {
  const au = req.actingUser;
  const vote = actingDB.actingVotes.find(v => v.id === req.params.id);
  if (!vote) return res.status(404).json({ success: false, message: "Vote introuvable" });
  if (vote.status !== "open") return res.status(400).json({ success: false, message: "Vote clôturé" });
  const { optionId } = req.body;
  if (!optionId) return res.status(400).json({ success: false, message: "optionId requis" });
  const opt = vote.options.find(o => o.id === optionId);
  if (!opt) return res.status(404).json({ success: false, message: "Option introuvable" });
  // Retirer vote précédent
  vote.options.forEach(o => { o.votes = o.votes.filter(uid => uid !== au.id); });
  opt.votes.push(au.id);
  saveActingDB();
  res.json({ success: true, vote });
});

// PUT /api/acting/votes/:id/close — clôturer un vote (réalisateur)
app.put("/api/acting/votes/:id/close", requireActingAuth, (req, res) => {
  const au = req.actingUser;
  const vote = actingDB.actingVotes.find(v => v.id === req.params.id);
  if (!vote) return res.status(404).json({ success: false });
  if (vote.createdBy !== au.id && !au.isMainAdmin)
    return res.status(403).json({ success: false, message: "Non autorisé" });
  vote.status = "closed";
  vote.closedAt = Date.now();
  saveActingDB();
  res.json({ success: true, vote });
});

// DELETE /api/acting/votes/:id — supprimer un vote
app.delete("/api/acting/votes/:id", requireActingAuth, (req, res) => {
  const au = req.actingUser;
  const vote = actingDB.actingVotes.find(v => v.id === req.params.id);
  if (!vote) return res.status(404).json({ success: false });
  if (vote.createdBy !== au.id && !au.isMainAdmin)
    return res.status(403).json({ success: false, message: "Non autorisé" });
  actingDB.actingVotes = actingDB.actingVotes.filter(v => v.id !== req.params.id);
  saveActingDB();
  res.json({ success: true });
});

// ══════════════════════════════════════════════════════
//  ACTING STUDIO — RENDEZ-VOUS DE TOURNAGE
// ══════════════════════════════════════════════════════

// GET /api/acting/appointments
app.get("/api/acting/appointments", requireActingAuth, (req, res) => {
  const au = req.actingUser;
  const { projectId } = req.query;
  let appts = actingDB.actingAppointments || [];
  if (projectId) {
    appts = appts.filter(a => a.projectId === projectId);
  } else {
    // Filtrer : RDVs sans projectId (globaux) + ceux des films où la personne est impliquée
    const myProjectIds = new Set();
    for (const p of actingDB.actingProjects) {
      if (p.directorId === au.id) myProjectIds.add(p.id);
      if ((p.cast || []).some(c => c.actingUserId === au.id)) myProjectIds.add(p.id);
      if ((p.crew || []).some(m => m.userId === au.id)) myProjectIds.add(p.id);
    }
    appts = appts.filter(a => !a.projectId || myProjectIds.has(a.projectId));
  }
  res.json({ success: true, appointments: appts });
});

// POST /api/acting/appointments — créer un RDV (réalisateur)
app.post("/api/acting/appointments", requireActingAuth, (req, res) => {
  const au = req.actingUser;
  if (!["realisateur", "directeur"].includes(au.actingRole) && !au.isMainAdmin)
    return res.status(403).json({ success: false, message: "Réservé aux réalisateurs" });
  const { title, date, location = "", participants = [], notes = "", projectId = null } = req.body;
  if (!title || !date)
    return res.status(400).json({ success: false, message: "Titre et date requis" });
  if (projectId) {
    const proj = (actingDB.actingProjects || []).find(p => p.id === projectId);
    if (!proj) return res.status(404).json({ success: false, message: "Film introuvable" });
    if (proj.directorId !== au.id && !au.isMainAdmin)
      return res.status(403).json({ success: false, message: "Réservé au réalisateur du film" });
  }
  const appt = {
    id: uuidv4(), title,
    date: new Date(date).getTime(),
    location, participants: Array.isArray(participants) ? participants : [],
    notes, projectId,
    createdBy: au.id, createdByName: au.name,
    createdAt: Date.now(), status: "scheduled",
  };
  actingDB.actingAppointments.push(appt);
  // Notifier les participants
  const targets = Array.isArray(appt.participants) ? appt.participants : [];
  if (targets.length) {
    const dateStr = new Date(appt.date).toLocaleDateString("fr-FR", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
    pushActingNotification(targets, `📅 Nouveau RDV : ${appt.title}`, `Planifié le ${dateStr}${appt.location ? " — " + appt.location : ""}`, "appointment");
  }
  saveActingDB();
  res.json({ success: true, appointment: appt });
});

// PUT /api/acting/appointments/:id — modifier un RDV
app.put("/api/acting/appointments/:id", requireActingAuth, (req, res) => {
  const au = req.actingUser;
  const appt = actingDB.actingAppointments.find(a => a.id === req.params.id);
  if (!appt) return res.status(404).json({ success: false });
  if (appt.createdBy !== au.id && !au.isMainAdmin)
    return res.status(403).json({ success: false, message: "Non autorisé" });
  const { title, date, location, participants, notes, status } = req.body;
  if (title) appt.title = title;
  if (date) appt.date = new Date(date).getTime();
  if (location !== undefined) appt.location = location;
  if (participants) appt.participants = participants;
  if (notes !== undefined) appt.notes = notes;
  if (status) appt.status = status;
  appt.updatedAt = Date.now();
  saveActingDB();
  res.json({ success: true, appointment: appt });
});

// POST /api/acting/appointments/:id/confirm — confirmer sa présence
app.post("/api/acting/appointments/:id/confirm", requireActingAuth, (req, res) => {
  const au = req.actingUser;
  const appt = actingDB.actingAppointments.find(a => a.id === req.params.id);
  if (!appt) return res.status(404).json({ success: false });
  if (!appt.confirmed) appt.confirmed = [];
  if (!appt.declined) appt.declined = [];
  appt.confirmed = appt.confirmed.filter(id => id !== au.id);
  appt.declined = appt.declined.filter(id => id !== au.id);
  appt.confirmed.push(au.id);
  saveActingDB();
  res.json({ success: true });
});

// POST /api/acting/appointments/:id/decline — décliner
app.post("/api/acting/appointments/:id/decline", requireActingAuth, (req, res) => {
  const au = req.actingUser;
  const appt = actingDB.actingAppointments.find(a => a.id === req.params.id);
  if (!appt) return res.status(404).json({ success: false });
  if (!appt.confirmed) appt.confirmed = [];
  if (!appt.declined) appt.declined = [];
  appt.confirmed = appt.confirmed.filter(id => id !== au.id);
  appt.declined = appt.declined.filter(id => id !== au.id);
  appt.declined.push(au.id);
  saveActingDB();
  res.json({ success: true });
});

// DELETE /api/acting/appointments/:id
app.delete("/api/acting/appointments/:id", requireActingAuth, (req, res) => {
  const au = req.actingUser;
  const appt = actingDB.actingAppointments.find(a => a.id === req.params.id);
  if (!appt) return res.status(404).json({ success: false });
  if (appt.createdBy !== au.id && !au.isMainAdmin)
    return res.status(403).json({ success: false, message: "Non autorisé" });
  actingDB.actingAppointments = actingDB.actingAppointments.filter(a => a.id !== req.params.id);
  saveActingDB();
  res.json({ success: true });
});

// ══════════════════════════════════════════════════════
//  ACTING STUDIO — CAST ACTEUR → PROJET
// ══════════════════════════════════════════════════════

// GET /api/acting/projects/:id/cast — liste des acteurs castés dans un projet
app.get("/api/acting/projects/:id/cast", requireActingAuth, (req, res) => {
  const project = actingDB.actingProjects.find(p => p.id === req.params.id);
  if (!project) return res.status(404).json({ success: false });
  res.json({ success: true, cast: project.cast || [] });
});

// POST /api/acting/projects/:id/cast — ajouter un acteur (existant, compte acting, ou nouveau)
app.post("/api/acting/projects/:id/cast", requireActingAuth, (req, res) => {
  const au = req.actingUser;
  if (!["realisateur", "directeur"].includes(au.actingRole) && !au.isMainAdmin)
    return res.status(403).json({ success: false, message: "Réservé aux réalisateurs" });
  const project = actingDB.actingProjects.find(p => p.id === req.params.id);
  if (!project) return res.status(404).json({ success: false, message: "Projet introuvable" });
  if (!project.cast) project.cast = [];

  const { actorId, actingUserId, characterId = null, name, bio = "", actingRole = "acteur", age = null, specialties = [], photo = "" } = req.body;
  let entry;

  if (actingUserId) {
    // Lier un compte Acting existant
    const actingUser = actingDB.actingUsers.find(u => u.id === actingUserId);
    if (!actingUser) return res.status(404).json({ success: false, message: "Compte acting introuvable" });
    if (project.cast.some(c => c.actingUserId === actingUserId))
      return res.status(400).json({ success: false, message: "Ce compte est déjà dans le projet" });
    // Créer aussi un profil acteur s'il n'en a pas déjà un
    let actorProfile = actingDB.actingActors.find(a => a.actingUserId === actingUserId);
    if (!actorProfile) {
      actorProfile = {
        id: uuidv4(), name: actingUser.name, bio: "", actingRole: "acteur",
        userId: au.id, actingUserId, photo: "", specialties: [], age: null,
        createdAt: Date.now(),
      };
      actingDB.actingActors.push(actorProfile);
    }
    entry = { id: uuidv4(), actorId: actorProfile.id, actingUserId, actorName: actingUser.name, characterId, muted: false, addedBy: au.id, addedAt: Date.now() };
  } else if (actorId) {
    // Acteur profil existant
    const actor = actingDB.actingActors.find(a => a.id === actorId);
    if (!actor) return res.status(404).json({ success: false, message: "Acteur introuvable" });
    if (project.cast.some(c => c.actorId === actorId))
      return res.status(400).json({ success: false, message: "Acteur déjà dans le projet" });
    entry = { id: uuidv4(), actorId, actingUserId: actor.actingUserId || null, actorName: actor.name, characterId, muted: false, addedBy: au.id, addedAt: Date.now() };
  } else if (name) {
    // Nouvel acteur créé à la volée (peut inclure inviteActorId + inviteTempPassword)
    const { inviteActorId, inviteTempPassword } = req.body;
    const newActor = {
      id: uuidv4(), name, bio, actingRole,
      userId: null, actingUserId: null, photo: photo || "",
      specialties: Array.isArray(specialties) ? specialties : String(specialties || "").split(",").map((s) => s.trim()).filter(Boolean),
      age: age || null,
      createdAt: Date.now(), createdBy: au.id,
    };
    actingDB.actingActors.push(newActor);
    entry = {
      id: uuidv4(), actorId: newActor.id, actingUserId: null, actorName: name,
      characterId, muted: false, addedBy: au.id, addedAt: Date.now(),
      inviteActorId: inviteActorId ? inviteActorId.toLowerCase().trim().replace(/[^a-z0-9_-]/g,"") : null,
      inviteTempPassword: inviteTempPassword || null,
    };
  } else {
    return res.status(400).json({ success: false, message: "actorId, actingUserId ou name requis" });
  }
  project.cast.push(entry);
  actingAudit("casting +", `${entry.actorName} → ${project.title || project.id}`, au, req);
  saveActingDB();
  res.json({ success: true, entry });
});

// DELETE /api/acting/projects/:id/cast/:castId — retirer un acteur du projet
app.delete("/api/acting/projects/:id/cast/:castId", requireActingAuth, (req, res) => {
  const au = req.actingUser;
  const project = actingDB.actingProjects.find(p => p.id === req.params.id);
  if (!project) return res.status(404).json({ success: false });
  // Trace : toute suppression de casting est attribuable (compte + IP).
  console.log(`[Acting] retrait casting — par ${au.name || au.id} — film "${project.title || project.id}" — entrée ${req.params.castId} — ip ${req.ip}`);
  if (!["realisateur", "directeur"].includes(au.actingRole) && !au.isMainAdmin)
    return res.status(403).json({ success: false, message: "Non autorisé" });
  const removed = (project.cast || []).find((c) => c.id === req.params.castId);
  project.cast = (project.cast || []).filter(c => c.id !== req.params.castId);
  actingAudit("casting −", `${removed ? removed.actorName : req.params.castId} → ${project.title || project.id}`, au, req);
  saveActingDB();
  res.json({ success: true });
});

// PUT /api/acting/projects/:id/cast/:castId/mute — mute/unmute un acteur du casting
app.put("/api/acting/projects/:id/cast/:castId/mute", requireActingAuth, (req, res) => {
  const au = req.actingUser;
  if (!["realisateur", "directeur"].includes(au.actingRole) && !au.isMainAdmin)
    return res.status(403).json({ success: false, message: "Réservé aux réalisateurs" });
  const project = actingDB.actingProjects.find(p => p.id === req.params.id);
  if (!project) return res.status(404).json({ success: false });
  const entry = (project.cast || []).find(c => c.id === req.params.castId);
  if (!entry) return res.status(404).json({ success: false, message: "Entrée casting introuvable" });
  entry.muted = !entry.muted;
  saveActingDB();
  res.json({ success: true, muted: entry.muted });
});

// ── Équipe de production (rôles gérés par le réalisateur) ──
app.get("/api/acting/projects/:id/crew", requireActingAuth, (req, res) => {
  const p = actingDB.actingProjects.find((x) => x.id === req.params.id);
  if (!p) return res.status(404).json({ success: false });
  res.json({ success: true, crew: p.crew || [], roles: ACTING_CREW_ROLES });
});
app.get("/api/acting/projects/:id/crew/candidates", requireActingAuth, (req, res) => {
  const p = actingDB.actingProjects.find((x) => x.id === req.params.id);
  if (!p) return res.status(404).json({ success: false });
  const users = (actingDB.actingUsers || [])
    .filter((u) => !u.banned)
    .map((u) => ({
      id: u.id, name: u.name, actorId: u.actorId || null, actingRole: u.actingRole,
      inCast: (p.cast || []).some((c) => c.actingUserId === u.id),
      inCrew: (p.crew || []).some((m) => m.userId === u.id),
    }));
  res.json({ success: true, users, roles: ACTING_CREW_ROLES });
});
app.post("/api/acting/projects/:id/crew", requireActingAuth, (req, res) => {
  const au = req.actingUser;
  const p = actingDB.actingProjects.find((x) => x.id === req.params.id);
  if (!p) return res.status(404).json({ success: false });
  if (p.directorId !== au.id && !au.isMainAdmin)
    return res.status(403).json({ success: false, message: "Seul le réalisateur gère l'équipe" });
  const { userId, role } = req.body;
  if (!userId || !role) return res.status(400).json({ success: false, message: "Membre et rôle requis" });
  if (!ACTING_CREW_ROLES.includes(role))
    return res.status(400).json({ success: false, message: "Rôle de production invalide" });
  const user = (actingDB.actingUsers || []).find((u) => u.id === userId);
  if (!user) return res.status(404).json({ success: false, message: "Compte introuvable" });
  if (!p.crew) p.crew = [];
  if (p.crew.some((m) => m.userId === userId && m.role === role))
    return res.status(409).json({ success: false, message: "Ce membre a déjà ce rôle" });
  const member = { id: uuidv4(), userId, name: user.name, actorId: user.actorId || null, role, addedBy: au.id, addedAt: Date.now() };
  p.crew.push(member);
  actingAudit("équipe +", `${user.name} — ${role} → ${p.title}`, au, req);
  p.updatedAt = Date.now();
  saveActingDB();
  res.json({ success: true, member, crew: p.crew });
});
app.delete("/api/acting/projects/:id/crew/:crewId", requireActingAuth, (req, res) => {
  const au = req.actingUser;
  const p = actingDB.actingProjects.find((x) => x.id === req.params.id);
  if (!p) return res.status(404).json({ success: false });
  if (p.directorId !== au.id && !au.isMainAdmin)
    return res.status(403).json({ success: false, message: "Seul le réalisateur gère l'équipe" });
  const member = (p.crew || []).find((m) => m.id === req.params.crewId);
  p.crew = (p.crew || []).filter((m) => m.id !== req.params.crewId);
  if (member) actingAudit("équipe −", `${member.name} — ${member.role} → ${p.title}`, au, req);
  p.updatedAt = Date.now();
  saveActingDB();
  res.json({ success: true });
});

// GET /api/acting/users/search?q= — chercher des comptes acting pour assigner au casting
app.get("/api/acting/users/search", requireActingAuth, (req, res) => {
  const q = (req.query.q || "").toLowerCase().trim();
  if (!q) return res.json({ success: true, users: [] });
  const results = (actingDB.actingUsers || [])
    .filter(u => u.actingRole === "acteur" && !u.banned)
    .filter(u =>
      u.name.toLowerCase().includes(q) ||
      (u.actorId && u.actorId.toLowerCase().includes(q))
    )
    .slice(0, 10)
    .map(u => ({ id: u.id, name: u.name, actorId: u.actorId || null }));
  res.json({ success: true, users: results });
});

// GET /api/acting/films/available — films visibles par les acteurs connectés
app.get("/api/acting/films/available", requireActingAuth, (req, res) => {
  const au = req.actingUser;
  const films = (actingDB.actingProjects || [])
    .filter(p => p.visibility !== "private")
    .map(p => {
      const myApp = (actingDB.actingApplications || []).find(a => a.userId === au.id && a.projectId === p.id);
      const inCast = (p.cast || []).some(c => c.actingUserId === au.id);
      return {
        id: p.id,
        title: p.title,
        genre: p.genre || "",
        synopsis: p.synopsis || "",
        thumbnail: p.thumbnail || "",
        status: p.status,
        directorName: p.directorName,
        castCount: (p.cast || []).length,
        myApplication: myApp ? { status: myApp.status, message: myApp.message } : null,
        inCast,
        applicationsOpen: p.applicationsOpen !== false,
      };
    });
  res.json({ success: true, films });
});

// POST /api/acting/films/:id/apply — postuler pour un film
app.post("/api/acting/films/:id/apply", requireActingAuth, (req, res) => {
  const au = req.actingUser;
  if (au.actingRole !== "acteur")
    return res.status(403).json({ success: false, message: "Réservé aux acteurs" });
  const project = actingDB.actingProjects.find(p => p.id === req.params.id);
  if (!project) return res.status(404).json({ success: false, message: "Film introuvable" });
  if (project.visibility === "private")
    return res.status(403).json({ success: false, message: "Ce film est privé" });
  if (project.applicationsOpen === false)
    return res.status(403).json({ success: false, message: "Les candidatures sont fermées pour ce film" });
  if ((project.cast || []).some(c => c.actingUserId === au.id))
    return res.status(400).json({ success: false, message: "Vous êtes déjà dans le casting de ce film" });
  const existing = (actingDB.actingApplications || []).find(a => a.userId === au.id && a.projectId === project.id);
  if (existing) return res.status(400).json({ success: false, message: "Vous avez déjà postulé pour ce film" });
  const { motivation, availability } = req.body;
  const app_entry = {
    id: uuidv4(),
    projectId: project.id,
    projectTitle: project.title,
    userId: au.id,
    userName: au.name,
    actorId: au.actorId || null,
    motivation: motivation || "",
    availability: availability || "",
    status: "pending",
    createdAt: Date.now(),
  };
  actingDB.actingApplications.push(app_entry);
  saveActingDB();
  res.json({ success: true, application: app_entry });
});

// GET /api/acting/films/:id/applications — candidatures du film
// Réalisateur/admin : toutes les candidatures. Acteur : uniquement la sienne.
app.get("/api/acting/films/:id/applications", requireActingAuth, (req, res) => {
  const au = req.actingUser;
  const project = actingDB.actingProjects.find(p => p.id === req.params.id);
  if (!project) return res.status(404).json({ success: false });
  const isDir = project.directorId === au.id || au.isMainAdmin || ["admin","superadmin","builder"].includes(au.actingRole);
  let apps = (actingDB.actingApplications || []).filter(a => a.projectId === req.params.id);
  if (!isDir) apps = apps.filter(a => a.userId === au.id);
  res.json({ success: true, applications: apps });
});

// DELETE /api/acting/films/applications/:appId — supprimer une candidature
app.delete("/api/acting/films/applications/:appId", requireActingAuth, (req, res) => {
  const au = req.actingUser;
  const idx = (actingDB.actingApplications || []).findIndex(a => a.id === req.params.appId);
  if (idx === -1) return res.status(404).json({ success: false, message: "Candidature introuvable" });
  const appEntry = actingDB.actingApplications[idx];
  const project = actingDB.actingProjects.find(p => p.id === appEntry.projectId);
  if (project && project.directorId !== au.id && !au.isMainAdmin)
    return res.status(403).json({ success: false, message: "Non autorisé" });
  actingDB.actingApplications.splice(idx, 1);
  saveActingDB();
  res.json({ success: true });
});

// PUT /api/acting/projects/:id/toggle-applications — ouvrir/fermer les candidatures
app.put("/api/acting/projects/:id/toggle-applications", requireActingAuth, (req, res) => {
  const au = req.actingUser;
  const p = actingDB.actingProjects.find(x => x.id === req.params.id);
  if (!p) return res.status(404).json({ success: false });
  if (p.directorId !== au.id && !au.isMainAdmin)
    return res.status(403).json({ success: false, message: "Non autorisé" });
  p.applicationsOpen = req.body.open !== undefined ? !!req.body.open : !p.applicationsOpen;
  p.updatedAt = Date.now();
  actingAudit(p.applicationsOpen ? "candidatures ouvertes" : "candidatures fermées", p.title, au, req);
  saveActingDB();
  res.json({ success: true, applicationsOpen: p.applicationsOpen });
});

// PUT /api/acting/films/applications/:appId/respond — accepter ou refuser une candidature
app.put("/api/acting/films/applications/:appId/respond", requireActingAuth, (req, res) => {
  const au = req.actingUser;
  const appEntry = (actingDB.actingApplications || []).find(a => a.id === req.params.appId);
  if (!appEntry) return res.status(404).json({ success: false, message: "Candidature introuvable" });
  const project = actingDB.actingProjects.find(p => p.id === appEntry.projectId);
  if (!project) return res.status(404).json({ success: false });
  if (project.directorId !== au.id && !au.isMainAdmin)
    return res.status(403).json({ success: false, message: "Non autorisé" });
  const { action } = req.body; // 'accept' | 'reject'
  if (!["accept","reject"].includes(action))
    return res.status(400).json({ success: false, message: "action doit être 'accept' ou 'reject'" });
  appEntry.status = action === "accept" ? "accepted" : "rejected";
  appEntry.respondedAt = Date.now();
  // Si accepté, ajouter automatiquement au casting
  if (action === "accept") {
    if (!project.cast) project.cast = [];
    const alreadyIn = project.cast.some(c => c.actingUserId === appEntry.userId);
    if (!alreadyIn) {
      let actorProfile = actingDB.actingActors.find(a => a.actingUserId === appEntry.userId);
      if (!actorProfile) {
        actorProfile = {
          id: uuidv4(), name: appEntry.userName, bio: "", actingRole: "acteur",
          userId: au.id, actingUserId: appEntry.userId, photo: "", specialties: [], age: null,
          createdAt: Date.now(),
        };
        actingDB.actingActors.push(actorProfile);
      }
      project.cast.push({ id: uuidv4(), actorId: actorProfile.id, actingUserId: appEntry.userId, actorName: appEntry.userName, characterId: null, muted: false, addedBy: au.id, addedAt: Date.now() });
    }
  }
  saveActingDB();
  res.json({ success: true, status: appEntry.status });
});

// ══════════════════════════════════════════════════════
//  TOURNELY — SERVICE SÉPARÉ (étape 15)
//  Routes /api/tourn/* + téléchargement extension déplacées
//  dans services/sertourn/indexTournely.js (URLs /api/tourn/* inchangées).
// ══════════════════════════════════════════════════════
// Pont partagé Tournely ↔ Skypointy : paiement en points virtuels Skypointy.
// Tournely dépose une « demande » (orderId + montant en points), Skypointy l'autorise
// (session du site) et délivre un code à usage unique, Tournely le consomme pour débiter.
const skypOAuthBridge = { requests: new Map(), codes: new Map() };
require(require('path').join(ROOT_DIR, "services/sertourn/indexTournely")).initTournely(app, {
  tournDB,
  saveTournDB,
  tournLog,
  sendMail,
  emailHtml,
  skypOAuthBridge,
  logSecurityEvent,
  // Politique de vérification (moteur partagé du site) pour les logins externes :
  // off → jamais · forced → toujours · auto → réglage explicite du compte uniquement
  // (pas de défaut par rôle sur des bases de comptes externes).
  verifyLoginPolicy: (svc, u) => {
    // « Skip verification » = bypass absolu (priorité sur la politique du service)
    if (u && u.skipVerification === true) return false;
    const pol = getVerifyPolicy(svc);
    if (pol === "off") return false;
    if (pol === "forced") return true;
    if (u && u.requireCode === true) return true;
    return false;
  },
  isDevMode,
});

// ══════════════════════════════════════════════════════
//  SKYPOINTY — SONDAGES & RÉCOMPENSES (service séparé)
//  Deux monnaies (achetés/virtuels), ledger, partenaires,
//  intégration TheoremReach (callback HMAC, webhooks, redirections).
// ══════════════════════════════════════════════════════
// L'objet skypointyDB est partagé avec le store persistant Replit (clé "skypointy") :
// initSkypointy le remplit depuis le fichier local, la restauration Postgres l'écrase
// ensuite si un snapshot existe, et chaque save() pousse la mise à jour vers Postgres.
skypointyApi = require(require('path').join(ROOT_DIR, "services/skypointy/indexSkypointy")).initSkypointy(app, {
  getSession,
  mainDb: db,
  log: tournLog,
  skpDb: skypointyDB,
  onSkpSave: () => schedulePersistentWrite("skypointy", () => skypointyDB),
  skypOAuthBridge,
});

// Identifiants partenaires : la liste des comptes historiques est figée APRÈS la
// restauration cloud, pour que les comptes déjà existants gardent leur id dans le
// panel partenaire et que seuls les comptes créés ensuite reçoivent un alias.
if (skypointyApi && typeof skypointyApi.ensureExtIdSnapshot === "function" && persistenceReadyPromise) {
  persistenceReadyPromise
    .then(() => { try { skypointyApi.ensureExtIdSnapshot(); } catch (e) { /* non bloquant */ } })
    .catch(() => {});
}

// Purge des comptes bannis — appelée APRÈS la restauration cloud (sinon elle serait
// annulée par les données restaurées), juste avant l'ouverture du serveur.
function purgeBannedAccounts() {
  const banned = (db.users || []).filter((u) => u.banned);
  banned.forEach((u) => { u.banReason = u.banReason || ""; removeAccount(u.id); });
  if (banned.length) console.log(`🧹 ${banned.length} compte(s) banni(s) supprimé(s) de la base`);
  try { if (skypointyApi && skypointyApi.purgeLegacyBanned) skypointyApi.purgeLegacyBanned(); } catch (e) { /* non bloquant */ }
  return banned.length;
}

// Espace contributeur — URL publique /skypointy/ctr/<id> sert la SPA (qui ouvre
// l'onglet Contributeur et vérifie la session). Le <id> peut être un code
// CTR-XXXXXX, un userId, ou « me » (utilisateur connecté).
app.get("/skypointy/ctr/:id", (req, res) => {
  res.sendFile(path.join(ROOT_DIR, "public", "skypointy", "index.html"));
});

// ══════════════════════════════════════════════════════
//  SKYMAIL — WEBMAIL (service séparé)
//  Frontend → API → base JSON serveur (services/skymail/mail-database.json).
//  Mots de passe scrypt+sel, sessions Bearer (pas de cookie → pas de CSRF),
//  SMTP sortant via nodemailer quand MAIL_SMTP_* est configuré, sinon
//  livraison interne complète. Boîte skycat@<domaine> auto-créée au premier
//  démarrage (mot de passe initial affiché en console).
// ══════════════════════════════════════════════════════
skyMailApi = require(require('path').join(ROOT_DIR, "services/skymail/indexSkyMail")).initSkyMail(app, {
  getSession,
  mainDb: db,
  log: tournLog,
  sendMail: sendMail,
  makeCaptcha: makeCaptcha,
  checkCaptcha: checkCaptcha,
  // Persistance cloud (Turso, clé "mail") : restauration au chargement + sync à chaque save.
  onMailDb: {
    loaded: (mailDb) => {
      mailDbHandle.current = mailDb;
      if (mailDbHandle.pendingRestore) {
        Object.assign(mailDb, mailDbHandle.pendingRestore);
        mailDbHandle.pendingRestore = null;
        console.log("✅ Turso : base mail restaurée");
      }
    },
    save: (mailDb) => schedulePersistentWrite("mail", () => mailDb),
  },
});

// ══════════════════════════════════════════════════════
//  ACTING — PANEL PAR SLUG + SOUS-RESSOURCES PROJET
// ══════════════════════════════════════════════════════

// Sert panel.html pour les URLs /acting/panel/:slug
app.get("/acting/panel/:slug", (req, res) => {
  res.sendFile(path.join(ROOT_DIR, 'public/acting/panel.html'));
});

// Lookup par slug
app.get("/api/acting/projects/by-slug/:slug", requireActingAuth, (req, res) => {
  const p = actingDB.actingProjects.find(x => x.slug === req.params.slug);
  if(!p) return res.status(404).json({ success: false, message: "Film introuvable" });
  res.json({ success: true, project: p });
});

// ── Scènes ──
app.get("/api/acting/projects/:id/scenes", requireActingAuth, (req, res) => {
  const p = actingDB.actingProjects.find(x => x.id === req.params.id);
  if(!p) return res.status(404).json({ success: false });
  res.json({ success: true, scenes: p.scenes || [] });
});
app.post("/api/acting/projects/:id/scenes", requireActingAuth, (req, res) => {
  const p = actingDB.actingProjects.find(x => x.id === req.params.id);
  if(!p) return res.status(404).json({ success: false });
  const au = req.actingUser;
  if(p.directorId !== au.id && !au.isMainAdmin) return res.status(403).json({ success: false });
  const { title, description, location, status } = req.body;
  if(!title) return res.status(400).json({ success: false, message: "Titre requis" });
  if(!p.scenes) p.scenes = [];
  const scene = { id: uuidv4(), title, description: description||'', location: location||'', status: status||'a-ecrire', order: p.scenes.length+1, createdAt: Date.now() };
  p.scenes.push(scene);
  saveActingDB();
  res.json({ success: true, scene });
});
app.put("/api/acting/projects/:id/scenes/:sceneId", requireActingAuth, (req, res) => {
  const p = actingDB.actingProjects.find(x => x.id === req.params.id);
  if(!p) return res.status(404).json({ success: false });
  const au = req.actingUser;
  if(p.directorId !== au.id && !au.isMainAdmin) return res.status(403).json({ success: false });
  const scene = (p.scenes||[]).find(s => s.id === req.params.sceneId);
  if(!scene) return res.status(404).json({ success: false });
  const { title, description, location, status } = req.body;
  if(title) scene.title = title;
  if(description !== undefined) scene.description = description;
  if(location !== undefined) scene.location = location;
  if(status) scene.status = status;
  saveActingDB();
  res.json({ success: true, scene });
});
app.delete("/api/acting/projects/:id/scenes/:sceneId", requireActingAuth, (req, res) => {
  const p = actingDB.actingProjects.find(x => x.id === req.params.id);
  if(!p) return res.status(404).json({ success: false });
  const au = req.actingUser;
  if(p.directorId !== au.id && !au.isMainAdmin) return res.status(403).json({ success: false });
  p.scenes = (p.scenes||[]).filter(s => s.id !== req.params.sceneId);
  saveActingDB();
  res.json({ success: true });
});

// ── Tâches ──
app.get("/api/acting/projects/:id/tasks", requireActingAuth, (req, res) => {
  const p = actingDB.actingProjects.find(x => x.id === req.params.id);
  if(!p) return res.status(404).json({ success: false });
  res.json({ success: true, tasks: p.tasks || [] });
});
app.post("/api/acting/projects/:id/tasks", requireActingAuth, (req, res) => {
  const p = actingDB.actingProjects.find(x => x.id === req.params.id);
  if(!p) return res.status(404).json({ success: false });
  const au = req.actingUser;
  if(p.directorId !== au.id && !au.isMainAdmin) return res.status(403).json({ success: false });
  const { title, assignee, dueDate, priority } = req.body;
  if(!title) return res.status(400).json({ success: false, message: "Titre requis" });
  if(!p.tasks) p.tasks = [];
  const task = { id: uuidv4(), title, assignee: assignee||'', dueDate: dueDate||null, priority: priority||'normal', status: 'todo', createdAt: Date.now() };
  p.tasks.push(task);
  saveActingDB();
  res.json({ success: true, task });
});
app.put("/api/acting/projects/:id/tasks/:taskId", requireActingAuth, (req, res) => {
  const p = actingDB.actingProjects.find(x => x.id === req.params.id);
  if(!p) return res.status(404).json({ success: false });
  const task = (p.tasks||[]).find(t => t.id === req.params.taskId);
  if(!task) return res.status(404).json({ success: false });
  const { title, assignee, dueDate, priority, status } = req.body;
  if(title) task.title = title;
  if(assignee !== undefined) task.assignee = assignee;
  if(dueDate !== undefined) task.dueDate = dueDate;
  if(priority) task.priority = priority;
  if(status) task.status = status;
  saveActingDB();
  res.json({ success: true, task });
});
app.delete("/api/acting/projects/:id/tasks/:taskId", requireActingAuth, (req, res) => {
  const p = actingDB.actingProjects.find(x => x.id === req.params.id);
  if(!p) return res.status(404).json({ success: false });
  const au = req.actingUser;
  if(p.directorId !== au.id && !au.isMainAdmin) return res.status(403).json({ success: false });
  p.tasks = (p.tasks||[]).filter(t => t.id !== req.params.taskId);
  saveActingDB();
  res.json({ success: true });
});

// ── Annonces ──
app.get("/api/acting/projects/:id/announcements", requireActingAuth, (req, res) => {
  const p = actingDB.actingProjects.find(x => x.id === req.params.id);
  if(!p) return res.status(404).json({ success: false });
  res.json({ success: true, announcements: p.announcements || [] });
});
app.post("/api/acting/projects/:id/announcements", requireActingAuth, (req, res) => {
  const p = actingDB.actingProjects.find(x => x.id === req.params.id);
  if(!p) return res.status(404).json({ success: false });
  const au = req.actingUser;
  if(p.directorId !== au.id && !au.isMainAdmin) return res.status(403).json({ success: false });
  const { title, body, pinned } = req.body;
  if(!title) return res.status(400).json({ success: false, message: "Titre requis" });
  if(!p.announcements) p.announcements = [];
  const ann = { id: uuidv4(), title, body: body||'', pinned: !!pinned, authorName: au.name, createdAt: Date.now() };
  p.announcements.unshift(ann);
  // Notifier tous les membres du cast
  const castIds = (p.cast || []).map(c => c.userId).filter(Boolean);
  if (castIds.length) {
    pushActingNotification(castIds, `📢 Annonce — ${p.title}`, `${title}${body ? ": " + body.substring(0, 80) : ""}`, "announcement");
  }
  saveActingDB();
  res.json({ success: true, announcement: ann });
});
app.delete("/api/acting/projects/:id/announcements/:annId", requireActingAuth, (req, res) => {
  const p = actingDB.actingProjects.find(x => x.id === req.params.id);
  if(!p) return res.status(404).json({ success: false });
  const au = req.actingUser;
  if(p.directorId !== au.id && !au.isMainAdmin) return res.status(403).json({ success: false });
  p.announcements = (p.announcements||[]).filter(a => a.id !== req.params.annId);
  saveActingDB();
  res.json({ success: true });
});

// ── Questions personnalisées candidatures ──
app.get("/api/acting/projects/:id/custom-questions", requireActingAuth, (req, res) => {
  const p = actingDB.actingProjects.find(x => x.id === req.params.id);
  if(!p) return res.status(404).json({ success: false });
  res.json({ success: true, questions: p.customQuestions || [] });
});
app.put("/api/acting/projects/:id/custom-questions", requireActingAuth, (req, res) => {
  const p = actingDB.actingProjects.find(x => x.id === req.params.id);
  if(!p) return res.status(404).json({ success: false });
  const au = req.actingUser;
  if(p.directorId !== au.id && !au.isMainAdmin) return res.status(403).json({ success: false });
  const { questions } = req.body;
  if(!Array.isArray(questions)) return res.status(400).json({ success: false });
  p.customQuestions = questions.map(q => ({ id: q.id||uuidv4(), label: q.label||'', required: !!q.required }));
  saveActingDB();
  res.json({ success: true, questions: p.customQuestions });
});

// ── Statistiques projet ──
app.get("/api/acting/projects/:id/stats", requireActingAuth, (req, res) => {
  const p = actingDB.actingProjects.find(x => x.id === req.params.id);
  if(!p) return res.status(404).json({ success: false });
  const chars = actingDB.actingCharacters.filter(c => c.projectId === p.id);
  const scripts = actingDB.actingScripts.filter(s => s.projectId === p.id);
  const apps = actingDB.actingApplications.filter(a => a.filmId === p.id || a.projectId === p.id);
  const rdvs = actingDB.actingAppointments ? actingDB.actingAppointments.filter(a => a.projectId === p.id) : [];
  res.json({ success: true, stats: {
    actors: (p.actors||[]).length,
    characters: chars.length,
    scenes: (p.scenes||[]).length,
    scripts: scripts.length,
    tasks: (p.tasks||[]).length,
    tasksDone: (p.tasks||[]).filter(t=>t.status==='done').length,
    announcements: (p.announcements||[]).length,
    applications: apps.length,
    appointments: rdvs.length,
    createdAt: p.createdAt,
    updatedAt: p.updatedAt||p.createdAt
  }});
});

// ══════════════════════════════════════════════════════
//  ACTING — DEMANDES RÉALISATEUR
// ══════════════════════════════════════════════════════

// Soumettre une demande (acteur → réalisateur)
app.post("/api/acting/director-requests", requireActingAuth, (req, res) => {
  const au = req.actingUser;
  if (au.actingRole === "realisateur" && !au.directorPending)
    return res.status(400).json({ success: false, message: "Vous êtes déjà réalisateur" });
  const existing = actingDB.actingDirectorRequests.find(r => r.userId === au.id && r.status === "pending");
  if (existing)
    return res.status(409).json({ success: false, message: "Demande déjà en cours", request: existing });
  const { note, email } = req.body;
  if (!email && !au.email)
    return res.status(400).json({ success: false, message: "Une adresse email est requise pour devenir réalisateur" });
  // Sauvegarder l'email sur le compte pour la connexion future
  const userRec = actingDB.actingUsers.find(u => u.id === au.id);
  if (userRec && email) { userRec.email = email.toLowerCase().trim(); }
  const req2 = {
    id: uuidv4(), userId: au.id, userName: au.name,
    userEmail: email ? email.toLowerCase().trim() : (au.email || ""),
    note: note || "", status: "pending", createdAt: Date.now(),
  };
  actingDB.actingDirectorRequests.unshift(req2);
  saveActingDB();
  res.json({ success: true, request: req2 });
});

// Voir mes demandes (acteur) — retourne la plus récente
app.get("/api/acting/director-requests/me", requireActingAuth, (req, res) => {
  const reqs = actingDB.actingDirectorRequests.filter(r => r.userId === req.actingUser.id);
  res.json({ success: true, requests: reqs });
});

// Lister toutes les demandes (admin du système principal uniquement)
app.get("/api/acting/director-requests", requireActingAuth, (req, res) => {
  if (!req.actingUser.isMainAdmin)
    return res.status(403).json({ success: false, message: "Réservé aux administrateurs" });
  res.json({ success: true, requests: actingDB.actingDirectorRequests });
});

// Accepter → passe actingRole à realisateur
app.put("/api/acting/director-requests/:id/accept", requireActingAuth, (req, res) => {
  if (!req.actingUser.isMainAdmin)
    return res.status(403).json({ success: false, message: "Réservé aux administrateurs" });
  const r = actingDB.actingDirectorRequests.find(x => x.id === req.params.id);
  if (!r) return res.status(404).json({ success: false });
  r.status = "accepted"; r.resolvedAt = Date.now();
  const u = actingDB.actingUsers.find(x => x.id === r.userId);
  if (u) {
    u.actingRole = "realisateur";
    u.directorPending = false;
    // Sauvegarder l'email s'il était fourni dans la demande
    if (r.userEmail && !u.email) u.email = r.userEmail;
  }
  saveActingDB();
  res.json({ success: true });
});

// Refuser
app.put("/api/acting/director-requests/:id/reject", requireActingAuth, (req, res) => {
  if (!req.actingUser.isMainAdmin)
    return res.status(403).json({ success: false, message: "Réservé aux administrateurs" });
  const r = actingDB.actingDirectorRequests.find(x => x.id === req.params.id);
  if (!r) return res.status(404).json({ success: false });
  r.status = "rejected"; r.rejectReason = req.body.reason || ""; r.resolvedAt = Date.now();
  saveActingDB();
  res.json({ success: true });
});

// ══════════════════════════════════════════════════════
//  ROUTES DE TÉLÉCHARGEMENT
// ══════════════════════════════════════════════════════
// Téléchargements retirés (voir GONE_DOWNLOADS plus haut) : l'APK Acting Studio
// n'est plus distribué par le site.

// Infos sur la version Android (API)
// GET /api/acting/notifications — notifications non lues de l'utilisateur
app.get("/api/acting/notifications", requireActingAuth, (req, res) => {
  const au = req.actingUser;
  const notifs = (actingDB.actingNotifications || [])
    .filter(n => n.userId === au.id && !n.read)
    .sort((a, b) => b.createdAt - a.createdAt)
    .slice(0, 50);
  res.json(notifs);
});

// POST /api/acting/notifications/:id/read — marquer comme lu
app.post("/api/acting/notifications/:id/read", requireActingAuth, (req, res) => {
  const n = (actingDB.actingNotifications || []).find(x => x.id === req.params.id && x.userId === req.actingUser.id);
  if (!n) return res.status(404).json({ success: false });
  n.read = true;
  saveActingDB();
  res.json({ success: true });
});

// POST /api/acting/notifications/read-all — tout marquer comme lu
app.post("/api/acting/notifications/read-all", requireActingAuth, (req, res) => {
  (actingDB.actingNotifications || [])
    .filter(n => n.userId === req.actingUser.id)
    .forEach(n => { n.read = true; });
  saveActingDB();
  res.json({ success: true });
});

// ══════════════════════════════════════════════════════
//  ACTING — LANDING PAGE
// ══════════════════════════════════════════════════════
app.get("/acting", (req, res) => {
  res.sendFile(path.join(ROOT_DIR, 'public/acting/index.html'));
});
app.get("/acting/", (req, res) => {
  res.sendFile(path.join(ROOT_DIR, 'public/acting/index.html'));
});

// ══════════════════════════════════════════════════════
//  ACTING — PAGE PUBLIQUE « FILMS DISPONIBLES »
//  Seuls les projets rendus publics par leur réalisateur (visibility === "public")
//  sont affichés. Page rendue côté serveur pour être lisible par Google.
// ══════════════════════════════════════════════════════
const ACTING_FILM_STATUS_LABEL = { development: "En développement", preproduction: "Pré-production", production: "En tournage", filming: "En tournage", postproduction: "En post-production", "post-production": "En post-production", finished: "Terminé", terminé: "Terminé" };
function _escPub(v) {
  return String(v == null ? "" : v).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}
app.get(["/acting/films", "/acting/films.html"], (req, res) => {
  const BASE = "https://skyfactory.apps.bot-hosting.cloud";
  const absImg = (u) => (/^https?:\/\//i.test(String(u || "")) ? String(u) : BASE + String(u || ""));
  const films = (actingDB.actingProjects || []).filter((p) => p && (p.visibility === "public" || p.visibility === "soon"));
  const items = films.map((p) => {
    const soon = p.visibility === "soon";
    const thumb = p.thumbnail && /^(\/acting\/|https?:\/\/)/i.test(String(p.thumbnail)) ? String(p.thumbnail) : "";
    return { p, soon, thumb, fUrl: autoPages.filmUrl(p) };
  });
  const cards = items.map(({ p, soon, thumb, fUrl }) => {
    const id = _escPub(p.id);
    const genre = p.genre ? _escPub(p.genre) : "Film";
    const statut = soon ? "Bientôt disponible" : (ACTING_FILM_STATUS_LABEL[p.status] || _escPub(p.status || "En développement"));
    const synopsis = _escPub(String(p.synopsis || "").slice(0, 240));
    const realisateur = p.directorName ? `<span>Réalisation : ${_escPub(p.directorName)}</span>` : "";
    const cast = Array.isArray(p.actors) ? p.actors.length : Array.isArray(p.cast) ? p.cast.length : 0;
    return `<article class="film" id="film-${id}">
      <div class="film-thumb${thumb ? " has-img" : ""}">${thumb ? `<img src="${_escPub(thumb)}" alt="Affiche du film ${_escPub(p.title || "Film")} — Acting Studio" loading="lazy" width="128" height="96">` : "🎬"}</div>
      <div class="film-body">
        <h2><a href="${_escPub(fUrl)}" style="color:inherit;text-decoration:none">${_escPub(p.title || "Film sans titre")}</a></h2>
        <div style="margin-top:.45rem"><a href="${_escPub(fUrl)}" style="font-size:.82rem;font-weight:700;color:#f5d58a;text-decoration:none">Voir la page du film →</a></div>
        <div class="film-meta">${soon ? `<span class="badge">🕒 Bientôt disponible</span>` : ""}<span>${genre}</span><span class="badge">${statut}</span>${realisateur}${cast ? `<span>${cast} acteur(s)</span>` : ""}</div>
        ${synopsis ? `<p>${synopsis}</p>` : ""}
      </div>
    </article>`;
  }).join("\n");
  const contenu = films.length
    ? `<div class="films">${cards}</div>`
    : `<div class="vide"><div style="font-size:2.4rem">🎬</div><h2>Aucun film public pour le moment</h2><p>Créez votre film sur Acting Studio et rendez-le public ou « bientôt disponible » pour qu'il apparaisse ici.</p></div>`;
  const movieItems = items.map(({ p, soon, thumb, fUrl }, i) => ({
    "@type": "ListItem",
    position: i + 1,
    item: {
      "@type": "Movie",
      name: String(p.title || "Film"),
      url: BASE + fUrl,
      description: String(p.synopsis || `${p.title || "Film"} : film${p.genre ? " " + p.genre : ""}${soon ? " bientôt disponible" : ""} sur Acting Studio.`).slice(0, 300),
      image: thumb ? { "@type": "ImageObject", url: absImg(thumb), caption: `Affiche du film « ${p.title || "Film"} »`, creditText: "Acting Studio — SkyFactory" } : BASE + "/acting/og-image.png",
      genre: p.genre || undefined,
      director: p.directorName ? { "@type": "Person", name: p.directorName } : undefined,
      dateCreated: p.createdAt ? new Date(p.createdAt).toISOString() : undefined,
      inLanguage: "fr-FR",
      publisher: { "@type": "Organization", name: "SkyFactory", url: BASE + "/" },
    },
  }));
  const graphLd = {
    "@context": "https://schema.org",
    "@graph": [
      { "@type": "CollectionPage", "@id": BASE + "/acting/films#page", url: BASE + "/acting/films", name: "Films disponibles et bientôt disponibles — Acting Studio", description: "Découvrez les films publics et bientôt disponibles créés avec Acting Studio, la plateforme de création cinématographique de SkyFactory.", inLanguage: "fr-FR", isPartOf: { "@type": "WebSite", name: "SkyFactory", url: BASE + "/" }, primaryImageOfPage: { "@type": "ImageObject", url: BASE + "/acting/og-image.png", caption: "Acting Studio — SkyFactory" }, mainEntity: { "@type": "ItemList", "@id": BASE + "/acting/films#films", numberOfItems: items.length, itemListElement: movieItems } },
      { "@type": "BreadcrumbList", itemListElement: [ { "@type": "ListItem", position: 1, name: "SkyFactory", item: BASE + "/" }, { "@type": "ListItem", position: 2, name: "Acting Studio", item: BASE + "/acting/" }, { "@type": "ListItem", position: 3, name: "Films", item: BASE + "/acting/films" } ] },
    ],
  };
  const jsonLd = JSON.stringify(graphLd).replace(/</g, "\\u003c");
  const html = `<!DOCTYPE html>
<html lang="fr">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width,initial-scale=1.0">
<link rel="icon" type="image/png" sizes="48x48" href="/acting/favicon-48.png">
<link rel="icon" type="image/png" sizes="192x192" href="/acting/icon-192.png">
<link rel="apple-touch-icon" href="/acting/icon-192.png">
<title>Films disponibles et bientôt disponibles — Acting Studio | SkyFactory</title>
<meta name="description" content="Découvrez les films publics et bientôt disponibles créés avec Acting Studio : affiches, genres, réalisateurs, bandes-annonces et vidéos publiques.">
<meta name="robots" content="index, follow, max-image-preview:large">
<link rel="canonical" href="${BASE}/acting/films">
<link rel="alternate" hreflang="fr" href="${BASE}/acting/films">
<link rel="alternate" hreflang="x-default" href="${BASE}/acting/films">
<meta name="geo.region" content="FR">
<meta name="geo.placename" content="France">
<meta name="ICBM" content="46.603354, 1.888334">
<meta property="og:type" content="website">
<meta property="og:locale" content="fr_FR">
<meta property="og:site_name" content="SkyFactory">
<meta property="og:title" content="Films disponibles — Acting Studio | SkyFactory">
<meta property="og:description" content="Découvrez les films et projets publics ou bientôt disponibles créés avec Acting Studio.">
<meta property="og:url" content="${BASE}/acting/films">
<meta property="og:image" content="${BASE}/acting/og-image.png">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<meta property="og:image:alt" content="Acting Studio — SkyFactory">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:title" content="Films disponibles — Acting Studio | SkyFactory">
<meta name="twitter:image" content="${BASE}/acting/og-image.png">
<meta name="theme-color" content="#06030a">
<script type="application/ld+json">${jsonLd}</script>
<link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;600;700;800;900&display=swap" rel="stylesheet">
<style>
*{box-sizing:border-box;margin:0;padding:0}
body{font-family:'Inter',system-ui,sans-serif;background:#06030a;color:#e2e8f0;min-height:100vh;line-height:1.6}
.top{position:sticky;top:0;z-index:10;display:flex;align-items:center;justify-content:space-between;gap:1rem;padding:.8rem 1.4rem;background:rgba(6,3,10,.92);border-bottom:1px solid rgba(220,160,30,.2);backdrop-filter:blur(14px);flex-wrap:wrap}
.top a{color:#e2e8f0;text-decoration:none;font-weight:800}
.top .links{display:flex;gap:.6rem;flex-wrap:wrap}
.top .links a{font-size:.82rem;font-weight:600;padding:.42rem .85rem;border-radius:9px;border:1px solid rgba(220,160,30,.35);background:rgba(220,160,30,.08);color:#f5d58a}
.wrap{max-width:920px;margin:0 auto;padding:2rem 1.2rem 3rem}
h1{font-size:clamp(1.6rem,4vw,2.3rem);font-weight:900;background:linear-gradient(135deg,#f5d58a,#dca01e);-webkit-background-clip:text;background-clip:text;-webkit-text-fill-color:transparent;margin-bottom:.4rem}
.lead{color:#94a3b8;font-size:.95rem;margin-bottom:1.6rem}
.films{display:grid;gap:1rem}
.film{display:flex;gap:1rem;align-items:flex-start;padding:1.1rem;border:1px solid rgba(220,160,30,.18);border-radius:16px;background:rgba(255,255,255,.03)}
.film-thumb{flex:0 0 auto;width:64px;height:64px;border-radius:12px;display:flex;align-items:center;justify-content:center;font-size:1.8rem;background:rgba(220,160,30,.12);border:1px solid rgba(220,160,30,.25);overflow:hidden}
.film-thumb.has-img{width:128px;height:96px;background:#000}
.film-thumb img{width:100%;height:100%;object-fit:cover;display:block}
.film-body{min-width:0}
.film h2{font-size:1.08rem;margin-bottom:.3rem}
.film-meta{display:flex;flex-wrap:wrap;gap:.5rem;align-items:center;font-size:.76rem;color:#94a3b8;margin-bottom:.4rem}
.badge{padding:.12rem .55rem;border-radius:999px;border:1px solid rgba(220,160,30,.35);color:#f5d58a;font-weight:700}
.film p{color:#94a3b8;font-size:.88rem}
.vide{text-align:center;padding:3rem 1rem;border:1px dashed rgba(220,160,30,.25);border-radius:16px}
.vide h2{font-size:1.15rem;margin:.6rem 0 .4rem}
.vide p{color:#94a3b8;font-size:.9rem}
.cta{margin-top:2rem;display:flex;gap:.7rem;flex-wrap:wrap}
.cta a{display:inline-block;padding:.75rem 1.3rem;border-radius:11px;font-weight:700;font-size:.9rem;text-decoration:none}
.cta .or{background:linear-gradient(135deg,#b8841a,#dca01e);color:#1a1206}
.cta .gh{border:1px solid rgba(220,160,30,.35);color:#f5d58a;background:rgba(220,160,30,.06)}
footer{margin-top:2.5rem;text-align:center;color:#64748b;font-size:.78rem}
footer a{color:#94a3b8}
</style>
</head>
<body>
<header class="top">
  <a href="/acting/">🎬 Acting Studio <span style="font-weight:500;font-size:.75rem;color:#94a3b8">· SkyFactory</span></a>
  <nav class="links" aria-label="Accès rapide">
    <a href="/acting/#features">Découvrir</a>
    <a href="/acting/films">Films disponibles</a>
    <a href="/acting/login.html">Connexion</a>
  </nav>
</header>
<main class="wrap">
  <h1>Films disponibles</h1>
  <p class="lead">Les films publics et « bientôt disponibles » créés sur Acting Studio${films.length ? ` (${films.length})` : ""} : affiches, fiches et vidéos publiques.</p>
  ${contenu}
  <div class="cta">
    <a class="or" href="/acting/login.html">Créer mon film</a>
    <a class="gh" href="/acting/#features">Découvrir Acting Studio</a>
    <a class="gh" href="/acting/">Accueil Acting Studio</a>
    <a class="gh" href="/blog/">Blog SkyFactory</a>
  </div>
  <footer>Acting Studio · <a href="/">SkyFactory</a> · <a href="/acting/films">Films</a> · <a href="/blog/">Blog</a> · <a href="/faq.html">FAQ</a> · <a href="/evenements.html">Événements</a></footer>
</main>
<script src="/feedback-widget.js" defer></script>
</body>
</html>`;
  res.status(200).type("html").send(html);
});

// ══════════════════════════════════════════════════════
//  ACTING — SYSTÈME VIDÉO PAR PROJET
// ══════════════════════════════════════════════════════

// Multer pour vidéos (500MB max)
// Stockage HORS du dossier page/ : un redéploiement ou un reset git du panel
// réécrit page/ et les fichiers vidéo disparaissaient, donc les vidéos « ne
// marchaient plus » après quelques temps. storage/ n'est pas suivi par git.
const actingVideoDir = path.join(ROOT_DIR, 'storage', 'acting-videos');
const legacyActingVideoDir = path.join(ROOT_DIR, 'public', 'acting', 'videos');
// Stockage cloud B2 (bucket actingvod1) : les vidéos n'occupent plus le disque.
const actingB2 = require(require('path').join(ROOT_DIR, "services/acting/b2"));
if (!fs.existsSync(actingVideoDir)) fs.mkdirSync(actingVideoDir, { recursive: true });
// Migration unique : remonte les anciens fichiers de page/acting/videos.
try {
  if (fs.existsSync(legacyActingVideoDir)) {
    for (const f of fs.readdirSync(legacyActingVideoDir)) {
      const from = path.join(legacyActingVideoDir, f);
      const to = path.join(actingVideoDir, f);
      if (fs.statSync(from).isFile() && !fs.existsSync(to)) fs.renameSync(from, to);
    }
  }
} catch (e) {
  console.warn('[Acting] migration vidéos incomplète :', e.message);
}

// Sert les vidéos depuis storage/ (Range supporté, donc lecture et seek OK).
app.get('/acting/videos/:file', async (req, res) => {
  const name = path.basename(req.params.file);
  const filePath = path.join(actingVideoDir, name);
  if (fs.existsSync(filePath)) {
    return res.sendFile(filePath, { headers: { 'Cache-Control': 'public, max-age=604800' } });
  }
  // Absent du disque : la vidéo est peut-être chez Backblaze B2.
  // Le bucket est privé, donc ce relais sert le fichier avec le support du Range
  // (lecture, pause, avance dans la vidéo).
  if (actingB2.isConfigured()) {
    try {
      const obj = await actingB2.openVideo('videos/' + name, req.headers.range);
      res.status(obj.contentRange ? 206 : 200);
      res.setHeader('Content-Type', obj.contentType || 'video/mp4');
      res.setHeader('Accept-Ranges', 'bytes');
      if (obj.contentRange) res.setHeader('Content-Range', obj.contentRange);
      if (obj.contentLength != null) res.setHeader('Content-Length', String(obj.contentLength));
      res.setHeader('Cache-Control', 'private, max-age=3600');
      obj.stream.on('error', () => { try { res.destroy(); } catch (e) {} });
      return obj.stream.pipe(res);
    } catch (e) {
      console.warn('[Acting] lecture B2 impossible pour', name, ':', e.message);
    }
  }
  return res.status(404).send('Vidéo introuvable');
});
const multerActingVideo = require('multer')({
  dest: actingVideoDir,
  limits: { fileSize: 500 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    const allowed = ['video/mp4','video/quicktime','video/x-msvideo','video/webm','video/mpeg','video/ogg'];
    if (!allowed.includes(file.mimetype) && !file.originalname.match(/\.(mp4|mov|avi|webm|mkv|mpg|mpeg)$/i))
      return cb(new Error('Format vidéo non supporté'));
    cb(null, true);
  }
});

// Réception des segments d'enregistrement live (mémoire, 16 Mo par segment)
const multerLiveChunk = require('multer')({
  storage: require('multer').memoryStorage(),
  limits: { fileSize: 16 * 1024 * 1024 },
});

// GET /api/acting/projects/:id/videos
app.get("/api/acting/projects/:id/videos", requireActingAuth, (req, res) => {
  const p = actingDB.actingProjects.find(x => x.id === req.params.id);
  if (!p) return res.status(404).json({ success: false });
  // missing=true : la fiche existe encore mais le fichier n'est plus sur le disque.
  const videos = (p.videos || []).map(v => ({
    ...v,
    // Les vidéos en cloud (storage 'b2') ne dépendent pas du disque local.
    missing: v.storage === 'b2' ? false : !fs.existsSync(path.join(actingVideoDir, v.filename)),
  }));
  res.json({ success: true, videos });
});

// POST /api/acting/projects/:id/videos — upload vidéo
app.post("/api/acting/projects/:id/videos", requireActingAuth, (req, res) => {
  multerActingVideo.single('file')(req, res, async (err) => {
    if (err) return res.status(400).json({ success: false, message: err.message });
    if (!req.file) return res.status(400).json({ success: false, message: 'Aucun fichier' });
    const p = actingDB.actingProjects.find(x => x.id === req.params.id);
    if (!p) { fs.unlinkSync(req.file.path); return res.status(404).json({ success: false }); }
    const au = req.actingUser;
    const isMember = actingIsProjectMember(p, au);
    if (!isMember) { fs.unlinkSync(req.file.path); return res.status(403).json({ success: false }); }
    // Garde-fou disque : l'hébergement gratuit a peu d'espace. On refuse
    // proprement au lieu d'écrire un fichier tronqué qui ne se lira pas.
    try {
      const st = fs.statfsSync(actingVideoDir);
      const libre = st.bavail * st.bsize;
      const reserve = 60 * 1024 * 1024;
      if (libre - req.file.size < reserve) {
        fs.unlinkSync(req.file.path);
        return res.status(507).json({
          success: false,
          message: `Espace disque insuffisant : ${Math.round(libre / 1048576)} Mo libres. Supprimez des vidéos ou utilisez un fichier plus petit.`,
        });
      }
    } catch (e) { /* statfs non disponible : on continue */ }
    const ext = path.extname(req.file.originalname).toLowerCase() || '.mp4';
    const newName = req.file.filename + ext;
    const newPath = path.join(actingVideoDir, newName);
    fs.renameSync(req.file.path, newPath);
    // Envoi vers Backblaze B2. En cas d'échec, le fichier reste sur le disque :
    // la vidéo fonctionne quand même, elle n'est simplement pas sauvegardée en cloud.
    let storage = 'disk';
    let b2Key = null;
    let videoUrl = '/acting/videos/' + newName;
    if (actingB2.isConfigured()) {
      try {
        const up = await actingB2.uploadVideo(newPath, 'videos/' + newName, req.file.mimetype);
        storage = 'b2';
        b2Key = up.key;
        if (up.url) videoUrl = up.url; // bucket public : adresse directe
        try { fs.unlinkSync(newPath); } catch (e) { /* ignore */ }
      } catch (e) {
        console.error('[Acting] envoi B2 échoué, fichier gardé sur le disque :', e.message);
      }
    }
    const { sceneId, sceneName, description } = req.body;
    if (!p.videos) p.videos = [];
    // Type de vidéo + visibilité publique (bande-annonce, casting, FAQ = public par défaut).
    const kindRaw = String(req.body.kind || "film").toLowerCase();
    const kind = ["film", "trailer", "casting", "faq"].includes(kindRaw) ? kindRaw : "film";
    const visRaw = String(req.body.visibility || "").toLowerCase();
    const visibility = visRaw === "public" || visRaw === "private"
      ? visRaw
      : (["trailer", "casting", "faq"].includes(kind) ? "public" : "private");
    const video = {
      id: uuidv4(),
      filename: newName,
      originalName: req.file.originalname,
      name: path.basename(req.file.originalname, path.extname(req.file.originalname)),
      url: videoUrl,
      storage,
      b2Key,
      size: req.file.size,
      mimetype: req.file.mimetype,
      sceneId: sceneId || null,
      sceneName: sceneName || null,
      description: description || '',
      kind,
      visibility,
      uploadedBy: au.id,
      uploaderName: au.name,
      createdAt: Date.now()
    };
    p.videos.push(video);
    saveActingDB();
    res.json({ success: true, video });
  });
});

// PUT /api/acting/projects/:id/videos/:videoId — renommer / changer scène
app.put("/api/acting/projects/:id/videos/:videoId", requireActingAuth, (req, res) => {
  const p = actingDB.actingProjects.find(x => x.id === req.params.id);
  if (!p) return res.status(404).json({ success: false });
  const au = req.actingUser;
  const video = (p.videos || []).find(v => v.id === req.params.videoId);
  if (!video) return res.status(404).json({ success: false });
  if (p.directorId !== au.id && video.uploadedBy !== au.id && !au.isMainAdmin)
    return res.status(403).json({ success: false });
  const { name, sceneId, sceneName, description, visibility, kind } = req.body;
  if (name !== undefined) video.name = name;
  if (sceneId !== undefined) video.sceneId = sceneId;
  if (sceneName !== undefined) video.sceneName = sceneName;
  if (description !== undefined) video.description = description;
  if (visibility !== undefined && ["public", "private"].includes(String(visibility))) video.visibility = String(visibility);
  if (kind !== undefined && ["film", "trailer", "casting", "faq"].includes(String(kind))) video.kind = String(kind);
  video.updatedAt = Date.now();
  saveActingDB();
  res.json({ success: true, video });
});

// DELETE /api/acting/projects/:id/videos/:videoId
app.delete("/api/acting/projects/:id/videos/:videoId", requireActingAuth, async (req, res) => {
  const p = actingDB.actingProjects.find(x => x.id === req.params.id);
  if (!p) return res.status(404).json({ success: false });
  const au = req.actingUser;
  const idx = (p.videos || []).findIndex(v => v.id === req.params.videoId);
  if (idx === -1) return res.status(404).json({ success: false });
  const video = p.videos[idx];
  if (p.directorId !== au.id && video.uploadedBy !== au.id && !au.isMainAdmin)
    return res.status(403).json({ success: false });
  // Supprimer le fichier physique (disque) et/ou l'objet cloud (B2)
  const filePath = path.join(actingVideoDir, video.filename);
  if (fs.existsSync(filePath)) { try { fs.unlinkSync(filePath); } catch(e){} }
  if (video.b2Key && actingB2.isConfigured()) {
    try { await actingB2.deleteVideo(video.b2Key); }
    catch (e) { console.warn('[Acting] suppression B2 impossible :', e.message); }
  }
  p.videos.splice(idx, 1);
  saveActingDB();
  res.json({ success: true });
});

// GET static vidéos
app.use('/acting/videos', require('express').static(actingVideoDir));

// ══════════════════════════════════════════════════════
//  ACTING — DIFFUSION LIVE
// ══════════════════════════════════════════════════════
if (!actingDB.actingLiveSessions) actingDB.actingLiveSessions = [];

// GET /api/acting/projects/:id/live — tous les lives actifs du film
app.get("/api/acting/projects/:id/live", requireActingAuth, (req, res) => {
  const lives = (actingDB.actingLiveSessions || [])
    .filter(s => s.projectId === req.params.id && s.active)
    .map(s => ({ ...s, elapsed: Math.floor((Date.now() - s.startedAt) / 1000) }))
    .sort((a, b) => a.startedAt - b.startedAt);
  res.json({ success: true, lives, live: lives[0] || null });
});

// GET /api/acting/projects/:id/live/debug — diagnostic live/Iriun (réalisateur/admin)
app.get("/api/acting/projects/:id/live/debug", requireActingAuth, (req, res) => {
  const p = actingDB.actingProjects.find(x => x.id === req.params.id);
  if (!p) return res.status(404).json({ success: false, message: "Film introuvable" });
  const au = req.actingUser;
  if (p.directorId !== au.id && !au.isMainAdmin)
    return res.status(403).json({ success: false, message: "Diagnostic réservé au réalisateur/admin" });
  const sessions = (actingDB.actingLiveSessions || [])
    .filter(s => s.projectId === p.id)
    .map(s => {
      let fileSize = null;
      if (s.recordingFilename) {
        try {
          const fp = path.join(actingVideoDir, s.recordingFilename);
          if (fs.existsSync(fp)) fileSize = fs.statSync(fp).size;
        } catch (e) {}
      }
      return {
        id: s.id, label: s.label, sourceType: s.sourceType, cameraOverlay: !!s.cameraOverlay,
        quality: s.quality, active: !!s.active, startedAt: s.startedAt,
        elapsed: s.active ? Math.floor((Date.now() - s.startedAt) / 1000) : null,
        directorId: s.directorId, directorName: s.directorName,
        recordingExt: s.recordingExt, recordingFilename: s.recordingFilename || null,
        recordingSize: s.recordingSize || 0, fileSize, recordingVideoId: s.recordingVideoId || null
      };
    });
  const room = multiLiveRooms[p.id] || { broadcasters: {}, viewers: {} };
  let storageWritable = true;
  try { fs.accessSync(actingVideoDir, fs.constants.W_OK); } catch (e) { storageWritable = false; }
  res.json({
    success: true,
    debug: {
      version: "0.65", at: new Date().toISOString(), now: Date.now(),
      projectId: p.id, projectTitle: p.title,
      uptime: Math.round(process.uptime()),
      memoryMB: Math.round(process.memoryUsage().rss / 1048576),
      sessions,
      signaling: {
        broadcasters: Object.keys(room.broadcasters || {}),
        viewers: Object.keys(room.viewers || {}).length
      },
      storage: { directory: "public/acting/videos", writable: storageWritable }
    }
  });
});

// POST /api/acting/projects/:id/live/start — démarrer un flux (caméra ou écran)
app.post("/api/acting/projects/:id/live/start", requireActingAuth, (req, res) => {
  const p = actingDB.actingProjects.find(x => x.id === req.params.id);
  if (!p) return res.status(404).json({ success: false });
  const au = req.actingUser;
  if (!actingIsProjectMember(p, au)) return res.status(403).json({ success: false, message: "Membre du film requis pour lancer un live" });
  const activeCount = (actingDB.actingLiveSessions || []).filter(s => s.projectId === p.id && s.active).length;
  if (activeCount >= 8) return res.status(400).json({ success: false, message: "8 flux maximum en même temps sur ce film" });
  const { sceneId, sceneName, description } = req.body;
  const sourceType = req.body.sourceType === "screen" ? "screen" : "camera";
  const cameraOverlay = !!req.body.cameraOverlay;
  const quality = req.body.quality === "720" ? "720" : "1080";
  const ext = ["webm", "mp4", "ogg"].includes(req.body.recordingExt) ? req.body.recordingExt : "webm";
  const label = String(req.body.label || "").trim().slice(0, 80) ||
    (sourceType === "screen" ? "Partage d'écran" : "Caméra");
  const session = {
    id: uuidv4(),
    projectId: p.id,
    projectTitle: p.title,
    directorId: au.id,
    directorName: au.name,
    sourceType,
    cameraOverlay,
    quality,
    label,
    sceneId: sceneId || null,
    sceneName: sceneName || null,
    description: description || '',
    recordingExt: ext,
    recordingFilename: null,
    recordingSize: 0,
    recordingVideoId: null,
    active: true,
    startedAt: Date.now(),
    endedAt: null
  };
  actingDB.actingLiveSessions.push(session);
  saveActingDB();
  res.json({ success: true, session });
});

// DELETE /api/acting/projects/:id/live/stop?sessionId=... — arrêter un flux
app.delete("/api/acting/projects/:id/live/stop", requireActingAuth, (req, res) => {
  const p = actingDB.actingProjects.find(x => x.id === req.params.id);
  if (!p) return res.status(404).json({ success: false });
  const au = req.actingUser;
  if (!actingIsProjectMember(p, au)) return res.status(403).json({ success: false });
  const sessionId = String(req.query.sessionId || (req.body && req.body.sessionId) || "");
  let targets;
  if (sessionId) {
    const s = (actingDB.actingLiveSessions || []).find(x => x.id === sessionId && x.projectId === p.id);
    if (!s) return res.status(404).json({ success: false, message: "Flux introuvable" });
    if (s.directorId !== au.id && p.directorId !== au.id && !au.isMainAdmin)
      return res.status(403).json({ success: false, message: "Vous ne pouvez pas arrêter ce flux" });
    targets = [s];
  } else {
    // Compatibilité : arrête uniquement ses propres flux (pas ceux des autres)
    targets = (actingDB.actingLiveSessions || []).filter(x => x.projectId === p.id && x.active && (x.directorId === au.id || au.isMainAdmin));
  }
  let stopped = 0;
  targets.forEach(s => { if (s.active) { s.active = false; s.endedAt = Date.now(); stopped++; } });
  saveActingDB();
  res.json({ success: true, stopped });
});

// POST /api/acting/projects/:id/live/:sessionId/chunk — segment d'enregistrement
app.post("/api/acting/projects/:id/live/:sessionId/chunk", requireActingAuth, (req, res) => {
  multerLiveChunk.single("chunk")(req, res, (err) => {
    if (err) return res.status(400).json({ success: false, message: err.message });
    const p = actingDB.actingProjects.find(x => x.id === req.params.id);
    if (!p) return res.status(404).json({ success: false });
    const session = (actingDB.actingLiveSessions || []).find(s => s.id === req.params.sessionId && s.projectId === p.id);
    if (!session) return res.status(404).json({ success: false, message: "Flux introuvable" });
    const au = req.actingUser;
    if (session.directorId !== au.id && !au.isMainAdmin)
      return res.status(403).json({ success: false, message: "Non autorisé" });
    if (!req.file || !req.file.buffer || !req.file.buffer.length)
      return res.status(400).json({ success: false, message: "Segment vide" });
    try {
      const ext = session.recordingExt || "webm";
      const filename = `live_${session.id}.${ext}`;
      fs.appendFileSync(path.join(actingVideoDir, filename), req.file.buffer);
      session.recordingFilename = filename;
      session.recordingSize = (session.recordingSize || 0) + req.file.size;
      res.json({ success: true, size: session.recordingSize });
    } catch (e) {
      console.error("[Acting] live chunk", e.message);
      res.status(500).json({ success: false, message: "Écriture impossible" });
    }
  });
});

// POST /api/acting/projects/:id/live/:sessionId/recording/finish — finalise la vidéo
app.post("/api/acting/projects/:id/live/:sessionId/recording/finish", requireActingAuth, (req, res) => {
  const p = actingDB.actingProjects.find(x => x.id === req.params.id);
  if (!p) return res.status(404).json({ success: false });
  const session = (actingDB.actingLiveSessions || []).find(s => s.id === req.params.sessionId && s.projectId === p.id);
  if (!session) return res.status(404).json({ success: false, message: "Flux introuvable" });
  const au = req.actingUser;
  if (session.directorId !== au.id && p.directorId !== au.id && !au.isMainAdmin)
    return res.status(403).json({ success: false, message: "Non autorisé" });
  if (!p.videos) p.videos = [];
  if (session.recordingVideoId) {
    const existing = p.videos.find(v => v.id === session.recordingVideoId);
    if (existing) return res.json({ success: true, video: existing, alreadySaved: true });
  }
  const filename = session.recordingFilename;
  const filePath = filename ? path.join(actingVideoDir, filename) : null;
  if (!filename || !filePath || !fs.existsSync(filePath))
    return res.status(404).json({ success: false, message: "Aucun enregistrement" });
  const size = fs.statSync(filePath).size;
  if (size < 200) {
    try { fs.unlinkSync(filePath); } catch (e) {}
    return res.status(400).json({ success: false, message: "Enregistrement trop court" });
  }
  const ext = session.recordingExt || "webm";
  const now = new Date();
  const stamp = now.toLocaleDateString("fr-FR") + " " + now.toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" });
  const video = {
    id: uuidv4(),
    filename,
    originalName: filename,
    name: `${session.label || "Live"} — ${stamp}`,
    url: "/acting/videos/" + filename,
    size,
    mimetype: ext === "mp4" ? "video/mp4" : "video/webm",
    sceneId: session.sceneId || null,
    sceneName: session.sceneName || null,
    description: session.description || "Enregistrement automatique du live",
    uploadedBy: session.directorId,
    uploaderName: session.directorName,
    sourceType: session.sourceType,
    cameraOverlay: !!session.cameraOverlay,
    isLiveRecording: true,
    liveSessionId: session.id,
    kind: "film",
    visibility: "private",
    duration: Math.max(1, Math.round((Date.now() - session.startedAt) / 1000)),
    createdAt: Date.now(),
  };
  p.videos.push(video);
  session.recordingVideoId = video.id;
  session.recordingSize = size;
  saveActingDB();
  res.json({ success: true, video });
});

// GET /api/acting/live/all — tous les lives actifs (pour l'accueil)
app.get("/api/acting/live/all", requireActingAuth, (req, res) => {
  const lives = (actingDB.actingLiveSessions || [])
    .filter(s => s.active)
    .map(s => ({ ...s, elapsed: Math.floor((Date.now() - s.startedAt) / 1000) }));
  res.json({ success: true, lives });
});

// ══════════════════════════════════════════════════════
//  ACTING — WebRTC SIGNALING (SSE-based, no external lib)
// ══════════════════════════════════════════════════════
const liveSignalingRooms = {};
// { projectId: { directorSse: res|null, viewerSses: { userId: res } } }

function getSignalingRoom(projectId) {
  if (!liveSignalingRooms[projectId])
    liveSignalingRooms[projectId] = { directorSse: null, viewerSses: {} };
  return liveSignalingRooms[projectId];
}
function sseSend(res, data) {
  try { res.write(`data: ${JSON.stringify(data)}\n\n`); } catch(e) {}
}

// Auth helper for SSE (EventSource can't send headers — use query token)
function requireActingAuthQuery(req, res, next) {
  const token = (req.query.token || (req.headers.authorization || '').replace('Bearer ', '')).trim();
  if (!token) return res.status(401).end();
  const au = (actingDB.actingUsers || []).find(u => u.token === token && !u.banned);
  if (au) { req.actingUser = actingRoleIsAdmin(au) ? Object.assign({}, au, { isMainAdmin: true, isAdmin: true }) : au; return next(); }
  const sess = sessions && sessions.get(token);
  if (sess) {
    const u = db.users.find(x => x.id === sess.userId);
    if (u && ["admin","superadmin","builder"].includes(u.role)) {
      req.actingUser = { id: u.id, name: u.name, actingRole: u.actingRole || "realisateur", points: u.points||0, isMainAdmin: true };
      return next();
    }
  }
  res.status(401).end();
}

// SSE: GET /api/acting/projects/:id/live/signal
app.get("/api/acting/projects/:id/live/signal", requireActingAuthQuery, (req, res) => {
  const au = req.actingUser;
  const projectId = req.params.id;

  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  res.flushHeaders();

  const room = getSignalingRoom(projectId);
  const liveProject = (actingDB.actingProjects || []).find((x) => x.id === projectId);
  const activeSession = (actingDB.actingLiveSessions || []).find((s) => s.projectId === projectId && s.active);
  const isDirector = activeSession
    ? activeSession.directorId === au.id
    : (liveProject && liveProject.directorId === au.id) || au.isMainAdmin;

  if (isDirector) {
    if (room.directorSse) { try { room.directorSse.end(); } catch(e) {} }
    room.directorSse = res;
    sseSend(res, { type: 'connected', role: 'director' });
    // Notify current viewers that director is ready
    Object.entries(room.viewerSses).forEach(([vid, vres]) => {
      sseSend(vres, { type: 'director_ready' });
    });
  } else {
    room.viewerSses[au.id] = res;
    sseSend(res, { type: 'connected', role: 'viewer', viewerId: au.id });
    // Notify director that a viewer joined
    if (room.directorSse) {
      sseSend(room.directorSse, { type: 'viewer_joined', viewerId: au.id, viewerName: au.name });
    }
  }

  // Heartbeat
  const hb = setInterval(() => {
    try { res.write(': ping\n\n'); } catch(e) { clearInterval(hb); }
  }, 20000);

  req.on('close', () => {
    clearInterval(hb);
    if (isDirector && room.directorSse === res) {
      room.directorSse = null;
      Object.values(room.viewerSses).forEach(vres => sseSend(vres, { type: 'director_gone' }));
    } else {
      delete room.viewerSses[au.id];
      if (room.directorSse) sseSend(room.directorSse, { type: 'viewer_left', viewerId: au.id });
    }
  });
});

// Signaling messages: POST /api/acting/projects/:id/live/signal
app.post("/api/acting/projects/:id/live/signal", requireActingAuth, (req, res) => {
  const au = req.actingUser;
  const projectId = req.params.id;
  const { type, sdp, candidate, targetId } = req.body;
  const room = getSignalingRoom(projectId);

  if (type === 'offer') {
    // Director → specific viewer
    const targetSse = targetId ? room.viewerSses[targetId] : null;
    if (targetSse) sseSend(targetSse, { type: 'offer', sdp, directorId: au.id });
    res.json({ success: true });
  } else if (type === 'answer') {
    // Viewer → director
    if (room.directorSse) sseSend(room.directorSse, { type: 'answer', sdp, viewerId: au.id });
    res.json({ success: true });
  } else if (type === 'ice') {
    if (targetId === 'director') {
      if (room.directorSse) sseSend(room.directorSse, { type: 'ice', candidate, from: au.id });
    } else if (targetId && room.viewerSses[targetId]) {
      sseSend(room.viewerSses[targetId], { type: 'ice', candidate, from: 'director' });
    }
    res.json({ success: true });
  } else if (type === 'director_ready') {
    // Director reconnected — notify all viewers
    Object.values(room.viewerSses).forEach(vres => sseSend(vres, { type: 'director_ready' }));
    res.json({ success: true });
  } else if (type === 'viewer_request') {
    // Viewer requests the director to send an offer
    if (room.directorSse) sseSend(room.directorSse, { type: 'viewer_joined', viewerId: au.id, viewerName: au.name });
    res.json({ success: true });
  } else {
    res.json({ success: false, message: 'Unknown signal type' });
  }
});

// ══════════════════════════════════════════════════════
//  ACTING — MULTI-LIVE SIGNALING (plusieurs caméras/écrans)
// ══════════════════════════════════════════════════════
const multiLiveRooms = {};
// { projectId: { broadcasters: { sessionId: {res,userId} }, viewers: { viewerKey: {res,userId,sessionId} } } }
function getMultiLiveRoom(projectId) {
  if (!multiLiveRooms[projectId]) multiLiveRooms[projectId] = { broadcasters: {}, viewers: {} };
  return multiLiveRooms[projectId];
}

app.get("/api/acting/projects/:id/multilive/signal", requireActingAuthQuery, (req, res) => {
  const au = req.actingUser;
  const projectId = req.params.id;
  const project = (actingDB.actingProjects || []).find(x => x.id === projectId);
  if (!project) return res.status(404).end();
  if (!actingIsProjectMember(project, au)) return res.status(403).end();
  const role = req.query.role === "viewer" ? "viewer" : "broadcaster";
  const sessionId = String(req.query.sessionId || "");
  const session = (actingDB.actingLiveSessions || []).find(s => s.id === sessionId && s.projectId === projectId && s.active);
  if (!session) return res.status(404).end();
  if (role === "broadcaster" && session.directorId !== au.id && !au.isMainAdmin)
    return res.status(403).end();

  res.setHeader("Content-Type", "text/event-stream");
  res.setHeader("Cache-Control", "no-cache");
  res.setHeader("Connection", "keep-alive");
  res.setHeader("X-Accel-Buffering", "no");
  res.flushHeaders();

  const room = getMultiLiveRoom(projectId);
  let viewerKey = null;
  if (role === "broadcaster") {
    const prev = room.broadcasters[sessionId];
    if (prev && prev.res !== res) { try { prev.res.end(); } catch (e) {} }
    room.broadcasters[sessionId] = { res, userId: au.id };
    sseSend(res, { type: "connected", role: "broadcaster", sessionId });
    Object.entries(room.viewers).forEach(([vid, v]) => {
      if (v.sessionId === sessionId) sseSend(v.res, { type: "broadcaster_ready", sessionId });
    });
  } else {
    viewerKey = `${sessionId}:${au.id}:${Date.now()}:${Math.random().toString(36).slice(2, 8)}`;
    room.viewers[viewerKey] = { res, userId: au.id, sessionId };
    sseSend(res, { type: "connected", role: "viewer", viewerId: viewerKey, sessionId });
    const b = room.broadcasters[sessionId];
    if (b) sseSend(b.res, { type: "viewer_joined", viewerId: viewerKey, viewerName: au.name, sessionId });
  }

  const hb = setInterval(() => {
    try { res.write(": ping\n\n"); } catch (e) { clearInterval(hb); }
  }, 20000);

  req.on("close", () => {
    clearInterval(hb);
    if (role === "broadcaster") {
      if (room.broadcasters[sessionId] && room.broadcasters[sessionId].res === res) {
        delete room.broadcasters[sessionId];
        Object.entries(room.viewers).forEach(([vid, v]) => {
          if (v.sessionId === sessionId) sseSend(v.res, { type: "broadcaster_gone", sessionId });
        });
      }
    } else if (viewerKey && room.viewers[viewerKey]) {
      delete room.viewers[viewerKey];
      const b = room.broadcasters[sessionId];
      if (b) sseSend(b.res, { type: "viewer_left", viewerId: viewerKey, sessionId });
    }
  });
});

app.post("/api/acting/projects/:id/multilive/signal", requireActingAuth, (req, res) => {
  const au = req.actingUser;
  const projectId = req.params.id;
  const project = (actingDB.actingProjects || []).find(x => x.id === projectId);
  if (!project) return res.status(404).json({ success: false });
  if (!actingIsProjectMember(project, au)) return res.status(403).json({ success: false });
  const { type, sdp, candidate, targetId, sessionId } = req.body;
  if (!sessionId) return res.status(400).json({ success: false, message: "sessionId requis" });
  const session = (actingDB.actingLiveSessions || []).find(s => s.id === sessionId && s.projectId === projectId);
  if (!session) return res.status(404).json({ success: false });
  const room = getMultiLiveRoom(projectId);
  const isBroadcaster = session.directorId === au.id;

  if (type === "offer") {
    if (!isBroadcaster) return res.status(403).json({ success: false });
    const v = room.viewers[targetId];
    if (v && v.sessionId === sessionId) sseSend(v.res, { type: "offer", sdp, sessionId, broadcasterId: session.directorId });
  } else if (type === "answer") {
    const b = room.broadcasters[sessionId];
    if (b) sseSend(b.res, { type: "answer", sdp, viewerId: req.body.viewerId || null, sessionId });
  } else if (type === "ice") {
    if (isBroadcaster) {
      const v = room.viewers[targetId];
      if (v && v.sessionId === sessionId) sseSend(v.res, { type: "ice", candidate, from: "broadcaster", sessionId });
    } else {
      const b = room.broadcasters[sessionId];
      if (b) sseSend(b.res, { type: "ice", candidate, from: req.body.viewerId || "viewer", sessionId });
    }
  } else if (type === "broadcaster_ready") {
    Object.entries(room.viewers).forEach(([vid, v]) => {
      if (v.sessionId === sessionId) sseSend(v.res, { type: "broadcaster_ready", sessionId });
    });
  } else if (type === "viewer_request") {
    const b = room.broadcasters[sessionId];
    if (b) sseSend(b.res, { type: "viewer_joined", viewerId: req.body.viewerId || `${sessionId}:${au.id}`, viewerName: au.name, sessionId });
  } else {
    return res.json({ success: false, message: "Unknown signal type" });
  }
  res.json({ success: true });
});

// Server config / canonical URL for Android app
app.get("/api/acting/server-config", (req, res) => {
  const host = process.env.SERVER_URL || `https://${req.headers.host}`;
  const canonical = host.replace(/\/$/, '');
  res.json({
    serverUrl: canonical,
    actingUrl: canonical + '/acting/',
    apiBase: canonical + '/api/acting',
    stun: ['stun:stun.l.google.com:19302', 'stun:stun1.l.google.com:19302'],
    version: ACTING_APP_VERSION,
  });
});

app.get("/api/acting/android/version", (req, res) => {
  // APK retiré du site (téléchargements de logiciels supprimés).
  res.json({ available: false, version: ACTING_APP_VERSION, minAndroid: "8.0", size: 0 });
});

// Version de l'application Acting Studio (force update)
const ACTING_APP_VERSION = "1.0.0";
const ACTING_MIN_VERSION = "1.0.0"; // versions inférieures = mise à jour obligatoire
app.get("/api/acting/app-version", (req, res) => {
  res.json({
    version: ACTING_APP_VERSION,
    minVersion: ACTING_MIN_VERSION,
    forceUpdate: false, // passer à true pour forcer la mise à jour
    beta: true,
    changelog: [
      { version: "1.0.0", notes: ["Lancement d'Acting Studio (BÊTA)", "Projets, scripts, personnages, acteurs", "Système de points et PayPal", "Dashboard réalisateur et acteur", "Notifications natives Android"] }
    ]
  });
});

// ══════════════════════════════════════════════════════
//  AVIS & SUGGESTIONS (widget bas de page, sans connexion)
// ══════════════════════════════════════════════════════
app.post("/api/feedback", (req, res) => {
  try {
    if (!rateLimit("feedback:" + clientIp(req), 6, 10 * 60 * 1000)) {
      return res.status(429).json({ success: false, message: "Trop d'envois. Réessayez dans quelques minutes." });
    }
    const body = req.body || {};
    // Champ piège anti-robot : rempli = on ignore silencieusement.
    if (body.website) return res.json({ success: true, message: "Merci, votre avis a bien été envoyé." });
    const name = String(body.name || "").replace(/\s+/g, " ").trim().slice(0, 80);
    const email = String(body.email || "").trim().slice(0, 160);
    const message = String(body.message || "").trim().slice(0, 2000);
    const page = String(body.page || "/").trim().slice(0, 200);
    if (name.length < 2) return res.status(400).json({ success: false, message: "Indiquez votre nom (2 caractères minimum)." });
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) return res.status(400).json({ success: false, message: "Indiquez une adresse email valide." });
    if (message.length < 3) return res.status(400).json({ success: false, message: "Écrivez votre avis ou suggestion (3 caractères minimum)." });
    if (!Array.isArray(db.feedback)) db.feedback = [];
    const entry = {
      id: uuidv4(),
      name,
      email,
      message,
      page: /^\//.test(page) ? page : "/",
      createdAt: Date.now(),
      status: "new",
    };
    db.feedback.unshift(entry);
    if (db.feedback.length > 5000) db.feedback.length = 5000;
    saveDB();
    res.json({ success: true, message: "Merci, votre avis a bien été envoyé." });
  } catch (e) {
    res.status(500).json({ success: false, message: "Envoi impossible pour le moment." });
  }
});
app.get("/api/admin/feedback", requireAdmin, (req, res) => {
  res.json({ success: true, feedback: db.feedback || [] });
});

// Vidéos publiques (bandes-annonces, castings, FAQ) des films publics / bientôt disponibles.
app.get("/api/public/videos", (req, res) => {
  const kind = String(req.query.kind || "").toLowerCase();
  const out = [];
  for (const p of (actingDB.actingProjects || [])) {
    if (!p || !["public", "soon"].includes(p.visibility)) continue;
    for (const v of autoPages.publicVideos(p)) {
      if (v.missing) continue;
      if (kind && String(v.kind || "").toLowerCase() !== kind) continue;
      out.push({
        id: v.id,
        name: v.name || v.originalName || "Vidéo",
        description: v.description || "",
        url: v.url,
        mimetype: v.mimetype || "video/mp4",
        kind: v.kind || "film",
        createdAt: v.createdAt || null,
        duration: v.duration || null,
        filmTitle: p.title || "Film",
        filmUrl: autoPages.filmUrl(p),
        poster: p.thumbnail && /^(\/acting\/|https?:\/\/)/i.test(String(p.thumbnail)) ? p.thumbnail : "",
      });
    }
  }
  out.sort((a, b) => Number(b.createdAt || 0) - Number(a.createdAt || 0));
  res.json({ success: true, videos: out });
});

// ══════════════════════════════════════════════════════
//  404 — page introuvable avec suggestions du moteur de recherche SkyFactory
//  L'URL demandée est analysée par services/search.js pour proposer des pages
//  qui existent (l'utilisateur clique sur le résultat). Les routes /api/*
//  inconnues restent en JSON.
// ══════════════════════════════════════════════════════
app.use((req, res) => {
  if (String(req.path || "").startsWith("/api/")) {
    return res.status(404).json({ success: false, message: "Route API introuvable" });
  }
  try {
    const html = require(require('path').join(ROOT_DIR, "services/search")).renderNotFound(req.path, {
      getProjects: () => actingDB.actingProjects || [],
    });
    res.setHeader("X-Robots-Tag", "noindex, nofollow");
    return res.status(404).type("html").send(html);
  } catch (e) {
    return res.status(404).type("text").send("404 — Page introuvable");
  }
});

