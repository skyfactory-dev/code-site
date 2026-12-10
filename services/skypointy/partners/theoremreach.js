// TheoremReach — partenaire Skypointy (règles 10 à 28).
// Tout se passe côté serveur. Aucune clé n'est exposée au frontend.
// Source externe de transactions : chaque opération est vérifiée (HMAC),
// idempotente (tx_id), et jamais pilotée par le navigateur.
"use strict";
const crypto = require("crypto");
const { parseCents } = require("../money");
const { virtualPointsForRevenue, ctrPointsForRevenue } = require("../config");

const API_BASE = "https://api.theoremreach.com/api/publishers/v1";

// ── HMAC-SHA1 + transformation base64url (règle 16) ──
function b64url(buf) {
  return Buffer.from(buf).toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function sign(data, secret) {
  return b64url(crypto.createHmac("sha1", secret).update(data).digest());
}

// Reconstruit la query string brute (ordre d'origine) sans le paramètre `hash`.
function rawQueryWithoutHash(raw) {
  if (!raw) return "";
  const parts = String(raw).split("&").filter((p) => p && !/^hash=/i.test(p));
  return parts.join("&");
}

// Reconstruit la query string canonique depuis les paramètres parsés
// (ordre d'origine des clés, encodage URLSearchParams), sans `hash`.
function canonicalQuery(params) {
  const p = params || {};
  const parts = [];
  for (const k of Object.keys(p)) {
    if (k === "hash" || p[k] === undefined || p[k] === null) continue;
    parts.push(k + "=" + encodeURIComponent(String(p[k])));
  }
  return parts.join("&");
}

function safeEq(a, b) {
  if (typeof a !== "string" || typeof b !== "string" || a.length !== b.length) return false;
  try { return crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b)); } catch (e) { return false; }
}

// Vérifie la signature d'un callback (comparaison sécurisée).
// Essaie la query brute reçue puis la reconstruction canonique (ordre + triée).
function verifyHash(raw, hash, secret, params) {
  if (!hash || !secret) return false;
  const got = String(hash);
  const candidates = [];
  if (raw) candidates.push(rawQueryWithoutHash(raw));
  const canon = canonicalQuery(params);
  if (canon) candidates.push(canon);
  const sorted = Object.keys(params || {}).filter((k) => k !== "hash").sort().map((k) => k + "=" + encodeURIComponent(String(params[k]))).join("&");
  if (sorted) candidates.push(sorted);
  for (const c of candidates) {
    const expected = sign(c, secret);
    if (safeEq(expected, got)) return true;
  }
  return false;
}

// ── encrypted_payload : AES-256-CBC, EVP_BytesToKey (MD5, 1 itération, sel 8 o) ──
function evpBytesToKey(pass, salt, keyLen, ivLen) {
  let d = Buffer.alloc(0);
  const all = [];
  while (Buffer.concat(all).length < keyLen + ivLen) {
    d = crypto.createHash("md5").update(Buffer.concat([d, pass, salt])).digest();
    all.push(d);
  }
  const total = Buffer.concat(all);
  return { key: total.subarray(0, keyLen), iv: total.subarray(keyLen, keyLen + ivLen) };
}

function unpadPkcs7(buf) {
  if (!buf.length || buf.length % 16 !== 0) return null;
  const pad = buf[buf.length - 1];
  if (pad < 1 || pad > 16) return null;
  for (let i = buf.length - pad; i < buf.length; i++) if (buf[i] !== pad) return null;
  return buf.subarray(0, buf.length - pad);
}

function decryptPayload(encrypted, secret) {
  try {
    let b64 = String(encrypted).replace(/-/g, "+").replace(/_/g, "/");
    while (b64.length % 4) b64 += "=";
    const raw = Buffer.from(b64, "base64");
    if (raw.length < 16) return { ok: false, error: "payload trop court" };
    const salt = raw.subarray(0, 8);
    const ct = raw.subarray(8);
    const { key, iv } = evpBytesToKey(Buffer.from(String(secret)), salt, 32, 16);
    const dec = crypto.createDecipheriv("aes-256-cbc", key, iv);
    const out = Buffer.concat([dec.update(ct), dec.final()]);
    const plain = unpadPkcs7(out);
    if (!plain) return { ok: false, error: "padding invalide" };
    return { ok: true, data: JSON.parse(plain.toString("utf8")) };
  } catch (e) {
    return { ok: false, error: e.message };
  }
}

// ── API TheoremReach (chaque requête est signée) ──
// Signature vérifiée en réel : HMAC-SHA1(secret, URL COMPLÈTE incluant
// api_key et tous les paramètres, sans hash) puis base64url (+→-, /→_, = retiré).
async function apiSignedGet(path, params, apiKey, secret) {
  const q = ["api_key=" + encodeURIComponent(apiKey)];
  for (const [k, v] of Object.entries(params || {})) q.push(k + "=" + encodeURIComponent(String(v)));
  const url = API_BASE + path + "?" + q.join("&");
  const hash = b64url(crypto.createHmac("sha1", secret).update(url).digest());
  const res = await fetch(url + "&hash=" + hash, { headers: { Accept: "application/json" } });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch (e) { json = { raw: text }; }
  return { status: res.status, ok: res.ok, json, raw: text };
}

// Liste des sondages (démo si demoMode, sinon réels). user_id + ip requis.
// country_code (alpha-2, ex. FR) : paramètre OFFICIEL de l'endpoint /surveys qui filtre
// l'inventaire pour le pays réel de l'utilisateur — jamais une IP falsifiée.
async function fetchSurveys({ apiKey, secret, demoMode, userId, ip, countryCode }) {
  if (!apiKey || !secret) return { ok: false, error: "clés TheoremReach non configurées" };
  const params = { user_id: userId, ip: ip || "127.0.0.1" };
  if (countryCode) params.country_code = String(countryCode).toUpperCase();
  if (demoMode) params.demo_surveys = "true";
  const res = await apiSignedGet("/surveys", params, apiKey, secret);
  if (!res.ok) return { ok: false, status: res.status, json: res.json, error: "API surveys : " + (res.json && res.json.error || "échec") };
  return { ok: true, surveys: res.json.surveys || [] };
}

// Enregistre / met à jour le profil respondent (pays réel inclus) — mécanisme OFFICIEL
// documenté (POST /update_profile) : "This endpoint will register or update a user's
// demographics in our database." Sans cet appel, le premier passage par un entry link
// peut estampiller le respondent avec le pays du placement (ex. US) au lieu du sien,
// ce qui déclenche country_mismatch ensuite (user_country=1 ≠ ip_country=77).
// Signature POST : HMAC-SHA1(secret, url + body brut) puis base64url (cf. doc).
async function updateProfile({ apiKey, secret, userId, ip, countryCode, attributes }) {
  if (!apiKey || !secret || !userId) return { ok: false, error: "clés ou user_id manquants" };
  const body = JSON.stringify({
    user: {
      user_id: String(userId),
      ip: ip || null,
      ...(countryCode ? { country_code: String(countryCode).toUpperCase() } : {}),
      attributes: attributes || {},
    },
  });
  const url = API_BASE + "/update_profile?api_key=" + encodeURIComponent(apiKey);
  const hash = b64url(crypto.createHmac("sha1", secret).update(url + body).digest());
  let res;
  try {
    res = await fetch(url + "&hash=" + hash, { method: "POST", headers: { "Content-Type": "application/json", Accept: "application/json" }, body });
  } catch (e) {
    return { ok: false, error: e.message };
  }
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch (e) { json = { raw: text }; }
  return { ok: res.ok, status: res.status, json, raw: text };
}

async function fetchSurveyDetails({ apiKey, secret, surveyId, userId, ip }) {
  if (!apiKey || !secret) return { ok: false, error: "clés TheoremReach non configurées" };
  const res = await apiSignedGet("/survey_details", { survey_id: surveyId, user_id: userId, ip: ip || "127.0.0.1" }, apiKey, secret);
  if (!res.ok) return { ok: false, status: res.status, json: res.json, error: "API survey_details : " + (res.json && res.json.error || "échec") };
  return { ok: true, details: res.json.survey || res.json || {} };
}

async function fetchUserEligibility({ apiKey, secret, userId, ip, surveyId }) {
  if (!apiKey || !secret) return { ok: false, error: "clés TheoremReach non configurées" };
  const res = await apiSignedGet("/user_eligibility", { user_id: userId, ip: ip || "127.0.0.1", survey_id: surveyId }, apiKey, secret);
  return { ok: res.ok, status: res.status, json: res.json || {} };
}

// Liste officielle des pays TheoremReach : [{ id, name, code }] — les codes
// numériques (ex. user_country=1, ip_country=77) s'interprètent via cette liste
// (1 = United States/US, 77 = France/FR).
async function fetchCountries({ apiKey, secret }) {
  if (!apiKey || !secret) return { ok: false, error: "clés TheoremReach non configurées" };
  const res = await apiSignedGet("/countries", {}, apiKey, secret);
  if (!res.ok) return { ok: false, status: res.status, json: res.json, error: "API countries : " + ((res.json && res.json.error) || "échec") };
  return { ok: true, countries: Array.isArray(res.json) ? res.json : [] };
}

// Signe un entry link : ajoute user_id (+ session_id si fourni) et la signature.
function signEntryLink(entryLink, { userId, sessionId }, secret) {
  if (!entryLink || !userId) return { ok: false, error: "entry link ou user_id manquant" };
  // Un entry link peut déjà porter l'identifiant du compte qui l'a obtenu : on le
  // retire avant d'apposer le nôtre, sinon deux user_id cohabitent et TheoremReach
  // peut créditer le premier (donc un autre membre).
  let base = String(entryLink);
  try {
    const u = new URL(base);
    ["user_id", "session_id", "hash"].forEach((k) => u.searchParams.delete(k));
    base = u.toString();
  } catch (e) { /* lien non absolu : on garde tel quel */ }
  const sep = base.includes("?") ? "&" : "?";
  let signed = base + sep + "user_id=" + encodeURIComponent(String(userId));
  if (sessionId) signed += "&session_id=" + encodeURIComponent(String(sessionId));
  const sig = sign(signed, secret);
  signed += "&hash=" + sig;
  return { ok: true, url: signed, sig };
}

// URL d'entrée directe vers un Placement Web TheoremReach (Survey Wall) — réutilise
// EXACTEMENT la même signature HMAC que les autres entry links (règle 16) :
// HMAC-SHA1(secret, URL complète incluant api_key et tous les paramètres, sans hash).
// Aucune clé n'est écrite en dur : apiKey vient du serveur (env/.env), jamais du frontend.
function placementEntryUrl({ apiKey, userId, transactionId, placementId, secret }) {
  if (!apiKey || !secret) return { ok: false, error: "clés TheoremReach non configurées" };
  if (!placementId || !userId) return { ok: false, error: "placement_id ou user_id manquant" };
  const url =
    "https://theoremreach.com/respondent_entry/direct?api_key=" + encodeURIComponent(apiKey) +
    "&user_id=" + encodeURIComponent(String(userId)) +
    "&transaction_id=" + encodeURIComponent(String(transactionId || ledgerUid())) +
    "&placement_id=" + encodeURIComponent(String(placementId));
  const sig = sign(url, secret);
  return { ok: true, url: url + "&hash=" + sig, sig };
}

// Générateur d'identifiants unique (transaction_id) — injectable, évite une dépendance circulaire.
function ledgerUid() {
  return crypto.randomUUID ? crypto.randomUUID() : "tr-" + Date.now() + "-" + Math.random().toString(36).slice(2, 10);
}

// ── Traitement d'un callback de récompense ──
// params : les champs bruts reçus (form ou query) ; raw : query string brute.
// Retourne { code, credited, transaction, reason }.
function processRewardCallback({ raw, params, secret, apiKey, cfg, skp, mainDb, ledger, notify, sharePercent, resolveUser }) {
  // part CTR : le contributeur ne touche que sa part (10 % par défaut) du revenu.
  const isCtr = sharePercent != null && Number(sharePercent) > 0 && Number(sharePercent) < 100;
  const extId = (id) => (isCtr ? "ctr:tr:" : "") + id;
  const ev = {
    ts: new Date().toISOString(),
    kind: isCtr ? "ctr_theoremreach_callback" : "reward_callback",
    params: { ...params },
    hashValid: null,
    decision: null,
  };

  // 1. debug → ignorer totalement (règle 17) : aucun crédit.
  if (String(params.debug) === "true") {
    ev.decision = "ignored_debug";
    skp.webhookEvents.push(ev);
    skp.save();
    return { code: "ignored", reason: "debug=true — callback ignoré, aucun crédit" };
  }

  // 2. Validation HMAC (règle 16) : échec → aucun crédit + log sécurité.
  const hashValid = verifyHash(raw, params.hash, secret, params);
  ev.hashValid = hashValid;
  if (!hashValid) {
    ev.decision = "rejected_bad_hash";
    skp.webhookEvents.push(ev);
    skp.securityLog.push({ ts: ev.ts, event: "bad_hash", user_id: params.user_id, tx_id: params.tx_id || params.transaction_id, ip: params.ip || null });
    skp.save();
    return { code: "bad_hash", reason: "signature HMAC invalide — aucun crédit" };
  }

  // Identifiant partenaire : alias opaque → compte réel (jamais l'inverse).
  // Appliqué APRÈS la vérification HMAC : la signature porte sur le corps brut.
  const resolvedUser = typeof resolveUser === "function" ? resolveUser(params.user_id) : { userId: params.user_id, status: "raw" };
  if (resolvedUser.status === "revoked") {
    ev.decision = "revoked_ext_id";
    skp.webhookEvents.push(ev);
    skp.securityLog.push({ ts: ev.ts, event: "revoked_ext_id", user_id: String(params.user_id || ""), tx_id: params.tx_id || params.transaction_id, ip: params.ip || null });
    skp.save();
    return { code: "revoked_ext_id", reason: "identifiant partenaire révoqué — aucun crédit" };
  }
  const userId = resolvedUser.userId || params.user_id;
  const mainUser = mainDb && mainDb.users ? mainDb.users.find((u) => String(u.id) === String(userId)) : null;
  if (!mainUser) {
    ev.decision = "rejected_unknown_user";
    skp.webhookEvents.push(ev);
    skp.securityLog.push({ ts: ev.ts, event: "unknown_user", user_id: userId, tx_id: params.tx_id || params.transaction_id, ip: params.ip || null });
    skp.save();
    return { code: "unknown_user", reason: "utilisateur inconnu — aucun crédit" };
  }

  const txId = params.tx_id || params.transaction_id || null;
  const offerId = params.offer_id || null;
  const offerName = params.offer_name || null;

  // 3. Annulation / reversal (règles 12/13/26).
  if (params.cancellation && params.cancellation !== "0" && params.cancellation !== "false") {
    const res = ledger.cancelTransaction(skp, mainDb, {
      userId,
      pointsType: "virtual",
      externalTransactionId: extId(txId),
      reason: "Reversal TheoremReach" + (isCtr ? " (contribution)" : "") + (offerName ? " — " + offerName : ""),
      partner: "theoremreach",
      externalOfferId: offerId,
    });
    ev.decision = res.cancelled ? "cancelled" : res.duplicate ? "already_cancelled" : "cancel_failed:" + (res.error || "");
    skp.webhookEvents.push(ev);
    skp.save();
    if (res.cancelled && notify) notify(userId, "annulation", "Annulation de récompense", `Une récompense TheoremReach a été annulée (${offerName || ""}).`);
    return { code: res.cancelled ? "cancelled" : res.duplicate ? "already_cancelled" : "cancel_failed", transaction: res.transaction, reason: res.error || null };
  }

  // 4. Crédit normal / partiel (screenout=1 → récompense partielle, montant tel que reçu).
  // Montant en centimes entiers, points calculés en arithmétique entière :
  // en mode contributeur, 10 % de 1 $ = 10 pts exactement (virgule préservée).
  const currencyCents = parseCents(params.currency != null ? params.currency : params.reward);
  const points = isCtr ? ctrPointsForRevenue(cfg, currencyCents, sharePercent) : virtualPointsForRevenue(cfg, currencyCents);
  const partial = String(params.screenout) === "1";

  if (points <= 0) {
    ev.decision = "no_points";
    skp.webhookEvents.push(ev);
    skp.save();
    return { code: "no_points", reason: "montant nul ou négatif — aucun crédit" };
  }

  const res = ledger.createTransaction(skp, mainDb, {
    userId,
    pointsType: "virtual",
    amount: points,
    reason: partial ? `Récompense partielle TheoremReach — ${offerName || "sondage"}` : (isCtr ? `Contribution TheoremReach (part ${Number(sharePercent)} %) — ${offerName || "sondage"}` : `Sondage terminé — ${offerName || "TheoremReach"}`),
    source: "theoremreach_reward",
    partner: "theoremreach",
    externalTransactionId: txId ? extId(txId) : null,
    externalOfferId: offerId,
    metadata: { partial, currencyCents, offerName, screenout: params.screenout, ip: params.ip || null, ctr: isCtr, sharePercent: isCtr ? Number(sharePercent) : null },
  });

  ev.decision = res.created ? "credited" : res.duplicate ? "duplicate" : "failed:" + (res.error || "");
  ev.points = res.created ? points : null;
  skp.webhookEvents.push(ev);
  skp.save();

  if (res.created && notify) {
    notify(userId, "gain", "Points virtuels crédités", `+${points} points virtuels (TheoremReach${partial ? " — récompense partielle" : ""}${isCtr ? " — part " + Number(sharePercent) + " %" : ""})`);
  }
  return {
    code: res.created ? "credited" : res.duplicate ? "duplicate" : "failed",
    transaction: res.transaction,
    points: res.created ? points : null,
    reason: res.error || null,
  };
}

// Statut du partenaire : configuré ou non (jamais les clés).
function status(secret, apiKey) {
  if (!secret || !apiKey) return "not_configured";
  return "ok";
}

module.exports = {
  sign,
  verifyHash,
  decryptPayload,
  fetchSurveys,
  fetchSurveyDetails,
  fetchUserEligibility,
  fetchCountries,
  updateProfile,
  signEntryLink,
  placementEntryUrl,
  processRewardCallback,
  status,
  rawQueryWithoutHash,
};
