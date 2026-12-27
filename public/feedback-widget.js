// Widget « Avis & suggestion » — ajouté en bas des pages publiques SkyFactory.
// Pas de connexion requise : nom, email et message uniquement.
(function () {
  if (window.__sfFeedbackLoaded) return;
  window.__sfFeedbackLoaded = true;
  function init() {
    if (document.getElementById("sf-feedback")) return;
    var css = document.createElement("style");
    css.textContent =
      "#sf-feedback{width:min(760px,calc(100% - 2rem));max-width:760px;margin:2.4rem auto 1.6rem;padding:1.15rem 1.25rem;border:1px solid rgba(96,165,250,.28);border-radius:16px;background:rgba(15,23,42,.72);color:#e2e8f0;font-family:Inter,system-ui,-apple-system,'Segoe UI',Roboto,Arial,sans-serif;line-height:1.55;box-sizing:border-box}" +
      "#sf-feedback *{box-sizing:border-box}" +
      "#sf-feedback form{display:block!important;width:100%!important;max-width:100%!important;padding:0!important;margin:0!important;gap:0!important}" +
      "#sf-feedback h2{margin:0 0 .25rem;font-size:1.02rem;font-weight:800;color:#f1f5f9}" +
      "#sf-feedback p.sf-fb-sub{margin:0 0 .8rem;font-size:.8rem;color:#94a3b8}" +
      "#sf-feedback .sf-fb-row{display:flex;gap:.6rem;flex-wrap:wrap;margin-bottom:.6rem}" +
      "#sf-feedback input,#sf-feedback textarea{width:100%;background:rgba(2,8,23,.65);border:1px solid rgba(148,163,184,.3);border-radius:10px;color:#e2e8f0;padding:.62rem .75rem;font-size:.86rem;font-family:inherit;outline:none}" +
      "#sf-feedback input:focus,#sf-feedback textarea:focus{border-color:#60a5fa;box-shadow:0 0 0 3px rgba(59,130,246,.15)}" +
      "#sf-feedback .sf-fb-row input{flex:1 1 190px}" +
      "#sf-feedback textarea{min-height:88px;resize:vertical;margin-bottom:.6rem}" +
      "#sf-feedback button{background:linear-gradient(135deg,#2563eb,#7c3aed);color:#fff;border:0;border-radius:10px;padding:.62rem 1.15rem;font-weight:800;font-size:.84rem;cursor:pointer;font-family:inherit}" +
      "#sf-feedback button:hover{filter:brightness(1.1)}" +
      "#sf-feedback button:disabled{opacity:.6;cursor:wait}" +
      "#sf-feedback .sf-fb-msg{font-size:.8rem;margin-top:.55rem;min-height:1.1rem}" +
      "#sf-feedback .sf-fb-msg.ok{color:#4ade80}" +
      "#sf-feedback .sf-fb-msg.err{color:#f87171}" +
      "#sf-feedback .sf-fb-hp{position:absolute;left:0;top:0;width:1px;height:1px;padding:0;margin:0;overflow:hidden;clip-path:inset(50%);white-space:nowrap;border:0;opacity:0;pointer-events:none}";
    document.head.appendChild(css);

    var box = document.createElement("section");
    box.id = "sf-feedback";
    box.setAttribute("aria-label", "Votre avis ou suggestion");
    box.innerHTML =
      '<h2>💬 Votre avis ou suggestion</h2>' +
      '<p class="sf-fb-sub">Pas besoin de compte : indiquez votre nom, votre email et votre message. Votre avis nous aide à améliorer SkyFactory.</p>' +
      '<form id="sf-fb-form" novalidate>' +
      '<div class="sf-fb-row">' +
      '<input id="sf-fb-name" name="name" type="text" placeholder="Votre nom *" autocomplete="name" maxlength="80" required aria-label="Votre nom">' +
      '<input id="sf-fb-email" name="email" type="email" placeholder="Votre email *" autocomplete="email" maxlength="160" required aria-label="Votre email">' +
      "</div>" +
      '<textarea id="sf-fb-message" name="message" placeholder="Votre avis ou suggestion… *" maxlength="2000" required aria-label="Votre avis ou suggestion"></textarea>' +
      '<div class="sf-fb-hp" aria-hidden="true"><label>Site web <input id="sf-fb-website" name="website" type="text" tabindex="-1" autocomplete="off"></label></div>' +
      '<button type="submit" id="sf-fb-submit">Envoyer mon avis</button>' +
      '<div id="sf-fb-msg" class="sf-fb-msg" role="status" aria-live="polite"></div>' +
      "</form>";
    // Si le body est une rangée flex (pages de connexion), on passe en colonne
    // pour que le widget se place sous la carte au lieu de la compresser.
    try {
      var bcs = getComputedStyle(document.body);
      if (String(bcs.display).indexOf("flex") !== -1 && String(bcs.flexDirection).indexOf("row") !== -1 && !document.querySelector("main")) {
        document.body.style.flexDirection = "column";
      }
    } catch (e) {}
    document.body.appendChild(box);

    var form = box.querySelector("#sf-fb-form");
    var nameEl = box.querySelector("#sf-fb-name");
    var emailEl = box.querySelector("#sf-fb-email");
    var messageEl = box.querySelector("#sf-fb-message");
    var hpEl = box.querySelector("#sf-fb-website");
    var msg = box.querySelector("#sf-fb-msg");
    var btn = box.querySelector("#sf-fb-submit");
    function setMsg(text, cls) {
      msg.textContent = text;
      msg.className = "sf-fb-msg" + (cls ? " " + cls : "");
    }
    form.addEventListener("submit", function (e) {
      e.preventDefault();
      var name = nameEl.value.trim();
      var email = emailEl.value.trim();
      var message = messageEl.value.trim();
      if (name.length < 2) return setMsg("Indiquez votre nom (2 caractères minimum).", "err");
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) return setMsg("Indiquez une adresse email valide.", "err");
      if (message.length < 3) return setMsg("Écrivez votre avis ou suggestion.", "err");
      btn.disabled = true;
      btn.textContent = "Envoi…";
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
          return r.json().catch(function () {
            return { success: false, message: "Envoi impossible pour le moment." };
          });
        })
        .then(function (d) {
          if (d && d.success) {
            setMsg(d.message || "Merci, votre avis a bien été envoyé.", "ok");
            form.reset();
          } else {
            setMsg((d && d.message) || "Envoi impossible pour le moment.", "err");
          }
        })
        .catch(function () {
          setMsg("Connexion impossible. Réessayez dans un instant.", "err");
        })
        .finally(function () {
          btn.disabled = false;
          btn.textContent = "Envoyer mon avis";
        });
    });
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})();
