// Préparation de la base persistante Replit (PostgreSQL) — table `app_json_store`.
//
// Table : app_json_store (storage_key text PRIMARY KEY, data jsonb, updated_at timestamptz)
// Contenu attendu (une ligne par base JSON) :
//   data/database.json              → storage key "main"        → data → updated_at
//   data/acting-database.json       → storage key "acting"      → data → updated_at
//   data/tourn-database.json        → storage key "tournament"  → data → updated_at
//   data/skypointy-database.json    → storage key "skypointy"   → data → updated_at
//
// Usage :
//   npm run replit-db            (lit DATABASE_URL depuis l'environnement ou .env)
//   DATABASE_URL=postgres://… npm run replit-db
//
// Le script crée la table si elle n'existe pas, puis fait un UPSERT de chaque fichier
// (INSERT ... ON CONFLICT DO UPDATE) afin que la base Replit reflète l'état local actuel.
"use strict";
require("dotenv").config();
const fs = require("fs");
const path = require("path");

const ROOT = path.join(__dirname, "..");
const STORES = [
  { file: path.join("data", "database.json"), key: "main" },
  { file: path.join("data", "acting-database.json"), key: "acting" },
  { file: path.join("data", "tourn-database.json"), key: "tournament" },
  { file: path.join("data", "skypointy-database.json"), key: "skypointy" },
];

async function main() {
  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) {
    console.log("ℹ️  DATABASE_URL absent — rien à faire en local. Lancer ce script sur Replit (Replit injecte DATABASE_URL).");
    console.log("   Sinon : DATABASE_URL=postgres://user:pass@host:5432/db npm run replit-db");
    process.exitCode = 0;
    return;
  }

  const { Pool } = require("pg");
  const pool = new Pool({ connectionString: databaseUrl, max: 1 });

  try {
    // 1. Table si absente
    await pool.query(
      `CREATE TABLE IF NOT EXISTS app_json_store (
         storage_key text PRIMARY KEY,
         data jsonb NOT NULL,
         updated_at timestamptz NOT NULL DEFAULT NOW()
       )`
    );
    console.log("✅ Table app_json_store prête (créée si absente)");

    // 2. UPSERT de chaque base JSON
    for (const store of STORES) {
      const filePath = path.join(ROOT, store.file);
      if (!fs.existsSync(filePath)) {
        console.log(`⚠️  ${store.file} introuvable — ligne "${store.key}" non créée`);
        continue;
      }
      const data = JSON.parse(fs.readFileSync(filePath, "utf8"));
      await pool.query(
        `INSERT INTO app_json_store (storage_key, data, updated_at)
         VALUES ($1, $2::jsonb, NOW())
         ON CONFLICT (storage_key)
         DO UPDATE SET data = EXCLUDED.data, updated_at = NOW()`,
        [store.key, JSON.stringify(data)]
      );
      console.log(`✅ ${store.key} ← ${store.file} (${JSON.stringify(data).length} octets)`);
    }

    // 3. Récapitulatif
    const { rows } = await pool.query(
      `SELECT storage_key, pg_size_pretty(pg_column_size(data)) AS taille, updated_at
       FROM app_json_store ORDER BY storage_key`
    );
    console.log("\n── Récapitulatif app_json_store ──");
    for (const r of rows) console.log(`  ${r.storage_key.padEnd(12)} ${r.taille.padEnd(8)} ${r.updated_at.toISOString()}`);
  } catch (e) {
    console.error("❌ Échec de la préparation :", e.message);
    process.exitCode = 1;
  } finally {
    await pool.end().catch(() => {});
  }
}

main();
