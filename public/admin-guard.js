/**
 * admin-guard.js — Garde d'accès universel pour tous les panels admin.
 * Usage: <script src="/admin-guard.js" data-guard="admin"></script>
 * Rôles valides: user | trial_moderateur | moderateur | admin | superadmin | builder
 */
(function () {
  'use strict';

  // Aligné sur services/roles.js : utilisateur < bêta < trial modo < modo <
  // admin < super admin = builder.
  const ROLE_LEVEL = {
    user:             0,
    beta_tester:      1,
    trial_moderateur: 2,
    moderateur:       3,
    admin:            4,
    superadmin:       5,
    builder:          5
  };
  const ROLE_LABELS = {
    user: 'Utilisateur', beta_tester: 'Beta Testeur', trial_moderateur: 'Trial Modo',
    moderateur: 'Modo', admin: 'Admin', superadmin: 'Super Admin', builder: 'Builder'
  };
  const ROLE_COLORS = {
    user: '#94a3b8', beta_tester: '#67e8f9', trial_moderateur: '#6ee7b7',
    moderateur: '#4ade80', admin: '#60a5fa', superadmin: '#fbbf24', builder: '#c084fc'
  };
  // Niveau requis par action marquée [data-need="…"].
  const NEED_LEVEL = {
    trial: 2, modo: 3, admin: 4, super: 5,
    ban: 4, manageUsers: 4, manageServices: 4, manageStaff: 4,
    manageRoles: 5, manageEnv: 5, builderStudio: 5
  };

  // Applique le rôle à l'interface : bandeau, lecture seule, actions masquées.
  function applyRoleUI(user, meta) {
    const role = user.role || 'user';
    const lvl = meta && typeof meta.level === 'number' ? meta.level : (ROLE_LEVEL[role] || 0);
    const label = (meta && meta.label) || ROLE_LABELS[role] || role;
    const color = (meta && meta.color) || ROLE_COLORS[role] || '#94a3b8';
    const readonly = !!(meta && meta.readonly);

    document.querySelectorAll('[data-need]').forEach((el) => {
      const need = NEED_LEVEL[el.getAttribute('data-need')] ?? 4;
      if (lvl < need) el.style.display = 'none';
    });
    if (readonly) {
      document.body.classList.add('role-readonly');
      document.querySelectorAll('[data-danger], .btn-danger, button.danger').forEach((el) => (el.style.display = 'none'));
    }

    const chip = document.createElement('div');
    chip.id = 'role-ribbon';
    chip.style.cssText = 'position:fixed;right:14px;bottom:14px;z-index:99998;display:flex;align-items:center;gap:.45rem;' +
      'background:#0f172a;border:1px solid ' + color + '55;color:' + color + ';border-radius:999px;' +
      'padding:.4rem .8rem;font:700 12px Inter,system-ui,sans-serif;box-shadow:0 8px 24px rgba(0,0,0,.4)';
    chip.innerHTML = `<span>${{ beta_tester: '🧪', trial_moderateur: '🔰', moderateur: '🎭', admin: '🛡️', superadmin: '👑', builder: '🧱' }[role] || '👤'}</span>` +
      `<span>${label}</span>` + (readonly ? '<span style="opacity:.8;font-weight:600">· lecture seule</span>' : '');
    document.body.appendChild(chip);
  }

  function getRequiredRole() {
    const scripts = document.querySelectorAll('script[data-guard]');
    const s = scripts[scripts.length - 1];
    return s ? s.getAttribute('data-guard') : 'admin';
  }

  function showBlocked(msg) {
    // Masquer le contenu existant immédiatement
    document.documentElement.style.overflow = 'hidden';
    document.body && (document.body.style.visibility = 'hidden');

    const overlay = document.createElement('div');
    overlay.id = 'guard-overlay';
    overlay.style.cssText = [
      'position:fixed;inset:0;z-index:2147483647',
      'background:rgba(0,0,0,.92)',
      'backdrop-filter:blur(14px)',
      'display:flex;align-items:center;justify-content:center',
      'font-family:Inter,-apple-system,sans-serif'
    ].join(';');

    overlay.innerHTML = `
<style>
@import url('https://fonts.googleapis.com/css2?family=Inter:wght@400;600;700;800&display=swap');
@keyframes guardIn{from{opacity:0;transform:scale(.88) translateY(12px)}to{opacity:1;transform:scale(1) translateY(0)}}
@keyframes barFill{from{width:0}to{width:100%}}
#guard-box{background:#0f172a;border:1px solid rgba(239,68,68,.35);border-radius:20px;padding:2.5rem 2.2rem;text-align:center;max-width:400px;width:90%;animation:guardIn .28s cubic-bezier(.34,1.56,.64,1) both}
#guard-icon{font-size:3.5rem;margin-bottom:1.1rem;display:block}
#guard-title{color:#f1f5f9;font-size:1.1rem;font-weight:800;margin-bottom:.55rem}
#guard-msg{color:#64748b;font-size:.82rem;line-height:1.65;margin-bottom:1.6rem}
#guard-msg strong{color:#94a3b8}
#guard-bar-wrap{width:100%;height:3px;background:rgba(255,255,255,.07);border-radius:99px;overflow:hidden;margin-bottom:.75rem}
#guard-bar{height:100%;background:linear-gradient(90deg,#ef4444,#f87171);border-radius:99px;width:0%;animation:barFill 2.4s linear 0.1s forwards}
#guard-sub{font-size:.7rem;color:#334155}
</style>
<div id="guard-box">
  <span id="guard-icon">🔒</span>
  <div id="guard-title">Zone non autorisée</div>
  <div id="guard-msg">${msg}</div>
  <div id="guard-bar-wrap"><div id="guard-bar"></div></div>
  <div id="guard-sub">Redirection vers l'accueil dans quelques secondes…</div>
</div>`;

    if (document.body) {
      document.body.style.visibility = 'visible';
      document.body.appendChild(overlay);
    } else {
      document.addEventListener('DOMContentLoaded', () => {
        document.body.style.visibility = 'visible';
        document.body.appendChild(overlay);
      });
    }

    setTimeout(() => { window.location.replace('/service.html'); }, 2700);
  }

  async function run() {
    const token = localStorage.getItem('token');

    if (!token) {
      showBlocked('Aucune session active.<br>Veuillez vous <strong>connecter</strong> pour accéder à cette zone.');
      return;
    }

    let user, meta = null;
    try {
      const r = await fetch('/api/me', { headers: { Authorization: 'Bearer ' + token } });
      if (r.status === 401 || r.status === 403) {
        localStorage.removeItem('token');
        showBlocked('Votre session est <strong>invalide ou expirée</strong>.<br>Reconnectez-vous pour continuer.');
        return;
      }
      const d = await r.json();
      if (!d.success) {
        localStorage.removeItem('token');
        showBlocked('Session <strong>invalide</strong>. Reconnectez-vous.');
        return;
      }
      user = d.user;
      meta = d.roleMeta || null;
    } catch {
      showBlocked('Impossible de <strong>contacter le serveur</strong>.<br>Vérifiez votre connexion.');
      return;
    }

    const required    = getRequiredRole();
    const userLevel   = (meta && typeof meta.level === 'number') ? meta.level : (ROLE_LEVEL[user.role] ?? 0);
    const needLevel   = ROLE_LEVEL[required]      ?? 4;

    if (userLevel < needLevel) {
      showBlocked(
        `Cette zone est réservée aux <strong>${ROLE_LABELS[required] || required}</strong>.<br>` +
        `Votre rôle actuel : <strong>${ROLE_LABELS[user.role] || user.role}</strong>.`
      );
      return;
    }

    // ✅ Accès accordé — l'interface s'adapte au rôle (lecture seule incluse).
    window.__guard = { user, role: user.role, meta, level: userLevel };
    window.__currentUser = user;
    applyRoleUI(user, meta);
    document.dispatchEvent(new CustomEvent('guard:ready', { detail: user }));
  }

  // Exécution immédiate
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', run);
  } else {
    run();
  }
})();
