/* Skweby Browser — interface chrome (renderer).
   Toute la logique passe par window.skweby (pont sécurisé contextBridge).
   Les vraies pages web n'ont AUCUN accès à ce pont. */
const api = window.skweby;
const $ = (id) => document.getElementById(id);

const ENGINES = {
  google: { name: "Google", url: "https://www.google.com/search?q=" },
  ddg: { name: "DuckDuckGo", url: "https://duckduckgo.com/?q=" },
  bing: { name: "Bing", url: "https://www.bing.com/search?q=" },
};

let state = { tabs: [], activeId: null, private: false, settings: {}, bookmarks: [], history: [], downloads: [], zoom: 1 };
let menuOpen = false;
let openPanel = null;
let findOpen = false;

// ── utilitaires ──
function currentTab() {
  return state.tabs.find((t) => t.id === state.activeId) || null;
}
function esc(s) {
  return String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}
function fmtTime(ts) {
  if (!ts) return "";
  try {
    const d = new Date(ts);
    return d.toLocaleDateString() + " " + d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  } catch (e) { return ""; }
}
function fmtSize(bytes) {
  if (bytes == null) return "";
  if (bytes < 1024) return bytes + " o";
  if (bytes < 1048576) return (bytes / 1024).toFixed(1) + " Ko";
  if (bytes < 1073741824) return (bytes / 1048576).toFixed(1) + " Mo";
  return (bytes / 1073741824).toFixed(2) + " Go";
}

// ── barre d'onglets ──
function renderTabs() {
  const bar = $("tabbar");
  bar.innerHTML = "";
  for (const t of state.tabs) {
    const tab = document.createElement("div");
    tab.className = "tab" + (t.id === state.activeId ? " active" : "");
    tab.dataset.id = t.id;
    tab.title = t.url || t.title;
    const fav = document.createElement("span");
    fav.className = "fav";
    if (t.favicon) {
      const img = document.createElement("img");
      img.src = t.favicon;
      img.onerror = () => { img.remove(); fav.textContent = "🌐"; };
      fav.appendChild(img);
    } else {
      fav.textContent = t.loading ? "⏳" : (t.url ? "🌐" : "🆕");
    }
    const title = document.createElement("span");
    title.className = "t-title";
    title.textContent = t.title || "Nouvel onglet";
    const x = document.createElement("button");
    x.className = "t-x";
    x.textContent = "✕";
    x.title = "Fermer l'onglet";
    x.addEventListener("click", (e) => { e.stopPropagation(); api.closeTab(t.id); });
    tab.appendChild(fav);
    tab.appendChild(title);
    tab.appendChild(x);
    tab.addEventListener("click", () => api.switchTab(t.id));
    tab.addEventListener("auxclick", (e) => { if (e.button === 1) api.closeTab(t.id); });
    bar.appendChild(tab);
  }
  const add = document.createElement("button");
  add.className = "tab-add";
  add.textContent = "+";
  add.title = "Nouvel onglet (Ctrl+T)";
  add.addEventListener("click", () => api.createTab(""));
  bar.appendChild(add);
  if (state.private) {
    const badge = document.createElement("span");
    badge.className = "priv-badge";
    badge.textContent = "Privé";
    bar.appendChild(badge);
  }
}

// ── barre d'adresse ──
function renderAddr() {
  const t = currentTab();
  const addr = $("addr");
  if (document.activeElement !== addr) {
    addr.value = t && t.url && !/^file:.*(?:newtab|index)\.html/.test(t.url) ? t.url : "";
  }
  $("addr-lock").textContent = t && /^https:/i.test(t.url) ? "🔒" : "🌐";
  $("btn-back").disabled = !(t && t.canGoBack);
  $("btn-fwd").disabled = !(t && t.canGoForward);
  $("btn-reload").disabled = !t;
  $("btn-stop").disabled = !(t && t.loading);
  const star = $("btn-star");
  const isBm = t && t.url && state.bookmarks.some((b) => b.url === t.url);
  star.classList.toggle("on", !!isBm);
  star.textContent = isBm ? "★" : "☆";
}

function looksLikeUrl(input) {
  const s = input.trim();
  if (!s) return false;
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(s)) return true;
  if (/^(about|file|data|mailto|chrome-extension):/i.test(s)) return true;
  // domaine simple : example.com, www.x.y, localhost:3000, 127.0.0.1:80, sous.domaine.tld/chemin
  return /^([a-z0-9-]+\.)+[a-z]{2,}(:\d+)?(\/[^\s]*)?$/i.test(s) || /^(\d{1,3}\.){3}\d{1,3}(:\d+)?(\/[^\s]*)?$/.test(s) || /^localhost(:\d+)?(\/[^\s]*)?$/i.test(s);
}

function parseInput(raw) {
  const s = raw.trim();
  if (!s) return null;
  if (looksLikeUrl(s)) return /^[a-z][a-z0-9+.-]*:\/\//i.test(s) || /^(about|file|data|mailto|chrome-extension):/i.test(s) ? s : "https://" + s;
  const eng = ENGINES[state.settings.searchEngine] || ENGINES.google;
  return eng.url + encodeURIComponent(s);
}

function goInput() {
  const url = parseInput($("addr").value);
  if (url) api.navigate(url);
}

// ── menu ⋮ ──
function toggleMenu(force) {
  menuOpen = force != null ? force : !menuOpen;
  $("menu-drop").hidden = !menuOpen;
}
function closeAllOverlays() {
  toggleMenu(false);
  if (openPanel) closePanel();
  closeFind();
}

const MENU_ACTIONS = {
  newtab: () => api.createTab(""),
  newwin: () => api.newWindow(),
  private: () => api.newPrivateWindow(),
  history: () => openPanelUI("history"),
  downloads: () => openPanelUI("downloads"),
  bookmarks: () => openPanelUI("bookmarks"),
  find: () => openFind(),
  "zoom-in": () => api.zoom(1),
  "zoom-out": () => api.zoom(-1),
  "zoom-reset": () => api.zoomReset(),
  fullscreen: () => api.fullscreen(!document.fullscreenElement),
  devtools: () => api.devtools(),
  settings: () => openPanelUI("settings"),
};

// ── recherche dans la page ──
function openFind() {
  findOpen = true;
  $("findbar").hidden = false;
  $("find-input").value = "";
  $("find-count").textContent = "";
  $("find-input").focus();
}
function closeFind() {
  findOpen = false;
  $("findbar").hidden = true;
  api.stopFind();
}
function doFind(forward) {
  const text = $("find-input").value;
  if (text) api.find(text, forward);
  else $("find-count").textContent = "";
}

// ── panneaux (favoris / historique / téléchargements / paramètres) ──
function openPanelUI(name) {
  closeAllOverlays();
  openPanel = name;
  for (const p of ["bookmarks", "history", "downloads", "settings"]) {
    $("panel-" + p).classList.toggle("open", p === name);
  }
  if (name === "bookmarks") renderBookmarks();
  if (name === "history") renderHistory();
  if (name === "downloads") renderDownloads();
  if (name === "settings") renderSettings();
}
function closePanel() {
  openPanel = null;
  for (const p of ["bookmarks", "history", "downloads", "settings"]) {
    $("panel-" + p).classList.remove("open");
  }
}

function renderBookmarks() {
  const list = $("bm-list");
  list.innerHTML = "";
  if (!state.bookmarks.length) {
    list.innerHTML = '<div class="empty">Aucun favori. Appuyez sur Ctrl+D pour ajouter la page actuelle.</div>';
    return;
  }
  for (const b of state.bookmarks.slice().reverse()) {
    const row = document.createElement("div");
    row.className = "row";
    row.innerHTML = '<span class="ico">🔖</span><div class="r-main"><div class="r-title">' + esc(b.title || b.url) +
      '</div><div class="r-sub">' + esc(b.url) + "</div></div>";
    row.addEventListener("click", () => { closePanel(); api.createTab(b.url); });
    const del = document.createElement("button");
    del.className = "r-act";
    del.textContent = "🗑";
    del.title = "Supprimer";
    del.addEventListener("click", async (e) => {
      e.stopPropagation();
      state.bookmarks = await api.bookmarks.remove(b.url);
      renderBookmarks();
      renderAddr();
    });
    row.appendChild(del);
    list.appendChild(row);
  }
}

function renderHistory() {
  const q = ($("hist-search").value || "").toLowerCase();
  const list = $("hist-list");
  list.innerHTML = "";
  const items = state.history.filter((h) => !q || (h.title || "").toLowerCase().includes(q) || (h.url || "").toLowerCase().includes(q));
  if (!items.length) {
    list.innerHTML = '<div class="empty">' + (q ? "Aucun résultat." : "Historique vide.") + "</div>";
    return;
  }
  for (const h of items.slice().reverse()) {
    const row = document.createElement("div");
    row.className = "row";
    row.innerHTML = '<span class="ico">🕘</span><div class="r-main"><div class="r-title">' + esc(h.title || h.url) +
      '</div><div class="r-sub">' + esc(h.url) + " · " + esc(fmtTime(h.time)) + "</div></div>";
    row.addEventListener("click", () => { closePanel(); api.createTab(h.url); });
    const del = document.createElement("button");
    del.className = "r-act";
    del.textContent = "🗑";
    del.title = "Supprimer cette entrée";
    del.addEventListener("click", async (e) => {
      e.stopPropagation();
      state.history = await api.history.remove(h.url);
      renderHistory();
    });
    row.appendChild(del);
    list.appendChild(row);
  }
}

const DL_STATE = { progress: "⬇️ Téléchargement…", completed: "✅ Terminé", interrupted: "⏸️ Interrompu", cancelled: "🚫 Annulé" };
function renderDownloads() {
  const list = $("dl-list");
  list.innerHTML = "";
  if (!state.downloads.length) {
    list.innerHTML = '<div class="empty">Aucun téléchargement.</div>';
    return;
  }
  for (const d of state.downloads.slice().reverse()) {
    const row = document.createElement("div");
    row.className = "row";
    // Les entrées persistées (fichiers terminés) n'ont pas de champ `state`.
    const dlState = d.state || "completed";
    const pct = d.size ? Math.min(100, Math.round((d.received / d.size) * 100)) : (dlState === "completed" ? 100 : 0);
    const st = DL_STATE[dlState] || dlState;
    row.innerHTML =
      '<span class="ico">⬇️</span>' +
      '<div class="r-main"><div class="r-title">' + esc(d.filename || d.url) + "</div>" +
      '<div class="r-sub">' + esc(st) + " · " + esc(fmtSize(d.received)) + (d.size ? " / " + esc(fmtSize(d.size)) : "") +
      ' · <span style="color:var(--dim)">' + esc(d.url) + "</span></div>" +
      (d.size ? '<div class="prog" style="margin-top:4px"><i style="width:' + pct + '%"></i></div>' : "") +
      "</div>";
    const acts = document.createElement("div");
    acts.style.cssText = "display:flex;gap:2px;flex:none";
    if (dlState === "progressing") {
      const p = mkAct("⏸", "Pause");
      p.onclick = () => api.downloads.pause(d.id);
      const c = mkAct("✕", "Annuler");
      c.onclick = () => api.downloads.cancel(d.id);
      acts.append(p, c);
    } else if (dlState === "interrupted") {
      const r = mkAct("▶", "Reprendre");
      r.onclick = () => api.downloads.resume(d.id);
      acts.appendChild(r);
    }
    if (dlState === "completed") {
      const o = mkAct("📂", "Ouvrir le fichier");
      o.onclick = () => api.downloads.open(d.id);
      const s = mkAct("🗀", "Afficher dans le dossier");
      s.onclick = () => api.downloads.showInFolder(d.id);
      acts.append(o, s);
    }
    const rm = mkAct("🗑", "Supprimer l'entrée");
    rm.onclick = () => api.downloads.remove(d.id);
    acts.appendChild(rm);
    row.appendChild(acts);
    list.appendChild(row);
  }
}
function mkAct(label, title) {
  const b = document.createElement("button");
  b.className = "r-act";
  b.textContent = label;
  b.title = title;
  return b;
}

function renderSettings() {
  const s = state.settings;
  const body = $("set-body");
  const groups = [
    {
      h: "Général",
      rows: [
        ["searchEngine", "Moteur de recherche", "select", { google: "Google", ddg: "DuckDuckGo", bing: "Bing" }],
        ["homePage", "Page d'accueil", "text"],
        ["newTab", "Nouvel onglet", "select", { custom: "Page personnalisée", home: "Page d'accueil" }],
      ],
    },
    {
      h: "Apparence",
      rows: [["theme", "Thème", "select", { system: "Système", light: "Clair", dark: "Sombre" }]],
    },
    {
      h: "Navigation",
      rows: [["restoreTabs", "Restaurer les onglets au démarrage", "check"]],
    },
    {
      h: "Téléchargements",
      rows: [
        ["downloadDir", "Dossier de téléchargement (vide = défaut)", "text"],
        ["askWhereToSave", "Demander où enregistrer chaque fichier", "check"],
      ],
    },
    {
      h: "Confidentialité",
      rows: [
        ["_clearHistory", "Effacer l'historique", "btn"],
        ["_clearCookies", "Effacer les cookies et données de session", "btn"],
        ["_clearCache", "Vider le cache", "btn"],
      ],
    },
  ];
  body.innerHTML = "";
  for (const g of groups) {
    const wrap = document.createElement("div");
    wrap.className = "set-group";
    const h = document.createElement("h3");
    h.textContent = g.h;
    wrap.appendChild(h);
    for (const [key, label, type, opts] of g.rows) {
      const row = document.createElement("div");
      row.className = "set-row";
      if (type === "check") {
        const lab = document.createElement("label");
        lab.textContent = label;
        const inp = document.createElement("input");
        inp.type = "checkbox";
        inp.checked = !!s[key];
        inp.addEventListener("change", () => saveSetting(key, inp.checked));
        row.append(lab, inp);
      } else if (type === "select") {
        const lab = document.createElement("label");
        lab.textContent = label;
        const sel = document.createElement("select");
        for (const [v, l] of Object.entries(opts)) {
          const o = document.createElement("option");
          o.value = v;
          o.textContent = l;
          if (s[key] === v) o.selected = true;
          sel.appendChild(o);
        }
        sel.addEventListener("change", () => saveSetting(key, sel.value));
        row.append(lab, sel);
      } else if (type === "text") {
        const lab = document.createElement("label");
        lab.textContent = label;
        const inp = document.createElement("input");
        inp.type = "text";
        inp.value = s[key] || "";
        inp.addEventListener("change", () => saveSetting(key, inp.value.trim()));
        row.append(lab, inp);
      } else if (type === "btn") {
        const b = document.createElement("button");
        b.className = "btn danger";
        b.textContent = label;
        b.addEventListener("click", () => {
          if (key === "_clearHistory") api.history.clear().then((l) => { state.history = l; renderHistory(); });
          if (key === "_clearCookies") api.cookies && api.cookies.clear();
          if (key === "_clearCache") api.cache && api.cache.clear();
        });
        row.appendChild(b);
      }
      wrap.appendChild(row);
    }
    body.appendChild(wrap);
  }
}
function saveSetting(key, value) {
  const patch = {};
  patch[key] = value;
  api.settings.set(patch).then((s) => {
    state.settings = s;
    applyTheme();
  });
}

// ── thème ──
function applyTheme() {
  const t = state.settings.theme || "system";
  const dark = t === "dark" || (t === "system" && window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches);
  document.body.dataset.theme = dark ? "dark" : "light";
}

// ── événements ──
function bindUI() {
  $("btn-back").addEventListener("click", () => api.back());
  $("btn-fwd").addEventListener("click", () => api.forward());
  $("btn-reload").addEventListener("click", () => api.reload());
  $("btn-stop").addEventListener("click", () => api.stop());
  $("btn-home").addEventListener("click", () => api.home());
  $("btn-menu").addEventListener("click", () => toggleMenu());
  $("btn-star").addEventListener("click", async () => {
    const t = currentTab();
    if (!t || !t.url) return;
    const isBm = state.bookmarks.some((b) => b.url === t.url);
    state.bookmarks = isBm ? await api.bookmarks.remove(t.url) : await api.bookmarks.add({ url: t.url, title: t.title });
    renderAddr();
  });
  $("engine-sel").addEventListener("change", (e) => saveSetting("searchEngine", e.target.value));

  $("addr").addEventListener("keydown", (e) => {
    if (e.key === "Enter") { e.preventDefault(); goInput(); }
    if (e.key === "Escape") { e.preventDefault(); $("addr").blur(); }
  });
  $("addr").addEventListener("focus", () => $("addr").select());

  // recherche dans la page
  $("find-input").addEventListener("keydown", (e) => {
    if (e.key === "Enter") { e.preventDefault(); doFind(true); }
    else if (e.key === "ArrowUp") { e.preventDefault(); doFind(false); }
    else if (e.key === "ArrowDown") { e.preventDefault(); doFind(true); }
    else if (e.key === "Escape") { e.preventDefault(); closeFind(); }
  });
  $("find-prev").addEventListener("click", () => doFind(false));
  $("find-next").addEventListener("click", () => doFind(true));
  $("find-close").addEventListener("click", () => closeFind());

  // menu ⋮
  document.querySelectorAll(".menu-drop .mi").forEach((mi) => {
    mi.addEventListener("click", () => {
      toggleMenu(false);
      const fn = MENU_ACTIONS[mi.dataset.act];
      if (fn) fn();
    });
  });

  // panneaux
  document.querySelectorAll(".panel-head .close").forEach((b) => {
    b.addEventListener("click", () => closePanel());
  });
  $("hist-search").addEventListener("input", () => renderHistory());
  $("hist-clear").addEventListener("click", async () => {
    state.history = await api.history.clear();
    renderHistory();
  });
  $("dl-clear").addEventListener("click", () => api.downloads.clear());

  // clic extérieur → fermer menu / panneaux
  document.addEventListener("mousedown", (e) => {
    if (menuOpen && !e.target.closest("#menu-drop") && !e.target.closest("#btn-menu")) toggleMenu(false);
  });

  // raccourcis quand l'UI chrome a le focus (les accélérateurs du menu gèrent le reste)
  document.addEventListener("keydown", (e) => {
    const ctrl = e.ctrlKey || e.metaKey;
    if (ctrl && e.key.toLowerCase() === "l") {
      e.preventDefault();
      $("addr").focus();
      $("addr").select();
    } else if (ctrl && e.key === "Tab") {
      e.preventDefault();
      api.cycle(e.shiftKey ? -1 : 1);
    } else if (ctrl && e.shiftKey && e.key.toLowerCase() === "t") {
      e.preventDefault();
      api.reopenTab();
    } else if (e.key === "Escape") {
      if (menuOpen || openPanel || findOpen) { closeAllOverlays(); }
      else api.stop();
    }
  });
}

// ── événements venant du main ──
function bindMainEvents() {
  api.onTabs((s) => {
    state.tabs = s.tabs || [];
    state.activeId = s.activeId;
    state.private = s.private;
    renderTabs();
    renderAddr();
  });
  api.onDownloads((l) => {
    state.downloads = l || [];
    if (openPanel === "downloads") renderDownloads();
  });
  api.onFind((r) => {
    const cnt = $("find-count");
    if (r && r.matches != null) cnt.textContent = r.matches ? (r.activeMatchOrdinal || 0) + "/" + r.matches : "0/0";
  });
  api.onFindBar((f) => {
    if (f && f.open) openFind();
    else closeFind();
  });
  api.onMenu((m) => {
    if (!m || !m.action) return;
    if (m.action === "focusAddress") {
      $("addr").focus();
      $("addr").select();
    } else if (m.action === "bookmarksChanged") {
      api.bookmarks.list().then((l) => { state.bookmarks = l; renderAddr(); if (openPanel === "bookmarks") renderBookmarks(); });
    } else if (m.action === "historyCleared") {
      state.history = [];
      if (openPanel === "history") renderHistory();
    } else if (MENU_ACTIONS[m.action]) {
      MENU_ACTIONS[m.action]();
    }
  });
}

// ── init ──
(async function init() {
  bindUI();
  bindMainEvents();
  state.settings = await api.settings.get();
  applyTheme();
  $("engine-sel").value = state.settings.searchEngine || "google";
  const st = await api.getState();
  if (st) {
    state.tabs = st.tabs || [];
    state.activeId = st.activeId;
    state.private = st.private;
    state.bookmarks = st.bookmarks || [];
    state.history = st.history || [];
    state.downloads = st.downloads || [];
    state.zoom = st.zoom || 1;
  }
  renderTabs();
  renderAddr();
})();
