// CPX Research — partenaire Skypointy (sondages + mur/iframe).
// Intégration conforme à la documentation officielle CPX (cpx-research.com/main/en/doc.php) :
//   - API sondages : https://live-api.cpx-research.com/api/get-surveys.php
//     paramètres : app_id, ext_user_id, subid_1, subid_2, output_method=api,
//                  ip_user (IP réelle de l'utilisateur), user_agent, limit,
//                  secure_hash = md5(ext_user_id + '-' + secure_hash_du_panel)
//   - Mur / iframe : https://offers.cpx-research.com/index.php?app_id=...&ext_user_id=...
//                    &secure_hash=md5(ext_user_id + '-' + secure_hash)&username=&email=
//                    &subid_1=&subid_2=
//   - Postback de récompense (« URL principale de publication », configurée dans le panel) :
//     {status}  1 = terminé, 2 = annulé (fraude détectée sous 15-60 j → second appel status=2)
//     {trans_id} identifiant unique
//     {user_id} votre identifiant utilisateur (= notre ext_user_id)
//     {amount_usd} / {amount_local} montant
//     {secure_hash} = md5({trans_id}-yourappsecurehash)  ← validation de la requête
//     {ip_click} IP du clic utilisateur
//     {type} type de retour : sortie, finalisation ou bonus
//   - IP serveurs CPX recommandées en whitelist (repli quand aucun hash n'est envoyé) :
//     188.40.3.73, 2a01:4f8:d0a:30ff::2, 157.90.97.92
"use strict";
const crypto = require("crypto");
const { parseCents, round2 } = require("../money");
const { ctrPointsForRevenue } = require("../config");

const API_BASE = "https://live-api.cpx-research.com";
const WALL_BASE = "https://offers.cpx-research.com/index.php";
// IP officielles des serveurs de postback CPX (repli si un callback arrive SANS hash).
const CPX_POSTBACK_IPS = ["188.40.3.73", "2a01:4f8:d0a:30ff::2", "157.90.97.92"];

const md5 = (s) => crypto.createHash("md5").update(String(s)).digest("hex");
const normIp = (ip) => String(ip || "").trim().toLowerCase();

function status(secret, apiKey) {
  if (!secret || !apiKey) return "not_configured";
  return "ok";
}

// secure_hash attendu par CPX (liens + API sondages) : md5(ext_user_id + '-' + secure_hash_panel)
function secureHashFor(userId, secret) {
  return md5(String(userId || "") + "-" + String(secret || ""));
}

// Hash de validation du POSTBACK (doc panel « Postback Settings ») : md5({trans_id}-secure_hash)
function postbackHashFor(transId, secret) {
  return md5(String(transId || "") + "-" + String(secret || ""));
}

// ── URL du mur/iframe officiel (tous les sondages du compte, rendu par CPX) ──
// L'URL est construite côté serveur avec app_id + ext_user_id + secure_hash ; username,
// email et subids servent au profilage côté CPX (jamais de clé exposée au frontend).
function wallUrl({ appId, secret, userId, userName, userEmail }) {
  const app_id = appId || process.env.CPX_APP_ID || "";
  if (!app_id) return { ok: false, error: "CPX Research : app_id manquant (CPX_APP_ID)" };
  if (!secret) return { ok: false, error: "CPX Research : secure_hash non configuré (CPX_SECRET_KEY)" };
  const q = new URLSearchParams({
    app_id,
    ext_user_id: String(userId || "skypointy"),
    secure_hash: secureHashFor(userId, secret),
    username: String(userName || ""),
    email: String(userEmail || ""),
    subid_1: String(userId || ""),
    subid_2: "",
  });
  return { ok: true, url: WALL_BASE + "?" + q.toString() };
}

// ── Récupération des sondages CPX (API officielle) ──
async function fetchSurveys({ apiKey, secret, userId, ip, demoMode, userAgent, limit, appId }) {
  if (!apiKey || !secret) return { ok: false, status: 503, error: "CPX Research : clés non configurées" };
  const app_id = appId || process.env.CPX_APP_ID || "";
  if (!app_id) return { ok: false, status: 503, error: "CPX Research : app_id manquant (CPX_APP_ID)" };
  const params = new URLSearchParams({
    app_id,
    ext_user_id: String(userId || "skypointy"),
    subid_1: String(userId || ""),
    subid_2: "",
    output_method: "api",
    ip_user: ip || "127.0.0.1",
    user_agent: userAgent || "Mozilla/5.0 (compatible; Skypointy/1.0)",
    limit: "12",
    secure_hash: secureHashFor(userId, secret),
  });
  let raw;
  try {
    const ctrl = new AbortController();
    const to = setTimeout(() => ctrl.abort(), 20000);
    raw = await fetch(API_BASE + "/api/get-surveys.php?" + params.toString(), { signal: ctrl.signal });
    clearTimeout(to);
  } catch (e) {
    return { ok: false, status: 502, error: "CPX Research : API injoignable (" + e.message + ")" };
  }
  let data;
  try { data = await raw.json(); } catch (e) { return { ok: false, status: 502, error: "CPX Research : réponse illisible" }; }
  if (data.status !== "success" || !Array.isArray(data.surveys)) {
    return { ok: false, status: 502, error: "CPX Research : " + (data.error || data.message || "aucun sondage") };
  }
  const surveys = (data.surveys || []).map((s) => ({
    id: String(s.id),
    title: "Sondage CPX #" + s.id,
    description: s.type === "need_qualification" ? "Qualification préalable requise" : "Sondage rémunéré",
    durationMin: Number(s.loi) || 0,
    rewardCents: Math.round((parseFloat(s.payout_publisher_usd != null ? s.payout_publisher_usd : s.payout) || 0) * 100),
    difficulty: null,
    featured: Number(s.top) === 1,
    entryLink: s.href_new || s.href || "",
    surveyId: String(s.id),
    countryCode: null,
    languageCode: null,
    metadata: { conversion_rate: s.conversion_rate, type: s.type, webcam: s.webcam },
  })).filter((s) => s.entryLink);
  return { ok: true, surveys };
}

// ── URL d'entrée : le lien renvoyé par l'API est déjà propre à l'utilisateur ──
// (il contient le k=… et les subid). On le renvoie tel quel — aucune clé ajoutée.
function signEntryLink(entryLink, { userId, sessionId }, secret) {
  if (!entryLink) return { ok: false, error: "lien d'entrée manquant" };
  return { ok: true, url: entryLink };
}

// ── Traitement du postback de récompense CPX (URL principale de publication) ──
// Format réel reçu (doc panel) : status, trans_id, user_id, subid_1, subid_2,
// amount_local, amount_usd, ip_click, type, hash = md5(trans_id - secure_hash).
// Retourne { code, credited, transaction, reason } comme les autres partenaires.
//
// Répartition (base de référence Skypointy : 1 $ = 100 pts) :
//   • compte normal : 45 % au membre, 55 % pour Skypointy ; bonus 15 % ;
//   • compte CTR    : 10 % au contributeur, 90 % pour Skypointy ; bonus 10 %.
// `ctr` est EXPLICITE — on ne devine plus le mode à partir du pourcentage, sinon
// la part normale (45 %) serait prise pour un mode contributeur.
// Le montant utilisé est `amount_usd` : le Currency Factor réglé dans le panel
// CPX ne sert qu'à l'affichage côté CPX, jamais à recalculer nos points.
function processRewardCallback({ params, cfg, skp, mainDb, ledger, notify, secret, sharePercent, bonusSharePercent, ctr }) {
  const p = params || {};
  const isCtr = ctr === true;
  // CPX envoie {type} = complete | out | bonus | reversal.
  const isBonus = String(p.type || "").trim().toLowerCase() === "bonus";
  const normalShare = Number(sharePercent);
  const bonusShare = Number(bonusSharePercent);
  const share = isBonus
    ? (isFinite(bonusShare) && bonusShare > 0 ? bonusShare : (isCtr ? 10 : 15))
    : (isFinite(normalShare) && normalShare > 0 ? normalShare : (isCtr ? 10 : 45));
  const event = { ts: new Date().toISOString(), kind: isCtr ? "ctr_cpx_callback" : "cpx_callback", params: { ...p }, decision: null, bonus: isBonus, sharePercent: share };
  const pushEvent = (decision, extra) => {
    event.decision = decision;
    if (extra) Object.assign(event, extra);
    skp.webhookEvents.push(event);
    if (skp.webhookEvents.length > 500) skp.webhookEvents = skp.webhookEvents.slice(-500);
    skp.save();
  };

  const userId = p.user_id || p.ext_user_id || p.subid_1 || p.subid || null;
  const transId = p.trans_id || p.transaction_id || p.tx_id || p.session_id || null;
  // Montant : USD d'abord (base du taux virtuel), sinon devise locale puis replis.
  // parseCents conserve les centimes (0,01 $ ne devient pas 0 $) ; la conversion
  // passe ensuite par la règle centrale virtualPointsForRevenue, comme
  // TheoremReach et Wannads → points fractionnaires (0,01 $ = 0,45 pt).
  const amountCents = parseCents(p.amount_usd != null ? p.amount_usd : (p.amount_local != null ? p.amount_local : (p.amount != null ? p.amount : p.payout)));
  const amount = amountCents / 100;
  const statusRaw = String(p.status ?? "").trim();
  const statusNum = statusRaw === "" ? null : Number(statusRaw);
  const hash = p.hash || p.secure_hash || p.signature || null;
  const sourceIp = normIp(p._sourceIp || p.ip_click);

  if (!userId || transId === null || transId === undefined || transId === "") {
    pushEvent("missing_params", { reason: "user_id/trans_id manquants" });
    return { code: "missing_params", reason: "user_id / trans_id manquants", credited: false };
  }

  // ── Validation (doc panel) ──
  //   hash = md5(trans_id - secure_hash) quand CPX envoie le hash (recommandé),
  //   sinon repli : IP source dans la whitelist officielle des serveurs CPX.
  let auth = "hash_ok";
  if (secret) {
    if (hash) {
      const expected = postbackHashFor(transId, secret);
      if (String(hash).toLowerCase() !== expected) {
        pushEvent("bad_hash", { reason: "hash invalide (md5(trans_id-secret))" });
        return { code: "bad_hash", reason: "hash invalide", credited: false };
      }
    } else if (sourceIp && CPX_POSTBACK_IPS.includes(sourceIp)) {
      auth = "ip_whitelist";
    } else if (sourceIp) {
      pushEvent("bad_ip", { reason: "IP source non autorisée et hash absent", ip: sourceIp });
      return { code: "bad_ip", reason: "IP non autorisée (hash absent)", credited: false };
    } else {
      pushEvent("no_auth", { reason: "ni hash ni IP vérifiable" });
      return { code: "no_auth", reason: "hash absent et IP inconnue", credited: false };
    }
  }

  // Annulation (status=2 : transaction frauduleuse détectée plus tard) ──
  // Retire les points crédités à l'origine (même identifiant externe).
  if (statusNum === 2) {
    const cancelled = ledger.cancelTransaction(skp, mainDb, {
      userId,
      pointsType: "virtual",
      externalTransactionId: (isCtr ? "ctr:cpx:" : "cpx:") + transId,
      reason: isCtr ? "Annulation CPX contributor (fraude détectée)" : "Annulation CPX (fraude détectée)",
      partner: "cpx",
      externalOfferId: p.offer_id || p.offer_ID || null,
    });
    pushEvent(cancelled.cancelled ? "reversed" : "reversal_none:" + (cancelled.error || "not_found"), { transId });
    if (cancelled.cancelled && notify) notify(userId, "annulation", "Annulation de récompense", "Une récompense CPX Research a été annulée.");
    return { code: cancelled.cancelled ? "reversed" : "no_op", credited: false };
  }

  // Statut inattendu (ni 1 ni 2) : on journalise et on ignore — pas de crédit arbitraire.
  if (statusNum !== null && statusNum !== 1) {
    pushEvent("unknown_status:" + statusRaw, { transId });
    return { code: "unknown_status", reason: "statut inconnu: " + statusRaw, credited: false };
  }

  // Idempotence : identifiant externe stable « cpx:<trans_id> » ; repli composite
  // sans hash (constant par utilisateur) et sans statut mélangé.
  const externalTransactionId = transId ? (isCtr ? "ctr:cpx:" : "cpx:") + transId : "cpx:" + (appIdOf(p) || "?") + ":" + userId + ":" + (isFinite(amount) ? amount : "?");
  const existing = ledger.findByExternal(skp, userId, externalTransactionId, "virtual");
  if (existing) {
    pushEvent("duplicate", { transId });
    return { code: "duplicate", credited: false, transaction: existing };
  }
  if (!(amount > 0)) {
    pushEvent("no_points", { transId, amount });
    return { code: "no_points", reason: "montant nul ou négatif", credited: false };
  }

  // Points = revenu publisher × taux de référence (100 pts/$) × part du mode.
  // Calcul en entiers : normal 1 $ → 45 pts (45 %), bonus 1 $ → 15 pts,
  // CTR 1 $ → 10 pts (10 %). Aucune conversion depuis amount_local.
  const points = ctrPointsForRevenue(cfg, amountCents, share);
  const marginPoints = round2((amountCents * (Number(cfg.virtualPointsRate) || 100)) / 100 - points);
  if (points <= 0) {
    pushEvent("no_points", { transId, amount, amountCents });
    return { code: "no_points", reason: "montant trop faible", credited: false };
  }

  const res = ledger.createTransaction(skp, mainDb, {
    userId,
    pointsType: "virtual",
    amount: points,
    reason: isCtr
      ? (isBonus ? "Bonus CPX contributor (part " + share + " %)" : "Contribution CPX Research (part " + share + " %)")
      : (isBonus ? "Bonus CPX Research (part " + share + " %)" : "Sondage terminé — CPX Research"),
    source: "cpx_reward",
    partner: "cpx",
    externalTransactionId,
    externalOfferId: p.offer_id || p.offer_ID || null,
    // marginPoints = ce que Skypointy conserve sur cette transaction (55 % en
    // normal, 90 % en CTR) — permet de comparer revenu publisher et crédit réel.
    metadata: { transId, amount, amountCents, amount_usd: p.amount_usd, amount_local: p.amount_local, points, marginPoints, status: statusRaw, type: p.type || null, bonus: isBonus, hash: hash || null, ip_click: p.ip_click || null, auth, ctr: isCtr, sharePercent: share },
  });

  pushEvent(res.created ? "credited" : res.duplicate ? "duplicate" : "failed:" + (res.error || ""), { transId });

  if (res.created && notify) {
    const label = isBonus
      ? (isCtr ? "bonus contribution CPX — part " + share + " %" : "bonus CPX — part " + share + " %")
      : (isCtr ? "contribution CPX — part " + share + " %" : "CPX Research");
    notify(userId, "gain", "Points virtuels crédités", "+" + points + " points virtuels (" + label + ")");
  }
  return {
    code: res.created ? "credited" : res.duplicate ? "duplicate" : "failed",
    transaction: res.transaction,
    points: res.created ? points : null,
    reason: res.error || null,
    credited: !!res.created,
  };
}

function appIdOf(p) {
  return p.app_id || p.appId || null;
}

// ══════════════════════════════════════════════════════════════════
//  STATISTICS API (publisher.cpx-research.com) — lecture seule, admin
// ══════════════════════════════════════════════════════════════════
// Doc panel CPX : « Statistics API ». Toutes les requêtes exigent la clé
// personnelle `api_key` (CPX_STATS_API_KEY côté serveur, jamais dans le
// navigateur). Ces appels ne créditent rien : ils servent au rapprochement
// (revenu publisher vs points versés) et au diagnostic des postbacks.
const STATS_ENDPOINT = "https://publisher.cpx-research.com/index.php";
const STATS_TIMEOUT_MS = 15000;

function statsIsoDate(d) {
  const t = d instanceof Date ? d : new Date(d);
  if (isNaN(t.getTime())) return null;
  return t.toISOString().slice(0, 10);
}

// Un appel CPX = un JSON. Les erreurs du panel arrivent en 200 avec
// { type: "error", message: "..." } : on les remonte telles quelles.
async function statsRequest(page, params, apiKey) {
  if (!apiKey) return { ok: false, error: "Clé Statistics API CPX manquante (CPX_STATS_API_KEY)" };
  const qs = new URLSearchParams({ page });
  for (const [k, v] of Object.entries(params || {})) {
    if (v !== undefined && v !== null && String(v) !== "") qs.set(k, String(v));
  }
  qs.set("api_key", String(apiKey));
  const url = STATS_ENDPOINT + "?" + qs.toString();
  const ctrl = typeof AbortController === "function" ? new AbortController() : null;
  const timer = ctrl ? setTimeout(() => { try { ctrl.abort(); } catch (e) {} }, STATS_TIMEOUT_MS) : null;
  let text;
  try {
    const r = await fetch(url, { method: "GET", headers: { Accept: "application/json" }, signal: ctrl ? ctrl.signal : undefined });
    text = await r.text();
  } catch (e) {
    return { ok: false, error: e && e.name === "AbortError" ? "Délai dépassé (" + STATS_TIMEOUT_MS + " ms)" : "Réseau : " + ((e && e.message) || "échec") };
  } finally {
    if (timer) clearTimeout(timer);
  }
  let data;
  try { data = JSON.parse(text); } catch (e) {
    return { ok: false, error: "Réponse non JSON (" + String(text || "").slice(0, 120) + ")" };
  }
  if (data && (data.type === "error" || data.success === false)) {
    return { ok: false, error: data.message || "Erreur CPX", data };
  }
  return { ok: true, data };
}

// Agrégats sur une période (day|week|month|hour) + filtres app/pays.
async function statsByTime({ apiKey, start, end, groupBy, appId, countryCode }) {
  const s = statsIsoDate(start), e = statsIsoDate(end);
  if (!s || !e) return { ok: false, error: "Dates start/end invalides (YYYY-mm-dd)" };
  const g = ["day", "week", "month", "hour"].includes(String(groupBy)) ? String(groupBy) : "day";
  const r = await statsRequest("api-statistics-time", { start_time: s, end_time: e, group_by: g, app_id: appId || "", country_code: countryCode || "" }, apiKey);
  if (!r.ok) return r;
  const d = r.data || {};
  return { ok: true, data: { publisherId: d.publisher_id || null, filters: d.filters || { start_time: s, end_time: e, group_by: g }, totals: d.totals || {}, series: Array.isArray(d.data) ? d.data : [] } };
}

// Ventes par pays : [{ lang_code, count_completes, sales, pay_to_user_local }]
async function salesByCountry({ apiKey, start, end, appId, countryCode }) {
  const s = statsIsoDate(start), e = statsIsoDate(end);
  if (!s || !e) return { ok: false, error: "Dates start/end invalides (YYYY-mm-dd)" };
  const r = await statsRequest("api-statistics-country-sales", { start_time: s, end_time: e, app_id: appId || "", country_code: countryCode || "" }, apiKey);
  if (!r.ok) return r;
  const rows = Array.isArray(r.data) ? r.data : [];
  return {
    ok: true,
    data: rows.map((x) => ({
      countryCode: String(x.lang_code || x.country_code || "??").toUpperCase(),
      completes: Number(x.count_completes) || 0,
      revenueCents: Math.round((parseFloat(x.sales) || 0) * 100),
      userLocal: Number(x.pay_to_user_local) || 0,
    })).sort((a, b) => b.revenueCents - a.revenueCents),
  };
}

// Complétions / screen outs : le panel renvoie un objet { [id]: row }.
// On normalise en tableau prêt pour l'admin (montants en centimes entiers).
function normalizeOutcomeRows(raw) {
  if (!raw || typeof raw !== "object") return [];
  const rows = Array.isArray(raw) ? raw : Object.values(raw);
  return rows.filter((x) => x && typeof x === "object").map((x) => ({
    id: String(x.id || ""),
    transId: x.trans_id != null ? String(x.trans_id) : null,
    extUserId: x.external_user_id != null ? String(x.external_user_id) : null,
    internalUserId: x.internal_user_id != null ? String(x.internal_user_id) : null,
    countryCode: String(x.country_code || "??").toUpperCase(),
    appId: x.app_id != null ? String(x.app_id) : null,
    appName: x.app_name || null,
    revenueCents: Math.round((parseFloat(x.verdienst_publisher) || 0) * 100),
    userLocal: Number(x.verdienst_user_local_money) || 0,
    at: x.datetime || null,
    clickAt: x.datetime_klick || null,
    durationSec: Number(x.loi_secounds) || 0,
    ip: x.ip || null,
    subid1: x.subid_1 || null,
    subid2: x.subid_2 || null,
    status: x.status || null,
    paid: x.paid_status || null,
    notice: x.notice || null,
  })).sort((a, b) => String(b.at || "").localeCompare(String(a.at || "")));
}

async function completes({ apiKey, start, end, appId }) {
  const s = statsIsoDate(start), e = statsIsoDate(end);
  if (!s || !e) return { ok: false, error: "Dates start/end invalides (YYYY-mm-dd)" };
  const r = await statsRequest("api-statistics-completes", { start_time: s, end_time: e, app_id: appId || "" }, apiKey);
  if (!r.ok) return r;
  return { ok: true, rows: normalizeOutcomeRows(r.data) };
}

async function screenOuts({ apiKey, start, end, appId }) {
  const s = statsIsoDate(start), e = statsIsoDate(end);
  if (!s || !e) return { ok: false, error: "Dates start/end invalides (YYYY-mm-dd)" };
  const r = await statsRequest("api-statistics-outs", { start_time: s, end_time: e, app_id: appId || "" }, apiKey);
  if (!r.ok) return r;
  return { ok: true, rows: normalizeOutcomeRows(r.data) };
}

// Vérifie un identifiant de transaction CPX (trans_id). Réponse valide :
// type=success + détails ; sinon { type:"error", message:"transaction not found" }.
async function checkTransaction({ apiKey, transactionId }) {
  const id = String(transactionId || "").trim();
  if (!id) return { ok: false, error: "transaction_id manquant" };
  const r = await statsRequest("api-check-transaction-id", { transaction_id: id }, apiKey);
  if (!r.ok) return r;
  return { ok: true, data: r.data };
}

module.exports = {
  status,
  fetchSurveys,
  secureHashFor,
  postbackHashFor,
  wallUrl,
  signEntryLink,
  processRewardCallback,
  statsByTime,
  salesByCountry,
  completes,
  screenOuts,
  checkTransaction,
};
