// ══════════════════════════════════════════════════════════════════
//  TURSO STORE — stockage persistant cloud (libsql) pour Skypointy
// ══════════════════════════════════════════════════════════════════
// Remplace PostgreSQL (app_json_store) par Turso cloud sans rien casser :
// expose la MÊME interface que le Pool `pg` utilisé dans index.js :
//   pool.query(sql, params) → Promise<{ rows: object[] }>
//
// Traductions SQL automatiques :
//   $1, $2 …        →  ?            (positionnel pg → libsql)
//   ::jsonb         →  (supprimé)    (jsonb pg → TEXT sqlite)
//   NOW()           →  strftime(...) (horodatage sqlite)
//   ON CONFLICT …   →  upsert natif sqlite (PRIMARY KEY)
//
// La colonne `data` (JSON) est automatiquement parsée en objet, comme le
// faisait `jsonb` côté PostgreSQL — index.js n'a pas besoin d'être modifié.
// ══════════════════════════════════════════════════════════════════
const { createClient } = require("@libsql/client/web");


function translateSql(sql) {
  return String(sql)
    .replace(/::jsonb/g, "")
    .replace(/\$(\d+)/g, "?")
    .replace(/\bNOW\(\)/g, "strftime('%Y-%m-%dT%H:%M:%fZ','now')");
}

function maybeParseJson(v) {
  if (typeof v !== "string") return v;
  const t = v.trim();
  if (!t || (t[0] !== "{" && t[0] !== "[")) return v;
  try { return JSON.parse(t); } catch { return v; }
}

function rowToObject(row, columns) {
  if (row && typeof row === "object" && !Array.isArray(row)) {
    const obj = {};
    for (const k of Object.keys(row)) obj[k] = maybeParseJson(row[k]);
    return obj;
  }
  const obj = {};
  (columns || []).forEach((c, i) => {
    let v = row ? row[i] : undefined;
    if (typeof v === "bigint") v = Number(v);
    obj[c] = maybeParseJson(v);
  });
  return obj;
}

const DEFAULT_TABLE = "app_json_store";
const TABLE_NAME_RE = /^[a-z_][a-z0-9_]*$/;

function createTursoPool(url, token, options = {}) {
  const client = createClient({ url, authToken: token });
  // Tables JSON supplémentaires (ex. acting_store) créées automatiquement.
  // Même schéma que app_json_store : storage_key / data / updated_at.
  const extraTables = Array.isArray(options.extraTables) ? options.extraTables : [];
  const tables = [...new Set([DEFAULT_TABLE, ...extraTables])].filter((t) => TABLE_NAME_RE.test(t));
  let tablesReady = null;

  function ensureTables() {
    if (!tablesReady) {
      tablesReady = Promise.all(
        tables.map((t) =>
          client.execute(
            `CREATE TABLE IF NOT EXISTS ${t} (` +
              "storage_key TEXT PRIMARY KEY, data TEXT, updated_at TEXT)",
          ),
        ),
      )
        .then(() => true)
        .catch((e) => { tablesReady = null; throw e; });
    }
    return tablesReady;
  }

  return {
    isTurso: true,
    label: "Turso",
    async query(sql, params = []) {
      await ensureTables();
      const result = await client.execute({
        sql: translateSql(sql),
        args: params,
      });
      const columns = result.columns || [];
      const rows = (result.rows || []).map((r) => rowToObject(r, columns));
      return { rows };
    },
    async end() { try { await client.close(); } catch {} },
  };
}

module.exports = { createTursoPool, translateSql };
