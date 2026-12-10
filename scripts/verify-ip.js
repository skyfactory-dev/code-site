#!/usr/bin/env node
// Vérification automatique de la résolution d'IP Skypointy (theoremIp).
// Teste le VRAI module services/skypointy/ip.js (source unique de vérité).
//
// Usage :  npm run verify-ip   (ou : node scripts/verify-ip.js)
// Exit :   0 = tout passe · 1 = échec réel
//
// Deux niveaux :
//  - Offline (sans réseau) : priorité X-Forwarded-For, détection privé/loopback,
//    passage direct des IP publiques.
//  - Live (ipify + ipwho.is) : l'IP locale se résout en IP publique réelle,
//    jamais loopback/privée ; pays géolocalisé affiché (informations).
//    Si le réseau est indisponible, les contrôles live sont SKIPPÉS (pas d'échec).
"use strict";

const ip = require("../services/skypointy/ip");

let failures = 0;
const results = [];

function check(name, ok, detail) {
  results.push({ name, ok, detail });
  if (!ok) failures++;
  console.log(`${ok ? "✅" : "❌"} ${name}${detail ? " — " + detail : ""}`);
}

function isPublicV4(ipStr) {
  const parts = String(ipStr || "").split(".").map(Number);
  return parts.length === 4 && parts.every((n) => Number.isInteger(n) && n >= 0 && n <= 255) && !ip.isPrivateIp(ipStr);
}

(async () => {
  console.log("══ Vérification de la résolution d'IP Skypointy (ip.js) ══\n");

  // ── 1. Contrôles OFFLINE ──
  console.log("── 1. Contrôles offline ──");

  // requestIp : priorité X-Forwarded-For
  check(
    "requestIp utilise X-Forwarded-For en priorité",
    ip.requestIp({ headers: { "x-forwarded-for": "92.184.100.7" }, ip: "::1" }) === "92.184.100.7"
  );
  // requestIp : premier élément d'une chaîne multiple
  check(
    "requestIp prend le premier élément de X-Forwarded-For",
    ip.requestIp({ headers: { "x-forwarded-for": "203.0.113.9, 10.0.0.1" }, ip: "::1" }) === "203.0.113.9"
  );
  // requestIp : repli sur req.ip
  check(
    "requestIp retombe sur req.ip sans X-Forwarded-For",
    ip.requestIp({ headers: {}, ip: "8.8.8.8" }) === "8.8.8.8"
  );
  // requestIp : retrait du préfixe IPv4-mappé
  check(
    "requestIp normalise ::ffff:",
    ip.requestIp({ headers: {}, ip: "::ffff:88.184.66.197" }) === "88.184.66.197"
  );

  // isPrivateIp
  check("isPrivateIp: 127.0.0.1 → privé", ip.isPrivateIp("127.0.0.1") === true);
  check("isPrivateIp: ::1 → privé", ip.isPrivateIp("::1") === true);
  check("isPrivateIp: localhost → privé", ip.isPrivateIp("localhost") === true);
  check("isPrivateIp: 10.0.0.5 → privé", ip.isPrivateIp("10.0.0.5") === true);
  check("isPrivateIp: 192.168.1.5 → privé", ip.isPrivateIp("192.168.1.5") === true);
  check("isPrivateIp: 172.16.0.1 → privé", ip.isPrivateIp("172.16.0.1") === true);
  check("isPrivateIp: 172.31.255.1 → privé", ip.isPrivateIp("172.31.255.1") === true);
  check("isPrivateIp: 172.32.0.1 → public", ip.isPrivateIp("172.32.0.1") === false);
  check("isPrivateIp: 8.8.8.8 → public", ip.isPrivateIp("8.8.8.8") === false);

  // theoremIp : IP publique passée telle quelle (aucun réseau requis)
  check(
    "theoremIp: IP publique passée telle quelle",
    (await ip.theoremIp({ headers: {}, ip: "8.8.8.8" })) === "8.8.8.8"
  );
  check(
    "theoremIp: X-Forwarded-For public honoré",
    (await ip.theoremIp({ headers: { "x-forwarded-for": "92.184.100.7" }, ip: "::1" })) === "92.184.100.7"
  );

  // ── 2. Contrôles LIVE (réseau) ──
  console.log("\n── 2. Contrôles live (ipify / ipwho.is) ──");
  const pub = await ip.serverPublicIp();

  if (!pub) {
    console.log("⚠️  ipify indisponible (réseau coupé ?) — contrôles live ignorés.");
  } else {
    check("serverPublicIp renvoie une IP publique valide", isPublicV4(pub), pub);

    for (const [label, req] of [
      ["requête locale ::1", { headers: {}, ip: "::1" }],
      ["requête locale 127.0.0.1", { headers: {}, ip: "127.0.0.1" }],
      ["IP privée 192.168.1.5", { headers: {}, ip: "192.168.1.5" }],
    ]) {
      const resolved = await ip.theoremIp(req);
      const ok = !ip.isPrivateIp(resolved) && resolved !== "127.0.0.1" && resolved !== "::1";
      check(`theoremIp (${label}) → IP publique, jamais loopback`, ok, resolved);
    }

    // Géolocalisation de l'IP transmise (information — pas d'assertion sur le pays).
    // Timer manuel nettoyé pour ne pas laisser de handle pendant l'arrêt (crash UV sous Windows).
    const ac = new AbortController();
    const t = setTimeout(() => ac.abort(), 6000);
    try {
      const r = await fetch("https://ipwho.is/" + encodeURIComponent(pub), { signal: ac.signal });
      const j = await r.json();
      console.log(`ℹ️  Pays géolocalisé de l'IP transmise (${pub}) : ${j && j.country_code ? j.country_code + " (" + (j.city || "") + ")" : "indisponible"}`);
    } catch (e) {
      console.log("ℹ️  Géolocalisation indisponible :", e.message);
    } finally {
      clearTimeout(t);
    }
  }

  // ── Résumé ──
  console.log("\n══ Résumé ══");
  console.log(`${results.length - failures}/${results.length} contrôles passés${failures ? " — " + failures + " ÉCHEC(S)" : ""}`);
  // Ne pas appeler process.exit() (assertion UV_HANDLE_CLOSING sous Windows) :
  // fixer le code de sortie et laisser la boucle d'événements se vider.
  process.exitCode = failures ? 1 : 0;
})();
