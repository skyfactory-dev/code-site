// Tremendous — fournisseur de récompenses (cartes cadeaux) pour Skypointy.
// API v2 : POST /api/v2/orders — https://api.tremendous.com (prod) ou
// https://testflight.tremendous.com (test), authentification Bearer (clé API).
//
// Environnement :
//   TREMENDOUS_API_KEY      clé API Tremendous (jamais exposée au frontend)
//   TREMENDOUS_ENV          production | testflight (défaut: testflight)
//   TREMENDOUS_CAMPAIGN_ID  campagne Tremendous à utiliser (optionnel)
//   TREMENDOUS_FUNDING_SOURCE  "BALANCE" (défaut) ou id de la source de fonds
//
// Flux : l'utilisateur échange des points → debit ledger → order Tremendous
// (EMAIL delivery) → request marquée « delivered » avec l'order_id Tremendous.
"use strict";

const BASE = {
  production: "https://api.tremendous.com",
  testflight: "https://testflight.tremendous.com",
};

function env(k) {
  if (process.env[k]) return process.env[k];
  try {
    const fs = require("fs");
    const s = fs.readFileSync(require("path").join(process.cwd(), ".env"), "utf8");
    const m = s.match(new RegExp("^" + k + "=(.*)$", "m"));
    return m ? m[1].trim() : "";
  } catch { return ""; }
}

function status(apiKey) {
  return apiKey ? "ok" : "not_configured";
}

// Crée une récompense Tremendous (carte cadeau) pour un utilisateur.
// valueCents : valeur en centimes (USD). Retourne { ok, orderId, reward, error }.
async function createReward({ apiKey, recipientName, recipientEmail, valueCents, campaignId, fundingSource }) {
  if (!apiKey) return { ok: false, error: "Tremendous : clé API non configurée (TREMENDOUS_API_KEY)" };
  const mode = env("TREMENDOUS_ENV") === "production" ? "production" : "testflight";
  const dollars = (Number(valueCents) || 0) / 100;
  if (dollars <= 0) return { ok: false, error: "Tremendous : valeur nulle ou négative" };

  const payload = {
    payment: { funding_source_id: fundingSource || env("TREMENDOUS_FUNDING_SOURCE") || "BALANCE" },
    reward: {
      ...(campaignId || env("TREMENDOUS_CAMPAIGN_ID") ? { campaign_id: campaignId || env("TREMENDOUS_CAMPAIGN_ID") } : {}),
      value: { denomination: dollars, currency_code: "USD" },
      delivery: { method: "EMAIL", email: recipientEmail },
      recipient: { name: recipientName || recipientEmail },
    },
  };

  let raw;
  try {
    const ctrl = new AbortController();
    const to = setTimeout(() => ctrl.abort(), 20000);
    raw = await fetch(BASE[mode] + "/api/v2/orders", {
      method: "POST",
      headers: { Authorization: "Bearer " + apiKey, "Content-Type": "application/json" },
      body: JSON.stringify(payload),
      signal: ctrl.signal,
    });
    clearTimeout(to);
  } catch (e) {
    return { ok: false, error: "Tremendous : API injoignable (" + e.message + ")" };
  }
  const data = await raw.json().catch(() => ({}));
  if (!raw.ok) {
    return { ok: false, error: "Tremendous : " + (data.errors ? JSON.stringify(data.errors).slice(0, 200) : (data.error || raw.status + " " + raw.statusText)) };
  }
  const reward = (data.reward || {});
  return { ok: true, orderId: reward.id || data.id || null, reward: data, mode };
}

module.exports = { status, createReward };