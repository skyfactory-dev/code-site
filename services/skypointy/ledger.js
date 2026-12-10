// Skypointy — ledger de points (règles 14/15/19/26).
// Deux monnaies séparées : purchased / virtual. Chaque opération écrit une
// transaction immuable avec solde avant/après. Idempotence par ID externe.
"use strict";
const crypto = require("crypto");
const { nowIso, round2 } = require("./money");

const TYPES = { purchased: "purchased", virtual: "virtual" };
const STATUS = { pending: "pending", completed: "completed", cancelled: "cancelled", failed: "failed" };

function uid() {
  return crypto.randomUUID();
}

// État d'un utilisateur (soldes + stats) — créé à la demande.
function userState(skp, userId, mainUser) {
  if (!skp.users[userId]) {
    const name = mainUser && (mainUser.name || mainUser.email) ? (mainUser.name || mainUser.email) : String(userId);
    skp.users[userId] = {
      userId,
      name,
      purchased: 0,
      virtual: 0,
      earnedVirtual: 0,
      surveysDone: 0,
      rewardsRedeemed: 0,
      profile: {},
      createdAt: nowIso(),
      lastActiveAt: nowIso(),
      status: "active",
    };
  }
  return skp.users[userId];
}

function save(skp) {
  skp.updatedAt = nowIso();
  skp.save();
}

// Recherche une transaction par ID externe (idempotence anti-double récompense).
function findByExternal(skp, userId, externalTransactionId, pointsType) {
  if (!externalTransactionId) return null;
  return (skp.transactions || []).find(
    (t) =>
      t.user_id === userId &&
      t.points_type === pointsType &&
      t.external_transaction_id === String(externalTransactionId)
  ) || null;
}

// Recherche l'annulation d'une transaction (empêche la double annulation).
function findCancellationOf(skp, originalId) {
  return (skp.transactions || []).find(
    (t) => t.original_transaction_id === originalId && (t.reason || "").toLowerCase().includes("annulation")
  ) || null;
}

/**
 * Crée une transaction ledger.
 * @param {object} o { userId, pointsType, amount, reason, source, partner,
 *   externalTransactionId, externalOfferId, status, originalTransactionId, metadata }
 * Retourne { created, transaction, duplicate }.
 */
function createTransaction(skp, mainDb, o) {
  const pointsType = o.pointsType === TYPES.purchased ? TYPES.purchased : TYPES.virtual;
  const userId = o.userId;
  const mainUser = mainDb ? (mainDb.users || []).find((u) => u.id === userId) : null;
  const st = userState(skp, userId, mainUser);

  // Idempotence : une même récompense externe ne peut être créditée qu'une fois.
  if (o.externalTransactionId) {
    const existing = findByExternal(skp, userId, o.externalTransactionId, pointsType);
    if (existing) {
      return { created: false, duplicate: true, transaction: existing };
    }
  }

  const amount = round2(Number(o.amount));
  if (amount === 0 && o.source !== "adjustment") {
    return { created: false, duplicate: false, transaction: null, error: "montant nul" };
  }
  const balanceKey = pointsType === TYPES.purchased ? "purchased" : "virtual";
  const before = Number(st[balanceKey]) || 0;
  const after = round2(before + amount);
  if (after < 0 && o.source !== "adjustment") {
    return { created: false, duplicate: false, transaction: null, error: "solde insuffisant" };
  }
  st[balanceKey] = after;
  // earnedVirtual = points VIRTUEUX GAGNÉS (sondages/offres) — pilote le niveau.
  // Les ajustements admin, remboursements et crédits OAuth de restitution ne sont
  // PAS des gains : ils ne doivent jamais gonfler le niveau (bug corrigé).
  // group_refund : remboursement d'une cagnotte annulée/expirée — rendre ses
  // points ne doit jamais faire monter le niveau (comme un remboursement).
  const NON_GAIN_SOURCES = new Set(["adjustment", "reward_refund", "oauth_refund", "group_refund"]);
  if (pointsType === TYPES.virtual && amount > 0 && !NON_GAIN_SOURCES.has(o.source)) {
    st.earnedVirtual = round2(Number(st.earnedVirtual || 0) + amount);
  }
  st.lastActiveAt = nowIso();

  const tx = {
    id: uid(),
    user_id: userId,
    points_type: pointsType,
    amount,
    balance_before: before,
    balance_after: after,
    reason: o.reason || "",
    source: o.source || "system",
    partner: o.partner || null,
    external_transaction_id: o.externalTransactionId ? String(o.externalTransactionId) : null,
    external_offer_id: o.externalOfferId ? String(o.externalOfferId) : null,
    transaction_status: o.status || STATUS.completed,
    created_at: nowIso(),
    original_transaction_id: o.originalTransactionId || null,
    metadata: o.metadata || {},
  };
  skp.transactions.push(tx);
  save(skp);
  return { created: true, duplicate: false, transaction: tx };
}

/**
 * Annulation d'une récompense : trouve l'originale, vérifie, crée une
 * transaction négative liée, conserve l'originale. Une seule annulation max.
 */
function cancelTransaction(skp, mainDb, { userId, pointsType, originalId, externalTransactionId, reason, partner, externalOfferId }) {
  const type = pointsType === TYPES.purchased ? TYPES.purchased : TYPES.virtual;
  let original = null;
  if (originalId) original = (skp.transactions || []).find((t) => t.id === originalId);
  if (!original && externalTransactionId) {
    original = findByExternal(skp, userId, externalTransactionId, type);
  }
  if (!original) return { cancelled: false, error: "transaction originale introuvable" };
  if (original.user_id !== userId) return { cancelled: false, error: "transaction d'un autre utilisateur" };

  const existingCancel = findCancellationOf(skp, original.id);
  if (existingCancel) return { cancelled: false, duplicate: true, transaction: existingCancel };

  const amount = -Math.abs(Number(original.amount) || 0);
  if (amount === 0) return { cancelled: false, error: "transaction originale de montant nul" };

  const res = createTransaction(skp, mainDb, {
    userId,
    pointsType: type,
    amount,
    reason: `Annulation — ${reason || original.reason || "récompense annulée"}`,
    source: "cancellation",
    partner: partner || original.partner,
    externalTransactionId: externalTransactionId ? "rev-" + String(externalTransactionId) : null,
    externalOfferId: externalOfferId || original.external_offer_id,
    status: STATUS.completed,
    originalTransactionId: original.id,
    metadata: { cancelledAmount: original.amount, originalReason: original.reason },
  });
  return { cancelled: res.created, duplicate: res.duplicate, transaction: res.transaction, error: res.error };
}

/**
 * Ajustement manuel par un admin — raison obligatoire, auteur enregistré.
 */
function adminAdjustment(skp, mainDb, { userId, pointsType, amount, reason, authorId, authorName }) {
  if (!reason || !String(reason).trim()) return { ok: false, error: "raison obligatoire" };
  const amt = round2(Number(amount));
  if (amt === 0) return { ok: false, error: "montant nul" };
  const res = createTransaction(skp, mainDb, {
    userId,
    pointsType: pointsType === TYPES.purchased ? TYPES.purchased : TYPES.virtual,
    amount: amt,
    reason: String(reason).trim(),
    source: "adjustment",
    status: STATUS.completed,
    metadata: { authorId, authorName },
  });
  return res.created ? { ok: true, transaction: res.transaction } : { ok: false, error: res.error || "échec" };
}

module.exports = { userState, createTransaction, cancelTransaction, adminAdjustment, findByExternal, TYPES, STATUS, uid };
