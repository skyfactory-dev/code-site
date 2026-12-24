(function () {
  'use strict';
  const TOKEN_KEY = 'token';
  const getToken = () => localStorage.getItem(TOKEN_KEY);

  function logout() {
    const t = getToken();
    fetch('/api/logout', { method: 'POST', headers: t ? { Authorization: 'Bearer ' + t } : {} })
      .finally(() => { localStorage.removeItem(TOKEN_KEY); window.location.href = '/service.html'; });
  }

  function initials(name) {
    return (name || '?').split(' ').map(w => w[0]).join('').substring(0, 2).toUpperCase();
  }

  function fmtDate(ts) {
    if (!ts) return 'N/A';
    return new Date(ts).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' });
  }

  function roleLabel(r) {
    return r === 'superadmin' ? 'Super Admin' : r === 'admin' ? 'Admin' : 'Membre';
  }

  function injectStyles() {
    if (document.getElementById('pw-styles')) return;
    const s = document.createElement('style');
    s.id = 'pw-styles';
    s.textContent = `
/* ── Profile Widget ── */
.pw-btn{display:flex;align-items:center;gap:.45rem;background:rgba(255,255,255,.06);border:1px solid rgba(255,255,255,.13);border-radius:9px;padding:.32rem .65rem .32rem .32rem;cursor:pointer;transition:all .18s;position:relative;color:#f1f5f9;font-size:.82rem;font-weight:600;font-family:inherit}
.pw-btn:hover{background:rgba(255,255,255,.11);border-color:rgba(255,255,255,.22)}
.pw-av{width:28px;height:28px;border-radius:50%;object-fit:cover;flex-shrink:0;display:block}
.pw-av-init{width:28px;height:28px;border-radius:50%;background:linear-gradient(135deg,#6366f1,#8b5cf6);display:flex;align-items:center;justify-content:center;font-size:.65rem;font-weight:800;color:#fff;flex-shrink:0}
.pw-uname{max-width:88px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}

.pw-drop{position:absolute;top:calc(100% + 8px);right:0;background:#0f172a;border:1px solid rgba(255,255,255,.1);border-radius:14px;min-width:230px;box-shadow:0 20px 60px rgba(0,0,0,.6);z-index:9999;overflow:hidden;animation:pwFade .14s ease}
@keyframes pwFade{from{opacity:0;transform:translateY(-5px)}to{opacity:1;transform:translateY(0)}}
.pw-drop-head{padding:1rem 1rem .85rem;border-bottom:1px solid rgba(255,255,255,.07);display:flex;flex-direction:column;align-items:flex-start;gap:.15rem}
.pw-dav{width:46px;height:46px;border-radius:50%;object-fit:cover;margin-bottom:.45rem;border:2px solid rgba(99,102,241,.35)}
.pw-dav-init{width:46px;height:46px;border-radius:50%;background:linear-gradient(135deg,#6366f1,#8b5cf6);display:flex;align-items:center;justify-content:center;font-size:1.15rem;font-weight:800;color:#fff;margin-bottom:.45rem;border:2px solid rgba(99,102,241,.35)}
.pw-dname{font-size:.9rem;font-weight:800;color:#f1f5f9;line-height:1.2}
.pw-demail{font-size:.73rem;color:#64748b}
.pw-drole{display:inline-block;margin-top:.3rem;padding:.08rem .48rem;border-radius:999px;font-size:.63rem;font-weight:700;background:rgba(99,102,241,.12);color:#818cf8;border:1px solid rgba(99,102,241,.22)}
.pw-drole.admin{background:rgba(245,158,11,.1);color:#fbbf24;border-color:rgba(245,158,11,.22)}
.pw-drole.superadmin{background:rgba(239,68,68,.1);color:#f87171;border-color:rgba(239,68,68,.22)}
.pw-drop-items{padding:.4rem}
.pw-ditem{display:flex;align-items:center;gap:.55rem;padding:.52rem .75rem;border-radius:8px;font-size:.81rem;color:#94a3b8;cursor:pointer;transition:all .14s;text-decoration:none;background:none;border:none;width:100%;font-family:inherit;text-align:left}
.pw-ditem:hover{background:rgba(255,255,255,.06);color:#f1f5f9}
.pw-ditem.danger:hover{background:rgba(239,68,68,.07);color:#f87171}
.pw-dsep{height:1px;background:rgba(255,255,255,.06);margin:.25rem .5rem}

/* ── Modal ── */
.pw-overlay{position:fixed;inset:0;background:rgba(0,0,0,.78);backdrop-filter:blur(7px);z-index:10000;display:flex;align-items:center;justify-content:center;padding:1rem;animation:pwFade .18s ease}
.pw-modal{background:#0f172a;border:1px solid rgba(255,255,255,.1);border-radius:20px;width:100%;max-width:460px;max-height:92vh;overflow-y:auto;box-shadow:0 40px 100px rgba(0,0,0,.7)}
.pw-mhead{display:flex;align-items:center;justify-content:space-between;padding:1.2rem 1.5rem;border-bottom:1px solid rgba(255,255,255,.07)}
.pw-mtitle{font-size:1rem;font-weight:800;color:#f1f5f9}
.pw-mclose{background:rgba(255,255,255,.06);border:none;color:#94a3b8;width:30px;height:30px;border-radius:8px;cursor:pointer;font-size:1rem;display:flex;align-items:center;justify-content:center;transition:all .14s;font-family:inherit}
.pw-mclose:hover{background:rgba(255,255,255,.12);color:#f1f5f9}
.pw-mbody{padding:1.5rem}

.pw-avsec{display:flex;flex-direction:column;align-items:center;gap:.6rem;margin-bottom:1.6rem}
.pw-avwrap{position:relative;cursor:pointer}
.pw-avlg{width:90px;height:90px;border-radius:50%;object-fit:cover;border:3px solid rgba(99,102,241,.35);display:block}
.pw-av-init-lg{width:90px;height:90px;border-radius:50%;background:linear-gradient(135deg,#6366f1,#8b5cf6);display:flex;align-items:center;justify-content:center;font-size:2.1rem;font-weight:800;color:#fff;border:3px solid rgba(99,102,241,.35)}
.pw-aveditbtn{position:absolute;bottom:-1px;right:-1px;width:27px;height:27px;background:#6366f1;border-radius:50%;display:flex;align-items:center;justify-content:center;font-size:.72rem;border:2px solid #0f172a;cursor:pointer;transition:background .15s}
.pw-aveditbtn:hover{background:#4f46e5}
.pw-avhint{font-size:.72rem;color:#475569}
.pw-avinput{display:none}

.pw-field{margin-bottom:.95rem}
.pw-label{display:block;font-size:.72rem;font-weight:700;color:#475569;margin-bottom:.38rem;text-transform:uppercase;letter-spacing:.06em}
.pw-input{width:100%;background:rgba(255,255,255,.04);border:1px solid rgba(255,255,255,.09);border-radius:10px;padding:.62rem .88rem;font-size:.87rem;color:#f1f5f9;font-family:inherit;transition:border-color .18s;outline:none;resize:none}
.pw-input:focus{border-color:rgba(99,102,241,.5);background:rgba(99,102,241,.04)}
.pw-input[readonly]{color:#475569;cursor:default}
textarea.pw-input{min-height:76px;max-height:140px;resize:vertical}
.pw-savebtn{width:100%;padding:.72rem;background:linear-gradient(135deg,#4f46e5,#6366f1);border:none;border-radius:11px;color:#fff;font-size:.88rem;font-weight:700;font-family:inherit;cursor:pointer;transition:all .18s;margin-top:.4rem}
.pw-savebtn:hover:not(:disabled){opacity:.9;transform:translateY(-1px)}
.pw-savebtn:disabled{opacity:.45;cursor:not-allowed;transform:none}

/* ── Toast ── */
.pw-toast{position:fixed;bottom:1.5rem;right:1.5rem;background:#1e293b;border:1px solid rgba(255,255,255,.12);border-radius:12px;padding:.7rem 1.2rem;font-size:.82rem;color:#f1f5f9;z-index:99999;animation:pwFade .18s ease;box-shadow:0 8px 28px rgba(0,0,0,.45);max-width:320px}
.pw-toast.ok{border-color:rgba(16,185,129,.35);color:#34d399}
.pw-toast.err{border-color:rgba(239,68,68,.35);color:#f87171}
`;
    document.head.appendChild(s);
  }

  function toast(msg, type) {
    const t = document.createElement('div');
    t.className = 'pw-toast ' + (type || 'ok');
    t.textContent = msg;
    document.body.appendChild(t);
    setTimeout(() => t.remove(), 3200);
  }

  function avHtml(user, size) {
    if (size === 'sm') {
      return user.avatar
        ? `<img src="${user.avatar}" class="pw-av" alt="${user.name}">`
        : `<div class="pw-av-init">${initials(user.name)}</div>`;
    }
    if (size === 'md') {
      return user.avatar
        ? `<img src="${user.avatar}" class="pw-dav" alt="${user.name}">`
        : `<div class="pw-dav-init">${initials(user.name)}</div>`;
    }
    return user.avatar
      ? `<img src="${user.avatar}" id="pw-av-preview" class="pw-avlg" alt="${user.name}">`
      : `<div id="pw-av-preview" class="pw-av-init-lg">${initials(user.name)}</div>`;
  }

  function buildNavWidget(user) {
    const wrap = document.createElement('div');
    wrap.style.cssText = 'position:relative;display:inline-flex;align-items:center;';

    const roleIcon = user.role === 'superadmin' ? '👑 ' : user.role === 'admin' ? '🛡️ ' : '';
    const rc = user.role === 'superadmin' ? 'superadmin' : user.role === 'admin' ? 'admin' : '';

    const btn = document.createElement('button');
    btn.className = 'pw-btn';
    btn.innerHTML = avHtml(user, 'sm') + `<span class="pw-uname">${roleIcon}${user.name}</span>`;

    const drop = document.createElement('div');
    drop.className = 'pw-drop';
    drop.style.display = 'none';
    drop.innerHTML = `
      <div class="pw-drop-head">
        ${avHtml(user, 'md')}
        <div class="pw-dname">${user.name}</div>
        <div class="pw-demail">${user.email}</div>
        <span class="pw-drole ${rc}">${roleLabel(user.role)}</span>
      </div>
      <div class="pw-drop-items">
        <button class="pw-ditem" data-pw="edit">✏️&nbsp; Modifier mon profil</button>
        <button class="pw-ditem" data-pw="sec">🔐&nbsp; Sécurité du compte</button>
        <div class="pw-dsep"></div>
        <button class="pw-ditem danger" data-pw="logout">🚪&nbsp; Se déconnecter</button>
      </div>`;

    wrap.appendChild(btn);
    wrap.appendChild(drop);

    btn.addEventListener('click', e => { e.stopPropagation(); drop.style.display = drop.style.display === 'none' ? 'block' : 'none'; });
    document.addEventListener('click', () => { drop.style.display = 'none'; });
    drop.addEventListener('click', e => {
      const action = e.target.closest('[data-pw]')?.dataset.pw;
      if (action === 'edit')   { e.preventDefault(); openModal(user); drop.style.display = 'none'; }
      if (action === 'sec')    { e.preventDefault(); window.location.href = '/security.html'; }
      if (action === 'logout') { e.preventDefault(); logout(); }
    });

    return wrap;
  }

  function openModal(user) {
    document.getElementById('pw-modal')?.remove();

    const overlay = document.createElement('div');
    overlay.className = 'pw-overlay';
    overlay.id = 'pw-modal';

    overlay.innerHTML = `
      <div class="pw-modal">
        <div class="pw-mhead">
          <span class="pw-mtitle">👤 Mon profil</span>
          <button class="pw-mclose" id="pw-mclose">✕</button>
        </div>
        <div class="pw-mbody">
          <div class="pw-avsec">
            <div class="pw-avwrap" id="pw-avwrap">
              ${avHtml(user, 'lg')}
              <div class="pw-aveditbtn">📷</div>
            </div>
            <span class="pw-avhint">Cliquer pour changer la photo · max 500 KB</span>
            <input type="file" id="pw-avinput" class="pw-avinput" accept="image/*">
          </div>

          <div class="pw-field">
            <label class="pw-label">Nom d'affichage</label>
            <input id="pw-fname" class="pw-input" type="text" value="${user.name}" maxlength="50">
          </div>
          <div class="pw-field">
            <label class="pw-label">Biographie</label>
            <textarea id="pw-fbio" class="pw-input" maxlength="300" placeholder="Décrivez-vous en quelques mots…">${user.bio || ''}</textarea>
          </div>
          <div class="pw-field">
            <label class="pw-label">Email</label>
            <input class="pw-input" type="text" value="${user.email}" readonly>
          </div>
          <div class="pw-field">
            <label class="pw-label">Rôle</label>
            <input class="pw-input" type="text" value="${roleLabel(user.role)}" readonly>
          </div>
          <div class="pw-field">
            <label class="pw-label">Membre depuis</label>
            <input class="pw-input" type="text" value="${fmtDate(user.createdAt)}" readonly>
          </div>
          <div class="pw-field" style="background:rgba(255,255,255,.03);border:1px solid rgba(255,255,255,.09);border-radius:10px;padding:.7rem .85rem">
            <label style="display:flex;align-items:flex-start;gap:.6rem;cursor:pointer">
              <input type="checkbox" id="pw-reqcode" ${user.requireCode ? 'checked' : ''} style="width:16px;height:16px;margin-top:2px;accent-color:#6366f1;cursor:pointer">
              <span style="color:#e2e8f0;font-size:.84rem;font-weight:600;line-height:1.4">🔐 Exiger un code de vérification à la connexion</span>
            </label>
            <p style="font-size:.72rem;color:#64748b;line-height:1.5;margin:.45rem 0 0 1.55rem">Un code à 6 chiffres sera envoyé par email à chaque connexion. Désactivé par défaut — chacun peut le gérer sur son compte, les admins peuvent le modifier.</p>
          </div>
          <button id="pw-fsave" class="pw-savebtn">💾 Sauvegarder les modifications</button>
        </div>
      </div>`;

    document.body.appendChild(overlay);

    let newAvatar = null;

    document.getElementById('pw-avwrap').addEventListener('click', () => document.getElementById('pw-avinput').click());
    document.getElementById('pw-mclose').addEventListener('click', () => overlay.remove());
    overlay.addEventListener('click', e => { if (e.target === overlay) overlay.remove(); });

    document.getElementById('pw-avinput').addEventListener('change', e => {
      const file = e.target.files[0];
      if (!file) return;
      if (file.size > 520000) { toast('❌ Image trop lourde (max 500 KB)', 'err'); return; }
      const reader = new FileReader();
      reader.onload = ev => {
        newAvatar = ev.target.result;
        const prev = document.getElementById('pw-av-preview');
        const img = Object.assign(document.createElement('img'), { src: newAvatar, id: 'pw-av-preview', className: 'pw-avlg', alt: 'Aperçu' });
        prev.replaceWith(img);
        toast('📷 Photo prête — sauvegardez pour confirmer', 'ok');
      };
      reader.readAsDataURL(file);
    });

    document.getElementById('pw-fsave').addEventListener('click', async () => {
      const btn = document.getElementById('pw-fsave');
      btn.disabled = true;
      btn.textContent = '⏳ Sauvegarde en cours…';
      const token = getToken();
      const headers = { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token };

      try {
        const r1 = await fetch('/api/me', {
          method: 'PUT',
          headers,
          body: JSON.stringify({
            name: document.getElementById('pw-fname').value.trim(),
            bio: document.getElementById('pw-fbio').value.trim(),
            requireCode: document.getElementById('pw-reqcode').checked
          })
        });
        const d1 = await r1.json();
        if (!d1.success) throw new Error(d1.message || 'Erreur profil');

        if (newAvatar) {
          const r2 = await fetch('/api/me/avatar', {
            method: 'POST',
            headers,
            body: JSON.stringify({ avatar: newAvatar })
          });
          const d2 = await r2.json();
          if (!d2.success) throw new Error(d2.message || 'Erreur avatar');
        }

        toast('✅ Profil mis à jour !', 'ok');
        overlay.remove();
        setTimeout(() => window.location.reload(), 900);
      } catch (err) {
        toast('❌ ' + err.message, 'err');
        btn.disabled = false;
        btn.textContent = '💾 Sauvegarder les modifications';
      }
    });
  }

  async function init() {
    const token = getToken();
    if (!token) return;

    let data;
    try {
      const res = await fetch('/api/me', { headers: { Authorization: 'Bearer ' + token } });
      if (!res.ok) { if (res.status === 401) localStorage.removeItem(TOKEN_KEY); return; }
      data = await res.json();
      if (!data.success) { localStorage.removeItem(TOKEN_KEY); return; }
    } catch { return; }

    const user = data.user;
    injectStyles();

    const nav = document.querySelector('nav');
    if (!nav) return;

    const allNavBtns = Array.from(nav.querySelectorAll('a.nav-btn'));
    let loginEl = allNavBtns.length
      ? allNavBtns[0]
      : Array.from(nav.querySelectorAll('a')).find(a => /login|connexion|accéder/i.test(a.href + a.textContent));

    if (loginEl) {
      const widget = buildNavWidget(user);
      loginEl.parentNode.insertBefore(widget, loginEl);
      allNavBtns.forEach(el => { el.style.display = 'none'; });
      if (!allNavBtns.length) loginEl.style.display = 'none';
    }
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
