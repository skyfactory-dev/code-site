// ══════════════════════════════════════════════════════════════
//  SKWEBY PW — NAVIGATEUR CHROMIUM CONTRÔLÉ PAR PLAYWRIGHT
//  Un vrai Chromium (headless) piloté par Playwright, accessible
//  depuis http://localhost:3000 — AUCUN proxy, AUCUNE réécriture
//  de page : Chromium charge les sites directement.
//
//  Architecture :
//    Navigateur utilisateur → localhost:3000 (interface + API /pw/*)
//      → Playwright → Chromium → Matcherino
//
//  Endpoints :
//    GET  /pw/state            → onglets, URL/titre actifs, chargement
//    POST /pw/tab              → créer un onglet ({url?})
//    POST /pw/select           → activer un onglet ({id})
//    POST /pw/close            → fermer un onglet ({id})
//    POST /pw/nav              → naviguer l'onglet actif ({url})
//    POST /pw/act              → {action: back|forward|reload|stop|home}
//    GET  /pw/frame            → JPEG du viewport de l'onglet actif (CDP)
//    POST /pw/click            → clic viewport ({x, y}) + élément inspecté
//    GET  /pw/dom              → arbre DOM de l'onglet actif
//    GET  /pw/css              → feuilles de style + CSS chargés
//    GET  /pw/js               → scripts chargés (balises + chunks)
//    GET  /pw/console          → messages console/exceptions capturés
//    GET  /pw/network          → requêtes réseau capturées (Playwright)
//    POST /pw/eval             → évaluer du JS dans la page ({js})
// ══════════════════════════════════════════════════════════════
"use strict";

const fs = require("fs");
const os = require("os");
const path = require("path");
const { chromium } = require("playwright");

// ── Recherche d'un Chromium utilisable ──
// Le paquet Playwright et le navigateur installé ne sont pas toujours de la même
// révision (ex. Playwright 1.66 attend chromium-1259, le cache contient 1234) :
// chromium.launch() échoue alors avec « Executable doesn't exist ». On cherche
// donc un exécutable existant : variables d'environnement, cache Playwright
// (toute révision), puis Chromium / Chrome / Edge du système.
const SYSTEM_CHROMIUM = {
  win32: [
    "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
    "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe",
    "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
    "C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe",
  ],
  darwin: [
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    "/Applications/Chromium.app/Contents/MacOS/Chromium",
    "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
  ],
  linux: [
    "/usr/bin/chromium",
    "/usr/bin/chromium-browser",
    "/usr/bin/google-chrome",
    "/usr/bin/google-chrome-stable",
    "/snap/bin/chromium",
    "/usr/lib/chromium/chromium",
  ],
};
const CACHE_LAYOUTS = [
  ["chrome-linux/chrome", "chrome-linux64/chrome", "chrome-win/chrome.exe", "chrome-win64/chrome.exe", "chrome-mac/Chromium.app/Contents/MacOS/Chromium"],
  ["chrome-headless-shell-linux64/chrome-headless-shell", "chrome-headless-shell-win64/chrome-headless-shell.exe", "chrome-headless-shell-mac-x64/chrome-headless-shell", "chrome-headless-shell-mac-arm64/chrome-headless-shell"],
];
function pwCacheDirs() {
  const dirs = [];
  if (process.env.PLAYWRIGHT_BROWSERS_PATH) dirs.push(process.env.PLAYWRIGHT_BROWSERS_PATH);
  dirs.push("/ms-playwright");
  const home = os.homedir();
  if (process.platform === "win32" && process.env.LOCALAPPDATA) dirs.push(path.join(process.env.LOCALAPPDATA, "ms-playwright"));
  else if (process.platform === "darwin") dirs.push(path.join(home, "Library", "Caches", "ms-playwright"));
  else dirs.push(path.join(home, ".cache", "ms-playwright"));
  return dirs;
}
function isFile(p) {
  try { return !!p && fs.statSync(p).isFile(); } catch (e) { return false; }
}
function resolveChromiumExecutable() {
  for (const key of ["PW_CHROMIUM_EXECUTABLE", "PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH", "CHROMIUM_PATH"]) {
    if (process.env[key] && isFile(process.env[key])) return process.env[key];
  }
  for (const root of pwCacheDirs()) {
    let entries;
    try { entries = fs.readdirSync(root, { withFileTypes: true }); } catch (e) { continue; }
    const revs = entries
      .filter((d) => d.isDirectory() && /^chromium/.test(d.name))
      .map((d) => d.name)
      .sort()
      .reverse();
    for (const dir of revs) {
      const layouts = /^chromium_headless_shell/.test(dir) ? CACHE_LAYOUTS[1] : CACHE_LAYOUTS[0];
      for (const rel of layouts) {
        const p = path.join(root, dir, rel);
        if (isFile(p)) return p;
      }
    }
  }
  for (const p of SYSTEM_CHROMIUM[process.platform] || []) {
    if (isFile(p)) return p;
  }
  return null;
}

const HOME = "https://www.matcherino.com/";
const VIEWPORT = { width: 1280, height: 800 };
const UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36";

let browser = null;
let context = null;
let tabs = []; // [{ id, page, cdp, url, title, loading, console[], network[], pending{} }]
let activeIdx = 0;
let nextId = 1;
let frameCache = null; // { tabId, buf, at }
let launching = null;
let tabInit = null; // verrou pour l'onglet initial
let visibleMode = false; // true = Chromium visible (fenêtre réelle) — nécessaire pour certaines connexions
const knownPages = new Set(); // pages déjà suivies (évite les doublons via context.on('page'))

// ── Helpers ──
// Réponse d'erreur uniforme : 503 si Chromium est absent du serveur (message
// clair pour l'interface), 500 pour les autres erreurs.
function pwFail(res, e) {
  const unavailable = !!(e && e.code === "PW_UNAVAILABLE");
  res.status(unavailable ? 503 : 500).json({ ok: false, unavailable, error: (e && e.message) || String(e) });
}
function active() {
  return tabs[activeIdx] || null;
}
const timeout = (ms) => new Promise((r) => setTimeout(r, ms));

// Lance UNIQUEMENT le navigateur + contexte (jamais d'onglet ici — évite la
// récursion avec newTab). L'onglet initial est créé par ensureInitialTab().
async function ensureBrowser() {
  if (browser && browser.isConnected()) return browser;
  if (launching) return launching;
  launching = (async () => {
    // --allow-running-insecure-content : autorise l'extension injectée (test) à joindre
    // le serveur local http://localhost:3000 depuis une page https (matcherino.com),
    // comme le ferait une vraie extension Chrome avec ses host_permissions.
    // En mode visible (headless:false), une vraie fenêtre Chromium s'ouvre : Supercell
    // accepte la connexion (le headless est détecté et bloqué).
    const exe = resolveChromiumExecutable();
    const launchOpts = { headless: !visibleMode, args: ["--no-sandbox", "--allow-running-insecure-content"] };
    if (exe) launchOpts.executablePath = exe;
    try {
      browser = await chromium.launch(launchOpts);
    } catch (e) {
      const m = String((e && e.message) || e);
      if (/Executable doesn't exist|browserType\.launch|Failed to launch|ENOENT/i.test(m)) {
        const err = new Error("Chromium n'est pas installé sur ce serveur. Installe Chromium (ou lance « npx playwright install chromium »), puis redémarre le serveur.");
        err.code = "PW_UNAVAILABLE";
        throw err;
      }
      throw e;
    }
    context = await browser.newContext({ viewport: VIEWPORT, userAgent: UA });
    // Fenêtres/popups ouvertes par le site → nouvel onglet
    context.on("page", (p) => {
      addTabFor(p);
    });
  })();
  try {
    await launching;
  } finally {
    launching = null;
  }
  return browser;
}

// Onglet initial (Matcherino) si aucun onglet n'existe — verrou anti-doublon.
function ensureInitialTab() {
  if (tabs.length > 0) return Promise.resolve();
  if (tabInit) return tabInit;
  tabInit = (async () => {
    await ensureBrowser();
    if (tabs.length === 0) await newTabRaw(HOME);
  })().finally(() => {
    tabInit = null;
  });
  return tabInit;
}

// L'extension Tournely (injectée pour les tests) appelle le serveur local
// http://localhost:3000 depuis une page https (matcherino.com) : Chrome bloque
// ce mélange http/https au niveau du renderer, ce qu'une vraie extension
// contourne grâce à ses host_permissions. Ici, on intercepte ces requêtes au
// niveau réseau Playwright et on les sert depuis Node — équivalent fidèle.
async function installLocalhostRoute(tab) {
  const p = tab.page;
  await p.route("http://localhost:3000/api/**", async (route) => {
    const req = route.request();
    const method = req.method();
    const headers = req.headers();
    try {
      if (method === "OPTIONS") {
        await route.fulfill({
          status: 204,
          headers: {
            "access-control-allow-origin": headers["origin"] || "*",
            "access-control-allow-methods": "GET, POST, PUT, DELETE, OPTIONS",
            "access-control-allow-headers": "Content-Type, x-tourn-token",
          },
        });
        return;
      }
      const resp = await fetch(req.url(), {
        method,
        headers: {
          "Content-Type": headers["content-type"] || "application/json",
          ...(headers["x-tourn-token"] ? { "x-tourn-token": headers["x-tourn-token"] } : {}),
        },
        body: req.postData() || undefined,
        redirect: "manual",
      });
      const body = Buffer.from(await resp.arrayBuffer());
      const resHeaders = {
        "access-control-allow-origin": headers["origin"] || "*",
        "content-type": resp.headers.get("content-type") || "application/json",
      };
      await route.fulfill({ status: resp.status, headers: resHeaders, body });
    } catch (e) {
      await route.abort("failed");
    }
  });
}

function wirePage(tab) {
  const p = tab.page;
  installLocalhostRoute(tab).catch(() => {});
  p.on("console", (m) => {
    tab.console.push({ t: Date.now(), type: m.type(), text: m.text().slice(0, 500) });
    if (tab.console.length > 600) tab.console = tab.console.slice(-600);
  });
  p.on("pageerror", (e) => {
    tab.console.push({ t: Date.now(), type: "error", text: "Uncaught " + (e.message || String(e)).slice(0, 500) });
    if (tab.console.length > 600) tab.console = tab.console.slice(-600);
  });
  p.on("request", (r) => {
    tab.network.push({
      t: Date.now(), kind: "req", id: r.url() + "#" + Date.now(),
      url: r.url(), method: r.method(), type: r.resourceType(),
    });
    tab.pending[r.url()] = { at: Date.now() };
    if (tab.network.length > 800) tab.network = tab.network.slice(-800);
  });
  p.on("response", (r) => {
    const pend = tab.pending[r.url()];
    const dur = pend ? Date.now() - pend.at : null;
    delete tab.pending[r.url()];
    tab.network.push({
      t: Date.now(), kind: "res", id: r.url() + "#" + Date.now(),
      url: r.url(), status: r.status(), type: r.request().resourceType(),
      dur,
    });
    if (tab.network.length > 800) tab.network = tab.network.slice(-800);
  });
  p.on("requestfailed", (r) => {
    tab.network.push({
      t: Date.now(), kind: "err", id: r.url() + "#" + Date.now(),
      url: r.url(), error: (r.failure() && r.failure().errorText) || "failed",
    });
    if (tab.network.length > 800) tab.network = tab.network.slice(-800);
  });
  p.on("framenavigated", (f) => {
    if (f === p.mainFrame()) tab.url = p.url();
  });
}

function addTabFor(p) {
  // context.on('page') se déclenche AUSSI pour context.newPage() — on ne suit
  // chaque page qu'une seule fois (sinon onglet fantôme en double).
  if (knownPages.has(p)) return null;
  knownPages.add(p);
  const tab = { id: nextId++, page: p, cdp: null, url: "", title: "", loading: false, console: [], network: [], pending: {}, wsframes: [], wsHooked: false, reqBodies: [], reqHooked: false };
  wirePage(tab);
  tabs.push(tab);
  return tab;
}

async function newTabRaw(url) {
  const p = await context.newPage();
  // context.on('page') suit déjà la page → addTabFor renvoie null ; on retrouve
  // alors l'onglet créé par l'événement pour ne pas l'écraser.
  let tab = addTabFor(p);
  if (!tab) tab = tabs.find((t) => t.page === p) || null;
  if (!tab) return null;
  activeIdx = tabs.indexOf(tab);
  if (url) goto(tab, url);
  return tab;
}

async function newTab(url) {
  await ensureBrowser();
  return newTabRaw(url);
}

// Navigation en arrière-plan : ne bloque jamais l'API (l'état loading + la
// capture suivante montrent la progression, comme un vrai navigateur).
function goto(tab, url, opts) {
  tab.loading = true;
  tab.url = url;
  (async () => {
    try {
      await tab.page.goto(url, { waitUntil: "commit", timeout: 60000 });
    } catch (e) {
      tab.console.push({ t: Date.now(), type: "error", text: "Navigation " + url + " : " + (e.message || e).slice(0, 200) });
      if (tab.console.length > 600) tab.console = tab.console.slice(-600);
    } finally {
      tab.loading = false;
    }
  })();
}

async function tabInfo(tab) {
  try {
    tab.url = tab.page.url() || tab.url;
  } catch (e) {}
  try {
    tab.title = await Promise.race([tab.page.title(), timeout(1200).then(() => "")]);
  } catch (e) {}
  return { id: tab.id, url: tab.url, title: tab.title, loading: tab.loading };
}

async function screenshotActive() {
  const tab = active();
  if (!tab) return null;
  try {
    if (!tab.cdp) tab.cdp = await context.newCDPSession(tab.page);
    const { data } = await tab.cdp.send("Page.captureScreenshot", { format: "jpeg", quality: 60 });
    frameCache = { tabId: tab.id, buf: Buffer.from(data, "base64"), at: Date.now() };
    return frameCache.buf;
  } catch (e) {
    // Session morte (navigation/recréation) → on réessaie une fois.
    try {
      tab.cdp = await context.newCDPSession(tab.page);
      const { data } = await tab.cdp.send("Page.captureScreenshot", { format: "jpeg", quality: 60 });
      frameCache = { tabId: tab.id, buf: Buffer.from(data, "base64"), at: Date.now() };
      return frameCache.buf;
    } catch (e2) {
      return frameCache && frameCache.tabId === tab.id ? frameCache.buf : null;
    }
  }
}

// Défilement de l'onglet actif. Beaucoup de sites (Matcherino) scrollent dans un
// CONTENEUR interne (overflow-y:auto) et pas dans le document → on détecte le
// plus grand conteneur scrollable et on scrolle dessus ; sinon window.
// delta=0/to=null = simple lecture (scrollInfo).
async function scrollApply(tab, delta, to) {
  try {
    return await tab.page.evaluate(
      ([d, t]) => {
        const cands = Array.from(document.querySelectorAll("*")).filter((e) => {
          const oy = getComputedStyle(e).overflowY;
          return (oy === "auto" || oy === "scroll") && e.scrollHeight > e.clientHeight + 50;
        });
        cands.sort((a, b) => b.scrollHeight - b.clientHeight - (a.scrollHeight - a.clientHeight));
        const el = cands[0] || null;
        if (el) {
          // behavior:'instant' : le conteneur (ex. Matcherino) a scroll-behavior:smooth
          // → un scroll animé rendrait la lecture immédiate de scrollTop décalée.
          const max = el.scrollHeight - el.clientHeight;
          if (t != null) el.scrollTo({ top: Math.max(0, Math.min(t, max)), behavior: "instant" });
          else el.scrollBy({ top: d, behavior: "instant" });
          return { scroller: el.tagName + (el.className ? "." + String(el.className).trim().split(/\s+/)[0] : ""), y: Math.round(el.scrollTop), max, totalH: el.scrollHeight, innerH: el.clientHeight };
        }
        const maxW = Math.max(document.documentElement.scrollHeight - window.innerHeight, 0);
        if (t != null) window.scrollTo({ top: Math.max(0, Math.min(t, maxW)), behavior: "instant" });
        else window.scrollBy({ top: d, behavior: "instant" });
        return { scroller: "window", y: Math.round(window.scrollY), max: maxW, totalH: document.documentElement.scrollHeight, innerH: window.innerHeight };
      },
      [delta == null ? 0 : Math.round(delta), to == null ? null : Math.round(to)]
    ).catch(() => null);
  } catch (e) {
    return null;
  }
}

async function clickAt(tab, x, y) {
  let detail = null;
  try {
    await tab.page.mouse.click(x, y);
    await tab.page.waitForTimeout(200);
    detail = await tab.page.evaluate(([cx, cy]) => {
      const el = document.elementFromPoint(cx, cy);
      if (!el) return null;
      const s = getComputedStyle(el);
      const r = el.getBoundingClientRect();
      const walk = [];
      let cur = el;
      for (let i = 0; i < 4 && cur; i++) { walk.push(cur.tagName.toLowerCase() + (cur.id ? "#" + cur.id : "")); cur = cur.parentElement; }
      return {
        tag: el.tagName.toLowerCase(),
        id: el.id || null,
        classes: el.className ? String(el.className).split(/\s+/).filter(Boolean).slice(0, 20) : [],
        attrs: Array.from(el.attributes || []).slice(0, 50).map((a) => [a.name, a.value.slice(0, 150)]),
        text: (el.textContent || "").trim().replace(/\s+/g, " ").slice(0, 250),
        css: {
          color: s.color, background: s.backgroundColor, font: s.fontFamily,
          size: s.fontSize, display: s.display, position: s.position,
          margin: s.margin, padding: s.padding, border: s.border,
          width: Math.round(r.width), height: Math.round(r.height), zIndex: s.zIndex, opacity: s.opacity,
        },
        rect: { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) },
        path: walk,
      };
    }, [x, y]).catch(() => null);
  } catch (e) {
    return { error: e.message.slice(0, 200) };
  }
  return { x, y, detail };
}

async function domTree(tab) {
  try {
    return await tab.page.evaluate(() => {
      const MAX_NODES = 700;
      const MAX_DEPTH = 12;
      let count = 0;
      function node(el, depth) {
        if (count >= MAX_NODES || depth > MAX_DEPTH) return null;
        count++;
        const n = { tag: el.tagName ? el.tagName.toLowerCase() : "#text" };
        if (el.id) n.id = el.id;
        if (el.className && typeof el.className === "string") {
          const c = el.className.trim().split(/\s+/).filter(Boolean);
          if (c.length) n.classes = c.slice(0, 12);
        }
        if (el.tagName === "A" && el.getAttribute("href")) n.href = el.getAttribute("href").slice(0, 120);
        if (el.tagName === "IMG") { n.src = (el.getAttribute("src") || "").slice(0, 120); }
        const kids = [];
        for (const c of el.children) {
          const s = node(c, depth + 1);
          if (s) kids.push(s);
        }
        if (kids.length) n.children = kids;
        return n;
      }
      return node(document.documentElement, 0);
    }).catch((e) => ({ error: e.message.slice(0, 200) }));
  } catch (e) {
    return { error: e.message.slice(0, 200) };
  }
}

async function cssInfo(tab) {
  try {
    return await tab.page.evaluate(() => {
      const sheets = Array.from(document.styleSheets).map((s, i) => {
        let rules = 0;
        try { rules = s.cssRules ? s.cssRules.length : 0; } catch (e) {}
        return { idx: i, href: s.href ? s.href.slice(0, 160) : "<inline>", rules };
      });
      const fonts = Array.from(document.fonts || []).map((f) => f.family + " " + f.weight + " " + f.style).slice(0, 30);
      return { sheets, fonts };
    }).catch((e) => ({ error: e.message.slice(0, 200) }));
  } catch (e) {
    return { error: e.message.slice(0, 200) };
  }
}

async function jsInfo(tab) {
  try {
    return await tab.page.evaluate(() => {
      const scripts = Array.from(document.scripts)
        .map((s) => (s.src ? s.src.slice(0, 200) : "<inline>"))
        .filter((v, i, a) => a.indexOf(v) === i);
      const resources = (performance.getEntriesByType("resource") || [])
        .filter((e) => /\.js(\?|$)/.test(e.name))
        .map((e) => e.name.slice(0, 200));
      return { scripts: scripts.slice(0, 100), modules: resources.slice(0, 100) };
    }).catch((e) => ({ error: e.message.slice(0, 200) }));
  } catch (e) {
    return { error: e.message.slice(0, 200) };
  }
}

// ── Routes ──
function initPwBrowser(app) {
  app.get("/pw/state", async (req, res) => {
    try {
      await ensureInitialTab();
      // Sécurité : si l'onglet actif est resté sur about:blank (goto initial
      // interrompu pendant le démarrage), on relance la page d'accueil.
      const a0 = active();
      if (a0 && !a0.loading && (!a0.url || a0.url === "about:blank")) goto(a0, HOME);
      const list = [];
      for (let i = 0; i < tabs.length; i++) list.push(await tabInfo(tabs[i]));
      const act = active();
      const scroll = act ? await scrollApply(act, 0, null) : null;
      res.json({ ok: true, tabs: list, active: activeIdx, url: act ? act.url : "", title: act ? act.title : "", loading: act ? act.loading : false, viewport: VIEWPORT, scroll });
    } catch (e) {
      pwFail(res, e);
    }
  });

  app.post("/pw/tab", async (req, res) => {
    try {
      await ensureBrowser();
      const url = (req.body && req.body.url) || HOME;
      const tab = await newTab(url);
      res.json({ ok: true, id: tab.id, url });
    } catch (e) {
      pwFail(res, e);
    }
  });

  // POST /pw/visible — relance le navigateur en mode VISIBLE (fenêtre réelle Chromium).
  // Supercell ID bloque la connexion depuis un Chromium headless (« unusual activity »).
  app.post("/pw/visible", async (req, res) => {
    try {
      // Ferme le navigateur existant (headless) s'il tourne
      try { if (browser && browser.isConnected()) await browser.close(); } catch (e) {}
      tabs = [];
      activeIdx = 0;
      frameCache = null;
      knownPages.clear();
      visibleMode = true;
      await ensureBrowser();
      await ensureInitialTab();
      res.json({ ok: true, mode: "visible", url: HOME });
    } catch (e) {
      pwFail(res, e);
    }
  });

  app.post("/pw/select", (req, res) => {
    const id = req.body && req.body.id;
    const idx = tabs.findIndex((t) => t.id === id);
    if (idx < 0) return res.status(404).json({ ok: false, error: "Onglet inconnu" });
    activeIdx = idx;
    frameCache = null;
    res.json({ ok: true, active: idx });
  });

  app.post("/pw/close", async (req, res) => {
    const id = req.body && req.body.id;
    const idx = tabs.findIndex((t) => t.id === id);
    if (idx < 0) return res.status(404).json({ ok: false, error: "Onglet inconnu" });
    try { await tabs[idx].page.close(); } catch (e) {}
    tabs.splice(idx, 1);
    if (activeIdx >= tabs.length) activeIdx = tabs.length - 1;
    if (activeIdx < 0) activeIdx = 0;
    if (tabs.length === 0) { await ensureInitialTab(); }
    frameCache = null;
    res.json({ ok: true });
  });

  app.post("/pw/nav", async (req, res) => {
    try {
      await ensureInitialTab();
      const tab = active();
      const url = req.body && req.body.url;
      if (!url || !tab) return res.status(400).json({ ok: false, error: "URL requise" });
      goto(tab, url);
      res.json({ ok: true, url });
    } catch (e) {
      pwFail(res, e);
    }
  });

  app.post("/pw/act", async (req, res) => {
    try {
      await ensureInitialTab();
      const tab = active();
      if (!tab) return res.status(404).json({ ok: false, error: "Aucun onglet" });
      const action = req.body && req.body.action;
      if (action === "back") {
        tab.loading = true;
        tab.page.goBack({ waitUntil: "commit", timeout: 45000 }).catch(() => {}).finally(() => (tab.loading = false));
      } else if (action === "forward") {
        tab.loading = true;
        tab.page.goForward({ waitUntil: "commit", timeout: 45000 }).catch(() => {}).finally(() => (tab.loading = false));
      } else if (action === "reload") {
        tab.loading = true;
        tab.page.reload({ waitUntil: "commit", timeout: 45000 }).catch(() => {}).finally(() => (tab.loading = false));
      } else if (action === "stop") {
        tab.page.evaluate(() => window.stop()).catch(() => {});
        tab.loading = false;
      } else if (action === "home") {
        goto(tab, HOME);
      } else {
        return res.status(400).json({ ok: false, error: "Action inconnue" });
      }
      res.json({ ok: true, action });
    } catch (e) {
      pwFail(res, e);
    }
  });

  app.post("/pw/scroll", async (req, res) => {
    try {
      await ensureInitialTab();
      const tab = active();
      const delta = Number((req.body && req.body.delta) || 0);
      const to = req.body && req.body.to != null ? Number(req.body.to) : null;
      if (!tab) return res.status(404).json({ ok: false, error: "Aucun onglet" });
      const s = await scrollApply(tab, delta, to);
      res.json({ ok: true, scroll: s });
    } catch (e) {
      pwFail(res, e);
    }
  });

  app.get("/pw/frame", async (req, res) => {
    try {
      await ensureInitialTab();
      const buf = await screenshotActive();
      if (!buf) return res.status(404).end();
      res.set("Content-Type", "image/jpeg");
      res.set("Cache-Control", "no-store");
      res.send(buf);
    } catch (e) {
      res.status(500).end();
    }
  });

  app.post("/pw/click", async (req, res) => {
    try {
      await ensureInitialTab();
      const tab = active();
      const x = req.body && req.body.x;
      const y = req.body && req.body.y;
      if (!tab || x == null || y == null) return res.status(400).json({ ok: false, error: "x/y requis" });
      res.json(await clickAt(tab, x, y));
    } catch (e) {
      pwFail(res, e);
    }
  });

  // Saisie clavier : tape {text} dans l'élément focalisé de la page (après un
  // clic {x,y} optionnel pour focus), et/ou presse des touches spéciales {keys}
  // ("Enter", "Tab", "Backspace", "Escape"…). Clavier → vraies frappes CDP :
  // React/contrôlés reçoivent keydown/input comme dans un vrai navigateur.
  app.post("/pw/type", async (req, res) => {
    try {
      await ensureInitialTab();
      const tab = active();
      if (!tab) return res.status(404).json({ ok: false, error: "Aucun onglet" });
      const body = req.body || {};
      const x = body.x, y = body.y;
      if (x != null && y != null) {
        await tab.page.mouse.click(x, y);
        await tab.page.waitForTimeout(200);
      }
      let typed = 0;
      if (body.text) {
        const delay = body.delay != null ? Number(body.delay) : 30;
        await tab.page.keyboard.type(String(body.text), { delay });
        typed += String(body.text).length;
      }
      if (Array.isArray(body.keys)) {
        for (const k of body.keys) {
          await tab.page.keyboard.press(String(k));
          typed++;
        }
      }
      res.json({ ok: true, typed });
    } catch (e) {
      pwFail(res, e);
    }
  });

  app.get("/pw/dom", async (req, res) => {
    try {
      await ensureInitialTab();
      const tab = active();
      if (!tab) return res.status(404).json({ ok: false, error: "Aucun onglet" });
      res.json(await domTree(tab));
    } catch (e) {
      pwFail(res, e);
    }
  });

  app.get("/pw/css", async (req, res) => {
    try {
      await ensureInitialTab();
      const tab = active();
      if (!tab) return res.status(404).json({ ok: false, error: "Aucun onglet" });
      res.json(await cssInfo(tab));
    } catch (e) {
      pwFail(res, e);
    }
  });

  app.get("/pw/js", async (req, res) => {
    try {
      await ensureInitialTab();
      const tab = active();
      if (!tab) return res.status(404).json({ ok: false, error: "Aucun onglet" });
      res.json(await jsInfo(tab));
    } catch (e) {
      pwFail(res, e);
    }
  });

  app.get("/pw/console", async (req, res) => {
    try { await ensureInitialTab(); } catch (e) { return pwFail(res, e); }
    const tab = active();
    if (!tab) return res.status(404).json({ ok: false, error: "Aucun onglet" });
    res.json({ ok: true, logs: tab.console.slice(-300) });
  });

  app.get("/pw/network", async (req, res) => {
    try { await ensureInitialTab(); } catch (e) { return pwFail(res, e); }
    const tab = active();
    if (!tab) return res.status(404).json({ ok: false, error: "Aucun onglet" });
    res.json({ ok: true, entries: tab.network.slice(-300) });
  });

  // Capture des frames WebSocket via CDP (Network.webSocketFrame*). POST pour
  // activer (et vider le buffer), GET pour lire. Utile pour identifier les
  // actions réelles (check-in, bracket) qui passent par WS et pas par fetch.
  app.post("/pw/ws-capture", async (req, res) => {
    try {
      await ensureInitialTab();
      const tab = active();
      if (!tab) return res.status(404).json({ ok: false, error: "Aucun onglet" });
      if (!tab.cdp) tab.cdp = await context.newCDPSession(tab.page);
      if (!tab.wsHooked) {
        tab.wsframes = [];
        tab.cdp.send("Network.enable").catch(() => {});
        tab.cdp.on("Network.webSocketFrameReceived", (e) => {
          const d = (e.response && e.response.payloadData) || "";
          tab.wsframes.push({ t: Date.now(), dir: "recv", data: String(d).slice(0, 400) });
          if (tab.wsframes.length > 400) tab.wsframes = tab.wsframes.slice(-400);
        });
        tab.cdp.on("Network.webSocketFrameSent", (e) => {
          const d = (e.response && e.response.payloadData) || "";
          tab.wsframes.push({ t: Date.now(), dir: "send", data: String(d).slice(0, 400) });
          if (tab.wsframes.length > 400) tab.wsframes = tab.wsframes.slice(-400);
        });
        tab.wsHooked = true;
      } else {
        tab.wsframes = [];
      }
      res.json({ ok: true, hooked: true, count: tab.wsframes.length });
    } catch (e) {
      pwFail(res, e);
    }
  });

  app.get("/pw/ws-capture", async (req, res) => {
    try {
      await ensureInitialTab();
      const tab = active();
      if (!tab) return res.status(404).json({ ok: false, error: "Aucun onglet" });
      res.json({ ok: true, hooked: !!tab.wsHooked, frames: tab.wsframes.slice(-300) });
    } catch (e) {
      pwFail(res, e);
    }
  });

  // Capture des corps de requêtes POST vers api.matcherino.com (les actions
  // bracket passent par une iframe cross-origin, invisibles pour un hook page).
  app.post("/pw/req-capture", async (req, res) => {
    try {
      await ensureInitialTab();
      const tab = active();
      if (!tab) return res.status(404).json({ ok: false, error: "Aucun onglet" });
      if (!tab.cdp) tab.cdp = await context.newCDPSession(tab.page);
      if (!tab.reqHooked) {
        tab.reqBodies = [];
        tab.cdp.send("Network.enable").catch(() => {});
        tab.cdp.on("Network.requestWillBeSent", (e) => {
          const u = e.request && e.request.url || "";
          if (/__api\//.test(u)) {
            const hdrs = e.request.headers || {};
            tab.reqBodies.push({
              t: Date.now(), method: e.request.method, url: u.slice(0, 260),
              postData: e.request.postData ? String(e.request.postData).slice(0, 800) : null,
              auth: (hdrs["x-mno-auth"] || "").slice(0, 300),
              hdrs: JSON.stringify(hdrs).slice(0, 1200),
            });
            if (tab.reqBodies.length > 300) tab.reqBodies = tab.reqBodies.slice(-300);
          }
        });
        tab.reqHooked = true;
      } else {
        tab.reqBodies = [];
      }
      res.json({ ok: true, hooked: true });
    } catch (e) {
      pwFail(res, e);
    }
  });

  app.get("/pw/req-capture", async (req, res) => {
    try {
      await ensureInitialTab();
      const tab = active();
      if (!tab) return res.status(404).json({ ok: false, error: "Aucun onglet" });
      res.json({ ok: true, hooked: !!tab.reqHooked, bodies: tab.reqBodies.slice(-200) });
    } catch (e) {
      pwFail(res, e);
    }
  });

  app.post("/pw/eval", async (req, res) => {
    try {
      await ensureInitialTab();
      const tab = active();
      const js = req.body && req.body.js;
      if (!tab || !js) return res.status(400).json({ ok: false, error: "js requis" });
      const r = await tab.page.evaluate(js).catch((e) => ({ __error: String(e && e.message ? e.message : e).slice(0, 300) }));
      res.json({ ok: true, result: r });
    } catch (e) {
      pwFail(res, e);
    }
  });

  // Santé : le navigateur est-il lancé ?
  app.get("/pw/health", (req, res) => {
    res.json({ ok: true, browserUp: !!(browser && browser.isConnected()), tabs: tabs.length, active: activeIdx });
  });
}

module.exports = { initPwBrowser };
