// Bouton « Avis et suggestion » au-dessus du sélecteur de langue + popup.
// Pas de connexion requise : nom, email et message uniquement.
(function () {
  if (window.__sfFeedbackLoaded) return;
  window.__sfFeedbackLoaded = true;
  function init() {
    if (document.getElementById("sf-fb-open")) return;
    function T(key) {
      try {
        if (window.TAlang && window.TAlang.t) return window.TAlang.t(key) || key;
      } catch (e) {}
      return key;
    }
    var css = document.createElement("style");
    css.textContent =
      "#_lang-bar{display:flex!important;flex-direction:column;align-items:flex-end;gap:.45rem}" +
      "html[dir='rtl'] #_lang-bar{align-items:flex-start}" +
      "#sf-fb-open{display:inline-flex;align-items:center;gap:.35rem;background:linear-gradient(135deg,#2563eb,#7c3aed);color:#fff;border:0;border-radius:999px;padding:.5rem .85rem;font-size:.76rem;font-weight:800;cursor:pointer;box-shadow:0 4px 16px rgba(0,0,0,.45);font-family:inherit;white-space:nowrap;max-width:calc(100vw - 2rem);overflow:hidden;text-overflow:ellipsis}" +
      "#sf-fb-open:hover{filter:brightness(1.1)}" +
      "#sf-fb-overlay{position:fixed;inset:0;z-index:10000;background:rgba(2,6,23,.72);backdrop-filter:blur(6px);display:none;align-items:center;justify-content:center;padding:1rem;box-sizing:border-box;font-family:Inter,system-ui,-apple-system,'Segoe UI',Roboto,Arial,sans-serif}" +
      "#sf-fb-overlay.open{display:flex}" +
      "#sf-feedback{position:relative;width:100%;max-width:560px;max-height:90vh;overflow:auto;padding:1.15rem 1.25rem;border:1px solid rgba(96,165,250,.32);border-radius:16px;background:#0f172a;color:#e2e8f0;font-family:inherit;line-height:1.55;box-sizing:border-box;box-shadow:0 18px 60px rgba(0,0,0,.55)}" +
      "#sf-feedback *{box-sizing:border-box}" +
      "#sf-feedback form{display:block!important;width:100%!important;max-width:100%!important;padding:0!important;margin:0!important;gap:0!important}" +
      "#sf-feedback h2{margin:0 2.2rem .25rem 0;font-size:1.02rem;font-weight:800;color:#f1f5f9;padding-right:2.2rem}" +
      "html[dir='rtl'] #sf-feedback h2{margin:0 0 .25rem 2.2rem;padding-right:0;padding-left:2.2rem}" +
      "#sf-feedback p.sf-fb-sub{margin:0 0 .8rem;font-size:.8rem;color:#94a3b8}" +
      "#sf-fb-close{position:absolute;top:.65rem;inset-inline-end:.65rem;width:2.1rem;height:2.1rem;border-radius:50%;border:1px solid rgba(148,163,184,.3);background:rgba(15,23,42,.9);color:#cbd5e1;font-size:1rem;line-height:1;cursor:pointer;display:inline-flex;align-items:center;justify-content:center;padding:0;font-family:inherit}" +
      "#sf-fb-close:hover{color:#fff;border-color:#60a5fa}" +
      "#sf-feedback .sf-fb-row{display:flex;gap:.6rem;flex-wrap:wrap;margin-bottom:.6rem}" +
      "#sf-feedback input,#sf-feedback textarea{width:100%;background:rgba(2,8,23,.65);border:1px solid rgba(148,163,184,.3);border-radius:10px;color:#e2e8f0;padding:.62rem .75rem;font-size:.86rem;font-family:inherit;outline:none}" +
      "#sf-feedback input:focus,#sf-feedback textarea:focus{border-color:#60a5fa;box-shadow:0 0 0 3px rgba(59,130,246,.15)}" +
      "#sf-feedback .sf-fb-row input{flex:1 1 190px}" +
      "#sf-feedback textarea{min-height:100px;resize:vertical;margin-bottom:.6rem}" +
      "#sf-feedback #sf-fb-submit{background:linear-gradient(135deg,#2563eb,#7c3aed);color:#fff;border:0;border-radius:10px;padding:.62rem 1.15rem;font-weight:800;font-size:.84rem;cursor:pointer;font-family:inherit}" +
      "#sf-feedback #sf-fb-submit:hover{filter:brightness(1.1)}" +
      "#sf-feedback #sf-fb-submit:disabled{opacity:.6;cursor:wait}" +
      "#sf-feedback .sf-fb-msg{font-size:.8rem;margin-top:.55rem;min-height:1.1rem}" +
      "#sf-feedback .sf-fb-msg.ok{color:#4ade80}" +
      "#sf-feedback .sf-fb-msg.err{color:#f87171}" +
      "#sf-feedback .sf-fb-hp{position:absolute;left:0;top:0;width:1px;height:1px;padding:0;margin:0;overflow:hidden;clip-path:inset(50%);white-space:nowrap;border:0;opacity:0;pointer-events:none}" +
      "@media(max-width:480px){#sf-fb-overlay{padding:.65rem}#sf-feedback{padding:1rem .9rem;border-radius:14px}#sf-feedback h2{font-size:.96rem}#sf-fb-open{padding:.42rem .65rem;font-size:.7rem}}";
    document.head.appendChild(css);

    // Bouton au-dessus du bouton de langue (dans #_lang-bar).
    var openBtn = document.createElement("button");
    openBtn.id = "sf-fb-open";
    openBtn.type = "button";
    openBtn.setAttribute("aria-haspopup", "dialog");
    openBtn.setAttribute("aria-controls", "sf-fb-overlay");
    var btnLabel = T("Avis et suggestion");
    openBtn.setAttribute("aria-label", btnLabel);
    openBtn.title = btnLabel;
    openBtn.innerHTML = '<span aria-hidden="true">💬</span><span class="sf-fb-open-label"></span>';
    openBtn.querySelector(".sf-fb-open-label").textContent = btnLabel;
    openBtn.addEventListener("click", function (e) {
      e.stopPropagation();
      openModal();
    });

    // Popup (créée une seule fois, cachée tant qu'elle n'est pas ouverte).
    var overlay = document.createElement("div");
    overlay.id = "sf-fb-overlay";
    overlay.setAttribute("translate", "no");
    overlay.setAttribute("aria-hidden", "true");
    overlay.innerHTML =
      '<section id="sf-feedback" role="dialog" aria-modal="true" aria-labelledby="sf-fb-title">' +
      '<button id="sf-fb-close" type="button" data-sf-i18n-aria="Fermer" data-sf-i18n-title="Fermer">✕</button>' +
      '<h2 id="sf-fb-title"><span aria-hidden="true">💬</span> <span data-sf-i18n="Votre avis ou suggestion"></span></h2>' +
      '<p class="sf-fb-sub" data-sf-i18n="Pas besoin de compte : indiquez votre nom, votre email et votre message. Votre avis nous aide à améliorer SkyFactory."></p>' +
      '<form id="sf-fb-form" novalidate>' +
      '<div class="sf-fb-row">' +
      '<input id="sf-fb-name" name="name" type="text" data-sf-i18n-ph="Votre nom *" data-sf-i18n-aria="Votre nom *" autocomplete="name" maxlength="80" required>' +
      '<input id="sf-fb-email" name="email" type="email" data-sf-i18n-ph="Votre email *" data-sf-i18n-aria="Votre email *" autocomplete="email" maxlength="160" required>' +
      "</div>" +
      '<textarea id="sf-fb-message" name="message" data-sf-i18n-ph="Votre avis ou suggestion… *" data-sf-i18n-aria="Votre avis ou suggestion… *" maxlength="2000" required></textarea>' +
      '<div class="sf-fb-hp" aria-hidden="true"><label>Site web <input id="sf-fb-website" name="website" type="text" tabindex="-1" autocomplete="off"></label></div>' +
      '<button type="submit" id="sf-fb-submit" data-sf-i18n="Envoyer mon avis"></button>' +
      '<div id="sf-fb-msg" class="sf-fb-msg" role="status" aria-live="polite"></div>' +
      "</form>" +
      "</section>";
    document.body.appendChild(overlay);
    // Traduit tout de suite le popup dans la langue actuelle du site.
    overlay.querySelectorAll("[data-sf-i18n]").forEach(function (el) {
      el.textContent = T(el.getAttribute("data-sf-i18n"));
    });
    overlay.querySelectorAll("[data-sf-i18n-ph]").forEach(function (el) {
      el.setAttribute("placeholder", T(el.getAttribute("data-sf-i18n-ph")));
    });
    overlay.querySelectorAll("[data-sf-i18n-aria]").forEach(function (el) {
      el.setAttribute("aria-label", T(el.getAttribute("data-sf-i18n-aria")));
    });
    overlay.querySelectorAll("[data-sf-i18n-title]").forEach(function (el) {
      el.setAttribute("title", T(el.getAttribute("data-sf-i18n-title")));
    });

    var box = overlay.querySelector("#sf-feedback");
    var form = box.querySelector("#sf-fb-form");
    var nameEl = box.querySelector("#sf-fb-name");
    var emailEl = box.querySelector("#sf-fb-email");
    var messageEl = box.querySelector("#sf-fb-message");
    var hpEl = box.querySelector("#sf-fb-website");
    var msg = box.querySelector("#sf-fb-msg");
    var btn = box.querySelector("#sf-fb-submit");
    var closeBtn = box.querySelector("#sf-fb-close");
    var prevOverflow = "";
    var lastFocus = null;

    function setMsg(text, cls) {
      msg.textContent = text;
      msg.className = "sf-fb-msg" + (cls ? " " + cls : "");
    }
    function openModal() {
      lastFocus = document.activeElement;
      prevOverflow = document.body.style.overflow;
      document.body.style.overflow = "hidden";
      overlay.classList.add("open");
      overlay.setAttribute("aria-hidden", "false");
      try { nameEl.focus(); } catch (e) {}
    }
    function closeModal() {
      overlay.classList.remove("open");
      overlay.setAttribute("aria-hidden", "true");
      document.body.style.overflow = prevOverflow;
      try { if (lastFocus && lastFocus.focus) lastFocus.focus(); } catch (e) {}
    }
    function mountButton() {
      var bar = document.getElementById("_lang-bar");
      if (!bar) return false;
      if (openBtn.parentElement !== bar) {
        var lb = bar.querySelector("#_lang-btn");
        if (lb && lb.parentElement === bar) bar.insertBefore(openBtn, lb);
        else bar.appendChild(openBtn);
      }
      return true;
    }
    mountButton();
    var tries = 0;
    var mountTimer = setInterval(function () {
      if (mountButton() || ++tries > 50) clearInterval(mountTimer);
    }, 100);
    // Filet de sécurité si #_lang-bar n'existe pas sur une page.
    setTimeout(function () {
      if (openBtn.parentElement) return;
      var fb = document.createElement("div");
      fb.id = "_sf_fb_fallback";
      fb.style.cssText = "position:fixed;bottom:4.4rem;z-index:9997;" + (document.documentElement.dir === "rtl" ? "left:1rem" : "right:1rem");
      fb.appendChild(openBtn);
      document.body.appendChild(fb);
      clearInterval(mountTimer);
    }, 2000);

    closeBtn.addEventListener("click", closeModal);
    overlay.addEventListener("click", function (e) { if (e.target === overlay) closeModal(); });
    document.addEventListener("keydown", function (e) {
      if (e.key === "Escape" && overlay.classList.contains("open")) closeModal();
    });

    form.addEventListener("submit", function (e) {
      e.preventDefault();
      var name = nameEl.value.trim();
      var email = emailEl.value.trim();
      var message = messageEl.value.trim();
      if (name.length < 2) return setMsg(T("Indiquez votre nom (2 caractères minimum)."), "err");
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) return setMsg(T("Indiquez une adresse email valide."), "err");
      if (message.length < 3) return setMsg(T("Écrivez votre avis ou suggestion."), "err");
      btn.disabled = true;
      btn.textContent = T("Envoi…");
      setMsg("", "");
      fetch("/api/feedback", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: name,
          email: email,
          message: message,
          page: location.pathname + (location.search || ""),
          website: hpEl ? hpEl.value : "",
        }),
      })
        .then(function (r) {
          return r.json().catch(function () { return { success: false }; }).then(function (d) {
            return { status: r.status, data: d || {} };
          });
        })
        .then(function (res) {
          var d = res.data;
          if (d && d.success) {
            setMsg(T("Merci, votre avis a bien été envoyé."), "ok");
            form.reset();
          } else {
            var key = res.status === 429 ? "Trop d'envois. Réessayez dans quelques minutes." : "Envoi impossible pour le moment.";
            setMsg(T(key), "err");
          }
        })
        .catch(function () {
          setMsg(T("Connexion impossible. Réessayez dans un instant."), "err");
        })
        .finally(function () {
          btn.disabled = false;
          btn.textContent = T("Envoyer mon avis");
        });
    });
  }
  // Attendre DOMContentLoaded : lang.js (injecté en fin de page) est alors chargé
  // et window.TAlang.t donne tout de suite les textes dans la langue du site.
  if (document.readyState === "complete") init();
  else document.addEventListener("DOMContentLoaded", init);
})();
