/* ══════════════════════════════════════════════════════
   DEVMODE BAR — barre de développement injectée
   Disponible uniquement sur le serveur devmode (port 3001)
   ══════════════════════════════════════════════════════ */
(function () {
  if (!window.__DEVMODE__) return;

  // ── Constantes ──────────────────────────────────────
  const API = '';
  const ROLES = ['user','beta_tester','trial_moderateur','moderateur','admin','superadmin','builder'];
  const ROLE_LABELS = {
    user: 'User', beta_tester: 'Bêta', trial_moderateur: 'Trial Modo',
    moderateur: 'Modérateur', admin: 'Admin',
    superadmin: 'Super Admin', builder: 'Builder'
  };

  let devState = {
    currentUser: null,
    users: [],
    pendingCount: 0
  };

  // ── Création de la barre ─────────────────────────────
  const bar = document.createElement('div');
  bar.id = 'devmode-bar';
  bar.innerHTML = `
    <span class="dm-badge">⚙ Dev Mode</span>
    <span class="dm-sep"></span>
    <span class="dm-label">Connecté:</span>
    <div class="dm-user" id="dm-user-info">
      <span class="dm-dot offline" id="dm-dot"></span>
      <span id="dm-username">—</span>
    </div>
    <span class="dm-sep"></span>
    <span class="dm-label">Rôle:</span>
    <select class="dm-sel" id="dm-role-sel" title="Changer le rôle">
      ${ROLES.map(r => `<option value="${r}">${ROLE_LABELS[r]}</option>`).join('')}
    </select>
    <span class="dm-sep"></span>
    <span class="dm-label">Connexion rapide:</span>
    <select class="dm-sel" id="dm-user-sel" title="Se connecter en tant que...">
      <option value="">— Choisir user —</option>
    </select>
    <button class="dm-btn dm-blue" id="dm-login-as">⚡ Login As</button>
    <span class="dm-sep"></span>
    <span id="dm-pending-badge" class="dm-pending none">0 en attente</span>
    <button class="dm-btn dm-green" id="dm-approve-all">✅ Tout approuver</button>
    <button class="dm-btn dm-red" id="dm-reject-all">❌ Tout refuser</button>
    <span class="dm-spacer"></span>
    <span class="dm-label" id="dm-skip-label">Skip vérif:</span>
    <button class="dm-btn" id="dm-skip-btn" title="Activer/désactiver skipVerification">—</button>
    <span class="dm-sep"></span>
    <button class="dm-btn dm-blue" id="dm-reset-db" title="Recharger la DB depuis database.json">🔄 Reset DB</button>
    <a class="dm-btn dm-blue" href="/devmode/panel" target="_blank" title="Ouvrir le panel devmode complet">🔧 Panel</a>
    <button class="dm-btn" id="dm-resync" title="Relancer sync.cjs">⟳ Resync</button>
  `;
  document.body.insertBefore(bar, document.body.firstChild);

  // ── Toast ────────────────────────────────────────────
  function toast(msg, color = '#fbbf24') {
    let t = document.querySelector('.dm-toast');
    if (t) t.remove();
    t = document.createElement('div');
    t.className = 'dm-toast';
    t.style.borderColor = color;
    t.textContent = msg;
    document.body.appendChild(t);
    setTimeout(() => { t.style.opacity = '0'; setTimeout(() => t.remove(), 350); }, 2200);
  }

  // ── Fetch helper ─────────────────────────────────────
  async function api(method, url, body) {
    const opts = { method, headers: { 'Content-Type': 'application/json' } };
    if (body) opts.body = JSON.stringify(body);
    const r = await fetch(API + url, opts);
    return r.json().catch(() => ({}));
  }

  // ── Lire session courante ────────────────────────────
  async function loadCurrentUser() {
    // Toutes les pages n'utilisent pas la même clé : le portail écrit
    // `sessionToken` (+ `token`), Skypointy ne lit que `token`, et un login
    // par lien passe le jeton en `?token=`. Sans ces replis, la barre
    // affichait « — » sur /skypointy alors que l'utilisateur était connecté.
    const urlTok = new URLSearchParams(location.search).get('token');
    const token = urlTok
      || localStorage.getItem('sessionToken') || sessionStorage.getItem('sessionToken')
      || localStorage.getItem('token');
    if (!token) return null;
    if (urlTok) {
      try { localStorage.setItem('token', urlTok); localStorage.setItem('sessionToken', urlTok); } catch {}
    }
    try {
      const r = await fetch('/api/me', { headers: { Authorization: 'Bearer ' + token } });
      if (!r.ok) return null;
      const d = await r.json();
      // /api/me renvoie { success, user, roleMeta } : la barre a besoin du user,
      // pas de l'enveloppe (sinon l'id est undefined → « User introuvable »).
      return d && d.user ? { ...d.user, roleMeta: d.roleMeta || null } : null;
    } catch { return null; }
  }

  // ── Mettre à jour l'UI ───────────────────────────────
  function updateUI() {
    const u = devState.currentUser;
    const dot = document.getElementById('dm-dot');
    const uname = document.getElementById('dm-username');
    const roleSel = document.getElementById('dm-role-sel');
    const badge = document.getElementById('dm-pending-badge');
    const skipBtn = document.getElementById('dm-skip-btn');

    if (u) {
      dot.classList.remove('offline');
      uname.textContent = u.username || u.name || u.email || u.id;
      roleSel.value = u.role || 'user';
      skipBtn.textContent = u.skipVerification ? '✓ ON' : '✗ OFF';
      skipBtn.style.color = u.skipVerification ? '#86efac' : '#fca5a5';
    } else {
      dot.classList.add('offline');
      uname.textContent = '—';
      skipBtn.textContent = '—';
    }

    badge.textContent = devState.pendingCount + ' en attente';
    badge.className = 'dm-pending' + (devState.pendingCount === 0 ? ' none' : '');

    // Peupler le select user
    const uSel = document.getElementById('dm-user-sel');
    const prev = uSel.value;
    uSel.innerHTML = '<option value="">— Choisir user —</option>' +
      devState.users.map(u2 =>
        `<option value="${u2.id}">${u2.username || u2.name} (${u2.role})</option>`
      ).join('');
    if (prev) uSel.value = prev;
  }

  // ── Charger le statut devmode ────────────────────────
  async function loadStatus() {
    try {
      const data = await api('GET', '/devmode/status');
      devState.users = data.users || [];
      devState.pendingCount = data.pendingRequests || 0;
      updateUI();
    } catch(e) { console.warn('[DevBar] Impossible de charger /devmode/status', e); }
  }

  // ── Init ─────────────────────────────────────────────
  async function init() {
    devState.currentUser = await loadCurrentUser();
    await loadStatus();
  }

  // ── Événements ───────────────────────────────────────

  // Changer le rôle
  document.getElementById('dm-role-sel').addEventListener('change', async function() {
    const u = devState.currentUser;
    if (!u) { toast('⚠️ Pas de session — utilisez Login As d\'abord', '#f87171'); this.value = 'user'; return; }
    const role = this.value;
    const res = await api('PUT', '/devmode/role', { userId: u.id, role });
    if (res.ok) {
      devState.currentUser.role = role;
      // Garder le cache local aligné : les pages qui lisent localStorage
      // (user / role) ne doivent pas afficher l'ancien rôle après le reload.
      try {
        localStorage.setItem('role', role);
        const cached = JSON.parse(localStorage.getItem('user') || 'null');
        if (cached) { cached.role = role; localStorage.setItem('user', JSON.stringify(cached)); }
      } catch {}
      toast(`✅ Rôle → ${ROLE_LABELS[role] || role}`);
      updateUI();
      setTimeout(() => location.reload(), 800);
    } else {
      toast('❌ ' + (res.error || 'Erreur'), '#f87171');
    }
  });

  // Login As
  document.getElementById('dm-login-as').addEventListener('click', async () => {
    const sel = document.getElementById('dm-user-sel');
    const userId = sel.value;
    if (!userId) { toast('⚠️ Sélectionnez un utilisateur', '#fbbf24'); return; }
    const res = await api('POST', '/devmode/login-as', { userId });
    if (res.ok && res.token) {
      localStorage.setItem('token', res.token);
      localStorage.setItem('sessionToken', res.token);
      sessionStorage.setItem('sessionToken', res.token);
      if (res.user) {
        localStorage.setItem('role', res.user.role || 'user');
        localStorage.setItem('user', JSON.stringify({ id:res.user.id, name:res.user.username||res.user.name, email:res.user.email, role:res.user.role||'user', services:res.user.services||[] }));
        localStorage.setItem('userData', JSON.stringify(res.user));
        sessionStorage.setItem('userData', JSON.stringify(res.user));
      }
      devState.currentUser = res.user;
      toast(`⚡ Connecté en tant que ${res.user.username || res.user.name}`);
      updateUI();
      setTimeout(() => location.reload(), 700);
    } else {
      toast('❌ ' + (res.error || 'Erreur'), '#f87171');
    }
  });

  // Approve All
  document.getElementById('dm-approve-all').addEventListener('click', async () => {
    const res = await api('POST', '/devmode/approve-all');
    if (res.ok) {
      toast(`✅ ${res.count} demande(s) approuvée(s)`, '#4ade80');
      devState.pendingCount = 0;
      updateUI();
    } else toast('❌ Erreur', '#f87171');
  });

  // Reject All
  document.getElementById('dm-reject-all').addEventListener('click', async () => {
    if (!confirm('Refuser TOUTES les demandes en attente ?')) return;
    const res = await api('POST', '/devmode/reject-all');
    if (res.ok) {
      toast(`❌ ${res.count} demande(s) refusée(s)`, '#f87171');
      devState.pendingCount = 0;
      updateUI();
    } else toast('❌ Erreur', '#f87171');
  });

  // Toggle Skip Verification
  document.getElementById('dm-skip-btn').addEventListener('click', async () => {
    const u = devState.currentUser;
    if (!u) { toast('⚠️ Pas de session', '#fbbf24'); return; }
    const newVal = !u.skipVerification;
    const res = await api('PUT', '/devmode/option', { userId: u.id, option: 'skipVerification', value: newVal });
    if (res.ok) {
      devState.currentUser.skipVerification = newVal;
      toast(newVal ? '✓ Skip vérif activé' : '✗ Skip vérif désactivé');
      updateUI();
    }
  });

  // Reset DB
  document.getElementById('dm-reset-db').addEventListener('click', async () => {
    if (!confirm('Réinitialiser la DB sandbox depuis database.json ?\nToutes les modifications sandbox seront perdues.')) return;
    const res = await api('POST', '/devmode/reset-db');
    if (res.ok) toast('🔄 DB sandbox réinitialisée', '#60a5fa');
    else toast('❌ ' + (res.error || 'Erreur'), '#f87171');
  });

  // Resync
  document.getElementById('dm-resync').addEventListener('click', async () => {
    const res = await api('POST', '/devmode/resync');
    if (res.ok) toast('⟳ Resync effectué — relancez le serveur', '#60a5fa');
    else toast('❌ ' + (res.error || 'Erreur'), '#f87171');
  });

  // ── Actualisation automatique toutes les 15 s ────────
  init();
  setInterval(loadStatus, 15000);
})();
