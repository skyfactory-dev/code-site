/**
 * acttd-widget.js — Statuts de service ACTTD (polling silencieux, 60 s).
 *
 * Le rythme est lent pour rester sous la limite SnapDeploy (100 req/min/IP) :
 * 60 s, pause quand l'onglet est caché, et recul long après une erreur ou un 429.
 *
 *  - `status.sites[service]` ≠ active  → overlay plein écran sur tout le service
 *  - `status.buttons[key]` ≠ active    → [data-acttd="key"] verrouillé (popup)
 *
 * La détection du service vient du catalogue renvoyé par /api/acttd
 * (services/acttd.js), donc ajouter un service ne demande aucune modification ici.
 * Les pages admin/portal sont volontairement exclues : le staff doit garder l'accès.
 */
(function () {
  'use strict';

  const p = window.location.pathname;
  if (p.includes('admin') || p.includes('portal')) return;

  // Repli local si /api/acttd ne fournit pas de catalogue.
  const FALLBACK_PATHS = {
    patience: ['/patience'],
    skybot: ['/skybot'],
    sertourn: ['/tournely'],
    acting: ['/acting'],
    skweby: ['/skweby'],
    skypointy: ['/skypointy'],
    skymail: ['/mail', '/skymail'],
    skyads: ['/annonceur.html', '/publisher.html'],
  };

  let lastState = null;
  let overlayEl = null;
  let service = null;
  let catalogue = null;

  function detectService(status) {
    const sites = (status && status.catalogue) || catalogue;
    if (Array.isArray(sites) && sites.length) {
      catalogue = sites;
      for (const s of sites) {
        if (!s || !Array.isArray(s.paths)) continue;
        for (const prefix of s.paths) {
          if (s.exact ? p === prefix : p === prefix || p.startsWith(prefix + '/') || p.startsWith(prefix))
            return s.key;
        }
      }
      return null;
    }
    for (const [key, prefixes] of Object.entries(FALLBACK_PATHS)) {
      for (const prefix of prefixes) {
        if (p === prefix || p.startsWith(prefix + '/') || p.startsWith(prefix)) return key;
      }
    }
    if (p === '/' || p === '/index.html' || p === '/service.html') return 'main';
    return null;
  }

  // ── Popup « indisponible » ──
  function showUnavailablePopup(state) {
    const existing = document.getElementById('__acttd_popup');
    if (existing) existing.remove();

    const msgs = {
      lock: { icon: '🔒', title: 'Accès verrouillé', desc: 'Ce service est actuellement verrouillé et indisponible.' },
      soon: { icon: '⏳', title: 'Bientôt disponible', desc: 'Ce service ouvrira très prochainement.' },
      maintenance: { icon: '🔧', title: 'En maintenance', desc: 'Ce service est temporairement indisponible. Revenez plus tard.' },
    };
    const cfg = msgs[state] || msgs.lock;
    const colors = { lock: '#ef4444', soon: '#3b82f6', maintenance: '#f59e0b' };
    const col = colors[state] || '#ef4444';

    const popup = document.createElement('div');
    popup.id = '__acttd_popup';
    popup.style.cssText = `
      position:fixed;top:50%;left:50%;transform:translate(-50%,-50%) scale(.94);
      z-index:2147483646;background:#0f172a;border:1px solid ${col}44;
      border-radius:16px;padding:1.5rem 1.75rem;max-width:320px;width:90%;
      font-family:Inter,system-ui,sans-serif;text-align:center;
      box-shadow:0 20px 60px rgba(0,0,0,.7);
      animation:__acttd_pop .2s ease forwards;
    `;
    popup.innerHTML = `
      <style>
        @keyframes __acttd_pop{to{transform:translate(-50%,-50%) scale(1);opacity:1}}
      </style>
      <div style="font-size:2rem;margin-bottom:.75rem">${cfg.icon}</div>
      <div style="font-size:.97rem;font-weight:800;color:#f1f5f9;margin-bottom:.45rem">${cfg.title}</div>
      <div style="font-size:.8rem;color:#64748b;line-height:1.6;margin-bottom:1.1rem">${cfg.desc}</div>
      <button id="__acttd_popup_close"
        style="padding:.5rem 1.4rem;background:${col}22;border:1px solid ${col}55;
        border-radius:9px;color:${col};font-size:.82rem;font-weight:700;cursor:pointer;
        font-family:inherit;transition:background .15s">
        OK
      </button>
    `;

    const backdrop = document.createElement('div');
    backdrop.id = '__acttd_backdrop';
    backdrop.style.cssText = 'position:fixed;inset:0;z-index:2147483645;background:rgba(0,0,0,.5);backdrop-filter:blur(4px)';

    function closePopup() {
      popup.remove();
      backdrop.remove();
    }
    backdrop.addEventListener('click', closePopup);
    document.body.appendChild(backdrop);
    document.body.appendChild(popup);
    const closeBtn = document.getElementById('__acttd_popup_close');
    if (closeBtn) closeBtn.addEventListener('click', closePopup);
    setTimeout(closePopup, 6000);
  }

  // ── Overlay plein écran ──
  function showOverlay(state) {
    if (overlayEl) return;
    const cfg = {
      soon: { icon: '⏳', title: 'Bientôt disponible', desc: 'Ce service sera disponible très prochainement. Revenez plus tard.', color: '#3b82f6', bg: '#0a1628' },
      maintenance: { icon: '🔧', title: 'Maintenance en cours', desc: 'Service temporairement indisponible. Nous revenons très vite.', color: '#f59e0b', bg: '#1a0e00' },
      lock: { icon: '🔒', title: 'Accès verrouillé', desc: 'Ce service est verrouillé. Contactez un administrateur pour y accéder.', color: '#ef4444', bg: '#1a0000' },
    };
    const c = cfg[state] || cfg.maintenance;
    document.documentElement.style.overflow = 'hidden';
    document.body.style.overflow = 'hidden';
    overlayEl = document.createElement('div');
    overlayEl.id = '__acttd_overlay';
    overlayEl.style.cssText = `
      position:fixed;inset:0;z-index:2147483647;background:${c.bg};
      display:flex;flex-direction:column;align-items:center;justify-content:center;
      text-align:center;padding:2rem;font-family:Inter,system-ui,sans-serif;
      animation:__acttd_fadein .4s ease;
    `;
    overlayEl.innerHTML = `
      <style>@keyframes __acttd_fadein{from{opacity:0;transform:scale(.96)}to{opacity:1;transform:scale(1)}}</style>
      <div style="width:80px;height:80px;border-radius:20px;background:rgba(255,255,255,.06);display:flex;align-items:center;justify-content:center;font-size:2.5rem;margin-bottom:1.5rem;border:1px solid rgba(255,255,255,.1)">${c.icon}</div>
      <h1 style="color:#f1f5f9;font-size:1.6rem;font-weight:900;margin-bottom:.65rem;letter-spacing:-.02em">${c.title}</h1>
      <p style="color:rgba(226,232,240,.55);font-size:.9rem;max-width:400px;line-height:1.7;margin-bottom:2rem">${c.desc}</p>
      <div style="display:flex;gap:.5rem;align-items:center;background:rgba(255,255,255,.04);border:1px solid rgba(255,255,255,.08);border-radius:999px;padding:.45rem 1.1rem;font-size:.75rem;color:rgba(226,232,240,.4)">
        <span style="width:7px;height:7px;border-radius:50%;background:${c.color};box-shadow:0 0 8px ${c.color};flex-shrink:0"></span>
        Statut : <strong style="color:${c.color};margin-left:.2rem">${state.charAt(0).toUpperCase() + state.slice(1)}</strong>
      </div>
    `;
    document.body.appendChild(overlayEl);
  }

  function hideOverlay() {
    if (!overlayEl) return;
    overlayEl.remove();
    overlayEl = null;
    document.documentElement.style.overflow = '';
    document.body.style.overflow = '';
  }

  // ── Verrouiller un élément data-acttd (reste cliquable → popup) ──
  function _lockBtn(el, state) {
    if (el.dataset.acttdState === state) return;
    el.dataset.acttdState = state;

    const icons = { lock: '🔒', soon: '⏳', maintenance: '🔧' };
    el.style.opacity = '0.55';
    el.style.cursor = 'not-allowed';

    let iconSpan = el.querySelector('.__acttd_icon');
    if (!iconSpan) {
      iconSpan = document.createElement('span');
      iconSpan.className = '__acttd_icon';
      iconSpan.style.cssText = 'font-size:.85em;vertical-align:middle;margin-left:.35em;pointer-events:none';
      el.appendChild(iconSpan);
    }
    iconSpan.textContent = icons[state] || '🔒';

    if (el._acttdOrigClick === undefined) {
      el._acttdOrigClick = el.onclick || null;
      el._acttdOrigHref = el.tagName === 'A' ? el.getAttribute('href') : null;
    }
    el.onclick = (e) => {
      e.preventDefault();
      e.stopImmediatePropagation();
      showUnavailablePopup(el.dataset.acttdState);
    };
    if (el.tagName === 'A') el.removeAttribute('href');
  }

  // ── Réactiver un élément data-acttd ──
  function _unlockBtn(el) {
    if (!el.dataset.acttdState || el.dataset.acttdState === 'active') return;
    el.dataset.acttdState = 'active';
    el.style.opacity = '';
    el.style.cursor = '';
    const icon = el.querySelector('.__acttd_icon');
    if (icon) icon.remove();
    if (el._acttdOrigClick !== undefined) {
      el.onclick = el._acttdOrigClick;
      el._acttdOrigClick = undefined;
    }
    if (el._acttdOrigHref && el.tagName === 'A') el.setAttribute('href', el._acttdOrigHref);
  }

  // ── Mettre à jour tous les éléments data-acttd ──
  function _updateButtons(buttons) {
    if (!buttons) return;
    document.querySelectorAll('[data-acttd]').forEach((el) => {
      const st = buttons[el.dataset.acttd];
      if (st && st !== 'active') _lockBtn(el, st);
      else _unlockBtn(el);
    });
  }

  // ── Vérification silencieuse ──
  async function checkStatus() {
    try {
      const r = await fetch('/api/acttd', { cache: 'no-cache' });
      if (r.status === 429) return false; // limite de l'hébergeur : recul
      if (!r.ok) return false;
      const status = await r.json();

      service = service || detectService(status);
      if (service && status.sites) {
        const state = status.sites[service];
        if (state && state !== 'active') {
          if (lastState !== state) {
            lastState = state;
            showOverlay(state);
          }
        } else if (lastState && lastState !== 'active') {
          lastState = 'active';
          hideOverlay();
        } else if (lastState === null) {
          lastState = state || 'active';
        }
      } else if (lastState === null) {
        lastState = 'active';
      }

      _updateButtons(status.buttons);

      // Si le service n'était pas encore connu, retenter la détection au prochain
      // passage (pages SPA dont l'URL change sans rechargement).
      if (!service) service = detectService(status);
      return true;
    } catch {
      /* silencieux : le site doit rester utilisable si l'API est indisponible */
      return false;
    }
  }

  // ── Boucle de vérification ──
  // 60 s suffit pour un statut de service. Après une erreur ou un 429, on
  // attend 3 min : sinon chaque onglet relance la limite de l'hébergeur.
  const POLL_OK = 60000;
  const POLL_BACKOFF = 180000;
  let timer = null;

  function schedule(delay) {
    if (timer) clearTimeout(timer);
    timer = null;
    if (document.hidden) return; // pas d'appel réseau en arrière-plan
    timer = setTimeout(async () => {
      const ok = await checkStatus();
      schedule(ok ? POLL_OK : POLL_BACKOFF);
    }, delay);
  }

  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      if (timer) clearTimeout(timer);
      timer = null;
    } else {
      schedule(0); // un seul appel au retour sur l'onglet
    }
  });

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => schedule(0));
  } else {
    schedule(0);
  }
})();
