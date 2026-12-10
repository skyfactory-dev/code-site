// Skypointy — configuration centrale de conversion (règle 32/33).
// Rien n'est hardcodé dans les composants : toute valeur passe par ici,
// stockée dans la base (modifiable par l'admin, jamais dans le frontend).
"use strict";

const DEFAULTS = {
  purchasedPointsRate: 100,   // points achetés pour 1 $
  virtualPointsRate: 100,     // GAIN : points virtuels crédités pour 1 $ de revenu réseau (règle : 1 $ = 100 pts)
  rewardPointsRate: 130,      // PRIX RÉCOMPENSE fixe : points par 1 $ de valeur de récompense (10 $ → 1 300 pts)
  // ── Répartition par compte partenaire (base de référence : 1 $ = 100 pts) ──
  // CPX normal : facteur principal 45, facteur bonus 15 dans le panel CPX ;
  // le serveur applique ces parts, il ne refait pas la conversion du panel.
  cpxSharePercent: 45,        // CPX normal : 45 % → 45 pts/$ à l'utilisateur, 55 pts/$ pour Skypointy
  cpxBonusSharePercent: 15,   // CPX normal, type=bonus : 15 % → 15 pts/$
  // CPX CTR (compte dédié) : facteur principal 10, facteur bonus 10.
  ctrSharePercent: 10,        // CTR : 10 % → 10 pts/$ au contributeur, 90 pts/$ pour Skypointy
  ctrBonusSharePercent: 10,   // CTR, type=bonus : 10 % → 10 pts/$
  marginPercentage: 0,        // conservé pour rétro-compatibilité — plus utilisé dans le prix récompense (fixe)
  commissionPercentage: 0,    // idem
  roundingRule: "floor",      // floor | ceil | round
  // Échelle de niveaux par défaut : une base neuve (ou sans `levels`) doit rester
  // utilisable — sans ce tableau, /me plantait sur `levels[0]`.
  levels: [
    { level: 1, name: "Débutant", threshold: 0 },
    { level: 2, name: "Explorateur", threshold: 1000 },
    { level: 3, name: "Actif", threshold: 5000 },
    { level: 4, name: "Expert", threshold: 15000 },
    { level: 5, name: "Premium", threshold: 50000 },
  ],
};

function getConfig(skp) {
  // skp.config EST la configuration (stockée dans la base, modifiable par l'admin).
  const c = Object.assign({}, DEFAULTS, skp.config || {});
  if (!Array.isArray(c.levels) || !c.levels.length) c.levels = DEFAULTS.levels;
  if (!Array.isArray(c.pointsPackages)) c.pointsPackages = [];
  return c;
}

// ── Arithmétique des points : ENTIÈRE (BigInt), jamais de flottant ──────────
// Un montant est en centimes, un taux en centièmes (« 100 pts/$ » → 10000,
// « 10 % » → 1000). Toute conversion passe par ces entiers : 10 % de 1 $ donne
// 10 pts exactement pour CPX comme pour TheoremReach — aucun arrondi
// flottant du type 21,149999… → 21,14, et aucune division entière qui
// ramènerait une petite récompense (0,35 $) à 0 point.
const HUNDRED = 100n;

function rateHundredths(v, fallback) {
  const n = Number(v);
  const rate = Number.isFinite(n) ? n : fallback;
  return BigInt(Math.round(rate * 100));
}

// num / den arrondi selon la règle (floor | ceil | round), en BigInt.
function divRounded(num, den, rule) {
  if (den === 0n) return 0n;
  const neg = num < 0n;
  const n = neg ? -num : num;
  let q = n / den;
  const r = n % den;
  if (r !== 0n) {
    if (rule === "ceil") q += 1n;
    else if (rule === "round" && r * 2n >= den) q += 1n;
  }
  return neg ? -q : q;
}

// points = (cents / 100) × (rate points/$) × (share / 100)
// → numérateur en 10⁻⁸ de point ; on arrondit au centième de point (2 décimales).
// rateH = taux en centièmes, shareH = part en centièmes de pourcent (10000 = 100 %).
function pointsFromCents(cents, rateH, shareH, rule) {
  const c = BigInt(Math.round(Number(cents) || 0));
  const num = c * rateH * (shareH == null ? 10000n : shareH);
  return Number(divRounded(num, 1000000n, rule || "floor")) / 100;
}

// Prix d'une récompense d'une valeur donnée (centimes) : taux FIXE indépendant de
// la marge — points = rewardPointsRate × valeur en $ (règle : 10 $ → 1 300 pts).
function virtualPointsForReward(cfg, valueCents) {
  return pointsFromCents(valueCents, rateHundredths(cfg.rewardPointsRate, DEFAULTS.rewardPointsRate), 10000n, cfg.roundingRule);
}

// Valeur (centimes) que représentent des points virtuels (sens inverse, taux fixe).
function rewardValueOfPoints(cfg, points) {
  const rateH = rateHundredths(cfg.rewardPointsRate, DEFAULTS.rewardPointsRate);
  const cents = divRounded(BigInt(Math.round((Number(points) || 0) * 100)) * HUNDRED, rateH, "floor");
  return Number(cents) / 100;
}

// Points achetés correspondant à un montant en centimes.
function purchasedPointsForCents(cfg, cents) {
  return pointsFromCents(cents, rateHundredths(cfg.purchasedPointsRate, 0), 10000n, cfg.roundingRule);
}

// Points virtuels crédités pour un revenu partenaire (centimes) au taux normal.
function virtualPointsForRevenue(cfg, currencyCents) {
  return pointsFromCents(currencyCents, rateHundredths(cfg.virtualPointsRate, 0), 10000n, cfg.roundingRule);
}

// Points d'un contributeur : même calcul, multiplié par SA part (10 % par défaut).
// Arrondi au centième de point (jamais de troncature à l'entier) : 1 $ → 10 pts,
// 0,35 $ → 3,5 pts, 0,01 $ → 0,1 pt. Les montants « 0,05 » et « 0.05 » sont
// équivalents (parseCents).
function ctrPointsForRevenue(cfg, currencyCents, sharePercent) {
  const share = sharePercent == null ? cfg.ctrSharePercent : sharePercent;
  const s = Number(share);
  const shareH = BigInt(Math.round((Number.isFinite(s) && s > 0 ? s : DEFAULTS.ctrSharePercent) * 100));
  return pointsFromCents(currencyCents, rateHundredths(cfg.virtualPointsRate, 0), shareH, "round");
}

// Niveau + progression d'un utilisateur (basé sur les points virtuels gagnés cumulés).
function levelForEarned(cfg, earnedVirtual) {
  const levels = Array.isArray(cfg.levels) && cfg.levels.length
    ? cfg.levels
    : (Array.isArray(DEFAULTS.levels) && DEFAULTS.levels.length ? DEFAULTS.levels : [{ level: 1, name: "Débutant", threshold: 0 }]);
  const ev = Number(earnedVirtual) || 0;
  let cur = levels[0] || { level: 1, name: "Débutant", threshold: 0 };
  for (const l of levels) {
    if (ev >= Number(l.threshold)) cur = l;
  }
  const next = levels.find((l) => Number(l.threshold) > Number(cur.threshold)) || null;
  let progress = 0;
  if (next) {
    const span = Number(next.threshold) - Number(cur.threshold);
    const into = ev - Number(cur.threshold);
    progress = span > 0 ? Math.min(100, Math.floor((into / span) * 100)) : 0;
  } else {
    progress = 100;
  }
  return { level: cur, next, progress, earned: ev };
}

module.exports = { getConfig, pointsFromCents, virtualPointsForReward, rewardValueOfPoints, purchasedPointsForCents, virtualPointsForRevenue, ctrPointsForRevenue, levelForEarned, DEFAULTS };
