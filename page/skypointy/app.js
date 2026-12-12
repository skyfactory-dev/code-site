// Skypointy — application (sessions partagées avec le site principal).
"use strict";
const T = () => new URLSearchParams(location.search).get("token") || localStorage.getItem("token");
const api = async (url, opts = {}) => {
  const r = await fetch(url, {
    ...opts,
    headers: { "Content-Type": "application/json", Authorization: "Bearer " + (T() || ""), ...(opts.headers || {}) },
  });
  return r.json().catch(() => ({ success: false, message: "Réponse invalide" }));
};

const esc = (s) => String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const fmtPts = (n) => Number(n || 0).toLocaleString("fr-FR", { maximumFractionDigits: 2 });
const fmtCents = (c) => { const s = Number(c || 0) < 0 ? "-" : ""; return s + "$" + (Math.abs(Number(c || 0)) / 100).toLocaleString("fr-FR", { minimumFractionDigits: 2, maximumFractionDigits: 2 }); };

const STATE = { me: null, surveys: [], partners: [], rewards: [], groupGoals: [], transactions: [], requests: [], notifications: [], missions: [], filters: { sort: "all", partner: "all", q: "" }, ctr: null, lastVirtual: null };
// Mode d'affichage des récompenses : « solo » (échange individuel) ou « group » (cagnotte commune).
window._rewMode = window._rewMode || "solo";

const $ = (id) => document.getElementById(id);

function toast(msg, kind = "info") {
  const el = document.createElement("div");
  el.className = "toast " + kind;
  el.textContent = msg;
  $("skp-toasts").appendChild(el);
  setTimeout(() => { el.style.opacity = "0"; el.style.transition = "opacity .3s"; setTimeout(() => el.remove(), 320); }, 3400);
}

function confirmBox(title, text) {
  return new Promise((resolve) => {
    $("skp-confirm-title").textContent = title;
    $("skp-confirm-text").textContent = text;
    $("skp-confirm").style.display = "flex";
    const yes = $("skp-confirm-yes"), no = $("skp-confirm-no");
    const clean = () => { $("skp-confirm").style.display = "none"; yes.onclick = null; no.onclick = null; };
    yes.onclick = () => { clean(); resolve(true); };
    no.onclick = () => { clean(); resolve(false); };
  });
}

// Animation de récompense — purement visuelle, déclenchée par le SOLDE SERVEUR
// qui a augmenté (le crédit vient du callback TheoremReach validé, jamais du frontend).
function checkRewardPop() {
  if (!STATE.me) return;
  const v = STATE.me.balances.virtual;
  const prev = STATE.lastVirtual;
  if (prev !== null && v > prev) {
    showRewardPop("+" + fmtPts(v - prev) + " points virtuels");
  }
  STATE.lastVirtual = v;
  localStorage.setItem("skp_lastVirtual", String(v));
}
function showRewardPop(txt) {
  $("skp-reward-txt").textContent = txt;
  $("skp-reward-pop").style.display = "block";
  setTimeout(() => { $("skp-reward-pop").style.display = "none"; }, 2800);
}

// ── Chargement initial ──
async function init() {
  const token = T();
  if (!token) { window.location.replace("/service.html"); return; }
  const me = await api("/api/skypointy/me");
  if (!me.success) { localStorage.removeItem("token"); window.location.replace("/service.html"); return; }
  // Persiste la session sur cette origine (token d'URL ou localStorage).
  const urlTok = new URLSearchParams(location.search).get("token");
  if (urlTok) localStorage.setItem("token", urlTok);
  STATE.me = me;
  STATE.lastVirtual = Number(localStorage.getItem("skp_lastVirtual") || me.balances.virtual);
  STATE.partners = me.partners || [];
  // Mode contributeur : préférence mémorisée côté serveur (bascule dans le profil).
  STATE.ctr = await api("/api/skypointy/contributor").catch(() => null);
  $("app-loader").style.display = "none";
  $("skp-top").style.display = "flex";
  $("skp-nav").style.display = "flex";
  $("skp-main").style.display = "block";
  $("skp-avatar").textContent = (me.user.name || me.user.email || "?").slice(0, 1).toUpperCase();
  $("skp-username").textContent = me.user.name || me.user.email;
  renderBalances();
  bindTabs();
  bindAdmin();
  markCtrTab();
  // Espace contributeur : /skypointy/ctr/<id> → onglet Contributeur.
  const ctrPath = location.pathname.match(/^\/skypointy\/ctr\/([^/]+)/);
  if (ctrPath) {
    window._ctrEntry = ctrPath[1];
    if (currentTab() !== "contributeur") location.hash = "contributeur";
    else route();
  }
  route();
  checkRewardPop();
  refreshSurveys(); // synchro auto des sondages au chargement
  setInterval(refreshLight, 25000);
  setInterval(refreshSurveys, 20000); // puis toutes les 20 s (limite SnapDeploy : 100 req/min/IP)
}

async function refreshLight() {
  const me = await api("/api/skypointy/me").catch(() => null);
  if (me && me.success) { STATE.me = me; renderBalances(); checkRewardPop(); }
}

function renderBalances() {
  const b = STATE.me.balances;
  $("skp-balances").innerHTML = `
    <a class="skp-bal purch" href="/skypointy#profil" title="Points achetés — voir les offres">${fmtPts(b.purchased)} <span style="font-weight:600;opacity:.75;font-size:.68rem">achetés</span></a>
    <a class="skp-bal virt" href="/skypointy#dashboard" title="Points virtuels — Skypointy">${fmtPts(b.virtual)} <span style="font-weight:600;opacity:.75;font-size:.68rem">virtuels</span></a>`;
}

// ── Navigation par onglets (hash) ──
function bindTabs() {
  document.querySelectorAll(".skp-tab").forEach((b) => b.addEventListener("click", () => { window.location.hash = b.dataset.tab; }));
  window.addEventListener("hashchange", route);
}
function currentTab() {
  const h = (location.hash || "").replace("#", "");
  return ["dashboard", "sondages", "offres", "partenaires", "recompenses", "historique", "profil", "missions", "contributeur", "admin"].includes(h) ? h : "dashboard";
}
function route() {
  const tab = currentTab();
  document.querySelectorAll(".skp-tab").forEach((b) => b.classList.toggle("active", b.dataset.tab === tab));
  const main = $("skp-main");
  if (tab === "dashboard") renderDashboard(main);
  else if (tab === "sondages") { main.innerHTML = '<div class="empty"><div class="ic"></div>Chargement des sondages</div>'; loadSurveys().then(() => renderSurveys(main)); }
  else if (tab === "offres") renderOffres(main);
  else if (tab === "partenaires") renderPartners(main);
  else if (tab === "recompenses") { main.innerHTML = '<div class="empty"><div class="ic"></div>Chargement</div>'; loadRewards().then(() => renderRewards(main)); }
  else if (tab === "historique") { main.innerHTML = '<div class="empty"><div class="ic"></div>Chargement</div>'; loadHistory().then(() => renderHistory(main)); }
  else if (tab === "profil") renderProfile(main);
  else if (tab === "missions") { main.innerHTML = '<div class="empty"><div class="ic"></div>Chargement des missions</div>'; renderMissions(main); }
  else if (tab === "contributeur") { main.innerHTML = '<div class="empty"><div class="ic"></div>Chargement</div>'; renderContributor(main); }
  else if (tab === "admin") { if (!IS_ADMIN()) { window.location.hash = "dashboard"; return; } renderAdmin(main); }
}

// ── Dashboard ──
async function renderDashboard(main) {
  const d = await api("/api/skypointy/dashboard");
  const b = STATE.me.balances;
  const lv = d.level || { level: { level: 1, name: "Débutant", threshold: 0 }, next: null, progress: 0, earned: 0 };
  main.innerHTML = `
    <div class="stat-row">
      <div class="stat"><div class="v virt">${fmtPts(b.virtual)}</div><div class="l">Points virtuels</div></div>
      <div class="stat"><div class="v purch">${fmtPts(b.purchased)}</div><div class="l">Points achetés</div></div>
      <div class="stat"><div class="v acc">+${fmtPts(d.todayEarned)}</div><div class="l">Gagnés aujourd'hui</div></div>
      <div class="stat"><div class="v acc">${d.surveysAvailable}</div><div class="l">Sondages dispo.</div></div>
 </div>
    <div class="card"><h3>Niveau ${lv.level.level} — ${esc(lv.level.name)}</h3>
      <div class="levelbar"><div style="width:${lv.progress}%"></div></div>
      <div class="muted">${lv.next ? "Prochain niveau : <b>" + esc(lv.next.name) + "</b> — " + fmtPts(lv.next.threshold - lv.earned) + " points restants" : "Niveau maximum atteint"}</div>
 </div>
    ${d.nextReward ? `<div class="card"><h3>Prochaine récompense</h3><div class="muted" style="margin-bottom:.6rem">${esc(d.nextReward.icon)} ${esc(d.nextReward.name)} — <b style="color:#6ee7a0">${fmtPts(d.nextReward.pointsNeeded)} pts</b></div><div class="btn-row"><button class="btn primary small" onclick="window.location.hash='recompenses'">Voir les récompenses</button></div></div>` : ""}
    <div class="card"><h3>Actions rapides</h3><div class="btn-row">
      <button class="btn primary small" onclick="window.location.hash='sondages'">Voir les sondages</button>
      <button class="btn green small" onclick="window.location.hash='recompenses'">Récompenses</button>
      <button class="btn ghost small" onclick="window.location.hash='historique'">Historique</button>
      <button class="btn ghost small" onclick="window.location.hash='partenaires'">Partenaires</button>
 </div></div>
    <div class="card"><h3>Activité récente</h3>
      ${(d.recent && d.recent.length ? d.recent.map(txRow).join("") : '<div class="empty" style="padding:1rem"><div class="ic"></div>Aucune transaction pour le moment</div>')}
 </div>`;
}

// ── Sondages ──
async function loadSurveys() {
  const r = await api("/api/skypointy/surveys");
  STATE.surveys = r.success ? r.surveys || [] : [];
  STATE.partners = (await api("/api/skypointy/partners")).partners || STATE.partners;
  return STATE.surveys;
}
// Synchro auto (chargement + toutes les 5 s) — sans chevauchement si une synchro est lente.
let surveysSyncing = false;
async function refreshSurveys() {
  if (surveysSyncing) return;
  surveysSyncing = true;
  try {
    await loadSurveys();
    if (currentTab() === "sondages") renderSurveys($("skp-main"));
  } finally { surveysSyncing = false; }
}
function renderSurveys(main) {
  // Mode contributeur : pas de liste de sondages normale (les crédits passent par
  // les murs CTR, à la part du contributeur) — on redirige vers les murs.
  if (ctrModeOn()) {
    const share = Number(STATE.ctr && STATE.ctr.sharePercent) || 5;
    const perDollar = Number(STATE.ctr && STATE.ctr.example && STATE.ctr.example.points) || 0;
    main.innerHTML = `<div class="card"><h3>Mode contributeur actif</h3><div class="muted">Les sondages du mode normal ne sont pas proposés : en tant que contributeur, tu utilises les murs <b>CPX Research</b> et <b>TheoremReach</b> dédiés. Ta part de ${share} % (${fmtPts(perDollar)} points par dollar) y est créditée automatiquement.</div><div class="btn-row" style="margin-top:.8rem"><button class="btn primary small" onclick="location.hash='offres'">Ouvrir mes murs contributeur</button><button class="btn ghost small" onclick="exitCtr()">Repasser en mode normal</button></div></div>`;
    return;
  }
  const f = STATE.filters;
  const shown = STATE.surveys.filter((s) => s.status === "active");
  // Vedette cohérent entre partenaires : on garde la marque officielle du
  // partenaire (TheoremReach rank / CPX top) ; si un partenaire n'en signale
  // aucune dans le lot synchronisé, sa meilleure récompense est promue vedette
  // à l'affichage — ainsi le filtre « vedette » a toujours du sens, pour CPX comme pour TR.
  const byPartner = {};
  for (const s of shown) (byPartner[s.partner] = byPartner[s.partner] || []).push(s);
  for (const arr of Object.values(byPartner)) {
    if (!arr.some((s) => s.featured)) {
      let best = arr[0];
      for (const s of arr) if (Number(s.rewardCents) > Number(best.rewardCents)) best = s;
      best.featured = true;
    }
  }
  let list = shown;
  if (f.partner !== "all") list = list.filter((s) => s.partner === f.partner);
  const q = f.q.toLowerCase();
  if (q) list = list.filter((s) => (s.title + " " + s.partner).toLowerCase().includes(q));
  if (f.sort === "featured") list = list.filter((s) => s.featured);
  if (f.sort === "high") list = list.slice().sort((a, b) => b.rewardCents - a.rewardCents);
  if (f.sort === "low") list = list.slice().sort((a, b) => a.rewardCents - b.rewardCents);
  if (f.sort === "fast") list = list.slice().sort((a, b) => (a.durationMin || 999) - (b.durationMin || 999));

  const partnerChips = ["all", ...new Set(STATE.surveys.map((s) => s.partner))];
  main.innerHTML = `
    ${STATE.partners.find((p) => p.id === "theoremreach" && p.status === "ok") ? `<div class="btn-row" style="margin-bottom:.9rem"><button class="btn primary" onclick="openWall()">Voir le mur de sondages complet (TheoremReach)</button><span class="muted" style="font-size:.75rem">Accès direct au placement — tous les sondages du partenaire en un seul lien.</span></div>` : ""}
    <div class="filter-row">
      <button class="filter-btn ${f.sort === "all" ? "active" : ""}" onclick="setSort('all')">Tous</button>
      <button class="filter-btn ${f.sort === "featured" ? "active" : ""}" onclick="setSort('featured')">Vedette</button>
      <button class="filter-btn ${f.sort === "high" ? "active" : ""}" onclick="setSort('high')">Rapporte le plus</button>
      <button class="filter-btn ${f.sort === "low" ? "active" : ""}" onclick="setSort('low')">Rapporte le moins</button>
      <button class="filter-btn ${f.sort === "fast" ? "active" : ""}" onclick="setSort('fast')">Plus rapide</button>
      <input class="search" placeholder="Rechercher un sondage…" value="${esc(f.q)}" oninput="setQ(this.value)">
 </div>
    <div class="filter-row">
      ${partnerChips.map((p) => `<button class="filter-btn ${f.partner === p ? "active" : ""}" onclick="setPartner('${p}')">${p === "all" ? "Tous les partenaires" : esc(p).toUpperCase()}</button>`).join("")}
 </div>
    ${list.length ? `<div class="grid c3">${list.map(surveyCard).join("")}</div>` : '<div class="empty"><div class="ic"></div>Aucun sondage disponible — revenez bientôt !</div>'}
    ${(!STATE.partners.find((p) => p.id === "theoremreach" && p.status === "ok")) ? '<div class="card" style="margin-top:1rem"><h3>Partenaire en attente de configuration</h3><div class="muted">Les sondages apparaîtront dès que le partenaire TheoremReach sera configuré (clés API + synchronisation).</div></div>' : ""}`;
}
const COUNTRY_FR = { US: "États-Unis", FR: "France", CA: "Canada", GB: "Royaume-Uni", DE: "Allemagne", ES: "Espagne", IT: "Italie", BE: "Belgique", CH: "Suisse", NL: "Pays-Bas", PT: "Portugal", IN: "Inde", AU: "Australie", BR: "Brésil", MX: "Mexique" };
function countryName(cc) { return cc ? (COUNTRY_FR[String(cc).toUpperCase()] || String(cc).toUpperCase()) : ""; }
function surveyCard(s) {
  const part = (s.partner || "").toUpperCase();
  return `<div class="survey-card">
    <div class="survey-part">${esc(part)} ${s.featured ? '<span class="chip star">Vedette</span>' : ""}</div>
    <div class="survey-title">${esc(s.title)}</div>
    <div class="survey-meta">
      <span class="chip gray">${s.durationMin ? s.durationMin + " min" : "—"}</span>
      ${s.difficulty != null ? `<span class="chip blue">Difficulté ${s.difficulty}%</span>` : ""}
      ${s.countryCode ? `<span class="chip">${esc(countryName(s.countryCode))}</span>` : ""}
 </div>
    <div class="survey-reward">+${fmtPts(pointsForSurvey(s))} points virtuels</div>
    <div class="survey-foot">
      <button class="btn green small" onclick="startSurvey('${esc(s.partner)}','${esc(s.id)}')">Commencer</button></div>
 </div>`;
}
// Récompense en points = valeur serveur (taux virtuel) — jamais calculée localement en dur.
// Points fractionnaires : arrondi à 2 décimales (identique au serveur).
// CPX normal : le crédit réel est la PART du revenu (45 % par défaut), pas le taux
// plein — sans ça la carte annoncerait 100 pts pour un dollar qui en rapporte 45.
// Les autres partenaires sont crédités au taux central.
function pointsForSurvey(s) {
  const conf = (STATE.me && STATE.me.config) || {};
  const rate = Number(conf.virtualPointsRate) || 100;
  const share = s && s.partner === "cpx" ? (Number(conf.cpxSharePercent) || 45) : 100;
  const cents = Number(s.rewardCents) || 0;
  return Math.round(((rate * cents) / 100) * (share / 100) * 100) / 100;
}
window.startSurvey = async (partner, id) => {
  const r = await api("/api/skypointy/surveys/" + encodeURIComponent(partner) + "/" + encodeURIComponent(id) + "/start", { method: "POST", body: "{}" });
  if (r.success && r.url) { window.location.href = r.url; }
  else toast(r.message || "Impossible de démarrer le sondage", "err");
};
// Accès direct au Placement Web TheoremReach (Survey Wall) : le serveur construit
// et signe l'URL (user_id = utilisateur connecté, transaction_id unique) — aucune
// clé sur le frontend.
window.openWall = async () => {
  const r = await api("/api/skypointy/theoremreach/wall");
  if (r.success && r.url) window.open(r.url, "_blank", "noopener");
  else toast(r.message || "Impossible d'ouvrir le mur de sondages", "err");
};
window.setSort = (s) => { STATE.filters.sort = s; route(); };
window.setQ = (q) => { STATE.filters.q = q; route(); };
window.setPartner = (p) => { STATE.filters.partner = p; route(); };

// ── Partenaires ──
function renderPartners(main) {
  const plist = STATE.partners;
  main.innerHTML = `
    <div class="card"><h3>Partenaires de sondages</h3><div class="muted">Chaque partenaire alimente la page Sondages. L'architecture permet d'ajouter d'autres partenaires.</div></div>
    <div class="grid c2">
      ${plist.map((p) => {
        const ready = p.status === "ok";
        const disabled = p.enabled === false;
        const usable = ready && !disabled;
        const isWannads = p.id === "wannads";
        const isCpx = p.id === "cpx";
        const isRapido = p.id === "rapidoreach";
        // Partenaires avec un flux API de sondages (page Sondages) : TheoremReach + CPX.
        const hasFeed = p.id === "theoremreach" || isCpx;
        const logo = p.id === "theoremreach" ? "TR" : isCpx ? "CP" : isRapido ? "RR" : isWannads ? "WN" : "?";
        return `<div class="partner-card">
          <div class="partner-logo">${logo}</div>
          <div class="partner-name">${esc(p.name)}</div>
          <div class="partner-desc">${esc(p.description || "")}</div>
          <div class="survey-meta">
            ${disabled
              ? '<span class="chip gray">● Désactivé</span>'
              : `<span class="chip ${ready ? "green" : "gold"}">${ready ? "● Connecté" : "● En attente de configuration"}</span>`}
            ${p.demoMode ? '<span class="chip blue">Mode démo</span>' : ""}
 </div>
          <div class="btn-row">
            ${p.id === "theoremreach" ? `<button class="btn green small" onclick="openWall()" ${usable ? "" : "disabled"}>Mur de sondages</button>` : ""}
            ${isCpx ? `<button class="btn green small" onclick="openCpxWall()" ${usable ? "" : "disabled"}>Mur CPX (iframe)</button>` : ""}
            ${isRapido ? `<button class="btn green small" onclick="openRapidoWall()" ${usable ? "" : "disabled"}>Sondages & offres (iframe)</button>` : ""}
            ${isWannads ? `<button class="btn green small" onclick="openWannadsWall('offerwall')" ${usable ? "" : "disabled"}>Offres Wannads</button>
            <button class="btn primary small" onclick="openWannadsWall('surveywall')" ${usable ? "" : "disabled"}>Sondages Wannads</button>` : ""}
            ${hasFeed ? `<button class="btn primary small" onclick="window.location.hash='sondages';STATE.filters.partner='${p.id}'" ${usable ? "" : "disabled"}>Accéder aux sondages</button>` : ""}
            ${p.offerwallUrl && !isCpx && !isRapido && !isWannads ? `<a class="btn ghost small" href="${esc(p.offerwallUrl)}" target="_blank" rel="noopener">Offerwall</a>` : ""}
 </div>
 </div>`;
      }).join("")}
 </div>`;
}

// ── Murs partenaires en iframe / widget (in-app) ──
// Chaque mur (/api/skypointy/cpx/wall, /rapidoreach/wall, /wannads/wall) est généré
// côté serveur pour l'utilisateur connecté — aucun secret exposé au frontend. Un modal
// unique les affiche : iframe sandboxée, ou widget officiel pour RapidoReach.
const wallTitles = { cpx: "Mur de sondages — CPX Research", "wannads:offerwall": "Offres Wannads", "wannads:surveywall": "Sondages Wannads", rapidoreach: "RapidoReach — Sondages & Offres" };
function openWallModal({ title, kind, url, widget }) {
  let m = $("skp-wall-modal");
  if (!m) {
    m = document.createElement("div");
    m.id = "skp-wall-modal";
    m.className = "skp-modal";
    m.style.zIndex = "60";
    m.innerHTML = `<div class="skp-modal-card" style="width:min(960px,94vw);max-height:92vh;display:flex;flex-direction:column;padding:0">
      <div style="display:flex;align-items:center;justify-content:space-between;padding:.7rem 1rem;border-bottom:1px solid rgba(148,163,184,.15)">
        <b id="skp-wall-title"></b>
        <button class="btn ghost small" id="skp-wall-close">Fermer</button>
 </div>
      <div id="skp-wall-body" style="flex:1;overflow:auto;min-height:400px"></div>
 </div>`;
    document.body.appendChild(m);
    const close = () => { m.style.display = "none"; $("skp-wall-body").innerHTML = ""; };
    $("skp-wall-close").onclick = close;
    m.addEventListener("click", (e) => { if (e.target === m) close(); });
  }
  $("skp-wall-title").textContent = title || "Mur partenaire";
  const body = $("skp-wall-body");
  body.innerHTML = "";
  if (kind === "iframe" && url) {
    const f = document.createElement("iframe");
    f.setAttribute("sandbox", "allow-popups allow-same-origin allow-scripts allow-forms allow-top-navigation-by-user-activation allow-popups-to-escape-sandbox");
    f.setAttribute("referrerpolicy", "no-referrer");
    f.style.cssText = "width:100%;height:1000px;border:none;display:block";
    f.src = url;
    body.appendChild(f);
  } else if (kind === "widget" && widget && widget.scriptUrl) {
    const box = document.createElement("div");
    box.id = "rapidoreach-offerwall";
    box.style.minHeight = "420px";
    body.appendChild(box);
    const s = document.createElement("script");
    s.src = widget.scriptUrl;
    s.setAttribute("data-app-id", widget.appId || "");
    s.setAttribute("data-end-user-id", widget.endUserId || "");
    s.setAttribute("data-container", widget.container || "#rapidoreach-offerwall");
    s.setAttribute("data-height", widget.height || "760px");
    if (widget.loaderText) s.setAttribute("data-loader-text", widget.loaderText);
    body.appendChild(s);
  }
  m.style.display = "flex";
}
window.openCpxWall = async () => {
  const r = await api("/api/skypointy/cpx/wall");
  if (!r.success || !r.url) return toast(r.message || "Impossible d'ouvrir le mur CPX", "err");
  openWallModal({ title: wallTitles.cpx, kind: "iframe", url: r.url });
};
window.openRapidoWall = async () => {
  const r = await api("/api/skypointy/rapidoreach/wall");
  if (!r.success || !r.payload) return toast(r.message || "Impossible d'ouvrir RapidoReach", "err");
  openWallModal({ title: wallTitles.rapidoreach, kind: "widget", widget: r.payload });
};
window.openWannadsWall = async (type) => {
  const kind = type === "surveywall" ? "surveywall" : "offerwall";
  const r = await api("/api/skypointy/wannads/wall?type=" + kind);
  if (!r.success || !r.url) return toast(r.message || "Impossible d'ouvrir le mur Wannads", "err");
  openWallModal({ title: wallTitles["wannads:" + kind], kind: "iframe", url: r.url });
};

// ── Offres : murs partenaires agrégés via API (comme le mur TheoremReach) ──
let _wallsCache = [];
function openWallEntry(id) {
  const w = (_wallsCache || []).find((x) => x.id === id);
  if (!w) return toast("Mur introuvable", "err");
  if (w.kind === "external" && w.url) { window.open(w.url, "_blank", "noopener"); return; }
  openWallModal({ title: (w.icon || "🛍️") + " " + w.name, kind: w.kind === "widget" ? "widget" : "iframe", url: w.url, widget: w.payload });
}
async function renderOffres(main) {
  main.innerHTML = '<div class="empty"><div class="ic"></div>Chargement des offres</div>';
  const wr = await api("/api/skypointy/walls");
  _wallsCache = wr.success ? wr.walls || [] : [];
  // Mode contributeur : bandeau qui explique la part et les 2 partenaires autorisés.
  const ctrShare = Number(wr.sharePercent || (STATE.ctr && STATE.ctr.sharePercent)) || 5;
  const ctrPerDollar = Number(wr.pointsPerDollar || (STATE.ctr && STATE.ctr.example && STATE.ctr.example.points)) || 0;
  const ctrBanner = (wr.ctr || ctrModeOn()) ? `<div class="card" style="border-color:rgba(34,197,94,.35);background:rgba(34,197,94,.06)"><b>Mode contributeur</b> <span class="muted" style="font-weight:500">seuls CPX Research et TheoremReach sont proposés ici, via les comptes contributeur. Ta part : ${ctrShare} %, soit ${fmtPts(ctrPerDollar)} points par dollar généré — crédit exact, au centième de point.</span></div>` : "";
  main.innerHTML = `
    ${ctrBanner}
    <div class="card"><h3>${(wr.ctr || ctrModeOn()) ? "Murs contributeur" : "Offres & murs partenaires"}</h3><div class="muted">Chaque mur est généré par l'API pour votre compte — sondages, offres et récompenses des partenaires au même endroit.</div></div>
    ${_wallsCache.length ? `<div class="grid c2">${_wallsCache.map((w) => {
      const ok = w.available !== false;
      const label = w.state === "disabled" ? "Désactivé" : "À configurer";
      return `<div class="partner-card"${ok ? "" : ' style="opacity:.72"'}>
      <div class="partner-logo">${esc(w.icon || "🛍️")}</div>
      <div class="partner-name">${esc(w.name)}</div>
      <div class="partner-desc">${esc(w.desc || "")}</div>
      <div class="survey-meta">${ok ? '<span class="chip green">● Disponible</span>' : `<span class="chip ${w.state === "disabled" ? "gray" : "gold"}">${label}</span>`}</div>
      <div class="btn-row">${ok
        ? `<button class="btn green small" onclick="openWallEntry('${esc(w.id)}')">${w.kind === "external" ? "Ouvrir sur le site" : "Ouvrir ici"}</button>`
        : `<button class="btn ghost small" disabled>${label}</button>`}</div>
 </div>`;
    }).join("")}</div>` : '<div class="empty"><div class="ic"></div>Aucun mur disponible pour le moment — revenez bientôt !</div>'}
  `;
}

// ── Récompenses ──
async function loadGroupGoals() {
  const r = await api("/api/skypointy/group-goals");
  STATE.groupGoals = r.success ? r.goals || [] : [];
  return STATE.groupGoals;
}

async function loadRewards() {
  const r = await api("/api/skypointy/rewards");
  STATE.rewards = r.success ? r.rewards || [] : [];
  STATE.requests = (await api("/api/skypointy/reward-requests")).requests || [];
  await loadGroupGoals();
  return STATE.rewards;
}

// ── Mode groupé : une cagnotte par récompense, alimentée par plusieurs membres ──
function groupGoalCard(g) {
  const done = g.status === "completed";
  const cancelled = g.status === "cancelled";
  const canPut = g.status === "open" && g.remaining > 0;
  const pct = Math.max(0, Math.min(100, Number(g.percent) || 0));
  const bal = STATE.me && STATE.me.balances ? Number(STATE.me.balances.virtual) || 0 : 0;
  const suggest = Math.min(Math.round(g.remaining), Math.round(bal));
  const tags = (g.contributors || []).map((c) => `<span class="group-tag">${esc(c.name)} · ${fmtPts(c.amount)} pts</span>`).join("");
  return `<div class="group-card">
    <div class="group-head">
      <div class="reward-ic">${esc(g.rewardIcon || "🎁")}</div>
      <div style="flex:1;min-width:0">
        <div class="group-name">${esc(g.rewardName)}</div>
        <div class="group-owner">Cagnotte de ${esc(g.createdBy.name || "—")}${g.isCreator ? " (vous)" : ""}</div>
      </div>
      <span class="chip ${done ? "green" : cancelled ? "gray" : "blue"}">${done ? "Objectif atteint" : cancelled ? "Remboursée" : g.myContribution > 0 ? "Vous participez" : "Ouverte"}</span>
    </div>
    <div class="group-bar"><div style="width:${pct}%"></div></div>
    <div class="group-nums"><b>${fmtPts(g.raised)}</b> / ${fmtPts(g.target)} pts <span class="muted">· minimum ${fmtPts(g.target)} pts</span></div>
    <div class="muted" style="font-size:.72rem">${done
      ? "Minimum atteint — récompense demandée pour le créateur."
      : cancelled
        ? "Cagnotte clôturée — chaque versement a été remboursé."
        : `Il reste ${fmtPts(g.remaining)} pts à financer · ${g.contributorsCount} participant(s)`}</div>
    ${tags ? `<div class="group-list">${tags}</div>` : ""}
    ${canPut ? `<div class="group-put">
      <input class="search" type="number" id="cg-${esc(g.id)}" min="1" step="1" max="${g.remaining}" value="${suggest > 0 ? suggest : ""}" style="max-width:130px" aria-label="Points à verser">
      <button class="btn green small" onclick="contributeGroup('${esc(g.id)}')">Mettre ces points</button>
      <span class="muted" style="font-size:.7rem">Montant libre · votre solde : ${fmtPts(bal)} pts</span>
    </div>` : ""}
    ${g.isCreator && g.status === "open" ? `<div class="btn-row"><button class="btn ghost small" onclick="cancelGroup('${esc(g.id)}')">Annuler et rembourser</button></div>` : ""}
  </div>`;
}

function renderGroupMode() {
  const open = STATE.groupGoals.filter((g) => g.status === "open");
  const closed = STATE.groupGoals.filter((g) => g.status !== "open");
  const active = STATE.rewards.filter((r) => r.available !== false);
  // Seule l'administration ouvre les cagnottes ; les membres y versent des points.
  const canCreate = IS_ADMIN();
  return `
    <div class="card">
      <h3>👥 Mode groupé — cagnotte commune</h3>
      <div class="muted" style="margin-bottom:.7rem;line-height:1.6">Plusieurs membres mettent des points en commun : chacun choisit le nombre de points qu'il veut verser. Il faut atteindre le <b>minimum</b> de la récompense pour la débloquer — la demande est alors créée pour le créateur de la cagnotte. Un versement est débité tout de suite ; si la cagnotte est annulée ou expire (30 jours), tout le monde est remboursé.</div>
      ${canCreate ? `<div class="btn-row">
        <select class="search" id="cg-reward" style="max-width:300px" aria-label="Récompense à financer">
          ${active.map((r) => `<option value="${esc(r.id)}">${esc(r.icon || "🎁")} ${esc(r.name)} — ${fmtPts(r.pointsNeeded)} pts</option>`).join("")}
        </select>
        <button class="btn primary small" onclick="createGroupGoal()" ${active.length ? "" : "disabled"}>Créer une cagnotte</button>
      </div>` : `<div class="muted" style="font-size:.76rem"><span class="chip blue">Admin</span> Les cagnottes sont ouvertes par l'administration — versez le nombre de points que vous voulez sur celles qui sont ouvertes.</div>`}
    </div>
    ${open.map(groupGoalCard).join("") || '<div class="empty" style="padding:1.4rem"><div class="ic"></div>Aucune cagnotte ouverte — créez la première</div>'}
    ${closed.length ? `<div class="muted" style="margin:.8rem 0 .4rem;font-weight:700;font-size:.75rem">MES CAGNOTTES CLÔTURÉES</div>${closed.map(groupGoalCard).join("")}` : ""}
  `;
}

function renderRewards(main) {
  const active = STATE.rewards.filter((r) => r.available !== false);
  const pend = STATE.requests.filter((r) => ["pending", "processing", "sent"].includes(r.status));
  // Tremendous (cartes cadeaux) arrive : bandeau affiché tant qu'aucune récompense
  // Tremendous n'est active — il disparaît automatiquement dès qu'une est créée.
  const tremendousSoon = !active.some((r) => String(r.provider || r.source || "").toLowerCase() === "tremendous");
  const mode = window._rewMode === "group" ? "group" : "solo";
  const openGoals = STATE.groupGoals.filter((g) => g.status === "open").length;
  main.innerHTML = `
    ${pend.length ? `<div class="card"><h3>Mes demandes en cours</h3>${pend.map((r) => `<div class="tx"><span class="st">${esc(r.status)}</span><div class="body"><div class="reason">${esc(r.rewardIcon)} ${esc(r.rewardName)}</div><div class="meta">${fmtPts(r.pointsCost)} points virtuels</div></div></div>`).join("")}</div>` : ""}
    ${tremendousSoon ? `<div class="card" style="display:flex;gap:.9rem;align-items:center;border:1px dashed var(--line)">
      <div style="flex:1"><div style="font-weight:800">Tremendous arrive bientôt</div><div class="muted">Bientôt, échangez vos points virtuels contre des cartes cadeaux (Amazon, Visa, PlayStation, restaurants…) directement via Tremendous.</div></div>
      <span class="chip">Bientôt</span>
    </div>` : ""}
    <div class="seg">
      <button class="filter-btn ${mode === "solo" ? "active" : ""}" onclick="setRewMode('solo')">🎁 Solo</button>
      <button class="filter-btn ${mode === "group" ? "active" : ""}" onclick="setRewMode('group')">👥 Groupé${openGoals ? ` · ${openGoals}` : ""}</button>
    </div>
    ${mode === "group" ? renderGroupMode() : `<div class="grid c3">
      ${active.map((r) => {
        const afford = STATE.me.balances.virtual >= r.pointsNeeded;
        return `<div class="reward-card">
          <div class="reward-ic">${esc(r.icon || "🎁")}</div>
          <div class="reward-name">${esc(r.name)}</div>
          <div class="reward-desc">${esc(r.description || "")}</div>
          <div class="reward-cost">${fmtPts(r.pointsNeeded)} points virtuels</div>
          <div class="muted" style="font-size:.68rem">Valeur : ${fmtCents(r.valueCents)}</div>
          <button class="btn ${afford ? "green" : "ghost"}" onclick="exchange('${r.id}','${esc(r.name)}')" ${afford ? "" : "disabled"}>${afford ? "Échanger" : "Solde insuffisant"}</button>
 </div>`;
      }).join("") || '<div class="empty"><div class="ic"></div>Aucune récompense disponible pour le moment</div>'}
 </div>`}
  `;
}
window.setRewMode = (m) => { window._rewMode = m === "group" ? "group" : "solo"; route(); };

window.createGroupGoal = async () => {
  const sel = $("cg-reward");
  if (!sel || !sel.value) return toast("Choisissez une récompense à financer", "err");
  const r = await api("/api/skypointy/group-goals", { method: "POST", body: JSON.stringify({ rewardId: sel.value }) });
  if (!r.success) return toast(r.message || "Création impossible", "err");
  toast("Cagnotte créée : " + r.goal.rewardName, "ok");
  await loadRewards();
  route();
};

window.contributeGroup = async (id) => {
  const input = $("cg-" + id);
  const amount = Number(input && input.value);
  if (!(amount > 0)) return toast("Indiquez le nombre de points à verser", "err");
  const r = await api("/api/skypointy/group-goals/" + id + "/contribute", { method: "POST", body: JSON.stringify({ amount }) });
  if (!r.success) return toast(r.message || "Versement impossible", "err");
  if (r.request) toast("Objectif atteint 🎉 — récompense demandée", "ok");
  else toast(fmtPts(amount) + " pts versés dans la cagnotte", "ok");
  const me = await api("/api/skypointy/me");
  if (me && me.success) { STATE.me = me; renderBalances(); }
  await loadRewards();
  route();
};

window.cancelGroup = async (id) => {
  const ok = await confirmBox("Annuler cette cagnotte ?", "Chaque versement sera remboursé sur le solde de son auteur.");
  if (!ok) return;
  const r = await api("/api/skypointy/group-goals/" + id + "/cancel", { method: "POST", body: "{}" });
  if (!r.success) return toast(r.message || "Annulation impossible", "err");
  toast(r.refundedCount + " versement(s) remboursé(s)", "ok");
  // Le remboursement crédite le solde serveur : on le relit tout de suite.
  const me = await api("/api/skypointy/me");
  if (me && me.success) { STATE.me = me; renderBalances(); }
  await loadRewards();
  route();
};

window.exchange = async (id, name) => {
  const ok = await confirmBox("Échanger cette récompense ?", "Voulez-vous échanger « " + name + " » contre vos points virtuels ? Le débit est immédiat et la demande sera traitée par l'administration.");
  if (!ok) return;
  const r = await api("/api/skypointy/rewards/" + id + "/exchange", { method: "POST", body: "{}" });
  if (r.success) { toast("Demande d'échange créée : " + r.request.rewardName, "ok"); STATE.me.balances.virtual = await (await api("/api/skypointy/me")).balances.virtual; renderBalances(); loadRewards().then(() => route()); }
  else toast(r.message || "Échange impossible", "err");
};

// ── Historique ──
async function loadHistory() {
  const r = await api("/api/skypointy/transactions");
  STATE.transactions = r.success ? r.transactions || [] : [];
  return STATE.transactions;
}
function txRow(t) {
  const pos = Number(t.amount) >= 0;
  const stMap = { completed: "complétée", pending: "en attente", cancelled: "annulée", failed: "échec" };
  return `<div class="tx">
    <div class="amt ${pos ? "pos" : "neg"}">${pos ? "+" : ""}${fmtPts(t.amount)}</div>
    <div class="body"><div class="reason">${esc(t.reason || "Opération")}</div>
      <div class="meta">${t.points_type === "purchased" ? "achetés" : "virtuels"} · ${esc(t.source || "")} ${t.partner ? "· " + esc(t.partner) : ""} · ${new Date(t.created_at).toLocaleString("fr-FR")}</div></div>
    <span class="st">${esc(stMap[t.transaction_status] || t.transaction_status)}</span>
 </div>`;
}
function renderHistory(main) {
  const f = window._histFilter || "all";
  const q = (window._histQ || "").toLowerCase();
  let list = STATE.transactions;
  const filters = { all: "Tous", purchased: "Points achetés", virtual: "Points virtuels", surveys: "Sondages", cpx: "CPX", rewards: "Récompenses", cancellations: "Annulations", adjustments: "Ajustements" };
  if (f === "purchased") list = list.filter((t) => t.points_type === "purchased");
  if (f === "virtual") list = list.filter((t) => t.points_type === "virtual");
  if (f === "surveys") list = list.filter((t) => ["cpx", "theoremreach", "wannads", "rapidoreach"].includes(String(t.partner || "")));
  if (f === "cpx") list = list.filter((t) => String(t.partner || "") === "cpx");
  if (f === "rewards") list = list.filter((t) => t.source === "reward_exchange" || t.source === "reward_refund");
  if (f === "cancellations") list = list.filter((t) => t.source === "cancellation");
  if (f === "adjustments") list = list.filter((t) => t.source === "adjustment");
  if (q) list = list.filter((t) => (t.reason + " " + (t.partner || "")).toLowerCase().includes(q));
  main.innerHTML = `
    <div class="filter-row">
      ${Object.entries(filters).map(([k, v]) => `<button class="filter-btn ${f === k ? "active" : ""}" onclick="setHist('${k}')">${v}</button>`).join("")}
      <input class="search" placeholder="Rechercher…" value="${esc(window._histQ || "")}" oninput="setHistQ(this.value)">
 </div>
    <div class="card" id="cpx-me-card"></div>
    <div class="card">${list.length ? list.map(txRow).join("") : '<div class="empty" style="padding:1.4rem"><div class="ic"></div>Aucune opération</div>'}</div>`;
  loadCpxMe();
}

// ── CPX : mes sondages (statut réel) ──
// Les points viennent toujours de notre ledger ; l'API CPX permet seulement de
// montrer ce qui est reçu mais pas encore crédité (postback en route).
async function loadCpxMe() {
  const box = $("cpx-me-card");
  if (!box) return;
  const r = await api("/api/skypointy/cpx/summary").catch(() => null);
  if (!box.isConnected) return;
  if (!r || !r.success) { box.style.display = "none"; return; }
  const s = r.stats || {};
  const apiChip = r.apiState === "ok"
    ? '<span class="chip green">API CPX connectée</span>'
    : r.apiState === "not_configured"
      ? '<span class="chip gray" title="Le statut temps réel CPX n\'est pas configuré sur le serveur">Statut CPX non configuré</span>'
      : r.apiState === "error"
        ? `<span class="chip gold" title="${esc(r.apiError || "")}">Statut CPX indisponible</span>`
        : "";
  const rows = (r.rows || []).slice(0, 8);
  box.innerHTML = `<h3>📋 CPX Research ${apiChip}</h3>
    <div class="stat-row" style="margin-bottom:.55rem">
      <div class="stat"><div class="v virt">${fmtPts(s.points)}</div><div class="l">Points gagnés</div></div>
      <div class="stat"><div class="v acc">${fmtPts(s.validated)}</div><div class="l">Validés</div></div>
      <div class="stat"><div class="v purch">${fmtPts(s.awaiting)}</div><div class="l">En attente</div></div>
      <div class="stat"><div class="v">${fmtPts(s.reversals)}</div><div class="l">Annulés</div></div>
    </div>
    ${s.awaiting ? `<div class="muted" style="font-size:.74rem;margin-bottom:.5rem">${fmtPts(s.awaiting)} complétion(s) déjà enregistrée(s) chez CPX, pas encore créditée(s) (~${fmtPts(s.awaitingPoints)} pts). Le crédit arrive avec le postback — aucune action nécessaire.</div>` : ""}
    ${rows.length ? `<div style="display:flex;flex-direction:column;gap:.35rem">${rows.map((x) => {
      const ok = x.credited;
      return `<div class="tx" style="padding:.4rem 0;border:0;background:transparent">
        <div class="body"><div class="reason">${esc(x.countryCode || "Sondage")} ${x.transId ? `<span class="muted" style="font-size:.68rem">· ${esc(x.transId)}</span>` : ""}</div>
        <div class="meta">${esc(String(x.at || "").slice(0, 16))}</div></div>
        <span class="chip ${ok ? "green" : "gold"}">${ok ? "+" + fmtPts(x.points) + " pts" : "en attente"}</span>
      </div>`;
    }).join("")}</div>` : '<div class="muted" style="font-size:.74rem">Aucun sondage CPX terminé sur les 30 derniers jours.</div>'}
    <div class="btn-row" style="margin-top:.7rem">
      <button class="btn green small" onclick="openCpxWall()">Ouvrir les sondages CPX</button>
    </div>`;
}

window.openCpxWall = async () => {
  const r = await api("/api/skypointy/cpx/wall").catch(() => null);
  if (!r || !r.success) return toast((r && r.message) || "Mur CPX indisponible", "err");
  openWallModal({ title: "📋 CPX Research", kind: "iframe", url: r.url });
};
window.setHist = (k) => { window._histFilter = k; route(); };
window.setHistQ = (q) => { window._histQ = q; route(); };

// ── Profil ──
async function renderProfile(main) {
  const me = STATE.me;
  const lv = me.level || { level: { level: 1, name: "Débutant" }, next: null, progress: 0 };
  const notif = await api("/api/skypointy/notifications");
  // Le profil est le lieu de la bascule : on rafraîchit l'état du mode.
  const ctr = await api("/api/skypointy/contributor").catch(() => null);
  if (ctr && ctr.success) { STATE.ctr = ctr; markCtrTab(); }
  const ctrOn = ctrModeOn();
  const ctrRec = (STATE.ctr && STATE.ctr.contributor) || null;
  const ctrStatus = ctrRec && CTR_LABELS[ctrRec.status] ? CTR_LABELS[ctrRec.status] : null;
  const pkgs = me.config.pointsPackages || [];
  const b = me.balances;
  main.innerHTML = `
    <div class="grid c2" style="grid-template-columns:repeat(auto-fit,minmax(320px,1fr))">
      <div>
        <div class="card"><h3>Identité</h3>
          <div style="display:flex;gap:.9rem;align-items:center;margin-bottom:.6rem">
            <div class="skp-avatar" style="width:52px;height:52px;font-size:1.2rem">${esc((me.user.name || me.user.email || "?").slice(0, 1).toUpperCase())}</div>
            <div><div style="font-weight:800">${esc(me.user.name || "—")}</div><div class="muted">${esc(me.user.email || "")}</div></div>
 </div>
          <div class="profile-line"><span class="k">Rôle</span><span class="v">${esc(me.user.role || "user")}</span></div>
          <div class="profile-line"><span class="k">Points achetés</span><span class="v purch">${fmtPts(b.purchased)}</span></div>
          <div class="profile-line"><span class="k">Points virtuels</span><span class="v virt">${fmtPts(b.virtual)}</span></div>
 </div>
        <div class="card"><h3>Mode contributeur</h3>
          <div class="profile-line"><span class="k">État</span><span class="v">${ctrOn ? '<span class="chip green">Actif</span>' : '<span class="chip gray">Inactif</span>'}</span></div>
          ${ctrStatus ? `<div class="profile-line"><span class="k">Statut</span><span class="v">${esc(ctrStatus)}${ctrRec.contributorCode ? " · " + esc(ctrRec.contributorCode) : ""}</span></div>` : ""}
          <div class="muted" style="margin:.5rem 0 .7rem">${ctrOn ? "Le mode contributeur est actif : l'espace contributeur (modération, tests, animation) et la part des revenus partenaires sont ouverts." : "Active le mode pour ouvrir l'espace contributeur : aide à modérer, tester les sondages et offres et animer la communauté."}</div>
          <div class="btn-row">
            <button class="btn ${ctrOn ? "ghost" : "primary"} small" onclick="${ctrOn ? "exitCtr()" : "goCtr()"}">${ctrOn ? "Désactiver le mode" : "Activer le mode contributeur"}</button>
            ${ctrOn ? '<button class="btn ghost small" onclick="goCtr()">Ouvrir l&#39;espace contributeur</button>' : ""}
          </div>
 </div>
        <div class="card"><h3>Progression</h3>
          <div style="font-weight:800;margin-bottom:.2rem">Niveau ${lv.level.level} — ${esc(lv.level.name)}</div>
          <div class="levelbar"><div style="width:${lv.progress}%"></div></div>
          <div class="muted">${lv.next ? "Prochain : " + esc(lv.next.name) + " (" + fmtPts(lv.next.threshold) + " pts)" : "Niveau maximum"}</div>
 </div>
        <div class="card"><h3>Statistiques</h3>
          <div class="profile-line"><span class="k">Sondages terminés</span><span class="v">${fmtPts(me.user.id ? (await api("/api/skypointy/dashboard")).surveysDone : 0)}</span></div>
          <div class="profile-line"><span class="k">Récompenses échangées</span><span class="v">${fmtPts((await api("/api/skypointy/dashboard")).rewardsRedeemed)}</span></div>
          <div class="profile-line"><span class="k">Points virtuels cumulés</span><span class="v virt">${fmtPts(b.earnedVirtual)}</span></div>
 </div>
 </div>
      <div>
        <div class="card"><h3>Profil de sondages <span class="muted" style="font-weight:500">(améliore la sélection)</span></h3>
          <div style="display:grid;grid-template-columns:1fr 1fr;gap:.6rem;margin-bottom:.7rem">
            <input class="search" id="pf-age" type="number" placeholder="Âge" value="${esc(me.profile.age || "")}">
            <input class="search" id="pf-gender" placeholder="Genre" value="${esc(me.profile.gender || "")}">
            <input class="search" id="pf-zip" placeholder="Code postal" value="${esc(me.profile.zip || "")}" style="grid-column:1/-1">
 </div>
          <button class="btn primary small" onclick="saveProfile()">Enregistrer le profil</button>
 </div>
        <div class="card"><h3>Acheter des points</h3>
          <div class="muted" style="margin-bottom:.7rem">${fmtPts(me.config.purchasedPointsRate || 100)} points achetés = 1 $ — vos achats alimentent le solde de points achetés.</div>
          ${pkgs.map((p) => `<div class="pkg" style="margin-bottom:.5rem"><span class="pts">${fmtPts(p.points)} pts</span><span class="pr">${fmtCents(Math.round(Number(p.price) * 100))}</span><button class="btn primary small" onclick="buyPkg(${p.points})">Acheter</button></div>`).join("")}
 </div>
        <div class="card"><h3>Notifications <span class="muted" style="font-weight:500">(${notif.unread || 0} non lues)</span></h3>
          <button class="btn ghost small" style="margin-bottom:.6rem" onclick="markRead()">Tout marquer comme lu</button>
          ${(notif.notifications || []).slice(0, 12).map((n) => `<div class="notif ${n.read ? "" : "unread"}"><div class="nt">${esc(n.title)}</div><div class="nd">${esc(n.message)}</div><div class="ns">${new Date(n.createdAt).toLocaleString("fr-FR")}</div></div>`).join("") || '<div class="empty" style="padding:1rem"><div class="ic"></div>Aucune notification</div>'}
 </div>
 </div>
 </div>`;
}
// ── Bascule du mode contributeur ──
// Activer enregistre l'état côté serveur puis ouvre l'espace contributeur ;
// désactiver l'efface et ramène à l'espace membre, en gardant son statut.
// L'adresse /skypointy/ctr/<id> reste valable : <id> est le code CTR-XXXXXX du
// contributeur (ou son userId s'il n'en a pas encore).
window.goCtr = async (e) => {
  if (e && e.preventDefault) e.preventDefault();
  const r = await putCtrMode(true);
  if (!r || !r.success) { toast((r && r.message) || "Impossible d'activer le mode contributeur", "err"); return; }
  const c = STATE.ctr && STATE.ctr.contributor;
  const id = (c && c.contributorCode) || (STATE.me && STATE.me.user && STATE.me.user.id) || "me";
  window.location.href = "/skypointy/ctr/" + encodeURIComponent(id);
};
window.exitCtr = async () => {
  const r = await putCtrMode(false);
  if (!r || !r.success) { toast((r && r.message) || "Impossible de désactiver le mode contributeur", "err"); return; }
  window._ctrEntry = null;
  toast("Mode contributeur désactivé — retour à l'espace membre", "ok");
  // On sort proprement de /skypointy/ctr/<id> avant de revenir au profil.
  if (/^\/skypointy\/ctr\//.test(location.pathname)) history.replaceState(null, "", "/skypointy#profil");
  if (currentTab() === "profil") route(); else window.location.hash = "profil";
};
window.saveProfile = async () => {
  const r = await api("/api/skypointy/profile", { method: "PUT", body: JSON.stringify({ age: $("pf-age").value, gender: $("pf-gender").value, zip: $("pf-zip").value }) });
  toast(r.success ? "Profil enregistré" : r.message || "Erreur", r.success ? "ok" : "err");
};
window.buyPkg = async (points) => {
  const ok = await confirmBox("Demande d'achat", "Demander l'achat de " + fmtPts(points) + " points achetés ? Le paiement sera confirmé par l'administration.");
  if (!ok) return;
  const r = await api("/api/skypointy/purchase-request", { method: "POST", body: JSON.stringify({ points }) });
  toast(r.success ? "Demande enregistrée : " + r.message : r.message || "Erreur", r.success ? "ok" : "err");
};
window.markRead = async () => {
  await api("/api/skypointy/notifications/read", { method: "POST", body: JSON.stringify({}) });
  toast("Notifications marquées comme lues", "info");
  route();
};

// ── Missions ──
// Structure prête pour les partenaires de mission : chaque mission est attribuée à
// un partenaire (badge + logo) ou à Skypointy. La récompense (points) est calculée
// côté serveur avec la conversion de gain — jamais inventée localement.
function missionPartnerLogo(pid) {
  const map = { theoremreach: "TR", cpx: "CP", wannads: "WN", rapidoreach: "RR" };
  return map[pid] || "SK";
}
// Carte d'une mission (ou d'une quête d'un lot) — réutilisée par les deux rendus.
function missionCard(m) {
  const chips = [
    m.partner ? `<span class="chip blue">${esc(m.partner.name)}</span>` : `<span class="chip">Skypointy</span>`,
    m.repeatable ? '<span class="chip green">↻ Répétable</span>' : '<span class="chip gray">Une fois</span>',
  ].join("");
  return `<div class="survey-card">
      <div class="survey-part"><span class="partner-logo" style="width:auto;height:auto;font-size:.7rem;padding:.15rem .5rem">${esc(missionPartnerLogo(m.partnerId))}</span> ${chips}</div>
      <div class="survey-title">${esc(m.icon || "🎯")} ${esc(m.title)}</div>
      <div class="muted" style="font-size:.78rem;margin:.25rem 0">${esc(m.description || "")}</div>
      <div class="survey-meta">${m.startsAt ? `<span class="chip gray">Du ${new Date(m.startsAt).toLocaleDateString("fr-FR")}</span>` : ""}${m.endsAt ? `<span class="chip gray">au ${new Date(m.endsAt).toLocaleDateString("fr-FR")}</span>` : ""}</div>
      <div class="survey-reward">+${fmtPts(m.points)} points virtuels</div>
      ${m.url ? `<div class="survey-foot"><button class="btn green small" onclick="startMission('${esc(m.id)}')">Commencer</button></div>` : ""}
 </div>`;
}
async function renderMissions(main) {
  const [r, qg] = await Promise.all([
    api("/api/skypointy/missions").catch(() => null),
    api("/api/skypointy/quest-groups").catch(() => null),
  ]);
  const list = r && r.success ? r.missions || [] : [];
  const groups = qg && qg.success ? qg.groups || [] : [];
  STATE.missions = list;
  // Les quêtes appartenant à un lot sont affichées dans leur lot (pas en doublon).
  const inGroup = new Set(groups.flatMap((g) => (g.quests || []).map((q) => q.id)));
  const standalone = list.filter((m) => !inGroup.has(m.id));
  const emptyBlock = '<div class="empty"><div class="ic"></div><h2 style="margin:.4rem 0">Aucune mission disponible</h2><p style="max-width:420px;margin:0 auto">Des missions vous permettront de gagner encore plus de points virtuels — revenez bientôt !</p></div>';
  main.innerHTML = `
    <div class="card"><h3>Missions</h3><div class="muted">Accomplissez des actions proposées par nos partenaires pour gagner encore plus de points virtuels. Les quêtes groupées rassemblent plusieurs actions du même partenaire.</div></div>
    ${groups.map((g) => {
      const done = Number(g.startedCount) || 0;
      const total = (g.quests || []).length;
      return `<div class="card">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:.6rem;flex-wrap:wrap">
          <h3 style="margin:0">${esc(g.icon || "🗺️")} ${esc(g.title)}</h3>
          <div style="display:flex;gap:.35rem;flex-wrap:wrap">
            ${g.partner ? `<span class="chip blue">${esc(g.partner.name)}</span>` : '<span class="chip">Skypointy</span>'}
            <span class="chip ${done >= total ? "green" : "gray"}">${done}/${total} quêtes commencées</span>
            ${g.bonusPoints > 0 ? `<span class="chip gold">Bonus lot ${fmtPts(g.bonusPoints)} pts</span>` : ""}
 </div>
 </div>
        ${g.description ? `<div class="muted" style="margin:.3rem 0">${esc(g.description)}</div>` : ""}
        <div class="muted" style="font-size:.76rem">Lot de ${total} quête(s) · total ${fmtPts(g.totalPoints)} pts virtuels${g.endsAt ? ` · fin le ${new Date(g.endsAt).toLocaleDateString("fr-FR")}` : ""}</div>
        <div class="grid c3" style="margin-top:.8rem">${(g.quests || []).map((q) => missionCard(q)).join("")}</div>
 </div>`;
    }).join("")}
    ${standalone.length ? `<div class="card"><h3>Missions individuelles</h3></div><div class="grid c3">${standalone.map((m) => missionCard(m)).join("")}</div>` : ""}
    ${!groups.length && !standalone.length ? emptyBlock : ""}
  `;
}
// Les crédits reviennent par les callbacks partenaires existants ; la mission ouvre
// l'action (URL officielle) construite côté serveur au moment du démarrage.
window.startMission = async (id) => {
  const r = await api("/api/skypointy/missions/" + encodeURIComponent(id) + "/start", { method: "POST", body: "{}" }).catch(() => null);
  if (r && r.success && r.url) { window.open(r.url, "_blank", "noopener"); }
  else { const m = (STATE.missions || []).find((x) => x.id === id); if (m && m.url) window.open(m.url, "_blank", "noopener"); }
};

// ── Contributeur / staff bénévole (skypointyctr) ──
// Un contributeur = membre de l'équipe (modération, tests, animation). Candidature
// validée ou refusée par l'admin. En mode contributeur, il utilise les murs CPX
// Research et TheoremReach des comptes CTR dédiés et touche sa part (10 %) de
// chaque dollar généré, créditée en points au centième près (1 $ → 10 pts).
async function renderContributor(main) {
  const r = await api("/api/skypointy/contributor").catch(() => null);
  if (!r || !r.success) { main.innerHTML = '<div class="empty"><div class="ic"></div>Programme indisponible</div>'; return; }
  if (!r.enabled) { main.innerHTML = '<div class="empty"><div class="ic"></div><h2 style="margin:.4rem 0">Programme contributeur en pause</h2><p style="max-width:420px;margin:0 auto">Reviens plus tard — le recrutement n\'est pas ouvert pour le moment.</p></div>'; return; }
  const c = r.contributor;
  const share = Number(r.sharePercent) || 10;
  // Exemple calculé PAR LE SERVEUR en arithmétique entière (jamais une valeur
  // écrite à la main) : 10 % de 1 $ → 10 pts, virgule comprise.
  const perDollar = Number(r.example && r.example.points) || 0;
  const shareTxt = `${fmtPts(perDollar)} pt par dollar généré (${share} %)`;
  STATE.contributor = c;
  if (r.mode) setCtrMode(r.mode);
  const entry = window._ctrEntry;
  const entryRef = entry && entry !== "me" ? " (réf. " + esc(entry) + ")" : "";
  // La bannière suit le MODE enregistré (et non plus la seule adresse) : le membre
  // sait où il en est, et peut désactiver le mode directement depuis l'espace.
  const entryBanner = ctrModeOn()
    ? `<div class="card" style="border-color:rgba(34,197,94,.35);background:rgba(34,197,94,.06)"><b>Mode contributeur</b> <span class="muted" style="font-weight:500">tu es sur l'espace contributeur${entryRef}. ${c && c.status === "approved" ? "Bienvenue dans l'équipe !" : "Rejoins l'équipe ci-dessous."}</span><div class="btn-row" style="margin-top:.6rem"><button class="btn ghost small" onclick="exitCtr()">Désactiver le mode contributeur</button></div></div>`
    : `<div class="card"><b>Mode contributeur inactif</b> <span class="muted" style="font-weight:500">tu consultes l'espace contributeur en lecture${entryRef}.</span><div class="btn-row" style="margin-top:.6rem"><button class="btn primary small" onclick="goCtr()">Activer le mode contributeur</button></div></div>`;
  // Comptes partenaires du programme : CPX Research et TheoremReach, chacun avec
  // ses propres accès CTR_ et son URL de postback dédiée.
  const partnersCfg = (r.partners || []).map((p) => `<div class="tx"><div class="body"><div class="reason">${esc(p.name)} <span class="chip ${p.status === "ok" ? "green" : "gold"}">${p.status === "ok" ? "● Prêt" : "à configurer"}</span></div><div class="meta">part ${p.sharePercent} % · ${p.status === "ok" ? "compte CTR connecté" : "variables : " + esc((p.keys || []).join(", "))}</div><div class="meta">postback : ${esc(p.postbackPath || "")}${IS_ADMIN() ? ` · <a href="/skypointy/postbacks.html?p=ctr-${esc(p.id)}" target="_blank" rel="noopener">guide</a>` : ""}</div></div></div>`).join("");
  const shell = (inner) => main.innerHTML = `${entryBanner}<div class="card"><h3>Contributeur Skypointy</h3><div class="muted">Programme staff bénévole — en mode contributeur, tu utilises les murs partenaires dédiés (CPX Research et TheoremReach) et tu touches ${share} % de chaque dollar généré, soit ${fmtPts(perDollar)} points par dollar.</div></div>${inner}${partnersCfg ? `<div class="card"><h3>Comptes partenaires du programme</h3><div class="muted" style="margin-bottom:.5rem">Deux partenaires seulement, chacun avec ses accès CTR_ (remplis par l'administration). Les récompenses arrivent sur les URL de postback ci-dessous et sont créditées à ta part.</div>${partnersCfg}</div>` : ""}`;
  if (!c || (c.status !== "pending" && c.status !== "approved" && c.status !== "rejected" && c.status !== "withdrawn")) {
    // Pas encore de candidature → formulaire de candidature
    shell(`<div class="card">
      <div style="display:flex;gap:1rem;align-items:center;margin-bottom:.6rem"><div style="font-size:2.4rem"></div><div><div style="font-weight:800">Devenir contributeur</div><div class="muted">Rejoins l'équipe : aide à modérer, tester les sondages/offres et animer la communauté. En échange, tu reçois ${share} % des revenus partenaires générés, en points virtuels.</div></div></div>
      <label style="font-weight:700">Ta motivation <span class="muted" style="font-weight:500">(obligatoire)</span></label>
      <textarea class="search" id="ctr-motivation" rows="3" placeholder="Pourquoi veux-tu devenir contributeur ? Que peux-tu apporter ?" style="width:100%;margin:.3rem 0 .8rem"></textarea>
      <label style="font-weight:700">Tes compétences</label>
      <input class="search" id="ctr-skills" placeholder="Modération, tests, animation, streaming…" style="width:100%;margin:.3rem 0 .8rem">
      <label style="font-weight:700">Disponibilité</label>
      <input class="search" id="ctr-availability" placeholder="Quelques heures par semaine…" style="width:100%;margin:.3rem 0 .8rem">
      <button class="btn primary" onclick="ctrApply()">Envoyer ma candidature</button>
 </div>`);
    return;
  }
  if (c.status === "pending") {
    shell(`<div class="card" style="text-align:center">
      <div style="font-size:2.6rem"></div>
      <h3>Candidature en attente de validation</h3>
      <p class="muted">Envoyée le ${new Date(c.requestedAt).toLocaleDateString("fr-FR")} — un administrateur va l'examiner.</p>
      <div class="chip gold">En attente</div>
      <div style="margin-top:.9rem"><button class="btn ghost small" onclick="ctrCancel()">Retirer ma candidature</button></div>
 </div>`);
    return;
  }
  if (c.status === "rejected" || c.status === "withdrawn") {
    // Refusé / retiré → on rouvre le formulaire pré-rempli (repostuler)
    const flag = c.status === "rejected" ? `Candidature refusée` : `Candidature retirée`;
    shell(`<div class="card">
      <h3>${flag}</h3>
      ${c.reviewNote ? `<p class="muted">Motif : ${esc(c.reviewNote)}</p>` : ""}
      <div style="display:flex;gap:1rem;align-items:center;margin:.6rem 0"><div style="font-size:2rem"></div><div><div style="font-weight:800">Repostuler — devenir contributeur</div><div class="muted">${share} % des revenus partenaires en points virtuels.</div></div></div>
      <label style="font-weight:700">Ta motivation <span class="muted" style="font-weight:500">(obligatoire)</span></label>
      <textarea class="search" id="ctr-motivation" rows="3" placeholder="Pourquoi veux-tu devenir contributeur ?" style="width:100%;margin:.3rem 0 .8rem">${esc(c.motivation || "")}</textarea>
      <label style="font-weight:700">Tes compétences</label>
      <input class="search" id="ctr-skills" placeholder="Modération, tests, animation…" value="${esc(c.skills || "")}" style="width:100%;margin:.3rem 0 .8rem">
      <label style="font-weight:700">Disponibilité</label>
      <input class="search" id="ctr-availability" placeholder="Quelques heures par semaine…" value="${esc(c.availability || "")}" style="width:100%;margin:.3rem 0 .8rem">
      <button class="btn primary" onclick="ctrApply()">Envoyer ma candidature</button>
 </div>`);
    return;
  }
  // Approuvé → carte contributeur + gains réels (compteurs serveur)
  const earnedPts = Number(c.payoutPoints) || 0;
  const earnedCents = Number(c.earnedCents) || 0;
  shell(`<div class="card">
    <div style="display:flex;gap:1rem;align-items:center;flex-wrap:wrap">
      
      <div style="flex:1;min-width:220px">
        <div style="font-weight:900;font-size:1.05rem">Contributeur Skypointy</div>
        <div class="muted">Depuis le ${c.contributorSince ? new Date(c.contributorSince).toLocaleDateString("fr-FR") : "—"} · part ${share} % des revenus partenaires</div>
 </div>
      ${c.contributorCode ? `<div class="chip green" style="font-size:.85rem">${esc(c.contributorCode)}</div>` : ""}
 </div>
    <div class="stat-row" style="margin-top:.9rem">
      <div class="stat"><div class="v virt">${fmtPts(earnedPts)}</div><div class="l">Points gagnés</div></div>
      <div class="stat"><div class="v acc">${fmtCents(earnedCents)}</div><div class="l">Revenus générés</div></div>
      <div class="stat"><div class="v">${share} %</div><div class="l">Ta part</div></div>
 </div>
    <div class="muted" style="font-size:.78rem;margin-top:.5rem">Calcul exact, au centième de point : ${fmtPts(perDollar)} points par dollar généré (${share} %). Les récompenses CPX Research et TheoremReach de tes murs contributeur sont créditées automatiquement.</div>
    ${ctrModeOn() ? `<div class="btn-row" style="margin-top:.8rem"><button class="btn primary small" onclick="goOffresCtr()">Ouvrir mes murs contributeur</button></div>` : `<div class="btn-row" style="margin-top:.8rem"><button class="btn primary small" onclick="goCtr()">Activer le mode contributeur</button></div>`}
 </div>`);
}
// Les murs contributeur vivent dans l'onglet Offres (seuls CPX et TheoremReach y figurent).
window.goOffresCtr = () => { location.hash = "offres"; };
window.ctrApply = async () => {
  const motivation = $("ctr-motivation").value.trim();
  if (!motivation) { toast("Décris ta motivation (champ requis)", "err"); return; }
  const r = await api("/api/skypointy/contributor/apply", { method: "POST", body: JSON.stringify({ motivation, skills: $("ctr-skills").value.trim(), availability: $("ctr-availability").value.trim() }) });
  toast(r.success ? "Candidature envoyée !" : r.message || "Erreur", r.success ? "ok" : "err");
  if (r.success) route();
};
window.ctrCancel = async () => {
  const ok = await confirmBox("Retirer la candidature ?", "Ta demande sera annulée.");
  if (!ok) return;
  const r = await api("/api/skypointy/contributor/cancel", { method: "PUT", body: "{}" });
  toast(r.success ? "Candidature retirée" : r.message || "Erreur", r.success ? "ok" : "err");
  route();
};

// ═══════════════════ ADMINISTRATION (rôles admin+ uniquement) ═══════════════════
const IS_ADMIN = () => STATE.me && ["admin", "superadmin", "builder"].includes(STATE.me.user.role);
function bindAdmin() {
  const btn = $("skp-tab-admin");
  if (btn) btn.style.display = IS_ADMIN() ? "inline-block" : "none";
}

// ── Mode contributeur : bascule mémorisée côté serveur ──
// L'état est indépendant de la candidature : on peut activer le mode pour
// découvrir l'espace, puis le désactiver pour revenir à l'espace membre sans
// perdre son statut (candidature, code CTR-, ancienneté).
const CTR_LABELS = { pending: "candidature en attente", approved: "contributeur approuvé", rejected: "candidature refusée", withdrawn: "candidature retirée" };
const ctrModeOn = () => !!(STATE.ctr && STATE.ctr.mode && STATE.ctr.mode.active);
function markCtrTab() {
  const b = document.querySelector('.skp-tab[data-tab="contributeur"]');
  if (!b) return;
  const on = ctrModeOn();
  b.classList.toggle("ctr-on", on);
  b.title = on ? "Mode contributeur actif" : "Espace contributeur";
  b.textContent = on ? "Contributeur ●" : "Contributeur";
}
function setCtrMode(mode) {
  if (STATE.ctr) STATE.ctr.mode = mode; else STATE.ctr = { mode };
  markCtrTab();
}
async function putCtrMode(active) {
  const r = await api("/api/skypointy/contributor/mode", { method: "PUT", body: JSON.stringify({ active }) }).catch(() => null);
  if (r && r.success && r.mode) setCtrMode(r.mode);
  return r;
}
function renderAdmin(main) {
  const sec = window._adminSection || "stats";
  const tabs = [["stats", "Stats"], ["users", "Utilisateurs"], ["surveys", "Sondages"], ["partners", "Partenaires"], ["cpx", "CPX"], ["missions", "Missions"], ["questgroups", "Quêtes groupées"], ["contributors", "Contributeurs"], ["rewards", "Récompenses"], ["requests", "Demandes"], ["transactions", "Transactions"], ["journal", "Journal"], ["adjust", "Ajustements"], ["config", "Configuration"]];
  main.innerHTML = `
    <div class="filter-row">${tabs.map(([k, v]) => `<button class="filter-btn ${sec === k ? "active" : ""}" onclick="setAdm('${k}')">${v}</button>`).join("")}</div>
    <div id="adm-body"></div>`;
  const body = $("adm-body");
  if (sec === "stats") admStats(body);
  else if (sec === "users") admUsers(body);
  else if (sec === "surveys") admSurveys(body);
  else if (sec === "partners") admPartners(body);
  else if (sec === "missions") admMissions(body);
  else if (sec === "questgroups") admQuestGroups(body);
  else if (sec === "contributors") admContributors(body);
  else if (sec === "rewards") admRewards(body);
  else if (sec === "requests") admRequests(body);
  else if (sec === "transactions") admTransactions(body);
  else if (sec === "cpx") admCpx(body);
  else if (sec === "journal") admJournal(body);
  else if (sec === "adjust") admAdjust(body);
  else if (sec === "config") admConfig(body);
}
window.setAdm = (k) => { window._adminSection = k; route(); };

// ── Admin : Missions (partenaires de mission) ──
// CRUD complet : créer une mission pour un partenaire (ou Skypointy), la modifier,
// l'activer/désactiver, la supprimer. La récompense = valeur en centimes convertie
// côté serveur en points de GAIN (100 pts/$) — identique aux sondages.
async function admMissions(body) {
  body.innerHTML = '<div class="empty"><div class="ic"></div>Chargement</div>';
  const r = await api("/api/skypointy/admin/missions");
  // Tous les partenaires restent visibles, même désactivés (mention explicite).
  const partners = STATE.partners || [];
  const partnerOpts = `<option value="">Skypointy (sans partenaire)</option>` + partners.map((p) => `<option value="${esc(p.id)}">${esc(p.name)}${p.enabled === false ? " (désactivé)" : ""}</option>`).join("");
  body.innerHTML = `
    <div class="card"><h3>Nouvelle mission</h3>
      <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(140px,1fr));gap:.5rem;margin-bottom:.6rem">
        <input class="search" id="adm-m-title" placeholder="Titre">
        <input class="search" id="adm-m-icon" placeholder="Icône (optionnel)" style="max-width:90px">
        <select class="search" id="adm-m-partner">${partnerOpts}</select>
        <input class="search" id="adm-m-val" type="number" placeholder="Valeur centimes (100 = 1$)">
 </div>
      <input class="search" id="adm-m-desc" placeholder="Description" style="margin-bottom:.6rem">
      <input class="search" id="adm-m-url" placeholder="URL d'action (https://…)" style="margin-bottom:.6rem">
      <label class="muted" style="display:flex;align-items:center;gap:.4rem;margin-bottom:.6rem"><input type="checkbox" id="adm-m-rep"> Répétable (plusieurs fois)</label>
      <button class="btn green small" onclick="admCreateMission()">Créer</button>
 </div>
    ${(r.missions || []).map((m) => `<div class="tx">
      <div class="body"><div class="reason">${esc(m.icon || "🎯")} ${esc(m.title)} <span class="chip ${m.status === "active" ? "green" : "gray"}">${m.status === "active" ? "Active" : "Désactivée"}</span> <span class="chip ${m.partner ? "blue" : ""}">${m.partner ? esc(m.partner.name) : "Skypointy"}</span></div>
      <div class="meta">${fmtPts(m.points)} pts (valeur ${fmtCents(m.rewardCents)}) · ${m.repeatable ? "↻ répétable" : "une fois"}${m.url ? " · lien" : ""}</div></div>
      <div class="btn-row"><button class="btn ghost small" onclick="admToggleMission('${m.id}')">${m.status === "active" ? "Désactiver" : "Activer"}</button>
      <button class="btn red small" onclick="admDeleteMission('${m.id}')">Supprimer</button></div></div>`).join("") || '<div class="empty"><div class="ic"></div>Aucune mission — créez la première pour vos partenaires</div>'}`;
}
window.admCreateMission = async () => {
  const r = await api("/api/skypointy/admin/missions", { method: "POST", body: JSON.stringify({ title: $("adm-m-title").value, icon: $("adm-m-icon").value || "🎯", partnerId: $("adm-m-partner").value || null, rewardCents: $("adm-m-val").value, description: $("adm-m-desc").value, url: $("adm-m-url").value, repeatable: !!$("adm-m-rep").checked }) });
  toast(r.success ? "Mission créée — " + r.mission.points + " pts" : r.message || "Erreur", r.success ? "ok" : "err");
  if (r.success) admMissions($("adm-body"));
};
window.admToggleMission = async (id) => {
  const list = (await api("/api/skypointy/admin/missions")).missions || [];
  const m = list.find((x) => x.id === id);
  const r = await api("/api/skypointy/admin/missions/" + id, { method: "PUT", body: JSON.stringify({ status: m.status === "active" ? "disabled" : "active" }) });
  toast(r.success ? "Mission mise à jour" : "Erreur", r.success ? "ok" : "err");
  admMissions($("adm-body"));
};
window.admDeleteMission = async (id) => {
  const ok = await confirmBox("Supprimer cette mission ?", "Action définitive.");
  if (!ok) return;
  const r = await api("/api/skypointy/admin/missions/" + id, { method: "DELETE" });
  toast(r.success ? "Supprimée" : "Erreur", r.success ? "ok" : "err");
  admMissions($("adm-body"));
};

// ── Admin : Quêtes groupées ──
// Un lot rassemble plusieurs quêtes créées d'un coup (même partenaire, même
// programmation). Utile pour les parcours en plusieurs étapes : « Inscris-toi »,
// « Regarde la vidéo », « Poste ton avis »… Les quêtes restent des missions
// classiques, créditées par les callbacks partenaires.
async function admQuestGroups(body) {
  body.innerHTML = '<div class="empty"><div class="ic"></div>Chargement</div>';
  const r = await api("/api/skypointy/admin/quest-groups");
  const groups = r.groups || [];
  // Tous les partenaires restent visibles, même désactivés (mention explicite).
  const partners = STATE.partners || [];
  const partnerOpts = `<option value="">Skypointy (sans partenaire)</option>` + partners.map((p) => `<option value="${esc(p.id)}">${esc(p.name)}${p.enabled === false ? " (désactivé)" : ""}</option>`).join("");
  body.innerHTML = `
    <div class="card"><h3>Nouveau lot de quêtes</h3>
      <div class="muted" style="margin-bottom:.6rem">Une quête par ligne : <b>Titre | https://lien | valeur en centimes</b>. La valeur est facultative si la valeur par défaut est renseignée (100 = 1 $).</div>
      <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(140px,1fr));gap:.5rem;margin-bottom:.6rem">
        <input class="search" id="adm-qg-title" placeholder="Titre du lot *">
        <input class="search" id="adm-qg-icon" placeholder="Icône (optionnel)" style="max-width:100px">
        <select class="search" id="adm-qg-partner">${partnerOpts}</select>
        <input class="search" id="adm-qg-val" type="number" placeholder="Valeur défaut (centimes)">
        <input class="search" id="adm-qg-bonus" type="number" placeholder="Bonus de lot (centimes)">
 </div>
      <input class="search" id="adm-qg-desc" placeholder="Description commune du lot (optionnel)" style="margin-bottom:.6rem">
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:.5rem;margin-bottom:.6rem">
        <label class="muted">Début (optionnel)<input class="search" id="adm-qg-start" type="date" style="margin-top:.25rem"></label>
        <label class="muted">Fin (optionnel)<input class="search" id="adm-qg-end" type="date" style="margin-top:.25rem"></label>
 </div>
      <textarea class="search" id="adm-qg-quests" rows="5" placeholder="Rejoindre mon Discord | https://discord.gg/xxx | 150&#10;Regarder la vidéo | https://youtu.be/xxx | 50" style="width:100%;margin-bottom:.6rem"></textarea>
      <label class="muted" style="display:flex;align-items:center;gap:.4rem;margin-bottom:.6rem"><input type="checkbox" id="adm-qg-rep"> Quêtes répétables</label>
      <button class="btn green small" onclick="admCreateQuestGroup()">Créer le lot</button>
 </div>
    ${groups.map((g) => `<div class="card">
      <div style="display:flex;justify-content:space-between;align-items:center;gap:.6rem;flex-wrap:wrap">
        <h3 style="margin:0">${esc(g.icon || "🗺️")} ${esc(g.title)} <span class="chip ${g.status === "active" ? "green" : "gray"}">${g.status === "active" ? "Actif" : "Désactivé"}</span></h3>
        <div class="btn-row">
          <button class="btn ghost small" onclick="admToggleQuestGroup('${g.id}')">${g.status === "active" ? "Désactiver" : "Activer"}</button>
          <button class="btn red small" onclick="admDeleteQuestGroup('${g.id}')">Supprimer le lot</button>
 </div>
 </div>
      <div class="muted" style="font-size:.78rem;margin:.3rem 0">
        ${g.partner ? `<span class="chip blue">${esc(g.partner.name)}</span>` : '<span class="chip">Skypointy</span>'}
        <span class="chip gray">${g.questCount} quête(s)</span>
        <span class="chip">${fmtPts(g.totalPoints)} pts au total</span>
        ${g.bonusCents > 0 ? `<span class="chip gold">Bonus ${fmtCents(g.bonusCents)}</span>` : ""}
        ${g.endsAt ? `<span class="chip gray">fin ${new Date(g.endsAt).toLocaleDateString("fr-FR")}</span>` : ""}
 </div>
      <div>${(g.quests || []).map((q, i) => `<div class="tx"><div class="body"><div class="reason">${i + 1}. ${esc(q.icon || "🎯")} ${esc(q.title)}</div><div class="meta">${fmtPts(q.points)} pts · valeur ${fmtCents(q.rewardCents)}${q.url ? " · " + esc(q.url) : " · sans lien"}</div></div><div class="btn-row"><button class="btn red small" onclick="admDeleteMission('${q.id}')"></button></div></div>`).join("") || '<div class="muted">Aucune quête dans ce lot</div>'}</div>
      <div style="margin-top:.7rem">
        <button class="btn ghost small" onclick="const f=$('qg-add-${g.id}');f.style.display=f.style.display==='none'?'block':'none'">Ajouter une quête</button>
        <div id="qg-add-${g.id}" style="display:none;margin-top:.5rem">
          <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(140px,1fr));gap:.5rem;margin-bottom:.5rem">
            <input class="search" id="qg-t-${g.id}" placeholder="Titre de la quête *">
            <input class="search" id="qg-u-${g.id}" placeholder="https://lien">
            <input class="search" id="qg-v-${g.id}" type="number" placeholder="Valeur centimes *">
 </div>
          <button class="btn green small" onclick="admAddQuest('${g.id}')">Ajouter au lot</button>
 </div>
 </div>
 </div>`).join("") || '<div class="empty"><div class="ic"></div>Aucun lot de quêtes — créez le premier</div>'}`;
}
window.admCreateQuestGroup = async () => {
  const r = await api("/api/skypointy/admin/quest-groups", { method: "POST", body: JSON.stringify({
    title: $("adm-qg-title").value,
    icon: $("adm-qg-icon").value || "🗺️",
    partnerId: $("adm-qg-partner").value || null,
    description: $("adm-qg-desc").value,
    rewardCents: $("adm-qg-val").value,
    bonusCents: $("adm-qg-bonus").value,
    startsAt: $("adm-qg-start").value || null,
    endsAt: $("adm-qg-end").value || null,
    repeatable: !!$("adm-qg-rep").checked,
    quests: $("adm-qg-quests").value,
  }) });
  toast(r.success ? `Lot créé — ${r.group.questCount} quête(s), ${r.group.totalPoints} pts` : r.message || "Erreur", r.success ? "ok" : "err");
  if (r.success) admQuestGroups($("adm-body"));
};
window.admToggleQuestGroup = async (id) => {
  const r0 = await api("/api/skypointy/admin/quest-groups");
  const g = (r0.groups || []).find((x) => x.id === id);
  if (!g) return;
  const r = await api("/api/skypointy/admin/quest-groups/" + id, { method: "PUT", body: JSON.stringify({ status: g.status === "active" ? "disabled" : "active" }) });
  toast(r.success ? (g.status === "active" ? "Lot désactivé (quêtes comprises)" : "Lot activé") : r.message || "Erreur", r.success ? "ok" : "err");
  if (r.success) admQuestGroups($("adm-body"));
};
window.admDeleteQuestGroup = async (id) => {
  const ok = await confirmBox("Supprimer ce lot ?", "Le lot et toutes ses quêtes seront supprimés définitivement.");
  if (!ok) return;
  const r = await api("/api/skypointy/admin/quest-groups/" + id, { method: "DELETE" });
  toast(r.success ? "Lot supprimé" : r.message || "Erreur", r.success ? "ok" : "err");
  if (r.success) admQuestGroups($("adm-body"));
};
window.admAddQuest = async (id) => {
  const r = await api("/api/skypointy/admin/quest-groups/" + id + "/quests", { method: "POST", body: JSON.stringify({ title: $("qg-t-" + id).value, url: $("qg-u-" + id).value, rewardCents: $("qg-v-" + id).value }) });
  toast(r.success ? "Quête ajoutée au lot" : r.message || "Erreur", r.success ? "ok" : "err");
  if (r.success) admQuestGroups($("adm-body"));
};

// ── Admin : Contributeurs (skypointyctr) ──
// Stats + graphique 14 jours + acceptation/refus des candidatures.
async function admContributors(body) {
  body.innerHTML = '<div class="empty"><div class="ic"></div>Chargement</div>';
  const [sr, ar] = await Promise.all([api("/api/skypointy/admin/contributors/stats").catch(() => null), api("/api/skypointy/admin/contributors").catch(() => null)]);
  const s = (sr && sr.success && sr.stats) || null;
  const list = (ar && ar.success && ar.contributors) || [];
  const stChip = { pending: "gold", approved: "green", rejected: "red", withdrawn: "gray" };
  const stLabel = { pending: "En attente", approved: "Accepté", rejected: "Refusé", withdrawn: "Retiré" };
  const rows = list.map((c) => `<div class="tx">
    <div class="body"><div class="reason">${esc(c.name)} ${c.contributorCode ? `<span class="chip blue">${esc(c.contributorCode)}</span>` : ""}</div>
      <div class="meta">Candidature du ${c.requestedAt ? new Date(c.requestedAt).toLocaleDateString("fr-FR") : "—"}${c.reviewNote ? " · " + esc(c.reviewNote) : ""}${c.earnedCents ? " · " + fmtPts(c.payoutPoints) + " pts gagnés" : ""}</div></div>
    <span class="st chip ${stChip[c.status] || "gray"}" style="color:inherit">${stLabel[c.status] || esc(c.status)}</span>
    ${c.status === "pending" ? `<button class="btn green small" onclick="admCtrReview('${esc(c.userId)}','approved')">Accepter</button><button class="btn red small" onclick="admCtrReview('${esc(c.userId)}','rejected')">Refuser</button>` : (c.status === "approved" ? `<button class="btn ghost small" onclick="admCtrReview('${esc(c.userId)}','rejected')">Retirer</button>` : "")}
 </div>`).join("") || '<div class="empty" style="padding:1rem"><div class="ic"></div>Aucune candidature</div>';
  body.innerHTML = `
    ${s ? `<div class="stat-row">
      <div class="stat"><div class="v acc">${fmtPts(s.total)}</div><div class="l">Candidatures</div></div>
      <div class="stat"><div class="v virt">${fmtPts(s.pending)}</div><div class="l">En attente</div></div>
      <div class="stat"><div class="v green">${fmtPts(s.approved)}</div><div class="l">Acceptés</div></div>
      <div class="stat"><div class="v red">${fmtPts(s.rejected)}</div><div class="l">Refusés</div></div>
      <div class="stat"><div class="v purch">${fmtPts(s.sharePercent)}%</div><div class="l">Part contributeur</div></div>
 </div>
    <div class="card"><h3>Candidatures — 14 derniers jours</h3><canvas id="ctr-chart" height="170" style="width:100%"></canvas></div>` : `<div class="empty"><div class="ic"></div>Statistiques indisponibles</div>`}
    <div class="card"><h3>Candidatures</h3><div class="muted" style="margin-bottom:.5rem">Acceptez ou refusez les candidatures des contributeurs (staff bénévole).</div>${rows}</div>`;
  if (s) drawCtrChart($("ctr-chart"), s.days || []);
}
// Petit graphique en barres (canvas natif) : candidatures vs acceptations par jour.
function drawCtrChart(canvas, days) {
  if (!canvas || !days || !days.length) return;
  const dpr = window.devicePixelRatio || 1;
  const w = canvas.clientWidth || 600, h = 170;
  canvas.width = w * dpr; canvas.height = h * dpr;
  const ctx = canvas.getContext("2d");
  ctx.scale(dpr, dpr);
  ctx.clearRect(0, 0, w, h);
  const padL = 26, padB = 24, padT = 10;
  const max = Math.max(1, ...days.map((d) => Math.max(d.applied || 0, d.approved || 0)));
  const cw = (w - padL) / days.length, bw = Math.max(3, cw * 0.28);
  days.forEach((d, i) => {
    const x = padL + i * cw;
    const yA = h - padB - ((d.applied || 0) / max) * (h - padT - padB);
    const yP = h - padB - ((d.approved || 0) / max) * (h - padT - padB);
    ctx.fillStyle = "rgba(99,102,241,.85)"; ctx.fillRect(x + (cw - bw) / 2 - bw / 2 - 1, yA, bw, h - padB - yA);
    ctx.fillStyle = "rgba(34,197,94,.85)"; ctx.fillRect(x + (cw - bw) / 2 + bw / 2 + 1, yP, bw, h - padB - yP);
    if (days.length <= 16) {
      ctx.fillStyle = "#94a3b8"; ctx.font = "9px sans-serif"; ctx.textAlign = "center";
      ctx.fillText(String(d.date).slice(5), x + cw / 2, h - 8);
    }
  });
  ctx.fillStyle = "rgba(148,163,184,.9)"; ctx.font = "10px sans-serif"; ctx.textAlign = "right";
  ctx.fillText(String(max), padL - 4, padT + 4);
}
window.admCtrReview = async (userId, decision) => {
  const label = decision === "rejected" ? "Refuser cette candidature ?" : "Accepter ce contributeur ?";
  const ok = await confirmBox(label, "Un motif de refus peut être ajouté plus tard si besoin.");
  if (!ok) return;
  const r = await api("/api/skypointy/admin/contributors/" + encodeURIComponent(userId) + "/review", { method: "POST", body: JSON.stringify({ decision, note: "" }) });
  toast(r.success ? (decision === "approved" ? "Contributeur accepté" : "Candidature refusée") : r.message || "Erreur", r.success ? "ok" : "err");
  admContributors($("adm-body"));
};

async function admStats(body) {
  body.innerHTML = '<div class="empty"><div class="ic"></div>Chargement</div>';
  const r = await api("/api/skypointy/admin/stats");
  const s = r.stats || {};
  const rows = [["Utilisateurs", s.users], ["Actifs (30j)", s.activeUsers], ["Sondages terminés", s.surveysDone], ["Points virtuels distribués", s.virtualDistributed], ["Points achetés", s.purchasedTotal], ["Récompenses demandées", s.rewardsRequested], ["Récompenses terminées", s.rewardsCompleted], ["Annulations", s.cancellations], ["Événements TheoremReach", s.theoremreachEvents], ["Événements sécurité", s.securityEvents], ["Sessions de sondage", s.surveyRuns]];
  body.innerHTML = `<div class="stat-row">${rows.map(([l, v]) => `<div class="stat"><div class="v acc">${fmtPts(v)}</div><div class="l">${esc(l)}</div></div>`).join("")}</div>
    ${modeStatsHtml(s.modes, "Modes — normal vs contributeur (depuis le début)")}`;
}

// ── Carte commune « modes » : normal vs contributeur (CTR) ──
// Source = ledger : seuls les postbacks savent dans quel mode le sondage a été
// fait (les comptes CPX / TheoremReach CTR sont séparés côté partenaires).
const SURVEY_PARTNER_NAMES = { cpx: "CPX Research", theoremreach: "TheoremReach", wannads: "Wannads", rapidoreach: "RapidoReach" };
function modeStatsHtml(m, title) {
  if (!m || !m.normal || !m.ctr) return "";
  const row = (label, x, sub) => `<tr${sub ? ' class="mode-sub"' : ""}>
    <td>${sub ? "↳ " : ""}<b>${esc(label)}</b></td>
    <td class="num">${fmtPts(x.transactions)}</td>
    <td class="num">${fmtPts(x.points)} pts</td>
    <td class="num">${fmtPts(x.members)}</td>
    <td class="num">${fmtPts(x.reversals)}</td>
    <td class="num adm-key" title="Montant réel du postback quand il existe, sinon estimation points ÷ part">${x.estimatedCents > 0 ? "≈ " : ""}${fmtCents(x.revenueCents)}</td>
    <td class="num sub">${x.sharePercent != null ? fmtPts(x.sharePercent) + " %" : "—"}</td>
  </tr>`;
  const partnerRows = (mode) => Object.values((m[mode] || {}).byPartner || {})
    .sort((a, b) => b.points - a.points)
    .map((p) => row(SURVEY_PARTNER_NAMES[p.partner] || p.partner, p, true))
    .join("");
  const estimated = (Number(m.normal.estimatedCents) || 0) + (Number(m.ctr.estimatedCents) || 0);
  return `<div class="card"><h3>${esc(title || "Modes — normal vs contributeur")}</h3>
    <div class="cpx-note" style="margin-bottom:.5rem">
      <span class="chip blue">Mode normal · part ${fmtPts(m.normal.sharePercent)} %</span>
      <span class="chip gold">Mode CTR · part ${fmtPts(m.ctr.sharePercent)} %</span>
      <span class="chip">${fmtPts(m.total.transactions)} sondage(s) au total</span>
    </div>
    <div class="adm-scroll"><table class="adm-table compact">
      <thead><tr><th>Mode</th><th class="num">Sondages</th><th class="num">Points</th><th class="num">Membres</th><th class="num">Annul.</th><th class="num">Revenu est.</th><th class="num">Part (config)</th></tr></thead>
      <tbody>
        ${row("Mode normal", m.normal, false)}
        ${partnerRows("normal")}
        ${row("Mode CTR", m.ctr, false)}
        ${partnerRows("ctr")}
      </tbody>
    </table></div>
    <div class="muted" style="font-size:.7rem;margin-top:.5rem;line-height:1.6">
      Les deux modes utilisent des comptes partenaires séparés : ce découpage vient du ledger (identifiant CTR / métadonnée <code>ctr</code>), pas de l'API publisher — elle ne voit que le compte principal. Revenu = montant réel du postback; quand le partenaire ne le transmet pas, il est estimé à <b>points ÷ part</b> et préfixé par ≈${estimated > 0 ? ` (${fmtCents(estimated)} concernés)` : ""}. La colonne « Part (config) » est le réglage actuel : une transaction passée garde la part appliquée le jour du postback. La marge réelle se lit dans le rapprochement CPX (revenu publisher − points versés).
    </div>
  </div>`;
}

async function admUsers(body) {
  body.innerHTML = `<div class="filter-row"><input class="search" id="adm-uq" placeholder="Rechercher un utilisateur…" oninput="debounceAdmUsers(this.value)"><button class="btn primary small" onclick="admUsers($('adm-body'))"></button></div><div class="empty"><div class="ic"></div>Chargement</div>`;
  const q = (window._admUq || "");
  const r = await api("/api/skypointy/admin/users" + (q ? "?q=" + encodeURIComponent(q) : ""));
  const rows = (r.users || []).map((u) => `<div class="tx" style="cursor:pointer" onclick="admUserDetail('${esc(u.userId)}')">
    <div class="body"><div class="reason">${esc(u.name || u.userId)}</div>
    <div class="meta">${fmtPts(u.purchased)} achetés · ${fmtPts(u.virtual)} virtuels · cumulés ${fmtPts(u.earnedVirtual)} · sondages ${fmtPts(u.surveysDone)}</div></div></div>`).join("");
  body.innerHTML = `<div class="filter-row"><input class="search" id="adm-uq" placeholder="Rechercher un utilisateur…" value="${esc(q)}" oninput="admUq(this.value)"></div>` + (rows || '<div class="empty"><div class="ic"></div>Aucun utilisateur</div>');
}
window.admUq = (v) => { window._admUq = v; window.clearTimeout(window._admUqT); window._admUqT = setTimeout(() => admUsers($("adm-body")), 400); };
window.admUserDetail = async (id) => {
  const body = $("adm-body");
  body.innerHTML = '<div class="empty"><div class="ic"></div>Chargement</div>';
  const r = await api("/api/skypointy/admin/users/" + encodeURIComponent(id));
  const u = r.user;
  body.innerHTML = `<div class="card"><h3>${esc(u.name || u.userId)}</h3>
    <div class="profile-line"><span class="k">Solde achetés</span><span class="v purch">${fmtPts(u.purchased)}</span></div>
    <div class="profile-line"><span class="k">Solde virtuels</span><span class="v virt">${fmtPts(u.virtual)}</span></div>
    <div class="profile-line"><span class="k">Cumulés</span><span class="v">${fmtPts(u.earnedVirtual)}</span></div>
    <div class="profile-line"><span class="k">Sondages</span><span class="v">${fmtPts(u.surveysDone)}</span></div>
    <div class="profile-line"><span class="k">Récompenses</span><span class="v">${fmtPts(u.rewardsRedeemed)}</span></div>
    <div class="profile-line"><span class="k">Dernière activité</span><span class="v">${u.lastActiveAt ? new Date(u.lastActiveAt).toLocaleString("fr-FR") : "—"}</span></div>
    <div class="btn-row" style="margin-top:.7rem">
      <button class="btn ghost small" onclick="setAdm('users')">← Retour</button>
 </div></div>
    <div class="card"><h3>Dernières transactions</h3>${(r.transactions || []).slice(0, 12).map(txRow).join("") || '<div class="empty" style="padding:1rem">Aucune</div>'}</div>`;
};

async function admSurveys(body) {
  body.innerHTML = '<div class="empty"><div class="ic"></div>Chargement</div>';
  // Partenaires rafraîchis : un partenaire désactivé doit rester visible, marqué.
  const pr = await api("/api/skypointy/partners");
  if (pr.success) STATE.partners = pr.partners || STATE.partners;
  const r = await api("/api/skypointy/admin/surveys");
  const parts = Object.keys(r.surveys || {});
  body.innerHTML = parts.map((p) => {
    const list = r.surveys[p] || [];
    const meta = (STATE.partners || []).find((x) => x.id === p) || {};
    const off = meta.enabled === false;
    return `<div class="card"><h3>${esc(meta.name || p)}${off ? ' <span class="chip gray">Désactivé</span>' : ""} <span class="chip blue">${list.length} sondages</span></h3>
      <div class="muted" style="margin-bottom:.6rem">Dernière sync : ${esc((STATE.partners.find(x => x.id === p) || {}).lastSyncAt ? "ok" : "—")}</div>
      <div class="btn-row"><button class="btn primary small" onclick="admSync('${p}')">↻ Synchroniser</button></div>
      <div style="margin-top:.6rem;font-size:.76rem;color:var(--sub)">${list.slice(0, 8).map((s) => esc(s.title) + " · " + fmtPts(s.rewardCents) + "¢ · " + (s.durationMin || "?") + "min").join("<br>") || "Aucun sondage en cache"}</div></div>`;
  }).join("") || '<div class="empty">Aucun partenaire</div>';
}
window.admSync = async (p) => {
  const r = await api("/api/skypointy/admin/partners/" + encodeURIComponent(p) + "/sync", { method: "POST", body: "{}" });
  toast(r.success ? "" + r.count + " sondages synchronisés" : r.error || "Échec", r.success ? "ok" : "err");
  admSurveys($("adm-body"));
};

async function admPartners(body) {
  body.innerHTML = '<div class="empty"><div class="ic"></div>Chargement</div>';
  const [r, ctrCfg] = await Promise.all([api("/api/skypointy/partners"), api("/api/skypointy/contributor").catch(() => null)]);
  // Comptes partenaires du mode contributeur (CTR_…), séparés des comptes normaux :
  // même écran d'admin, mais leurs propres URL de postback et leur part (10 %).
  const ctrList = (ctrCfg && ctrCfg.partners) || [];
  const ctrBlock = ctrList.length ? `<div class="card" style="margin-top:1rem">
    <h3>🤝 Mode contributeur (CTR) — comptes dédiés</h3>
    <div class="muted" style="margin-bottom:.7rem">Part ${esc(ctrCfg.sharePercent)} % : ${fmtPts((ctrCfg.example || {}).points)} pt par dollar généré. Ces comptes utilisent des URL de postback distinctes de celles du mode normal.</div>
    <div class="grid c2">${ctrList.map((p) => `<div class="partner-card">
      <div class="partner-name">${esc(p.name)}</div>
      <div class="survey-meta"><span class="chip ${p.status === "ok" ? "green" : "gold"}">${p.status === "ok" ? "● Prêt" : "● À configurer"}</span><span class="chip blue">part ${esc(p.sharePercent)} %</span></div>
      <div class="muted" style="font-size:.74rem;margin:.3rem 0">${esc((p.keys || []).join(", "))}</div>
      <div class="muted" style="font-size:.74rem">${esc(p.postbackPath || "")}</div>
      <div class="btn-row" style="margin-top:.5rem"><a class="btn ghost small" href="/skypointy/postbacks.html?p=ctr-${esc(p.id)}" target="_blank" rel="noopener">URLs postback CTR</a></div>
    </div>`).join("")}</div>
  </div>` : "";
  body.innerHTML = ((r.partners || []).map((p) => `<div class="partner-card">
    <div class="partner-name">${esc(p.name)}</div>
    <div class="partner-desc">${esc(p.description || "")}</div>
    <div class="survey-meta"><span class="chip ${p.enabled ? "green" : "gray"}">${p.enabled ? "Activé" : "Désactivé"}</span><span class="chip ${p.status === "ok" ? "green" : "gold"}">${esc(p.status)}</span>${p.demoMode ? '<span class="chip blue">Démo</span>' : ""}</div>
    <div class="btn-row">
      <button class="btn ${p.enabled ? "red" : "green"} small" onclick="admTogglePartner('${p.id}','enabled')">${p.enabled ? "Désactiver" : "Activer"}</button>
      <button class="btn ghost small" onclick="admTogglePartner('${p.id}','demoMode')">${p.demoMode ? "Désactiver la démo" : "Mode démo"}</button>
      <button class="btn primary small" onclick="admSync('${p.id}')">↻ Sync</button>
      <a class="btn ghost small" href="/skypointy/postbacks.html?p=${p.id}" target="_blank" rel="noopener">URLs postback</a>
 </div>
    <div class="btn-row" style="margin-top:.5rem;flex-wrap:wrap">
      <input class="search" id="adm-ow-${p.id}" placeholder="URL offerwall (https://…)" value="${esc(p.offerwallUrl || "")}" style="flex:1;min-width:200px">
      <button class="btn ghost small" onclick="admSetOfferwall('${p.id}')">Enregistrer l'URL</button>
 </div>
    <div class="btn-row" style="margin-top:.4rem;flex-wrap:wrap">
      <input class="search" id="adm-pl-${p.id}" placeholder="Placement ID (Survey Wall TheoremReach)" value="${esc(p.placementId || "")}" style="flex:1;min-width:200px">
      <button class="btn ghost small" onclick="admSetPlacement('${p.id}')">Enregistrer le placement</button>
 </div></div>`).join("") || '<div class="empty">Aucun partenaire</div>') + ctrBlock;
}
window.admSetOfferwall = async (id) => {
  const v = (document.getElementById("adm-ow-" + id) || {}).value || "";
  const r = await api("/api/skypointy/admin/partners/" + id, { method: "PUT", body: JSON.stringify({ offerwallUrl: v }) });
  toast(r.success ? "URL offerwall enregistrée" : r.message || "Erreur", r.success ? "ok" : "err");
  admPartners($("adm-body"));
};
window.admSetPlacement = async (id) => {
  const v = (document.getElementById("adm-pl-" + id) || {}).value || "";
  const r = await api("/api/skypointy/admin/partners/" + id, { method: "PUT", body: JSON.stringify({ placementId: v }) });
  toast(r.success ? "Placement ID enregistré" : r.message || "Erreur", r.success ? "ok" : "err");
  admPartners($("adm-body"));
};
window.admTogglePartner = async (id, field) => {
  const p = STATE.partners.find((x) => x.id === id) || {};
  const r = await api("/api/skypointy/admin/partners/" + id, { method: "PUT", body: JSON.stringify({ [field]: field === "enabled" ? !p.enabled : !p.demoMode }) });
  toast(r.success ? "Partenaire mis à jour" : r.message || "Erreur", r.success ? "ok" : "err");
  admPartners($("adm-body"));
};

// Taux de conversion du prix des récompenses (points par dollar) — exposé par /me.
const REWARD_RATE = () => Number((STATE.me && STATE.me.config && STATE.me.config.rewardPointsRate) || 130);
const RP_IDS = {
  new: { mode: "adm-r-mode", cents: "adm-r-val", pts: "adm-r-points", prev: "adm-r-preview" },
  edit: { mode: "adm-re-mode", cents: "adm-re-val", pts: "adm-re-points", prev: "adm-re-preview" },
};
// Bascule « prix en centimes » ⇄ « prix en points » (les deux champs coexistent,
// seul celui du mode courant est visible — l'autre valeur reste calculée).
window.admRewardMode = (which) => {
  const ids = RP_IDS[which]; if (!ids || !$(ids.mode)) return;
  const ptsMode = $(ids.mode).value === "points";
  $(ids.cents).style.display = ptsMode ? "none" : "";
  $(ids.pts).style.display = ptsMode ? "" : "none";
  admRewardPreview(which);
};
window.admRewardPreview = (which) => {
  const ids = RP_IDS[which]; if (!ids || !$(ids.mode)) return;
  const rate = REWARD_RATE();
  const out = $(ids.prev);
  if ($(ids.mode).value === "points") {
    const pts = Number($(ids.pts).value);
    out.textContent = pts > 0
      ? `Prix exact : ${fmtPts(pts)} points — valeur d'achat ≈ ${fmtCents(Math.max(1, Math.round((pts / rate) * 100)))} (taux ${rate} pts / 1 $)`
      : `Le nombre de points saisi sera utilisé tel quel (aucun recalcul).`;
  } else {
    const c = Number($(ids.cents).value);
    out.textContent = c > 0
      ? `≈ ${fmtPts(Math.floor(c * rate) / 100)} points (taux ${rate} pts / 1 $)`
      : `Taux actuel : ${rate} points virtuels par dollar de récompense.`;
  }
};
window.admRewardFill = () => {
  const sel = $("adm-re-id"); if (!sel) return;
  const x = (window._admRewards || []).find((r2) => r2.id === sel.value);
  if (!x) return;
  $("adm-re-val").value = Math.round(Number(x.valueCents) || 0);
  $("adm-re-points").value = Number(x.pointsNeeded) || 0;
  admRewardPreview("edit");
};

async function admRewards(body) {
  body.innerHTML = '<div class="empty"><div class="ic"></div>Chargement</div>';
  // Sans ce garde-fou, une coupure réseau ou un redémarrage serveur laissait
  // l'onglet bloqué sur « Chargement » indéfiniment.
  let r;
  try {
    r = await api("/api/skypointy/admin/rewards");
  } catch (e) {
    r = { success: false, message: "Serveur injoignable" };
  }
  if (!r || r.success === false) {
    body.innerHTML = `<div class="empty"><div class="ic"></div><b>Impossible de charger les récompenses</b><div class="muted">${esc((r && r.message) || "Erreur inconnue")}</div><div class="btn-row" style="justify-content:center;margin-top:.6rem"><button class="btn ghost small" onclick="route()">Réessayer</button></div></div>`;
    return;
  }
  const rewards = r.rewards || [];
  window._admRewards = rewards;
  const first = rewards[0];
  body.innerHTML = `
    <div class="card"><h3>Nouvelle récompense</h3>
      <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:.5rem;margin-bottom:.5rem">
        <input class="search" id="adm-r-name" placeholder="Nom">
        <input class="search" id="adm-r-icon" placeholder="Icône (optionnel)" style="max-width:90px">
        <select class="search" id="adm-r-mode" onchange="admRewardMode('new')" aria-label="Unité du prix">
          <option value="cents">Prix en centimes (100 = 1 $)</option>
          <option value="points">Points requis (prix exact)</option>
        </select>
        <input class="search" id="adm-r-val" type="number" min="1" step="1" placeholder="Centimes (100 = 1 $)" oninput="admRewardPreview('new')">
        <input class="search" id="adm-r-points" type="number" min="0.01" step="0.01" placeholder="Points exigés" style="display:none" oninput="admRewardPreview('new')">
 </div>
      <div id="adm-r-preview" class="muted" style="font-size:.72rem;margin-bottom:.4rem"></div>
      <input class="search" id="adm-r-desc" placeholder="Description" style="margin-bottom:.6rem">
      <button class="btn green small" id="adm-r-create" onclick="admCreateReward()">Créer</button>
 </div>
    ${rewards.length ? `<div class="card"><h3>Modifier le prix d'une récompense</h3>
      <div class="btn-row">
        <select class="search" id="adm-re-id" style="max-width:260px" onchange="admRewardFill()">
          ${rewards.map((x) => `<option value="${esc(x.id)}">${esc(x.name)} — ${fmtPts(x.pointsNeeded)} pts</option>`).join("")}
        </select>
        <select class="search" id="adm-re-mode" onchange="admRewardMode('edit')" aria-label="Unité du prix">
          <option value="cents">En centimes</option>
          <option value="points">En points</option>
        </select>
        <input class="search" id="adm-re-val" type="number" min="1" step="1" placeholder="Centimes" style="max-width:130px" value="${first ? Math.round(Number(first.valueCents) || 0) : ""}" oninput="admRewardPreview('edit')">
        <input class="search" id="adm-re-points" type="number" min="0.01" step="0.01" placeholder="Points" style="display:none;max-width:130px" value="${first ? Number(first.pointsNeeded) || 0 : ""}" oninput="admRewardPreview('edit')">
        <button class="btn primary small" id="adm-re-save" onclick="admEditReward()">Enregistrer le prix</button>
      </div>
      <div id="adm-re-preview" class="muted" style="font-size:.72rem;margin-top:.35rem"></div>
    </div>` : ""}
    ${rewards.map((x) => `<div class="tx">
      <div class="body"><div class="reason">${esc(x.icon || "🎁")} ${esc(x.name)} <span class="chip ${x.status === "active" ? "green" : "gray"}">${esc(x.status)}</span>${x.pointsPinned ? ' <span class="chip blue" title="Prix saisi en points : il ne bouge pas avec le taux">prix en points</span>' : ""}</div>
      <div class="meta">${fmtPts(x.pointsNeeded)} pts · valeur ${fmtCents(x.valueCents)}</div></div>
      <div class="btn-row"><button class="btn ghost small" onclick="admToggleReward('${x.id}')">${x.status === "active" ? "Désactiver" : "Activer"}</button>
      <button class="btn red small" onclick="admDeleteReward('${x.id}')">Supprimer</button></div></div>`).join("") || '<div class="empty">Aucune récompense</div>'}`;
  admRewardPreview("new");
  if (rewards.length) admRewardPreview("edit");
}
window.admCreateReward = async () => {
  const mode = $("adm-r-mode").value;
  const payload = { name: $("adm-r-name").value, icon: $("adm-r-icon").value || "🎁", description: $("adm-r-desc").value };
  if (mode === "points") payload.pointsNeeded = $("adm-r-points").value;
  else payload.valueCents = $("adm-r-val").value;
  const r = await api("/api/skypointy/admin/rewards", { method: "POST", body: JSON.stringify(payload) });
  toast(r.success ? "Récompense créée — " + fmtPts(r.reward.pointsNeeded) + " pts" : r.message || "Erreur", r.success ? "ok" : "err");
  if (r.success) admRewards($("adm-body"));
};
window.admEditReward = async () => {
  const id = $("adm-re-id") && $("adm-re-id").value;
  if (!id) return toast("Choisissez une récompense", "err");
  const mode = $("adm-re-mode").value;
  const payload = mode === "points" ? { pointsNeeded: $("adm-re-points").value } : { valueCents: $("adm-re-val").value };
  const r = await api("/api/skypointy/admin/rewards/" + id, { method: "PUT", body: JSON.stringify(payload) });
  toast(r.success ? "Prix mis à jour — " + fmtPts(r.reward.pointsNeeded) + " pts" : r.message || "Erreur", r.success ? "ok" : "err");
  if (r.success) admRewards($("adm-body"));
};
window.admToggleReward = async (id) => {
  const list = (await api("/api/skypointy/admin/rewards")).rewards || [];
  const x = list.find((r) => r.id === id);
  const r = await api("/api/skypointy/admin/rewards/" + id, { method: "PUT", body: JSON.stringify({ status: x.status === "active" ? "disabled" : "active" }) });
  toast(r.success ? "Mise à jour" : "Erreur", r.success ? "ok" : "err");
  admRewards($("adm-body"));
};
window.admDeleteReward = async (id) => {
  const ok = await confirmBox("Supprimer cette récompense ?", "Action définitive.");
  if (!ok) return;
  const r = await api("/api/skypointy/admin/rewards/" + id, { method: "DELETE" });
  toast(r.success ? "Supprimée" : "Erreur", r.success ? "ok" : "err");
  admRewards($("adm-body"));
};

async function admRequests(body) {
  body.innerHTML = '<div class="empty"><div class="ic"></div>Chargement</div>';
  const r = await api("/api/skypointy/admin/reward-requests");
  const sts = [["pending", "En attente"], ["processing", "En traitement"], ["sent", "Envoyée"], ["completed", "Terminée"], ["refused", "Refusée"], ["cancelled", "Annulée"]];
  body.innerHTML = (r.requests || []).map((x) => `<div class="tx">
    <div class="body"><div class="reason">${esc(x.rewardIcon)} ${esc(x.rewardName)} <span class="chip ${x.status === "pending" ? "gold" : x.status === "completed" ? "green" : "gray"}">${esc(x.status)}</span></div>
    <div class="meta">${fmtPts(x.pointsCost)} pts · ${esc(x.userId)} · ${new Date(x.createdAt).toLocaleString("fr-FR")}</div></div>
    <div class="btn-row">${sts.filter(([k]) => k !== x.status).map(([k, l]) => `<button class="btn small ${k === "refused" || k === "cancelled" ? "red" : "ghost"}" onclick="admSetReq('${x.id}','${k}')">${l}</button>`).join("")}</div></div>`).join("") || '<div class="empty"><div class="ic"></div>Aucune demande</div>';
}
window.admSetReq = async (id, status) => {
  const ok = await confirmBox("Changer le statut ?", (status === "refused" || status === "cancelled") ? "Les points seront remboursés à l'utilisateur." : "Mettre à jour la demande.");
  if (!ok) return;
  const r = await api("/api/skypointy/admin/reward-requests/" + id + "/status", { method: "PUT", body: JSON.stringify({ status }) });
  toast(r.success ? "Statut : " + status : r.message || "Erreur", r.success ? "ok" : "err");
  admRequests($("adm-body"));
};

async function admTransactions(body) {
  body.innerHTML = `<div class="filter-row">
    <input class="search" id="adm-tq" placeholder="Rechercher (utilisateur, raison, tx_id)…" oninput="window._admTq=this.value;clearTimeout(window._admTt);window._admTt=setTimeout(()=>admTransactions($('adm-body')),400)">
    <select class="search" id="adm-ttype" style="max-width:150px" onchange="window._admTtype=this.value;admTransactions($('adm-body'))"><option value="">Tous types</option><option value="purchased">Achetés</option><option value="virtual">Virtuels</option></select>
    <select class="search" id="adm-tpartner" style="max-width:170px" onchange="window._admTpartner=this.value;admTransactions($('adm-body'))"><option value="">Tous partenaires</option><option value="theoremreach">TheoremReach</option><option value="skypointy">Skypointy</option></select>
 </div><div class="empty"><div class="ic"></div>Chargement</div>`;
  const q = window._admTq || "";
  const r = await api("/api/skypointy/admin/transactions?q=" + encodeURIComponent(q) + (window._admTtype ? "&type=" + window._admTtype : "") + (window._admTpartner ? "&partner=" + window._admTpartner : ""));
  body.innerHTML = (body.innerHTML.split('<div class="empty">')[0] || "") + (r.transactions || []).map(txRow).join("") || '<div class="empty">Aucune transaction</div>';
}

// ═══════════════ Admin : CPX Research (Statistics API) ═══════════════
// Le serveur interroge l'API publisher CPX (clé jamais exposée) et renvoie des
// montants en centimes entiers. Cet écran rapproche le revenu réel des points
// versés, montre les complétions/screen outs et vérifie un trans_id en un clic.
const CPX_GROUPS = [["day", "Jour"], ["week", "Semaine"], ["month", "Mois"]];
function cpxState() {
  if (!window._cpx) {
    const today = new Date().toISOString().slice(0, 10);
    const start = new Date(Date.now() - 29 * 864e5).toISOString().slice(0, 10);
    window._cpx = { start, end: today, groupBy: "day", country: "", appId: "", preset: 30, checkResult: null };
  }
  return window._cpx;
}
function cpxQuery(st) {
  const q = new URLSearchParams({ start: st.start, end: st.end, group_by: st.groupBy });
  if (st.country) q.set("country_code", st.country);
  if (st.appId) q.set("app_id", st.appId);
  return q.toString();
}

async function admCpx(body) {
  const st = cpxState();
  body.innerHTML = `<div class="filter-row">
      ${[[7, "7 j"], [30, "30 j"], [90, "90 j"]].map(([n, l]) => `<button class="filter-btn ${st.preset === n ? "active" : ""}" onclick="admCpxPreset(${n})">${l}</button>`).join("")}
      <button class="filter-btn ${st.preset === "month" ? "active" : ""}" onclick="admCpxPreset('month')">Mois en cours</button>
      <input class="search" id="cpx-start" type="date" value="${esc(st.start)}" style="max-width:150px" aria-label="Début">
      <input class="search" id="cpx-end" type="date" value="${esc(st.end)}" style="max-width:150px" aria-label="Fin">
      <select class="search" id="cpx-group" style="max-width:130px" aria-label="Regroupement">
        ${CPX_GROUPS.map(([k, l]) => `<option value="${k}" ${st.groupBy === k ? "selected" : ""}>${l}</option>`).join("")}
      </select>
      <input class="search" id="cpx-country" value="${esc(st.country)}" placeholder="Pays (FR)" maxlength="2" style="max-width:100px" aria-label="Pays">
      <input class="search" id="cpx-app" value="${esc(st.appId)}" placeholder="App ID" maxlength="20" style="max-width:110px" aria-label="App ID">
      <button class="btn primary small" onclick="admCpxLoad()">Actualiser</button>
    </div>
    <div id="cpx-body"><div class="empty"><div class="ic"></div>Chargement des statistiques CPX</div></div>`;
  const box = $("cpx-body");
  const q = cpxQuery(st);
  const [s, c, o] = await Promise.all([
    api("/api/skypointy/admin/cpx/stats?" + q).catch(() => null),
    api("/api/skypointy/admin/cpx/completes?" + q + "&limit=100").catch(() => null),
    api("/api/skypointy/admin/cpx/outs?" + q + "&limit=40").catch(() => null),
  ]);
  if (!box || !box.isConnected) return;
  if (!s || !s.success) {
    const missing = s && s.code === "missing_key";
    box.innerHTML = `<div class="card"><h3>${missing ? "Clé Statistics API à configurer" : "Statistiques CPX indisponibles"}</h3>
      <div class="muted" style="line-height:1.6">${esc((s && s.message) || "Le serveur n'a pas répondu.")}</div>
      ${missing ? `<div class="muted" style="margin-top:.6rem;line-height:1.7">1. Ouvre <code>.env</code> à la racine du projet.<br>2. Ajoute <code>CPX_STATS_API_KEY=ta_clé</code> (panel CPX → Statistics API).<br>3. Redémarre le serveur : la clé reste côté serveur, jamais dans le navigateur.</div>` : ""}
      <div class="btn-row" style="margin-top:.7rem"><button class="btn ghost small" onclick="admCpx($('adm-body'))">Réessayer</button></div>
    </div>`;
    return;
  }
  const t = s.totals || {};
  const loc = s.local || {};
  const kpi = (v, l, cls, tip) => `<div class="stat"${tip ? ` title="${esc(tip)}"` : ""}><div class="v ${cls || ""}">${v}</div><div class="l">${esc(l)}</div></div>`;
  // 100 points virtuels = 1 $ : 1 point = 1 centime. Marge (centimes) = revenu − points versés.
  const marginCents = (t.revenueTotalCents || 0) - Math.round(loc.points || 0);
  const margin = marginCents / 100;
  const completes = (c && c.success && c.rows) || [];
  const outs = (o && o.success && o.rows) || [];
  const cSum = (c && c.success && c.summary) || {};
  box.innerHTML = `
    <div class="stat-row">
      ${kpi(fmtCents(t.revenueTotalCents), "Revenu CPX")}
      ${kpi(fmtPts(t.completes), "Complétions")}
      ${kpi(fmtPts(t.conversionRate) + " %", "Taux de conversion", "", "Complétions ÷ clics : part des clics qui aboutissent à un sondage terminé")}
      ${kpi(fmtPts(t.outs), "Screen outs")}
      ${kpi(fmtPts(t.clicks), "Clics")}
      ${kpi(fmtPts(t.activeUsers), "Utilisateurs actifs")}
      ${kpi(fmtCents(t.ecpcCents), "Revenu / clic")}
      ${kpi(fmtCents(t.ecpuCents), "Revenu / utilisateur")}
    </div>
    <div class="muted" style="font-size:.7rem;margin:-.2rem 0 .7rem;line-height:1.55">
      <b>Taux de conversion</b> = complétions ÷ clics (${fmtPts(t.completes)} ÷ ${fmtPts(t.clicks)} = ${fmtPts(t.conversionRate)} %) : la part des clics sur un mur CPX qui aboutissent à un sondage terminé. Un clic peut aussi finir en screen out (${fmtPts(t.outs)}) ; les annulations CPX (${fmtPts(t.reversedCompletes)}) sont des complétions retirées après coup pour fraude.
    </div>
    <div class="card"><h3>Rapprochement — revenu CPX vs points versés</h3>
      <div class="cpx-note">
        <span class="chip blue">${s.publisherId ? "Publisher #" + esc(s.publisherId) : "Publisher CPX"}</span>
        <span class="chip">${esc((s.filters || {}).groupBy === "week" ? "Par semaine" : (s.filters || {}).groupBy === "month" ? "Par mois" : "Par jour")}</span>
        <span class="chip gray">${esc(st.start)} → ${esc(st.end)}</span>
        ${s.cached ? '<span class="chip gray">cache 2 min</span>' : ""}
      </div>
      <div class="adm-scroll" style="margin-top:.55rem"><table class="adm-table">
        <thead><tr><th>Indicateur</th><th class="num">Valeur</th><th>Détail</th></tr></thead>
        <tbody>
          <tr><td>Revenu CPX (publisher)</td><td class="num adm-key">${fmtCents(t.revenueTotalCents)}</td><td class="sub">complétions ${fmtCents(t.revenueCompletesCents)} · outs ${fmtCents(t.revenueOutsCents)} · notes ${fmtCents(t.revenueRatingsCents)}</td></tr>
          <tr><td>Points virtuels versés</td><td class="num">${fmtPts(loc.points)} pts</td><td class="sub">${fmtPts(loc.transactions)} transaction(s) · ${fmtPts(loc.members)} membre(s)</td></tr>
          <tr><td>Annulations CPX</td><td class="num">−${fmtPts(loc.reversedPoints)} pts</td><td class="sub">${fmtPts(loc.reversals)} remboursement(s) sur la période</td></tr>
          <tr><td>Marge estimée</td><td class="num ${margin >= 0 ? "adm-key" : ""}">${fmtCents(Math.round(margin * 100))}</td><td class="sub">revenu − part versée aux membres</td></tr>
          <tr><td>Complétions sans crédit local</td><td class="num">${fmtPts(cSum.unmatched)}</td><td class="sub">${fmtPts(cSum.credited)} créditée(s) sur ${fmtPts(c && c.total)} · postback en attente ou trans_id absent</td></tr>
        </tbody>
      </table></div>
      <div class="muted" style="font-size:.7rem;margin-top:.5rem">La marge est une estimation : 45 % du revenu part au membre (taux configurable), le reste reste chez Skypointy.</div>
    </div>
    <div class="card"><h3>Revenu par ${esc(CPX_GROUPS.find((g) => g[0] === st.groupBy) ? CPX_GROUPS.find((g) => g[0] === st.groupBy)[1].toLowerCase() : "jour")}</h3>
      ${(s.series || []).length ? '<canvas id="cpx-chart" height="190" style="width:100%"></canvas>' : '<div class="empty" style="padding:1.2rem">Aucune donnée sur la période</div>'}
    </div>
    <div class="grid c2" style="grid-template-columns:repeat(auto-fit,minmax(320px,1fr));align-items:start">
      <div class="card"><h3>Ventes par pays</h3>
        ${(s.countries || []).length ? `<div class="adm-scroll"><table class="adm-table compact"><thead><tr><th>Pays</th><th class="num">Complétions</th><th class="num">Ventes</th><th class="num">Payout local</th></tr></thead><tbody>
          ${s.countries.map((x) => `<tr><td><b>${esc(x.countryCode)}</b></td><td class="num">${fmtPts(x.completes)}</td><td class="num adm-key">${fmtCents(x.revenueCents)}</td><td class="num sub">${fmtPts(x.userLocal)}</td></tr>`).join("")}
        </tbody></table></div>` : `<div class="muted">${esc(s.countriesError || "Aucune vente sur la période")}</div>`}
        <div class="muted" style="font-size:.7rem;margin-top:.45rem">Le payout local est la valeur versée à l'utilisateur CPX dans sa devise, pas notre revenu.</div>
      </div>
      <div class="card"><h3>Screen outs (${fmtPts(o && o.total)})</h3>
        ${(o && o.byNotice || []).length ? `<div class="cpx-note" style="margin-bottom:.45rem">${o.byNotice.map((x) => `<span class="chip">${esc(x.notice)} · ${fmtPts(x.count)}</span>`).join("")}</div>` : ""}
        ${outs.length ? `<div class="adm-scroll"><table class="adm-table compact"><thead><tr><th>Quand</th><th>Membre</th><th>Motif</th><th class="num">Durée</th></tr></thead><tbody>
          ${outs.slice(0, 12).map((x) => `<tr><td class="sub">${esc(String(x.at || "").slice(5, 16))}</td><td>${esc((x.member || {}).name || x.extUserId || "—")}</td><td><span class="chip gray">${esc(x.notice || "inconnu")}</span></td><td class="num">${fmtPts(x.durationSec)} s</td></tr>`).join("")}
        </tbody></table></div>${outs.length > 12 ? `<div class="muted" style="font-size:.68rem;margin-top:.3rem">… et ${fmtPts((o && o.total || 0) - 12)} autre(s) sur la période.</div>` : ""}` : '<div class="muted">Aucun screen out sur la période</div>'}
        <div class="muted" style="font-size:.7rem;margin-top:.45rem">${fmtPts(o && o.uniqueUsers)} utilisateur(s) concerné(s) · motif <b>client_term</b> = abandon du sondage.</div>
      </div>
    </div>
    ${modeStatsHtml(s.modes, "Modes — normal vs contributeur (période)")}
    <div class="card"><h3>Complétions CPX (${fmtPts(c && c.total)})</h3>
      ${completes.length ? `<div class="adm-scroll"><table class="adm-table"><thead><tr><th>Quand</th><th>Membre</th><th>Pays</th><th class="num">Revenu</th><th>Trans ID</th><th>Statut CPX</th><th>Notre crédit</th><th></th></tr></thead><tbody>
        ${completes.map((x) => `<tr>
          <td class="sub">${esc(String(x.at || "").slice(0, 16))}</td>
          <td>${esc((x.member || {}).name || "—")}<div class="sub mono">${esc(x.extUserId || "")}</div></td>
          <td>${esc(x.countryCode || "??")}</td>
          <td class="num adm-key">${fmtCents(x.revenueCents)}</td>
          <td class="mono">${esc(x.transId || "—")}</td>
          <td><span class="chip ${x.paid === "yes" ? "green" : "gold"}">${esc(x.paid === "yes" ? "payé" : x.status || "pending")}</span></td>
          <td>${x.local ? `<span class="chip green">+${fmtPts(x.local.points)} pts</span>` : '<span class="chip gold">non créditée</span>'}</td>
          <td><button class="btn ghost small" onclick="admCpxCheck('${esc(x.transId || "")}')">Vérifier</button></td>
        </tr>`).join("")}
      </tbody></table></div>` : '<div class="empty" style="padding:1.1rem">Aucune complétion CPX sur la période</div>'}
      ${c && c.truncated ? `<div class="muted" style="font-size:.7rem;margin-top:.4rem">Affichage des ${fmtPts(c.shown)} plus récentes sur ${fmtPts(c.total)}.</div>` : ""}
    </div>
    <div class="card"><h3>Vérifier une transaction CPX</h3>
      <div class="muted" style="margin-bottom:.5rem">Compare la transaction dans le panel CPX avec notre ledger (postback reçu ou non).</div>
      <div class="btn-row">
        <input class="search" id="cpx-check-id" placeholder="trans_id (ex. 1001255994442)" style="flex:1;min-width:200px;max-width:320px">
        <button class="btn primary small" onclick="admCpxCheck()">Vérifier</button>
      </div>
      <div id="cpx-check-out" style="margin-top:.6rem"></div>
    </div>`;
  if ((s.series || []).length) drawCpxChart($("cpx-chart"), s.series);
}

window.admCpxPreset = (n) => {
  const st = cpxState();
  const today = new Date();
  st.end = today.toISOString().slice(0, 10);
  if (n === "month") {
    st.start = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), 1)).toISOString().slice(0, 10);
    st.preset = "month";
  } else {
    st.start = new Date(Date.now() - (Number(n) - 1) * 864e5).toISOString().slice(0, 10);
    st.preset = Number(n);
  }
  admCpx($("adm-body"));
};
window.admCpxLoad = () => {
  const st = cpxState();
  const start = ($("cpx-start") && $("cpx-start").value) || st.start;
  const end = ($("cpx-end") && $("cpx-end").value) || st.end;
  if (start > end) return toast("La date de début doit précéder la fin", "err");
  st.start = start;
  st.end = end;
  st.groupBy = ($("cpx-group") && $("cpx-group").value) || "day";
  st.country = (($("cpx-country") && $("cpx-country").value) || "").trim().toUpperCase();
  st.appId = (($("cpx-app") && $("cpx-app").value) || "").trim();
  st.preset = null;
  admCpx($("adm-body"));
};
window.admCpxCheck = async (id) => {
  const input = $("cpx-check-id");
  const value = String(id || (input && input.value) || "").trim();
  const out = $("cpx-check-out");
  if (!value) return toast("Indique un trans_id CPX", "err");
  if (!out) return;
  if (input) input.value = value;
  out.innerHTML = '<div class="muted">Vérification auprès de CPX…</div>';
  const r = await api("/api/skypointy/admin/cpx/check?transaction_id=" + encodeURIComponent(value)).catch(() => null);
  if (!out.isConnected) return;
  if (!r || !r.success) { out.innerHTML = `<div class="chip red">${esc((r && r.message) || "Vérification impossible")}</div>`; return; }
  const cpx = r.cpx || {};
  const t = (cpx.data && cpx.data.transaction) || null;
  out.innerHTML = `
    <div class="cpx-note" style="margin-bottom:.45rem">
      <span class="chip ${cpx.ok ? "green" : "red"}">CPX : ${cpx.ok ? "transaction trouvée" : "introuvable"}</span>
      <span class="chip ${r.local && r.local.ok ? "green" : "gold"}">${r.local && r.local.ok ? "Créditée chez nous" : "Aucun crédit local"}</span>
      ${r.match ? '<span class="chip blue">Rapprochement OK</span>' : ""}
      <span class="chip gray mono">${esc(r.transactionId)}</span>
    </div>
    ${t ? `<div class="adm-scroll"><table class="adm-table"><thead><tr><th>Type</th><th class="num">Revenu US</th><th class="num">Revenu user</th><th>Utilisateur externe</th><th>App</th></tr></thead><tbody><tr><td><b>${esc(t.type || "—")}</b></td><td class="num adm-key">${esc(t.revenue_us || "—")}</td><td class="num">${esc(t.revenue_user || "—")}</td><td class="mono">${esc(t.external_user_id || "—")}</td><td>${esc(t.app_id || "—")}</td></tr></tbody></table></div>` : `<div class="muted">${esc(cpx.error || "CPX ne connaît pas cet identifiant")}</div>`}
    ${r.local && r.local.ok ? `<div class="muted" style="margin-top:.4rem">Notre ledger : ${fmtPts(r.local.points)} pts · ${esc(r.local.reason || r.local.source)} · ${new Date(r.local.at).toLocaleString("fr-FR")}</div>` : '<div class="muted" style="margin-top:.4rem">Aucun postback n\'a crédité cette transaction : vérifie l\'URL de postback CPX et les logs.</div>'}
    <details><summary class="muted" style="cursor:pointer;font-size:.7rem;margin-top:.45rem">Réponse brute CPX / ledger</summary><pre class="log-json">${esc(JSON.stringify(r, null, 2))}</pre></details>`;
};

// Graphique en barres : revenu CPX par jour/semaine/mois (canvas natif).
function drawCpxChart(canvas, series) {
  if (!canvas || !series || !series.length) return;
  const dpr = window.devicePixelRatio || 1;
  const w = canvas.clientWidth || 640, h = 190;
  canvas.width = Math.round(w * dpr);
  canvas.height = Math.round(h * dpr);
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, w, h);
  const padL = 48, padB = 24, padT = 12;
  const max = Math.max(1, ...series.map((d) => Number(d.revenueTotalCents) || 0));
  const cw = (w - padL) / series.length;
  const bw = Math.max(2, cw * 0.6);
  const grad = ctx.createLinearGradient(0, padT, 0, h - padB);
  grad.addColorStop(0, "rgba(124,140,255,.95)");
  grad.addColorStop(1, "rgba(56,214,208,.35)");
  ctx.strokeStyle = "rgba(148,163,184,.18)";
  ctx.fillStyle = "#94a3b8";
  ctx.font = "9px sans-serif";
  for (let i = 0; i <= 2; i++) {
    const y = h - padB - ((h - padT - padB) * i) / 2;
    ctx.beginPath();
    ctx.moveTo(padL, y);
    ctx.lineTo(w, y);
    ctx.stroke();
    ctx.textAlign = "right";
    ctx.fillText("$" + ((max * i) / 2 / 100).toFixed(2), padL - 5, y + 3);
  }
  series.forEach((d, i) => {
    const v = Number(d.revenueTotalCents) || 0;
    const bh = (v / max) * (h - padT - padB);
    if (bh <= 0) return;
    ctx.fillStyle = grad;
    ctx.fillRect(padL + i * cw + (cw - bw) / 2, h - padB - bh, bw, bh);
  });
  ctx.fillStyle = "#94a3b8";
  ctx.textAlign = "center";
  const step = Math.max(1, Math.ceil(series.length / 8));
  series.forEach((d, i) => {
    if (i % step) return;
    ctx.fillText(String(d.date || "").slice(5), padL + i * cw + cw / 2, h - 7);
  });
}

// ═══════════════ Admin : journal d'activité complet ═══════════════
// Une seule timeline filtrable : webhooks partenaires (paramètres bruts),
// sécurité, sessions de sondage, contributeurs et écritures du ledger. Chaque
// ligne peut être dépliée pour voir le JSON complet ; export CSV des filtres.
const LOG_KINDS = [["all", "Tout"], ["webhook", "Webhooks"], ["tx", "Ledger"], ["run", "Sondages"], ["admin", "Admin"], ["security", "Sécurité"], ["ctr", "Contributeurs"]];
function logState() {
  if (!window._log) {
    window._log = { kind: "all", partner: "all", q: "", from: "", to: "", noise: false, limit: 200 };
  }
  return window._log;
}
function logQuery(st) {
  const q = new URLSearchParams({ kind: st.kind, partner: st.partner, limit: st.limit });
  if (st.q) q.set("q", st.q);
  if (st.from) q.set("from", st.from);
  if (st.to) q.set("to", st.to);
  if (st.noise) q.set("noise", "1");
  return q.toString();
}

async function admJournal(body) {
  const st = logState();
  body.innerHTML = `<div class="filter-row">
      ${LOG_KINDS.map(([k, l]) => `<button class="filter-btn ${st.kind === k ? "active" : ""}" onclick="admLogKind('${k}')">${l}</button>`).join("")}
    </div>
    <div class="filter-row">
      <input class="search" id="log-q" placeholder="Rechercher (membre, trans_id, décision, IP…)" value="${esc(st.q)}" oninput="admLogSearch(this.value)" style="flex:1;min-width:200px">
      <select class="search" id="log-partner" style="max-width:160px" onchange="admLogPartner(this.value)" aria-label="Partenaire">
        <option value="all">Tous partenaires</option>
        ${["cpx", "theoremreach", "wannads", "rapidoreach", "skypointy"].map((p) => `<option value="${p}" ${st.partner === p ? "selected" : ""}>${p}</option>`).join("")}
      </select>
      <input class="search" type="date" id="log-from" value="${esc(st.from)}" style="max-width:150px" onchange="admLogDate()" aria-label="Depuis">
      <input class="search" type="date" id="log-to" value="${esc(st.to)}" style="max-width:150px" onchange="admLogDate()" aria-label="Jusqu'au">
      <label class="muted" style="display:flex;align-items:center;gap:.35rem;font-size:.72rem"><input type="checkbox" ${st.noise ? "checked" : ""} onchange="admLogNoise(this.checked)"> Bruit IP</label>
      <button class="btn ghost small" onclick="admLogExport()">⬇ CSV</button>
    </div>
    <div id="log-body"><div class="empty"><div class="ic"></div>Chargement du journal</div></div>`;
  loadLogs();
}

async function loadLogs() {
  const st = logState();
  const box = $("log-body");
  if (!box) return;
  box.innerHTML = '<div class="empty"><div class="ic"></div>Chargement du journal</div>';
  const r = await api("/api/skypointy/admin/logs?" + logQuery(st)).catch(() => null);
  if (!box.isConnected) return;
  if (!r || !r.success) {
    box.innerHTML = `<div class="card"><h3>Journal indisponible</h3><div class="muted">${esc((r && r.message) || "Le serveur n'a pas répondu.")}</div><div class="btn-row" style="margin-top:.6rem"><button class="btn ghost small" onclick="loadLogs()">Réessayer</button></div></div>`;
    return;
  }
  const counts = r.counts || {};
  const decisions = Object.entries(r.decisions || {}).sort((a, b) => b[1] - a[1]).slice(0, 8);
  const entries = r.entries || [];
  box.innerHTML = `
    <div class="card">
      <div class="cpx-note" style="margin-bottom:.35rem">
        <span class="chip blue">${fmtPts(r.total)} entrée(s)</span>
        ${Object.entries(counts).map(([k, n]) => `<span class="chip">${esc((LOG_KINDS.find((x) => x[0] === k) || [k, k])[1])} · ${fmtPts(n)}</span>`).join("")}
        ${decisions.map(([d, n]) => `<span class="chip ${d === "credited" ? "green" : /dup|no_op/.test(d) ? "gold" : "gray"}">${esc(d)} · ${fmtPts(n)}</span>`).join("")}
      </div>
      ${entries.length ? entries.map(logRow).join("") : '<div class="empty" style="padding:1.3rem"><div class="ic"></div>Aucune entrée pour ces filtres</div>'}
      ${r.total > entries.length ? `<div class="btn-row" style="margin-top:.7rem"><button class="btn ghost small" onclick="admLogMore()">Charger ${Math.min(200, r.total - entries.length)} de plus</button><span class="muted" style="font-size:.7rem">${fmtPts(entries.length)} / ${fmtPts(r.total)}</span></div>` : ""}
    </div>`;
}

function logRow(e) {
  const when = e.ts ? new Date(e.ts).toLocaleString("fr-FR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }) : "—";
  const lvl = e.level || "info";
  return `<div class="log-row">
    <div class="log-ts">${esc(when)}</div>
    <div class="log-main">
      <div class="log-sum"><span class="log-dot ${esc(lvl)}"></span>${esc(e.summary || e.category || "")}</div>
      <div class="log-meta">
        ${e.partner ? `<span class="chip gray">${esc(e.partner)}</span>` : ""}
        ${e.decision ? `<span class="chip ${lvl === "ok" ? "green" : lvl === "err" ? "red" : lvl === "warn" ? "gold" : "blue"}">${esc(e.decision)}</span>` : ""}
        ${e.user ? `<span class="chip blue">${esc(e.userName || e.user)}</span>` : ""}
        ${e.ip ? `<span class="chip gray mono">${esc(e.ip)}</span>` : ""}
        ${e.amountCents != null ? `<span class="chip">${fmtCents(e.amountCents)}</span>` : ""}
        ${e.points != null ? `<span class="chip ${Number(e.points) >= 0 ? "green" : "red"}">${Number(e.points) > 0 ? "+" : ""}${fmtPts(e.points)} pts</span>` : ""}
      </div>
    </div>
    <details><summary>Détail</summary><pre class="log-json">${esc(JSON.stringify(e.detail, null, 2))}</pre></details>
  </div>`;
}

window.admLogKind = (k) => { const st = logState(); st.kind = k; st.limit = 200; admJournal($("adm-body")); };
window.admLogPartner = (p) => { const st = logState(); st.partner = p; st.limit = 200; loadLogs(); };
window.admLogDate = () => { const st = logState(); st.from = ($("log-from") || {}).value || ""; st.to = ($("log-to") || {}).value || ""; st.limit = 200; loadLogs(); };
window.admLogNoise = (on) => { const st = logState(); st.noise = !!on; st.limit = 200; loadLogs(); };
window.admLogSearch = (v) => { const st = logState(); st.q = v; st.limit = 200; clearTimeout(window._logT); window._logT = setTimeout(loadLogs, 350); };
window.admLogMore = () => { const st = logState(); st.limit += 200; loadLogs(); };
window.admLogExport = async () => {
  const st = logState();
  toast("Préparation du CSV…");
  let r;
  try { r = await fetch("/api/skypointy/admin/logs/export.csv?" + logQuery(st), { headers: { Authorization: "Bearer " + (T() || "") } }); } catch (e) { r = null; }
  if (!r || !r.ok) return toast("Export impossible" + (r ? " (" + r.status + ")" : ""), "err");
  const blob = await r.blob();
  const a = document.createElement("a");
  const url = URL.createObjectURL(blob);
  a.href = url;
  a.download = "journal-skypointy-" + new Date().toISOString().slice(0, 10) + ".csv";
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
  toast("Journal exporté (CSV)", "ok");
};

function admAdjust(body) {
  window._admUser = null;
  window._admSug = [];
  body.innerHTML = `<div class="card"><h3>Ajustement manuel de points</h3>
    <div class="muted" style="margin:.1rem 0 .55rem">Cherche la personne par ID, nom ou email : l'utilisateur est vérifié (côté serveur aussi) avant d'appliquer — plus d'ajustement sur un ID inexistant.</div>
    <div class="adm-picker">
      <input class="search" id="adm-a-user" placeholder="ID, nom ou email…" autocomplete="off" oninput="admSearchUser(this.value)" onfocus="admSearchUser(this.value)">
      <div class="adm-suggest" id="adm-a-results" style="display:none"></div>
    </div>
    <div class="adm-picked" id="adm-a-picked" style="display:none"></div>
    <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:.5rem;margin:.6rem 0">
      <select class="search" id="adm-a-type"><option value="virtual">Virtuels</option><option value="purchased">Achetés</option></select>
      <input class="search" id="adm-a-amount" type="number" step="0.01" placeholder="Montant (+/-)" title="Points à 2 décimales max (ex : 12,5)">
 </div>
    <input class="search" id="adm-a-reason" placeholder="Raison (obligatoire)" style="margin-bottom:.6rem">
    <button class="btn green small" onclick="admDoAdjust()">Appliquer</button>
 </div>`;
}

function admRenderPicked() {
  const box = $("adm-a-picked");
  if (!box) return;
  const u = window._admUser;
  if (!u) { box.style.display = "none"; box.innerHTML = ""; return; }
  box.style.display = "flex";
  box.innerHTML = `<span>👤 <b>${esc(u.name || "—")}</b></span>
    <span class="adm-picked-id">${esc(u.id)}</span>
    <span class="adm-picked-meta">${esc(u.email || "")}</span>
    <button class="btn ghost small" onclick="admClearUser()">Changer</button>`;
}
window.admSearchUser = (q) => {
  const box = $("adm-a-results");
  if (!box) return;
  q = String(q || "");
  // Toute modification du champ annule la sélection précédente.
  if (window._admUser && q !== window._admUser.id) { window._admUser = null; admRenderPicked(); }
  clearTimeout(window._admT);
  window._admT = setTimeout(async () => {
    const term = q.trim();
    if (term.length < 2) { box.style.display = "none"; box.innerHTML = ""; return; }
    const r = await api("/api/skypointy/admin/user-search?q=" + encodeURIComponent(term));
    if (!r.success) { box.style.display = "none"; return; }
    window._admSug = r.users || [];
    if (!window._admSug.length) {
      box.innerHTML = '<div class="adm-sug-empty">Aucun utilisateur trouvé — vérifie l\'ID</div>';
      box.style.display = "block";
      return;
    }
    box.innerHTML = window._admSug.map((u, i) => `<button class="adm-sug" onclick="admPickUser(${i})">
      <span class="adm-sug-name">${esc(u.name || "—")}</span>
      <span class="adm-sug-id">${esc(u.id)}</span>
      <span class="adm-sug-meta">${esc(u.email || "")} · ${fmtPts(u.virtual)} virtuels · ${fmtPts(u.purchased)} achetés</span>
    </button>`).join("");
    box.style.display = "block";
  }, 250);
};
window.admPickUser = (i) => {
  const u = (window._admSug || [])[i];
  if (!u) return;
  window._admUser = { id: u.id, name: u.name, email: u.email };
  $("adm-a-user").value = u.id;
  $("adm-a-results").style.display = "none";
  admRenderPicked();
};
window.admClearUser = () => {
  window._admUser = null;
  window._admSug = [];
  $("adm-a-user").value = "";
  $("adm-a-results").style.display = "none";
  admRenderPicked();
  $("adm-a-user").focus();
};
window.admDoAdjust = async () => {
  const typed = String($("adm-a-user").value || "").trim();
  if (!window._admUser && !typed) return toast("Choisis d'abord un utilisateur", "err");
  // Sans sélection dans la liste : on exige une correspondance EXACTE d'ID.
  if (!window._admUser) {
    const r = await api("/api/skypointy/admin/user-search?q=" + encodeURIComponent(typed));
    const exact = (r.users || []).find((u) => String(u.id).toLowerCase() === typed.toLowerCase());
    if (!exact) return toast("Utilisateur introuvable — utilise la recherche", "err");
    window._admUser = { id: exact.id, name: exact.name, email: exact.email };
    admRenderPicked();
  }
  const r = await api("/api/skypointy/admin/adjustments", { method: "POST", body: JSON.stringify({ userId: window._admUser.id, pointsType: $("adm-a-type").value, amount: $("adm-a-amount").value, reason: $("adm-a-reason").value }) });
  toast(r.success ? "Ajustement enregistré pour " + (window._admUser.name || window._admUser.id) + " (nouveau solde : " + r.transaction.balance_after + ")" : r.message || "Erreur — raison obligatoire", r.success ? "ok" : "err");
  if (r.success) { $("adm-a-amount").value = ""; $("adm-a-reason").value = ""; }
};

async function admConfig(body) {
  body.innerHTML = '<div class="empty"><div class="ic"></div>Chargement</div>';
  const r = await api("/api/skypointy/admin/config");
  const c = r.config || {};
  body.innerHTML = `<div class="card"><h3>Conversion centrale (règle : jamais dans le frontend)</h3>
    <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:.5rem;margin-bottom:.6rem">
      <input class="search" id="adm-c-purch" type="number" placeholder="Points achetés / 1$" value="${esc(c.purchasedPointsRate || "")}" title="Points reçus en achetant pour 1 $">
      <input class="search" id="adm-c-virt" type="number" placeholder="Gain sondages pts / 1$" value="${esc(c.virtualPointsRate || "")}" title="Points gagnés par l'utilisateur pour 1 $ de revenu sondage/offre (règle : 100)">
      <input class="search" id="adm-c-reward" type="number" placeholder="Prix récompense pts / 1$" value="${esc(c.rewardPointsRate || "")}" title="Coût en points pour 1 $ de valeur de récompense (règle : 130 = 10 $ → 1 300 pts)">
      <input class="search" id="adm-c-cpx" type="number" placeholder="CPX normal % utilisateur" value="${esc(c.cpxSharePercent != null ? c.cpxSharePercent : 45)}" title="Part du revenu CPX versée au membre (45 = 45 pts par dollar, 55 % pour Skypointy)">
      <input class="search" id="adm-c-cpxb" type="number" placeholder="CPX bonus %" value="${esc(c.cpxBonusSharePercent != null ? c.cpxBonusSharePercent : 15)}" title="Part versée sur un postback type=bonus (15 = 15 pts par dollar)">
      <input class="search" id="adm-c-ctr" type="number" placeholder="CTR % contributeur" value="${esc(c.ctrSharePercent != null ? c.ctrSharePercent : 10)}" title="Part du revenu versée au contributeur (10 = 10 pts par dollar, 90 % pour Skypointy)">
      <input class="search" id="adm-c-ctrb" type="number" placeholder="CTR bonus %" value="${esc(c.ctrBonusSharePercent != null ? c.ctrBonusSharePercent : 10)}" title="Part versée au contributeur sur un bonus (10 = 10 pts par dollar)">
      <select class="search" id="adm-c-round"><option ${c.roundingRule === "floor" ? "selected" : ""} value="floor">Floor</option><option ${c.roundingRule === "ceil" ? "selected" : ""} value="ceil">Ceil</option><option ${c.roundingRule === "round" ? "selected" : ""} value="round">Round</option></select>
 </div>
    <div class="muted" style="margin:.3rem 0">Niveaux (JSON) :</div><textarea class="search" id="adm-c-levels" rows="4" style="width:100%;margin-bottom:.6rem">${esc(JSON.stringify(c.levels || []))}</textarea>
    <div class="muted" style="margin:.3rem 0">Offres de points (JSON) :</div><textarea class="search" id="adm-c-pkgs" rows="3" style="width:100%;margin-bottom:.6rem">${esc(JSON.stringify(c.pointsPackages || []))}</textarea>
    <button class="btn green small" onclick="admSaveConfig()">Enregistrer</button>
    <div class="muted" style="margin-top:.7rem;font-size:.72rem">Aperçu : CPX 1 $<b>${fmtPts(cfgGainFor(c, 100, c.cpxSharePercent != null ? c.cpxSharePercent : 45))}</b> pts · bonus<b>${fmtPts(cfgGainFor(c, 100, c.cpxBonusSharePercent != null ? c.cpxBonusSharePercent : 15))}</b> · CTR 1 $<b>${fmtPts(cfgGainFor(c, 100, c.ctrSharePercent != null ? c.ctrSharePercent : 10))}</b> pts · récompense 10 $<b>${fmtPts(cfgRewardFor(c, 1000))}</b> pts.</div>
 </div>`;
}
function cfgGainFor(c, cents, sharePercent) { const share = sharePercent == null ? 100 : Number(sharePercent); return Math.floor(((Number(c.virtualPointsRate) || 100) * cents / 100) * share / 100 * 100) / 100; }
function cfgRewardFor(c, cents) { return Math.floor((Number(c.rewardPointsRate) || 130) * cents / 100); }
window.admSaveConfig = async () => {
  let levels, pkgs;
  try { levels = JSON.parse($("adm-c-levels").value); } catch (e) { toast("Niveaux JSON invalide", "err"); return; }
  try { pkgs = JSON.parse($("adm-c-pkgs").value); } catch (e) { toast("Offres JSON invalide", "err"); return; }
  const r = await api("/api/skypointy/admin/config", { method: "PUT", body: JSON.stringify({ purchasedPointsRate: $("adm-c-purch").value, virtualPointsRate: $("adm-c-virt").value, rewardPointsRate: $("adm-c-reward").value, cpxSharePercent: $("adm-c-cpx").value, cpxBonusSharePercent: $("adm-c-cpxb").value, ctrSharePercent: $("adm-c-ctr").value, ctrBonusSharePercent: $("adm-c-ctrb").value, roundingRule: $("adm-c-round").value, levels, pointsPackages: pkgs }) });
  toast(r.success ? "Configuration enregistrée" : r.message || "Erreur", r.success ? "ok" : "err");
};

window.addEventListener("DOMContentLoaded", init);
