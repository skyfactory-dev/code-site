// Skweby Desktop — serveur miroir local (aperçu Freebuff).
// Le preview Freebuff ne peut pas embarquer une fenêtre Electron native : ce module
// expose une page web qui streame la VRAIE fenêtre Chromium (captures périodiques via
// desktopCapturer) et relaie clics / saisie / navigation vers l'application réelle.
// Aucun proxy, aucune réécriture d'URL : le rendu reste 100 % Chromium.
const http = require("http");
const { desktopCapturer } = require("electron");

// Doit correspondre à CHROME_HEIGHT de tabs.js (barre d'onglets + adresse).
const CHROME_H = 86;

const PAGE = `<!DOCTYPE html>
<html lang="fr">
<head>
<meta charset="UTF-8">
<title>Skweby — Live Preview</title>
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  html, body { height: 100%; background: #10131c; color: #e8ebf4; font-family: "Segoe UI", system-ui, sans-serif; }
  body { display: flex; flex-direction: column; overflow: hidden; }
  .bar { display: flex; align-items: center; gap: 6px; padding: 8px 10px; background: #171b28; border-bottom: 1px solid #262d40; }
  .bar button { border: 0; background: #262d40; color: #e8ebf4; border-radius: 7px; padding: 6px 11px; cursor: pointer; font-size: 13px; }
  .bar button:hover { background: #343c56; }
  .bar input { flex: 1; border: 1px solid #262d40; background: #10131c; color: #e8ebf4; border-radius: 16px; padding: 7px 14px; font-size: 13px; outline: 0; }
  .status { font-size: 11px; color: #8a94ad; padding: 4px 10px; }
  .stage { flex: 1; position: relative; overflow: hidden; background:
    radial-gradient(900px 500px at 50% -10%, #1b2340 0%, #10131c 60%); }
  img#shot { position: absolute; left: 50%; top: 50%; transform: translate(-50%, -50%);
    max-width: 100%; max-height: 100%; border-radius: 6px; box-shadow: 0 10px 40px rgba(0,0,0,.5);
    cursor: crosshair; background: #fff; }
  .ph { position: absolute; inset: 0; display: flex; align-items: center; justify-content: center;
    color: #8a94ad; font-size: 14px; }
  .hint { position: absolute; bottom: 8px; left: 50%; transform: translateX(-50%);
    font-size: 11px; color: #5c6b86; background: rgba(16,19,28,.7); padding: 4px 10px; border-radius: 12px; }
</style>
</head>
<body>
  <div class="bar">
    <button id="b-back" title="Précédent">←</button>
    <button id="b-fwd" title="Suivant">→</button>
    <button id="b-reload" title="Recharger">↻</button>
    <button id="b-home" title="Accueil">🏠</button>
    <input id="url" placeholder="URL du navigateur…" spellcheck="false" autocomplete="off">
    <button id="b-go">Aller</button>
    <button id="b-newtab" title="Nouvel onglet">+</button>
  </div>
  <div class="status" id="status">Connexion au navigateur…</div>
  <div class="stage">
    <div class="ph" id="ph">Démarrage de Skweby…</div>
    <img id="shot" alt="Skweby live" hidden>
    <div class="hint">Clic sur l'image = clic dans le navigateur réel · Écrire dans la page : cliquez puis tapez dans le champ URL ci-dessus avec le préfixe « type: »</div>
  </div>
<script>
  const $ = (id) => document.getElementById(id);
  const shot = $("shot"), ph = $("ph"), status = $("status"), url = $("url");
  let scale = 1;

  async function post(path, body) {
    try {
      const r = await fetch(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body || {}) });
      return await r.json().catch(() => ({}));
    } catch (e) { return { ok: false }; }
  }

  function refreshFrame() {
    const img = new Image();
    img.onload = () => {
      shot.src = img.src;
      shot.hidden = false;
      ph.hidden = true;
      status.textContent = "Connecté — rendu Chromium réel (capture en direct)";
      // Échelle affichée vs taille native (pour convertir les clics)
      if (shot.clientWidth > 0 && img.naturalWidth > 0) scale = img.naturalWidth / shot.clientWidth;
    };
    img.onerror = () => { setTimeout(refreshFrame, 1200); };
    img.src = "/mirror/frame?t=" + Date.now();
  }

  async function refreshState() {
    try {
      const r = await fetch("/mirror/state");
      const s = await r.json();
      if (s && s.url !== undefined) {
        url.value = s.url;
        const tabsInfo = (typeof s.tabs === "number" ? s.tabs : 0) + " onglet(s) · " + (s.title || "");
        status.textContent = "Connecté — " + tabsInfo + (s.error ? " · ⚠ " + s.error : "");
      }
    } catch (e) {}
    setTimeout(refreshState, 2000);
  }

  shot.addEventListener("click", (e) => {
    const rect = shot.getBoundingClientRect();
    const x = Math.round((e.clientX - rect.left) * scale);
    const y = Math.round((e.clientY - rect.top) * scale);
    post("/mirror/input", { kind: "click", x, y });
  });

  $("b-back").onclick = () => post("/mirror/act", { action: "back" });
  $("b-fwd").onclick = () => post("/mirror/act", { action: "forward" });
  $("b-reload").onclick = () => post("/mirror/act", { action: "reload" });
  $("b-home").onclick = () => post("/mirror/act", { action: "home" });
  $("b-newtab").onclick = () => post("/mirror/act", { action: "newtab" });
  $("b-go").onclick = go;
  url.addEventListener("keydown", (e) => { if (e.key === "Enter") go(); });

  function go() {
    const v = url.value.trim();
    if (!v) return;
    if (v.startsWith("type:")) {
      post("/mirror/input", { kind: "type", text: v.slice(5) });
    } else {
      post("/mirror/nav", { url: v });
    }
  }

  refreshFrame();
  setInterval(refreshFrame, 900);
  refreshState();
</script>
</body>
</html>`;

class MirrorServer {
  constructor(opts) {
    this.port = opts.port;
    this.getWin = opts.getWin;   // () => BrowserWindow
    this.getTabs = opts.getTabs; // () => TabManager
    this.frameJpeg = null;
    this.lastError = "";
    this.lastTarget = "chrome";  // chrome | page (pour la saisie)
  }

  async _capture() {
    try {
      const win = this.getWin();
      if (!win || win.isDestroyed()) return;
      const [w, h] = win.getSize();
      const sources = await desktopCapturer.getSources({
        types: ["window"],
        thumbnailSize: { width: w, height: h },
      });
      const title = win.getTitle();
      const src = sources.find((s) => s.name === title) || sources.find((s) => s.name && s.name.includes("Skweby"));
      if (!src || !src.thumbnail || src.thumbnail.isEmpty()) {
        this.lastError = "fenêtre introuvable";
        return;
      }
      this.frameJpeg = src.thumbnail.toJPEG(75);
      this.lastError = "";
    } catch (e) {
      this.lastError = e.message;
    }
  }

  _clientPoint(x, y) {
    // Convertit un point de l'image capturée (fenêtre OS complète) en coordonnées
    // relatives au contenu (la barre de titre Windows n'est pas dans le webContents).
    const win = this.getWin();
    if (!win || win.isDestroyed()) return { x, y, valid: false };
    const b = win.getBounds();
    const cb = win.getContentBounds();
    return { x: x - (b.x - cb.x), y: y - (b.y - cb.y), valid: true };
  }

  _sendInput(payload) {
    const win = this.getWin();
    const tabs = this.getTabs();
    if (!win || !tabs || win.isDestroyed()) return { ok: false, error: "fenêtre indisponible" };
    const active = tabs.getActive();
    if (payload.kind === "click") {
      const p = this._clientPoint(payload.x, payload.y);
      if (!p.valid || p.y < 0 || p.x < 0) return { ok: false, error: "hors zone" };
      const inChrome = p.y < CHROME_H;
      const wc = inChrome ? win.webContents : (active && active.view ? active.view.webContents : null);
      if (!wc || wc.isDestroyed()) return { ok: false, error: "cible indisponible" };
      const ly = inChrome ? p.y : p.y - CHROME_H;
      wc.sendInputEvent({ type: "mouseDown", x: p.x, y: ly, button: "left", clickCount: 1 });
      wc.sendInputEvent({ type: "mouseUp", x: p.x, y: ly, button: "left", clickCount: 1 });
      this.lastTarget = inChrome ? "chrome" : "page";
      return { ok: true, target: this.lastTarget };
    }
    if (payload.kind === "type") {
      const inChrome = this.lastTarget === "chrome";
      const wc = inChrome ? win.webContents : (active && active.view ? active.view.webContents : null);
      if (!wc || wc.isDestroyed()) return { ok: false };
      for (const ch of String(payload.text || "")) {
        wc.sendInputEvent({ type: "char", keyCode: ch });
      }
      return { ok: true, target: this.lastTarget };
    }
    if (payload.kind === "key") {
      const inChrome = this.lastTarget === "chrome";
      const wc = inChrome ? win.webContents : (active && active.view ? active.view.webContents : null);
      if (!wc || wc.isDestroyed()) return { ok: false };
      wc.sendInputEvent({ type: "keyDown", keyCode: payload.key });
      wc.sendInputEvent({ type: "keyUp", keyCode: payload.key });
      return { ok: true };
    }
    return { ok: false, error: "type inconnu" };
  }

  _cors(res) {
    res.setHeader("Access-Control-Allow-Origin", "*");
    res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
    res.setHeader("Access-Control-Allow-Headers", "Content-Type");
  }

  _handle(req, res) {
    this._cors(res);
    const u = req.url || "/";
    if (req.method === "OPTIONS") { res.writeHead(204); res.end(); return; }
    if (u === "/" || u === "/index.html") {
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      res.end(PAGE);
      return;
    }
    if (u.startsWith("/mirror/frame")) {
      if (!this.frameJpeg) { res.writeHead(204); res.end(); return; }
      res.writeHead(200, { "Content-Type": "image/jpeg", "Cache-Control": "no-store" });
      res.end(this.frameJpeg);
      return;
    }
    if (u.startsWith("/mirror/state")) {
      const tabs = this.getTabs();
      const active = tabs ? tabs.getActive() : null;
      const body = JSON.stringify({
        url: active ? active.url : "",
        title: active ? active.title : "",
        tabs: tabs ? tabs.tabs.length : 0,
        error: this.lastError,
      });
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(body);
      return;
    }
    if (u.startsWith("/mirror/nav")) {
      let body = "";
      req.on("data", (c) => (body += c));
      req.on("end", () => {
        try {
          const { url } = JSON.parse(body || "{}");
          const tabs = this.getTabs();
          if (tabs && url) tabs.navigate(tabs.activeId, url);
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end("{\"ok\":true}");
        } catch (e) { res.writeHead(400); res.end("{\"ok\":false}"); }
      });
      return;
    }
    if (u.startsWith("/mirror/act")) {
      let body = "";
      req.on("data", (c) => (body += c));
      req.on("end", () => {
        try {
          const { action } = JSON.parse(body || "{}");
          const tabs = this.getTabs();
          if (tabs && action === "back") tabs.back();
          else if (tabs && action === "forward") tabs.forward();
          else if (tabs && action === "reload") tabs.reload();
          else if (tabs && action === "stop") tabs.stop();
          else if (tabs && action === "home") tabs.home();
          else if (tabs && action === "newtab") tabs.createTab();
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end("{\"ok\":true}");
        } catch (e) { res.writeHead(400); res.end("{\"ok\":false}"); }
      });
      return;
    }
    if (u.startsWith("/mirror/input")) {
      let body = "";
      req.on("data", (c) => (body += c));
      req.on("end", () => {
        try {
          const payload = JSON.parse(body || "{}");
          const r = this._sendInput(payload);
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(JSON.stringify(r));
        } catch (e) { res.writeHead(400); res.end("{\"ok\":false}"); }
      });
      return;
    }
    res.writeHead(404); res.end();
  }

  start() {
    this._capture();
    this.timer = setInterval(() => this._capture(), 800);
    this.server = http.createServer((req, res) => this._handle(req, res));
    this.server.listen(this.port, "127.0.0.1", () => {
      console.log("[Skweby:mirror] aperçu live : http://localhost:" + this.port + "/");
    });
  }

  stop() {
    if (this.timer) clearInterval(this.timer);
    if (this.server) this.server.close();
  }
}

module.exports = { MirrorServer, CHROME_H };
