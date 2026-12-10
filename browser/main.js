// Skweby Browser — navigateur desktop Chromium (Electron)
// npm start  → ce fichier (vraies pages Chromium, aucun proxy maison)
// npm run server → node index.js (serveur web existant, port 3000)
const { app, BrowserWindow, Menu, ipcMain, session } = require("electron");
const path = require("path");
const fs = require("fs");

process.on("uncaughtException", (e) => { console.error("[Skweby] uncaughtException :", e && e.stack ? e.stack : e); });
process.on("unhandledRejection", (e) => { console.error("[Skweby] unhandledRejection :", e && e.stack ? e.stack : e); });

console.log("[Skweby] démarrage main.js");

const storage = require("./storage");
const { TabManager } = require("./tabs");
const { DownloadsManager } = require("./downloads");
const { MirrorServer } = require("./mirror");

app.setName(storage.APP_NAME);
app.setAppUserModelId("com.skweby.browser");

const controllers = new Map(); // win.id -> { win, tabs, downloads }

// Un seul manager de téléchargements pour la session normale (évite le double
// enregistrement si plusieurs fenêtres sont ouvertes) ; chaque fenêtre privée
// a le sien (session éphémère dédiée).
let sharedDownloads = null;

function getController(event) {
  const win = BrowserWindow.fromWebContents(event.sender);
  return win ? controllers.get(win.id) : null;
}

// ── Fenêtre ──
function createBrowserWindow(opts) {
  opts = opts || {};
  const win = new BrowserWindow({
    width: 1280,
    height: 800,
    minWidth: 640,
    minHeight: 480,
    title: "Skweby",
    backgroundColor: "#1a1f2e",
    show: false,
    autoHideMenuBar: false,
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  win.loadFile(path.join(__dirname, "renderer", "index.html"));

  const downloads = opts.privateMode
    ? new DownloadsManager(session.fromPartition("skweby-private-" + Date.now()))
    : sharedDownloads || (sharedDownloads = new DownloadsManager(session.defaultSession));
  const tabs = new TabManager(win, {
    privateMode: !!opts.privateMode,
    downloads,
    onTabState: (payload) => {
      if (!win.isDestroyed()) win.webContents.send("skw:tabs", payload);
    },
    onHistory: (list) => storage.saveHistory(list),
    onCrash: (tab, details) => {
      console.log("[Skweby] onglet planté :", details.reason, details.exitCode);
      try {
        tab.view.webContents.loadURL(
          "data:text/html;charset=utf-8," +
            encodeURIComponent(
              "<body style='font-family:Segoe UI,sans-serif;background:#151a26;color:#dde3f0;display:flex;align-items:center;justify-content:center;margin:0'><div style='text-align:center'><h2>😵 L'onglet a planté</h2><p style='color:#7c8db0'>Le processus du site a été arrêté. Rechargez la page.</p><button onclick='location.reload()' style='background:#4c6ef5;color:#fff;border:0;border-radius:8px;padding:10px 18px;font-size:14px;cursor:pointer'>Recharger</button></div></body>"
            )
        );
      } catch (e) {}
    },
  });

  // hooks UI (relayés au renderer chrome)
  tabs.onFind = (result) => {
    if (!win.isDestroyed()) win.webContents.send("skw:find", result);
  };
  tabs.onFindOpen = () => {
    if (!win.isDestroyed()) win.webContents.send("skw:findbar", { open: true });
  };
  tabs.onFindClose = () => {
    if (!win.isDestroyed()) win.webContents.send("skw:findbar", { open: false });
  };
  tabs.focusAddress = () => {
    if (!win.isDestroyed()) win.webContents.send("skw:menu", { action: "focusAddress" });
  };
  tabs.addBookmark = (tab) => {
    const b = storage.loadBookmarks();
    if (!b.some((x) => x.url === tab.url)) {
      b.unshift({ url: tab.url, title: tab.title || tab.url, time: Date.now() });
      storage.saveBookmarks(b);
    }
    if (!win.isDestroyed()) win.webContents.send("skw:menu", { action: "bookmarksChanged" });
  };

  downloads.onChange = (list) => {
    for (const c of controllers.values()) {
      if (!c.win.isDestroyed()) c.win.webContents.send("skw:downloads", list);
    }
  };

  controllers.set(win.id, { win, tabs, downloads });
  buildMenu(win);

  win.on("resize", () => tabs.layout());
  win.on("closed", () => {
    controllers.delete(win.id);
  });

  win.once("ready-to-show", () => {
    win.show();
    // Mode smoke : charge l'URL demandée puis capture (vérification automatique)
    if (smokeCfg && smokeCfg.url) {
      tabs.createTab(smokeCfg.url);
      runSmoke(tabs, win);
      return;
    }
    // Restauration des onglets au démarrage
    const settings = storage.loadSettings();
    const restored = settings.restoreTabs ? restoreFromState(tabs) : false;
    if (!restored) {
      tabs.createTab(storage.loadSettings().homePage);
    }
  });

  return win;
}

function restoreFromState(tabs) {
  try {
    const data = path.join(app.getPath("userData"), "open-tabs.json");
    if (!fs.existsSync(data)) return false;
    const state = JSON.parse(fs.readFileSync(data, "utf8"));
    if (state && Array.isArray(state.urls) && state.urls.length) {
      state.urls.forEach((u) => tabs.createTab(u));
      return true;
    }
  } catch (e) {}
  return false;
}

// ── Menu ──
function buildMenu(win) {
  const c = controllers.get(win.id);
  const send = (action) => () => {
    if (!win.isDestroyed()) win.webContents.send("skw:menu", { action });
  };
  const template = [
    {
      label: "Fichier",
      submenu: [
        { label: "Nouvel onglet", accelerator: "CmdOrCtrl+T", click: () => c.tabs.createTab() },
        { label: "Nouvelle fenêtre", accelerator: "CmdOrCtrl+N", click: () => createBrowserWindow() },
        { label: "Nouvelle fenêtre privée", accelerator: "CmdOrCtrl+Shift+N", click: () => createBrowserWindow({ privateMode: true }) },
        { type: "separator" },
        { label: "Fermer l'onglet", accelerator: "CmdOrCtrl+W", click: () => c.tabs.close(c.tabs.activeId) },
        { label: "Fermer la fenêtre", role: "close" },
      ],
    },
    {
      label: "Navigation",
      submenu: [
        { label: "Précédent", accelerator: "Alt+Left", click: () => c.tabs.back() },
        { label: "Suivant", accelerator: "Alt+Right", click: () => c.tabs.forward() },
        { label: "Recharger", accelerator: "CmdOrCtrl+R", click: () => c.tabs.reload() },
        { label: "Recharger (sans cache)", click: () => c.tabs.reloadIgnoreCache() },
        { label: "Arrêter", accelerator: "Esc", click: () => c.tabs.stop() },
        { label: "Accueil", click: () => c.tabs.home() },
      ],
    },
    {
      label: "Signets",
      submenu: [
        { label: "Ajouter aux favoris", accelerator: "CmdOrCtrl+D", click: () => c.tabs.addBookmark(c.tabs.getActive() || {}) },
        { label: "Gérer les favoris", click: send("bookmarks") },
      ],
    },
    {
      label: "Historique",
      submenu: [
        { label: "Afficher l'historique", accelerator: "CmdOrCtrl+H", click: send("history") },
        { label: "Effacer l'historique", click: () => { storage.saveHistory([]); send("historyCleared"); } },
      ],
    },
    {
      label: "Affichage",
      submenu: [
        { label: "Rechercher dans la page", accelerator: "CmdOrCtrl+F", click: send("find") },
        { label: "Zoom avant", accelerator: "CmdOrCtrl+Plus", click: () => c.tabs.zoomStep(c.tabs.activeId, 1) },
        { label: "Zoom arrière", accelerator: "CmdOrCtrl+-", click: () => c.tabs.zoomStep(c.tabs.activeId, -1) },
        { label: "Zoom 100 %", accelerator: "CmdOrCtrl+0", click: () => c.tabs.zoomReset(c.tabs.activeId) },
        { type: "separator" },
        { label: "Plein écran", accelerator: "F11", click: () => win.setFullScreen(!win.isFullScreen()) },
        { label: "Outils de développement", accelerator: "CmdOrCtrl+Shift+I", click: () => c.tabs.devtools() },
      ],
    },
    {
      label: "Téléchargements",
      click: send("downloads"),
    },
    { label: "Paramètres", click: send("settings") },
    { role: "windowMenu" },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

// ── IPC ──
function registerIpc() {
  const call = (event, fn) => {
    const c = getController(event);
    return c ? fn(c) : null;
  };

  ipcMain.handle("skw:getState", (e) => call(e, (c) => c.tabs.state()));
  ipcMain.handle("skw:createTab", (e, url) => call(e, (c) => (c.tabs.createTab(url), null)));
  ipcMain.handle("skw:closeTab", (e, id) => call(e, (c) => (c.tabs.close(id), null)));
  ipcMain.handle("skw:switchTab", (e, id) => call(e, (c) => (c.tabs.switchTo(id), null)));
  ipcMain.handle("skw:reopenTab", (e) => call(e, (c) => (c.tabs.reopen(), null)));
  ipcMain.handle("skw:navigate", (e, url) => call(e, (c) => (c.tabs.navigate(c.tabs.activeId, url), null)));
  ipcMain.handle("skw:back", (e) => call(e, (c) => (c.tabs.back(), null)));
  ipcMain.handle("skw:forward", (e) => call(e, (c) => (c.tabs.forward(), null)));
  ipcMain.handle("skw:reload", (e) => call(e, (c) => (c.tabs.reload(), null)));
  ipcMain.handle("skw:stop", (e) => call(e, (c) => (c.tabs.stop(), null)));
  ipcMain.handle("skw:home", (e) => call(e, (c) => (c.tabs.home(), null)));
  ipcMain.handle("skw:cycle", (e, dir) => call(e, (c) => (c.tabs.cycle(dir || 1), null)));
  ipcMain.handle("skw:find", (e, text, fwd) => call(e, (c) => (c.tabs.find(text, fwd), null)));
  ipcMain.handle("skw:stopFind", (e) => call(e, (c) => (c.tabs.stopFind(), null)));
  ipcMain.handle("skw:zoom", (e, dir) => call(e, (c) => (c.tabs.zoomStep(c.tabs.activeId, dir), null)));
  ipcMain.handle("skw:zoomReset", (e) => call(e, (c) => (c.tabs.zoomReset(c.tabs.activeId), null)));
  ipcMain.handle("skw:devtools", (e) => call(e, (c) => (c.tabs.devtools(), null)));
  ipcMain.handle("skw:fullscreen", (e, on) => call(e, (c) => (c.win.setFullScreen(!!on), null)));

  ipcMain.handle("skw:newWindow", () => createBrowserWindow());
  ipcMain.handle("skw:newPrivateWindow", () => createBrowserWindow({ privateMode: true }));
  ipcMain.handle("skw:focusAddress", (e) => call(e, (c) => (c.win.focus(), null)));

  ipcMain.handle("skw:bookmarks:list", () => storage.loadBookmarks());
  ipcMain.handle("skw:bookmarks:add", (_e, b) => {
    const list = storage.loadBookmarks();
    if (!list.some((x) => x.url === b.url)) {
      list.unshift({ url: b.url, title: b.title || b.url, time: Date.now() });
      storage.saveBookmarks(list);
    }
    return list;
  });
  ipcMain.handle("skw:bookmarks:remove", (_e, url) => {
    const list = storage.loadBookmarks().filter((x) => x.url !== url);
    storage.saveBookmarks(list);
    return list;
  });
  ipcMain.handle("skw:bookmarks:update", (_e, url, patch) => {
    const list = storage.loadBookmarks().map((x) => (x.url === url ? Object.assign({}, x, patch) : x));
    storage.saveBookmarks(list);
    return list;
  });

  ipcMain.handle("skw:history:list", () => storage.loadHistory());
  ipcMain.handle("skw:history:clear", () => {
    storage.saveHistory([]);
    return [];
  });
  ipcMain.handle("skw:history:remove", (_e, url) => {
    const list = storage.loadHistory().filter((x) => x.url !== url);
    storage.saveHistory(list);
    return list;
  });

  ipcMain.handle("skw:downloads:list", (e) => call(e, (c) => c.downloads.list()));
  ipcMain.handle("skw:downloads:pause", (e, id) => call(e, (c) => (c.downloads.pause(id), null)));
  ipcMain.handle("skw:downloads:resume", (e, id) => call(e, (c) => (c.downloads.resume(id), null)));
  ipcMain.handle("skw:downloads:cancel", (e, id) => call(e, (c) => (c.downloads.cancel(id), null)));
  ipcMain.handle("skw:downloads:remove", (e, id) => call(e, (c) => (c.downloads.remove(id), null)));
  ipcMain.handle("skw:downloads:clear", (e) => call(e, (c) => (c.downloads.clearFinished(), null)));
  ipcMain.handle("skw:downloads:open", (e, id) => call(e, (c) => (c.downloads.open(id), null)));
  ipcMain.handle("skw:downloads:show", (e, id) => call(e, (c) => (c.downloads.showInFolder(id), null)));

  ipcMain.handle("skw:settings:get", () => storage.loadSettings());
  ipcMain.handle("skw:settings:set", (_e, patch) => {
    const s = Object.assign({}, storage.loadSettings(), patch);
    storage.saveSettings(s);
    return s;
  });

  // confidentialité (cookies / cache de la session de la fenêtre)
  ipcMain.handle("skw:cookies:clear", (e) => call(e, async (c) => {
    await c.tabs.session.clearStorageData({ storages: ["cookies", "localstorage", "indexdb", "serviceworkers"] });
    return true;
  }));
  ipcMain.handle("skw:cache:clear", (e) => call(e, async (c) => {
    await c.tabs.session.clearCache();
    return true;
  }));
}

// ── Smoke test (capture d'écran pour vérification) ──
// Usage : electron browser/main.js --smoke-url=<url> --smoke-out=<fichier.png>
// Les valeurs sont passées en switch `=` : un argument positionnel nu (ex. https://…)
// serait interprété par Chromium comme une URL à ouvrir et ferait échouer le lancement.
let smokeCfg = null;
function parseSmoke() {
  const urlArg = process.argv.find((a) => a.startsWith("--smoke-url="));
  if (!urlArg) return;
  const outArg = process.argv.find((a) => a.startsWith("--smoke-out="));
  const winArg = process.argv.find((a) => a.startsWith("--smoke-window="));
  smokeCfg = {
    url: urlArg.slice("--smoke-url=".length) || "https://www.google.com",
    out: outArg ? outArg.slice("--smoke-out=".length) : "skweby-smoke.png",
    winOut: winArg ? winArg.slice("--smoke-window=".length) : null,
  };
}
function runSmoke(tabs, win) {
  setTimeout(async () => {
    try {
      const active = tabs.getActive();
      if (!active) return;
      const img = await active.view.webContents.capturePage();
      fs.writeFileSync(smokeCfg.out, img.toPNG());
      console.log("[Skweby:smoke] capture OK →", smokeCfg.out, "(" + img.getSize().width + "x" + img.getSize().height + ")");
      console.log("[Skweby:smoke] URL active :", active.url, "| titre :", active.title);
      // Capture optionnelle de l'interface chrome (--smoke-window=<fichier.png>)
      if (smokeCfg.winOut) {
        const wimg = await win.webContents.capturePage();
        fs.writeFileSync(smokeCfg.winOut, wimg.toPNG());
        console.log("[Skweby:smoke] capture chrome OK →", smokeCfg.winOut);
        try {
          const ui = await win.webContents.executeJavaScript(
            "({ api: !!window.skweby, tabs: document.querySelectorAll('.tab').length, addr: (document.getElementById('addr')||{}).value || '', engine: (document.getElementById('engine-sel')||{}).value || '' })"
          );
          console.log("[Skweby:smoke] chrome UI :", JSON.stringify(ui));
        } catch (e2) {
          console.error("[Skweby:smoke] erreur état chrome :", e2.message);
        }
      }
    } catch (e) {
      console.error("[Skweby:smoke] erreur capture :", e.message);
    }
    app.quit();
  }, 6000);
}

// ── Miroir Freebuff (aperçu live de la vraie fenêtre Chromium) ──
let mirror = null;
function parseMirrorPort() {
  const a = process.argv.find((x) => x.startsWith("--mirror-port="));
  return a ? parseInt(a.slice("--mirror-port=".length), 10) : 0;
}

// ── Démarrage ──
app.whenReady().then(() => {
  parseSmoke();
  registerIpc();
  const win = createBrowserWindow(smokeCfg ? { privateMode: false } : {});

  const mirrorPort = parseMirrorPort();
  if (mirrorPort && !smokeCfg) {
    const c = controllers.get(win.id);
    mirror = new MirrorServer({
      port: mirrorPort,
      getWin: () => win,
      getTabs: () => c.tabs,
    });
    mirror.start();
  }

  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) createBrowserWindow();
  });
});

app.on("window-all-closed", () => {
  app.quit();
});

// Quitter proprement : sauvegarder les onglets ouverts (restauration)
process.on("before-quit", () => {
  try {
    for (const c of controllers.values()) {
      if (!c.win.isDestroyed()) {
        const urls = c.tabs.tabs.map((t) => t.url).filter(Boolean);
        const data = path.join(app.getPath("userData"), "open-tabs.json");
        fs.writeFileSync(data, JSON.stringify({ urls }, null, 2), "utf8");
      }
    }
  } catch (e) {}
});

module.exports = { createBrowserWindow };
