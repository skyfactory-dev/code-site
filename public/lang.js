/**
 * lang.js — SkyFactory — 8 langues du site + ?hl=<langue>
 * Sélecteur de langue (URL rechargée avec ?hl=xx), traduction automatique
 * des textes de l'interface et conservation de ?hl dans les liens/formulaires.
 */
(function () {
  "use strict";

  const DICT_FR_EN = {
    // Nav / sidebar
    "Accueil": "Home",
    "Mes Projets": "My Projects",
    "Scripts": "Scripts",
    "Personnages": "Characters",
    "Acteurs": "Actors & Profiles",
    "Acteurs & Profils": "Actors & Profiles",
    "Points": "Points",
    "Votes": "Votes",
    "RDV Tournage": "Shooting Schedule",
    "Casting": "Casting",
    "Déconnexion": "Logout",
    "Mon espace": "My Space",
    "Modération": "Moderation",
    "Administration": "Administration",
    "Super Admin": "Super Admin",
    "Logs": "Logs",
    "Tableau de bord": "Dashboard",
    "Paramètres": "Settings",
    "Profil": "Profile",
    "Services": "Services",
    "Tournois": "Tournaments",
    "Utilisateurs": "Users",
    "Statut": "Status",

    // Boutons d'action courants
    "Connexion": "Login",
    "Se connecter": "Sign in",
    "S'inscrire": "Register",
    "Envoyer": "Send",
    "Annuler": "Cancel",
    "Sauvegarder": "Save",
    "Supprimer": "Delete",
    "Modifier": "Edit",
    "Ajouter": "Add",
    "Fermer": "Close",
    "Confirmer": "Confirm",
    "Retour": "Back",
    "Rechercher": "Search",
    "Valider": "Validate",
    "Créer": "Create",
    "Enregistrer": "Save",
    "Continuer →": "Continue →",
    "Continuer": "Continue",
    "Voir →": "View →",
    "Filtrer": "Filter",
    "🔄 Filtrer": "🔄 Filter",
    "Chargement…": "Loading…",
    "Aucun résultat.": "No results.",
    "Aucun log.": "No logs.",
    "Oui": "Yes",
    "Non": "No",
    "Suivant": "Next",
    "Précédent": "Previous",
    "Appliquer": "Apply",
    "Réinitialiser": "Reset",
    "Exporter": "Export",
    "Importer": "Import",
    "Télécharger": "Download",
    "Aperçu": "Preview",

    // Titres de section courants
    "Vue d'ensemble": "Overview",
    "Activité récente": "Recent Activity",
    "Actions rapides": "Quick Actions",
    "Accès rapide — Panels globaux": "Quick Access — Global Panels",
    "Gestion par service": "Service Management",
    "Outils de modération": "Moderation Tools",

    // Formulaires — labels
    "Email": "Email",
    "Mot de passe": "Password",
    "Nom": "Name",
    "Prénom": "First Name",
    "Rôle": "Role",
    "Description": "Description",
    "Notes": "Notes",
    "Titre": "Title",
    "Date": "Date",
    "Lieu": "Location",
    "Biographie": "Biography",
    "Photo": "Photo",
    "Âge": "Age",
    "Spécialités": "Specialties",
    "Contenu": "Content",
    "Auteur": "Author",
    "Projet": "Project",
    "Script": "Script",
    "Acteur": "Actor",
    "Réalisateur": "Director",
    "Message": "Message",
    "Sujet": "Subject",
    "Raison": "Reason",
    "Durée": "Duration",
    "Date et heure": "Date & Time",
    "Choisir un projet": "Choose a project",
    "Choisir un acteur": "Choose an actor",
    "Nom de l'acteur": "Actor name",
    "Biographie courte": "Short biography",
    "Acteur existant": "Existing actor",
    "Nouveau profil": "New profile",
    "Titre du vote": "Vote title",
    "Options (une par ligne, min 2)": "Options (one per line, min 2)",
    "Titre du RDV": "Appointment title",

    // Placeholders (traduits via data-i18n-placeholder ou auto)
    "Rechercher…": "Search…",
    "Votre email": "Your email",
    "Votre mot de passe": "Your password",

    // Statuts
    "Actif": "Active",
    "Banni": "Banned",
    "En attente": "Pending",
    "Terminé": "Done",
    "Clôturé": "Closed",
    "Ouvert": "Open",
    "Planifié": "Scheduled",
    "Annulé": "Cancelled",
    "En cours": "In progress",
    "Résolu": "Resolved",
    "Verrouillé": "Locked",
    "Bientôt disponible": "Coming Soon",
    "Maintenance en cours": "Maintenance in Progress",
    "Accès verrouillé": "Access Locked",

    // Acting dashboard
    "Mon rôle dans les productions": "My role in productions",
    "Mes Points": "My Points",
    "Points disponibles": "Available Points",
    "Acheter des points": "Buy Points",
    "Utiliser un code": "Use a Code",
    "Projets Films": "Film Projects",
    "Votes de réalisateurs": "Director Votes",
    "RDV de tournage": "Shooting Appointments",
    "Casting — Acteurs par projet": "Casting — Actors by Project",
    "+ Nouveau film": "+ New Film",
    "+ Nouveau script": "+ New Script",
    "+ Nouveau personnage": "+ New Character",
    "+ Ajouter un acteur": "+ Add Actor",
    "+ Créer un vote": "+ Create Vote",
    "+ Nouveau RDV": "+ New Appointment",
    "+ Ajouter un acteur au casting": "+ Add Actor to Cast",
    "Acteur non assigné": "No Actor Assigned",
    "Aucun acteur dans ce projet.": "No actors in this project.",
    "Aucun vote en cours.": "No active votes.",
    "Aucun RDV planifié.": "No appointments scheduled.",
    "Aucun personnage. Créez votre premier !": "No characters. Create your first!",
    "Aucun acteur. Ajoutez le premier !": "No actors. Add the first one!",
    "Voter pour cette option": "Vote for this option",
    "🔒 Clôturer": "🔒 Close vote",
    "Retirer": "Remove",
    "Créer le vote →": "Create vote →",
    "Créer le RDV →": "Create appointment →",
    "Ajouter →": "Add →",
    "Enregistrer →": "Save →",
    "Sauvegarder": "Save",

    // Portail / admin
    "Journaux d'activité": "Activity Logs",
    "Tickets support": "Support Tickets",
    "Mes services assignés": "My assigned services",
    "Demander l'accès à un service": "Request access to a service",
    "Demandes de modération de service": "Service moderation requests",
    "Page Statut": "Status Page",
    "Panel Principal": "Main Panel",
    "Base de données globale": "Global Database",
    "Consultation des logs par service": "Logs by service",
    "Service": "Service",
    "Période": "Period",
    "Recherche": "Search",
    "Tous les services": "All services",
    "Dernière heure": "Last hour",
    "15 dernières min": "Last 15 min",
    "Aujourd'hui": "Today",
    "Cette semaine": "This week",
    "Ce mois": "This month",
    "Tout": "All",
    "Cliquez sur \"Filtrer\" pour charger les logs.": 'Click "Filter" to load logs.',
    "Aucun log pour ces filtres.": "No logs for these filters.",

    // Modaux
    "Nouveau film": "New Film",
    "Nouveau script": "New Script",
    "Nouveau personnage": "New Character",
    "Ajouter un acteur": "Add Actor",
    "Modifier le script": "Edit Script",
    "Modifier le personnage": "Edit Character",
    "Modifier l'acteur": "Edit Actor",
    "Modifier le film": "Edit Film",
    "Créer un vote": "Create a Vote",
    "Nouveau RDV de tournage": "New Shooting Appointment",
    "Ajouter au casting": "Add to Cast",

    // Service pages
    "Bientôt": "Soon",
    "Maintenance": "Maintenance",
    "Disponible": "Available",

    // Formulaires légaux
    "J'accepte les conditions d'utilisation, le règlement et les modalités de remboursement.": "I accept the terms of use, the rules, and the refund policy.",
    "Lire les CGU": "Read ToS",
    "Lire le règlement": "Read Rules",
    "Modalités de remboursement": "Refund Policy",

    // Boutons services (service.html)
    "Accéder": "Access",
    "Panel Admin": "Admin Panel",
    "Voir les tournois": "View Tournaments",
    "Se connecter au bot": "Connect to Bot",
    "Ouvrir": "Open",
    "Gérer": "Manage",
    "Configurer": "Configure",

    // Divers
    "Aucun": "None",
    "Tous": "All",
    "Inconnu": "Unknown",
    "Système": "System",
    "par défaut": "default",
    "facultatif": "optional",
    "obligatoire": "required",
    "Champ obligatoire": "Required field",
    "Déjà existant": "Already exists",
    "Succès": "Success",
    "Erreur": "Error",
    "Attention": "Warning",
    "Information": "Information",
    "Aucune donnée.": "No data.",
    "Chargement des données…": "Loading data…",
  };

  // Inverse : EN → FR (pour retour)

  const TRANSLATIONS = {
    fr: {
      login: "Connexion", logout: "Déconnexion", dashboard: "Tableau de bord",
      admin: "Administration", users: "Utilisateurs", settings: "Paramètres",
      save: "Sauvegarder", cancel: "Annuler", delete: "Supprimer",
      search: "Rechercher", email: "Email", password: "Mot de passe",
      name: "Nom", role: "Rôle", status: "Statut", active: "Actif",
      banned: "Banni", actions: "Actions", back: "Retour", submit: "Envoyer",
      loading: "Chargement…", error: "Erreur", success: "Succès",
      confirm: "Confirmer", close: "Fermer", add: "Ajouter", edit: "Modifier",
      tournaments: "Tournois", services: "Services", profile: "Profil",
      "my-space": "Mon espace", home: "Accueil", all: "Tous", none: "Aucun",
      "accept-terms": "J'accepte les conditions d'utilisation, le règlement et les modalités de remboursement.",
      "read-cgu": "Lire les CGU", "read-reglement": "Lire le règlement",
      "read-remboursement": "Modalités de remboursement",
      register: "S'inscrire", "sign-in": "Se connecter",
    },
    en: {
      login: "Login", logout: "Logout", dashboard: "Dashboard",
      admin: "Administration", users: "Users", settings: "Settings",
      save: "Save", cancel: "Cancel", delete: "Delete",
      search: "Search", email: "Email", password: "Password",
      name: "Name", role: "Role", status: "Status", active: "Active",
      banned: "Banned", actions: "Actions", back: "Back", submit: "Submit",
      loading: "Loading…", error: "Error", success: "Success",
      confirm: "Confirm", close: "Close", add: "Add", edit: "Edit",
      tournaments: "Tournaments", services: "Services", profile: "Profile",
      "my-space": "My Space", home: "Home", all: "All", none: "None",
      "accept-terms": "I accept the terms of use, the rules, and the refund policy.",
      "read-cgu": "Read ToS", "read-reglement": "Read Rules",
      "read-remboursement": "Refund Policy",
      register: "Register", "sign-in": "Sign in",
    }
  };

  // ═══════════════════════════════════════════════════════
  //  LANGUES (8) — ?hl=<langue> + sélecteur + traduction auto
  // ═══════════════════════════════════════════════════════
  var DEFAULT_LANG = "en";
  var I18N = (typeof window !== "undefined" && window.SF_I18N) || { LANGS: [{ code: "en", label: "English", flag: "🇬🇧", locale: "en_US", dir: "ltr" }], ORDER: [], PHRASES: {} };
  var LANGS = I18N.LANGS || [];
  var ORDER = I18N.ORDER || [];
  var PHRASES = I18N.PHRASES || {};
  var LANG_CODES = LANGS.map(function (l) { return l.code; });
  var STORAGE_KEY = "ta_lang";

  function langInfo(code) {
    for (var i = 0; i < LANGS.length; i++) if (LANGS[i].code === code) return LANGS[i];
    for (var j = 0; j < LANGS.length; j++) if (LANGS[j].code === DEFAULT_LANG) return LANGS[j];
    return LANGS[0];
  }
  function isLang(code) { return LANG_CODES.indexOf(code) !== -1; }
  function urlLang() {
    try {
      var h = new URLSearchParams(window.location.search).get("hl");
      if (h) h = String(h).toLowerCase();
      return isLang(h) ? h : "";
    } catch (e) { return ""; }
  }
  function trPhrase(frText, lang) {
    if (!frText || lang === "fr") return null;
    if (Object.prototype.hasOwnProperty.call(PHRASES, frText)) {
      var arr = PHRASES[frText];
      var idx = ORDER.indexOf(lang);
      if (idx >= 0 && arr && arr[idx]) return arr[idx];
    }
    if (lang === "en" && Object.prototype.hasOwnProperty.call(DICT_FR_EN, frText)) return DICT_FR_EN[frText];
    return null;
  }
  function addHlToUrl(href, lang) {
    if (!href || href.charAt(0) === "#") return href;
    if (/^(mailto:|tel:|javascript:|data:)/i.test(href)) return href;
    try {
      var u = new URL(href, window.location.href);
      if (u.origin !== window.location.origin) return href;
      var p = u.pathname;
      if (p.indexOf("/api/") === 0 || p.indexOf("/download") === 0) return href;
      if (/\.(js|mjs|css|map|png|jpe?g|gif|webp|avif|svg|ico|json|xml|txt|woff2?|mp4|webm|mp3|pdf|zip|apk|exe|bin)$/i.test(p)) return href;
      u.searchParams.delete("hl");
      u.searchParams.set("hl", lang);
      return u.pathname + u.search + u.hash;
    } catch (e) { return href; }
  }
  function rewriteUrlHl(lang) {
    try {
      var u = new URL(window.location.href);
      if (u.searchParams.get("hl") === lang) return;
      u.searchParams.delete("hl");
      u.searchParams.set("hl", lang);
      window.history.replaceState(null, "", u.pathname + u.search + u.hash);
    } catch (e) {}
  }
  function rewriteLinks(root) {
    var scope = root || document;
    if (!scope.querySelectorAll) return;
    scope.querySelectorAll("a[href]").forEach(function (a) {
      var raw = a.getAttribute("href");
      if (!raw) return;
      var next = addHlToUrl(raw, currentLang);
      if (next && next !== raw) a.setAttribute("href", next);
    });
    scope.querySelectorAll("form").forEach(function (f) {
      var method = String(f.getAttribute("method") || "get").toLowerCase();
      if (method !== "get") return;
      var inp = f.querySelector('input[name="hl"]');
      if (!inp) {
        inp = document.createElement("input");
        inp.type = "hidden";
        inp.name = "hl";
        f.appendChild(inp);
      }
      inp.value = currentLang;
    });
  }

  // ═══════════════════════════════════════════════════════
  //  TRADUCTION AUTOMATIQUE — tous les textes de la page
  //  (h1, cartes, boutons, placeholders, contenus chargés par l'API)
  //  Dictionnaire local rapide + API /api/translate (Google gratuit).
  // ═══════════════════════════════════════════════════════
  var SKIP_SELECTOR = "script,style,noscript,code,pre,textarea,[contenteditable],[translate='no'],.notranslate,#_lang-bar";
  var ATTR_NAMES = ["placeholder", "title", "aria-label", "alt"];
  var VALUE_INPUT_TYPES = { submit: 1, button: 1, reset: 1 };
  var textState = new WeakMap();
  var attrState = new WeakMap();
  var pending = new Map();
  var inflight = new Set();
  var flushTimer = null;
  var saveTimer = null;
  var cache = Object.create(null);
  var CACHE_MAX = 900;

  function cacheKey(src) { return currentLang + "\u0000" + src; }
  function cachePrefix() { return "sf_tr_v2_"; }

  function needsTranslation(s) {
    if (!s) return false;
    if (!/[A-Za-zÀ-ÖØ-öø-ÿ\u0600-\u06FF\u4e00-\u9fff]/.test(s)) return false;
    if (/^(https?:\/\/|www\.|mailto:|tel:)/i.test(s)) return false;
    if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s)) return false;
    return true;
  }
  function loadCache() {
    if (currentLang === "fr") return;
    try {
      var raw = localStorage.getItem(cachePrefix() + currentLang);
      if (!raw) return;
      var obj = JSON.parse(raw);
      if (!obj || typeof obj !== "object") return;
      var n = 0;
      for (var k in obj) {
        if (typeof obj[k] === "string" && n < CACHE_MAX) {
          cache[currentLang + "\u0000" + k] = obj[k];
          n++;
        }
      }
    } catch (e) {}
  }
  function saveCache() {
    saveTimer = null;
    if (currentLang === "fr") return;
    try {
      var out = {};
      var n = 0;
      var prefix = currentLang + "\u0000";
      for (var k in cache) {
        if (k.indexOf(prefix) !== 0) continue;
        out[k.slice(prefix.length)] = cache[k];
        if (++n >= CACHE_MAX) break;
      }
      localStorage.setItem(cachePrefix() + currentLang, JSON.stringify(out));
    } catch (e) {}
  }
  function scheduleSave() {
    if (saveTimer) return;
    saveTimer = setTimeout(saveCache, 700);
  }
  function lookup(src) {
    if (currentLang === "fr") return src;
    var key = cacheKey(src);
    if (Object.prototype.hasOwnProperty.call(cache, key)) return cache[key];
    var tr = trPhrase(src, currentLang);
    if (tr) { cache[key] = tr; return tr; }
    return null;
  }
  function resolveSource(src, tr) {
    inflight.delete(src);
    if (typeof tr !== "string" || !tr) tr = src;
    cache[cacheKey(src)] = tr;
    var list = pending.get(src);
    pending.delete(src);
    if (list) {
      for (var i = 0; i < list.length; i++) {
        try { list[i](tr); } catch (e) {}
      }
    }
    scheduleSave();
  }
  function scheduleFlush() {
    if (flushTimer) return;
    flushTimer = setTimeout(flushPending, 70);
  }
  function flushPending() {
    flushTimer = null;
    if (currentLang === "fr" || !pending.size) return;
    var sources = [];
    pending.forEach(function (list, src) {
      if (inflight.has(src)) return;
      if (Object.prototype.hasOwnProperty.call(cache, cacheKey(src))) {
        var list2 = pending.get(src);
        pending.delete(src);
        if (list2) list2.forEach(function (fn) { try { fn(cache[cacheKey(src)]); } catch (e) {} });
        return;
      }
      sources.push(src);
    });
    if (!sources.length) return;
    var batches = [], batch = [], chars = 0;
    for (var i = 0; i < sources.length; i++) {
      var s = sources[i];
      if (batch.length && (batch.length >= 25 || chars + s.length > 1400)) {
        batches.push(batch);
        batch = [];
        chars = 0;
      }
      batch.push(s);
      inflight.add(s);
      chars += s.length;
    }
    if (batch.length) batches.push(batch);
    for (var b = 0; b < batches.length; b++) {
      (function (list) {
        fetch("/api/translate", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          credentials: "same-origin",
          body: JSON.stringify({ lang: currentLang, texts: list }),
        })
          .then(function (r) { return r.json(); })
          .then(function (d) {
            var trs = d && Array.isArray(d.translations) ? d.translations : [];
            for (var k = 0; k < list.length; k++) {
              var tr = (typeof trs[k] === "string" && trs[k].trim()) ? trs[k] : list[k];
              resolveSource(list[k], tr);
            }
          })
          .catch(function () {
            for (var k = 0; k < list.length; k++) resolveSource(list[k], list[k]);
          });
      })(batches[b]);
    }
  }
  function queueTask(src, applyFn) {
    if (currentLang === "fr") { applyFn(src); return; }
    var local = lookup(src);
    if (local !== null) { applyFn(local); return; }
    var list = pending.get(src);
    if (!list) { list = []; pending.set(src, list); }
    list.push(applyFn);
    scheduleFlush();
  }

  function processTextNode(node) {
    if (!node || node.nodeType !== 3) return;
    var parent = node.parentElement;
    if (!parent || parent.closest(SKIP_SELECTOR)) return;
    var cur = node.nodeValue;
    if (!cur || !cur.trim()) return;
    var st = textState.get(node);
    if (st && st.shown === cur) return;
    var leading = cur.match(/^\s*/)[0];
    var trailing = cur.match(/\s*$/)[0];
    var core = cur.trim();
    if (currentLang === "fr" || !needsTranslation(core)) {
      textState.set(node, { src: cur, shown: cur });
      return;
    }
    var state = { src: cur, shown: cur };
    textState.set(node, state);
    queueTask(core, function (tr) {
      if (textState.get(node) !== state) return;
      if (node.nodeValue !== state.shown) return;
      var out = leading + tr + trailing;
      state.shown = out;
      if (node.nodeValue !== out) node.nodeValue = out;
    });
  }

  function processAttr(el, attr) {
    if (!el || el.nodeType !== 1 || !el.hasAttribute(attr)) return;
    if (el.closest && el.closest(SKIP_SELECTOR)) return;
    if (attr === "value") {
      var tp = String(el.type || "").toLowerCase();
      if (el.tagName !== "INPUT" || !VALUE_INPUT_TYPES[tp]) return;
    }
    var cur = el.getAttribute(attr);
    if (cur == null || !cur.trim()) return;
    var map = attrState.get(el);
    if (!map) { map = Object.create(null); attrState.set(el, map); }
    var st = map[attr];
    if (st && st.shown === cur) return;
    var core = cur.trim();
    if (currentLang === "fr" || !needsTranslation(core)) {
      map[attr] = { src: cur, shown: cur };
      return;
    }
    var state = { src: cur, shown: cur };
    map[attr] = state;
    queueTask(core, function (tr) {
      if (attrState.get(el) !== map || map[attr] !== state) return;
      if (el.getAttribute(attr) !== state.shown) return;
      state.shown = tr;
      if (el.getAttribute(attr) !== tr) el.setAttribute(attr, tr);
    });
  }
  function processElementAttrs(el) {
    if (!el || el.nodeType !== 1) return;
    if (el.closest && el.closest(SKIP_SELECTOR)) return;
    for (var i = 0; i < ATTR_NAMES.length; i++) processAttr(el, ATTR_NAMES[i]);
    processAttr(el, "value");
  }
  function scanNode(root) {
    if (!root || currentLang === "fr") return;
    if (root.nodeType === 3) { processTextNode(root); return; }
    if (root.nodeType !== 1 && root.nodeType !== 9 && root.nodeType !== 11) return;
    if (root.nodeType === 1 && root.closest && root.closest(SKIP_SELECTOR)) return;
    try {
      var walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, null);
      var n;
      while ((n = walker.nextNode())) processTextNode(n);
      if (root.nodeType === 1) processElementAttrs(root);
      var els = root.querySelectorAll ? root.querySelectorAll("*") : [];
      for (var i = 0; i < els.length; i++) processElementAttrs(els[i]);
    } catch (e) {}
  }

  var _trObserver = null;
  function startAutoTranslate() {
    if (currentLang === "fr" || !document.body) return;
    loadCache();
    scanNode(document.body);
    try {
      if (_trObserver) _trObserver.disconnect();
      _trObserver = new MutationObserver(function (muts) {
        if (currentLang === "fr") return;
        for (var i = 0; i < muts.length; i++) {
          var m = muts[i];
          if (m.type === "childList") {
            for (var j = 0; j < m.addedNodes.length; j++) scanNode(m.addedNodes[j]);
          } else if (m.type === "characterData") {
            processTextNode(m.target);
          } else if (m.type === "attributes") {
            processAttr(m.target, m.attributeName);
          }
        }
      });
      _trObserver.observe(document.documentElement, {
        childList: true,
        subtree: true,
        characterData: true,
        attributes: true,
        attributeFilter: ["placeholder", "title", "aria-label", "alt", "value"],
      });
    } catch (e) {}
  }

  // ═══════════════════════════════════════════════════════
  //  SÉLECTEUR VISUEL (8 langues)
  // ═══════════════════════════════════════════════════════
  var currentLang = urlLang() || (function () {
    try {
      var saved = localStorage.getItem(STORAGE_KEY);
      return isLang(saved) ? saved : DEFAULT_LANG;
    } catch (e) { return DEFAULT_LANG; }
  })();

  function setLang(lang) {
    if (!isLang(lang)) return;
    try { localStorage.setItem(STORAGE_KEY, lang); } catch (e) {}
    try { document.cookie = "sf_lang=" + lang + "; path=/; max-age=31536000; SameSite=Lax"; } catch (e) {}
    var u;
    try {
      u = new URL(window.location.href);
      u.searchParams.delete("hl");
      u.searchParams.set("hl", lang);
      window.location.href = u.pathname + u.search + u.hash;
    } catch (e) {
      window.location.reload();
    }
  }
  function injectBaseStyle() {
    if (document.getElementById("_lang-style")) return;
    var st = document.createElement("style");
    st.id = "_lang-style";
    st.textContent = "#_lang-btn{display:inline-flex;align-items:center;gap:.35rem}" +
      "@media(max-width:700px){" +
      "#_lang-bar{bottom:.7rem!important;right:.7rem!important;left:auto!important}" +
      "#_lang-btn{padding:0!important;width:2.6rem;height:2.6rem;border-radius:50%!important;justify-content:center;font-size:1.15rem!important;box-shadow:0 4px 16px rgba(0,0,0,.45)}" +
      "#_lang-btn .lang-label{display:none!important}" +
      "#_lang-dropdown{left:auto!important;right:0!important}" +
      "body{padding-bottom:3.4rem}}" +
      "@media(min-width:701px){body{padding-bottom:3.2rem}}";
    document.head.appendChild(st);
  }
  function injectSelector() {
    if (document.getElementById("_lang-bar")) return;
    injectBaseStyle();
    var bar = document.createElement("div");
    bar.id = "_lang-bar";
    var rtl = langInfo(currentLang).dir === "rtl";
    bar.style.cssText = "position:fixed;bottom:1rem;" + (rtl ? "left" : "right") + ":1rem;z-index:9998;font-family:Inter,system-ui,sans-serif";
    var dd = document.createElement("div");
    dd.id = "_lang-dropdown";
    dd.style.cssText = "display:none;position:absolute;bottom:calc(100% + .4rem);" + (rtl ? "left" : "right") + ":0;background:#0f172a;border:1px solid rgba(99,102,241,.25);border-radius:10px;overflow:hidden;min-width:170px;box-shadow:0 8px 28px rgba(0,0,0,.5);max-height:300px;overflow-y:auto";
    LANGS.forEach(function (l) {
      var opt = document.createElement("div");
      opt.className = "_lang-opt";
      opt.dataset.lang = l.code;
      opt.textContent = l.flag + " " + l.label;
      opt.style.cssText = "padding:.58rem 1rem;font-size:.8rem;cursor:pointer;color:" + (l.code === currentLang ? "#e2e8f0" : "#94a3b8") + ";font-weight:" + (l.code === currentLang ? "700" : "400");
      opt.addEventListener("click", function () { dd.style.display = "none"; setLang(l.code); });
      dd.appendChild(opt);
    });
    var btn = document.createElement("button");
    btn.id = "_lang-btn";
    btn.type = "button";
    btn.setAttribute("aria-label", "Choisir la langue / Choose language");
    btn.style.cssText = "background:rgba(15,23,42,.9);border:1px solid rgba(99,102,241,.3);border-radius:9px;padding:.45rem .85rem;font-size:.78rem;color:#cbd5e1;cursor:pointer;backdrop-filter:blur(12px);font-family:inherit";
    var info = langInfo(currentLang);
    btn.title = info.label;
    btn.innerHTML = '<span class="lang-flag">' + info.flag + '</span><span class="lang-label"> ' + info.label + '</span>';
    var open = false;
    btn.addEventListener("click", function (e) { e.stopPropagation(); open = !open; dd.style.display = open ? "block" : "none"; });
    document.addEventListener("click", function () { open = false; dd.style.display = "none"; });
    bar.appendChild(dd);
    bar.appendChild(btn);
    document.body.appendChild(bar);
  }

  // ═══════════════════════════════════════════════════════
  //  INIT
  // ═══════════════════════════════════════════════════════
  var _applying = false;
  function rewriteDocument() {
    if (_applying) return;
    _applying = true;
    try { rewriteLinks(document); } finally { _applying = false; }
  }
  function init() {
    if (!urlLang()) { rewriteUrlHl(currentLang); }
    var info = langInfo(currentLang);
    document.documentElement.lang = currentLang;
    document.documentElement.dir = info.dir;
    injectSelector();
    startAutoTranslate();
    rewriteDocument();
    // Les liens ajoutés dynamiquement reçoivent aussi ?hl=<langue>.
    try {
      var mo = new MutationObserver(function () { rewriteDocument(); });
      mo.observe(document.body, { childList: true, subtree: true });
    } catch (e) {}
    document.addEventListener("submit", function (e) {
      var f = e.target;
      if (!f || f.tagName !== "FORM") return;
      if (String(f.getAttribute("method") || "get").toLowerCase() !== "get") return;
      var inp = f.querySelector('input[name="hl"]');
      if (!inp) { inp = document.createElement("input"); inp.type = "hidden"; inp.name = "hl"; f.appendChild(inp); }
      inp.value = currentLang;
    }, true);
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();

  window.TAlang = {
    apply: setLang,
    current: function () { return currentLang; },
    t: function (frKey) { return trPhrase(frKey, currentLang) || (currentLang === "en" && DICT_FR_EN[frKey]) || (TRANSLATIONS[currentLang] && TRANSLATIONS[currentLang][frKey]) || (TRANSLATIONS.fr && TRANSLATIONS.fr[frKey]) || frKey; },
    rescan: function () { rewriteDocument(); if (currentLang !== "fr") scanNode(document.body); }
  };
})();
