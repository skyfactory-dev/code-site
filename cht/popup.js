// ── Tournament Manager — Popup Principal ──
console.log("[TM] popup.js chargé");

// ═══════════════════════════════════════
// CONFIG
// ═══════════════════════════════════════
const TM_BACKEND = (() => {
  const stored = localStorage.getItem("tm_backend_url");
  return stored || "https://e65cf8d9-a308-4a03-9b9c-30a66ebda36b-00-1znijhx3bc0ti.worf.replit.dev";
})();

// ═══════════════════════════════════════
// LOCALSTORAGE
// ═══════════════════════════════════════
const TM = {
  getToken: () => localStorage.getItem("tm_token"),
  setToken: (t) => localStorage.setItem("tm_token", t),
  clearToken: () => localStorage.removeItem("tm_token"),
  getUser: () => { try { return JSON.parse(localStorage.getItem("tm_user") || "null"); } catch { return null; } },
  setUser: (u) => localStorage.setItem("tm_user", JSON.stringify(u)),
  clearUser: () => localStorage.removeItem("tm_user"),
  getRequestId: () => localStorage.getItem("tm_request_id"),
  setRequestId: (id) => localStorage.setItem("tm_request_id", id),
  clearRequestId: () => localStorage.removeItem("tm_request_id"),
  clearSession: () => { localStorage.removeItem("tm_token"); localStorage.removeItem("tm_user"); },
};

// ═══════════════════════════════════════
// API
// ═══════════════════════════════════════
async function tmApi(method, path, body) {
  try {
    const token = TM.getToken();
    const res = await fetch(TM_BACKEND + path, {
      method,
      headers: { "Content-Type": "application/json", ...(token ? { "x-tourn-token": token } : {}) },
      ...(body && method !== "GET" ? { body: JSON.stringify(body) } : {}),
    });
    return await res.json();
  } catch (e) {
    return { success: false, _serverDown: true, message: "Serveur inaccessible" };
  }
}

// ═══════════════════════════════════════
// DÉTECTION MATCHERINO
// ═══════════════════════════════════════
function detectMatcherino() {
  const allEls = Array.from(document.querySelectorAll("a, button"));
  const hasLoginBtn = allEls.some(el => {
    const t = (el.innerText || el.textContent || "").toLowerCase().trim();
    return ["login","sign in","log in","se connecter"].includes(t);
  });
  const hasAvatar = !!document.querySelector('img[alt*="avatar"], [data-testid="user-menu"]');
  const hasCreateLink = !!document.querySelector('a[href*="profileId="]');
  const hasUserBtn = allEls.some(el => /^\w+\s*\|/.test((el.innerText || "").trim()));
  let score = 0;
  if (hasAvatar) score++;
  if (hasCreateLink) score++;
  if (hasUserBtn) score++;
  if (!hasLoginBtn) score++;
  return { connected: score >= 2, score };
}

// ═══════════════════════════════════════
// UTILS UI
// ═══════════════════════════════════════
function markErr(el) { el.style.border = "1.5px solid #ff4d4d"; }
function clearErr(el) { el.style.border = "1.5px solid rgba(76,110,245,.25)"; }

function tmInput(id, type, placeholder) {
  return `<input id="${id}" type="${type}" placeholder="${placeholder}" style="
    width:100%;padding:10px 13px;margin-bottom:10px;box-sizing:border-box;
    background:#12192a;color:#e2e8f0;border:1.5px solid rgba(76,110,245,.25);
    border-radius:8px;font-size:13px;font-family:inherit;outline:none;
    transition:border .2s;" onfocus="this.style.borderColor='#4c6ef5'" onblur="this.style.borderColor='rgba(76,110,245,.25)'" />`;
}

function tmBtn(id, label, color, onclick) {
  color = color || "#4c6ef5";
  return `<button id="${id}" onclick="${onclick}" style="
    width:100%;padding:11px;background:${color};color:#fff;border:none;
    border-radius:8px;font-size:14px;font-weight:700;font-family:inherit;
    cursor:pointer;transition:opacity .2s;margin-bottom:6px;"
    onmouseover="this.style.opacity='.88'" onmouseout="this.style.opacity='1'">${label}</button>`;
}

function setMsg(id, text, ok) {
  const el = document.getElementById(id);
  if (!el) return;
  el.style.color = ok ? "#4ade80" : "#ff4d4d";
  el.style.display = text ? "block" : "none";
  el.textContent = text;
}

// ═══════════════════════════════════════
// POPUP SHELL
// ═══════════════════════════════════════
window.openTournamentPopup = function () {
  if (document.getElementById("tm-overlay")) return;

  const overlay = document.createElement("div");
  overlay.id = "tm-overlay";
  overlay.style.cssText = "position:fixed;top:0;left:0;width:100%;height:100%;z-index:9999999;background:rgba(0,0,0,.55);display:flex;align-items:center;justify-content:center;";

  overlay.innerHTML = `
    <div id="tm-popup" style="
      width:420px;max-width:96vw;max-height:92vh;overflow-y:auto;
      background:#0d1422;border:1px solid rgba(76,110,245,.3);border-radius:16px;
      color:#e2e8f0;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;
      box-shadow:0 0 60px rgba(76,110,245,.25),0 24px 60px rgba(0,0,0,.7);
      display:flex;flex-direction:column;">

      <div style="padding:14px 18px;border-bottom:1px solid rgba(76,110,245,.15);display:flex;align-items:center;justify-content:space-between;flex-shrink:0;">
        <div style="display:flex;align-items:center;gap:10px;">
          <span style="font-size:20px">🏆</span>
          <div>
            <div style="font-size:15px;font-weight:800;color:#e2e8f0;">Tournament Manager</div>
            <div id="tm-matcherino-status" style="font-size:11px;color:#64748b;">Vérification Matcherino…</div>
          </div>
        </div>
        <button onclick="closeTmPopup()" style="background:none;border:none;color:#64748b;font-size:20px;cursor:pointer;line-height:1;padding:0;" onmouseover="this.style.color='#e2e8f0'" onmouseout="this.style.color='#64748b'">✖</button>
      </div>

      <div id="tm-content" style="padding:20px;flex:1;"></div>
    </div>
  `;

  document.body.appendChild(overlay);
  overlay.addEventListener("click", e => { if (e.target === overlay) closeTmPopup(); });

  // Matcherino status
  const mStatus = detectMatcherino();
  const statusEl = document.getElementById("tm-matcherino-status");
  if (statusEl) {
    statusEl.textContent = mStatus.connected ? "✅ Connecté à Matcherino" : "⚠️ Non connecté à Matcherino";
    statusEl.style.color = mStatus.connected ? "#4ade80" : "#f59e0b";
  }

  // Restaurer session ou afficher login
  _tmInit();
};

window.closeTmPopup = function () {
  const el = document.getElementById("tm-overlay");
  if (el) el.remove();
};

function _tmContent() { return document.getElementById("tm-content"); }

// ═══════════════════════════════════════
// INIT — vérif session
// ═══════════════════════════════════════
async function _tmInit() {
  const token = TM.getToken();
  const reqId = TM.getRequestId();

  if (token) {
    _tmContent().innerHTML = `<div style="text-align:center;padding:24px;color:#64748b;font-size:13px;">Vérification de la session…</div>`;
    const d = await tmApi("GET", "/api/tourn/me");
    if (d.success && d.user) {
      TM.setUser(d.user);
      showTmDashboard(d.user);
      return;
    } else if (d._serverDown) {
      const u = TM.getUser();
      if (u) { showTmDashboard(u, true); return; }
    } else {
      TM.clearSession();
    }
  }

  if (reqId) {
    const d = await tmApi("GET", `/api/tourn/request/${reqId}`);
    if (d.success) { showTmPending(d.status, d.message); return; }
    TM.clearRequestId();
  }

  showTmLogin();
}

// ═══════════════════════════════════════
// ÉCRAN LOGIN
// ═══════════════════════════════════════
function showTmLogin() {
  _tmContent().innerHTML = `
    <div style="background:#121c30;border:1px solid rgba(76,110,245,.18);border-radius:12px;padding:18px;margin-bottom:14px;">
      <div style="font-size:14px;font-weight:700;margin-bottom:14px;color:#c7d2fe;">🔑 Connexion</div>
      ${tmInput("tm-id","text","Nom / Email / ID")}
      ${tmInput("tm-pass","password","Mot de passe")}
      <div id="tm-login-msg" style="font-size:12px;margin-bottom:8px;display:none;"></div>
      ${tmBtn("tm-login-btn","Se connecter","#4c6ef5","doTmLogin()")}
    </div>
    <div style="background:#121c30;border:1px solid rgba(76,110,245,.18);border-radius:12px;padding:18px;">
      <div style="font-size:14px;font-weight:700;margin-bottom:8px;color:#c7d2fe;">🆕 Pas encore d'accès ?</div>
      <p style="font-size:12px;color:#64748b;margin-bottom:10px;line-height:1.5;">Faites une demande d'accès. Un administrateur examinera votre dossier sous 48h.</p>
      ${tmBtn("tm-req-btn","Faire une demande","linear-gradient(135deg,#be185d,#e11d48)","showTmRequest()")}
    </div>
  `;
  document.getElementById("tm-pass").addEventListener("keydown", e => { if (e.key === "Enter") doTmLogin(); });
  document.querySelectorAll("#tm-overlay input").forEach(i => i.addEventListener("input", () => clearErr(i)));
}

async function doTmLogin() {
  const idEl = document.getElementById("tm-id");
  const passEl = document.getElementById("tm-pass");
  let err = false;
  if (!idEl.value.trim()) { markErr(idEl); err = true; }
  if (!passEl.value) { markErr(passEl); err = true; }
  if (err) { setMsg("tm-login-msg", "❌ Remplis tous les champs"); return; }

  const btn = document.getElementById("tm-login-btn");
  btn.textContent = "Connexion…"; btn.disabled = true;

  const d = await tmApi("POST", "/api/tourn/login", { identifier: idEl.value.trim(), password: passEl.value });

  btn.textContent = "Se connecter"; btn.disabled = false;

  if (d._serverDown) { setMsg("tm-login-msg", "🔴 Serveur HS — réessayez plus tard"); markErr(idEl); markErr(passEl); return; }
  if (d.success) {
    TM.setToken(d.token);
    TM.setUser(d.user);
    showTmDashboard(d.user);
  } else if (d.message && d.message.includes("suspendu")) {
    showTmBanned(d.bannedReason || "");
  } else {
    setMsg("tm-login-msg", "❌ " + (d.message || "Identifiant ou mot de passe incorrect"));
    markErr(idEl); markErr(passEl);
  }
}

// ═══════════════════════════════════════
// ÉCRAN DEMANDE D'ACCÈS
// ═══════════════════════════════════════
function showTmRequest() {
  _tmContent().innerHTML = `
    <div style="background:#121c30;border:1px solid rgba(76,110,245,.18);border-radius:12px;padding:18px;">
      <div style="font-size:14px;font-weight:700;margin-bottom:14px;color:#c7d2fe;">📝 Demande d'accès</div>
      ${tmInput("req-name","text","Nom complet *")}
      ${tmInput("req-email","email","Email *")}
      ${tmInput("req-phone","text","Numéro de téléphone")}
      ${tmInput("req-discord","text","Discord ID")}
      ${tmInput("req-pass","password","Mot de passe *")}
      <div id="tm-pass-rules" style="font-size:11px;line-height:1.8;margin-bottom:10px;padding:8px 12px;background:#0d1422;border-radius:7px;">
        <div id="r-len" style="color:#475569">❌ 6 caractères minimum</div>
        <div id="r-up"  style="color:#475569">❌ 1 majuscule</div>
        <div id="r-num" style="color:#475569">❌ 1 chiffre</div>
        <div id="r-spe" style="color:#475569">❌ 1 caractère spécial</div>
      </div>
      ${tmInput("req-pass2","password","Confirmer le mot de passe *")}
      <div id="tm-req-msg" style="font-size:12px;margin-bottom:8px;display:none;"></div>
      ${tmBtn("tm-send-btn","Envoyer la demande","linear-gradient(135deg,#be185d,#e11d48)","doTmRequest()")}
      <div onclick="showTmLogin()" style="text-align:center;font-size:12px;color:#4c6ef5;cursor:pointer;margin-top:6px;">← Retour connexion</div>
    </div>
  `;

  const passEl = document.getElementById("req-pass");
  passEl.addEventListener("input", () => {
    const v = passEl.value;
    const set = (id, ok, label) => {
      const el = document.getElementById(id);
      if (el) { el.textContent = (ok ? "✅ " : "❌ ") + label; el.style.color = ok ? "#4ade80" : "#475569"; }
    };
    set("r-len", v.length >= 6, "6 caractères minimum");
    set("r-up",  /[A-Z]/.test(v), "1 majuscule");
    set("r-num", /[0-9]/.test(v), "1 chiffre");
    set("r-spe", /[^a-zA-Z0-9]/.test(v), "1 caractère spécial");
  });
  document.querySelectorAll("#tm-overlay input").forEach(i => i.addEventListener("input", () => clearErr(i)));
}

async function doTmRequest() {
  const fields = ["req-name","req-email","req-phone","req-discord","req-pass","req-pass2"];
  const [nameEl,emailEl,phoneEl,discordEl,passEl,pass2El] = fields.map(id => document.getElementById(id));

  let err = false;
  [nameEl,emailEl,passEl,pass2El].forEach(el => { if (!el.value.trim()) { markErr(el); err = true; } });
  if (err) { setMsg("tm-req-msg","❌ Remplis les champs obligatoires (*)"); return; }

  const pass = passEl.value;
  if (pass.length < 6) { markErr(passEl); setMsg("tm-req-msg","❌ Mot de passe trop court (min 6 car.)"); return; }
  if (!/[A-Z]/.test(pass)) { markErr(passEl); setMsg("tm-req-msg","❌ Mot de passe : au moins 1 majuscule"); return; }
  if (!/[0-9]/.test(pass)) { markErr(passEl); setMsg("tm-req-msg","❌ Mot de passe : au moins 1 chiffre"); return; }
  if (!/[^a-zA-Z0-9]/.test(pass)) { markErr(passEl); setMsg("tm-req-msg","❌ Mot de passe : au moins 1 caractère spécial"); return; }
  if (pass !== pass2El.value) { markErr(pass2El); setMsg("tm-req-msg","❌ Les mots de passe ne correspondent pas"); return; }

  const btn = document.getElementById("tm-send-btn");
  btn.textContent = "Envoi…"; btn.disabled = true;

  const d = await tmApi("POST", "/api/tourn/request", {
    name: nameEl.value.trim(),
    email: emailEl.value.trim(),
    phone: phoneEl.value.trim(),
    discord: discordEl.value.trim(),
    password: pass,
  });

  btn.textContent = "Envoyer la demande"; btn.disabled = false;

  if (d._serverDown) { setMsg("tm-req-msg","🔴 Serveur HS — réessayez plus tard"); return; }
  if (d.success) {
    TM.setRequestId(d.requestId);
    showTmPending("pending", "");
  } else {
    setMsg("tm-req-msg","❌ " + (d.message || "Erreur lors de l'envoi"));
  }
}

// ═══════════════════════════════════════
// ÉCRAN EN ATTENTE
// ═══════════════════════════════════════
function showTmPending(status, message) {
  const isRejected = status === "rejected";
  const isAccepted = status === "accepted";
  _tmContent().innerHTML = `
    <div style="text-align:center;padding:16px 8px;">
      <div style="font-size:42px;margin-bottom:12px">${isRejected ? "❌" : isAccepted ? "✅" : "⏳"}</div>
      <div style="font-size:15px;font-weight:800;color:${isRejected?"#f87171":isAccepted?"#4ade80":"#fbbf24"};margin-bottom:8px">
        ${isRejected ? "Demande refusée" : isAccepted ? "Demande acceptée !" : "Demande en attente"}
      </div>
      <div style="font-size:12px;color:#64748b;line-height:1.6;max-width:280px;margin:0 auto;">
        ${isRejected
          ? (message || "Votre demande n'a pas été retenue. Contactez un administrateur pour plus d'informations.")
          : isAccepted
          ? "Votre demande a été acceptée. Vous pouvez maintenant vous connecter !"
          : "Votre demande a bien été envoyée.<br>Elle est actuellement en cours d'examen.<br>Le délai de traitement peut aller jusqu'à <strong style='color:#fbbf24'>48 heures</strong>."}
      </div>
      ${isAccepted
        ? `<div style="margin-top:14px">${tmBtn("go-login","Se connecter →","#4c6ef5","TM.clearRequestId();showTmLogin()")}</div>`
        : `<div onclick="showTmLogin()" style="margin-top:14px;font-size:12px;color:#4c6ef5;cursor:pointer">← Retour connexion</div>`
      }
    </div>
  `;
}

// ═══════════════════════════════════════
// ÉCRAN BANNI
// ═══════════════════════════════════════
function showTmBanned(reason) {
  _tmContent().innerHTML = `
    <div style="background:rgba(239,68,68,.07);border:1px solid rgba(239,68,68,.2);border-radius:12px;padding:20px;text-align:center;">
      <div style="font-size:32px;margin-bottom:10px">🚫</div>
      <div style="font-weight:700;color:#f87171;font-size:14px;margin-bottom:8px">Compte suspendu</div>
      <div style="font-size:12px;color:#94a3b8;line-height:1.6">${reason || "Votre compte a été suspendu. Contactez un administrateur."}</div>
    </div>
    <div onclick="TM.clearSession();showTmLogin()" style="text-align:center;font-size:12px;color:#4c6ef5;cursor:pointer;margin-top:12px">← Retour connexion</div>
  `;
}

// ═══════════════════════════════════════
// DASHBOARD (après login)
// ═══════════════════════════════════════
function showTmDashboard(user, offline) {
  const roleColor = { superadmin:"#c084fc", admin:"#60a5fa", member:"#4ade80" }[user.role] || "#94a3b8";
  const roleLabel = { superadmin:"Super Admin", admin:"Admin", member:"Membre" }[user.role] || user.role;

  _tmContent().innerHTML = `
    ${offline ? `<div style="background:rgba(245,158,11,.08);border:1px solid rgba(245,158,11,.2);border-radius:8px;padding:8px 12px;font-size:11px;color:#fbbf24;margin-bottom:12px">⚠️ Mode hors-ligne — dernières données connues</div>` : ""}

    <div style="background:#121c30;border:1px solid rgba(76,110,245,.18);border-radius:12px;padding:14px;margin-bottom:12px;display:flex;align-items:center;gap:12px;">
      <div style="width:44px;height:44px;background:linear-gradient(135deg,#1e3a8a,#4c6ef5);border-radius:50%;display:flex;align-items:center;justify-content:center;font-size:18px;font-weight:800;flex-shrink:0">${user.name.charAt(0).toUpperCase()}</div>
      <div style="flex:1;min-width:0">
        <div style="font-weight:800;font-size:14px;color:#e2e8f0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${user.name}</div>
        <div style="font-size:11px;color:#64748b;margin:.1rem 0">${user.email}</div>
        <div style="display:inline-block;padding:2px 8px;border-radius:999px;font-size:10px;font-weight:700;background:${roleColor}18;color:${roleColor};border:1px solid ${roleColor}33">${roleLabel}</div>
      </div>
    </div>

    <div id="tm-matcherino-info" style="background:#121c30;border:1px solid rgba(76,110,245,.18);border-radius:12px;padding:14px;margin-bottom:12px;">
      <div style="font-size:12px;font-weight:700;color:#c7d2fe;margin-bottom:8px">🎮 Matcherino</div>
      <div id="tm-match-status-detail" style="font-size:12px;color:#64748b;">Vérification…</div>
    </div>

    <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-bottom:12px">
      <button onclick="showTmSettings()" style="background:#121c30;border:1px solid rgba(76,110,245,.18);border-radius:10px;padding:12px;color:#c7d2fe;font-size:12px;font-weight:600;cursor:pointer;text-align:left;" onmouseover="this.style.borderColor='rgba(76,110,245,.5)'" onmouseout="this.style.borderColor='rgba(76,110,245,.18)'">⚙️ Paramètres</button>
      <button onclick="doTmLogout()" style="background:rgba(239,68,68,.07);border:1px solid rgba(239,68,68,.18);border-radius:10px;padding:12px;color:#f87171;font-size:12px;font-weight:600;cursor:pointer;" onmouseover="this.style.background='rgba(239,68,68,.13)'" onmouseout="this.style.background='rgba(239,68,68,.07)'">🚪 Déconnexion</button>
    </div>

    <div style="background:#121c30;border:1px solid rgba(76,110,245,.18);border-radius:12px;padding:14px;">
      <div style="font-size:12px;font-weight:700;color:#c7d2fe;margin-bottom:10px">🔗 Liens rapides</div>
      <a href="/sertourn/dashboard.html" target="_blank" style="display:block;padding:9px 12px;background:#0d1422;border-radius:8px;color:#4c6ef5;font-size:12px;text-decoration:none;margin-bottom:6px;border:1px solid rgba(76,110,245,.15)" onmouseover="this.style.borderColor='rgba(76,110,245,.4)'" onmouseout="this.style.borderColor='rgba(76,110,245,.15)'">📊 Panel Administration →</a>
    </div>
  `;

  // Matcherino detail
  setTimeout(() => {
    const mInfo = detectMatcherino();
    const el = document.getElementById("tm-match-status-detail");
    if (el) {
      el.innerHTML = mInfo.connected
        ? `<span style="color:#4ade80;font-weight:700">✅ Connecté</span> — Extension active sur cette page`
        : `<span style="color:#f59e0b;font-weight:700">⚠️ Non connecté</span> — Connectez-vous à Matcherino pour utiliser les outils`;
    }
  }, 300);
}

async function doTmLogout() {
  await tmApi("POST", "/api/tourn/logout");
  TM.clearSession();
  showTmLogin();
}

// ═══════════════════════════════════════
// PARAMÈTRES
// ═══════════════════════════════════════
function showTmSettings() {
  const currentUrl = localStorage.getItem("tm_backend_url") || "";
  _tmContent().innerHTML = `
    <div style="background:#121c30;border:1px solid rgba(76,110,245,.18);border-radius:12px;padding:18px;">
      <div style="font-size:14px;font-weight:700;margin-bottom:14px;color:#c7d2fe;">⚙️ Paramètres</div>
      <div style="font-size:12px;color:#64748b;margin-bottom:6px">URL du backend</div>
      <input id="tm-backend-input" type="text" value="${currentUrl}" placeholder="https://…" style="
        width:100%;padding:9px 12px;box-sizing:border-box;
        background:#0d1422;color:#e2e8f0;border:1.5px solid rgba(76,110,245,.25);
        border-radius:8px;font-size:12px;font-family:inherit;outline:none;margin-bottom:10px;" />
      <div id="tm-settings-msg" style="font-size:11px;margin-bottom:8px;display:none;"></div>
      ${tmBtn("tm-save-settings","Sauvegarder","#4c6ef5","saveTmSettings()")}
      <div onclick="showTmDashboard(TM.getUser())" style="text-align:center;font-size:12px;color:#64748b;cursor:pointer;margin-top:6px">← Retour</div>
    </div>
  `;
}

function saveTmSettings() {
  const val = document.getElementById("tm-backend-input").value.trim();
  if (val) {
    localStorage.setItem("tm_backend_url", val.replace(/\/$/, ""));
    setMsg("tm-settings-msg","✅ URL sauvegardée — rechargez l'extension", true);
  } else {
    localStorage.removeItem("tm_backend_url");
    setMsg("tm-settings-msg","✅ URL réinitialisée aux paramètres par défaut", true);
  }
}
