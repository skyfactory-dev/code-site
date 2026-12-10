/**
 * lang.js — TournAdmin — Sélecteur FR/EN automatique
 * Auto-traduit toute la page par matching de texte (pas besoin de data-i18n).
 * Assigne aussi un ID numérique à chaque bouton de la page.
 */
(function () {
  'use strict';

  // ═══════════════════════════════════════════════════════
  //  DICTIONNAIRE FR → EN  (texte exact après trim)
  // ═══════════════════════════════════════════════════════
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
    "Confirmer": "Confirmer",
    "Retour": "Back",
    "Rechercher": "Search",
    "Valider": "Validate",
    "Créer": "Create",
    "Enregistrer": "Register",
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
  const DICT_EN_FR = {};
  for (const [fr, en] of Object.entries(DICT_FR_EN)) DICT_EN_FR[en] = fr;

  // ═══════════════════════════════════════════════════════
  //  IDs NUMÉRIQUES — assignés à tous les boutons
  // ═══════════════════════════════════════════════════════
  function assignButtonIds() {
    let counter = 1;
    document.querySelectorAll('button:not([data-btn-id])').forEach(btn => {
      btn.dataset.btnId = counter++;
    });
  }

  // ═══════════════════════════════════════════════════════
  //  WALKER DE TEXTE — auto-traduction sans data-i18n
  // ═══════════════════════════════════════════════════════

  // Éléments à ne PAS toucher
  const SKIP_TAGS = new Set(['SCRIPT','STYLE','NOSCRIPT','TEXTAREA','CODE','PRE','INPUT','SELECT']);
  // Classes/IDs à ignorer
  const SKIP_IDS = new Set(['_lang-bar','__acttd_overlay','toast']);

  function shouldSkipEl(el) {
    if (el.nodeType !== Node.ELEMENT_NODE) return false;
    if (SKIP_TAGS.has(el.tagName)) return true;
    if (el.id && SKIP_IDS.has(el.id)) return true;
    if (el.classList.contains('toast')) return true;
    return false;
  }

  // Stocke le texte original FR de chaque nœud textuel
  // nodeKey → fr_text
  const nodeStore = new WeakMap();

  function collectTextNodes(root) {
    const nodes = [];
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
      acceptNode(node) {
        let p = node.parentElement;
        while (p) {
          if (shouldSkipEl(p)) return NodeFilter.FILTER_REJECT;
          p = p.parentElement;
        }
        const txt = node.textContent.trim();
        if (!txt) return NodeFilter.FILTER_REJECT;
        return NodeFilter.FILTER_ACCEPT;
      }
    });
    let n;
    while ((n = walker.nextNode())) nodes.push(n);
    return nodes;
  }

  // Snap du FR original pour tous les textes de la page
  let _snapshotDone = false;
  function snapshotFR() {
    if (_snapshotDone) return;
    _snapshotDone = true;
    collectTextNodes(document.body).forEach(node => {
      if (!nodeStore.has(node)) nodeStore.set(node, node.textContent);
    });
    // Snapshot placeholders
    document.querySelectorAll('[placeholder]').forEach(el => {
      if (!el.dataset.origPlaceholder) el.dataset.origPlaceholder = el.placeholder;
    });
  }

  function applyTranslations(lang) {
    snapshotFR();
    const toEN  = lang === 'en';
    const dict  = toEN ? DICT_FR_EN : DICT_EN_FR;

    // Textes
    collectTextNodes(document.body).forEach(node => {
      const frText = nodeStore.get(node);
      if (!frText) return;

      // Chercher correspondance exacte (après trim)
      const trimmed = frText.trim();
      const translated = toEN ? (DICT_FR_EN[trimmed] || null) : (DICT_EN_FR[trimmed] || null);
      if (translated) {
        // Préserver les espaces entourant le texte
        const leading  = frText.match(/^(\s*)/)[1];
        const trailing = frText.match(/(\s*)$/)[1];
        node.textContent = leading + translated + trailing;
      } else if (!toEN) {
        // Retour FR : restaurer l'original
        if (nodeStore.has(node)) node.textContent = nodeStore.get(node);
      }
    });

    // Placeholders
    document.querySelectorAll('[data-orig-placeholder]').forEach(el => {
      const frOrig = el.dataset.origPlaceholder;
      if (!frOrig) return;
      el.placeholder = toEN ? (DICT_FR_EN[frOrig] || frOrig) : frOrig;
    });

    // data-i18n legacy (compatibilité)
    const t = TRANSLATIONS[lang] || TRANSLATIONS.fr;
    document.querySelectorAll('[data-i18n]').forEach(el => {
      const key = el.getAttribute('data-i18n');
      if (t[key]) el.textContent = t[key];
    });
    document.querySelectorAll('[data-i18n-placeholder]').forEach(el => {
      const key = el.getAttribute('data-i18n-placeholder');
      if (t[key]) el.placeholder = t[key];
    });
  }

  // ═══════════════════════════════════════════════════════
  //  TRADUCTIONS CLÉS (legacy data-i18n)
  // ═══════════════════════════════════════════════════════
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
  //  SÉLECTEUR VISUEL
  // ═══════════════════════════════════════════════════════
  let currentLang = localStorage.getItem('ta_lang') || 'fr';

  function setLang(lang) {
    if (!['fr','en'].includes(lang)) return;
    currentLang = lang;
    localStorage.setItem('ta_lang', lang);
    document.documentElement.lang = lang;
    applyTranslations(lang);
    const btn = document.getElementById('_lang-btn');
    if (btn) btn.textContent = lang === 'en' ? '🇬🇧 English' : '🇫🇷 Français';
    document.querySelectorAll('._lang-opt').forEach(o => {
      o.style.background = o.dataset.lang === lang ? 'rgba(99,102,241,.15)' : 'transparent';
      o.style.color      = o.dataset.lang === lang ? '#e2e8f0' : '#94a3b8';
      o.style.fontWeight = o.dataset.lang === lang ? '700' : '400';
    });
  }

  function injectSelector() {
    if (document.getElementById('_lang-bar')) return;

    const bar = document.createElement('div');
    bar.id = '_lang-bar';
    bar.style.cssText = 'position:fixed;bottom:1rem;right:1rem;z-index:9998;font-family:Inter,system-ui,sans-serif';

    const dd = document.createElement('div');
    dd.id = '_lang-dropdown';
    dd.style.cssText = 'display:none;position:absolute;bottom:calc(100% + .4rem);right:0;background:#0f172a;border:1px solid rgba(99,102,241,.25);border-radius:10px;overflow:hidden;min-width:150px;box-shadow:0 8px 28px rgba(0,0,0,.5)';

    [['fr','🇫🇷 Français'],['en','🇬🇧 English']].forEach(([code, label]) => {
      const opt = document.createElement('div');
      opt.className = '_lang-opt';
      opt.dataset.lang = code;
      opt.textContent = label;
      opt.style.cssText = 'padding:.62rem 1rem;font-size:.82rem;cursor:pointer;color:#94a3b8;transition:background .15s,color .15s';
      opt.addEventListener('mouseenter', () => { if (opt.dataset.lang !== currentLang) opt.style.background = 'rgba(99,102,241,.08)'; });
      opt.addEventListener('mouseleave', () => { if (opt.dataset.lang !== currentLang) opt.style.background = 'transparent'; });
      opt.addEventListener('click', () => { setLang(code); dd.style.display = 'none'; open = false; });
      dd.appendChild(opt);
    });

    const btn = document.createElement('button');
    btn.id = '_lang-btn';
    btn.style.cssText = 'background:rgba(15,23,42,.9);border:1px solid rgba(99,102,241,.25);border-radius:9px;padding:.45rem .9rem;font-size:.78rem;color:#94a3b8;cursor:pointer;backdrop-filter:blur(12px);font-family:inherit;transition:border-color .2s,color .2s';
    btn.textContent = currentLang === 'en' ? '🇬🇧 English' : '🇫🇷 Français';
    btn.addEventListener('mouseenter', () => { btn.style.borderColor='rgba(99,102,241,.5)'; btn.style.color='#e2e8f0'; });
    btn.addEventListener('mouseleave', () => { btn.style.borderColor='rgba(99,102,241,.25)'; btn.style.color='#94a3b8'; });

    let open = false;
    btn.addEventListener('click', e => { e.stopPropagation(); open=!open; dd.style.display=open?'block':'none'; });
    document.addEventListener('click', () => { open=false; dd.style.display='none'; });

    bar.appendChild(dd);
    bar.appendChild(btn);
    document.body.appendChild(bar);
  }

  // ═══════════════════════════════════════════════════════
  //  INIT
  // ═══════════════════════════════════════════════════════
  function init() {
    assignButtonIds();
    injectSelector();
    // Appliquer directement si la langue est EN (FR = état natif, pas besoin)
    if (currentLang === 'en') {
      applyTranslations('en');
    } else {
      // Snap le FR natif même si on reste en FR
      snapshotFR();
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }

  // ═══════════════════════════════════════════════════════
  //  API GLOBALE
  // ═══════════════════════════════════════════════════════
  window.TAlang = {
    apply: setLang,
    current: () => currentLang,
    t: (frKey) => {
      if (currentLang === 'en') return DICT_FR_EN[frKey] || TRANSLATIONS.en[frKey] || frKey;
      return TRANSLATIONS.fr[frKey] || frKey;
    },
    // Re-scanner après génération de contenu dynamique
    rescan: () => applyTranslations(currentLang),
  };
})();
