import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

// Fichier de données du bot Tournely — override via env (multi-user)
// Ex. : users/{id}/database/sertourn-bot.json
export const DATA_FILE = process.env.SERTOURN_DATA_PATH
  || path.join(__dirname, "data", "data.json");

function ensureDataFile() {
  const dir = path.dirname(DATA_FILE);
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  if (!fs.existsSync(DATA_FILE)) {
    fs.writeFileSync(DATA_FILE, JSON.stringify({ tickets: [], tournaments: {} }, null, 2));
  }
}

export function loadData() {
  try {
    ensureDataFile();
    const raw = fs.readFileSync(DATA_FILE, "utf8");
    return raw ? JSON.parse(raw) : { tickets: [], tournaments: {} };
  } catch (err) {
    console.error("❌ Erreur lecture data Tournely:", err.message);
    return { tickets: [], tournaments: {} };
  }
}

export function saveData(data) {
  try {
    ensureDataFile();
    fs.writeFileSync(DATA_FILE, JSON.stringify(data, null, 2), "utf8");
    return true;
  } catch (err) {
    console.error("❌ Erreur écriture data Tournely:", err.message);
    return false;
  }
}
