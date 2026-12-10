// Skypointy — compteur de points pour la barre supérieure du site principal.
// Affiche les deux soldes uniquement si l'utilisateur est connecté (règle 4).
// Les valeurs viennent du backend (/api/skypointy/me) — jamais calculées ici.
(function () {
  "use strict";
  if (window.__skypointyWidget) return;
  window.__skypointyWidget = true;

  const STYLE = "skp-widget-style";
  if (!document.getElementById(STYLE)) {
    const s = document.createElement("style");
    s.id = STYLE;
    s.textContent = `
      .skp-w{display:flex;gap:.45rem;align-items:center}
      .skp-w a{display:flex;align-items:center;gap:.35rem;text-decoration:none;font-size:.74rem;font-weight:700;padding:.4rem .65rem;border-radius:9px;border:1px solid;transition:transform .12s;white-space:nowrap}
      .skp-w a:hover{transform:translateY(-1px)}
      .skp-w .w-purch{background:rgba(245,158,11,.09);border-color:rgba(245,158,11,.35);color:#fbbf24}
      .skp-w .w-virt{background:rgba(76,209,55,.08);border-color:rgba(76,209,55,.35);color:#6ee7a0}
      @media (max-width:720px){.skp-w a{font-size:.66rem;padding:.32rem .5rem}}
    `;
    document.head.appendChild(s);
  }

  function token() {
    return localStorage.getItem("token");
  }

  function fmt(n) {
    return Number(n || 0).toLocaleString("fr-FR", { maximumFractionDigits: 2 });
  }

  function api(url) {
    return fetch(url, { headers: { Authorization: "Bearer " + (token() || "") } })
      .then((r) => r.json().catch(() => ({ success: false })))
      .catch(() => ({ success: false }));
  }

  function inject(bal) {
    const target = document.querySelector(".topbar-right") || document.querySelector("header .topbar-right");
    if (!target) return false;
    let box = document.getElementById("skp-widget");
    if (!box) {
      box = document.createElement("div");
      box.id = "skp-widget";
      box.className = "skp-w";
      // Insère avant le bouton de déconnexion s'il existe.
      const logout = target.querySelector("[id*=logout], .btn-red");
      if (logout) target.insertBefore(box, logout);
      else target.appendChild(box);
    }
    box.innerHTML =
      '<a class="w-purch" href="/skypointy#profil" title="Points achetés — acheter, solde, historique">💳 ' +
      fmt(bal.purchased) + "</a>" +
      '<a class="w-virt" href="/skypointy" title="Points virtuels — Skypointy">🟢 ' +
      fmt(bal.virtual) + "</a>";
    return true;
  }

  async function refresh() {
    if (!token()) return;
    const r = await api("/api/skypointy/me");
    if (r.success) inject(r.balances);
  }

  // Attend que la barre du site principal existe (rendu dynamique possible).
  function boot() {
    let tries = 0;
    const iv = setInterval(async () => {
      if (!token()) { clearInterval(iv); return; }
      if (document.querySelector(".topbar-right")) {
        clearInterval(iv);
        await refresh();
        setInterval(refresh, 30000);
      } else if (++tries > 60) clearInterval(iv);
    }, 250);
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot);
  else boot();
})();
