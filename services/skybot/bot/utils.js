import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

// Chemin du fichier de données — override via env pour multi-user
export const DATA_FILE = process.env.SKYBOT_DATA_PATH
  || path.join(__dirname, "data", "data.json");

// Initialise le fichier si absent
function ensureDataFile() {
  const dir = path.dirname(DATA_FILE);
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  if (!fs.existsSync(DATA_FILE)) {
    fs.writeFileSync(DATA_FILE, JSON.stringify({ tournois: {} }, null, 2));
  }
}

export function loadData() {
  try {
    ensureDataFile();
    const raw = fs.readFileSync(DATA_FILE, "utf8");
    return raw ? JSON.parse(raw) : { tournois: {} };
  } catch (err) {
    console.error("❌ Erreur lecture data:", err.message);
    return { tournois: {} };
  }
}

export function saveData(data) {
  try {
    ensureDataFile();
    fs.writeFileSync(DATA_FILE, JSON.stringify(data, null, 2), "utf8");
    return true;
  } catch (err) {
    console.error("❌ Erreur écriture data:", err.message);
    return false;
  }
}

export function findTournament(data, name) {
  if (!data?.tournois) return null;
  if (data.tournois[name]) return { key: name, tournoi: data.tournois[name] };
  const lower = name.toLowerCase();
  for (const k of Object.keys(data.tournois)) {
    if (k.toLowerCase() === lower) return { key: k, tournoi: data.tournois[k] };
  }
  return null;
}
