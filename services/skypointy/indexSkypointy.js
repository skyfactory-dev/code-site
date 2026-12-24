// Skypointy — module serveur (agrégateur de partenaires de sondages + récompenses).
// S'intègre à l'écosystème existant : auth = sessions du site principal,
// base JSON dédiée (pattern des autres services), aucune route existante modifiée.
"use strict";
const path = require("path");
const crypto = require("crypto");
const express = require("express");
// dotenv est une dépendance du projet ; index.js ne le charge pas, on charge
// ./.env ici pour lire les clés TheoremReach (jamais exposées au frontend).
try { require("dotenv").config(); } catch (e) { /* sans dotenv, lecture directe ci-dessous */ }
const money = require("./money");
const cfgMod = require("./config");
const ledger = require("./ledger");
const theoremreach = require("./partners/theoremreach");
const cpx = require("./partners/cpx");
const wannads = require("./partners/wannads");
const rapidoreach = require("./partners/rapidoreach");
const tremendous = require("./partners/tremendous");
// Résolution d'IP partagée (source unique de vérité — voir scripts/verify-ip.js).
const { requestIp, isPrivateIp, serverPublicIp, theoremIp } = require("./ip");

// La base peut être relocalisée (SKYPOINTY_DB_PATH) : la sandbox devmode et les
// tests d'intégration travaillent ainsi sur leur propre fichier, jamais sur la
// base de production.
const DB_PATH = process.env.SKYPOINTY_DB_PATH
  ? path.resolve(process.env.SKYPOINTY_DB_PATH)
  : path.join(__dirname, "..", "..", "data", "skypointy-database.json");
const PAGE_DIR = path.join(__dirname, "..", "..", "public", "skypointy");

const ADMIN_ROLES = ["admin", "superadmin", "builder"];
const RATE_LIMIT = { start: {}, exchange: {}, group: {}, cpxSummary: {} };

// ── Sondages : cache PAR UTILISATEUR (mémoire, jamais partagé entre comptes) ──
// Les liens d'entrée renvoyés par les partenaires sont DÉJÀ personnalisés : CPX
// y encode l'ext_user_id du demandeur, TheoremReach y met son user_id. Les garder
// dans `skp.surveys` (une seule liste pour tout le site) faisait démarrer le
// sondage d'un membre sous l'identité d'un autre → le postback créditait le
// mauvais compte. Chaque liste est donc indexée par « partenaire:userId ».
const userSurveyCache = new Map(); // "partner:userId" -> { at, surveys }
const USER_SURVEY_TTL = 2 * 60 * 1000;
function surveyCacheKey(partnerId, userId) {
  return String(partnerId) + ":" + String(userId || "");
}
function cacheSurveys(partnerId, userId, surveys) {
  const key = surveyCacheKey(partnerId, userId);
  userSurveyCache.set(key, { at: Date.now(), surveys });
  // Purge paresseuse : on ne garde que les entrées récentes.
  if (userSurveyCache.size > 200) {
    const now = Date.now();
    for (const [k, v] of userSurveyCache) if (now - v.at > USER_SURVEY_TTL) userSurveyCache.delete(k);
  }
}
function cachedSurveys(partnerId, userId) {
  const rec = userSurveyCache.get(surveyCacheKey(partnerId, userId));
  if (!rec) return [];
  if (Date.now() - rec.at > USER_SURVEY_TTL) { userSurveyCache.delete(surveyCacheKey(partnerId, userId)); return []; }
  return rec.surveys || [];
}
function throttle(map, key, max, windowMs) {
  const now = Date.now();
  const rec = map[key];
  if (!rec || now - rec.ts > windowMs) { map[key] = { ts: now, n: 1 }; return true; }
  rec.n++;
  return rec.n <= max;
}

function initSkypointy(app, deps) {
  const { getSession, mainDb, log } = deps || {};
  const loaded = loadDb();
  let skp;
  if (deps && deps.skpDb) {
    // Mode Replit : l'objet est partagé avec le store persistant app_json_store (clé
    // "skypointy") — on remplit la référence commune depuis le fichier local, et la
    // restauration PostgreSQL / les sauvegardes agissent sur ce même objet.
    skp = deps.skpDb;
    Object.assign(skp, loaded);
  } else {
    skp = loaded;
  }
  function save() {
    try { require("fs").writeFileSync(DB_PATH, JSON.stringify(skp, null, 2)); } catch (e) { if (log) log("skypointy:save", e.message); }
    if (deps && deps.onSkpSave) { try { deps.onSkpSave(); } catch (e) { /* persistance non bloquante */ } }
  }
  skp.save = save; // le ledger et les partenaires appellent skp.save()

  // ── Missions (prêt pour les partenaires de mission) ──
  // Chaque mission est attribuée à un partenaire (partnerId) ou à Skypointy (null).
  if (!Array.isArray(skp.missions)) skp.missions = [];

  // ── Quêtes groupées (lots créés par les admins) + progression par utilisateur ──
  if (!Array.isArray(skp.questGroups)) skp.questGroups = [];
  if (!skp.questProgress || typeof skp.questProgress !== "object") skp.questProgress = {};

  // ── Récompenses groupées (cagnottes) ──
  // Plusieurs membres versent des points en commun pour atteindre le minimum
  // d'une récompense. Chaque versement est débité immédiatement (escrow) : un
  // même solde ne peut donc pas être promis deux fois.
  if (!Array.isArray(skp.groupGoals)) skp.groupGoals = [];

  // ── Contributeurs / staff bénévole (skypointyctr) ──
  if (!skp.contributors || typeof skp.contributors !== "object") skp.contributors = {};
  if (!Array.isArray(skp.contributorLog)) skp.contributorLog = [];

  // ── Identifiant partenaire (ext_user_id) opaque et révocable ──
  // CPX identifie un membre par l'ext_user_id présent dans le mur : ce lien est
  // réutilisable tant qu'il n'est pas révoqué (quiconque l'obtient peut faire
  // créditer le compte). On envoie donc un alias imprévisible `skp_<hex>` au lieu
  // de l'id de compte, et `rotateExtId` permet de tuer tous les liens déjà
  // distribués : l'ancien id brut tombe dans `revoked` et ses postbacks sont
  // refusés. La correspondance alias → compte reste côté serveur uniquement.
  if (!skp.extIds || typeof skp.extIds !== "object") skp.extIds = {};
  if (!skp.extIds.byUser || typeof skp.extIds.byUser !== "object") skp.extIds.byUser = {};
  if (!Array.isArray(skp.extIds.revoked)) skp.extIds.revoked = [];
  // Les comptes DÉJÀ existants (SkyCAT, Skylix…) conservent leur identifiant
  // historique dans le panel partenaire : leur ligne CPX ne change pas. Les comptes
  // créés ENSUITE reçoivent un alias long et imprévisible (skp_<20 hex>), qui ne
  // peut pas être deviné : plus de « panel » d'un membre accessible via l'id d'un
  // autre. La liste des comptes historiques est figée au premier démarrage :
  // elle ne bouge plus, même si la base est restaurée.
  // Figé APRÈS la restauration cloud (index.js l'appelle une fois la base
  // restaurée) : sinon la restauration écraserait la liste. Repli paresseux au
  // premier besoin, pour ne jamais dépendre de l'ordre d'initialisation.
  function ensureExtIdSnapshot() {
    if (Array.isArray(skp.extIds.legacy)) return false;
    skp.extIds.legacy = (mainDb.users || []).map((u) => String(u.id));
    save();
    return true;
  }
  function needsAlias(uid) {
    if (!Array.isArray(skp.extIds.legacy)) ensureExtIdSnapshot();
    return !skp.extIds.legacy.includes(String(uid));
  }
  function extIdFor(userId) {
    const uid = String(userId || "");
    if (!uid) return "";
    if (skp.extIds.byUser[uid]) return skp.extIds.byUser[uid];
    if (!needsAlias(uid)) return uid;
    const alias = "skp_" + crypto.randomBytes(10).toString("hex");
    skp.extIds.byUser[uid] = alias;
    save();
    return alias;
  }
  // Résolution d'un identifiant reçu en postback : alias courant, id brut toléré
  // (anciens liens d'autres membres), ou identifiant révoqué (à refuser).
  function resolveExtId(raw) {
    const v = String(raw || "");
    if (!v) return { userId: null, status: "missing" };
    for (const uid of Object.keys(skp.extIds.byUser)) {
      if (skp.extIds.byUser[uid] === v) return { userId: uid, status: "alias" };
    }
    if (skp.extIds.revoked.includes(v)) return { userId: null, status: "revoked" };
    return { userId: v, status: "raw" };
  }
  // Exposé aux modules partenaires : la résolution alias → compte doit se faire
  // APRÈS la vérification de signature (certaines signatures incluent l'id reçu).
  function partnerResolveUser(raw) {
    return resolveExtId(raw);
  }
  function rotateExtId(userId) {
    const uid = String(userId || "");
    if (!uid) return { ok: false, error: "utilisateur manquant" };
    const previous = skp.extIds.byUser[uid] || uid;
    // L'identifiant PRÉCÉDENT (ancien alias ou id historique) est révoqué : tout
    // lien de mur déjà distribué cesse immédiatement de créditer le compte.
    if (!skp.extIds.revoked.includes(previous)) skp.extIds.revoked.push(previous);
    const alias = "skp_" + crypto.randomBytes(10).toString("hex");
    skp.extIds.byUser[uid] = alias;
    save();
    return { ok: true, userId: uid, previous, alias };
  }

  // Mode contributeur : préférence PERSISTÉE, indépendante de la candidature.
  // N'importe quel membre peut activer le mode pour découvrir l'espace
  // contributeur, puis le désactiver pour revenir à l'espace membre — sans
  // perdre son statut (candidature, code CTR-, ancienneté).

  const envKey = () => process.env.THEOREMREACH_API_KEY || readEnvFile("THEOREMREACH_API_KEY");
  const envSecret = () => process.env.THEOREMREACH_SECRET_KEY || readEnvFile("THEOREMREACH_SECRET_KEY");
  const envAppId = () => process.env.THEOREMREACH_APP_ID || readEnvFile("THEOREMREACH_APP_ID");
  const envCpxKey = () => process.env.CPX_API_KEY || readEnvFile("CPX_API_KEY");
  const envCpxSecret = () => process.env.CPX_SECRET_KEY || readEnvFile("CPX_SECRET_KEY");
  const envCpxAppId = () => process.env.CPX_APP_ID || readEnvFile("CPX_APP_ID");
  // Clé « Statistics API » du panel CPX (lecture seule : stats, complétions,
  // screen outs, validation de transaction). Distincte des clés de sondages.
  const envCpxStatsKey = () => process.env.CPX_STATS_API_KEY || readEnvFile("CPX_STATS_API_KEY");
  const envRapidoAppId = () => process.env.RAPIDOREACH_APP_ID || readEnvFile("RAPIDOREACH_APP_ID");
  const envRapidoKey = () => process.env.RAPIDOREACH_APP_KEY || readEnvFile("RAPIDOREACH_APP_KEY");
  const envRapidoSecret = () => process.env.RAPIDOREACH_APP_SECRET || readEnvFile("RAPIDOREACH_APP_SECRET");
  const envTremendousKey = () => process.env.TREMENDOUS_API_KEY || readEnvFile("TREMENDOUS_API_KEY");
  const envWannadsKey = () => process.env.WANNADS_API_KEY || readEnvFile("WANNADS_API_KEY");
  // ── Mode contributeur (CTR) : COMPTES PARTENAIRES DÉDIÉS ──
  // CPX Research et TheoremReach disposent de leurs propres accès CTR_… : les murs
  // ouverts en mode contributeur utilisent ces comptes, et les postbacks arrivent
  // sur les routes dédiées (/api/skypointy/ctr/<partenaire>/reward) pour être
  // crédités à la part du contributeur (10 %, calcul en entiers).
  const envCtrCpxKey = () => process.env.CTR_CPX_API_KEY || readEnvFile("CTR_CPX_API_KEY");
  const envCtrCpxSecret = () => process.env.CTR_CPX_SECRET_KEY || readEnvFile("CTR_CPX_SECRET_KEY");
  const envCtrCpxAppId = () => process.env.CTR_CPX_APP_ID || readEnvFile("CTR_CPX_APP_ID");
  const envCtrTrKey = () => process.env.CTR_THEOREMREACH_API_KEY || readEnvFile("CTR_THEOREMREACH_API_KEY");
  const envCtrTrSecret = () => process.env.CTR_THEOREMREACH_SECRET_KEY || readEnvFile("CTR_THEOREMREACH_SECRET_KEY");
  const envCtrTrPlacement = () => process.env.CTR_THEOREMREACH_PLACEMENT_ID || readEnvFile("CTR_THEOREMREACH_PLACEMENT_ID");
  const envWannadsPostbackSecret = () => process.env.WANNADS_POSTBACK_SECRET || readEnvFile("WANNADS_POSTBACK_SECRET");
  const envWannadsApiSecret = () => process.env.WANNADS_API_SECRET || readEnvFile("WANNADS_API_SECRET");

  // ── pays : géolocalisation + garde-fou country_mismatch ──
  // TheoremReach termine la session (country_mismatch, code -3) quand le pays cible
  // du sondage ≠ pays de l'IP de l'utilisateur. On bloque avant l'envoi avec un
  // message clair au lieu de laisser l'utilisateur tomber sur la page de sécurité.
  const COUNTRY_NAMES = { US: "États-Unis", FR: "France", CA: "Canada", GB: "Royaume-Uni", DE: "Allemagne", ES: "Espagne", IT: "Italie", BE: "Belgique", CH: "Suisse", NL: "Pays-Bas", PT: "Portugal", IN: "Inde", AU: "Australie", BR: "Brésil", MX: "Mexique" };
  const countryName = (cc) => (cc ? COUNTRY_NAMES[String(cc).toUpperCase()] || String(cc).toUpperCase() : "");

  // Codes numériques officiels TheoremReach (id → { name, code }) — liste récupérée
  // via /countries, cachée 24 h. Permet d'interpréter user_country/ip_country (ex. 1 → US, 77 → FR).
  let countryById = null, countryListAt = 0;
  async function countryList() {
    if (countryById && Date.now() - countryListAt < 24 * 60 * 60 * 1000) return countryById;
    try {
      const r = await theoremreach.fetchCountries({ apiKey: envKey(), secret: envSecret() });
      if (r.ok && Array.isArray(r.countries) && r.countries.length) {
        countryById = new Map(r.countries.map((c) => [String(c.id), c]));
        countryListAt = Date.now();
      }
    } catch (e) { /* liste indisponible → codes bruts affichés */ }
    return countryById;
  }
  const countryLabel = (id, map) => {
    const c = map && map.get(String(id));
    return c ? `${c.name} (${c.code})` : String(id == null ? "" : id);
  };
  // Préchargement discret de la liste au démarrage.
  countryList().catch(() => {});

  // (résolution d'IP importée depuis ./ip — module partagé, testé par scripts/verify-ip.js)
  // Pays (code ISO 2 lettres) d'une IP — cache 30 min ; échec → null (on autorise).
  const geoCache = new Map();
  async function userCountryCode(ip) {
    const target = isPrivateIp(ip) ? await serverPublicIp() : String(ip).replace(/^::ffff:/, "").trim();
    if (!target) return null;
    const hit = geoCache.get(target);
    if (hit && Date.now() - hit.at < 30 * 60 * 1000) return hit.cc;
    try {
      const r = await fetch("https://ipwho.is/" + encodeURIComponent(target), { signal: AbortSignal.timeout(6000) });
      const j = await r.json();
      const cc = j && j.success !== false && j.country_code ? String(j.country_code).toUpperCase() : null;
      geoCache.set(target, { cc, at: Date.now() });
      return cc;
    } catch (e) { return null; }
  }

  // Pays cible d'un sondage (survey_details) — caché 1 h sur l'objet sondage.
  async function getSurveyCountry(survey) {
    if (!survey) return null;
    if (survey.countryCode && survey.countryCheckedAt && Date.now() - survey.countryCheckedAt < 60 * 60 * 1000) return survey.countryCode;
    const d = await theoremreach.fetchSurveyDetails({ apiKey: envKey(), secret: envSecret(), surveyId: survey.surveyId || survey.id, userId: "skypointy", ip: (await serverPublicIp()) || "127.0.0.1" });
    survey.countryCode = d.ok && d.details && d.details.country_code ? String(d.details.country_code).toUpperCase() : null;
    survey.countryCheckedAt = Date.now();
    save();
    return survey.countryCode;
  }

  // Enrichit progressivement le pays des sondages (en arrière-plan, par lots).
  let enrichRunning = false;
  async function enrichCountries(partnerId, cap) {
    if (enrichRunning) return;
    enrichRunning = true;
    try {
      const list = skp.surveys[partnerId] || [];
      let done = 0;
      for (const s of list) {
        if (done >= cap) break;
        if (s.countryCheckedAt && Date.now() - s.countryCheckedAt < 60 * 60 * 1000) continue;
        await getSurveyCountry(s);
        done++;
      }
    } finally { enrichRunning = false; }
  }

  // ── auth : même session que le site principal ──
  function skpAuth(req, res, next) {
    const sess = getSession ? getSession(req) : null;
    if (!sess) return res.status(401).json({ success: false, message: "Non authentifié" });
    const user = mainDb.users.find((u) => u.id === sess.userId);
    if (!user || user.banned) return res.status(403).json({ success: false, message: "Accès refusé" });
    req.session = sess;
    req.currentUser = user;
    next();
  }
  function requireAdmin(req, res, next) {
    if (!ADMIN_ROLES.includes(req.currentUser.role || "user")) return res.status(403).json({ success: false, message: "Réservé à l'administration" });
    next();
  }

  // Suppression définitive d'un compte (bannissement) : son état Skypointy disparaît
  // — soldes, notifications, contributeur, mode contributeur, quêtes, publisher.
  // Le grand livre (transactions) est conservé : c'est la comptabilité du site.
  function purgeUser(userId) {
    const uid = String(userId);
    let changed = false;
    if (skp.users && skp.users[uid]) { delete skp.users[uid]; changed = true; }
    if (Array.isArray(skp.notifications)) {
      const before = skp.notifications.length;
      skp.notifications = skp.notifications.filter((n) => String(n.userId) !== uid);
      if (skp.notifications.length !== before) changed = true;
    }
    if (skp.contributors && skp.contributors[uid]) { delete skp.contributors[uid]; changed = true; }
    if (Array.isArray(skp.contributorLog)) {
      const before = skp.contributorLog.length;
      skp.contributorLog = skp.contributorLog.filter((e) => String(e.userId) !== uid);
      if (skp.contributorLog.length !== before) changed = true;
    }
    if (skp.contributorModes && skp.contributorModes[uid]) { delete skp.contributorModes[uid]; changed = true; }
    if (skp.questProgress && skp.questProgress[uid]) { delete skp.questProgress[uid]; changed = true; }
    if (skp.publishers && skp.publishers[uid]) { delete skp.publishers[uid]; changed = true; }
    // Cagnottes : les points versés par le compte supprimé disparaissent avec lui ;
    // les cagnottes qu'il a créées sont clôturées pour libérer les autres versements.
    if (Array.isArray(skp.groupGoals)) {
      for (const g of skp.groupGoals) {
        if (g.status === "open" && String(g.createdBy) === uid) {
          g.contributions = (g.contributions || []).filter((c) => String(c.userId) !== uid);
          changed = true;
          refundGroupGoal(g, "créateur supprimé");
        } else if (Array.isArray(g.contributions) && g.contributions.some((c) => String(c.userId) === uid)) {
          g.contributions = g.contributions.filter((c) => String(c.userId) !== uid);
          changed = true;
        }
      }
    }
    if (changed) save();
    return changed;
  }

  // Migration : un compte banni n'existe plus (le bannissement supprime le compte).
  // On retire les reliquats « status: banned » hérités des anciennes bases Skypointy.
  function purgeLegacyBanned() {
    const ids = Object.keys(skp.users || {}).filter((id) => (skp.users[id] || {}).status === "banned");
    if (!ids.length) return 0;
    ids.forEach((id) => {
      delete skp.users[id];
      if (Array.isArray(skp.notifications)) skp.notifications = skp.notifications.filter((n) => String(n.userId) !== id);
      if (skp.contributors) delete skp.contributors[id];
      if (skp.contributorModes) delete skp.contributorModes[id];
      if (skp.questProgress) delete skp.questProgress[id];
      if (skp.publishers) delete skp.publishers[id];
    });
    save();
    if (log) log("skypointy:migration", `${ids.length} compte(s) banni(s) retiré(s) de la base Skypointy`);
    return ids.length;
  }

  function notify(userId, type, title, message) {
    skp.notifications.push({ id: ledger.uid(), userId, type, title, message, read: false, createdAt: new Date().toISOString() });
    if (skp.notifications.length > 500) skp.notifications = skp.notifications.slice(-400);
    save();
  }

  // Dernier update_profile par utilisateur (throttle 1 h) — l'enregistrement du pays
  // respondent est nécessaire avant la première entrée, pas à chaque synchro (30 s).
  const lastProfileUpdate = new Map();

  // Audit anti-fraude : chaque IP transmise à un partenaire de sondages est journalisée
  // avec l'user_id (événement "ip_transmitted") — permet de détecter les changements
  // d'IP suspects (VPN/proxy). Journal borné pour éviter une croissance infinie.
  const IP_AUDIT_MAX = 3000;
  // Déduplication : la synchro des sondages transmet l'IP toutes les 5 s pour
  // chaque membre connecté. Journaliser chaque appel noyait les vrais événements
  // (postbacks, rotations, actions admin) et réécrivait le fichier en boucle. On
  // garde une entrée par (membre, IP, usage, partenaire) et par minute : un
  // changement d'IP reste détecté immédiatement, le bruit disparaît.
  const IP_AUDIT_DEDUPE_MS = 60000;
  const lastIpAudit = new Map();
  function logIpAudit(userId, ip, purpose, extra) {
    const partner = String((extra && extra.partner) || "");
    const key = String(userId) + "|" + String(ip || "") + "|" + String(purpose || "") + "|" + partner;
    const now = Date.now();
    const last = lastIpAudit.get(key);
    if (last && now - last < IP_AUDIT_DEDUPE_MS) return;
    lastIpAudit.set(key, now);
    if (lastIpAudit.size > 500) {
      for (const [k, ts] of lastIpAudit) if (now - ts > IP_AUDIT_DEDUPE_MS) lastIpAudit.delete(k);
    }
    skp.securityLog.push({ ts: new Date().toISOString(), event: "ip_transmitted", user_id: userId, ip: ip || null, purpose, ...(extra || {}) });
    if (skp.securityLog.length > IP_AUDIT_MAX) skp.securityLog = skp.securityLog.slice(-(IP_AUDIT_MAX - 200));
    save();
  }

  function partnerStatus(id) {
    if (id === "theoremreach") return theoremreach.status(envSecret(), envKey());
    if (id === "cpx") return cpx.status(envCpxSecret(), envCpxKey());
    if (id === "wannads") return wannads.status(envWannadsKey(), envWannadsPostbackSecret());
    if (id === "rapidoreach") return rapidoreach.status(envRapidoAppId(), envRapidoKey(), envRapidoSecret());
    return "ok";
  }
  function publicPartner(id) {
    const p = skp.partners[id];
    if (!p) return null;
    const st = partnerStatus(id);
    // URL offerwall (page du site partenaire) : configurable côté admin, jamais inventée.
    const ow = p.config && p.config.offerwallUrl;
    const offerwallUrl = typeof ow === "string" && /^https?:\/\//i.test(ow.trim()) ? ow.trim() : null;
    return { id: p.id, name: p.name, description: p.description, enabled: p.enabled, status: st, demoMode: !!p.demoMode, offerwallUrl, placementId: (p.config && p.config.placementId) || null };
  }

  // ── sondages : synchronisés serveur, jamais inventés ──
  async function syncSurveys(partnerId, ctx) {
    const p = skp.partners[partnerId];
    if (!p) return { ok: false, error: "partenaire inconnu" };
    if (partnerId === "theoremreach") {
      // Contexte réel de l'utilisateur transmis via le mécanisme OFFICIEL (doc Surveys API) :
      // 1) update_profile enregistre le pays réel du respondent (sinon le premier entry link
      //    peut l'estampiller avec le pays du placement → country_mismatch ensuite) ;
      // 2) country_code (alpha-2) filtre l'inventaire /surveys pour ce pays.
      // Jamais d'IP falsifiée : pays dérivé de l'IP réelle de l'utilisateur.
      let countryCode = null;
      if (ctx && ctx.ip) {
        countryCode = await userCountryCode(ctx.ip);
        if (countryCode) {
          const last = lastProfileUpdate.get(String((ctx && ctx.userId) || ""));
          if (!last || Date.now() - last > 60 * 60 * 1000) {
            try {
              const up = await theoremreach.updateProfile({ apiKey: envKey(), secret: envSecret(), userId: extIdFor(ctx && ctx.userId) || "skypointy", ip: ctx.ip, countryCode });
              if (up.ok) lastProfileUpdate.set(String((ctx && ctx.userId) || ""), Date.now());
              else skp.securityLog.push({ ts: new Date().toISOString(), event: "update_profile_error", user_id: (ctx && ctx.userId) || null, status: up.status || null, detail: up.error || (up.json && up.json.error) || "" });
            } catch (e) {
              skp.securityLog.push({ ts: new Date().toISOString(), event: "update_profile_error", user_id: (ctx && ctx.userId) || null, detail: e.message });
            }
          }
        }
      }
      const r = await theoremreach.fetchSurveys({ apiKey: envKey(), secret: envSecret(), demoMode: !!p.demoMode, userId: extIdFor(ctx && ctx.userId) || "skypointy", ip: (ctx && ctx.ip) || "127.0.0.1", countryCode });
      // (le module cpx gère sa propre branche ci-dessous)
      if (!r.ok) return r;
      // On conserve le pays déjà enrichi (survey_details) d'une synchro à l'autre.
      const prevById = new Map((skp.surveys[partnerId] || []).map((x) => [String(x.id), x]));
      const mapped = (r.surveys || []).map((s) => {
        const prev = prevById.get(String(s.campaign_id || s.survey_id || s.id || ""));
        return {
        id: String(s.campaign_id || s.survey_id || s.id || ""),
        partner: "theoremreach",
        title: s.name || s.title || "Sondage #" + (s.campaign_id || s.survey_id || ""),
        description: s.description || "",
        durationMin: Number(s.loi || s.length_of_interview || 0),
        rewardCents: money.parseCents(s.cpi != null ? s.cpi : (s.reward != null ? s.reward : 0)),
        difficulty: s.incidence != null ? Number(s.incidence) : null,
        featured: !!s.featured,
        status: p.enabled ? "active" : "disabled",
        entryLink: s.entry_link || s.url || "",
        surveyId: String(s.campaign_id || s.survey_id || s.id || ""),
        countryCode: s.country_code || (prev && prev.countryCode) || null,
        countryCheckedAt: (prev && prev.countryCheckedAt) || null,
        languageCode: s.language_code || null,
        metadata: { cpi: s.cpi, incidence: s.incidence, rating: s.average_rating, rank: s.rank, buyerId: s.buyer_id, quotaId: s.quota_id },
        };
      });
      // Liste persistée = vitrine (sans lien utilisable) ; les liens restent en
      // mémoire, rattachés au seul compte qui les a obtenus.
      skp.surveys.theoremreach = mapped.map((s) => ({ ...s, entryLink: "" }));
      cacheSurveys(partnerId, ctx && ctx.userId, mapped.map((s) => ({ ...s, ownerId: String((ctx && ctx.userId) || "") })));
      p.status = "ok";
      p.lastSyncAt = new Date().toISOString();
      p.lastSyncCount = mapped.length;
      save();
      // Pays cibles remplis en arrière-plan (survey_details) — jamais bloquant.
      enrichCountries(partnerId, 6).catch(() => {});
      return { ok: true, count: mapped.length, surveys: mapped };
    }
    if (partnerId === "cpx") {
      // CPX Research : API officielle (live-api.cpx-research.com) — app_id + secure_hash.
      if (cpx.status(envCpxSecret(), envCpxKey()) !== "ok") return { ok: false, status: 503, error: "CPX Research : clés non configurées" };
      // ⚠️ ctx.ip est DÉJÀ l'IP réelle résolue par theoremIp(req) dans la route — ne pas
      // la repasser dans theoremIp() (une chaîne n'a ni headers ni req.ip → 127.0.0.1,
      // et CPX géolocalise ip_user : loopback = aucun sondage). Même règle que theoremreach.
      const r = await cpx.fetchSurveys({ apiKey: envCpxKey(), secret: envCpxSecret(), demoMode: !!p.demoMode, userId: extIdFor(ctx && ctx.userId) || "skypointy", ip: (ctx && ctx.ip) || "127.0.0.1", appId: envCpxAppId() });
      if (!r.ok) return r;
      // ⚠️ s.rewardCents est DÉJÀ en centimes (cpx.js convertit payout_publisher_usd USD → cents).
      // Ne pas repasser dans money.parseCents() (qui attend des DOLLARS et ×100 → points gonflés ×100).
      const mapped = (r.surveys || []).map((s) => ({ id: String(s.id), partner: "cpx", title: s.title || "Sondage #" + s.id, description: s.description || "", durationMin: Number(s.durationMin || 0), rewardCents: Math.round(Number(s.rewardCents) || 0), difficulty: s.difficulty != null ? Number(s.difficulty) : null, featured: !!s.featured, status: p.enabled ? "active" : "disabled", entryLink: s.entryLink || "", surveyId: String(s.id), countryCode: s.countryCode || null, languageCode: s.languageCode || null, metadata: {} }));
      // Même règle que TheoremReach : le lien CPX n'est valable que pour le
      // demandeur (ext_user_id + secure_hash), donc jamais dans la liste commune.
      skp.surveys.cpx = mapped.map((s) => ({ ...s, entryLink: "" }));
      cacheSurveys(partnerId, ctx && ctx.userId, mapped.map((s) => ({ ...s, ownerId: String((ctx && ctx.userId) || "") })));
      p.status = "ok";
      p.lastSyncAt = new Date().toISOString();
      p.lastSyncCount = mapped.length;
      save();
      return { ok: true, count: mapped.length, surveys: mapped };
    }
    if (partnerId === "wannads") {
      // Wannads = Offerwall + Surveywall (iframe) : pas d'API de sondages utilisée,
      // l'accès se fait via /api/skypointy/wannads/wall (userId = id Skypointy stable).
      return { ok: true, count: 0, surveys: [] };
    }
    return { ok: false, error: "partenaire non implémenté" };
  }

  function publicSurveys(partnerId) {
    // ⚠️ Ne jamais exposer entryLink (contient l'api_key TheoremReach) ni les
    // métadonnées internes (buyerId, quotaId…) au frontend — règle 10/11/45.
    const safe = (s) => ({
      id: s.id, partner: s.partner, title: s.title, description: s.description || "",
      durationMin: s.durationMin, rewardCents: s.rewardCents, difficulty: s.difficulty,
      featured: !!s.featured, status: s.status, surveyId: s.surveyId,
      countryCode: s.countryCode, languageCode: s.languageCode,
    });
    if (partnerId && skp.surveys[partnerId]) return (skp.surveys[partnerId] || []).map(safe);
    const all = [];
    for (const id of Object.keys(skp.surveys)) {
      if (skp.partners[id] && skp.partners[id].enabled) all.push(...(skp.surveys[id] || []).map(safe));
    }
    return all;
  }

  function refreshPointsNeeded() {
    const cfg = cfgMod.getConfig(skp);
    for (const r of skp.rewards) {
      // Prix saisi en POINTS par l'admin : c'est lui qui fait foi, la conversion
      // automatique depuis les centimes ne doit jamais l'écraser.
      if (r.pointsPinned === true && Number(r.pointsNeeded) > 0) continue;
      r.pointsNeeded = cfgMod.virtualPointsForReward(cfg, Number(r.valueCents) || 0);
    }
  }
  refreshPointsNeeded();

  // ═══════════════ API utilisateur ═══════════════
  app.get("/api/skypointy/me", skpAuth, (req, res) => {
    const st = ledger.userState(skp, req.currentUser.id, req.currentUser);
    const cfg = cfgMod.getConfig(skp);
    const level = cfgMod.levelForEarned(cfg, st.earnedVirtual);
    res.json({
      success: true,
      user: { id: req.currentUser.id, name: req.currentUser.name || req.currentUser.email, email: req.currentUser.email, role: req.currentUser.role, avatar: req.currentUser.avatar || null },
      balances: { purchased: st.purchased, virtual: st.virtual, earnedVirtual: st.earnedVirtual },
      level,
      profile: st.profile || {},
      partners: Object.keys(skp.partners).map(publicPartner),
      config: {
        levels: cfg.levels || [],
        pointsPackages: cfg.pointsPackages || [],
        purchasedPointsRate: cfg.purchasedPointsRate,
        virtualPointsRate: cfg.virtualPointsRate,
        rewardPointsRate: cfg.rewardPointsRate,
        ctrSharePercent: cfg.ctrSharePercent,
        // Parts par compte partenaire (le frontend affiche la récompense réelle
        // d'un sondage CPX : 45 % en mode normal, jamais le taux plein).
        cpxSharePercent: cpxSharePercent(),
        cpxBonusSharePercent: cpxBonusSharePercent(),
        ctrBonusSharePercent: ctrBonusSharePercent(),
        marginPercentage: cfg.marginPercentage,
      },
    });
  });

  app.get("/api/skypointy/dashboard", skpAuth, (req, res) => {
    const st = ledger.userState(skp, req.currentUser.id, req.currentUser);
    const cfg = cfgMod.getConfig(skp);
    const level = cfgMod.levelForEarned(cfg, st.earnedVirtual);
    const today = new Date().toISOString().slice(0, 10);
    const todayEarned = (skp.transactions || []).filter((t) => t.user_id === req.currentUser.id && t.points_type === "virtual" && t.amount > 0 && t.created_at.slice(0, 10) === today).reduce((s, t) => s + t.amount, 0);
    const recent = (skp.transactions || []).filter((t) => t.user_id === req.currentUser.id).slice(-8).reverse();
    const avail = publicSurveys().filter((s) => s.status === "active");
    const nextReward = (skp.rewards || []).filter((r) => r.status === "active" && r.available !== false).sort((a, b) => a.pointsNeeded - b.pointsNeeded)[0] || null;
    res.json({
      success: true,
      balances: { purchased: st.purchased, virtual: st.virtual },
      todayEarned,
      surveysAvailable: avail.length,
      level,
      nextReward,
      recent,
      surveysDone: st.surveysDone,
      rewardsRedeemed: st.rewardsRedeemed,
    });
  });

  app.get("/api/skypointy/transactions", skpAuth, (req, res) => {
    let rows = (skp.transactions || []).filter((t) => t.user_id === req.currentUser.id);
    const f = req.query.filter || "all";
    const type = req.query.type || "";
    const q = (req.query.q || "").toLowerCase();
    if (f === "purchased") rows = rows.filter((t) => t.points_type === "purchased");
    else if (f === "virtual") rows = rows.filter((t) => t.points_type === "virtual");
    // Tous les partenaires de sondages, pas seulement TheoremReach : CPX, Wannads
    // et RapidoReach créditent avec leur propre source (cpx_reward, etc.).
    else if (f === "surveys") rows = rows.filter((t) => t.partner && ["cpx", "theoremreach", "wannads", "rapidoreach"].includes(String(t.partner)));
    else if (f === "cpx") rows = rows.filter((t) => String(t.partner || "") === "cpx");
    else if (f === "rewards") rows = rows.filter((t) => t.source === "reward_exchange" || t.source === "reward_refund");
    else if (f === "cancellations") rows = rows.filter((t) => t.source === "cancellation");
    else if (f === "adjustments") rows = rows.filter((t) => t.source === "adjustment");
    if (type === "purchased") rows = rows.filter((t) => t.points_type === "purchased");
    if (type === "virtual") rows = rows.filter((t) => t.points_type === "virtual");
    if (q) rows = rows.filter((t) => (t.reason + " " + (t.partner || "") + " " + (t.external_transaction_id || "")).toLowerCase().includes(q));
    rows = rows.slice().sort((a, b) => (b.created_at || "").localeCompare(a.created_at || ""));
    res.json({ success: true, transactions: rows.slice(0, 200) });
  });

  // ── CPX : résumé du membre (points crédités + statut réel côté CPX) ──
  // Deux sources fusionnées : notre ledger (source de vérité des points) et
  // l'API CPX (complétion reçue mais postback pas encore arrivé). Filtré sur
  // l'alias CPX DE CE MEMBRE uniquement — aucune ligne d'un autre compte n'est
  // jamais renvoyée, même si l'API publisher contient tout le trafic.
  app.get("/api/skypointy/cpx/summary", skpAuth, async (req, res) => {
    const uid = String(req.currentUser.id);
    const cfg = cfgMod.getConfig(skp);
    const share = cpxSharePercent();
    const txs = (skp.transactions || []).filter((t) => t.user_id === uid && String(t.partner || "") === "cpx");
    const credits = txs.filter((t) => t.source === "cpx_reward" && Number(t.amount) > 0);
    const reversals = txs.filter((t) => t.source === "cancellation");
    const byTrans = new Map();
    const transOf = (t) => {
      const m = String(t.external_transaction_id || "").match(/^(?:ctr:)?cpx:(.+)$/);
      return m ? m[1] : null;
    };
    for (const t of txs) {
      const id = transOf(t);
      if (id) byTrans.set(id, t);
    }
    const end = new Date().toISOString().slice(0, 10);
    const start = new Date(Date.now() - 29 * 864e5).toISOString().slice(0, 10);
    let apiState = envCpxStatsKey() ? "unknown" : "not_configured";
    let cpxRows = [];
    let apiError = null;
    if (apiState !== "not_configured" && throttle(RATE_LIMIT.cpxSummary, uid, 12, 60000)) {
      const ck = "member-completes|" + start + "|" + end;
      let rows = cacheRead(ck);
      if (!rows) {
        const out = await cpx.completes({ apiKey: envCpxStatsKey(), start, end });
        if (out.ok) rows = cacheWrite(ck, out.rows, 180000);
        else apiError = out.error || "CPX injoignable";
      }
      if (rows) { apiState = "ok"; cpxRows = rows; } else apiState = "error";
    } else if (apiState !== "not_configured") {
      apiState = "throttled";
    }
    // Identifiants CPX de CE membre : alias courant (ou id historique figé).
    const mine = new Set([extIdFor(uid)].filter(Boolean));
    const mineRows = cpxRows.filter((r) => r.extUserId && mine.has(r.extUserId));
    const merged = mineRows.map((r) => {
      const tx = r.transId ? byTrans.get(r.transId) : null;
      return {
        transId: r.transId,
        at: r.at,
        countryCode: r.countryCode,
        revenueCents: r.revenueCents,
        status: r.status,
        paid: r.paid,
        credited: !!tx,
        points: tx ? Number(tx.amount) : cfgMod.ctrPointsForRevenue(cfg, r.revenueCents, share),
        creditedAt: tx ? tx.created_at : null,
      };
    });
    const known = new Set(merged.map((m) => m.transId));
    // Crédits de notre ledger absents de la liste CPX (sondage plus ancien que
    // la fenêtre, ou API indisponible) : on les montre quand même.
    for (const t of credits) {
      const id = transOf(t);
      if (!id || known.has(id)) continue;
      if (String(t.created_at || "") < start + "T00:00:00.000Z") continue;
      merged.push({ transId: id, at: String(t.created_at || "").replace("T", " ").slice(0, 19), countryCode: null, revenueCents: t.metadata && t.metadata.amountCents != null ? Number(t.metadata.amountCents) : null, status: "credited", paid: null, credited: true, points: Number(t.amount), creditedAt: t.created_at });
    }
    merged.sort((a, b) => String(b.at || "").localeCompare(String(a.at || "")));
    const awaiting = merged.filter((m) => !m.credited);
    const sum = (arr) => money.round2(arr.reduce((s, x) => s + (Number(x) || 0), 0));
    res.json({
      success: true,
      apiState,
      apiError,
      window: { start, end },
      sharePercent: share,
      stats: {
        surveys: credits.length + awaiting.length,
        points: sum(credits.map((t) => t.amount)),
        reversals: reversals.length,
        reversedPoints: sum(reversals.map((t) => Math.abs(Number(t.amount) || 0))),
        awaiting: awaiting.length,
        awaitingPoints: sum(awaiting.map((m) => m.points)),
        // Compteur de vie (tous les crédits CPX), pas seulement la fenêtre 30 j :
        // les lignes détaillées restent limitées aux 30 derniers jours.
        validated: credits.length,
      },
      rows: merged.slice(0, 25),
    });
  });

  app.get("/api/skypointy/partners", skpAuth, (req, res) => {
    res.json({ success: true, partners: Object.keys(skp.partners).map(publicPartner) });
  });

  app.get("/api/skypointy/surveys", skpAuth, async (req, res) => {
    // Mode contributeur : les sondages se terminent dans les murs CTR dédiés
    // (CPX / TheoremReach). Aucune liste normale n'est proposée : sinon un
    // contributeur serait crédité au taux plein sur un sondage hors programme.
    if (ctrMode(req.currentUser.id).active) {
      return res.json({ success: true, ctr: true, sharePercent: ctrSharePercent(), surveys: [] });
    }
    const ctx = { userId: req.currentUser.id, ip: await theoremIp(req) };
    logIpAudit(req.currentUser.id, ctx.ip, "surveys_sync", { partner: req.query.partner || "all" });
    const partnerId = req.query.partner || null;
    if (partnerId) {
      const p = publicPartner(partnerId);
      if (!p || !p.enabled) return res.json({ success: true, surveys: [], partner: null });
      const r = await syncSurveys(partnerId, ctx);
      return res.json({ success: true, partner: p, surveys: r.ok ? publicSurveys(partnerId) : [], syncError: r.ok ? null : (r.error || null) });
    }
    // Tous les partenaires : synchro silencieuse puis fusion.
    for (const id of Object.keys(skp.partners)) {
      if (skp.partners[id].enabled) await syncSurveys(id, ctx);
    }
    res.json({ success: true, surveys: publicSurveys() });
  });

  // Démarrage d'un sondage → entry link signé côté serveur (règle 12).
  app.post("/api/skypointy/surveys/:partner/:surveyId/start", skpAuth, async (req, res) => {
    const { partner, surveyId } = req.params;
    if (!["theoremreach", "cpx"].includes(partner)) return res.status(400).json({ success: false, message: "Partenaire inconnu" });
    if (!throttle(RATE_LIMIT.start, req.currentUser.id, 10, 60000)) return res.status(429).json({ success: false, message: "Trop de demandes" });
    if (ctrMode(req.currentUser.id).active) return res.status(403).json({ success: false, ctr: true, message: "Mode contributeur : utilise les murs CPX Research / TheoremReach de l'onglet Offres (part " + ctrSharePercent() + " %)." });
    const p = skp.partners[partner];
    if (!p || !p.enabled) return res.status(403).json({ success: false, message: "Partenaire désactivé" });
    if (partnerStatus(partner) !== "ok") return res.status(503).json({ success: false, message: "Partenaires non configuré (clés " + (partner === "cpx" ? "CPX Research" : "TheoremReach") + " manquantes)" });

    const userIp = await theoremIp(req);
    logIpAudit(req.currentUser.id, userIp, "survey_start", { partner, surveyId });
    const sync = await syncSurveys(partner, { userId: req.currentUser.id, ip: userIp });
    // ⚠️ CPX/TheoremReach : on ne lit QUE la liste obtenue pour ce membre. Une
    // synchro échouée ne doit jamais faire retomber sur le lien mis en cache par
    // un AUTRE compte (c'était la fuite : Skylix démarrait sous l'id de SkyCAT).
    const list = cachedSurveys(partner, req.currentUser.id);
    if (!sync.ok && list.length === 0) {
      return res.status(503).json({ success: false, message: "Sondages indisponibles pour le moment — réessaie dans un instant." });
    }
    const survey = list.find((s) => String(s.id) === String(surveyId) || String(s.surveyId) === String(surveyId));
    if (!survey || !survey.entryLink) return res.status(404).json({ success: false, message: "Sondage introuvable" });
    if (String(survey.ownerId) !== String(req.currentUser.id)) {
      skp.securityLog.push({ ts: new Date().toISOString(), event: "survey_link_owner_mismatch", user_id: req.currentUser.id, partner, surveyId, owner: survey.ownerId || null });
      save();
      return res.status(409).json({ success: false, message: "Ce lien de sondage ne t'appartient pas — recharge tes sondages." });
    }

    // Éligibilité (règle 13) : source officielle et fiable. Le country_code renvoyé par
    // survey_details (ex. "US") est le pays PRINCIPAL de la campagne, pas une preuve
    // d'indisponibilité — un respondent français correctement profilé (update_profile)
    // peut entrer dans ces campagnes (vérifié en réel). On s'appuie donc sur
    // user_eligibility, et le garde-fou pays ne sert QUE de repli si cette API échoue.
    if (partner === "theoremreach") {
      const elig = await theoremreach.fetchUserEligibility({ apiKey: envKey(), secret: envSecret(), userId: extIdFor(req.currentUser.id), ip: userIp, surveyId });
      if (elig.ok && elig.json && elig.json.eligible === false) {
        skp.securityLog.push({ ts: new Date().toISOString(), event: "eligibility_blocked", user_id: req.currentUser.id, surveyId, result_status: elig.json.result_status });
        save();
        return res.status(403).json({ success: false, message: "Vous n'êtes pas éligible pour ce sondage.", result_status: elig.json.result_status });
      }
      if (!elig.ok) {
        skp.securityLog.push({ ts: new Date().toISOString(), event: "eligibility_api_error", user_id: req.currentUser.id, surveyId, detail: elig.error || "" });
        save();
        // Garde-fou pays (repli uniquement) : API d'éligibilité indisponible → on bloque
        // les sondages dont le pays cible est connu et différent du pays de l'utilisateur,
        // pour éviter de l'envoyer dans une termination country_mismatch certaine.
        const [scc, ucc] = await Promise.all([getSurveyCountry(survey), userCountryCode(requestIp(req))]);
        if (scc && ucc && scc !== ucc) {
          skp.securityLog.push({ ts: new Date().toISOString(), event: "country_guard_block", user_id: req.currentUser.id, surveyId, surveyCountry: scc, userCountry: ucc });
          save();
          return res.status(403).json({ success: false, code: "country_mismatch", message: `Ce sondage est réservé aux participants ${countryName(scc)}. Votre connexion est localisée en ${countryName(ucc)} — ce sondage n'est pas accessible depuis votre pays.` });
        }
      }
    }

    const runId = ledger.uid();
    const signed = partner === "theoremreach"
      ? theoremreach.signEntryLink(survey.entryLink, { userId: extIdFor(req.currentUser.id), sessionId: runId }, envSecret())
      : cpx.signEntryLink(survey.entryLink, { userId: extIdFor(req.currentUser.id), sessionId: runId }, envCpxSecret());
    if (!signed.ok) return res.status(500).json({ success: false, message: signed.error });

    skp.surveyRuns.push({ id: runId, userId: req.currentUser.id, partner, surveyId, surveyTitle: survey.title, status: "started", startedAt: new Date().toISOString(), endedAt: null, txId: null });
    save();
    res.json({ success: true, url: signed.url, runId });
  });

  // Accès direct au Placement Web TheoremReach (Survey Wall) — réutilise les clés,
  // l'authentification et la signature existantes. Aucune seconde intégration :
  // l'utilisateur connecté sert de user_id, un transaction_id unique est généré,
  // et les crédits reviennent par le callback existant (tx_id).
  const DEFAULT_PLACEMENT_ID = "bbb03b8f-9dcb-4c23-a140-701422613d9f";
  app.get("/api/skypointy/theoremreach/wall", skpAuth, (req, res) => {
    // Mode contributeur : mur du compte CTR dédié (part 10 %, crédité par
    // /api/skypointy/ctr/theoremreach/reward).
    if (ctrMode(req.currentUser.id).active) {
      if (ctrPartnerStatus("theoremreach") !== "ok") return res.status(503).json({ success: false, message: "Clés CTR TheoremReach manquantes (CTR_THEOREMREACH_API_KEY / CTR_THEOREMREACH_SECRET_KEY)" });
      const ctrPlacement = envCtrTrPlacement();
      if (!ctrPlacement) return res.status(503).json({ success: false, message: "Placement CTR TheoremReach manquant (CTR_THEOREMREACH_PLACEMENT_ID)" });
      const ctrSigned = theoremreach.placementEntryUrl({ apiKey: envCtrTrKey(), secret: envCtrTrSecret(), userId: req.currentUser.id, transactionId: ledger.uid(), placementId: ctrPlacement });
      if (!ctrSigned.ok) return res.status(500).json({ success: false, message: ctrSigned.error });
      return res.json({ success: true, url: ctrSigned.url, ctr: true, sharePercent: ctrSharePercent() });
    }
    const p = skp.partners.theoremreach;
    if (!p || !p.enabled) return res.status(403).json({ success: false, message: "Partenaire désactivé" });
    if (theoremreach.status(envSecret(), envKey()) !== "ok") return res.status(503).json({ success: false, message: "Partenaires non configuré (clés TheoremReach manquantes)" });
    const placementId = (p.config && p.config.placementId) || DEFAULT_PLACEMENT_ID;
    const signed = theoremreach.placementEntryUrl({ apiKey: envKey(), secret: envSecret(), userId: extIdFor(req.currentUser.id), transactionId: ledger.uid(), placementId });
    if (!signed.ok) return res.status(500).json({ success: false, message: signed.error });
    res.json({ success: true, url: signed.url });
  });

  // Offerwall + Surveywall Wannads — urls des murs construites côté serveur
  // (apiKey publique de la doc iframe + userId = id Skypointy STABLE + aff_sub =
  // même id en double filet). Aucun secret exposé ; chaque utilisateur ne reçoit
  // que SON url (userId = utilisateur connecté).
  app.get("/api/skypointy/wannads/wall", skpAuth, (req, res) => {
    const p = skp.partners.wannads;
    if (!p || !p.enabled) return res.status(403).json({ success: false, message: "Partenaire désactivé" });
    if (wannads.status(envWannadsKey(), envWannadsPostbackSecret()) !== "ok") return res.status(503).json({ success: false, message: "Partenaires non configuré (clés Wannads manquantes)" });
    const type = req.query.type === "surveywall" ? "surveywall" : "offerwall";
    const built = wannads.wallUrl({ apiKey: envWannadsKey(), userId: extIdFor(req.currentUser.id), type });
    if (!built.ok) return res.status(500).json({ success: false, message: built.error });
    res.json({ success: true, provider: "wannads", type: built.type, url: built.url });
  });

  // Mur/iframe officiel CPX — tous les sondages du compte rendus par CPX (offers.cpx-research.com).
  // URL construite côté serveur (app_id + ext_user_id + secure_hash) — aucun secret exposé.
  app.get("/api/skypointy/cpx/wall", skpAuth, (req, res) => {
    // Mode contributeur : mur du compte CTR dédié (part 10 %, crédité par
    // /api/skypointy/ctr/cpx/reward — même secure_hash, autre compte CPX).
    if (ctrMode(req.currentUser.id).active) {
      if (ctrPartnerStatus("cpx") !== "ok") return res.status(503).json({ success: false, message: "Clés CTR CPX manquantes (CTR_CPX_APP_ID / CTR_CPX_API_KEY / CTR_CPX_SECRET_KEY)" });
      const ctrBuilt = cpx.wallUrl({ appId: envCtrCpxAppId(), secret: envCtrCpxSecret(), userId: req.currentUser.id, userName: req.currentUser.name || "", userEmail: req.currentUser.email || "" });
      if (!ctrBuilt.ok) return res.status(500).json({ success: false, message: ctrBuilt.error });
      return res.json({ success: true, provider: "cpx", kind: "iframe", url: ctrBuilt.url, ctr: true, sharePercent: ctrSharePercent() });
    }
    const p = skp.partners.cpx;
    if (!p || !p.enabled) return res.status(403).json({ success: false, message: "Partenaire désactivé" });
    if (cpx.status(envCpxSecret(), envCpxKey()) !== "ok") return res.status(503).json({ success: false, message: "Partenaires non configuré (clés CPX Research manquantes)" });
    const built = cpx.wallUrl({ appId: envCpxAppId(), secret: envCpxSecret(), userId: extIdFor(req.currentUser.id), userName: req.currentUser.name || "", userEmail: req.currentUser.email || "" });
    if (!built.ok) return res.status(500).json({ success: false, message: built.error });
    res.json({ success: true, provider: "cpx", kind: "iframe", url: built.url });
  });

  // Offerwall / Rewards Center RapidoReach — iframe via le widget officiel (sondages + offres).
  // Le serveur renvoie la config du widget (script public + end-user id = utilisateur connecté) ;
  // RapidoReach génère le UID signé et les callbacks référencent ce même id.
  app.get("/api/skypointy/rapidoreach/wall", skpAuth, (req, res) => {
    const p = skp.partners.rapidoreach;
    if (!p || !p.enabled) return res.status(403).json({ success: false, message: "Partenaire désactivé" });
    if (rapidoreach.status(envRapidoAppId(), envRapidoKey(), envRapidoSecret()) !== "ok") return res.status(503).json({ success: false, message: "Partenaires non configuré (clés RapidoReach manquantes)" });
    const w = rapidoreach.widget({ appId: envRapidoAppId(), userId: extIdFor(req.currentUser.id) });
    if (!w.ok) return res.status(500).json({ success: false, message: w.error });
    const { ok, ...payload } = w;
    res.json({ success: true, provider: "rapidoreach", kind: "widget", payload });
  });

  // Murs / offerwalls disponibles (page « Offres ») — construits via les API partenaires,
  // comme le mur TheoremReach : chaque entrée est générée serveur pour l'utilisateur connecté.
  // Murs partenaires : TOUS les partenaires sont renvoyés, y compris désactivés ou
  // non configurés — l'interface les affiche en carte grisée avec leur état, au lieu
  // de les faire disparaître sans explication. `available` = mur réellement ouvrable.
  app.get("/api/skypointy/walls", skpAuth, (req, res) => {
    // ── Mode contributeur (CTR) : seuls CPX Research et TheoremReach, via leurs
    // comptes dédiés (CTR_…). Les murs normaux ne sont pas proposés : le crédit
    // se fait alors à la part du contributeur (10 %), pas au taux plein.
    if (ctrMode(req.currentUser.id).active) {
      const share = ctrSharePercent();
      const cfgCtr = cfgMod.getConfig(skp);
      const perDollar = cfgMod.ctrPointsForRevenue(cfgCtr, 100, share);
      const ctrWalls = [];
      const ctrDesc = (name) => `Mur ${name} du programme contributeur — part ${share} % : ${money.formatPoints(perDollar)} pt par dollar généré.`;
      const ctrUnavailable = (id, name, icon, why) => ctrWalls.push({ id, name, icon, kind: "none", desc: why, available: false, state: "not_configured", enabled: false, ctr: true });

      if (ctrPartnerStatus("cpx") === "ok") {
        const b = cpx.wallUrl({ appId: envCtrCpxAppId(), secret: envCtrCpxSecret(), userId: req.currentUser.id, userName: req.currentUser.name || "", userEmail: req.currentUser.email || "" });
        if (b.ok) ctrWalls.push({ id: "cpx", name: "CPX Research", icon: "📋", kind: "iframe", url: b.url, desc: ctrDesc("CPX Research"), available: true, state: "ok", enabled: true, ctr: true });
        else ctrUnavailable("cpx", "CPX Research", "📋", "Configuration CTR_ CPX incomplète : " + (b.error || "clés manquantes"));
      } else {
        ctrUnavailable("cpx", "CPX Research", "📋", "Configuration CTR_ CPX à renseigner (CTR_CPX_APP_ID, CTR_CPX_API_KEY, CTR_CPX_SECRET_KEY).");
      }

      const ctrPlacement = envCtrTrPlacement();
      if (ctrPartnerStatus("theoremreach") === "ok" && ctrPlacement) {
        const s = theoremreach.placementEntryUrl({ apiKey: envCtrTrKey(), secret: envCtrTrSecret(), userId: req.currentUser.id, transactionId: ledger.uid(), placementId: ctrPlacement });
        if (s.ok) ctrWalls.push({ id: "theoremreach", name: "TheoremReach", icon: "🎯", kind: "external", url: s.url, desc: ctrDesc("TheoremReach"), available: true, state: "ok", enabled: true, ctr: true });
        else ctrUnavailable("theoremreach", "TheoremReach", "🎯", "Configuration CTR_ TheoremReach incomplète : " + (s.error || "clés manquantes"));
      } else {
        ctrUnavailable("theoremreach", "TheoremReach", "🎯", "Configuration CTR_ TheoremReach à renseigner (CTR_THEOREMREACH_API_KEY, CTR_THEOREMREACH_SECRET_KEY, CTR_THEOREMREACH_PLACEMENT_ID).");
      }
      return res.json({ success: true, ctr: true, sharePercent: share, pointsPerDollar: perDollar, walls: ctrWalls });
    }

    const walls = [];
    const stateOf = (p) => (!p || p.enabled === false ? "disabled" : "not_configured");
    const addUnavailable = (id, name, icon, desc, p) => {
      walls.push({ id, name, icon, kind: "none", desc, available: false, state: stateOf(p), enabled: !!(p && p.enabled) });
    };
    const tr = skp.partners.theoremreach;
    let trShown = false;
    if (tr && tr.enabled && theoremreach.status(envSecret(), envKey()) === "ok") {
      const placementId = (tr.config && tr.config.placementId) || DEFAULT_PLACEMENT_ID;
      const s = theoremreach.placementEntryUrl({ apiKey: envKey(), secret: envSecret(), userId: extIdFor(req.currentUser.id), transactionId: ledger.uid(), placementId });
      if (s.ok) { walls.push({ id: "theoremreach", name: "TheoremReach", icon: "🎯", kind: "external", url: s.url, desc: "Mur du placement web — sondages et offres (lien TheoremReach).", available: true, state: "ok", enabled: true }); trShown = true; }
    }
    if (!trShown) addUnavailable("theoremreach", "TheoremReach", "🎯", "Mur du placement web — sondages et offres (lien TheoremReach).", tr);

    const cp = skp.partners.cpx;
    let cpShown = false;
    if (cp && cp.enabled && cpx.status(envCpxSecret(), envCpxKey()) === "ok") {
      const b = cpx.wallUrl({ appId: envCpxAppId(), secret: envCpxSecret(), userId: extIdFor(req.currentUser.id), userName: req.currentUser.name || "", userEmail: req.currentUser.email || "" });
      if (b.ok) { walls.push({ id: "cpx", name: "CPX Research", icon: "📋", kind: "iframe", url: b.url, desc: "Mur complet des sondages CPX en iframe dans l'application.", available: true, state: "ok", enabled: true }); cpShown = true; }
    }
    if (!cpShown) addUnavailable("cpx", "CPX Research", "📋", "Mur complet des sondages CPX en iframe dans l'application.", cp);

    const wn = skp.partners.wannads;
    let wnShown = false;
    if (wn && wn.enabled && wannads.status(envWannadsKey(), envWannadsPostbackSecret()) === "ok") {
      const ow = wannads.wallUrl({ apiKey: envWannadsKey(), userId: extIdFor(req.currentUser.id), type: "offerwall" });
      if (ow.ok) { walls.push({ id: "wannads", name: "Wannads — Offres", icon: "🎁", kind: "iframe", url: ow.url, desc: "Mur d'offres Wannads en iframe dans l'application.", available: true, state: "ok", enabled: true }); wnShown = true; }
    }
    if (!wnShown) addUnavailable("wannads", "Wannads — Offres", "🎁", "Mur d'offres Wannads en iframe dans l'application.", wn);

    const rr = skp.partners.rapidoreach;
    let rrShown = false;
    if (rr && rr.enabled && rapidoreach.status(envRapidoAppId(), envRapidoKey(), envRapidoSecret()) === "ok") {
      const w = rapidoreach.widget({ appId: envRapidoAppId(), userId: extIdFor(req.currentUser.id) });
      if (w.ok) { walls.push({ id: "rapidoreach", name: "RapidoReach", icon: "🛍️", kind: "widget", payload: w, desc: "Rewards Center — sondages et offres (iframe officielle).", available: true, state: "ok", enabled: true }); rrShown = true; }
    }
    if (!rrShown) addUnavailable("rapidoreach", "RapidoReach", "🛍️", "Rewards Center — sondages et offres (iframe officielle).", rr);

    res.json({ success: true, walls });
  });

  // ── Récompenses ──
  app.get("/api/skypointy/rewards", skpAuth, (req, res) => {
    refreshPointsNeeded();
    save();
    res.json({ success: true, rewards: (skp.rewards || []).filter((r) => r.status === "active").map((r) => ({ id: r.id, name: r.name, image: r.image, icon: r.icon, description: r.description, pointsNeeded: r.pointsNeeded, valueCents: r.valueCents, available: r.available !== false, provider: r.provider || "" })) });
  });

  app.post("/api/skypointy/rewards/:id/exchange", skpAuth, async (req, res) => {
    if (!throttle(RATE_LIMIT.exchange, req.currentUser.id, 5, 60000)) return res.status(429).json({ success: false, message: "Trop de demandes" });
    const reward = (skp.rewards || []).find((r) => r.id === req.params.id);
    if (!reward || reward.status !== "active" || reward.available === false) return res.status(404).json({ success: false, message: "Récompense indisponible" });
    const st = ledger.userState(skp, req.currentUser.id, req.currentUser);
    const cfg = cfgMod.getConfig(skp);
    refreshPointsNeeded();
    const cost = reward.pointsNeeded;
    if (st.virtual < cost) return res.status(400).json({ success: false, message: "Solde de points virtuels insuffisant" });

    const debit = ledger.createTransaction(skp, mainDb, {
      userId: req.currentUser.id,
      pointsType: "virtual",
      amount: -cost,
      reason: `Échange récompense — ${reward.name}`,
      source: "reward_exchange",
      partner: "skypointy",
      metadata: { rewardId: reward.id },
    });
    if (!debit.created) return res.status(400).json({ success: false, message: debit.error || "Échange impossible" });

    const request = { id: ledger.uid(), userId: req.currentUser.id, rewardId: reward.id, rewardName: reward.name, rewardIcon: reward.icon || "🎁", pointsCost: cost, status: "pending", createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), meta: {} };
    skp.rewardRequests.push(request);
    st.rewardsRedeemed = (st.rewardsRedeemed || 0) + 1;
    save();
    notify(req.currentUser.id, "reward", "Récompense en traitement", `Votre demande « ${reward.name} » est en attente.`);

    // ── Tremendous : émission automatique d'une carte cadeau ──
    // Récompenses marquées provider:"tremendous" (admin) — la carte est créée
    // immédiatement via l'API v2 et envoyée par email (delivery EMAIL).
    // Sans clé configurée, la demande reste en attente (traitement admin).
    if (reward.provider === "tremendous") {
      if (tremendous.status(envTremendousKey()) === "ok") {
        const tr = await tremendous.createReward({
          apiKey: envTremendousKey(),
          recipientName: req.currentUser.name || req.currentUser.email,
          recipientEmail: req.currentUser.email,
          valueCents: reward.valueCents || 0,
        });
        request.meta.tremendous = tr;
        if (tr.ok) {
          request.status = "delivered";
          request.tremendousOrderId = tr.orderId || null;
          request.updatedAt = new Date().toISOString();
          save();
          notify(req.currentUser.id, "reward", "Récompense envoyée 🎁", `Votre carte cadeau « ${reward.name} » a été envoyée par email.`);
        } else {
          request.meta.error = tr.error;
          request.updatedAt = new Date().toISOString();
          save();
          notify(req.currentUser.id, "reward", "Récompense en attente", `Émission Tremendous en échec (${tr.error}) — un administrateur va traiter votre demande.`);
        }
      } else {
        request.meta.error = "Tremendous non configuré — traitement manuel requis";
        save();
      }
    }

    res.json({ success: true, request });
  });

  app.get("/api/skypointy/reward-requests", skpAuth, (req, res) => {
    const rows = (skp.rewardRequests || []).filter((r) => r.userId === req.currentUser.id).slice().sort((a, b) => (b.createdAt || "").localeCompare(a.createdAt || ""));
    res.json({ success: true, requests: rows });
  });

  // ═══════════════ Récompenses groupées (cagnottes) ═══════════════
  // Mode groupé : plusieurs membres mettent des points en commun pour atteindre
  // le minimum d'une récompense. Le montant de chaque versement est libre — c'est
  // le contributeur qui décide combien il met — mais il est plafonné à ce qu'il
  // reste à financer. Le total des versements est débité au fur et à mesure
  // (escrow), donc jamais deux fois le même point.
  const GROUP_TTL_MS = 30 * 24 * 60 * 60 * 1000; // une cagnotte non aboutie est remboursée après 30 jours

  function groupContribTotal(g) {
    return money.round2((g.contributions || []).reduce((s, c) => s + (Number(c.amount) || 0), 0));
  }

  function groupGoalView(g, userId) {
    const uid = String(userId);
    const contribs = Array.isArray(g.contributions) ? g.contributions : [];
    const raised = groupContribTotal(g);
    const target = money.round2(Number(g.target) || 0);
    const mine = contribs.filter((c) => String(c.userId) === uid);
    return {
      id: g.id,
      rewardId: g.rewardId,
      rewardName: g.rewardName,
      rewardIcon: g.rewardIcon || "🎁",
      target,
      raised,
      remaining: Math.max(0, money.round2(target - raised)),
      percent: target > 0 ? Math.min(100, Math.round((raised / target) * 100)) : 0,
      status: g.status,
      createdAt: g.createdAt,
      deadline: g.deadline,
      completedAt: g.completedAt || null,
      cancelledAt: g.cancelledAt || null,
      createdBy: { id: g.createdBy, name: g.createdByName || "" },
      isCreator: String(g.createdBy) === uid,
      myContribution: money.round2(mine.reduce((s, c) => s + (Number(c.amount) || 0), 0)),
      contributorsCount: new Set(contribs.map((c) => String(c.userId))).size,
      contributors: contribs.map((c) => ({ name: c.name, amount: Number(c.amount) || 0, at: c.at })),
      requestId: g.requestId || null,
    };
  }

  // Rembourse chaque versement (crédit marqué « group_refund » : jamais un gain,
  // donc le niveau de l'utilisateur n'est pas gonflé par un remboursement).
  function refundGroupGoal(g, why) {
    let refundedCount = 0, refundedPoints = 0;
    for (const c of g.contributions || []) {
      const amount = Number(c.amount) || 0;
      if (!(amount > 0)) continue;
      const r = ledger.createTransaction(skp, mainDb, {
        userId: c.userId,
        pointsType: "virtual",
        amount,
        reason: `Remboursement cagnotte — ${g.rewardName}`,
        source: "group_refund",
        partner: "skypointy",
        metadata: { groupGoalId: g.id, why: why || "annulée" },
      });
      if (r.created) {
        refundedCount++;
        refundedPoints = money.round2(refundedPoints + amount);
        notify(c.userId, "reward", "Cagnotte remboursée", `${money.formatPoints(amount)} pts rendus — « ${g.rewardName} » a été ${why || "annulée"}.`);
      }
    }
    g.status = "cancelled";
    g.cancelledAt = new Date().toISOString();
    g.updatedAt = g.cancelledAt;
    g.cancelReason = why || "annulée";
    save();
    return { refundedCount, refundedPoints };
  }

  // Objectif atteint : la récompense est demandée pour le créateur. Aucun débit
  // supplémentaire — les points ont déjà été pris à chaque versement.
  function completeGroupGoal(g) {
    const now = new Date().toISOString();
    const request = {
      id: ledger.uid(),
      userId: g.createdBy,
      rewardId: g.rewardId,
      rewardName: g.rewardName,
      rewardIcon: g.rewardIcon || "🎁",
      pointsCost: money.round2(Number(g.target) || 0),
      status: "pending",
      createdAt: now,
      updatedAt: now,
      meta: { group: true, groupGoalId: g.id, contributors: (g.contributions || []).length },
    };
    skp.rewardRequests.push(request);
    const st = ledger.userState(skp, g.createdBy, (mainDb.users || []).find((u) => u.id === g.createdBy));
    st.rewardsRedeemed = (st.rewardsRedeemed || 0) + 1;
    g.status = "completed";
    g.completedAt = now;
    g.updatedAt = now;
    g.requestId = request.id;
    save();
    notify(g.createdBy, "reward", "Objectif atteint 🎁", `Votre cagnotte « ${g.rewardName} » est complète — la demande de récompense est créée.`);
    const seen = new Set([String(g.createdBy)]);
    for (const c of g.contributions || []) {
      const id = String(c.userId);
      if (seen.has(id)) continue;
      seen.add(id);
      notify(c.userId, "reward", "Objectif atteint 🎉", `La cagnotte « ${g.rewardName} » a atteint son minimum grâce à vous.`);
    }
    return request;
  }

  // Expiration paresseuse : évaluée à chaque lecture, sans tâche de fond.
  function expireGroupGoals() {
    let n = 0;
    for (const g of skp.groupGoals) {
      if (g.status === "open" && g.deadline && Date.parse(g.deadline) < Date.now()) {
        refundGroupGoal(g, "expirée");
        n++;
      }
    }
    return n;
  }

  app.get("/api/skypointy/group-goals", skpAuth, (req, res) => {
    expireGroupGoals();
    refreshPointsNeeded();
    const uid = String(req.currentUser.id);
    const concernsMe = (g) => String(g.createdBy) === uid || (g.contributions || []).some((c) => String(c.userId) === uid);
    const open = skp.groupGoals.filter((g) => g.status === "open")
      .sort((a, b) => (b.createdAt || "").localeCompare(a.createdAt || ""));
    const closed = skp.groupGoals.filter((g) => g.status !== "open" && concernsMe(g))
      .sort((a, b) => (b.updatedAt || "").localeCompare(a.updatedAt || ""))
      .slice(0, 20);
    res.json({ success: true, goals: [...open, ...closed].map((g) => groupGoalView(g, uid)) });
  });

  // Création réservée à l'administration : les membres alimentent les cagnottes
  // ouvertes, mais n'en ouvrent pas (sinon n'importe qui pouvait faire financer
  // une récompense à sa place).
  app.post("/api/skypointy/group-goals", skpAuth, requireAdmin, (req, res) => {
    if (!throttle(RATE_LIMIT.group, req.currentUser.id, 6, 60000)) return res.status(429).json({ success: false, message: "Trop de cagnottes créées — réessayez dans une minute" });
    const reward = (skp.rewards || []).find((r) => r.id === (req.body || {}).rewardId);
    if (!reward || reward.status !== "active" || reward.available === false) return res.status(404).json({ success: false, message: "Récompense indisponible" });
    refreshPointsNeeded();
    const target = money.round2(Number(reward.pointsNeeded) || 0);
    if (!(target > 0)) return res.status(400).json({ success: false, message: "Objectif invalide" });
    const uid = String(req.currentUser.id);
    const existing = skp.groupGoals.find((g) => g.status === "open" && g.rewardId === reward.id && String(g.createdBy) === uid);
    if (existing) return res.status(409).json({ success: false, message: "Vous avez déjà une cagnotte ouverte pour cette récompense", goal: groupGoalView(existing, uid) });
    const now = new Date();
    const g = {
      id: ledger.uid(),
      rewardId: reward.id,
      rewardName: reward.name,
      rewardIcon: reward.icon || "🎁",
      target,
      status: "open",
      createdBy: req.currentUser.id,
      createdByName: req.currentUser.name || req.currentUser.email || "Membre",
      createdAt: now.toISOString(),
      updatedAt: now.toISOString(),
      deadline: new Date(now.getTime() + GROUP_TTL_MS).toISOString(),
      contributions: [],
    };
    skp.groupGoals.push(g);
    save();
    res.json({ success: true, goal: groupGoalView(g, uid) });
  });

  app.post("/api/skypointy/group-goals/:id/contribute", skpAuth, (req, res) => {
    if (!throttle(RATE_LIMIT.group, req.currentUser.id, 30, 60000)) return res.status(429).json({ success: false, message: "Trop de versements — réessayez dans une minute" });
    expireGroupGoals();
    const g = skp.groupGoals.find((x) => x.id === req.params.id);
    if (!g) return res.status(404).json({ success: false, message: "Cagnotte introuvable" });
    if (g.status !== "open") return res.status(400).json({ success: false, message: g.status === "completed" ? "Objectif déjà atteint" : "Cagnotte clôturée" });

    const uid = String(req.currentUser.id);
    const view = groupGoalView(g, uid);
    const amount = money.round2(Number((req.body || {}).amount));
    if (!(amount > 0)) return res.status(400).json({ success: false, message: "Indiquez un nombre de points supérieur à 0" });
    if (amount > view.remaining) return res.status(400).json({ success: false, message: `Il ne reste que ${money.formatPoints(view.remaining)} points à financer` });

    const st = ledger.userState(skp, req.currentUser.id, req.currentUser);
    if (Number(st.virtual) < amount) return res.status(400).json({ success: false, message: "Solde de points virtuels insuffisant" });

    const debit = ledger.createTransaction(skp, mainDb, {
      userId: req.currentUser.id,
      pointsType: "virtual",
      amount: -amount,
      reason: `Versement cagnotte — ${g.rewardName}`,
      source: "group_contribution",
      partner: "skypointy",
      metadata: { groupGoalId: g.id, rewardId: g.rewardId },
    });
    if (!debit.created) return res.status(400).json({ success: false, message: debit.error || "Versement impossible" });

    // Un même membre peut verser plusieurs fois : les versements s'additionnent.
    const existing = g.contributions.find((c) => String(c.userId) === uid);
    if (existing) { existing.amount = money.round2(Number(existing.amount) + amount); existing.at = new Date().toISOString(); }
    else g.contributions.push({ userId: uid, name: req.currentUser.name || req.currentUser.email || "Membre", amount, at: new Date().toISOString() });
    g.updatedAt = new Date().toISOString();
    save();

    let request = null;
    if (money.round2(groupContribTotal(g)) >= money.round2(Number(g.target) || 0)) request = completeGroupGoal(g);
    res.json({ success: true, goal: groupGoalView(g, uid), request });
  });

  app.post("/api/skypointy/group-goals/:id/cancel", skpAuth, (req, res) => {
    const g = skp.groupGoals.find((x) => x.id === req.params.id);
    if (!g) return res.status(404).json({ success: false, message: "Cagnotte introuvable" });
    if (g.status !== "open") return res.status(400).json({ success: false, message: "Cagnotte déjà clôturée" });
    const isAdmin = ADMIN_ROLES.includes(req.currentUser.role || "user");
    if (String(g.createdBy) !== String(req.currentUser.id) && !isAdmin) return res.status(403).json({ success: false, message: "Seul le créateur peut annuler cette cagnotte" });
    const out = refundGroupGoal(g, "annulée");
    res.json({ success: true, ...out, goal: groupGoalView(g, req.currentUser.id) });
  });

  // ── Notifications ──
  app.get("/api/skypointy/notifications", skpAuth, (req, res) => {
    const rows = (skp.notifications || []).filter((n) => n.userId === req.currentUser.id).slice().sort((a, b) => (b.createdAt || "").localeCompare(a.createdAt || ""));
    res.json({ success: true, notifications: rows.slice(0, 100), unread: rows.filter((n) => !n.read).length });
  });
  app.post("/api/skypointy/notifications/read", skpAuth, (req, res) => {
    const ids = req.body.ids || null;
    let n = 0;
    for (const nt of skp.notifications) {
      if (nt.userId === req.currentUser.id && !nt.read && (!ids || ids.includes(nt.id))) { nt.read = true; n++; }
    }
    save();
    res.json({ success: true, marked: n });
  });

  // ── Profil (âge/genre/CP — amélioration conversion TheoremReach) ──
  app.put("/api/skypointy/profile", skpAuth, (req, res) => {
    const st = ledger.userState(skp, req.currentUser.id, req.currentUser);
    const { age, gender, zip } = req.body || {};
    st.profile = Object.assign({}, st.profile || {}, age !== undefined ? { age } : {}, gender !== undefined ? { gender } : {}, zip !== undefined ? { zip } : {});
    save();
    res.json({ success: true, profile: st.profile });
  });

  // ── Achat de points (demande, pas de faux paiement) ──
  app.get("/api/skypointy/packages", skpAuth, (req, res) => {
    const cfg = cfgMod.getConfig(skp);
    res.json({ success: true, packages: cfg.pointsPackages || [] });
  });
  app.post("/api/skypointy/purchase-request", skpAuth, (req, res) => {
    const cfg = cfgMod.getConfig(skp);
    const pack = (cfg.pointsPackages || []).find((p) => Number(p.points) === Number(req.body.points));
    if (!pack) return res.status(400).json({ success: false, message: "Offre inconnue" });
    const req2 = { id: ledger.uid(), userId: req.currentUser.id, points: Number(pack.points), priceCents: money.parseCents(pack.price), status: "pending", createdAt: new Date().toISOString() };
    skp.purchaseRequests.push(req2);
    save();
    res.json({ success: true, request: req2, message: "Demande d'achat enregistrée — paiement à confirmer par l'administration." });
  });

  // ═══════════════ Admin ═══════════════
  // ── Audit automatique des actions admin ──
  // Toute requête MUTANTE sous /api/skypointy/admin est journalisée après
  // réponse : qui, quelle route, quel statut, la durée, l'IP et un résumé du
  // body (champs sensibles masqués). Comme c'est un middleware, aucune route
  // — présente ou future — ne peut être oubliée dans le journal.
  function auditBodySummary(body) {
    if (!body || typeof body !== "object" || Array.isArray(body)) return null;
    const out = {};
    for (const [k, v] of Object.entries(body)) {
      if (/secret|password|token|hash|api_?key|apikey/i.test(k)) { out[k] = "[masqué]"; continue; }
      if (v && typeof v === "object") { out[k] = Array.isArray(v) ? "[" + v.length + " élément(s)]" : "[objet]"; continue; }
      out[k] = typeof v === "string" && v.length > 200 ? v.slice(0, 200) + "…" : v;
    }
    return Object.keys(out).length ? out : null;
  }
  app.use("/api/skypointy/admin", (req, res, next) => {
    if (!["POST", "PUT", "PATCH", "DELETE"].includes(req.method)) return next();
    const startedAt = Date.now();
    res.on("finish", () => {
      try {
        const u = req.currentUser || {};
        skp.securityLog.push({
          ts: new Date().toISOString(),
          event: "admin_action",
          action: req.method + " " + String(req.originalUrl || req.url || "").split("?")[0],
          status: res.statusCode,
          ms: Date.now() - startedAt,
          user_id: u.id || null,
          user_name: u.name || u.email || null,
          ip: requestIp(req),
          body: auditBodySummary(req.body),
        });
        // Rétention : on ne laisse pas le journal grossir sans limite.
        if (skp.securityLog.length > 8000) skp.securityLog = skp.securityLog.slice(-6000);
        save();
      } catch (e) { /* la journalisation ne doit jamais casser une action admin */ }
    });
    next();
  });

  // ── Statistiques par mode : normal vs contributeur (CTR) ──
  // Le ledger distingue les deux modes (métadonnée ctr / préfixe ctr: de
  // l'identifiant externe). Les postbacks CPX et TheoremReach du programme
  // contributeur passent par des comptes partenaires séparés : c'est donc le
  // ledger — et non l'API publisher — qui fait foi pour ce découpage.
  const SURVEY_PARTNERS = ["cpx", "theoremreach", "wannads", "rapidoreach"];
  function surveyModeOf(t) {
    const meta = t.metadata || {};
    const ext = String(t.external_transaction_id || "");
    if (meta.ctr === true || ext.startsWith("ctr:") || String(t.source || "").startsWith("ctr_") || /contributor/i.test(String(t.reason || ""))) return "ctr";
    return "normal";
  }
  // Revenu d'une transaction : montant réel du postback quand il existe,
  // sinon estimation points ÷ part (1 point = 1 centime de revenu à 100 %).
  function modeRevenueCents(t, points, share) {
    const m = t.metadata || {};
    const num = (v) => (v != null && v !== "" && isFinite(parseFloat(v)) ? parseFloat(v) : null);
    if (num(m.amountCents) != null) return { cents: Math.round(num(m.amountCents)), estimated: false };
    if (num(m.currencyCents) != null) return { cents: Math.round(num(m.currencyCents)), estimated: false };
    if (num(m.payout) != null) return { cents: Math.round(num(m.payout) * 100), estimated: false };
    if (num(m.currencyAmt) != null) return { cents: Math.round(num(m.currencyAmt) * 100), estimated: false };
    const s = Number(m.sharePercent) || Number(share) || 45;
    return { cents: Math.round((points * 100) / s), estimated: true };
  }
  function modeBucket() {
    return { transactions: 0, points: 0, members: new Set(), reversals: 0, reversedPoints: 0, revenueCents: 0, estimatedCents: 0, byPartner: {} };
  }
  function finalizeMode(b, sharePercent) {
    const byPartner = {};
    for (const [pid, p] of Object.entries(b.byPartner)) {
      byPartner[pid] = {
        partner: pid,
        transactions: p.transactions,
        points: money.round2(p.points),
        members: p.members.size,
        reversals: p.reversals,
        reversedPoints: money.round2(p.reversedPoints),
        revenueCents: p.revenueCents,
        estimatedCents: p.estimatedCents,
      };
    }
    return {
      transactions: b.transactions,
      points: money.round2(b.points),
      members: b.members.size,
      reversals: b.reversals,
      reversedPoints: money.round2(b.reversedPoints),
      revenueCents: b.revenueCents,
      estimatedCents: b.estimatedCents,
      avgPoints: b.transactions ? money.round2(b.points / b.transactions) : 0,
      sharePercent,
      byPartner,
    };
  }
  function surveyModeStats(start, end) {
    const from = start ? start + "T00:00:00.000Z" : null;
    const to = end ? end + "T23:59:59.999Z" : null;
    const buckets = { normal: modeBucket(), ctr: modeBucket() };
    const cfg = cfgMod.getConfig(skp);
    for (const t of skp.transactions || []) {
      const partner = String(t.partner || "");
      if (!SURVEY_PARTNERS.includes(partner)) continue;
      const at = String(t.created_at || "");
      if (from && at < from) continue;
      if (to && at > to) continue;
      const isCancel = t.source === "cancellation";
      const isCredit = !isCancel && String(t.source || "").endsWith("_reward") && Number(t.amount) > 0;
      if (!isCredit && !isCancel) continue;
      const mode = surveyModeOf(t);
      const bucket = buckets[mode];
      const pb = bucket.byPartner[partner] || (bucket.byPartner[partner] = modeBucket());
      if (isCredit) {
        const pts = Number(t.amount) || 0;
        const share = mode === "ctr" ? Number(cfg.ctrSharePercent) || ctrSharePercent() : (partner === "cpx" ? cpxSharePercent() : Number(cfg.cpxSharePercent) || 45);
        const rev = modeRevenueCents(t, pts, share);
        bucket.transactions++; bucket.points += pts; bucket.members.add(t.user_id);
        pb.transactions++; pb.points += pts; pb.members.add(t.user_id);
        bucket.revenueCents += rev.cents; pb.revenueCents += rev.cents;
        if (rev.estimated) { bucket.estimatedCents += rev.cents; pb.estimatedCents += rev.cents; }
      } else {
        const pts = Math.abs(Number(t.amount) || 0);
        bucket.reversals++; bucket.reversedPoints += pts;
        pb.reversals++; pb.reversedPoints += pts;
      }
    }
    const normal = finalizeMode(buckets.normal, cpxSharePercent());
    const ctr = finalizeMode(buckets.ctr, ctrSharePercent());
    return {
      normal,
      ctr,
      total: {
        transactions: normal.transactions + ctr.transactions,
        points: money.round2(normal.points + ctr.points),
        reversals: normal.reversals + ctr.reversals,
        revenueCents: normal.revenueCents + ctr.revenueCents,
        estimatedCents: normal.estimatedCents + ctr.estimatedCents,
      },
      window: { start: start || null, end: end || null },
    };
  }

  app.get("/api/skypointy/admin/stats", skpAuth, requireAdmin, (req, res) => {
    const users = skp.users || {};
    const active = Object.values(users).filter((u) => u.lastActiveAt && Date.now() - new Date(u.lastActiveAt).getTime() < 30 * 864e5).length;
    const sum = (fn) => (skp.transactions || []).filter(fn).reduce((s, t) => s + t.amount, 0);
    const virtualDistributed = (skp.transactions || []).filter((t) => t.points_type === "virtual" && t.amount > 0).reduce((s, t) => s + t.amount, 0);
    const purchasedTotal = (skp.transactions || []).filter((t) => t.points_type === "purchased" && t.amount > 0).reduce((s, t) => s + t.amount, 0);
    res.json({
      success: true,
      stats: {
        users: Object.keys(users).length,
        activeUsers: active,
        surveysDone: Object.values(users).reduce((s, u) => s + (u.surveysDone || 0), 0),
        virtualDistributed,
        purchasedTotal,
        rewardsRequested: (skp.rewardRequests || []).length,
        rewardsCompleted: (skp.rewardRequests || []).filter((r) => r.status === "completed").length,
        cancellations: (skp.transactions || []).filter((t) => t.source === "cancellation").length,
        theoremreachEvents: (skp.webhookEvents || []).length,
        securityEvents: (skp.securityLog || []).length,
        surveyRuns: (skp.surveyRuns || []).length,
        // Découpage normal / contributeur (ledger complet, depuis le début).
        modes: surveyModeStats(),
      },
    });
  });

  app.get("/api/skypointy/admin/users", skpAuth, requireAdmin, (req, res) => {
    const q = (req.query.q || "").toLowerCase();
    // Les comptes bannis n'existent plus : on n'affiche jamais un statut « banned »
    // (reliquats d'anciennes bases exclus de la liste).
    const rows = Object.values(skp.users || {})
      .filter((u) => u.status !== "banned")
      .filter((u) => !q || (u.name || "").toLowerCase().includes(q) || String(u.userId).includes(q))
      .slice(-200);
    res.json({ success: true, users: rows });
  });

  app.get("/api/skypointy/admin/users/:id", skpAuth, requireAdmin, (req, res) => {
    const st = skp.users[req.params.id];
    if (!st) return res.status(404).json({ success: false, message: "Utilisateur introuvable" });
    const txs = (skp.transactions || []).filter((t) => t.user_id === req.params.id).slice().sort((a, b) => (b.created_at || "").localeCompare(a.created_at || ""));
    const runs = (skp.surveyRuns || []).filter((r) => r.userId === req.params.id).slice(-30);
    res.json({ success: true, user: st, transactions: txs.slice(0, 200), runs });
  });

  // Rotation de l'identifiant partenaire d'un membre (lien de mur compromis) :
  // l'ancien ext_user_id devient révoqué, un nouvel alias est émis.
  app.post("/api/skypointy/admin/extid/rotate", skpAuth, requireAdmin, (req, res) => {
    const uid = String((req.body && req.body.userId) || "");
    if (!uid) return res.status(400).json({ success: false, message: "userId manquant" });
    if (!mainDb.users.some((u) => String(u.id) === uid)) return res.status(404).json({ success: false, message: "Utilisateur introuvable" });
    const out = rotateExtId(uid);
    skp.securityLog.push({ ts: new Date().toISOString(), event: "ext_id_rotated", user_id: uid, by: req.currentUser.id });
    save();
    res.json({ success: true, ...out });
  });

  app.get("/api/skypointy/admin/surveys", skpAuth, requireAdmin, async (req, res) => {
    const out = {};
    for (const id of Object.keys(skp.partners)) out[id] = skp.surveys[id] || [];
    res.json({ success: true, surveys: out });
  });
  app.post("/api/skypointy/admin/partners/:id/sync", skpAuth, requireAdmin, async (req, res) => {
    const userIp = await theoremIp(req);
    logIpAudit(req.currentUser.id, userIp, "admin_sync", { partner: req.params.id });
    const r = await syncSurveys(req.params.id, { userId: req.currentUser.id, ip: userIp });
    res.json({ success: r.ok, count: r.count, error: r.error });
  });
  app.put("/api/skypointy/admin/partners/:id", skpAuth, requireAdmin, (req, res) => {    const p = skp.partners[req.params.id];
    if (!p) return res.status(404).json({ success: false, message: "Partenaire inconnu" });
    if (req.body.enabled !== undefined) p.enabled = !!req.body.enabled;
    if (req.body.demoMode !== undefined) p.demoMode = !!req.body.demoMode;
    if (req.body.offerwallUrl !== undefined) {
      p.config = p.config || {};
      const v = typeof req.body.offerwallUrl === "string" ? req.body.offerwallUrl.trim() : "";
      p.config.offerwallUrl = v && /^https?:\/\//i.test(v) ? v : null;
    }
    if (req.body.placementId !== undefined) {
      p.config = p.config || {};
      const v = typeof req.body.placementId === "string" ? req.body.placementId.trim() : "";
      p.config.placementId = v || null;
    }
    save();
    res.json({ success: true, partner: publicPartner(req.params.id) });
  });

  app.get("/api/skypointy/admin/rewards", skpAuth, requireAdmin, (req, res) => {
    refreshPointsNeeded(); save();
    res.json({ success: true, rewards: skp.rewards || [] });
  });
  // Prix d'une récompense : l'admin saisit SOIT des centimes (valeur réelle),
  // SOIT des points (prix exact, non recalculé). Dans les deux cas l'autre unité
  // est dérivée du taux `rewardPointsRate`, sans arrondi surprise sur le prix saisi.
  function rewardPriceFromBody(b, cfg) {
    const hasPoints = b.pointsNeeded !== undefined && b.pointsNeeded !== null && b.pointsNeeded !== "";
    const hasCents = b.valueCents !== undefined && b.valueCents !== null && b.valueCents !== "";
    if (hasPoints) {
      const points = money.round2(Number(b.pointsNeeded));
      if (!(points > 0)) return { error: "prix en points invalide" };
      const cents = Math.max(1, Math.round(Number(cfgMod.rewardValueOfPoints(cfg, points)) * 100));
      return { pointsNeeded: points, valueCents: cents, pointsPinned: true };
    }
    if (hasCents) {
      const cents = Math.trunc(Number(b.valueCents));
      if (!Number.isFinite(cents) || cents <= 0) return { error: "valeur en centimes invalide" };
      return { pointsNeeded: cfgMod.virtualPointsForReward(cfg, cents), valueCents: cents, pointsPinned: false };
    }
    return { error: "nom et prix requis" };
  }

  app.post("/api/skypointy/admin/rewards", skpAuth, requireAdmin, (req, res) => {
    const b = req.body || {};
    if (!b.name) return res.status(400).json({ success: false, message: "nom requis" });
    const cfg = cfgMod.getConfig(skp);
    const price = rewardPriceFromBody(b, cfg);
    if (price.error) return res.status(400).json({ success: false, message: price.error });
    const r = { id: ledger.uid(), name: b.name, image: b.image || null, icon: b.icon || "🎁", description: b.description || "", valueCents: price.valueCents, pointsNeeded: price.pointsNeeded, pointsPinned: price.pointsPinned, status: "active", available: b.available !== false, createdAt: new Date().toISOString() };
    skp.rewards.push(r);
    save();
    res.json({ success: true, reward: r });
  });
  app.put("/api/skypointy/admin/rewards/:id", skpAuth, requireAdmin, (req, res) => {
    const r = (skp.rewards || []).find((x) => x.id === req.params.id);
    if (!r) return res.status(404).json({ success: false, message: "Récompense inconnue" });
    const b = req.body || {};
    const cfg = cfgMod.getConfig(skp);
    if (b.name) r.name = b.name;
    if (b.description !== undefined) r.description = b.description;
    if (b.icon) r.icon = b.icon;
    if (b.image !== undefined) r.image = b.image;
    if (b.pointsNeeded !== undefined || b.valueCents !== undefined) {
      const price = rewardPriceFromBody(b, cfg);
      if (price.error) return res.status(400).json({ success: false, message: price.error });
      r.valueCents = price.valueCents;
      r.pointsNeeded = price.pointsNeeded;
      r.pointsPinned = price.pointsPinned;
    }
    if (b.status) r.status = b.status;
    if (b.available !== undefined) r.available = !!b.available;
    save();
    res.json({ success: true, reward: r });
  });
  app.delete("/api/skypointy/admin/rewards/:id", skpAuth, requireAdmin, (req, res) => {
    const i = (skp.rewards || []).findIndex((x) => x.id === req.params.id);
    if (i < 0) return res.status(404).json({ success: false, message: "Récompense inconnue" });
    skp.rewards.splice(i, 1);
    save();
    res.json({ success: true });
  });

  // ═══════════════ Missions (prêt pour les partenaires de mission) ═══════════════
  // Une mission = tâche proposée à l'utilisateur, attribuée à un partenaire
  // (partnerId, ex. theoremreach/cpx) ou à Skypointy (null). rewardCents = valeur
  // en centimes ; les points affichés utilisent la conversion de GAIN (100 pts/$).
  function safeMission(m) {
    const partnerId = m.partnerId || null;
    const partner = partnerId && skp.partners[partnerId] ? { id: partnerId, name: skp.partners[partnerId].name, enabled: skp.partners[partnerId].enabled } : null;
    const cfg = cfgMod.getConfig(skp);
    return {
      id: m.id, partnerId, partner,
      title: m.title || "Mission",
      description: m.description || "",
      icon: m.icon || "🎯",
      url: m.url || null,
      rewardCents: Number(m.rewardCents) || 0,
      points: cfgMod.virtualPointsForRevenue(cfg, Number(m.rewardCents) || 0),
      repeatable: !!m.repeatable,
      groupId: m.groupId || null,
      order: Number(m.order) || null,
      status: m.status || "disabled",
      startsAt: m.startsAt || null,
      endsAt: m.endsAt || null,
      createdAt: m.createdAt || null,
    };
  }
  function missionPartnerOk(pid) {
    if (!pid) return true;
    return !!skp.partners[pid];
  }

  // Liste visible par l'utilisateur : missions actives uniquement (avec partenaire).
  app.get("/api/skypointy/missions", skpAuth, (req, res) => {
    const now = Date.now();
    const list = (skp.missions || [])
      .filter((m) => m.status === "active" && (!m.startsAt || new Date(m.startsAt).getTime() <= now) && (!m.endsAt || new Date(m.endsAt).getTime() >= now))
      .map(safeMission);
    res.json({ success: true, missions: list });
  });
  // Démarrage d'une mission : renvoie l'URL d'action (ouverte dans un nouvel onglet).
  app.post("/api/skypointy/missions/:id/start", skpAuth, async (req, res) => {
    if (!throttle(RATE_LIMIT.start, req.currentUser.id, 10, 60000)) return res.status(429).json({ success: false, message: "Trop de demandes" });
    const m = (skp.missions || []).find((x) => x.id === req.params.id);
    const now = Date.now();
    if (!m || m.status !== "active" || (m.startsAt && new Date(m.startsAt).getTime() > now) || (m.endsAt && new Date(m.endsAt).getTime() < now)) {
      return res.status(404).json({ success: false, message: "Mission indisponible" });
    }
    if (!m.url) return res.status(400).json({ success: false, message: "Mission sans action" });
    logIpAudit(req.currentUser.id, await theoremIp(req), "mission_start", { missionId: m.id, partnerId: m.partnerId });
    // Progression des quêtes groupées : on mémorise que l'utilisateur a démarré la quête.
    const allProg = skp.questProgress && typeof skp.questProgress === "object" ? skp.questProgress : (skp.questProgress = {});
    const mine = allProg[req.currentUser.id] || (allProg[req.currentUser.id] = {});
    const cur = mine[m.id] || { starts: 0, firstAt: new Date().toISOString() };
    cur.starts = (Number(cur.starts) || 0) + 1;
    cur.lastAt = new Date().toISOString();
    mine[m.id] = cur;
    save();
    res.json({ success: true, url: m.url });
  });

  // Missions attribuées à un partenaire (utilisé par les pages partenaires).
  app.get("/api/skypointy/partners/:partnerId/missions", skpAuth, (req, res) => {
    const pid = req.params.partnerId;
    if (!skp.partners[pid]) return res.status(404).json({ success: false, message: "Partenaire inconnu" });
    const now = Date.now();
    const list = (skp.missions || [])
      .filter((m) => m.partnerId === pid && m.status === "active" && (!m.startsAt || new Date(m.startsAt).getTime() <= now) && (!m.endsAt || new Date(m.endsAt).getTime() >= now))
      .map(safeMission);
    res.json({ success: true, partnerId: pid, missions: list });
  });

  // ── Admin CRUD ──
  app.get("/api/skypointy/admin/missions", skpAuth, requireAdmin, (req, res) => {
    res.json({ success: true, missions: (skp.missions || []).map(safeMission) });
  });
  app.post("/api/skypointy/admin/missions", skpAuth, requireAdmin, (req, res) => {
    const b = req.body || {};
    if (!b.title || !b.rewardCents) return res.status(400).json({ success: false, message: "titre et valeur (centimes) requis" });
    const partnerId = b.partnerId || null;
    if (!missionPartnerOk(partnerId)) return res.status(400).json({ success: false, message: "Partenaire inconnu" });
    const m = {
      id: ledger.uid(),
      partnerId,
      title: String(b.title).slice(0, 120),
      description: String(b.description || "").slice(0, 500),
      icon: String(b.icon || "🎯").slice(0, 8),
      url: /^https?:\/\//i.test(String(b.url || "")) ? String(b.url) : null,
      rewardCents: Math.trunc(Number(b.rewardCents)),
      repeatable: !!b.repeatable,
      status: b.status === "disabled" ? "disabled" : "active",
      startsAt: b.startsAt || null,
      endsAt: b.endsAt || null,
      createdAt: new Date().toISOString(),
    };
    skp.missions.push(m);
    save();
    res.json({ success: true, mission: safeMission(m) });
  });
  app.put("/api/skypointy/admin/missions/:id", skpAuth, requireAdmin, (req, res) => {
    const m = (skp.missions || []).find((x) => x.id === req.params.id);
    if (!m) return res.status(404).json({ success: false, message: "Mission inconnue" });
    const b = req.body || {};
    if (b.title !== undefined) m.title = String(b.title).slice(0, 120);
    if (b.description !== undefined) m.description = String(b.description || "").slice(0, 500);
    if (b.icon !== undefined) m.icon = String(b.icon || "🎯").slice(0, 8);
    if (b.url !== undefined) m.url = /^https?:\/\//i.test(String(b.url || "")) ? String(b.url) : null;
    if (b.rewardCents !== undefined) m.rewardCents = Math.trunc(Number(b.rewardCents));
    if (b.partnerId !== undefined) { if (!missionPartnerOk(b.partnerId)) return res.status(400).json({ success: false, message: "Partenaire inconnu" }); m.partnerId = b.partnerId || null; }
    if (b.repeatable !== undefined) m.repeatable = !!b.repeatable;
    if (b.status !== undefined) m.status = b.status === "active" ? "active" : "disabled";
    if (b.startsAt !== undefined) m.startsAt = b.startsAt || null;
    if (b.endsAt !== undefined) m.endsAt = b.endsAt || null;
    save();
    res.json({ success: true, mission: safeMission(m) });
  });
  app.delete("/api/skypointy/admin/missions/:id", skpAuth, requireAdmin, (req, res) => {
    const i = (skp.missions || []).findIndex((x) => x.id === req.params.id);
    if (i < 0) return res.status(404).json({ success: false, message: "Mission inconnue" });
    skp.missions.splice(i, 1);
    save();
    res.json({ success: true });
  });

  // ═══════════════ Quêtes groupées (admin) ═══════════════
  // Une « quête groupée » = un lot de quêtes créées d'un coup par un admin : même
  // partenaire, même programmation, même statut. Chaque quête reste une mission
  // classique (créditée par les callbacks) et porte groupId.
  function safeQuestGroup(g) {
    const cfg = cfgMod.getConfig(skp);
    const quests = (skp.missions || []).filter((m) => m.groupId === g.id).map(safeMission);
    const partnerId = g.partnerId || null;
    return {
      id: g.id,
      title: g.title || "Quête groupée",
      description: g.description || "",
      icon: g.icon || "🗺️",
      partnerId,
      partner: partnerId && skp.partners[partnerId] ? { id: partnerId, name: skp.partners[partnerId].name, enabled: skp.partners[partnerId].enabled } : null,
      status: g.status || "disabled",
      startsAt: g.startsAt || null,
      endsAt: g.endsAt || null,
      bonusCents: Number(g.bonusCents) || 0,
      bonusPoints: cfgMod.virtualPointsForRevenue(cfg, Number(g.bonusCents) || 0),
      quests,
      questCount: quests.length,
      totalPoints: money.round2(quests.reduce((s, m) => s + (Number(m.points) || 0), 0)),
      createdAt: g.createdAt || null,
    };
  }
  function questGroupOf(id) {
    return (skp.questGroups || []).find((g) => g.id === id) || null;
  }
  // « Titre | https://url | valeur en centimes » — une quête par ligne.
  function parseQuestLines(raw, defaultCents) {
    return String(raw || "")
      .split("\n")
      .map((l) => l.trim())
      .filter(Boolean)
      .map((line) => {
        const parts = line.split("|").map((s) => s.trim());
        const raw_val = parts[2] && parts[2] !== "" ? Number(String(parts[2]).replace(",", ".")) : NaN;
        return {
          title: String(parts[0] || "").slice(0, 120),
          url: /^https?:\/\//i.test(parts[1] || "") ? parts[1] : null,
          rewardCents: isFinite(raw_val) && raw_val > 0 ? Math.trunc(raw_val) : defaultCents,
        };
      })
      .filter((q) => q.title);
  }
  function questProgressOf(userId) {
    const all = skp.questProgress && typeof skp.questProgress === "object" ? skp.questProgress : {};
    return all[userId] || {};
  }

  // ── Utilisateur : lots de quêtes actifs + progression (quêtes commencées) ──
  app.get("/api/skypointy/quest-groups", skpAuth, (req, res) => {
    const now = Date.now();
    const prog = questProgressOf(req.currentUser.id);
    const groups = (skp.questGroups || [])
      .filter((g) => g.status === "active" && (!g.startsAt || new Date(g.startsAt).getTime() <= now) && (!g.endsAt || new Date(g.endsAt).getTime() >= now))
      .map(safeQuestGroup)
      .map((g) => ({ ...g, quests: g.quests.filter((q) => q.status === "active" && (!q.startsAt || new Date(q.startsAt).getTime() <= now) && (!q.endsAt || new Date(q.endsAt).getTime() >= now)) }))
      .filter((g) => g.quests.length)
      .map((g) => ({ ...g, startedCount: g.quests.filter((q) => prog[q.id]).length }));
    res.json({ success: true, groups });
  });

  // ── Admin : CRUD des lots ──
  app.get("/api/skypointy/admin/quest-groups", skpAuth, requireAdmin, (req, res) => {
    const groups = (skp.questGroups || []).map(safeQuestGroup);
    const ungrouped = (skp.missions || []).filter((m) => !m.groupId).map(safeMission);
    res.json({ success: true, groups, ungrouped });
  });
  app.post("/api/skypointy/admin/quest-groups", skpAuth, requireAdmin, (req, res) => {
    const b = req.body || {};
    const title = String(b.title || "").trim().slice(0, 120);
    if (!title) return res.status(400).json({ success: false, message: "Titre du lot requis" });
    const partnerId = b.partnerId || null;
    if (!missionPartnerOk(partnerId)) return res.status(400).json({ success: false, message: "Partenaire inconnu" });
    const defaultCents = Math.trunc(Number(b.rewardCents));
    const quests = parseQuestLines(b.quests, defaultCents);
    if (!quests.length) return res.status(400).json({ success: false, message: "Ajoutez au moins une quête (une par ligne)" });
    if (quests.some((q) => !(q.rewardCents > 0))) return res.status(400).json({ success: false, message: "Chaque quête doit avoir une valeur > 0 centimes" });
    const now = new Date().toISOString();
    const g = {
      id: ledger.uid(),
      title,
      description: String(b.description || "").slice(0, 500),
      icon: String(b.icon || "🗺️").slice(0, 8),
      partnerId,
      bonusCents: Math.max(0, Math.trunc(Number(b.bonusCents) || 0)),
      status: b.status === "disabled" ? "disabled" : "active",
      startsAt: b.startsAt || null,
      endsAt: b.endsAt || null,
      createdAt: now,
    };
    skp.questGroups.push(g);
    quests.forEach((q, i) => {
      skp.missions.push({
        id: ledger.uid(),
        groupId: g.id,
        order: i + 1,
        partnerId,
        title: q.title,
        description: g.description,
        icon: g.icon,
        url: q.url,
        rewardCents: q.rewardCents,
        repeatable: !!b.repeatable,
        status: g.status,
        startsAt: g.startsAt,
        endsAt: g.endsAt,
        createdAt: now,
      });
    });
    save();
    res.json({ success: true, group: safeQuestGroup(g) });
  });
  app.post("/api/skypointy/admin/quest-groups/:id/quests", skpAuth, requireAdmin, (req, res) => {
    const g = questGroupOf(req.params.id);
    if (!g) return res.status(404).json({ success: false, message: "Lot inconnu" });
    const b = req.body || {};
    const title = String(b.title || "").trim().slice(0, 120);
    if (!title) return res.status(400).json({ success: false, message: "Titre de la quête requis" });
    const rewardCents = Math.trunc(Number(b.rewardCents));
    if (!(rewardCents > 0)) return res.status(400).json({ success: false, message: "Valeur en centimes requise" });
    const count = (skp.missions || []).filter((m) => m.groupId === g.id).length;
    skp.missions.push({
      id: ledger.uid(),
      groupId: g.id,
      order: count + 1,
      partnerId: g.partnerId || null,
      title,
      description: g.description || "",
      icon: g.icon || "🗺️",
      url: /^https?:\/\//i.test(String(b.url || "")) ? String(b.url) : null,
      rewardCents,
      repeatable: !!b.repeatable,
      status: g.status || "active",
      startsAt: g.startsAt || null,
      endsAt: g.endsAt || null,
      createdAt: new Date().toISOString(),
    });
    save();
    res.json({ success: true, group: safeQuestGroup(g) });
  });
  app.put("/api/skypointy/admin/quest-groups/:id", skpAuth, requireAdmin, (req, res) => {
    const g = questGroupOf(req.params.id);
    if (!g) return res.status(404).json({ success: false, message: "Lot inconnu" });
    const b = req.body || {};
    if (b.title !== undefined) g.title = String(b.title).slice(0, 120);
    if (b.description !== undefined) g.description = String(b.description || "").slice(0, 500);
    if (b.icon !== undefined) g.icon = String(b.icon || "🗺️").slice(0, 8);
    if (b.bonusCents !== undefined) g.bonusCents = Math.max(0, Math.trunc(Number(b.bonusCents) || 0));
    if (b.startsAt !== undefined) g.startsAt = b.startsAt || null;
    if (b.endsAt !== undefined) g.endsAt = b.endsAt || null;
    if (b.partnerId !== undefined) {
      if (!missionPartnerOk(b.partnerId)) return res.status(400).json({ success: false, message: "Partenaire inconnu" });
      g.partnerId = b.partnerId || null;
    }
    if (b.status !== undefined) g.status = b.status === "active" ? "active" : "disabled";
    // Les quêtes du lot héritent des réglages communs (sauf leurs titre/url/valeur).
    (skp.missions || []).forEach((m) => {
      if (m.groupId !== g.id) return;
      m.partnerId = g.partnerId || null;
      m.status = g.status;
      m.startsAt = g.startsAt || null;
      m.endsAt = g.endsAt || null;
      m.icon = g.icon;
    });
    save();
    res.json({ success: true, group: safeQuestGroup(g) });
  });
  app.delete("/api/skypointy/admin/quest-groups/:id", skpAuth, requireAdmin, (req, res) => {
    const i = (skp.questGroups || []).findIndex((g) => g.id === req.params.id);
    if (i < 0) return res.status(404).json({ success: false, message: "Lot inconnu" });
    skp.questGroups.splice(i, 1);
    const removed = new Set((skp.missions || []).filter((m) => m.groupId === req.params.id).map((m) => m.id));
    skp.missions = (skp.missions || []).filter((m) => m.groupId !== req.params.id);
    // Progression orpheline : on purge les entrées des quêtes supprimées.
    if (skp.questProgress && typeof skp.questProgress === "object") {
      Object.keys(skp.questProgress).forEach((uid2) => {
        Object.keys(skp.questProgress[uid2] || {}).forEach((mid) => {
          if (removed.has(mid)) delete skp.questProgress[uid2][mid];
        });
      });
    }
    save();
    res.json({ success: true });
  });

  // ═══════════════ Contributeurs / staff bénévole (skypointyctr) ═══════════════
  // Un contributeur = membre de l'équipe (modération, tests, animation de la
  // plateforme). L'admin accepte ou refuse la candidature. La récompense prévue
  // est un partage de 10 % (déjà appliqué par les partenaires) versé en points
  // virtuels : compteurs/statuts prêts (earnedCents, payoutPoints), le crédit
  // sera raccordé aux callbacks de récompense dans un second temps.
  // Part du revenu versée en points, par compte partenaire. Priorité : .env >
  // config en base > défaut du module. Les parts sont des POURCENTAGES (0–100).
  function sharePercentFrom(envKey, cfgKey, fallback) {
    const envV = Number(process.env[envKey] || readEnvFile(envKey));
    if (isFinite(envV) && envV > 0 && envV <= 100) return envV;
    const dbV = Number(cfgMod.getConfig(skp)[cfgKey]);
    return isFinite(dbV) && dbV > 0 && dbV <= 100 ? dbV : fallback;
  }
  function ctrSharePercent() { return sharePercentFrom("CTR_SHARE_PERCENT", "ctrSharePercent", 10); }
  function ctrBonusSharePercent() { return sharePercentFrom("CTR_BONUS_SHARE_PERCENT", "ctrBonusSharePercent", 10); }
  function cpxSharePercent() { return sharePercentFrom("CPX_SHARE_PERCENT", "cpxSharePercent", 45); }
  function cpxBonusSharePercent() { return sharePercentFrom("CPX_BONUS_SHARE_PERCENT", "cpxBonusSharePercent", 15); }
  function ctrCode() {
    const abc = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
    let s = "";
    for (let i = 0; i < 6; i++) s += abc[Math.floor(Math.random() * abc.length)];
    return "CTR-" + s;
  }
  function ctrLog(event, userId, extra) {
    skp.contributorLog.push({ ts: new Date().toISOString(), event, userId, ...(extra || {}) });
    if (skp.contributorLog.length > 2000) skp.contributorLog = skp.contributorLog.slice(-1500);
    save();
  }
  function mainUserOf(userId) {
    return (mainDb && Array.isArray(mainDb.users) ? mainDb.users : []).find((u) => String(u.id) === String(userId)) || null;
  }
  function ctrPublic(rec) {
    if (!rec) return null;
    return {
      userId: rec.userId, name: rec.name || "", status: rec.status || "pending",
      motivation: rec.motivation || "", skills: rec.skills || "", availability: rec.availability || "",
      requestedAt: rec.requestedAt || null, reviewedAt: rec.reviewedAt || null, reviewedBy: rec.reviewedBy || null,
      reviewNote: rec.reviewNote || "", contributorCode: rec.contributorCode || null,
      contributorSince: rec.contributorSince || null,
      earnedCents: Number(rec.earnedCents) || 0, payoutPoints: Number(rec.payoutPoints) || 0,
      sharePercent: ctrSharePercent(),
    };
  }
  // État du mode contributeur d'un utilisateur. Stocké à part des candidatures :
  // l'activer ne crée aucun dossier, le désactiver n'en supprime aucun.
  function ctrMode(uid) {
    const key = String(uid);
    if (!skp.contributorModes || typeof skp.contributorModes !== "object") skp.contributorModes = {};
    const m = skp.contributorModes[key];
    if (!m || !m.active) return { active: false, since: null, changedAt: null };
    return { active: true, since: m.since || null, changedAt: m.changedAt || null };
  }

  // Partenaires du mode contributeur : CPX Research et TheoremReach UNIQUEMENT
  // (les autres murs ne sont pas ouverts aux contributeurs). Chacun utilise ses
  // propres accès CTR_… ; `status` dit si les clés sont présentes.
  function ctrPartnerStatus(id) {
    if (id === "cpx") return cpx.status(envCtrCpxSecret(), envCtrCpxKey());
    if (id === "theoremreach") return theoremreach.status(envCtrTrSecret(), envCtrTrKey());
    return "not_configured";
  }
  function ctrPartnersConfig() {
    const share = ctrSharePercent();
    return [
      { id: "cpx", name: "CPX Research", sharePercent: share, status: ctrPartnerStatus("cpx"),
        keys: ["CTR_CPX_APP_ID", "CTR_CPX_API_KEY", "CTR_CPX_SECRET_KEY"], postbackPath: "/api/skypointy/ctr/cpx/reward" },
      { id: "theoremreach", name: "TheoremReach", sharePercent: share, status: ctrPartnerStatus("theoremreach"),
        keys: ["CTR_THEOREMREACH_API_KEY", "CTR_THEOREMREACH_SECRET_KEY", "CTR_THEOREMREACH_PLACEMENT_ID"], postbackPath: "/api/skypointy/ctr/theoremreach/reward" },
    ];
  }
  // Compteurs du contributeur : revenus générés (centimes entiers) + points versés
  // (2 décimales). Alimentés à chaque récompense CTR créditée, pour les 2 partenaires.
  function ctrRecordEarning(userId, info) {
    const rec = skp.contributors && skp.contributors[String(userId)];
    if (!rec) return null;
    const i = info || {};
    rec.earnedCents = Math.round((Number(rec.earnedCents) || 0) + (Number(i.cents) || 0));
    rec.payoutPoints = money.round2((Number(rec.payoutPoints) || 0) + (Number(i.points) || 0));
    rec.lastEarningAt = new Date().toISOString();
    ctrLog("earning", userId, { partner: i.partner || null, cents: Number(i.cents) || 0, points: Number(i.points) || 0, txId: i.txId || null });
    return rec;
  }
  // État + réglages du programme (utilisateur connecté)
  app.get("/api/skypointy/contributor", skpAuth, (req, res) => {
    const cfg = cfgMod.getConfig(skp);
    const share = ctrSharePercent();
    const envOn = String(process.env.CTR_ENABLED || readEnvFile("CTR_ENABLED") || "yes").toLowerCase() !== "no";
    res.json({
      success: true, enabled: envOn && cfg.ctrEnabled !== false, sharePercent: share,
      // Exemple calculé par le serveur (jamais saisi à la main) : 10 % de 1 $ → 10 pts.
      example: { cents: 100, points: cfgMod.ctrPointsForRevenue(cfg, 100, share), virtualPointsPerDollar: Number(cfg.virtualPointsRate) || 0 },
      partners: ctrPartnersConfig(), contributor: ctrPublic(skp.contributors[req.currentUser.id] || null), mode: ctrMode(req.currentUser.id),
    });
  });
  // Activer / désactiver le mode contributeur (préférence d'affichage du membre).
  app.put("/api/skypointy/contributor/mode", skpAuth, (req, res) => {
    const uid = String(req.currentUser.id);
    const active = (req.body || {}).active;
    if (typeof active !== "boolean") return res.status(400).json({ success: false, message: "active = true | false" });
    if (!skp.contributorModes || typeof skp.contributorModes !== "object") skp.contributorModes = {};
    if (active) {
      const prev = skp.contributorModes[uid];
      skp.contributorModes[uid] = { active: true, since: (prev && prev.since) || new Date().toISOString(), changedAt: new Date().toISOString() };
    } else {
      delete skp.contributorModes[uid];
    }
    ctrLog(active ? "mode_on" : "mode_off", uid, {});
    res.json({ success: true, mode: ctrMode(uid) });
  });
  // Candidature « devenir contributeur »
  app.post("/api/skypointy/contributor/apply", skpAuth, (req, res) => {
    const uid = req.currentUser.id;
    const b = req.body || {};
    const motivation = String(b.motivation || "").trim().slice(0, 1200);
    const skills = String(b.skills || "").trim().slice(0, 600);
    const availability = String(b.availability || "").trim().slice(0, 400);
    if (!motivation) return res.status(400).json({ success: false, message: "Parle-nous de ta motivation (champ requis)" });
    const cur = skp.contributors[uid];
    if (cur && cur.status === "pending") return res.status(400).json({ success: false, message: "Candidature déjà en attente de validation" });
    if (cur && cur.status === "approved") return res.status(400).json({ success: false, message: "Tu es déjà contributeur" });
    const mu = mainUserOf(uid);
    skp.contributors[uid] = {
      userId: uid,
      name: mu ? (mu.name || mu.email || String(uid)) : (req.currentUser.name || req.currentUser.email || String(uid)),
      status: "pending",
      motivation, skills, availability,
      requestedAt: new Date().toISOString(),
      reviewedAt: null, reviewedBy: null, reviewNote: "",
      contributorCode: null, contributorSince: null,
      earnedCents: 0, payoutPoints: 0,
      updatedAt: new Date().toISOString(),
    };
    ctrLog("apply", uid, {});
    save();
    res.json({ success: true, contributor: ctrPublic(skp.contributors[uid]) });
  });
  // Retirer sa propre candidature (tant qu'elle est en attente)
  app.put("/api/skypointy/contributor/cancel", skpAuth, (req, res) => {
    const rec = skp.contributors[req.currentUser.id];
    if (!rec || rec.status !== "pending") return res.status(400).json({ success: false, message: "Aucune candidature en attente" });
    rec.status = "withdrawn";
    rec.updatedAt = new Date().toISOString();
    ctrLog("withdraw", req.currentUser.id, {});
    save();
    res.json({ success: true, contributor: ctrPublic(rec) });
  });

  // ── Admin ──
  app.get("/api/skypointy/admin/contributors", skpAuth, requireAdmin, (req, res) => {
    const q = String(req.query.status || "");
    let list = Object.values(skp.contributors || {});
    if (q) list = list.filter((c) => c.status === q);
    list = list.slice().sort((a, b) => (b.requestedAt || "").localeCompare(a.requestedAt || ""));
    res.json({ success: true, contributors: list.map(ctrPublic), sharePercent: ctrSharePercent() });
  });
  // Décision admin : approved | rejected (+ note facultative)
  app.post("/api/skypointy/admin/contributors/:userId/review", skpAuth, requireAdmin, (req, res) => {
    const rec = skp.contributors[req.params.userId];
    if (!rec) return res.status(404).json({ success: false, message: "Candidature inconnue" });
    const decision = String((req.body || {}).decision || "").toLowerCase();
    if (!["approved", "rejected"].includes(decision)) return res.status(400).json({ success: false, message: "décision = approved | rejected" });
    const note = String((req.body || {}).note || "").trim().slice(0, 600);
    rec.status = decision;
    rec.reviewedAt = new Date().toISOString();
    rec.reviewedBy = req.currentUser.id;
    rec.reviewNote = note || rec.reviewNote || "";
    rec.updatedAt = new Date().toISOString();
    if (decision === "approved") {
      if (!rec.contributorCode) rec.contributorCode = ctrCode();
      rec.contributorSince = rec.contributorSince || new Date().toISOString();
      notify(rec.userId, "contributor", "Bienvenue dans l'équipe ! 🎉", "Ta candidature contributeur a été acceptée. Merci pour ton aide !");
    } else {
      notify(rec.userId, "contributor", "Candidature refusée", note ? "Motif : " + note : "Ta candidature contributeur n'a pas été retenue pour le moment.");
    }
    ctrLog(decision, rec.userId, { note, by: req.currentUser.id });
    save();
    res.json({ success: true, contributor: ctrPublic(rec) });
  });
  // Statistiques admin (totaux + série 14 jours pour le graphique)
  app.get("/api/skypointy/admin/contributors/stats", skpAuth, requireAdmin, (req, res) => {
    const recs = Object.values(skp.contributors || {});
    const count = (st) => recs.filter((c) => c.status === st).length;
    const day = (iso) => (iso ? String(iso).slice(0, 10) : "");
    const days = [];
    for (let i = 13; i >= 0; i--) days.push({ date: new Date(Date.now() - i * 86400000).toISOString().slice(0, 10), applied: 0, approved: 0 });
    for (const c of recs) {
      const a = days.find((x) => x.date === day(c.requestedAt));
      if (a && ["pending", "approved", "rejected", "withdrawn"].includes(c.status)) a.applied++;
      if (c.status === "approved") { const ap = days.find((x) => x.date === day(c.contributorSince)); if (ap) ap.approved++; }
    }
    res.json({ success: true, stats: { total: recs.length, pending: count("pending"), approved: count("approved"), rejected: count("rejected"), withdrawn: count("withdrawn"), sharePercent: ctrSharePercent(), days } });
  });

  // ═══════════════ SkyAds — Annonceurs & Publishers (service séparé, hors Skypointy) ═══════════════
  // Modèle de campagnes réutilisé : l'annonceur escroque son budget en points ACHETÉS
  // (💳 100/$) et paie les répondants en points VIRTUELS (🟢 45/$) — marge plateforme.
  // Le publisher place l'inventaire avec un code unique (auto-partner) et gagne sa part.
  // Routes sous /api/skyads/* (le service Skypointy les expose pour le site principal).
  const sha256 = (s) => crypto.createHash("sha256").update(String(s)).digest("hex");
  function pubCode() {
    const abc = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
    let s = "";
    for (let i = 0; i < 6; i++) s += abc[Math.floor(Math.random() * abc.length)];
    return "PUB-" + s;
  }
  function pubSharePercent() {
    const envV = Number(process.env.CTR_PUB_SHARE_PERCENT || readEnvFile("CTR_PUB_SHARE_PERCENT"));
    if (isFinite(envV) && envV > 0) return envV;
    const cfg = cfgMod.getConfig(skp);
    const dbV = Number(cfg.pubSharePercent);
    return isFinite(dbV) && dbV > 0 ? dbV : 5;
  }
  // Réserve encore engagée = budget − dépensé − déjà remboursé (pause/refus).
  function campaignRemaining(c) {
    return Math.max(0, money.round2(Number(c.budgetPts) - Number(c.spentPts || 0) - Number(c.refundedPts || 0)));
  }
  function campaignActiveNow(c) {
    const now = Date.now();
    return c.status === "active" && (!c.startsAt || new Date(c.startsAt).getTime() <= now) && (!c.endsAt || new Date(c.endsAt).getTime() >= now) && campaignRemaining(c) > 0;
  }
  function safeCampaign(c) {
    if (!c) return null;
    const cfg = cfgMod.getConfig(skp);
    return {
      id: c.id, kind: c.kind === "survey" ? "survey" : "offer", ownerId: c.ownerId,
      title: c.title || "", description: c.description || "", icon: c.icon || (c.kind === "survey" ? "📋" : "🛍️"),
      link: c.link || "", valueCents: Number(c.valueCents) || 0,
      userRewardPts: Number(c.userRewardPts) || cfgMod.virtualPointsForRevenue(cfg, Number(c.valueCents) || 0),
      budgetPts: Number(c.budgetPts) || 0, spentPts: Number(c.spentPts) || 0, refundedPts: Number(c.refundedPts) || 0,
      remainingPts: campaignRemaining(c),
      targetCompletions: Number(c.targetCompletions) || 0, completions: Number(c.completions) || 0,
      status: c.status || "draft", startsAt: c.startsAt || null, endsAt: c.endsAt || null,
      country: c.country || null, createdAt: c.createdAt || null, activatedAt: c.activatedAt || null,
      codeRequired: true, ownerName: c.ownerName || "",
    };
  }
  function publisherPublic(p) {
    if (!p) return null;
    const cfg = cfgMod.getConfig(skp);
    return {
      userId: p.userId, name: p.name || "", site: p.site || "", method: p.method || "",
      status: p.status || "pending", code: p.code || null, cutPercent: Number(p.cutPercent) || pubSharePercent(),
      earnedCents: Number(p.earnedCents) || 0,
      payoutPoints: cfgMod.virtualPointsForRevenue(cfg, Number(p.earnedCents) || 0),
      requestedAt: p.requestedAt || null, reviewedAt: p.reviewedAt || null, reviewNote: p.reviewNote || "",
    };
  }

  // ── Contrôle d'accès par rôle (service séparé) ──
  // Admins = accès total ; sinon le service doit être assigné à l'utilisateur
  // (champ « services », renseigné à l'inscription / acceptation d'une demande).
  const ADS_ADMIN_ROLES = ["superadmin", "builder", "admin"];
  function adsServiceAllowed(serviceKey, userId) {
    const u = (mainDb.users || []).find((x) => x.id === userId);
    if (!u) return false;
    if (ADS_ADMIN_ROLES.includes(u.role)) return true;
    return Array.isArray(u.services) && u.services.includes(serviceKey);
  }
  function requireAdsService(serviceKey) {
    return (req, res, next) => {
      if (!adsServiceAllowed(serviceKey, req.currentUser.id)) {
        return res.status(403).json({ success: false, message: "Accès SkyAds non autorisé — demandez l'activation du service à un administrateur." });
      }
      next();
    };
  }

  // ── Annonceur : mon espace ──
  app.get("/api/skyads", skpAuth, requireAdsService("annonceur"), (req, res) => {
    const mine = (skp.campaigns || []).filter((c) => c.ownerId === req.currentUser.id).sort((a, b) => (b.createdAt || "").localeCompare(a.createdAt || ""));
    res.json({ success: true, campaigns: mine.map(safeCampaign), sharePercent: pubSharePercent() });
  });
  // Création d'une campagne (sondage ou offre) — budget prélevé sur 💳 points achetés
  app.post("/api/skyads/campaigns", skpAuth, requireAdsService("annonceur"), (req, res) => {
    const b = req.body || {};
    const kind = b.kind === "survey" ? "survey" : "offer";
    const title = String(b.title || "").trim().slice(0, 120);
    if (!title) return res.status(400).json({ success: false, message: "Titre requis" });
    const link = String(b.link || "").trim();
    if (!/^https?:\/\//i.test(link)) return res.status(400).json({ success: false, message: "Lien (https://…) requis" });
    const valueCents = Math.trunc(Number(b.valueCents));
    if (!(valueCents >= 25 && valueCents <= 20000)) return res.status(400).json({ success: false, message: "Récompense par complétion entre 0,25 $ et 200 $" });
    const target = Math.trunc(Number(b.targetCompletions));
    if (!(target >= 1 && target <= 10000)) return res.status(400).json({ success: false, message: "Nombre de complétions cible entre 1 et 10 000" });
    const code = String(b.completionCode || "").trim();
    if (code.length < 4 || code.length > 40) return res.status(400).json({ success: false, message: "Code de complétion : 4 à 40 caractères" });
    const cfg = cfgMod.getConfig(skp);
    const costPer = cfgMod.purchasedPointsForCents(cfg, valueCents);   // 💳 coût par complétion (100/$)
    const userReward = cfgMod.virtualPointsForRevenue(cfg, valueCents); // 🟢 gain du répondant (45/$)
    const budget = Math.max(1, money.round2(costPer * target));
    const st = skp.users[req.currentUser.id] || ledger.userState(skp, req.currentUser.id, req.currentUser);
    if (Number(st.purchased) < budget) return res.status(400).json({ success: false, message: "Solde 💳 insuffisant — besoin de " + budget.toLocaleString("fr-FR") + " pts achetés" });
    const id = ledger.uid();
    const escrow = ledger.createTransaction(skp, mainDb, {
      userId: req.currentUser.id, pointsType: "purchased", amount: -budget,
      reason: "Budget campagne — " + title,
      source: "campaign_budget", partner: "skyads",
      externalTransactionId: "campaign_budget:" + id,
      externalOfferId: id,
    });
    if (!escrow.created) return res.status(400).json({ success: false, message: escrow.error || "Prélèvement impossible" });
    const c = {
      id, kind, ownerId: req.currentUser.id,
      ownerName: req.currentUser.name || req.currentUser.email || String(req.currentUser.id),
      title, description: String(b.description || "").trim().slice(0, 800),
      icon: String(b.icon || (kind === "survey" ? "📋" : "🛍️")).slice(0, 8),
      link, valueCents, userRewardPts: userReward, costPerPts: costPer,
      budgetPts: budget, spentPts: 0, targetCompletions: target, completions: 0,
      codeHash: sha256(code.toLowerCase()),
      refundedPts: 0,
      status: "active", startsAt: b.startsAt || null, endsAt: b.endsAt || null,
      country: String(b.country || "").trim().slice(0, 2) || null,
      createdAt: new Date().toISOString(), activatedAt: new Date().toISOString(),
    };
    skp.campaigns.push(c);
    save();
    res.json({ success: true, campaign: safeCampaign(c) });
  });
  // Pause / reprise (propriétaire) — pause = remboursement du reste sur 💳
  app.put("/api/skyads/campaigns/:id", skpAuth, requireAdsService("annonceur"), (req, res) => {
    const c = (skp.campaigns || []).find((x) => x.id === req.params.id);
    if (!c || c.ownerId !== req.currentUser.id) return res.status(404).json({ success: false, message: "Campagne inconnue" });
    const action = String((req.body || {}).action || "");
    if (action === "pause") {
      if (c.status !== "active") return res.status(400).json({ success: false, message: "Campagne non active" });
      const rem = campaignRemaining(c);
      if (rem > 0) {
        ledger.createTransaction(skp, mainDb, {
          userId: c.ownerId, pointsType: "purchased", amount: rem,
          reason: "Remboursement campagne (pause) — " + c.title,
          source: "campaign_refund", partner: "skyads",
          externalTransactionId: "campaign_refund:" + c.id + ":" + Date.now(),
          externalOfferId: c.id,
        });
        c.refundedPts = money.round2(Number(c.refundedPts || 0) + rem);
      }
      c.status = "paused";
      save();
      return res.json({ success: true, campaign: safeCampaign(c) });
    }
    if (action === "resume") {
      if (c.status !== "paused") return res.status(400).json({ success: false, message: "Campagne non en pause" });
      // À reprendre = tout ce qui n'a pas encore été dépensé (budget − dépensé).
      const unspent = Math.max(0, money.round2(Number(c.budgetPts) - Number(c.spentPts || 0)));
      if (unspent <= 0) return res.status(400).json({ success: false, message: "Budget épuisé — crée une nouvelle campagne" });
      const st = skp.users[c.ownerId] || ledger.userState(skp, c.ownerId, null);
      if (Number(st.purchased) < unspent) return res.status(400).json({ success: false, message: "Solde 💳 insuffisant pour reprendre" });
      const esc = ledger.createTransaction(skp, mainDb, {
        userId: c.ownerId, pointsType: "purchased", amount: -unspent,
        reason: "Reprise campagne — " + c.title,
        source: "campaign_budget", partner: "skyads",
        externalTransactionId: "campaign_budget:" + c.id + ":" + Date.now(),
        externalOfferId: c.id,
      });
      if (!esc.created) return res.status(400).json({ success: false, message: esc.error || "Prélèvement impossible" });
      c.refundedPts = 0;
      c.status = "active";
      save();
      return res.json({ success: true, campaign: safeCampaign(c) });
    }
    if (action === "delete") {
      if (!["paused", "completed", "rejected", "draft"].includes(c.status)) return res.status(400).json({ success: false, message: "Mets d'abord la campagne en pause" });
      const rem = campaignRemaining(c);
      if (rem > 0) {
        ledger.createTransaction(skp, mainDb, {
          userId: c.ownerId, pointsType: "purchased", amount: rem,
          reason: "Remboursement campagne (suppression) — " + c.title,
          source: "campaign_refund", partner: "skyads",
          externalTransactionId: "campaign_refund:" + c.id + ":" + Date.now(),
          externalOfferId: c.id,
        });
        c.refundedPts = money.round2(Number(c.refundedPts || 0) + rem);
      }
      c.status = "rejected";
      save();
      return res.json({ success: true, campaign: safeCampaign(c) });
    }
    res.status(400).json({ success: false, message: "action = pause | resume | delete" });
  });

  // ── Répondants : inventaire direct actif (visible sur la page Offres du site principal) ──
  app.get("/api/skyads/direct", skpAuth, (req, res) => {
    const list = (skp.campaigns || [])
      .filter((c) => campaignActiveNow(c) && c.ownerId !== req.currentUser.id)
      .map(safeCampaign)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    res.json({ success: true, campaigns: list });
  });
  // Complétion : l'utilisateur soumet le code reçu chez l'annonceur → crédit 🟢
  app.post("/api/skyads/campaigns/:id/complete", skpAuth, (req, res) => {
    if (!throttle(RATE_LIMIT.start, req.currentUser.id, 15, 60000)) return res.status(429).json({ success: false, message: "Trop de demandes" });
    const c = (skp.campaigns || []).find((x) => x.id === req.params.id);
    if (!c || !campaignActiveNow(c)) return res.status(404).json({ success: false, message: "Campagne indisponible ou terminée" });
    if (campaignRemaining(c) < Number(c.costPerPts || 0)) { c.status = "completed"; save(); return res.status(404).json({ success: false, message: "Budget de la campagne épuisé" }); }
    if (c.ownerId === req.currentUser.id) return res.status(400).json({ success: false, message: "Tu ne peux pas compléter ta propre campagne" });
    const code = String((req.body || {}).code || "").trim().toLowerCase();
    if (!code || sha256(code) !== c.codeHash) return res.status(400).json({ success: false, message: "Code de complétion invalide" });
    const existing = ledger.findByExternal(skp, req.currentUser.id, "campaign:" + c.id, "virtual");
    if (existing) return res.status(409).json({ success: false, message: "Déjà complété — une seule fois par campagne" });
    const paid = ledger.createTransaction(skp, mainDb, {
      userId: req.currentUser.id, pointsType: "virtual", amount: Number(c.userRewardPts) || 0,
      reason: c.title + (c.kind === "survey" ? " (sondage annonceur)" : " (offre annonceur)"),
      source: "campaign_reward", partner: "skyads",
      externalTransactionId: "campaign:" + c.id,
      externalOfferId: c.id,
    });
    if (!paid.created) return res.status(400).json({ success: false, message: paid.error || "Crédit impossible" });
    c.completions = Number(c.completions) + 1;
    c.spentPts = money.round2(Number(c.spentPts || 0) + Number(c.costPerPts || 0));
    if (campaignRemaining(c) <= 0) c.status = "completed";
    // Attribution publisher (auto-partner) : le lien du publisher a référencé cet utilisateur
    const ref = (skp.users[req.currentUser.id] || {}).referral;
    if (ref) {
      const pub = skp.publishers[ref.publisherId];
      if (pub && pub.status === "approved") {
        const cut = Number(pub.cutPercent) || pubSharePercent();
        pub.earnedCents = Number(pub.earnedCents || 0) + Math.max(0, Math.round((Number(c.valueCents) * cut) / 100));
        pub.lastEarningAt = new Date().toISOString();
      }
    }
    save();
    res.json({ success: true, credited: Number(c.userRewardPts), campaignId: c.id });
  });

  // ── Attribution publisher : /annonceur ou /publisher avec ?ref=PUB-XXXXXX ──
  app.post("/api/skyads/attribution", skpAuth, requireAdsService("publisher"), (req, res) => {
    const code = String((req.body || {}).code || "").trim().toUpperCase();
    if (!code) return res.status(400).json({ success: false, message: "code manquant" });
    const pub = Object.values(skp.publishers || {}).find((p) => p.code === code);
    if (!pub || pub.status !== "approved") return res.status(404).json({ success: false, message: "Code publisher inconnu" });
    if (pub.userId === req.currentUser.id) return res.status(400).json({ success: false, message: "Impossible de se référencer soi-même" });
    const st = skp.users[req.currentUser.id] || ledger.userState(skp, req.currentUser.id, req.currentUser);
    st.referral = { publisherId: pub.userId, publisherCode: code, at: new Date().toISOString() };
    save();
    res.json({ success: true });
  });

  // ── Publisher : mon espace (devenir publisher / liens) ──
  app.get("/api/skyads/publisher", skpAuth, requireAdsService("publisher"), (req, res) => {
    res.json({ success: true, sharePercent: pubSharePercent(), publisher: publisherPublic(skp.publishers[req.currentUser.id] || null) });
  });
  app.post("/api/skyads/publisher/apply", skpAuth, requireAdsService("publisher"), (req, res) => {
    const uid = req.currentUser.id;
    const b = req.body || {};
    const site = String(b.site || "").trim().slice(0, 300);
    const method = String(b.method || "").trim().slice(0, 600);
    if (!site) return res.status(400).json({ success: false, message: "Indique ton site / ta communauté (champ requis)" });
    const cur = skp.publishers[uid];
    if (cur && cur.status === "pending") return res.status(400).json({ success: false, message: "Demande déjà en attente" });
    if (cur && cur.status === "approved") return res.status(400).json({ success: false, message: "Tu es déjà publisher" });
    const mu = mainUserOf(uid);
    skp.publishers[uid] = {
      userId: uid,
      name: mu ? (mu.name || mu.email || String(uid)) : (req.currentUser.name || req.currentUser.email || String(uid)),
      site, method, status: "pending",
      code: null, cutPercent: pubSharePercent(),
      earnedCents: 0, lastEarningAt: null,
      requestedAt: new Date().toISOString(), reviewedAt: null, reviewNote: "",
    };
    save();
    res.json({ success: true, publisher: publisherPublic(skp.publishers[uid]) });
  });

  // ── Admin : campagnes ──
  app.get("/api/skyads/admin/campaigns", skpAuth, requireAdmin, (req, res) => {
    const q = String(req.query.status || "");
    let list = (skp.campaigns || []).slice();
    if (q) list = list.filter((c) => c.status === q);
    list.sort((a, b) => (b.createdAt || "").localeCompare(a.createdAt || ""));
    res.json({ success: true, campaigns: list.map(safeCampaign), sharePercent: pubSharePercent() });
  });
  app.put("/api/skyads/admin/campaigns/:id/status", skpAuth, requireAdmin, (req, res) => {
    const c = (skp.campaigns || []).find((x) => x.id === req.params.id);
    if (!c) return res.status(404).json({ success: false, message: "Campagne inconnue" });
    const action = String((req.body || {}).action || "");
    if (action === "rejected" || (action === "paused" && c.status === "active")) {
      const rem = campaignRemaining(c);
      if (rem > 0) {
        ledger.createTransaction(skp, mainDb, {
          userId: c.ownerId, pointsType: "purchased", amount: rem,
          reason: "Remboursement campagne (admin) — " + c.title,
          source: "campaign_refund", partner: "skyads",
          externalTransactionId: "campaign_refund:" + c.id + ":" + Date.now(),
          externalOfferId: c.id,
        });
        c.refundedPts = money.round2(Number(c.refundedPts || 0) + rem);
      }
      c.status = action === "rejected" ? "rejected" : "paused";
      save();
      return res.json({ success: true, campaign: safeCampaign(c) });
    }
    if (action === "active" && c.status === "paused") {
      const unspent = Math.max(0, money.round2(Number(c.budgetPts) - Number(c.spentPts || 0)));
      if (unspent <= 0) return res.status(400).json({ success: false, message: "Budget épuisé" });
      const st = skp.users[c.ownerId] || ledger.userState(skp, c.ownerId, null);
      if (Number(st.purchased) < unspent) return res.status(400).json({ success: false, message: "Solde 💳 du propriétaire insuffisant" });
      const esc = ledger.createTransaction(skp, mainDb, {
        userId: c.ownerId, pointsType: "purchased", amount: -unspent,
        reason: "Reprise campagne — " + c.title,
        source: "campaign_budget", partner: "skyads",
        externalTransactionId: "campaign_budget:" + c.id + ":" + Date.now(),
        externalOfferId: c.id,
      });
      if (!esc.created) return res.status(400).json({ success: false, message: esc.error || "Prélèvement impossible" });
      c.refundedPts = 0;
      c.status = "active";
      save();
      return res.json({ success: true, campaign: safeCampaign(c) });
    }
    res.status(400).json({ success: false, message: "action = active | paused | rejected" });
  });

  // ── Admin : publishers ──
  app.get("/api/skyads/admin/publishers", skpAuth, requireAdmin, (req, res) => {
    const q = String(req.query.status || "");
    let list = Object.values(skp.publishers || {});
    if (q) list = list.filter((p) => p.status === q);
    list.sort((a, b) => (b.requestedAt || "").localeCompare(a.requestedAt || ""));
    res.json({ success: true, publishers: list.map(publisherPublic), sharePercent: pubSharePercent() });
  });
  app.post("/api/skyads/admin/publishers/:userId/review", skpAuth, requireAdmin, (req, res) => {
    const p = skp.publishers[req.params.userId];
    if (!p) return res.status(404).json({ success: false, message: "Demande inconnue" });
    const decision = String((req.body || {}).decision || "").toLowerCase();
    if (!["approved", "rejected"].includes(decision)) return res.status(400).json({ success: false, message: "décision = approved | rejected" });
    const note = String((req.body || {}).note || "").trim().slice(0, 600);
    p.status = decision;
    p.reviewedAt = new Date().toISOString();
    p.reviewNote = note || p.reviewNote || "";
    if (decision === "approved") {
      if (!p.code) p.code = pubCode();
      p.cutPercent = Number(p.cutPercent) || pubSharePercent();
      notify(p.userId, "publisher", "Publisher activé 🌐", "Ton espace publisher est actif — tu peux maintenant placer les sondages et offres Skypointy sur ton site.");
    } else {
      notify(p.userId, "publisher", "Demande publisher refusée", note ? "Motif : " + note : "Ta demande n'a pas été retenue pour le moment.");
    }
    save();
    res.json({ success: true, publisher: publisherPublic(p) });
  });

  app.get("/api/skypointy/admin/reward-requests", skpAuth, requireAdmin, (req, res) => {
    res.json({ success: true, requests: (skp.rewardRequests || []).slice().sort((a, b) => (b.createdAt || "").localeCompare(a.createdAt || "")) });
  });
  app.put("/api/skypointy/admin/reward-requests/:id/status", skpAuth, requireAdmin, (req, res) => {
    const r = (skp.rewardRequests || []).find((x) => x.id === req.params.id);
    if (!r) return res.status(404).json({ success: false, message: "Demande inconnue" });
    const status = req.body.status;
    const valid = ["pending", "processing", "sent", "completed", "refused", "cancelled"];
    if (!valid.includes(status)) return res.status(400).json({ success: false, message: "Statut invalide" });
    // Refus / annulation → remboursement des points (règle 31).
    if ((status === "refused" || status === "cancelled") && r.status !== "refused" && r.status !== "cancelled") {
      ledger.createTransaction(skp, mainDb, {
        userId: r.userId,
        pointsType: "virtual",
        amount: r.pointsCost,
        reason: `Remboursement récompense — ${r.rewardName} (${status})`,
        source: "reward_refund",
        partner: "skypointy",
        metadata: { requestId: r.id },
      });
      notify(r.userId, "reward", "Récompense " + status, `Votre demande « ${r.rewardName} » a été ${status === "refused" ? "refusée" : "annulée"} — points remboursés.`);
    }
    r.status = status;
    r.updatedAt = new Date().toISOString();
    save();
    if (status === "sent") notify(r.userId, "reward", "Récompense envoyée", `Votre récompense « ${r.rewardName} » a été envoyée.`);
    res.json({ success: true, request: r });
  });

  app.get("/api/skypointy/admin/transactions", skpAuth, requireAdmin, (req, res) => {
    let rows = skp.transactions || [];
    const q = (req.query.q || "").toLowerCase();
    if (req.query.partner) rows = rows.filter((t) => t.partner === req.query.partner);
    if (req.query.type === "purchased") rows = rows.filter((t) => t.points_type === "purchased");
    if (req.query.type === "virtual") rows = rows.filter((t) => t.points_type === "virtual");
    if (q) rows = rows.filter((t) => (t.reason + " " + (t.partner || "") + " " + (t.external_transaction_id || "") + " " + (t.user_id || "")).toLowerCase().includes(q));
    rows = rows.slice().sort((a, b) => (b.created_at || "").localeCompare(a.created_at || ""));
    res.json({ success: true, transactions: rows.slice(0, 500) });
  });

  // ═══════════════ CPX Statistics API + journal d'activité (admin) ═══════════════
  // Le panel CPX expose une API de statistiques en lecture seule. Elle est
  // interrogée côté serveur uniquement (clé CPX_STATS_API_KEY jamais envoyée au
  // navigateur) et mise en cache quelques minutes : l'admin voit le revenu réel,
  // les complétions validées par CPX et les remboursements, rapprochés de nos
  // propres crédits (transaction « cpx:<trans_id> »).
  const cpxCache = new Map();
  const CPX_CACHE_MS = 120000;
  function cacheRead(key) {
    const r = cpxCache.get(key);
    if (!r) return null;
    if (Date.now() - r.at > r.ttl) { cpxCache.delete(key); return null; }
    return r.data;
  }
  function cacheWrite(key, data, ttl) {
    if (cpxCache.size > 60) {
      const oldest = [...cpxCache.entries()].sort((a, b) => a[1].at - b[1].at)[0];
      if (oldest) cpxCache.delete(oldest[0]);
    }
    cpxCache.set(key, { at: Date.now(), ttl: ttl || CPX_CACHE_MS, data });
    return data;
  }
  function centsOf(v) {
    const n = parseFloat(v);
    return isFinite(n) ? Math.round(n * 100) : 0;
  }
  function dayStr(v) {
    const s = String(v || "");
    return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : null;
  }
  // Plage par défaut : 30 derniers jours (bornes incluses, dates locales du panel).
  function cpxRangeOf(q) {
    const query = q || {};
    const end = dayStr(query.end) || new Date().toISOString().slice(0, 10);
    const start = dayStr(query.start) || new Date(Date.now() - 29 * 864e5).toISOString().slice(0, 10);
    const groupBy = ["day", "week", "month", "hour"].includes(String(query.group_by)) ? String(query.group_by) : "day";
    const appId = String(query.app_id || "").trim().slice(0, 20);
    const countryCode = String(query.country_code || "").trim().toUpperCase().slice(0, 2);
    return { start, end, groupBy, appId, countryCode };
  }
  function cpxTotals(t) {
    const r = t || {};
    return {
      clicks: Number(r.clicks) || 0,
      activeUsers: Number(r.active_users) || 0,
      completes: Number(r.completes) || 0,
      reversedCompletes: Number(r.reversed_completes) || 0,
      outs: Number(r.outs) || 0,
      surveyRatings: Number(r.survey_ratings) || 0,
      revenueCompletesCents: centsOf(r.revenue_completes),
      revenueReversedCents: centsOf(r.revenue_reversed_completes),
      revenueOutsCents: centsOf(r.revenue_outs),
      revenueRatingsCents: centsOf(r.revenue_survey_ratings),
      revenueTotalCents: centsOf(r.revenue_total),
      conversionRate: Number(r.conversion_rate) || 0,
      reversalRate: Number(r.reversal_rate) || 0,
      ecpcCents: centsOf(r.ecpc),
      ecpuCents: centsOf(r.ecpu),
    };
  }
  // Rapprochement : ce que NOUS avons crédité sur la même période (source de
  // vérité = ledger local, jamais l'API) — points versés, annulations, membres.
  function localCpxSummary(start, end) {
    const from = start + "T00:00:00.000Z";
    const to = end + "T23:59:59.999Z";
    const rows = (skp.transactions || []).filter((t) => t.partner === "cpx" && String(t.created_at || "") >= from && String(t.created_at || "") <= to);
    const credits = rows.filter((t) => t.source === "cpx_reward" && Number(t.amount) > 0);
    const cancels = rows.filter((t) => t.source === "cancellation");
    const sum = (arr) => money.round2(arr.reduce((s, t) => s + Math.abs(Number(t.amount) || 0), 0));
    return {
      transactions: credits.length,
      points: sum(credits),
      reversals: cancels.length,
      reversedPoints: sum(cancels),
      members: new Set(credits.map((t) => t.user_id)).size,
    };
  }
  function cpxLocalTxFor(transId) {
    if (!transId) return null;
    const ids = ["cpx:" + transId, "ctr:cpx:" + transId];
    return (skp.transactions || []).find((t) => ids.includes(String(t.external_transaction_id || ""))) || null;
  }
  function memberFromExt(ext) {
    const raw = String(ext || "");
    if (!raw) return { userId: null, name: "—", extStatus: "missing", extId: "" };
    const r = resolveExtId(raw);
    if (r.status === "revoked") return { userId: null, name: "identifiant révoqué", extStatus: r.status, extId: raw };
    const uid = r.userId || null;
    const u = uid ? (mainDb.users || []).find((x) => String(x.id) === String(uid)) : null;
    return { userId: uid, name: u ? (u.name || u.email || uid) : (uid || raw), extStatus: r.status, extId: raw };
  }
  function cpxKeyMissing(res) {
    return res.status(503).json({
      success: false,
      code: "missing_key",
      message: "Clé Statistics API CPX manquante — ajoute CPX_STATS_API_KEY dans .env puis redémarre le serveur.",
    });
  }

  app.get("/api/skypointy/admin/cpx/stats", skpAuth, requireAdmin, async (req, res) => {
    const key = envCpxStatsKey();
    if (!key) return cpxKeyMissing(res);
    const r = cpxRangeOf(req.query);
    if (r.start > r.end) return res.status(400).json({ success: false, message: "La date de début doit précéder la date de fin" });
    const ck = ["stats", r.start, r.end, r.groupBy, r.appId, r.countryCode].join("|");
    const cached = cacheRead(ck);
    if (cached) return res.json({ success: true, cached: true, ...cached });
    const [t, c] = await Promise.all([
      cpx.statsByTime({ apiKey: key, start: r.start, end: r.end, groupBy: r.groupBy, appId: r.appId, countryCode: r.countryCode }),
      cpx.salesByCountry({ apiKey: key, start: r.start, end: r.end, appId: r.appId, countryCode: r.countryCode }),
    ]);
    if (!t.ok) return res.status(502).json({ success: false, message: t.error || "CPX injoignable" });
    const payload = cacheWrite(ck, {
      publisherId: t.data.publisherId,
      filters: r,
      totals: cpxTotals(t.data.totals),
      rawTotals: t.data.totals || {},
      series: (t.data.series || []).map((x) => ({ date: x.date || null, ...cpxTotals(x) })),
      countries: c.ok ? c.data : [],
      countriesError: c.ok ? null : c.error,
      local: localCpxSummary(r.start, r.end),
      // Découpage des gains sur la MÊME période (ledger) : l'API publisher ne
      // connaît que le compte principal, pas les postbacks du compte CTR.
      modes: surveyModeStats(r.start, r.end),
      fetchedAt: new Date().toISOString(),
    });
    res.json({ success: true, cached: false, ...payload });
  });

  app.get("/api/skypointy/admin/cpx/completes", skpAuth, requireAdmin, async (req, res) => {
    const key = envCpxStatsKey();
    if (!key) return cpxKeyMissing(res);
    const r = cpxRangeOf(req.query);
    if (r.start > r.end) return res.status(400).json({ success: false, message: "La date de début doit précéder la date de fin" });
    const limit = Math.min(500, Math.max(1, Number(req.query.limit) || 200));
    const ck = ["completes", r.start, r.end, r.appId].join("|");
    let rows = cacheRead(ck);
    if (!rows) {
      const out = await cpx.completes({ apiKey: key, start: r.start, end: r.end, appId: r.appId });
      if (!out.ok) return res.status(502).json({ success: false, message: out.error || "CPX injoignable" });
      rows = cacheWrite(ck, out.rows, 60000);
    }
    // Index des crédits CPX par trans_id : un seul passage sur le ledger, même
    // si CPX renvoie des milliers de complétions.
    const localByExt = new Map();
    for (const t of skp.transactions || []) {
      const ext = String(t.external_transaction_id || "");
      if (ext.startsWith("cpx:") || ext.startsWith("ctr:cpx:")) localByExt.set(ext, t);
    }
    let credited = 0, unmatched = 0, revenueCents = 0;
    const enriched = rows.map((x) => {
      const member = memberFromExt(x.extUserId);
      const tx = x.transId ? (localByExt.get("cpx:" + x.transId) || localByExt.get("ctr:cpx:" + x.transId) || null) : null;
      revenueCents += x.revenueCents;
      if (tx) credited++; else unmatched++;
      return {
        ...x,
        member,
        local: tx ? { id: tx.id, points: tx.amount, at: tx.created_at, source: tx.source } : null,
      };
    });
    res.json({
      success: true,
      total: enriched.length,
      shown: Math.min(limit, enriched.length),
      truncated: enriched.length > limit,
      summary: { credited, unmatched, revenueCents },
      rows: enriched.slice(0, limit),
    });
  });

  app.get("/api/skypointy/admin/cpx/outs", skpAuth, requireAdmin, async (req, res) => {
    const key = envCpxStatsKey();
    if (!key) return cpxKeyMissing(res);
    const r = cpxRangeOf(req.query);
    if (r.start > r.end) return res.status(400).json({ success: false, message: "La date de début doit précéder la date de fin" });
    const limit = Math.min(500, Math.max(1, Number(req.query.limit) || 200));
    const ck = ["outs", r.start, r.end, r.appId].join("|");
    let rows = cacheRead(ck);
    if (!rows) {
      const out = await cpx.screenOuts({ apiKey: key, start: r.start, end: r.end, appId: r.appId });
      if (!out.ok) return res.status(502).json({ success: false, message: out.error || "CPX injoignable" });
      rows = cacheWrite(ck, out.rows, 60000);
    }
    const byNotice = {};
    const users = new Set();
    for (const x of rows) {
      const n = x.notice || "inconnu";
      byNotice[n] = (byNotice[n] || 0) + 1;
      if (x.extUserId) users.add(x.extUserId);
    }
    res.json({
      success: true,
      total: rows.length,
      uniqueUsers: users.size,
      byNotice: Object.entries(byNotice).sort((a, b) => b[1] - a[1]).map(([notice, count]) => ({ notice, count })),
      rows: rows.slice(0, limit).map((x) => ({ ...x, member: memberFromExt(x.extUserId) })),
      truncated: rows.length > limit,
    });
  });

  // Vérifie un trans_id CPX puis le compare à notre ledger : l'admin voit en un
  // clic si CPX a bien enregistré la transaction ET si nous l'avons créditée.
  app.get("/api/skypointy/admin/cpx/check", skpAuth, requireAdmin, async (req, res) => {
    const key = envCpxStatsKey();
    if (!key) return cpxKeyMissing(res);
    const id = String(req.query.transaction_id || "").trim();
    if (!id) return res.status(400).json({ success: false, message: "transaction_id requis" });
    const [check] = await Promise.all([cpx.checkTransaction({ apiKey: key, transactionId: id })]);
    const tx = cpxLocalTxFor(id);
    res.json({
      success: true,
      transactionId: id,
      cpx: check.ok ? { ok: true, data: check.data } : { ok: false, error: check.error },
      local: tx
        ? { ok: true, id: tx.id, userId: tx.user_id, points: tx.amount, at: tx.created_at, source: tx.source, status: tx.transaction_status, reason: tx.reason }
        : { ok: false, message: "Aucune transaction locale pour ce trans_id" },
      match: !!(check.ok && tx),
    });
  });

  // ── Journal d'activité : webhooks, sécurité, sessions, contributeurs, ledger ──
  // Une seule vue chronologique, filtrable, avec le détail JSON complet de chaque
  // entrée (paramètres bruts du postback, décision, IP, montants…).
  function logPartnerOf(category, params, fallback) {
    const k = String(category || "").toLowerCase();
    if (k.includes("cpx")) return "cpx";
    if (k.includes("wannads")) return "wannads";
    if (k.includes("theorem")) return "theoremreach";
    if (k.includes("rapido")) return "rapidoreach";
    if (k.includes("tremendous")) return "tremendous";
    const p = params && params.partner;
    return p ? String(p) : (fallback || null);
  }
  function buildLogEntries(opts) {
    const o = opts || {};
    const from = o.from ? o.from + "T00:00:00.000Z" : null;
    const to = o.to ? o.to + "T23:59:59.999Z" : null;
    const noise = o.noise === true;
    const out = [];
    const keep = (ts) => (!from || String(ts || "") >= from) && (!to || String(ts || "") <= to);
    // Nom lisible du membre (jamais l'email seul) : évite de chercher l'ID à la main.
    const nameOf = (uid) => {
      if (!uid) return null;
      const st = skp.users && skp.users[uid];
      if (st && st.name) return st.name;
      const u = (mainDb.users || []).find((x) => String(x.id) === String(uid));
      return u ? (u.name || u.email || null) : null;
    };

    for (const ev of skp.webhookEvents || []) {
      if (!keep(ev.ts)) continue;
      const category = ev.kind || "webhook";
      const p = ev.params || {};
      const partner = logPartnerOf(category, p, ev.partner);
      const userId = p.user_id || p.userId || p.ext_user_id || p.endUserId || p.subid_1 || ev.userId || ev.extId || null;
      const transId = ev.transId || p.trans_id || p.transaction_id || p.tx_id || p.transactionId || null;
      const amountCents = p.amount_usd != null ? centsOf(p.amount_usd) : (p.amount != null ? centsOf(p.amount) : (p.payout != null ? centsOf(p.payout) : null));
      const decision = ev.decision || null;
      const level = decision === "credited" ? "ok" : (decision === "duplicate" || decision === "no_op" ? "warn" : "err");
      out.push({
        ts: ev.ts, kind: "webhook", category, partner, decision, level,
        user: userId ? String(userId) : null, userName: nameOf(userId), transId: transId ? String(transId) : null,
        amountCents, points: null, ip: p._sourceIp || p.ip_click || null,
        summary: (partner ? partner.toUpperCase() : "CALLBACK") + " · " + (decision || "reçu") + (transId ? " · tx " + transId : ""),
        detail: ev,
      });
    }
    for (const ev of skp.securityLog || []) {
      if (!keep(ev.ts)) continue;
      if (!noise && ev.event === "ip_transmitted") continue;
      // Les actions admin ont leur propre catégorie : on lit d'un coup d'œil qui
      // a changé quoi, sans les mélanger aux événements de sécurité membres.
      const isAdminAction = String(ev.event || "").startsWith("admin_");
      const level = isAdminAction
        ? (Number(ev.status) >= 400 ? "err" : "ok")
        : (/revo|refus|bad|fail|erreur|denied/i.test(String(ev.event || "")) ? "err" : "info");
      out.push({
        ts: ev.ts, kind: isAdminAction ? "admin" : "security", category: ev.event || "security",
        partner: logPartnerOf(ev.event, { partner: ev.partner }, ev.partner), decision: ev.event || null, level,
        user: ev.user_id ? String(ev.user_id) : null, userName: ev.user_name || nameOf(ev.user_id), transId: null, amountCents: null, points: null,
        ip: ev.ip || null,
        summary: isAdminAction
          ? "Admin · " + (ev.action || ev.event) + (ev.status ? " · " + ev.status : "") + (ev.ms != null ? " · " + ev.ms + " ms" : "") + (ev.user_name ? " · " + ev.user_name : "")
          : "Sécurité · " + (ev.event || "") + (ev.purpose ? " · " + ev.purpose : "") + (ev.partner ? " · " + ev.partner : ""),
        detail: ev,
      });
    }
    for (const run of skp.surveyRuns || []) {
      if (!keep(run.startedAt || run.endedAt)) continue;
      out.push({
        ts: run.startedAt || run.endedAt, kind: "run", category: "survey_run",
        partner: run.partner || null, decision: run.status || null,
        level: run.status === "completed" ? "ok" : (run.status === "started" ? "warn" : "info"),
        user: run.userId ? String(run.userId) : null, userName: nameOf(run.userId), transId: run.txId || null,
        amountCents: null, points: null, ip: null,
        summary: "Sondage " + (run.partner || "?") + " · " + (run.surveyId || "?") + " · " + (run.status || "?"),
        detail: run,
      });
    }
    for (const ev of skp.contributorLog || []) {
      if (!keep(ev.ts)) continue;
      out.push({
        ts: ev.ts, kind: "ctr", category: ev.event || "contributor",
        partner: ev.partner || "cpx", decision: ev.event || null, level: "info",
        user: ev.userId ? String(ev.userId) : null, userName: nameOf(ev.userId), transId: ev.txId || null,
        amountCents: ev.cents != null ? Number(ev.cents) : null, points: ev.points != null ? Number(ev.points) : null, ip: null,
        summary: "Contributeur · " + (ev.event || "") + (ev.txId ? " · tx " + ev.txId : ""),
        detail: ev,
      });
    }
    for (const tx of skp.transactions || []) {
      if (!keep(tx.created_at)) continue;
      out.push({
        ts: tx.created_at, kind: "tx", category: tx.source || "transaction",
        partner: tx.partner || null, decision: tx.source || null,
        level: Number(tx.amount) >= 0 ? "ok" : "warn",
        user: tx.user_id ? String(tx.user_id) : null, userName: nameOf(tx.user_id),
        transId: tx.external_transaction_id || null,
        amountCents: tx.metadata && tx.metadata.amountCents != null ? Number(tx.metadata.amountCents) : null,
        points: Number(tx.amount) || 0, ip: null,
        summary: (Number(tx.amount) > 0 ? "+" : "") + money.round2(Number(tx.amount) || 0) + " pts · " + (tx.reason || tx.source || "transaction"),
        detail: tx,
      });
    }
    out.sort((a, b) => String(b.ts || "").localeCompare(String(a.ts || "")));
    return out;
  }
  function filteredLogEntries(req) {
    const q = String(req.query.q || "").trim().toLowerCase();
    const kind = String(req.query.kind || "all");
    const partner = String(req.query.partner || "all");
    const from = dayStr(req.query.from);
    const to = dayStr(req.query.to);
    const noise = String(req.query.noise || "") === "1";
    const all = buildLogEntries({ from, to, noise });
    const byPartner = partner === "all" ? all : all.filter((e) => String(e.partner || "") === partner);
    const searched = q ? byPartner.filter((e) => JSON.stringify(e).toLowerCase().includes(q)) : byPartner;
    const counts = {};
    for (const e of searched) counts[e.kind] = (counts[e.kind] || 0) + 1;
    const decisions = {};
    for (const e of searched) if (e.kind === "webhook") decisions[e.decision || "?"] = (decisions[e.decision || "?"] || 0) + 1;
    const list = kind === "all" ? searched : searched.filter((e) => e.kind === kind);
    return { list, counts, decisions, partners: [...new Set(all.map((e) => e.partner).filter(Boolean))].sort() };
  }

  app.get("/api/skypointy/admin/logs", skpAuth, requireAdmin, (req, res) => {
    const limit = Math.min(1000, Math.max(1, Number(req.query.limit) || 200));
    const offset = Math.max(0, Number(req.query.offset) || 0);
    const { list, counts, decisions, partners } = filteredLogEntries(req);
    res.json({
      success: true,
      total: list.length,
      counts,
      decisions,
      partners,
      limit,
      offset,
      entries: list.slice(offset, offset + limit),
    });
  });

  // Export CSV du journal filtré (mêmes filtres que la vue). Le BOM UTF-8 permet
  // à Excel d'ouvrir le fichier avec les bons accents.
  app.get("/api/skypointy/admin/logs/export.csv", skpAuth, requireAdmin, (req, res) => {
    const { list } = filteredLogEntries(req);
    const rows = list.slice(0, 5000);
    const cols = ["ts", "kind", "category", "partner", "decision", "level", "user", "userName", "transId", "amountCents", "points", "ip", "summary", "detail"];
    const cell = (v) => {
      const s = v == null ? "" : (typeof v === "object" ? JSON.stringify(v) : String(v));
      return '"' + s.replace(/"/g, '""').replace(/\r?\n/g, " ") + '"';
    };
    const csv = "\ufeff" + [cols.join(",")].concat(rows.map((e) => cols.map((c) => cell(e[c])).join(","))).join("\r\n");
    const name = "skypointy-journal-" + new Date().toISOString().slice(0, 10) + ".csv";
    res.setHeader("Content-Type", "text/csv; charset=utf-8");
    res.setHeader("Content-Disposition", 'attachment; filename="' + name + '"');
    res.send(csv);
  });

  // Recherche d'utilisateur pour l'ajustement manuel : évite les erreurs d'ID.
  // Recherche par ID, nom ou email — les comptes bannis n'existent plus dans la base.
  // Chemin distinct de /admin/users/:id (sinon « search » serait pris pour un ID).
  app.get("/api/skypointy/admin/user-search", skpAuth, requireAdmin, (req, res) => {
    const q = String(req.query.q || "").trim().toLowerCase();
    if (q.length < 2) return res.json({ success: true, users: [] });
    const rows = (mainDb.users || [])
      .filter((u) => !u.banned)
      .filter((u) => [u.id, u.name, u.email].some((v) => String(v || "").toLowerCase().includes(q)))
      .slice(0, 8)
      .map((u) => {
        const st = skp.users[u.id] || {};
        return {
          id: u.id,
          name: u.name || "",
          email: u.email || "",
          role: u.role || "user",
          purchased: Number(st.purchased) || 0,
          virtual: Number(st.virtual) || 0,
        };
      });
    res.json({ success: true, users: rows });
  });

  app.post("/api/skypointy/admin/adjustments", skpAuth, requireAdmin, (req, res) => {
    const b = req.body || {};
    if (!b.userId || !b.amount) return res.status(400).json({ success: false, message: "userId et montant requis" });
    // L'utilisateur doit exister réellement : plus d'ajustement sur un ID inventé.
    const target = (mainDb.users || []).find((u) => String(u.id) === String(b.userId));
    if (!target) return res.status(404).json({ success: false, message: "Utilisateur introuvable — vérifie l'ID ou utilise la recherche" });
    if (target.banned) return res.status(400).json({ success: false, message: "Ce compte est banni" });
    const r = ledger.adminAdjustment(skp, mainDb, { userId: String(b.userId), pointsType: b.pointsType === "purchased" ? "purchased" : "virtual", amount: b.amount, reason: b.reason, authorId: req.currentUser.id, authorName: req.currentUser.name || req.currentUser.email });
    if (!r.ok) return res.status(400).json({ success: false, message: r.error });
    notify(String(b.userId), "info", "Ajustement de points", `Votre solde a été ajusté (${r.transaction.amount > 0 ? "+" : ""}${r.transaction.amount} points ${b.pointsType === "purchased" ? "achetés" : "virtuels"}).`);
    res.json({ success: true, transaction: r.transaction });
  });

  app.get("/api/skypointy/admin/config", skpAuth, requireAdmin, (req, res) => {
    res.json({ success: true, config: skp.config || {} });
  });
  app.put("/api/skypointy/admin/config", skpAuth, requireAdmin, (req, res) => {
    const b = req.body || {};
    const c = skp.config || {};
    const allowed = ["purchasedPointsRate", "virtualPointsRate", "rewardPointsRate", "cpxSharePercent", "cpxBonusSharePercent", "ctrSharePercent", "ctrBonusSharePercent", "marginPercentage", "commissionPercentage", "roundingRule", "levels", "pointsPackages", "surveyCacheTtlMs"];
    for (const k of allowed) if (b[k] !== undefined) c[k] = b[k];
    if (b.roundingRule !== undefined && !["floor", "ceil", "round"].includes(b.roundingRule)) return res.status(400).json({ success: false, message: "arrondi invalide" });
    skp.config = c;
    refreshPointsNeeded();
    save();
    res.json({ success: true, config: skp.config });
  });

  // ═══════════════ TheoremReach (public, serveur) ═══════════════
  // Callback brut : capture le body si possible, mais conserve le body déjà
  // parsé par les middlewares globaux (express.urlencoded) — le HMAC se
  // vérifie alors sur la reconstruction canonique des paramètres.
  function rawBodyMiddleware(req, res, next) {
    // Si un parser global (express.urlencoded) a déjà consommé le stream,
    // `end` ne se redéclenchera jamais : on passe directement.
    if (req.readableEnded || req.complete) { next(); return; }
    let data = "";
    req.on("data", (chunk) => { data += chunk; });
    req.on("end", () => {
      req.rawBody = data;
      if (!req.body || Object.keys(req.body).length === 0) {
        try { req.body = Object.fromEntries(new URLSearchParams(data)); } catch (e) { req.body = {}; }
      }
      next();
    });
    req.on("error", () => next());
  }

  app.post("/api/skypointy/theoremreach/reward", rawBodyMiddleware, (req, res) => {
    const raw = req.rawBody || "";
    const params = req.body || {};
    const cfg = cfgMod.getConfig(skp);
    const result = theoremreach.processRewardCallback({
      raw, params, secret: envSecret(), apiKey: envKey(), cfg, skp, mainDb, ledger,
      resolveUser: partnerResolveUser,
      notify: (u, t, title, msg) => notify(u, t, title, msg),
    });
    res.status(result.code === "bad_hash" ? 200 : 200).json({ status: "ok", result: result.code });
  });

  // ── Mode contributeur (CTR) : callback TheoremReach du compte dédié ──
  // Même signature HMAC que le callback normal, vérifiée avec CTR_THEOREMREACH_SECRET_KEY.
  app.post("/api/skypointy/ctr/theoremreach/reward", rawBodyMiddleware, (req, res) => {
    // Même garde que côté CPX : pas de signature possible sans le secret CTR.
    if (ctrPartnerStatus("theoremreach") !== "ok") return res.status(503).json({ success: false, message: "Compte CTR TheoremReach non configuré (CTR_THEOREMREACH_API_KEY / CTR_THEOREMREACH_SECRET_KEY)" });
    const raw = req.rawBody || "";
    const params = req.body || {};
    const cfg = cfgMod.getConfig(skp);
    const share = ctrSharePercent();
    const result = theoremreach.processRewardCallback({
      raw, params, secret: envCtrTrSecret(), apiKey: envCtrTrKey(), cfg, skp, mainDb, ledger,
      sharePercent: share,
      notify: (u, t, title, msg) => notify(u, t, title, msg),
    });
    if (result && result.code === "credited" && result.transaction) {
      const t = result.transaction;
      ctrRecordEarning(t.user_id, { cents: Number(t.metadata && t.metadata.currencyCents) || 0, points: t.amount, partner: "theoremreach", txId: t.external_transaction_id });
    }
    if (log) log("skypointy:ctr", `callback TheoremReach contributeur user=${params.user_id || "?"} → ${result.code} (${share} %)`);
    res.status(200).json({ status: "ok", result: result.code });
  });
  // (TheoremReach signe le corps POST brut — même mécanisme que le callback normal ;
  // aucun GET n'est exposé pour ce partenaire.)

  // Webhook / notifications serveur (séparé du reward callback — règle 25).
  app.post("/api/skypointy/theoremreach/event", rawBodyMiddleware, (req, res) => {
    const body = req.body || {};
    skp.webhookEvents.push({ ts: new Date().toISOString(), kind: "server_event", params: body });
    save();
    // Événements de gestion (ban/reconcile) — on journalise ; l'anti-fraude s'appuie dessus.
    if (body.event && /ban|cancel|revers|disqual/i.test(String(body.event))) {
      skp.securityLog.push({ ts: new Date().toISOString(), event: "server_event:" + body.event, user_id: body.user_id || null, tx_id: body.tx_id || body.transaction_id || null });
      save();
    }
    res.status(200).json({ status: "ok" });
  });

  // ── Wannads : postback de récompense (serveur→serveur) ──
  // Doc officielle : HTTP GET ; format GET et POST acceptés (robustesse).
  // Signature MD5 = md5(user_id + transaction_id + reward + SECRET) validée dans
  // partners/wannads.js ; réponse EXACTE attendue par Wannads : « OK » (ou « 1 »)
  // — toujours renvoyée (même si déjà traité ou rejeté : Wannads retente au timeout
  // avec le MÊME transaction_id, et l'idempotence ledger protège le double crédit).
  function handleWannadsPostback(req, res) {
    const params = Object.assign({}, req.query || {}, req.body || {});
    params._sourceIp = requestIp(req);
    const cfg = cfgMod.getConfig(skp);
    if (log) log("skypointy:wannads", `postback reçu (${params.transaction_id || params.transactionId || "?"}) user=${params.user_id || params.userId || "?"}`);
    const result = wannads.processRewardCallback({
      params, cfg, skp, mainDb, ledger,
      secret: envWannadsPostbackSecret(),
      resolveUser: partnerResolveUser,
      notify: (u, t, title, msg) => notify(u, t, title, msg),
    });
    res.status(200).type("text/plain").send("OK");
  }
  app.get("/api/skypointy/wannads/postback", (req, res) => handleWannadsPostback(req, res));
  app.post("/api/skypointy/wannads/postback", (req, res) => handleWannadsPostback(req, res));

  // ── CPX Research : postback de récompense (serveur→serveur) ──
  // URL à renseigner dans le panel CPX → « Postback Settings ». GET et POST acceptés
  // (robustesse). Toujours 200 ; idempotence et reversals gérés dans partners/cpx.js.
  function handleCpxPostback(req, res) {
    const params = Object.assign({}, req.query || {}, req.body || {});
    params._sourceIp = requestIp(req);
    const cfg = cfgMod.getConfig(skp);
    // Alias ↔ compte : un postback avec l'alias courant est crédité au bon membre ;
    // un identifiant révoqué (lien distribué avant rotation) est refusé et tracé.
    const rawExt = params.user_id || params.ext_user_id || params.subid_1 || params.subid || "";
    const resolved = resolveExtId(rawExt);
    if (resolved.status === "revoked") {
      skp.webhookEvents.push({ ts: new Date().toISOString(), kind: "cpx_callback", params: { ...params }, decision: "revoked_ext_id", extId: String(rawExt) });
      if (skp.webhookEvents.length > 500) skp.webhookEvents = skp.webhookEvents.slice(-500);
      skp.securityLog.push({ ts: new Date().toISOString(), event: "revoked_ext_id", ext_id: String(rawExt), trans_id: params.trans_id || params.transaction_id || null, ip_click: params.ip_click || null });
      save();
      if (log) log("skypointy:cpx", "postback refusé — identifiant révoqué " + String(rawExt));
      return res.status(200).json({ status: "ok", result: "revoked_ext_id" });
    }
    if (resolved.status === "alias") {
      params.user_id = resolved.userId;
      params.ext_user_id = resolved.userId;
      params.subid_1 = resolved.userId;
    }
    // Mode normal : 45 % du revenu (source de vente standard) et 15 % pour les
    // bonus, sur la base 1 $ = 100 pts. Le montant traité est TOUJOURS amount_usd
    // du postback : le Currency Factor du panel CPX sert à son affichage, pas à
    // notre crédit — aucune seconde conversion ici.
    const result = cpx.processRewardCallback({
      params, cfg, skp, mainDb, ledger,
      secret: envCpxSecret(),
      sharePercent: cpxSharePercent(),
      bonusSharePercent: cpxBonusSharePercent(),
      ctr: false,
      notify: (u, t, title, msg) => notify(u, t, title, msg),
    });
    res.status(200).json({ status: "ok", result: result.code });
  }
  app.get("/api/skypointy/cpx/reward", (req, res) => handleCpxPostback(req, res));
  app.post("/api/skypointy/cpx/reward", (req, res) => handleCpxPostback(req, res));

  // ── Mode contributeur (CTR) : postbacks des comptes partenaires dédiés ──
  // À renseigner dans le panel du compte CTR (CPX : « Postback Settings ») :
  //   CPX Research   → /api/skypointy/ctr/cpx/reward
  //   TheoremReach   → /api/skypointy/ctr/theoremreach/reward
  // Le hash est vérifié avec la clé CTR_… correspondante ; le crédit vaut la part
  // du contributeur (10 % par défaut), au centième de point près (1 $ → 10 pts).
  function handleCtrCpxPostback(req, res) {
    // Sans clé CTR, le hash ne pourrait pas être vérifié : on refuse au lieu de
    // créditer une requête non authentifiée.
    if (ctrPartnerStatus("cpx") !== "ok") return res.status(503).json({ success: false, message: "Compte CTR CPX non configuré (CTR_CPX_APP_ID / CTR_CPX_API_KEY / CTR_CPX_SECRET_KEY)" });
    const params = Object.assign({}, req.query || {}, req.body || {});
    params._sourceIp = requestIp(req);
    const cfg = cfgMod.getConfig(skp);
    const share = ctrSharePercent();
    const bonusShare = ctrBonusSharePercent();
    const result = cpx.processRewardCallback({
      params, cfg, skp, mainDb, ledger,
      secret: envCtrCpxSecret(),
      sharePercent: share,
      bonusSharePercent: bonusShare,
      ctr: true,
      notify: (u, t, title, msg) => notify(u, t, title, msg),
    });
    if (result && result.code === "credited" && result.transaction) {
      const t = result.transaction;
      ctrRecordEarning(t.user_id, { cents: Number(t.metadata && t.metadata.amountCents) || 0, points: t.amount, partner: "cpx", txId: t.external_transaction_id });
    }
    if (log) log("skypointy:ctr", `postback CPX contributeur user=${params.user_id || params.ext_user_id || "?"} → ${result.code} (${share} % / bonus ${bonusShare} %)`);
    res.status(200).json({ status: "ok", result: result.code });
  }
  app.get("/api/skypointy/ctr/cpx/reward", (req, res) => handleCtrCpxPostback(req, res));
  app.post("/api/skypointy/ctr/cpx/reward", (req, res) => handleCtrCpxPostback(req, res));

  // ── RapidoReach : callback S2S (serveur→serveur, GET) ──
  // Doc officielle : « Respond with a 1 if callback received & processed correctly and
  // 0 if you require us to repeat the callback (can be repeated three more times). »
  // Signature txnHash/offerHash vérifiée dans partners/rapidoreach.js ; IP whitelist :
  // 161.97.78.55, 173.212.227.149, 75.119.139.250, 75.119.139.251.
  function handleRapidoReachCallback(req, res) {
    const params = Object.assign({}, req.query || {}, req.body || {});
    params._sourceIp = requestIp(req);
    const cfg = cfgMod.getConfig(skp);
    if (log) log("skypointy:rapidoreach", `callback reçu tx=${params.transactionId || "?"} user=${params.endUserId || params.userId || "?"} cmd=${params.cmd || params.status || "?"}`);
    const result = rapidoreach.processRewardCallback({
      params, cfg, skp, mainDb, ledger,
      appKey: envRapidoKey(), appSecret: envRapidoSecret(),
      resolveUser: partnerResolveUser,
      notify: (u, t, title, msg) => notify(u, t, title, msg),
    });
    res.status(200).type("text/plain").send(result.respond === "0" ? "0" : "1");
  }
  app.get("/api/skypointy/rapidoreach/reward", (req, res) => handleRapidoReachCallback(req, res));
  app.post("/api/skypointy/rapidoreach/reward", (req, res) => handleRapidoReachCallback(req, res));

  // Pages de redirection TheoremReach (règle 20/21) — jamais de crédit ici.
  const REDIRECT_KINDS = {
    default: { icon: "🧭", title: "Session terminée", text: "Merci d'avoir participé. Aucune récompense n'a été générée." },
    success: { icon: "🎉", title: "Sondage terminé !", text: "Vos points virtuels seront crédités après validation par le partenaire." },
    partial: { icon: "🟡", title: "Récompense partielle", text: "Vous avez reçu une récompense partielle pour ce sondage." },
    disqualified: { icon: "🚫", title: "Disqualifié", text: "Vous n'êtes pas éligible pour ce sondage. Essayez-en un autre !" },
    "quota-full": { icon: "📦", title: "Quota complet", text: "Ce sondage n'accepte plus de participants pour le moment." },
    security: { icon: "🛡️", title: "Termination de sécurité", text: "La session a été terminée pour des raisons de sécurité." },
  };
  const escHtml = (s) => String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  for (const kind of Object.keys(REDIRECT_KINDS)) {
    app.get("/skypointy/theoremreach/" + kind, async (req, res) => {
      const k = REDIRECT_KINDS[kind];
      const q = req.query || {};
      // Paramètres automatiques TheoremReach (règle 22) — affichage adapté,
      // codes pays numériques traduits via la liste officielle (1 → United States, 77 → France).
      const cmap = await countryList().catch(() => null);
      const bits = [];
      if (q.term_reason) bits.push({ l: "Motif", v: q.term_reason });
      if (q.term_reason_code) bits.push({ l: "Code", v: q.term_reason_code });
      if (q.ban_reason) bits.push({ l: "Bannissement", v: q.ban_reason });
      if (q.partial_reward === "true") bits.push({ l: "Récompense partielle", v: "oui" });
      if (q.user_country) bits.push({ l: "Pays", v: countryLabel(q.user_country, cmap) });
      if (q.ip_country) bits.push({ l: "Pays IP", v: countryLabel(q.ip_country, cmap) });
      let payloadNote = "";
      if (q.encrypted_payload) {
        // Donnée complémentaire décryptée côté serveur (règle 24) — jamais la clé.
        const dec = theoremreach.decryptPayload(String(q.encrypted_payload), envSecret());
        if (dec.ok) payloadNote = `<div class="pay">✅ Payload chiffré vérifié (${escHtml(JSON.stringify(dec.data).slice(0, 120))}…)</div>`;
        else payloadNote = `<div class="pay warn">Payload chiffré non décodable</div>`;
      }
      const rows = bits.map((b) => `<div class="row"><span>${escHtml(b.l)}</span><b>${escHtml(b.v)}</b></div>`).join("");
      const html = `<!doctype html><html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="icon" type="image/png" sizes="48x48" href="/skypointy/favicon-48.png"><link rel="icon" type="image/png" sizes="192x192" href="/skypointy/favicon-192.png"><title>Skypointy — ${k.title}</title>
      <style>body{font-family:Inter,system-ui,sans-serif;background:#0b101d;color:#e2e8f0;display:flex;align-items:center;justify-content:center;min-height:100vh;margin:0}.card{background:#0f172a;border:1px solid rgba(99,102,241,.25);border-radius:18px;padding:2.2rem 2.6rem;max-width:460px;width:90%;text-align:center;box-shadow:0 18px 60px rgba(0,0,0,.45)}.ic{font-size:3rem;margin-bottom:.6rem}h1{font-size:1.25rem;margin:0 0 .5rem;color:#f1f5f9}p{color:#94a3b8;font-size:.88rem;line-height:1.5;margin:0 0 1.2rem}a{display:inline-block;background:linear-gradient(135deg,#6366f1,#8b5cf6);color:#fff;text-decoration:none;padding:.6rem 1.3rem;border-radius:10px;font-weight:700;font-size:.85rem}.det{text-align:left;background:rgba(148,163,184,.06);border:1px solid rgba(148,163,184,.15);border-radius:10px;padding:.7rem .9rem;margin-bottom:1.1rem;font-size:.78rem}.det .row{display:flex;justify-content:space-between;gap:1rem;padding:.22rem 0;color:#94a3b8}.det .row b{color:#e2e8f0}.pay{margin:.6rem 0 1rem;padding:.5rem .7rem;border-radius:8px;background:rgba(76,209,55,.08);border:1px solid rgba(76,209,55,.3);color:#6ee7a0;font-size:.72rem}.pay.warn{background:rgba(245,158,11,.08);border-color:rgba(245,158,11,.3);color:#fbbf24}</style></head>
      <body><div class="card"><div class="ic">${k.icon}</div><h1>${k.title}</h1><p>${k.text}</p>${payloadNote}${rows ? `<div class="det">${rows}</div>` : ""}<a href="/skypointy">Retour à Skypointy</a></div></body></html>`;
      res.send(html);
    });
  }

  // Santé du partenaire (public, sans secret).
  app.get("/api/skypointy/theoremreach/health", (req, res) => {
    res.json({ success: true, status: theoremreach.status(envSecret(), envKey()), appId: envAppId() || null, configured: !!(envSecret() && envKey()) });
  });

  // ══════════════════════════════════════════════════════
  //  OAuth SKYPOINTY — paiement en points depuis un service tiers (ex. Tournely)
  //  Flux « à la Twitch/YouTube » : le service tiers (Tournely) dépose une demande
  //  signée (ordre + montant en points) dans le pont partagé ; l'utilisateur,
  //  connecté au site (même session), autorise sur /skypointy/oauth.html ; Skypointy
  //  délivre un code à usage unique ; le service tiers le consomme pour débiter.
  //  Aucun secret n'est transmis : le montant est fixé par le pont (serveur), jamais
  //  par l'URL, et le débit passe par le ledger (idempotent par ID externe).
  // ══════════════════════════════════════════════════════
  const oauthBridge = deps && deps.skypOAuthBridge;
  const OAUTH_CODE_TTL = 10 * 60 * 1000; // code d'autorisation valable 10 min
  const OAUTH_MAX_CODES = 500;

  // Infos d'une demande d'autorisation (pour la page de consentement).
  // Public : ne renvoie que ce qui est nécessaire à l'affichage, aucun secret.
  app.get("/api/skypointy/oauth/info", (req, res) => {
    if (!oauthBridge) return res.status(503).json({ success: false, message: "Pont Skypointy↔services indisponible" });
    const reqId = String((req.query && req.query.request) || "");
    const r = oauthBridge.requests.get(reqId);
    if (!r) return res.status(404).json({ success: false, message: "Demande d'autorisation inconnue ou expirée." });
    if (Date.now() > (r.expiresAt || 0)) {
      oauthBridge.requests.delete(reqId);
      return res.status(410).json({ success: false, message: "Demande d'autorisation expirée." });
    }
    res.json({
      success: true,
      app: r.app || "Service tiers",
      orderId: r.orderId,
      plan: r.plan || "",
      planLabel: r.planLabel || "",
      points: r.points,
      scopes: ["user_id", "nom", "email", "solde de points"],
    });
  });

  // Autoriser une demande : vérifie session + solde, crée un code à usage unique.
  app.post("/api/skypointy/oauth/authorize", skpAuth, (req, res) => {
    if (!oauthBridge) return res.status(503).json({ success: false, message: "Pont Skypointy↔services indisponible" });
    const reqId = String((req.body && req.body.request) || "");
    const r = oauthBridge.requests.get(reqId);
    if (!r) return res.status(404).json({ success: false, message: "Demande d'autorisation inconnue ou expirée." });
    if (Date.now() > (r.expiresAt || 0)) {
      oauthBridge.requests.delete(reqId);
      return res.status(410).json({ success: false, message: "Demande d'autorisation expirée." });
    }
    const st = ledger.userState(skp, req.currentUser.id, req.currentUser);
    if ((Number(st.virtual) || 0) < Number(r.points || 0))
      return res.status(402).json({ success: false, message: "Solde de points insuffisant.", balance: Number(st.virtual) || 0, pointsNeeded: Number(r.points) });
    const code = ledger.uid();
    oauthBridge.codes.set(code, {
      userId: req.currentUser.id,
      orderId: r.orderId,
      points: Number(r.points) || 0,
      app: r.app || "service",
      plan: r.plan || "",
      expiresAt: Date.now() + OAUTH_CODE_TTL,
      createdAt: Date.now(),
    });
    if (oauthBridge.codes.size > OAUTH_MAX_CODES) {
      // Élagage FIFO des codes expirés puis les plus anciens
      const now = Date.now();
      for (const [k, v] of oauthBridge.codes) if (v.expiresAt < now) oauthBridge.codes.delete(k);
      let excess = oauthBridge.codes.size - OAUTH_MAX_CODES;
      for (const [k] of oauthBridge.codes) { if (excess <= 0) break; oauthBridge.codes.delete(k); excess--; }
    }
    oauthBridge.requests.delete(reqId); // une seule utilisation
    log && log("skypointy:oauth", `Autorisation ${r.app} ordre ${r.orderId} ${r.points} pts (${req.currentUser.id})`);
    res.json({ success: true, code, redirectUrl: r.redirectUrl || null });
  });

  // Consommer un code : débite les points via le ledger (idempotent).
  // Appelé par le service tiers (ex. Tournely) avec le code obtenu.
  app.post("/api/skypointy/oauth/consume", (req, res) => {
    if (!oauthBridge) return res.status(503).json({ success: false, message: "Pont Skypointy↔services indisponible" });
    const code = String((req.body && req.body.code) || "");
    const entry = oauthBridge.codes.get(code);
    if (!entry) return res.status(404).json({ success: false, message: "Code invalide ou déjà utilisé." });
    if (Date.now() > entry.expiresAt) {
      oauthBridge.codes.delete(code);
      return res.status(410).json({ success: false, message: "Code expiré." });
    }
    oauthBridge.codes.delete(code); // à usage unique
    const mainUser = mainDb.users.find((u) => u.id === entry.userId);
    const tx = ledger.createTransaction(skp, mainDb, {
      userId: entry.userId,
      pointsType: "virtual",
      amount: -Number(entry.points) || 0,
      reason: `Paiement ${entry.app} — commande ${entry.orderId}`,
      source: "oauth",
      partner: entry.app,
      externalTransactionId: "skypointy-oauth-" + entry.orderId,
      externalOfferId: entry.orderId,
      metadata: { plan: entry.plan, oauthApp: entry.app },
    });
    if (!tx.created) {
      if (tx.duplicate) return res.status(409).json({ success: false, message: "Déjà payé (idempotent).", duplicate: true });
      return res.status(402).json({ success: false, message: tx.error || "Débit refusé." });
    }
    log && log("skypointy:oauth", `Débit ${entry.points} pts — ordre ${entry.orderId} (${entry.app}) pour ${entry.userId}`);
    res.json({
      success: true,
      userId: entry.userId,
      orderId: entry.orderId,
      points: entry.points,
      transactionId: tx.transaction.id,
      balance: Number(ledger.userState(skp, entry.userId, mainUser).virtual) || 0,
    });
  });

  // Remboursement d'un paiement OAuth (annulation d'achat par un admin du service tiers).
  // Exposé sur le PONT partagé (jamais en route HTTP publique) : le service tiers
  // (Tournely) l'appelle avec un code à usage unique… non — l'appel vient du serveur
  // Tournely directement via le pont, autorisé par l'admin Tournely. Crédit idempotent
  // par ID externe (une seule fois par commande).
  if (oauthBridge) {
    oauthBridge.refund = (payload) => {
      const { orderId, userId, points, app } = payload || {};
      if (!orderId || !userId) return { ok: false, error: "orderId et userId requis" };
      const amount = Number(points) || 0;
      if (amount <= 0) return { ok: false, error: "montant invalide" };
      const mainUser = mainDb.users.find((u) => u.id === userId);
      const tx = ledger.createTransaction(skp, mainDb, {
        userId,
        pointsType: "virtual",
        amount,
        reason: `Remboursement ${app || "service"} — commande ${orderId}`,
        source: "oauth_refund",
        partner: app || "service",
        externalTransactionId: "skypointy-oauth-refund-" + orderId,
        externalOfferId: orderId,
        metadata: { refund: true, oauthApp: app || "service" },
      });
      if (!tx.created) {
        if (tx.duplicate) return { ok: false, duplicate: true, error: "Déjà remboursé (idempotent)." };
        return { ok: false, error: tx.error || "Remboursement refusé." };
      }
      log && log("skypointy:oauth", `Remboursement +${amount} pts — ordre ${orderId} (${app || "service"}) pour ${userId}`);
      return { ok: true, transactionId: tx.transaction.id, balance: Number(ledger.userState(skp, userId, mainUser).virtual) || 0 };
    };
  }

  // Frontend statique (après les routes TheoremReach pour ne pas les masquer).
  app.use("/skypointy", express.static(PAGE_DIR));
  app.get("/skypointy", (req, res) => res.sendFile(path.join(PAGE_DIR, "index.html")));

  // Widget compteur pour le site principal.
  app.use("/skypointy/widget.js", (req, res) => res.sendFile(path.join(PAGE_DIR, "widget.js")));

  if (log) log("skypointy:init", "module Skypointy initialisé");
  return { skp, save, syncSurveys, purgeUser, purgeLegacyBanned, ensureExtIdSnapshot };
}

// Lecture directe de ./.env (repli si dotenv indisponible) — jamais de valeur affichée.
function readEnvFile(key) {
  try {
    const s = require("fs").readFileSync(path.join(process.cwd(), ".env"), "utf8");
    const m = s.match(new RegExp("^" + key + "=(.*)$", "m"));
    return m ? m[1].trim() : "";
  } catch (e) { return ""; }
}

function loadDb() {
  const fs = require("fs");
  try {
    const raw = fs.readFileSync(DB_PATH, "utf8");
    const db = JSON.parse(raw);
    db.users = db.users || {};
    db.transactions = db.transactions || [];
    db.rewards = db.rewards || [];
    db.rewardRequests = db.rewardRequests || [];
    db.notifications = db.notifications || [];
    db.surveyRuns = db.surveyRuns || [];
    db.surveys = db.surveys || {};
    db.purchaseRequests = db.purchaseRequests || [];
    db.partners = db.partners || {};
    db.config = db.config || {};
    db.webhookEvents = db.webhookEvents || [];
    db.securityLog = db.securityLog || [];
    db.contributors = db.contributors || {};   // programme contributeur (skypointyctr)
    db.contributorLog = db.contributorLog || [];
    db.campaigns = db.campaigns || [];          // SkyAds : campagnes annonceurs (sondages & offres)
    db.publishers = db.publishers || {};        // SkyAds : publishers (placement de l'inventaire)
    db.groupGoals = db.groupGoals || [];        // récompenses groupées (cagnottes)
    if (!db.partners.theoremreach) {
      db.partners.theoremreach = { id: "theoremreach", name: "TheoremReach", description: "Sondages rémunérés", enabled: true, demoMode: true, status: "ok", config: {}, createdAt: null };
    }
    if (!db.partners.cpx) {
      db.partners.cpx = { id: "cpx", name: "CPX Research", description: "Sondages rémunérés — 2e partenaire (intégration en préparation)", enabled: false, demoMode: false, status: "not_configured", config: {}, createdAt: null };
    }
    if (!db.partners.wannads) {
      db.partners.wannads = { id: "wannads", name: "Wannads", description: "Offres + sondages rémunérés — offerwall et surveywall.", enabled: true, demoMode: false, status: "ok", config: {}, createdAt: null };
    }
    if (!db.partners.rapidoreach) {
      db.partners.rapidoreach = { id: "rapidoreach", name: "RapidoReach", description: "Sondages + offres rémunérés — offerwall international.", enabled: true, demoMode: false, status: "not_configured", config: {}, createdAt: null };
    }
    db.save = function () { };
    return db;
  } catch (e) {
    return { users: {}, transactions: [], rewards: [], rewardRequests: [], notifications: [], surveyRuns: [], surveys: {}, purchaseRequests: [], partners: {}, missions: [], questGroups: [], questProgress: {}, config: {}, webhookEvents: [], securityLog: [], contributors: {}, contributorLog: [], campaigns: [], publishers: {}, groupGoals: [], save() {} };
  }
}

module.exports = { initSkypointy };
