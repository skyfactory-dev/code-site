// Wannads — partenaire Skypointy (Offerwall + Surveywall).
// Intégration 100 % côté serveur, isolée : aucune clé secrète dans le frontend.
// L'API Key (publique, doc officielle : présente dans l'URL du mur) est injectée
// uniquement dans l'URL construite par le serveur — jamais en dur dans le HTML/JS.
//
// ── Sources : documentation officielle Wannads ──
//   Offerwall iframe : https://wannads.com/documentation/offerwall/html
//     <iframe src="https://earn.wannads.com/wall?apiKey=[API_KEY]&userId=[USER_ID]">
//     Params : apiKey, userId (varchar 256), aff_sub..aff_sub4 (restitués au postback).
//   Surveywall : même modèle — https://earn.wannads.com/surveywall?apiKey=..&userId=..
//   Postback Reward App : https://wannads.com/documentation/postback/app
//     GET sur l'URL de postback avec les macros {user_id} {reward} {status}
//     {transaction_id} {offer_id} {offer_name} {payout} {ip} {aff_sub..4} {signature}.
//     Signature = MD5( user_id + transaction_id + reward + SECRET )
//     (« use the SECRET not the API SECRET » → WANNADS_POSTBACK_SECRET).
//     Réponse attendue : « OK » ou « 1 » — sinon retenté jusqu'à 5 fois avec le
//     MÊME transaction_id ⇒ l'idempotence du ledger est OBLIGATOIRE.
//     status = "credited" (crédit) | "rejected" (annulation, même transaction_id).
//     IP du système Wannads : 3.22.177.178 (contrôle optionnel — voir WANNADS_POSTBACK_IP).
//   Le paramètre {reward} est le montant en monnaie virtuelle calculé par Wannads ;
//   Skypointy crédite via sa propre conversion centrale (payout en dollars →
//   virtualPointsForRevenue), comme pour TheoremReach — pas de 2e système de monnaie.
"use strict";
const crypto = require("crypto");
const { parseCents } = require("../money");
const { virtualPointsForRevenue } = require("../config");

// Système Wannads (doc officielle) — contrôle optionnel de l'IP source du postback.
const WANNADS_SYSTEM_IP = "3.22.177.178";

const WALL_BASE = {
  offerwall: "https://earn.wannads.com/wall",
  surveywall: "https://earn.wannads.com/surveywall",
};

// Statuts Wannads considérés comme une annulation (reversal).
const REJECTED_STATUS = new Set(["rejected", "refused", "cancelled", "cancel", "chargeback", "reversal"]);

// ── Signature MD5 (doc officielle) : md5(user_id + transaction_id + reward + SECRET) ──
function computeSignature({ userId, transactionId, reward, secret }) {
  return crypto.createHash("md5").update(
    String(userId == null ? "" : userId) +
    String(transactionId == null ? "" : transactionId) +
    String(reward == null ? "" : reward) +
    String(secret || "")
  ).digest("hex");
}

function verifySignature({ userId, transactionId, reward, signature, secret }) {
  if (!signature || !secret) return false;
  const expected = computeSignature({ userId, transactionId, reward, secret });
  const got = String(signature).toLowerCase();
  if (expected.length !== got.length) return false;
  try { return crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(got)); } catch (e) { return false; }
}

// ── Statut du partenaire : configuré (clés présentes) ou non ──
// (ne jamais exposer les clés — seulement un statut.)
function status(apiKey, postbackSecret) {
  if (!apiKey || !postbackSecret) return "not_configured";
  return "ok";
}

// URL d'un mur (offerwall ou surveywall) — construite côté serveur, user_id réel
// de l'utilisateur Skypointy connecté. aff_sub = même user_id (double filet
// d'attribution : restitué au postback). Aucune IP/pays forcé.
function wallUrl({ apiKey, userId, type }) {
  const kind = type === "surveywall" ? "surveywall" : "offerwall";
  if (!apiKey) return { ok: false, error: "clés Wannads non configurées" };
  if (!userId) return { ok: false, error: "user_id manquant" };
  const url = WALL_BASE[kind] +
    "?apiKey=" + encodeURIComponent(String(apiKey)) +
    "&userId=" + encodeURIComponent(String(userId)) +
    "&aff_sub=" + encodeURIComponent(String(userId));
  return { ok: true, url, type: kind };
}

// ── Traitement d'un postback Wannads ──
// params : champs bruts reçus (query d'un GET, ou body d'un POST).
// Retourne { code, credited, transaction, points, reason } comme theoremreach/cpx.
// La ROUTE répond toujours « OK » (doc Wannads : réponse « OK » ou « 1 ») — le
// traitement lui-même décide du crédit.
function processRewardCallback({ params, cfg, skp, mainDb, ledger, notify, secret, resolveUser }) {
  const ts = new Date().toISOString();
  let userIdParam = params.user_id || params.userId || params.uid || params.subid || params.aff_sub || null;
  const txId = params.transaction_id || params.transactionId || params.txid || params.tx_id || null;
  const offerId = params.offer_id || params.offerId || params.campaign_id || null;
  const offerName = params.offer_name || params.offerName || null;
  const statusVal = String(params.status || "").toLowerCase();
  const rewardParam = params.reward != null ? params.reward : params.points;
  const payout = params.payout;
  const signature = params.signature || null;

  // 1. Journaliser la réception (audit — jamais de secret dans le log).
  const ev = {
    ts, kind: "wannads_postback",
    user_id: userIdParam, transaction_id: txId, offer_id: offerId,
    status: statusVal, ip: params.ip || null, sourceIp: params._sourceIp || null,
    signatureValid: null, decision: null,
  };

  // 2. Paramètres essentiels manquants → aucun crédit (mais réponse OK).
  if (!userIdParam || !txId) {
    ev.decision = "bad_params";
    skp.webhookEvents.push(ev); skp.save();
    return { code: "bad_params", reason: "user_id et transaction_id requis — aucun crédit" };
  }

  // 3. Authenticité : signature MD5 (doc officielle). Échec → rejet + log sécurité.
  const sigValid = verifySignature({ userId: userIdParam, transactionId: txId, reward: rewardParam, signature, secret });
  ev.signatureValid = sigValid;
  if (!sigValid) {
    ev.decision = "rejected_bad_signature";
    skp.webhookEvents.push(ev);
    skp.securityLog.push({ ts, event: "wannads_invalid_signature", user_id: userIdParam, transaction_id: txId, signature: signature ? "présente" : "absente", sourceIp: params._sourceIp || null });
    skp.save();
    return { code: "bad_signature", reason: "signature MD5 invalide — aucun crédit" };
  }

  // (option) IP source du système Wannads — stricte uniquement si WANNADS_POSTBACK_IP est défini.
  const strictIp = (process.env.WANNADS_POSTBACK_IP || "").trim();
  if (strictIp && params._sourceIp && String(params._sourceIp).replace(/^::ffff:/, "") !== strictIp) {
    ev.decision = "rejected_bad_ip";
    skp.webhookEvents.push(ev);
    skp.securityLog.push({ ts, event: "wannads_bad_source_ip", user_id: userIdParam, transaction_id: txId, sourceIp: params._sourceIp });
    skp.save();
    return { code: "bad_ip", reason: "IP source non autorisée — aucun crédit" };
  }

  // 3 bis. Identifiant partenaire : alias opaque → compte réel. La signature MD5
  // porte sur l'identifiant envoyé (l'alias), donc la résolution vient APRÈS.
  const resolvedUser = typeof resolveUser === "function" ? resolveUser(userIdParam) : { userId: userIdParam, status: "raw" };
  if (resolvedUser.status === "revoked") {
    ev.decision = "revoked_ext_id";
    skp.webhookEvents.push(ev);
    skp.securityLog.push({ ts, event: "revoked_ext_id", user_id: String(userIdParam), transaction_id: txId, sourceIp: params._sourceIp || null });
    skp.save();
    return { code: "revoked_ext_id", reason: "identifiant partenaire révoqué — aucun crédit" };
  }
  if (resolvedUser.userId) userIdParam = resolvedUser.userId;

  // 4. Utilisateur inconnu → refus propre (les participants doivent avoir un compte).
  const mainUser = mainDb && mainDb.users ? mainDb.users.find((u) => String(u.id) === String(userIdParam)) : null;
  if (!mainUser) {
    ev.decision = "rejected_unknown_user";
    skp.webhookEvents.push(ev);
    skp.securityLog.push({ ts, event: "wannads_unknown_user", user_id: userIdParam, transaction_id: txId });
    skp.save();
    return { code: "unknown_user", reason: "utilisateur inconnu — aucun crédit" };
  }

  // 5. Annulation (status "rejected" ou reward négatif) — traité AVANT l'anti-doublon
  // (un crédit déjà émis DOIT pouvoir être annulé, même transaction_id, idempotent).
  const isRejected = REJECTED_STATUS.has(statusVal) ||
    (rewardParam != null && Number(rewardParam) < 0);
  if (isRejected) {
    const res = ledger.cancelTransaction(skp, mainDb, {
      userId: String(userIdParam),
      pointsType: "virtual",
      externalTransactionId: String(txId),
      reason: "Reversal Wannads" + (offerName ? " — " + offerName : ""),
      partner: "wannads",
      externalOfferId: offerId ? String(offerId) : null,
    });
    ev.decision = res.cancelled ? "cancelled" : res.duplicate ? "already_cancelled" : "cancel_failed:" + (res.error || "");
    skp.webhookEvents.push(ev); skp.save();
    if (res.cancelled && notify) notify(String(userIdParam), "annulation", "Annulation de récompense", `Une récompense Wannads a été annulée (${offerName || ""}).`);
    return { code: res.cancelled ? "cancelled" : res.duplicate ? "already_cancelled" : "cancel_failed", transaction: res.transaction, reason: res.error || null };
  }

  // 6. Anti-doublon CRÉDIT : le ledger est idempotent par external_transaction_id
  // (= transaction_id Wannads), PERSISTÉ dans la base → survit aux redémarrages.
  // Le callback Wannads étant retenté jusqu'à 5 fois au timeout, sans cette
  // protection un même transaction_id créditerait plusieurs fois.
  const existing = ledger.findByExternal(skp, String(userIdParam), String(txId), "virtual");
  if (existing) {
    ev.decision = "duplicate";
    skp.webhookEvents.push(ev); skp.save();
    return { code: "duplicate", reason: "transaction_id déjà traité — aucun crédit", transaction: existing };
  }

  // 7. Montant : payout en dollars (macro {payout}) converti par la conversion CENTRALE
  // Skypointy (comme TheoremReach — pas de 2e système de monnaie). Le {reward} de
  // Wannads est conservé en métadonnée (référence), jamais utilisé directement.
  const payoutCents = parseCents(payout);
  const points = virtualPointsForRevenue(cfg, payoutCents);
  if (points <= 0) {
    ev.decision = "no_points";
    skp.webhookEvents.push(ev);
    skp.securityLog.push({ ts, event: "wannads_no_points", user_id: userIdParam, transaction_id: txId, payout: payout });
    skp.save();
    return { code: "no_points", reason: "payout nul ou négatif — aucun crédit" };
  }

  const res = ledger.createTransaction(skp, mainDb, {
    userId: String(userIdParam),
    pointsType: "virtual",
    amount: points,
    reason: "Offre terminée — Wannads" + (offerName ? " (offre " + offerName + ")" : ""),
    source: "wannads_reward",
    partner: "wannads",
    externalTransactionId: String(txId),
    externalOfferId: offerId ? String(offerId) : null,
    metadata: { payout: payout, wannadsReward: rewardParam, status: statusVal, offerId, offerName, ip: params.ip || null },
  });

  ev.decision = res.created ? "credited" : res.duplicate ? "duplicate" : "failed:" + (res.error || "");
  ev.points = res.created ? points : null;
  skp.webhookEvents.push(ev); skp.save();

  if (res.created && notify) {
    notify(String(userIdParam), "gain", "Points virtuels crédités", `+${points} points virtuels (Wannads)`);
  }
  return {
    code: res.created ? "credited" : res.duplicate ? "duplicate" : "failed",
    transaction: res.transaction,
    points: res.created ? points : null,
    reason: res.error || null,
  };
}

module.exports = {
  computeSignature,
  verifySignature,
  status,
  wallUrl,
  processRewardCallback,
  WALL_BASE,
  WANNADS_SYSTEM_IP,
};