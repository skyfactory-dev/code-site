// Skypointy — calculs monétaires précis.
// Tous les montants monétaires sont en CENTIMES entiers ; les POINTS peuvent être
// fractionnaires à 2 décimales (règle : points fractionnaires partout — un ajustement
// de 12,5 points est crédité 12,50 ; les conversions appliquent round2).
"use strict";

// Parse une valeur décimale (string ou number) en centimes entiers, sans flottant.
function parseCents(v) {
  if (v === null || v === undefined || v === "") return 0;
  const s = String(v).trim();
  const m = s.match(/^(-?)(\d+)(?:[.,](\d{1,2}))?$/);
  if (!m) {
    const n = Number(s);
    if (!Number.isFinite(n)) return 0;
    return Math.round(n * 100);
  }
  const sign = m[1] === "-" ? -1 : 1;
  const int = parseInt(m[2], 10) || 0;
  const frac = m[3] ? parseInt(m[3].padEnd(2, "0").slice(0, 2), 10) : 0;
  return sign * (int * 100 + frac);
}

// a*b/c avec arrondi BigInt selon la règle (floor | ceil | round).
function mulDiv(a, b, c, rule) {
  const A = BigInt(a), B = BigInt(b), C = BigInt(c);
  if (C === 0n) return 0;
  const neg = (A < 0n) !== (B < 0n);
  const num = A * B * (neg ? -1n : 1n);
  const q = num / C;
  const r = num % C;
  let res = q;
  if (r !== 0n) {
    if (rule === "ceil") res = q + 1n;
    else if (rule === "round") res = (r * 2n >= C) ? q + 1n : q;
    // floor : res = q
  }
  res *= (neg ? -1n : 1n);
  const n = Number(res);
  return Number.isSafeInteger(n) ? n : (neg ? -Number.MAX_SAFE_INTEGER : Number.MAX_SAFE_INTEGER);
}

// Arrondit à 2 décimales (points fractionnaires).
function round2(n) {
  return Math.round((Number(n) || 0) * 100) / 100;
}

// Arrondit un nombre de points à 2 décimales selon la règle configurée.
function roundPoints(n, rule) {
  const v = (Number(n) || 0) * 100;
  const r = rule || "floor";
  let x;
  if (r === "ceil") x = Math.ceil(v);
  else if (r === "round") x = Math.round(v);
  else x = Math.floor(v);
  return x / 100;
}

function formatPoints(n) {
  const v = Number(n) || 0;
  return v.toLocaleString("fr-FR", { maximumFractionDigits: 2 });
}

function formatCents(cents) {
  const c = Number(cents) || 0;
  const sign = c < 0 ? "-" : "";
  const abs = Math.abs(c);
  return sign + "$" + (abs / 100).toLocaleString("fr-FR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function nowIso() {
  return new Date().toISOString();
}

module.exports = { parseCents, mulDiv, round2, roundPoints, formatPoints, formatCents, nowIso };
