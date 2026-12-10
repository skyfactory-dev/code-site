// RapidoReach — partenaire Skypointy (offerwall / surveywall).
// Callback S2S conforme à la doc officielle (docs.rapidoreach.com/docs/v2/sdk/callbacks) :
//   GET {callback_url}?cmd=C&userId=...&endUserId=...&amt=0.01&offerInvitationId=...
//     &status=C&offerHash=...&currencyAmt=1.00&transactionId=...&txnHash=...
//     &currencyName=cb&offerType=1&deviceType=Desktop&intergrationMethod=IFRAME
//
// Sécurité :
//   - txnHash  = md5(transactionId + AppSecret) → vérifie que le callback vient de RapidoReach
//   - offerHash = md5(transactionId + AppKey)
//   - Réponse attendue : « 1 » (traité) ou « 0 » (à re-tenter, max 3 fois).
//   - IP à whitelister côté serveur (fournies par RapidoReach) : 161.97.78.55,
//     173.212.227.149, 75.119.139.250, 75.119.139.251
//
// Commandes (cmd / status) :
//   C = complete      → crédit (currencyAmt, négatif si chargeback)
//   F = screenout     → crédit partiel (screenout reward, via currencyAmt)
//   P = overquota     → aucun crédit (répondre 1)
//   R = reconciliation / reversal → annulation (retrait des points)
"use strict";
const crypto = require("crypto");

const md5 = (s) => crypto.createHash("md5").update(String(s)).digest("hex");

function status(appId, appKey, appSecret) {
  if (!appId || !appKey || !appSecret) return "not_configured";
  return "ok";
}

// ── Offerwall / Rewards Center — intégration iframe officielle (widget JS) ──
// Doc : docs.rapidoreach.com/docs/v2/sdk/javascriptwidget — le widget rend l'offerwall
// (sondages + offres) dans un conteneur ; RapidoReach génère lui-même le UID signé à
// partir de l'end-user ID transmis, et les callbacks référencent ce même end-user ID.
// Aucun secret côté client (seul l'App ID public est embarqué par le script).
function widget({ appId, userId }) {
  const app_id = appId || process.env.RAPIDOREACH_APP_ID || "";
  if (!app_id) return { ok: false, error: "RapidoReach : app_id manquant (RAPIDOREACH_APP_ID)" };
  if (!userId) return { ok: false, error: "RapidoReach : utilisateur manquant" };
  return {
    ok: true,
    scriptUrl: "https://www.rapidoreach.com/ofw/rapidoreach-widget.min.js",
    appId: app_id,
    endUserId: String(userId),
    container: "#rapidoreach-offerwall",
    height: "760px",
    loaderText: "Chargement des sondages et offres…",
  };
}

// Traitement du callback de récompense RapidoReach.
// Retourne { code, credited, transaction, reason, respond } — respond = "1" ou "0".
function processRewardCallback({ params, cfg, skp, mainDb, ledger, notify, appKey, appSecret, resolveUser }) {
  const p = params || {};
  const event = {
    ts: new Date().toISOString(),
    kind: "rapidoreach_callback",
    params: { ...p },
    decision: null,
  };
  const pushEvent = (decision) => {
    event.decision = decision;
    skp.webhookEvents.push(event);
    if (skp.webhookEvents.length > 500) skp.webhookEvents = skp.webhookEvents.slice(-500);
    skp.save();
  };

  const transactionId = p.transactionId || p.transaction_id || null;
  let endUserId = p.endUserId || p.end_user_id || p.user_id || p.userId || null;
  const cmd = String(p.cmd || p.status || "").toUpperCase();
  const amount = parseFloat(p.amt != null ? p.amt : 0);
  const currencyAmt = parseFloat(p.currencyAmt != null ? p.currencyAmt : 0);
  const offerName = p.offerInvitationId ? `RapidoReach — ${p.offerInvitationId}` : "RapidoReach";

  if (!transactionId || !endUserId) {
    pushEvent("missing_params");
    return { code: "missing_params", reason: "transactionId/endUserId manquants", respond: "0" };
  }

  // ── Vérification des signatures (appKey + appSecret) ──
  if (appSecret && p.txnHash) {
    const expectedTxn = md5(transactionId + appSecret);
    if (String(p.txnHash).toLowerCase() !== expectedTxn) {
      pushEvent("bad_hash");
      return { code: "bad_hash", reason: "txnHash invalide", respond: "0" };
    }
  }
  if (appKey && p.offerHash) {
    const expectedOffer = md5(transactionId + appKey);
    if (String(p.offerHash).toLowerCase() !== expectedOffer) {
      pushEvent("bad_hash_offer");
      return { code: "bad_hash_offer", reason: "offerHash invalide", respond: "0" };
    }
  }

  // ── Identifiant partenaire : alias opaque → compte réel (après signatures) ──
  const resolvedUser = typeof resolveUser === "function" ? resolveUser(endUserId) : { userId: endUserId, status: "raw" };
  if (resolvedUser.status === "revoked") {
    pushEvent("revoked_ext_id");
    skp.securityLog.push({ ts: new Date().toISOString(), event: "revoked_ext_id", user_id: String(endUserId || ""), transaction_id: transactionId, sourceIp: p._sourceIp || null });
    skp.save();
    return { code: "revoked_ext_id", reason: "identifiant partenaire révoqué — aucun crédit", respond: "0" };
  }
  if (resolvedUser.userId) endUserId = resolvedUser.userId;

  // ── Reversals / chargebacks ──
  if (cmd === "R") {
    const cancelled = ledger.cancelTransaction(skp, mainDb, {
      userId: endUserId,
      pointsType: "virtual",
      externalTransactionId: transactionId,
      reason: "Chargeback RapidoReach",
      partner: "rapidoreach",
      externalOfferId: p.offerInvitationId || null,
    });
    pushEvent(cancelled.cancelled ? "reversed" : "reversal_failed:" + (cancelled.error || ""));
    if (cancelled.cancelled && notify) notify(endUserId, "annulation", "Annulation de récompense", `Récompense RapidoReach annulée (${offerName}).`);
    return { code: cancelled.cancelled ? "reversed" : "reversal_failed", respond: "1" };
  }

  // ── Overquota / screenout : aucun crédit (ou partiel) ──
  if (cmd === "P") {
    pushEvent("overquota");
    return { code: "overquota", respond: "1" };
  }

  const isComplete = cmd === "C";
  const isScreenout = cmd === "F";

  // Montant en points : currencyAmt est le payout EN MONNAIE VIRTUELLE déjà calculé
  // par RapidoReach (conversion configurée sur leur panel). À défaut, on convertit
  // amt (USD) avec le taux virtuel du site (100 pts/$).
  let points = Math.trunc(Number(currencyAmt) || 0);
  if (!points && amount > 0) {
    const rate = Number((cfg && cfg.virtualPointsRate) || 0) || 100;
    points = Math.trunc(amount * rate);
  }

  if (!isComplete && !isScreenout) {
    pushEvent("unknown_cmd:" + cmd);
    return { code: "unknown_cmd", reason: "commande inconnue: " + cmd, respond: "0" };
  }

  if (points <= 0) {
    pushEvent("no_points");
    return { code: "no_points", reason: "montant nul ou négatif — aucun crédit", respond: "1" };
  }

  const res = ledger.createTransaction(skp, mainDb, {
    userId: endUserId,
    pointsType: "virtual",
    amount: points,
    reason: isScreenout ? `Récompense partielle (screenout) — ${offerName}` : `Sondage terminé — ${offerName}`,
    source: "rapidoreach_reward",
    partner: "rapidoreach",
    externalTransactionId: transactionId,
    externalOfferId: p.offerInvitationId || null,
    metadata: { cmd, amount, currencyAmt, offerHash: p.offerHash, deviceType: p.deviceType, integrationMethod: p.intergrationMethod },
  });

  pushEvent(res.created ? "credited" : res.duplicate ? "duplicate" : "failed:" + (res.error || ""));

  if (res.created && notify) {
    notify(endUserId, "gain", "Points virtuels crédités", `+${points} points virtuels (RapidoReach${isScreenout ? " — partiel" : ""})`);
  }
  return {
    code: res.created ? "credited" : res.duplicate ? "duplicate" : "failed",
    transaction: res.transaction,
    points: res.created ? points : null,
    reason: res.error || null,
    respond: "1",
  };
}

module.exports = { status, widget, processRewardCallback };