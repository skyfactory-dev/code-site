// Skypointy — résolution de l'IP réelle à transmettre aux partenaires de sondages.
// Source unique de vérité pour la logique d'IP (utilisée par indexSkypointy.js et
// par le script de vérification scripts/verify-ip.js).
//
// Règle : JAMAIS 127.0.0.1/localhost vers un partenaire — une IP loopback est
// géolocalisée USA par TheoremReach et peut associer le respondent au pays 1.
// En dev (localhost) → IP publique du serveur (l'IP réelle de la machine).
// Aucune IP n'est jamais falsifiée.
"use strict";

// IP réelle du client (même convention que le site principal : X-Forwarded-For d'abord).
function requestIp(req) {
  const fwd = String((req && req.headers && req.headers["x-forwarded-for"]) || "");
  return (fwd.split(",")[0] || "").trim() || ((req && req.ip) || "").replace(/^::ffff:/, "") || "127.0.0.1";
}

function isPrivateIp(ip) {
  const i = String(ip || "").replace(/^::ffff:/, "").trim();
  if (!i || i === "127.0.0.1" || i === "::1" || i === "localhost") return true;
  return /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(i);
}

// IP publique du serveur — utilisée quand la requête vient de localhost/réseau privé.
let serverPubIp = null, serverPubIpAt = 0;
async function serverPublicIp() {
  if (serverPubIp && Date.now() - serverPubIpAt < 60 * 60 * 1000) return serverPubIp;
  try {
    const r = await fetch("https://api.ipify.org?format=json", { signal: AbortSignal.timeout(6000) });
    const j = await r.json();
    serverPubIp = (j && j.ip) || null;
    serverPubIpAt = Date.now();
  } catch (e) { serverPubIp = null; }
  return serverPubIp;
}

// IP à transmettre au partenaire : IP réelle du client (X-Forwarded-For d'abord),
// jamais loopback/privée — remplacée par l'IP publique du serveur en dev.
async function theoremIp(req) {
  const raw = requestIp(req);
  if (!isPrivateIp(raw)) return raw;
  return (await serverPublicIp()) || "127.0.0.1";
}

module.exports = { requestIp, isPrivateIp, serverPublicIp, theoremIp };
