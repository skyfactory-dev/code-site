// Envoie toutes les URL du sitemap à IndexNow (Bing, Yandex, Seznam, Naver).
// Utilisation (une fois le site déployé) : npm run indexnow
// La clé est le fichier public/<clé>.txt (nom du fichier = contenu = clé).
"use strict";
const fs = require("fs");
const path = require("path");

const ROOT = path.join(__dirname, "..");
const PUBLIC = path.join(ROOT, "public");
const SITE = "https://skyfactory.apps.bot-hosting.cloud";

function findKey() {
  const files = fs.readdirSync(PUBLIC).filter((f) => /^[a-f0-9]{32}\.txt$/i.test(f));
  if (!files.length) throw new Error("Fichier clé IndexNow introuvable dans public/ (32 caractères hexadécimaux + .txt)");
  const file = files[0];
  const key = file.replace(/\.txt$/i, "");
  const content = fs.readFileSync(path.join(PUBLIC, file), "utf8").trim();
  if (content !== key) throw new Error("Le contenu du fichier clé IndexNow doit être égal au nom du fichier");
  return key;
}

(async () => {
  const key = findKey();
  const xml = fs.readFileSync(path.join(PUBLIC, "sitemap.xml"), "utf8");
  const urls = [...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1].trim());
  if (!urls.length) throw new Error("Aucune URL dans sitemap.xml");
  const body = {
    host: SITE.replace(/^https?:\/\//, ""),
    key,
    keyLocation: SITE + "/" + key + ".txt",
    urlList: urls,
  };
  console.log("IndexNow : envoi de " + urls.length + " URL à api.indexnow.org…");
  const res = await fetch("https://api.indexnow.org/indexnow", {
    method: "POST",
    headers: { "Content-Type": "application/json; charset=utf-8" },
    body: JSON.stringify(body),
  });
  console.log("Réponse IndexNow : HTTP " + res.status + (res.ok ? " (envoyé)" : " (échec)"));
  if (!res.ok) process.exitCode = 1;
})().catch((e) => { console.error("IndexNow erreur :", e.message); process.exitCode = 1; });
