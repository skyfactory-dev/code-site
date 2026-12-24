// ══════════════════════════════════════════════════════════════════
//  TURSO-ADMIN — inspecter / restaurer / purger la table app_json_store
//  du stockage cloud Turso, SANS redémarrer le serveur.
//
//  Usage :
//    node scripts/turso-admin.js list                     → clés + tailles + updated_at
//    node scripts/turso-admin.js inspect [key]            → détail d'une clé (ou résumé global)
//    node scripts/turso-admin.js dump [key] [out.json]    → export JSON (une clé ou toutes)
//    node scripts/turso-admin.js restore <file.json> [key]→ importe un fichier dans une clé (upsert)
//    node scripts/turso-admin.js purge <key> --yes        → SUPPRIME une clé (confirmation obligatoire)
//
//  Clés par défaut dérivées du nom de fichier :
//    data/database.json → main · data/acting-database.json → acting · data/tourn-database.json → tournament
//    data/skypointy-database.json → skypointy · data/mail-database.json → mail
//
//  ⚠️ Le serveur en cours garde sa copie en mémoire : une modification directe de
//  Turso ne sera vue par le serveur qu'après redémarrage, et une écriture serveur
//  ultérieure écrasera la clé modifiée. Privilégiez ces opérations serveur arrêté.
// ══════════════════════════════════════════════════════════════════
"use strict";
const fs = require("fs");
const path = require("path");
const { createClient } = require("@libsql/client");
const { translateSql } = require("../services/turso-store");

function env(k) {
  if (process.env[k]) return process.env[k];
  try {
    const s = fs.readFileSync(path.join(process.cwd(), ".env"), "utf8");
    const m = s.match(new RegExp("^" + k + "=(.*)$", "m"));
    return m ? m[1].trim() : "";
  } catch { return ""; }
}

const KEY_FROM_FILE = {
  "database.json": "main",
  "acting-database.json": "acting",
  "tourn-database.json": "tournament",
  "skypointy-database.json": "skypointy",
  "mail-database.json": "mail",
};
const VALID_KEY = /^[a-z0-9_-]+$/i;

function usage() {
  console.log(`Usage:
  node scripts/turso-admin.js list
  node scripts/turso-admin.js inspect [key]
  node scripts/turso-admin.js dump [key] [out.json]
  node scripts/turso-admin.js restore <file.json> [key]
  node scripts/turso-admin.js purge <key> --yes`);
}

async function main() {
  const url = env("TURSO_DATABASE_URL");
  const token = env("TURSO_AUTH_TOKEN");
  if (!url || !token) {
    console.error("❌ TURSO_DATABASE_URL / TURSO_AUTH_TOKEN absents du .env — rien à faire.");
    process.exit(1);
  }
  const client = createClient({ url, authToken: token });
  const [, , cmd, a, b, c] = process.argv;

  const table = "app_json_store";
  const exec = (sql, args = []) => client.execute({ sql: translateSql(sql), args });

  switch (cmd) {
    case "list": {
      const r = await exec(`SELECT storage_key, length(data) AS size, updated_at FROM ${table} ORDER BY storage_key`);
      if (!r.rows.length) { console.log("(aucune clé dans app_json_store)"); break; }
      const total = r.rows.reduce((s, x) => s + (Number(x.size) || 0), 0);
      for (const row of r.rows) console.log(String(row.storage_key).padEnd(12), String(row.size).padStart(9), "octets |", row.updated_at || "—");
      console.log("Total :", total.toLocaleString("fr-FR"), "octets");
      break;
    }
    case "inspect": {
      const r = await exec(`SELECT storage_key, data, length(data) AS size, updated_at FROM ${table} ORDER BY storage_key`);
      const rows = r.rows;
      if (!rows.length) { console.log("(aucune clé)"); break; }
      const pick = a ? String(a) : null;
      for (const row of rows) {
        const key = String(row.storage_key);
        if (pick && key !== pick) continue;
        let data = row.data;
        if (typeof data === "string") { try { data = JSON.parse(data); } catch {} }
        const summarize = (o) => {
          if (!o || typeof o !== "object") return "";
          const parts = [];
          if (Array.isArray(o.users)) parts.push(o.users.length + " users");
          if (o.users && typeof o.users === "object" && !Array.isArray(o.users)) parts.push(Object.keys(o.users).length + " users");
          if (Array.isArray(o.mailboxes)) parts.push(o.mailboxes.map((b) => b.address).join(", "));
          if (Array.isArray(o.messages)) parts.push(o.messages.length + " messages");
          if (Array.isArray(o.transactions)) parts.push(o.transactions.length + " transactions");
          if (Array.isArray(o.rewards)) parts.push(o.rewards.length + " rewards");
          if (Array.isArray(o.audit)) parts.push(o.audit.length + " audits");
          if (Array.isArray(o.webhookEvents)) parts.push(o.webhookEvents.length + " webhookEvents");
          return parts.join(" · ");
        };
        console.log(`── ${key} (${row.size} octets, ${row.updated_at || "?"})`);
        console.log("   " + (summarize(data) || JSON.stringify(data).slice(0, 200)));
      }
      if (pick && !rows.some((r) => String(r.storage_key) === pick)) console.log(`❌ Clé « ${pick} » introuvable.`);
      break;
    }
    case "dump": {
      const key = a ? String(a) : null;
      const out = b || (key ? key + ".json" : "app_json_store-dump.json");
      const r = await exec(`SELECT storage_key, data FROM ${table}${key ? " WHERE storage_key = $1" : ""} ORDER BY storage_key`, key ? [key] : []);
      if (!r.rows.length) { console.error(`❌ Aucune donnée${key ? " pour « " + key + " »" : ""}.`); process.exit(1); }
      let payload;
      if (key) {
        let data = r.rows[0].data;
        if (typeof data === "string") { try { data = JSON.parse(data); } catch {} }
        payload = data;
      } else {
        payload = {};
        for (const row of r.rows) {
          let data = row.data;
          if (typeof data === "string") { try { data = JSON.parse(data); } catch {} }
          payload[String(row.storage_key)] = data;
        }
      }
      fs.writeFileSync(path.join(process.cwd(), out), JSON.stringify(payload, null, 2));
      console.log(`✅ Export ${r.rows.length} clé(s) → ${out} (${fs.statSync(path.join(process.cwd(), out)).size} octets)`);
      break;
    }
    case "restore": {
      const file = a;
      if (!file) { usage(); process.exit(1); }
      if (!fs.existsSync(file)) { console.error("❌ Fichier introuvable :", file); process.exit(1); }
      let data;
      try { data = JSON.parse(fs.readFileSync(file, "utf8")); }
      catch (e) { console.error("❌ JSON invalide :", e.message); process.exit(1); }
      let key = b ? String(b) : KEY_FROM_FILE[path.basename(file)] || null;
      if (!key) { console.error("❌ Indiquez la clé (2e argument) — aucun mapping connu pour « " + path.basename(file) + " »."); process.exit(1); }
      if (!VALID_KEY.test(key)) { console.error("❌ Clé invalide :", key); process.exit(1); }
      await exec(
        `INSERT INTO ${table} (storage_key, data, updated_at) VALUES ($1, $2, strftime('%Y-%m-%dT%H:%M:%fZ','now'))
         ON CONFLICT (storage_key) DO UPDATE SET data = EXCLUDED.data, updated_at = EXCLUDED.updated_at`,
        [key, JSON.stringify(data)],
      );
      console.log(`✅ Clé « ${key} » restaurée depuis ${file} (${JSON.stringify(data).length} octets).`);
      console.log("⚠️ Le serveur en cours garde sa copie en mémoire — redémarrez-le pour recharger cette clé depuis Turso.");
      break;
    }
    case "purge": {
      const key = a;
      if (!key) { usage(); process.exit(1); }
      if (!VALID_KEY.test(key)) { console.error("❌ Clé invalide :", key); process.exit(1); }
      const yes = b === "--yes" || c === "--yes";
      if (!yes) {
        console.error(`⚠️  Suppression définitive de « ${key} ». Confirmez avec :  purge ${key} --yes`);
        process.exit(1);
      }
      const r = await exec(`DELETE FROM ${table} WHERE storage_key = $1`, [key]);
      console.log(r.rowsAffected > 0 ? `✅ Clé « ${key} » supprimée (${r.rowsAffected} ligne).` : `ℹ️ Clé « ${key} » absente — rien à supprimer.`);
      console.log("⚠️ Le serveur en cours réimportera cette clé depuis son fichier local au prochain redémarrage.");
      break;
    }
    default:
      usage();
      process.exit(1);
  }
  try { await client.close(); } catch {}
}

main().catch((e) => { console.error("❌", e.message); process.exit(1); });