// SkyMail — application webmail (sessions dédiées par boîte, token Bearer).
"use strict";
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const state = { token: localStorage.getItem("skymail_token") || null, box: null, counts: null, folder: "INBOX", messages: [], current: null, q: "", selected: new Set(), compose: { draftId: null, attachments: [] } };

function toast(msg, kind = "info") {
  const el = document.createElement("div");
  el.className = "toast " + kind;
  el.textContent = msg;
  $("toasts").appendChild(el);
  setTimeout(() => { el.style.opacity = "0"; setTimeout(() => el.remove(), 350); }, 3400);
}
function api(path, opts = {}, siteToken = false) {
  const token = siteToken ? (localStorage.getItem("token") || "") : state.token;
  return fetch(path, { ...opts, headers: { "Content-Type": "application/json", ...(token ? { Authorization: "Bearer " + token } : {}), ...(opts.headers || {}) } }).then((r) => r.json().catch(() => ({ success: false, message: "Réponse invalide" })));
}
const fmtDate = (iso) => {
  const d = new Date(iso);
  const now = new Date();
  const same = d.toDateString() === now.toDateString();
  return same ? d.toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" }) : d.toLocaleDateString("fr-FR", { day: "2-digit", month: "2-digit", year: "2-digit" });
};
const FOLDER_META = {
  INBOX: { label: "✉️ Boîte de réception" }, SENT: { label: "📤 Envoyés" }, DRAFT: { label: "📝 Brouillons" },
  SPAM: { label: "🚫 Spam" }, TRASH: { label: "🗑️ Corbeille" }, STARRED: { label: "⭐ Favoris" }, ALL: { label: "📥 Tous les messages" },
};

// ══════════ AUTH ══════════
$("login-btn").onclick = async () => {
  const r = await api("/api/mail/login", { method: "POST", body: JSON.stringify({ address: $("login-address").value, password: $("login-password").value, code: $("login-2fa").value }) });
  if (!r.success) {
    if (r.twoFactor) { $("login-2fa").style.display = "block"; }
    $("login-msg").textContent = r.message || "Erreur";
    return;
  }
  state.token = r.token; localStorage.setItem("skymail_token", r.token); state.box = r.box;
  enterApp();
};
$("login-2fa").addEventListener("input", async (e) => { if (e.target.value.length === 6) $("login-btn").click(); });
$("forgot-btn").onclick = () => { $("login-form").style.display = "none"; $("reset-form").style.display = "block"; };
$("back-login-btn").onclick = () => { $("login-form").style.display = "block"; $("reset-form").style.display = "none"; };
$("reset-btn").onclick = async () => {
  const address = $("reset-address").value;
  const r1 = await api("/api/mail/forgot", { method: "POST", body: JSON.stringify({ address }) });
  $("login-msg").textContent = r1.message || "";
  const r2 = await api("/api/mail/reset", { method: "POST", body: JSON.stringify({ address, code: $("reset-code").value, newPassword: $("reset-password").value }) });
  $("login-msg").textContent = (r2 && r2.message) || (r1.message || "");
  if (r2 && r2.success) { $("reset-form").style.display = "none"; $("login-form").style.display = "block"; }
};
$("logout-btn").onclick = async () => { await api("/api/mail/logout", { method: "POST" }); state.token = null; localStorage.removeItem("skymail_token"); location.reload(); };

// ══════════ INSCRIPTION (captcha + consentement explicite) ══════════
let regCaptchaNonce = null;
function showLogin() {
  $("register-form").style.display = "none";
  $("reset-form").style.display = "none";
  $("login-form").style.display = "flex";
  $("login-msg").textContent = "";
}
function showRegister() {
  $("login-form").style.display = "none";
  $("reset-form").style.display = "none";
  $("register-form").style.display = "flex";
  $("login-msg").textContent = "";
  loadRegCaptcha();
}
async function loadRegCaptcha() {
  $("reg-captcha-question").textContent = "Chargement…";
  try {
    const r = await fetch("/api/captcha");
    const d = await r.json();
    if (d.success && d.question && d.nonce) {
      regCaptchaNonce = d.nonce;
      $("reg-captcha-question").textContent = d.question;
      $("reg-captcha-answer").value = "";
    } else $("reg-captcha-question").textContent = "Vérification indisponible — rechargez la page.";
  } catch { $("reg-captcha-question").textContent = "Vérification indisponible — rechargez la page."; }
}
$("go-register-btn").onclick = showRegister;
$("back-login2-btn").onclick = showLogin;
$("reg-captcha-refresh").onclick = () => { $("reg-captcha-question").textContent = "Chargement…"; loadRegCaptcha(); };
$("reg-btn").onclick = async () => {
  const btn = $("reg-btn"); btn.disabled = true; btn.textContent = "⏳ Création…";
  const msgEl = $("reg-msg"); msgEl.textContent = "";
  try {
    const r = await api("/api/mail/register", { method: "POST", body: JSON.stringify({
      local: $("reg-local").value.trim(),
      displayName: $("reg-name").value.trim(),
      password: $("reg-password").value,
      confirmPassword: $("reg-confirm").value,
      captchaNonce: regCaptchaNonce,
      captchaAnswer: $("reg-captcha-answer").value.trim(),
      acceptedTerms: $("reg-terms").checked,
      acceptedPrivacy: $("reg-terms").checked,
    }) });
    if (!r.success) {
      msgEl.textContent = r.message || "Erreur lors de l'inscription.";
      loadRegCaptcha();
      return;
    }
    state.token = r.token; localStorage.setItem("skymail_token", r.token); state.box = r.box;
    toast("✅ Compte créé — bienvenue !", "ok");
    enterApp();
  } catch { msgEl.textContent = "Erreur réseau."; }
  finally { btn.disabled = false; btn.textContent = "Créer mon compte"; }
};
$("reg-password").addEventListener("keydown", (e) => { if (e.key === "Enter") $("reg-btn").click(); });
$("login-password").addEventListener("keydown", (e) => { if (e.key === "Enter") $("login-btn").click(); });

async function enterApp() {
  $("mail-login").style.display = "none";
  $("mail-app").style.display = "grid";
  $("topbar-user").textContent = `👤 ${esc(state.box.displayName)} <${esc(state.box.address)}>`;
  await loadFolders();
  await loadMessages(state.folder);
  // Admin visible si le compte du site est admin OU si la boîte est admin (skycat@)
  const adm = await adminApi("/api/mail/admin/stats");
  if (adm.success) { $("admin-btn").style.display = "block"; state.isAdmin = true; }
}
// Appel admin : token du site principal d'abord, sinon session mail de la boîte admin.
async function adminApi(path, opts = {}) {
  const withSite = await api(path, opts, true);
  if (withSite.success) return withSite;
  return api(path, opts, false);
}

// ══════════ DOSSIERS ══════════
async function loadFolders() {
  const r = await api("/api/mail/me");
  if (!r.success) return;
  state.box = r.box; state.counts = r.counts;
  const items = [];
  const order = ["INBOX", "STARRED", "SENT", "DRAFT", "SPAM", "TRASH"];
  for (const f of order) {
    const c = f === "STARRED" ? r.counts.starred : (f === "ALL" ? r.counts.total : r.counts[f]);
    items.push(`<button class="folder ${state.folder === f ? "active" : ""}" data-folder="${f}">${FOLDER_META[f].label}<span class="badge ${f === "INBOX" && r.counts.unread ? "red" : ""}">${f === "INBOX" ? (r.counts.unread || "") : (c || "")}</span></button>`);
  }
  for (const cf of r.counts.custom || []) items.push(`<button class="folder" data-folder="${esc(cf.name)}">📁 ${esc(cf.name)}<span class="badge">${cf.count || ""}</span></button>`);
  $("folders").innerHTML = items.join("");
  document.querySelectorAll(".folder").forEach((b) => b.onclick = () => { state.folder = b.dataset.folder; state.current = null; loadMessages(state.folder); renderFolderList(); document.body.classList.remove("sidebar-open"); });
  renderFolderList();
}
function renderFolderList() {
  const f = state.folder;
  $("list-title").textContent = (FOLDER_META[f] || { label: "📁 " + f }).label;
  $("empty-btn").style.display = (f === "TRASH" || f === "SPAM") ? "inline-block" : "none";
  document.querySelectorAll(".folder").forEach((b) => b.classList.toggle("active", b.dataset.folder === f));
}

// ══════════ LISTE ══════════
async function loadMessages(folder) {
  const q = state.q ? "&q=" + encodeURIComponent(state.q) : "";
  const r = await api("/api/mail/messages?folder=" + encodeURIComponent(folder) + q);
  state.messages = r.success ? r.messages || [] : [];
  state.counts = r.counts || state.counts;
  state.selected.clear();
  ensureSelectAll();
  renderList();
  if (state.messages.length && state.folder !== "DRAFT" && !state.current) openMessage(state.messages[0].id);
  else if (!state.messages.length) { state.current = null; renderRead(); }
}
function renderList() {
  const ul = state.messages;
  $("list").innerHTML = ul.length ? ul.map((m) => {
    const sel = state.selected.has(m.id);
    return `<div class="msg-item ${m.read ? "" : "unread"} ${state.current === m.id ? "active" : ""} ${sel ? "selected" : ""}" data-id="${m.id}">
      <span class="chk" data-chk="${m.id}">${sel ? "☑" : "☐"}</span>
      <span class="star" data-star="${m.id}">${m.starred ? "⭐" : "☆"}</span>
      <div class="msg-line"><span class="msg-from">${esc((m.from && (m.from.name || m.from.address)) || "?")}</span><span class="msg-date">${fmtDate(m.date)}${(m.attachments && m.attachments.length) ? " 📎" : ""}</span></div>
      <div class="msg-line"><span class="msg-subj">${m.subject ? esc(m.subject) : "(sans objet)"}</span></div>
      <div class="msg-snippet">${esc(m.snippet || "")}</div>
    </div>`;
  }).join("") : `<div class="empty-list">Aucun message dans ce dossier.</div>`;
  document.querySelectorAll(".msg-item").forEach((el) => el.onclick = () => openMessage(el.dataset.id));
  document.querySelectorAll(".chk").forEach((el) => el.onclick = (e) => { e.stopPropagation(); toggleSelect(el.dataset.chk); });
  document.querySelectorAll(".star").forEach((el) => el.onclick = async (e) => {
    e.stopPropagation();
    const m = state.messages.find((x) => x.id === el.dataset.star);
    await api("/api/mail/messages/" + el.dataset.star + "/action", { method: "POST", body: JSON.stringify({ action: m && m.starred ? "unstar" : "star" }) });
    loadMessages(state.folder);
  });
  const selAll = $("select-all");
  if (selAll) selAll.checked = ul.length > 0 && state.selected.size === ul.length;
  renderBulkBar();
}
function ensureSelectAll() {
  if ($("select-all")) return;
  const el = document.createElement("input");
  el.type = "checkbox"; el.id = "select-all"; el.title = "Tout sélectionner";
  document.querySelector(".list-head").insertBefore(el, document.querySelector(".list-head").firstChild);
  el.onchange = () => {
    if (el.checked) state.messages.forEach((m) => state.selected.add(m.id));
    else state.selected.clear();
    renderList();
  };
}
function toggleSelect(id) {
  if (state.selected.has(id)) state.selected.delete(id);
  else state.selected.add(id);
  renderList();
}
function renderBulkBar() {
  const n = state.selected.size;
  $("bulkbar").style.display = n ? "flex" : "none";
  $("bulk-count").textContent = n + " sélectionné(s)";
}
document.querySelectorAll("[data-bulk]").forEach((b) => b.onclick = async () => {
  const action = b.dataset.bulk;
  const ids = [...state.selected];
  if (!ids.length) return;
  if (action === "delete" && !confirm("Supprimer définitivement les messages sélectionnés ?")) return;
  await api("/api/mail/bulk", { method: "POST", body: JSON.stringify({ ids, action }) });
  state.selected.clear();
  loadMessages(state.folder);
});
$("bulk-clear").onclick = () => { state.selected.clear(); renderList(); };
async function openMessage(id) {
  state.current = id;
  const r = await api("/api/mail/messages/" + id);
  if (!r.success) return;
  state.full = r.message;
  renderList();
  renderRead();
  // Mobile : bascule vers le volet de lecture plein écran.
  if (window.innerWidth <= 900) { document.body.classList.add("mobile-reading"); document.body.classList.remove("sidebar-open"); fitMailFrames(); setTimeout(fitMailFrames, 250); }
}

// ══════════ LECTURE ══════════
// Hauteur de l'iframe = hauteur réelle du mail (pas de barre de défilement interne).
// À rappeler quand le volet de lecture devient visible : caché, il mesure 0.
function fitMailFrames() {
  document.querySelectorAll(".mail-frame").forEach((f) => {
    try {
      const doc = f.contentDocument;
      if (!doc || !doc.documentElement) return;
      const h = doc.documentElement.scrollHeight;
      if (h) f.style.height = Math.max(120, h + 12) + "px";
    } catch (e) { /* iframe non lisible : hauteur par défaut */ }
  });
}
window.addEventListener("resize", fitMailFrames);

function renderRead() {
  const m = state.full;
  const mv = $("message-view");
  if (!m) { $("empty-read").style.display = "block"; mv.style.display = "none"; return; }
  $("empty-read").style.display = "none";
  mv.style.display = "block";
  const atts = (m.attachments || []).map((a) => {
    const type = String(a.type || "");
    const ico = /^image\//.test(type) ? "🖼️" : (/pdf/i.test(type) ? "📄" : (/(zip|compressed|rar)/i.test(type) ? "🗜️" : "📎"));
    return `<a class="att" href="data:${esc(type)};base64,${esc(a.data)}" download="${esc(a.name)}"><span>${ico}</span><span class="att-name">${esc(a.name)}</span><span class="att-size">${Math.max(1, Math.round((a.size || 0) / 1024))} Ko</span></a>`;
  }).join("");
  const toStr = (l) => (l || []).map((r) => esc(r.name ? r.name + " <" + r.address + ">" : r.address)).join(", ");
  const fromName = (m.from && (m.from.name || m.from.address)) || "?";
  const fromAddr = (m.from && m.from.address) || "";
  const initiale = (String(fromName).normalize("NFD").replace(/[\u0300-\u036f]/g, "").match(/[A-Za-z0-9]/) || ["?"])[0].toUpperCase();
  const dateLisible = new Date(m.date).toLocaleString("fr-FR", { weekday: "short", day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
  const nbPj = (m.attachments || []).length;
  // Corps : le HTML du mail s'affiche dans une iframe isolée (scripts bloqués),
  // sinon le texte brut garde ses retours à la ligne.
  let corps;
  if (m.bodyHtml) {
    const doc = `<!doctype html><html><head><meta charset="utf-8"><base target="_blank"><style>html,body{margin:0;padding:0;background:#fff;color:#111827;font-family:-apple-system,'Segoe UI',Roboto,Arial,sans-serif;font-size:14px;line-height:1.55;word-break:break-word}img{max-width:100%!important;height:auto}a{color:#4338ca}table{max-width:100%!important}*{max-width:100%}</style></head><body>${m.bodyHtml}</body></html>`;
    corps = `<iframe class="mail-frame" sandbox="allow-same-origin" referrerpolicy="no-referrer" title="Contenu du message" srcdoc="${esc(doc)}"></iframe>`;
  } else {
    corps = `<div class="msg-body msg-text">${esc(m.bodyText || "").replace(/\n/g, "<br>")}</div>`;
  }
  mv.innerHTML = `
    <button class="btn ghost small mob-back" id="mob-back-btn">← Retour à la liste</button>
    <div class="msg-head">
      <h3>${m.subject ? esc(m.subject) : "(sans objet)"}</h3>
      <div class="msg-sender">
        <div class="msg-avatar">${esc(initiale)}</div>
        <div class="msg-who">
          <div class="who-top"><b>${esc(fromName)}</b> <span class="who-addr">&lt;${esc(fromAddr)}&gt;</span></div>
          <div class="who-sub">À : ${toStr(m.to)}${m.cc && m.cc.length ? " · Cc : " + toStr(m.cc) : ""}</div>
          <div class="who-sub">${esc(dateLisible)}${nbPj ? " · " + nbPj + " pièce(s) jointe(s)" : ""}</div>
        </div>
      </div>
      <div class="msg-actions">
        <button class="btn primary small" id="act-reply">↩️ Répondre</button>
        <button class="btn ghost small" id="act-replyall">↩️ Répondre à tous</button>
        <button class="btn ghost small" id="act-forward">↪️ Transférer</button>
        ${m.folder === "SPAM" ? `<button class="btn ghost small" id="act-unspam">✅ Retirer du spam</button>` : `<button class="btn ghost small" id="act-spam">🚫 Spam</button>`}
        <button class="btn ghost small" id="act-trash">🗑️ ${m.folder === "TRASH" ? "Supprimer définitivement" : "Corbeille"}</button>
        <button class="btn ghost small" id="act-star">${m.starred ? "⭐ Retirer des favoris" : "☆ Favori"}</button>
        ${m.folder === "TRASH" || m.folder === "SPAM" ? `<button class="btn ghost small" id="act-restore">♻️ Restaurer</button>` : ""}
      </div>
    </div>
    ${corps}
    ${atts ? `<div class="msg-att">${atts}</div>` : ""}`;
  fitMailFrames();
  setTimeout(fitMailFrames, 200);
  setTimeout(fitMailFrames, 800);
  // Fil de discussion : priorité au threadId MailKite (In-Reply-To / Message-ID),
  // repli sur l'id local pour les emails reçus par le serveur SMTP.
  const threadRef = m.threadId || m.id;
  const mbBack = $("mob-back-btn");
  if (mbBack) mbBack.onclick = () => document.body.classList.remove("mobile-reading");
  $("act-reply").onclick = () => openCompose({ to: [m.from.address], subject: "Re: " + (m.subject || ""), body: "\n\n---\n" + quote(m), inReplyTo: threadRef });
  $("act-replyall").onclick = () => openCompose({ to: [m.from.address, ...(m.to || []).map((r) => r.address)], subject: "Re: " + (m.subject || ""), body: "\n\n---\n" + quote(m), inReplyTo: threadRef });
  $("act-forward").onclick = () => openCompose({ to: [], subject: "Fwd: " + (m.subject || ""), body: "Message transféré :\n\n" + quote(m) });
  // Un seul des deux boutons existe selon le dossier : sans garde, l'autre vaut null
  // et la suite de renderRead plantait (répondre/transférer ne répondaient plus).
  if ($("act-spam")) $("act-spam").onclick = () => doAction("spam");
  if ($("act-unspam")) $("act-unspam").onclick = () => doAction("unspam");
  $("act-trash").onclick = () => doAction(m.folder === "TRASH" ? "delete" : "trash");
  $("act-star").onclick = () => doAction(m.starred ? "unstar" : "star");
  if ($("act-restore")) $("act-restore").onclick = () => doAction("restore");
}
const quote = (m) => `${m.bodyText || ""}\n— ${(m.from && m.from.address) || ""} (${new Date(m.date).toLocaleString("fr-FR")})`;
async function doAction(action) {
  await api("/api/mail/messages/" + state.current + "/action", { method: "POST", body: JSON.stringify({ action }) });
  state.full = null;
  loadMessages(state.folder);
}
$("empty-btn").onclick = async () => {
  if (!confirm("Vider ce dossier ? Les messages seront supprimés définitivement.")) return;
  await api("/api/mail/empty", { method: "POST", body: JSON.stringify({ folder: state.folder }) });
  loadMessages(state.folder);
};

// ══════════ COMPOSEUR ══════════
let autoDraftTimer = null;
function wireAutoDraft() {
  clearTimeout(autoDraftTimer);
  [$("c-to"), $("c-cc"), $("c-bcc"), $("c-subject"), $("c-body")].forEach((f) => {
    f.oninput = () => {
      clearTimeout(autoDraftTimer);
      autoDraftTimer = setTimeout(async () => {
        if (!$("c-to").value.trim() && !$("c-subject").value.trim() && !$("c-body").value.trim()) return;
        const r = await api("/api/mail/drafts", { method: "POST", body: JSON.stringify(composePayload()) });
        if (r.success) state.compose.draftId = r.draftId;
      }, 12000); // brouillon automatique : 12 s après la dernière frappe
    };
  });
}
function openCompose(prefill = {}) {
  state.compose = { draftId: prefill.draftId || null, attachments: [], inReplyTo: prefill.inReplyTo || null };
  $("c-to").value = (prefill.to || []).join(", ");
  $("c-cc").value = (prefill.cc || []).join(", ");
  $("c-bcc").value = "";
  $("c-subject").value = prefill.subject || "";
  $("c-body").value = prefill.body || "";
  $("c-att-list").innerHTML = "";
  $("c-msg").textContent = "";
  $("compose-modal").style.display = "flex";
  wireAutoDraft();
  $("c-to").focus();
}
$("compose-btn").onclick = () => openCompose();
$("compose-close").onclick = () => { $("compose-modal").style.display = "none"; };
$("c-file").onchange = (e) => {
  for (const f of e.target.files) {
    if (f.size > 5 * 1024 * 1024) { toast("Fichier trop lourd (5 Mo max.)", "err"); continue; }
    const reader = new FileReader();
    reader.onload = () => {
      const data = String(reader.result).split(",")[1] || "";
      state.compose.attachments.push({ name: f.name, type: f.type || "application/octet-stream", size: f.size, data });
      renderAtts();
    };
    reader.readAsDataURL(f);
  }
  e.target.value = "";
};
function renderAtts() {
  $("c-att-list").innerHTML = state.compose.attachments.map((a, i) => `<span class="att">📎 ${esc(a.name)} <button class="link-btn" data-rem="${i}">✕</button></span>`).join("");
  document.querySelectorAll("[data-rem]").forEach((b) => b.onclick = () => { state.compose.attachments.splice(parseInt(b.dataset.rem, 10), 1); renderAtts(); });
}
function composePayload() {
  return {
    draftId: state.compose.draftId, to: $("c-to").value, cc: $("c-cc").value, bcc: $("c-bcc").value,
    subject: $("c-subject").value, bodyText: $("c-body").value, bodyHtml: "", attachments: state.compose.attachments,
    inReplyTo: state.compose.inReplyTo || null,
  };
}
$("c-draft").onclick = async () => {
  const r = await api("/api/mail/drafts", { method: "POST", body: JSON.stringify(composePayload()) });
  if (r.success) { state.compose.draftId = r.draftId; $("c-msg").textContent = "💾 Brouillon enregistré"; }
  else $("c-msg").textContent = r.message || "Erreur";
};
$("c-send").onclick = async () => {
  const btn = $("c-send"); btn.disabled = true; btn.textContent = "⏳ Envoi…";
  const r = await api("/api/mail/send", { method: "POST", body: JSON.stringify(composePayload()) });
  btn.disabled = false; btn.textContent = "📤 Envoyer";
  if (r.success) {
    toast(r.message || "Envoyé", r.external && !r.external.ok ? "err" : "ok");
    $("compose-modal").style.display = "none";
    if (state.folder === "DRAFT" || state.folder === "SENT") loadMessages(state.folder);
    else { state.full = null; loadMessages(state.folder); }
  } else $("c-msg").textContent = r.message || "Erreur";
};

// ══════════ PARAMÈTRES ══════════
$("settings-btn").onclick = () => { $("s-displayname").value = state.box.displayName || ""; $("s-signature").value = state.box.signature || ""; render2fa(); renderFolders(); renderSessions(); $("settings-modal").style.display = "flex"; };
$("s-pw-btn").onclick = async () => {
  const r = await api("/api/mail/password", { method: "POST", body: JSON.stringify({ current: $("s-pw-current").value, next: $("s-pw-next").value }) });
  toast(r.message || "", r.success ? "ok" : "err");
  if (r.success) { $("s-pw-current").value = ""; $("s-pw-next").value = ""; }
};
async function renderSessions() {
  const r = await api("/api/mail/sessions");
  $("s-sessions").innerHTML = (r.success && r.sessions && r.sessions.length) ? r.sessions.map((s) => `
    <div class="row sess-row">
      <span>${s.current ? "🟢" : "🟡"} ${esc(s.ua || "agent inconnu")} <span class="muted">· ${esc(s.ip || "?")} · ${new Date(s.lastActiveAt).toLocaleString("fr-FR")}</span></span>
      ${s.current ? "<b>cette session</b>" : `<button class="btn ghost small" data-revoke="${s.token}">✕ Révoquer</button>`}
    </div>`).join("") : `<p class="muted">Aucune session.</p>`;
  document.querySelectorAll("[data-revoke]").forEach((b) => b.onclick = async () => {
    await api("/api/mail/sessions/revoke", { method: "POST", body: JSON.stringify({ token: b.dataset.revoke }) });
    renderSessions();
  });
}
$("s-logout-all").onclick = async () => {
  const r = await api("/api/mail/sessions/logout-all", { method: "POST" });
  toast("Autres sessions déconnectées (" + (r.revoked || 0) + ")", "ok");
  renderSessions();
};
$("settings-close").onclick = () => { $("settings-modal").style.display = "none"; };
$("s-save").onclick = async () => {
  const r = await api("/api/mail/settings", { method: "PUT", body: JSON.stringify({ displayName: $("s-displayname").value, signature: $("s-signature").value }) });
  if (r.success) { state.box = r.box; $("topbar-user").textContent = `👤 ${esc(r.box.displayName)} <${esc(r.box.address)}>`; toast("Paramètres enregistrés", "ok"); }
};
async function render2fa() {
  const el = $("s-2fa");
  const on = state.box && state.box.twoFactorEnabled;
  if (on) {
    el.innerHTML = `<p class="muted">✅ 2FA activée.</p>
      <div class="row"><input class="inp" id="s-2fa-code" placeholder="Code de l'appli"><button class="btn ghost small" id="s-2fa-off">Désactiver</button></div>
      <p class="muted" style="margin-top:.5rem">Codes de récupération (à conserver précieusement) :</p>
      <div class="row"><input class="inp" id="s-2fa-rc-code" placeholder="Code 2FA de l'appli pour régénérer"><button class="btn ghost small" id="s-2fa-regen">🔄 Régénérer</button></div>
      <div id="s-2fa-codes"></div>`;
    $("s-2fa-off").onclick = async () => {
      const r = await api("/api/mail/2fa/disable", { method: "POST", body: JSON.stringify({ code: $("s-2fa-code").value }) });
      toast(r.message || "", r.success ? "ok" : "err");
      if (r.success) { state.box.twoFactorEnabled = false; render2fa(); }
    };
    $("s-2fa-regen").onclick = async () => {
      const r = await api("/api/mail/2fa/recovery", { method: "POST", body: JSON.stringify({ code: $("s-2fa-rc-code").value }) });
      if (r.success && r.recoveryCodes) showRecoveryCodes(r.recoveryCodes);
      else toast(r.message || "Code invalide", "err");
    };
  } else {
    el.innerHTML = `<p class="muted">2FA désactivée. Activez-la pour protéger votre boîte.</p><button class="btn primary small" id="s-2fa-on">Activer</button><div id="s-2fa-setup"></div>`;
    $("s-2fa-on").onclick = async () => {
      const r = await api("/api/mail/2fa/enable", { method: "POST" });
      $("s-2fa-setup").innerHTML = `
        <p class="muted">Scannez ce QR code avec une appli d'authentification (Google Authenticator, Authy…) ou saisissez la clé :</p>
        <div style="text-align:center"><img src="${esc(r.qr)}" alt="QR 2FA" style="width:180px;border-radius:10px"></div>
        <p class="mono">${esc(r.secret)}</p>
        <div class="row"><input class="inp" id="s-2fa-confirm" placeholder="Code de confirmation"><button class="btn primary small" id="s-2fa-confirm-btn">Confirmer</button></div>`;
      $("s-2fa-confirm-btn").onclick = async () => {
        const c = await api("/api/mail/2fa/confirm", { method: "POST", body: JSON.stringify({ code: $("s-2fa-confirm").value }) });
        toast(c.message || "", c.success ? "ok" : "err");
        if (c.success) {
          if (c.recoveryCodes) showRecoveryCodes(c.recoveryCodes);
          state.box.twoFactorEnabled = true; render2fa();
        }
      };
    };
  }
}
async function renderFolders() {
  const el = $("s-folders");
  el.innerHTML = (state.box.folders || []).map((f) => `<div class="row"><input class="inp" value="${esc(f.name)}" data-fname="${esc(f.name)}" style="flex:1"><button class="btn ghost small" data-ren="${esc(f.name)}">Renommer</button><button class="btn ghost small" data-del="${esc(f.name)}">✕</button></div>`).join("") || `<p class="muted">Aucun dossier personnalisé.</p>`;
  document.querySelectorAll("[data-ren]").forEach((b) => b.onclick = async () => {
    const inp = el.querySelector(`[data-fname="${CSS.escape(b.dataset.ren)}"]`);
    await api("/api/mail/folders/" + encodeURIComponent(b.dataset.ren), { method: "PUT", body: JSON.stringify({ name: inp.value }) });
    await loadFolders(); renderFolders();
  });
  document.querySelectorAll("[data-del]").forEach((b) => b.onclick = async () => {
    if (!confirm("Supprimer ce dossier ? Ses messages iront dans la boîte de réception.")) return;
    await api("/api/mail/folders/" + encodeURIComponent(b.dataset.del), { method: "DELETE" });
    await loadFolders(); renderFolders();
  });
}
$("s-addfolder").onclick = async () => {
  const r = await api("/api/mail/folders", { method: "POST", body: JSON.stringify({ name: $("s-newfolder").value }) });
  toast(r.message || "", r.success ? "ok" : "err");
  if (r.success) { $("s-newfolder").value = ""; await loadFolders(); renderFolders(); }
};

function showRecoveryCodes(codes) {
  const el = $("s-2fa-codes");
  if (!el) return;
  el.innerHTML = `<div class="recbox">⚠️ Sauvegardez ces codes dans un endroit sûr — ils ne seront plus jamais affichés :
    <div class="mono">${codes.map((c) => esc(c)).join(" &nbsp; ")}</div>
    <button class="btn ghost small" id="s-2fa-hide">Compris, je les ai notés</button></div>`;
  $("s-2fa-hide").onclick = () => { el.innerHTML = ""; };
}

// ══════════ ADMIN ══════════
$("admin-btn").onclick = async () => { $("admin-modal").style.display = "flex"; await loadAdmin(); };
$("admin-close").onclick = () => { $("admin-modal").style.display = "none"; };
async function loadAdmin() {
  const s = await adminApi("/api/mail/admin/stats");
  if (s.success) {
    const st = s.stats;
    $("admin-stats").textContent = `📊 ${st.boxes} boîte(s) · ${st.messages} messages · ${(st.storage / 1048576).toFixed(1)} Mo · domaine ${esc(st.domain)}`;
  }
  const r = await adminApi("/api/mail/admin/mailboxes");
  if (!r.success) { $("a-boxes").innerHTML = `<p class="muted">Accès admin refusé (compte site non admin).</p>`; return; }
  $("a-boxes").innerHTML = (r.mailboxes || []).map((b) => `
    <div class="abox">
      <div><b>${esc(b.address)}</b> <span class="muted">${esc(b.displayName || "")}</span> ${b.disabled ? '<span class="chip red">Désactivée</span>' : ""} ${b.twoFactorEnabled ? '<span class="chip green">2FA</span>' : ""}</div>
      <div class="muted">${(b.quotaUsed / 1048576).toFixed(1)}/${(b.quotaBytes / 1048576).toFixed(0)} Mo · alias : ${(b.aliases || []).join(", ") || "—"}</div>
      <div class="row" style="margin-top:.3rem">
        <input class="inp" type="password" placeholder="Nouveau mot de passe" data-pw="${b.id}" style="max-width:180px">
        <button class="btn ghost small" data-setpw="${b.id}">🔑 Changer MDP</button>
        <button class="btn ghost small" data-tog="${b.id}">${b.disabled ? "✅ Activer" : "🚫 Désactiver"}</button>
        <button class="btn ghost small danger" data-delbox="${b.id}">🗑️ Supprimer</button>
      </div>
    </div>`).join("");
  document.querySelectorAll("[data-setpw]").forEach((b) => b.onclick = async () => {
    const pw = document.querySelector(`[data-pw="${b.dataset.setpw}"]`).value;
    if (!pw || pw.length < 6) return toast("Mot de passe trop court", "err");
    const r2 = await adminApi("/api/mail/admin/mailboxes/" + b.dataset.setpw, { method: "PUT", body: JSON.stringify({ password: pw }) });
    toast(r2.message || "", r2.success ? "ok" : "err"); loadAdmin();
  });
  document.querySelectorAll("[data-tog]").forEach((b) => b.onclick = async () => {
    const cur = (r.mailboxes || []).find((x) => x.id === b.dataset.tog);
    await adminApi("/api/mail/admin/mailboxes/" + b.dataset.tog, { method: "PUT", body: JSON.stringify({ disabled: !cur.disabled }) });
    loadAdmin();
  });
  document.querySelectorAll("[data-delbox]").forEach((b) => b.onclick = async () => {
    if (!confirm("Supprimer définitivement cette boîte et tous ses messages ?")) return;
    await adminApi("/api/mail/admin/mailboxes/" + b.dataset.delbox, { method: "DELETE" });
    loadAdmin();
  });
}
$("a-create").onclick = async () => {
  const r = await adminApi("/api/mail/admin/mailboxes", { method: "POST", body: JSON.stringify({ address: $("a-address").value, displayName: $("a-name").value, password: $("a-password").value }) });
  toast(r.message || "Boîte créée" + (r.generatedPassword ? " — mot de passe généré : " + r.generatedPassword : ""), r.success ? "ok" : "err");
  if (r.success) { $("a-address").value = ""; $("a-name").value = ""; $("a-password").value = ""; loadAdmin(); }
};

// ══════════ MOBILE : tiroir de dossiers ══════════
$("menu-btn").onclick = () => document.body.classList.toggle("sidebar-open");
document.addEventListener("click", (e) => {
  if (document.body.classList.contains("sidebar-open") && !e.target.closest(".sidebar") && !e.target.closest("#menu-btn")) {
    document.body.classList.remove("sidebar-open");
  }
});

// ══════════ INIT ══════════
(async function init() {
  if (state.token) {
    const r = await api("/api/mail/me");
    if (r.success) { state.box = r.box; enterApp(); return; }
    state.token = null; localStorage.removeItem("skymail_token");
  }
  $("mail-login").style.display = "flex";
})();
