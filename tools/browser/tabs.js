// Skweby Browser — gestionnaire d'onglets (vrais contextes Chromium via WebContentsView)
// Chaque onglet = un WebContentsView indépendant partageant la session (cookies) ou
// une session privée éphémère. La navigation est 100 % Chromium — aucun proxy.
const { WebContentsView, session, app } = require("electron");
const path = require("path");
const storage = require("./storage");

// Hauteur de la zone chrome (barre d'onglets + adresse) — DOIT correspondre au CSS du renderer.
const CHROME_HEIGHT = 86;

class TabManager {
  constructor(win, opts) {
    opts = opts || {};
    this.win = win;
    this.privateMode = !!opts.privateMode;
    this.session = this.privateMode
      ? session.fromPartition("skweby-private-" + Date.now())
      : session.defaultSession;
    this.tabs = [];
    this.activeId = null;
    this.closed = []; // restauration Ctrl+Shift+T
    this.seq = 1;
    this.zoom = {}; // id -> zoomFactor
    this.onTabState = opts.onTabState || (() => {}); // broadcast vers le renderer
    this.onHistory = opts.onHistory || (() => {});
    this.onCrash = opts.onCrash || (() => {});
    this.historyCache = [];
    this.downloads = opts.downloads || null; // manager global (pas par onglet)
  }

  getActive() {
    return this.tabs.find((t) => t.id === this.activeId) || null;
  }

  _payload() {
    return {
      private: this.privateMode,
      activeId: this.activeId,
      tabs: this.tabs.map((t) => ({
        id: t.id,
        url: t.url,
        title: t.title,
        loading: t.loading,
        canGoBack: t.canGoBack,
        canGoForward: t.canGoForward,
        favicon: t.favicon,
        zoom: this.zoom[t.id] || 1,
      })),
    };
  }

  broadcast() {
    this.onTabState(this._payload());
  }

  _recordHistory(url, title) {
    if (this.privateMode || !url || /^(about:|devtools:|chrome-extension:)/i.test(url)) return;
    if (url.startsWith("file://") && url.includes("newtab.html")) return;
    const last = this.historyCache[this.historyCache.length - 1];
    if (last && last.url === url) {
      last.time = Date.now();
      last.title = title || last.title;
    } else {
      this.historyCache.push({ url, title: title || url, time: Date.now() });
    }
    if (this.historyCache.length > 2000) this.historyCache.shift();
    this.onHistory(this.historyCache.slice());
  }

  _wire(tab) {
    const wc = tab.view.webContents;
    wc.on("did-start-loading", () => {
      tab.loading = true;
      this.broadcast();
    });
    wc.on("did-stop-loading", () => {
      tab.loading = false;
      this.broadcast();
    });
    wc.on("did-navigate", (_e, url) => {
      tab.url = url;
      tab.title = url;
      tab.canGoBack = wc.navigationHistory.canGoBack();
      tab.canGoForward = wc.navigationHistory.canGoForward();
      this._recordHistory(url, tab.title);
      this.broadcast();
    });
    wc.on("did-navigate-in-page", (_e, url) => {
      tab.url = url;
      tab.canGoBack = wc.navigationHistory.canGoBack();
      tab.canGoForward = wc.navigationHistory.canGoForward();
      this._recordHistory(url, tab.title);
      this.broadcast();
    });
    wc.on("page-title-updated", (_e, title) => {
      tab.title = title || tab.url;
      this.broadcast();
    });
    wc.on("page-favicon-updated", (_e, favicons) => {
      tab.favicon = favicons && favicons[0] ? favicons[0] : "";
      this.broadcast();
    });
    wc.on("did-fail-load", (_e, code, desc, url, isMainFrame) => {
      if (isMainFrame && code !== -3) {
        tab.title = "Erreur : " + desc;
        this.broadcast();
      }
    });
    wc.on("render-process-gone", (_e, details) => {
      this.onCrash(tab, details);
      tab.title = "Onglet planté";
      this.broadcast();
    });
    wc.on("unresponsive", () => {
      tab.title = "Onglet ne répond plus…";
      this.broadcast();
    });
    wc.on("responsive", () => {
      tab.title = tab.title.replace("Onglet ne répond plus…", "");
      this.broadcast();
    });
    wc.on("found-in-page", (_e, result) => {
      this.onFind(result);
    });
    // window.open → nouvel onglet (pas de popup)
    wc.setWindowOpenHandler(({ url }) => {
      if (/^https?:/i.test(url)) this.createTab(url, { background: false });
      return { action: "deny" };
    });
    // Raccourcis clavier (même quand la page a le focus)
    wc.on("before-input-event", (_e, input) => this._shortcut(tab, input));
  }

  _shortcut(tab, input) {
    const k = (input.key || "").toLowerCase();
    const ctrl = input.control || input.meta;
    const alt = input.alt;
    if (!input.type) return;
    const wc = tab.view.webContents;
    if (ctrl && k === "t") {
      input.preventDefault();
      this.createTab();
    } else if (ctrl && input.shift && k === "t") {
      input.preventDefault();
      this.reopen();
    } else if (ctrl && k === "w") {
      input.preventDefault();
      this.close(tab.id);
    } else if (ctrl && k === "l") {
      input.preventDefault();
      this.focusAddress();
    } else if (ctrl && k === "r") {
      input.preventDefault();
      this.reload(tab.id);
    } else if (ctrl && k === "f") {
      input.preventDefault();
      this.onFindOpen();
    } else if (ctrl && k === "d") {
      input.preventDefault();
      this.addBookmark(tab);
    } else if (ctrl && k === "tab" && !input.shift) {
      input.preventDefault();
      this.cycle(1);
    } else if (ctrl && input.shift && k === "tab") {
      input.preventDefault();
      this.cycle(-1);
    } else if (alt && input.key === "ArrowLeft") {
      input.preventDefault();
      this.back(tab.id);
    } else if (alt && input.key === "ArrowRight") {
      input.preventDefault();
      this.forward(tab.id);
    } else if (ctrl && k === "+" || ctrl && k === "=") {
      input.preventDefault();
      this.zoomStep(tab.id, 1);
    } else if (ctrl && k === "-") {
      input.preventDefault();
      this.zoomStep(tab.id, -1);
    } else if (ctrl && k === "0") {
      input.preventDefault();
      this.zoomReset(tab.id);
    } else if (k === "escape") {
      wc.stopFindInPage("clearSelection");
      this.onFindClose();
    }
  }

  layout() {
    const [w, h] = this.win.getContentSize();
    const active = this.getActive();
    if (active) {
      active.view.setBounds({ x: 0, y: CHROME_HEIGHT, width: w, height: Math.max(0, h - CHROME_HEIGHT) });
    }
  }

  _attach(tab) {
    this.win.contentView.addChildView(tab.view);
    tab.view.setVisible(true);
    this.layout();
  }

  _detach(tab) {
    try {
      this.win.contentView.removeChildView(tab.view);
      tab.view.setVisible(false);
    } catch (e) {}
  }

  createTab(url, opts) {
    opts = opts || {};
    const id = "t" + this.seq++;
    const view = new WebContentsView({
      webPreferences: {
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        javascript: true,
      },
    });
    view.setBackgroundColor("#ffffff");
    const tab = {
      id,
      view,
      url: url || "",
      title: url || "Nouvel onglet",
      loading: false,
      canGoBack: false,
      canGoForward: false,
      favicon: "",
    };
    this.tabs.push(tab);
    this._wire(tab);
    this._attach(tab);
    this.activate(id);
    const target = url || this.newTabTarget();
    if (target) {
      if (/^https?:/i.test(target)) view.webContents.loadURL(target);
      else view.webContents.loadFile(target);
    }
    return tab;
  }

  newTabTarget() {
    const s = storage.loadSettings();
    return s.newTab === "home" ? s.homePage : path.join(__dirname, "renderer", "newtab.html");
  }

  activate(id) {
    const prev = this.getActive();
    const next = this.tabs.find((t) => t.id === id);
    if (!next) return;
    if (prev && prev !== next) this._detach(prev);
    this.activeId = id;
    this._attach(next);
    this.broadcast();
  }

  switchTo(id) {
    this.activate(id);
  }

  cycle(dir) {
    if (this.tabs.length < 2) return;
    const idx = this.tabs.findIndex((t) => t.id === this.activeId);
    const next = this.tabs[(idx + dir + this.tabs.length) % this.tabs.length];
    this.activate(next.id);
  }

  close(id) {
    const idx = this.tabs.findIndex((t) => t.id === id);
    if (idx < 0) return;
    const tab = this.tabs[idx];
    this.closed.unshift({ url: tab.url, title: tab.title, private: this.privateMode });
    if (this.closed.length > 10) this.closed.pop();
    this._detach(tab);
    try {
      tab.view.webContents.close();
    } catch (e) {}
    this.tabs.splice(idx, 1);
    if (this.tabs.length === 0) {
      this.createTab();
    } else {
      if (this.activeId === id) this.activate(this.tabs[Math.min(idx, this.tabs.length - 1)].id);
      else this.broadcast();
    }
  }

  reopen() {
    const c = this.closed.find((x) => x.private === this.privateMode);
    if (!c) return;
    this.closed = this.closed.filter((x) => x !== c);
    this.createTab(c.url);
  }

  navigate(id, url) {
    const tab = this.tabs.find((t) => t.id === id) || this.getActive();
    if (!tab || !url) return;
    tab.view.webContents.loadURL(url);
  }

  back(id) {
    const t = this.tabs.find((x) => x.id === id) || this.getActive();
    if (t && t.view.webContents.navigationHistory.canGoBack()) t.view.webContents.navigationHistory.goBack();
  }

  forward(id) {
    const t = this.tabs.find((x) => x.id === id) || this.getActive();
    if (t && t.view.webContents.navigationHistory.canGoForward()) t.view.webContents.navigationHistory.goForward();
  }

  reload(id) {
    const t = this.tabs.find((x) => x.id === id) || this.getActive();
    if (t) t.view.webContents.reload();
  }

  stop(id) {
    const t = this.tabs.find((x) => x.id === id) || this.getActive();
    if (t) t.view.webContents.stop();
  }

  home() {
    this.navigate(null, storage.loadSettings().homePage);
  }

  zoomStep(id, dir) {
    const t = this.tabs.find((x) => x.id === id) || this.getActive();
    if (!t) return;
    const z = Math.min(5, Math.max(0.25, (this.zoom[t.id] || 1) * (dir > 0 ? 1.1 : 0.9)));
    this.zoom[t.id] = z;
    t.view.webContents.setZoomFactor(z);
    this.broadcast();
  }

  zoomReset(id) {
    const t = this.tabs.find((x) => x.id === id) || this.getActive();
    if (!t) return;
    this.zoom[t.id] = 1;
    t.view.webContents.setZoomFactor(1);
    this.broadcast();
  }

  find(text, forward) {
    const t = this.getActive();
    if (!t) return;
    if (!text) {
      t.view.webContents.stopFindInPage("clearSelection");
      return;
    }
    t.view.webContents.findInPage(text, { forward: forward !== false, findNext: true });
  }

  stopFind() {
    const t = this.getActive();
    if (t) t.view.webContents.stopFindInPage("clearSelection");
  }

  devtools() {
    const t = this.getActive();
    if (t) t.view.webContents.toggleDevTools();
  }

  fullscreen(on) {
    this.win.setFullScreen(on);
  }

  reloadIgnoreCache(id) {
    const t = this.tabs.find((x) => x.id === id) || this.getActive();
    if (t) t.view.webContents.reloadIgnoringCache();
  }

  // hooks remplacés par la fenêtre (IPC)
  onFind() {}
  onFindOpen() {}
  onFindClose() {}
  focusAddress() {}
  addBookmark() {}

  state() {
    return {
      settings: storage.loadSettings(),
      private: this.privateMode,
      tabs: this._payload().tabs,
      activeId: this.activeId,
      bookmarks: storage.loadBookmarks(),
      history: storage.loadHistory(),
      downloads: this.downloads ? this.downloads.list() : [],
      zoom: this.zoom[this.activeId] || 1,
    };
  }
}

module.exports = { TabManager, CHROME_HEIGHT };
