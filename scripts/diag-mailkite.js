// ══════════════════════════════════════════════════════════════════════════
//  DIAGNOSTIC ENVOI MAILKITE — à exécuter sur le workspace Replit
//    node .freebuff/diag-mailkite.js [destinataire]
//  Affiche UNIQUEMENT des informations non sensibles (présence/longueur des
//  clés, statuts, réponses). Ne loggue JAMAIS la valeur d'une clé.
//  Usage : après synchro du code + secrets remplis, vérifier le flux réel
//  d'envoi vers Gmail. Le destinataire par défaut est celui demandé.
// ══════════════════════════════════════════════════════════════════════════
"use strict";
const fs = require("fs");
const path = require("path");

function env(key) {
  if (process.env[key] !== undefined && process.env[key] !== "") return process.env[key];
  try {
    const s = fs.readFileSync(path.join(process.cwd(), ".env"), "utf8");
    const m = s.match(new RegExp("^" + key + "=(.*)$", "m"));
    return m ? m[1].trim() : "";
  } catch (e) { return ""; }
}

const mask = (k) => { const v = env(k); return v ? "PRÉSENTE (longueur " + v.length + ")" : "ABSENTE/VIDE"; };

const recipient = process.argv[2] || "noahmmichelspariez@gmail.com";
const FROM = env("MAIL_DOMAIN") ? "skykat@" + env("MAIL_DOMAIN") : "skykat@skyfactory.mailk.us";

console.log("════════ DIAGNOSTIC MAILKITE ════════");
console.log("MAIL_PROVIDER        :", env("MAIL_PROVIDER") || "(vide)");
console.log("MAIL_DOMAIN          :", env("MAIL_DOMAIN") || "(vide)");
console.log("MAILKITE_API_KEY     :", mask("MAILKITE_API_KEY"));
console.log("MAILKITE_WEBHOOK_SECRET :", mask("MAILKITE_WEBHOOK_SECRET"));
console.log("PUBLIC_BASE_URL      :", env("PUBLIC_BASE_URL") || "(vide)");
console.log("From testé           :", FROM);
console.log("Destinataire test    :", recipient);
console.log("");

// 1. Endpoint exact utilisé par le code (aucune redirection silencieuse ici)
const mk = require("../services/skymail/mailkite.js");
console.log("Endpoint du code     : " + mk.API_BASE + mk.SEND_PATH);

// 2. Sonde brute avec redirect:'manual' → révèle un éventuel 307/301 réel
async function probeRedirect() {
  try {
    const r = await fetch(mk.API_BASE + mk.SEND_PATH, {
      method: "POST",
      headers: { "Content-Type": "application/json", "Authorization": "Bearer x" },
      body: "{}",
      redirect: "manual",
    });
    const loc = r.headers.get("location") || "";
    const locSafe = loc.includes("?") ? loc.split("?")[0] + "?…" : loc;
    console.log("Sonde brute (clé x)  : statut " + r.status + " | Location: " + (locSafe || "(aucun)") + (r.status === 307 || r.status === 301 ? "  ← REDIRECTION DÉTECTÉE" : ""));
  } catch (e) { console.log("Sonde brute           : erreur réseau — " + e.message); }
}

// 3. Envoi réel via le code exact du projet (sendViaApi), avec la vraie clé.
//    Si la clé est absente, l'appel n'est pas fait (rien n'est envoyé).
async function realSend() {
  const key = env("MAILKITE_API_KEY");
  if (!key) {
    console.log("Envoi réel            : NON FAIT — MAILKITE_API_KEY absente");
    return;
  }
  console.log("Envoi réel en cours…  : from=" + FROM + " → " + recipient);
  const r = await mk.sendViaApi({
    from: FROM,
    to: [recipient],
    subject: "Diagnostic Skypointy—SkyMail " + new Date().toISOString().slice(0, 19),
    text: "Test de diagnostic du flux d'envoi SkyMail ↔ MailKite.",
  }, key);
  console.log("Réponse MailKite      : statut " + r.status + (r.ok ? " (202 attendu)" : " (échec)"));
  if (r.id) console.log("MailKite message ID   : " + r.id);
  if (r.error) console.log("Erreur exacte         : " + String(r.error).slice(0, 300));
  console.log(r.status === 307 || r.status === 404
    ? "⚠️ Réponse anormale pour l'endpoint officiel — vérifie l'URL et le code déployé."
    : "Statut conforme à l'API (401 = clé invalide, 202 = mis en file).");
}

(async () => {
  await probeRedirect();
  await realSend();
  console.log("════════ FIN ════════");
})();