// Skweby Browser — persistance JSON (userData)
const fs = require("fs");
const path = require("path");

const APP_NAME = "Skweby";
const FILES = {
  settings: "settings.json",
  bookmarks: "bookmarks.json",
  history: "history.json",
  downloads: "downloads.json",
};

function dir() {
  const d = path.join(require("electron").app.getPath("userData"));
  if (!fs.existsSync(d)) fs.mkdirSync(d, { recursive: true });
  return d;
}

function read(name, fallback) {
  try {
    const raw = fs.readFileSync(path.join(dir(), FILES[name]), "utf8");
    const v = JSON.parse(raw);
    return v == null ? fallback : v;
  } catch (e) {
    return fallback;
  }
}

function write(name, value) {
  try {
    fs.writeFileSync(path.join(dir(), FILES[name]), JSON.stringify(value, null, 2), "utf8");
    return true;
  } catch (e) {
    return false;
  }
}

// ── Paramètres ──
const DEFAULT_SETTINGS = {
  searchEngine: "google", // google | ddg | bing
  homePage: "https://matcherino.com/supercell",
  newTab: "custom", // custom | home
  theme: "system", // light | dark | system
  downloadDir: "", // vide = dossier Téléchargements par défaut
  askWhereToSave: false,
  restoreTabs: true,
};
function loadSettings() {
  return Object.assign({}, DEFAULT_SETTINGS, read("settings", {}));
}
function saveSettings(s) {
  write("settings", s);
}

// ── Favoris ──
function loadBookmarks() {
  return read("bookmarks", []);
}
function saveBookmarks(list) {
  write("bookmarks", list);
}

// ── Historique ──
function loadHistory() {
  return read("history", []);
}
function saveHistory(list) {
  write("history", list);
}

// ── Téléchargements (métadonnées des fichiers terminés) ──
function loadDownloads() {
  return read("downloads", []);
}
function saveDownloads(list) {
  write("downloads", list);
}

module.exports = {
  APP_NAME,
  loadSettings,
  saveSettings,
  loadBookmarks,
  saveBookmarks,
  loadHistory,
  saveHistory,
  loadDownloads,
  saveDownloads,
  DEFAULT_SETTINGS,
};
