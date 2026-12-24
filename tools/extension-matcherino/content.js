// ── Tournament Manager — Content Script ──
console.log("[TM] Content script chargé");

// Détection de connexion Matcherino
function detectMatcherino() {
  const bodyText = document.body ? document.body.innerText : "";
  const allEls = Array.from(document.querySelectorAll("a, button"));

  const hasLoginBtn = allEls.some(el => {
    const t = (el.innerText || el.textContent || "").toLowerCase().trim();
    return t === "login" || t === "sign in" || t === "log in" || t === "se connecter";
  });
  const hasAvatar = !!document.querySelector('img[alt*="avatar"], img[alt*="Avatar"], [data-testid="user-menu"], [data-testid="avatar"]');
  const hasCreateLink = !!document.querySelector('a[href*="profileId="], a[href*="create-event"], a[href*="createEvent"]');
  const hasUserBtn = allEls.some(el => {
    const t = (el.innerText || el.textContent || "").trim();
    return /^\w+\s*\|/.test(t);
  });

  let score = 0;
  if (hasAvatar) score++;
  if (hasCreateLink) score++;
  if (hasUserBtn) score++;
  if (!hasLoginBtn) score++;

  return {
    connected: score >= 2,
    score,
    hasLoginBtn,
    hasAvatar,
    hasCreateLink,
  };
}

// Injection du bouton dans la navbar Matcherino
function injectButton() {
  if (document.getElementById("tm-btn")) return;

  // Trouver un point d'ancrage fiable
  const faqLink = Array.from(document.querySelectorAll("a")).find(a =>
    (a.textContent || "").trim().toLowerCase() === "faq"
  );
  const navEl = document.querySelector("nav") || document.querySelector("header") || document.body;

  const btn = document.createElement("button");
  btn.id = "tm-btn";
  btn.innerHTML = "🏆 Tournois";
  btn.style.cssText = [
    "background:linear-gradient(135deg,#1a1a2e,#16213e)",
    "color:#4c6ef5",
    "border:1px solid rgba(76,110,245,.4)",
    "border-radius:7px",
    "padding:6px 14px",
    "font-size:13px",
    "font-weight:700",
    "cursor:pointer",
    "font-family:inherit",
    "margin-left:12px",
    "transition:all .2s",
    "z-index:9999",
    "position:relative",
  ].join(";");

  btn.onmouseenter = () => { btn.style.background = "linear-gradient(135deg,#16213e,#0f3460)"; btn.style.borderColor = "rgba(76,110,245,.7)"; };
  btn.onmouseleave = () => { btn.style.background = "linear-gradient(135deg,#1a1a2e,#16213e)"; btn.style.borderColor = "rgba(76,110,245,.4)"; };

  btn.onclick = () => {
    if (window.openTournamentPopup) window.openTournamentPopup();
  };

  if (faqLink && faqLink.parentNode) {
    faqLink.parentNode.insertBefore(btn, faqLink.nextSibling);
  } else {
    navEl.appendChild(btn);
  }

  console.log("[TM] Bouton injecté");
}

// Vérification continue
let _injected = false;
function tryInject() {
  if (!_injected) {
    injectButton();
    if (document.getElementById("tm-btn")) _injected = true;
  }
}

// Premier essai après chargement DOM
if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", () => setTimeout(tryInject, 1500));
} else {
  setTimeout(tryInject, 1500);
}

// Réessais pour SPAs (Matcherino est une SPA React)
setInterval(() => {
  _injected = !!document.getElementById("tm-btn");
  if (!_injected) tryInject();
}, 3000);
