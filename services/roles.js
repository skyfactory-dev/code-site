// Hiérarchie des rôles — SOURCE UNIQUE côté serveur.
// Le portail (public/portal.html), la garde des panels (public/admin-guard.js) et les
// pages de service lisent ce catalogue via /api/me (roleMeta) : plus de table de
// niveaux dupliquée et divergente.
//
// Ordre : utilisateur < beta testeur < trial modo < modo < admin < super admin = builder.
"use strict";

const ROLES = {
  user: {
    level: 0,
    label: "Utilisateur",
    short: "User",
    color: "#94a3b8",
    icon: "👤",
    tabs: [],
    desc: "Accès à ses services et à son espace personnel.",
  },
  beta_tester: {
    level: 1,
    label: "Beta Testeur",
    short: "Bêta",
    color: "#67e8f9",
    icon: "🧪",
    tabs: ["beta"],
    desc: "Teste les nouveautés (DevMode) avant leur mise en production.",
  },
  trial_moderateur: {
    level: 2,
    label: "Trial Modo",
    short: "Trial",
    color: "#6ee7b7",
    icon: "🔰",
    tabs: ["modo", "logs"],
    readonly: true,
    desc: "Modération en essai : consultation des logs et des signalements, sans action destructive.",
  },
  moderateur: {
    level: 3,
    label: "Modo",
    short: "Modo",
    color: "#4ade80",
    icon: "🎭",
    tabs: ["modo", "logs"],
    desc: "Modération des services assignés : support, acceptations, logs.",
  },
  admin: {
    level: 4,
    label: "Admin",
    short: "Admin",
    color: "#60a5fa",
    icon: "🛡️",
    tabs: ["modo", "logs", "admin"],
    desc: "Gestion des utilisateurs, demandes, bans et panels de service.",
  },
  superadmin: {
    level: 5,
    label: "Super Admin",
    short: "Super",
    color: "#fbbf24",
    icon: "👑",
    tabs: ["modo", "logs", "admin", "super", "builder"],
    desc: "Contrôle total : rôles, vérification, variables, infrastructure.",
  },
  builder: {
    level: 5,
    label: "Builder",
    short: "Builder",
    color: "#c084fc",
    icon: "🧱",
    tabs: ["modo", "logs", "admin", "super", "builder"],
    desc: "Super admin orienté conception : studio de thèmes et personnalisation.",
  },
};

const ROLE_ORDER = ["user", "beta_tester", "trial_moderateur", "moderateur", "admin", "superadmin", "builder"];

// Rôles autorisés à chaque niveau d'action (compatibilité avec les middlewares existants).
const ADMIN_ROLES = ["admin", "superadmin", "builder"];
const MODERATOR_ROLES = ["trial_moderateur", "moderateur", "admin", "superadmin", "builder"];
const SUPERADMIN_ROLES = ["superadmin", "builder"];
const STAFF_ROLES = ROLE_ORDER.slice(2); // trial modo et au-dessus
const PRIVILEGED_CODE_ROLES = ["admin", "superadmin", "builder"];

// Onglets du portail, dans l'ordre d'affichage.
const TABS = {
  beta: { label: "🧪 Bêta", title: "Accès bêta", desc: "DevMode, nouveautés à tester et retours." },
  modo: { label: "🎭 Modération", title: "Outils de modération", desc: "Signalements, support et activité des services assignés." },
  logs: { label: "📋 Logs", title: "Journaux", desc: "Consultation des logs par service et par période." },
  admin: { label: "🛡️ Administration", title: "Administration", desc: "Utilisateurs, demandes, panels de service." },
  super: { label: "👑 Super Admin", title: "Super administration", desc: "Rôles, vérification, accès bots, infrastructure." },
  builder: { label: "🧱 Builder", title: "Studio Builder", desc: "Thèmes, personnalisation et aperçu en direct." },
};

function roleKey(role) {
  return Object.prototype.hasOwnProperty.call(ROLES, role) ? role : "user";
}

function meta(role) {
  const key = roleKey(role);
  const r = ROLES[key];
  return {
    key,
    level: r.level,
    label: r.label,
    short: r.short,
    color: r.color,
    icon: r.icon,
    desc: r.desc,
    tabs: r.tabs.map((id) => ({ id, ...TABS[id] })),
    readonly: !!r.readonly,
    isStaff: STAFF_ROLES.includes(key),
    isModerator: MODERATOR_ROLES.includes(key),
    isAdmin: ADMIN_ROLES.includes(key),
    isSuper: SUPERADMIN_ROLES.includes(key),
    // Actions granulaires utilisables côté UI (boutons marqués [data-need="…"]).
    can: {
      logs: r.level >= 2,
      moderate: r.level >= 2,
      ban: r.level >= 4,
      manageUsers: r.level >= 4,
      manageRoles: r.level >= 5,
      manageServices: r.level >= 4,
      manageStaff: r.level >= 4,
      manageEnv: r.level >= 5,
      builderStudio: r.level >= 5 || key === "builder",
      betaAccess: key === "beta_tester" || r.level >= 5,
    },
  };
}

function levelOf(role) {
  return ROLES[roleKey(role)].level;
}

function isAtLeast(role, minimum) {
  return levelOf(role) >= levelOf(minimum);
}

module.exports = {
  ROLES, ROLE_ORDER, TABS, ADMIN_ROLES, MODERATOR_ROLES, SUPERADMIN_ROLES, STAFF_ROLES, PRIVILEGED_CODE_ROLES,
  meta, levelOf, isAtLeast, roleKey,
};
