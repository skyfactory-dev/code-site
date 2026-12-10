/**
 * services/acttd.js — Catalogue unique des cibles ACTTD.
 *
 * Une seule source de vérité partagée par :
 *  - le serveur (statuts par défaut, validation des PUT)
 *  - le portail (lignes du gestionnaire de statuts)
 *  - le widget (détection du service courant via `paths`)
 *
 * Ajouter un service = ajouter une entrée ici (les installations existantes
 * récupèrent automatiquement la clé en « active »).
 */

const STATES = ["active", "lock", "soon", "maintenance"];

const STATE_LABELS = {
  active: "Actif",
  lock: "Verrouillé",
  soon: "Bientôt",
  maintenance: "Maintenance",
};

/**
 * `paths` : préfixes d'URL du service (le widget compare location.pathname).
 * `exact` : la correspondance doit être exacte (pages uniques).
 */
const SITES = [
  {
    key: "main",
    label: "Page principale",
    desc: "Accueil public et pages vitrines (/ , /service.html, /index.html)",
    paths: ["/", "/index.html", "/service.html"],
    exact: true,
  },
  {
    key: "patience",
    label: "Patience Bot",
    desc: "Accueil, dashboard et panel du service Patience Bot",
    paths: ["/patience", "/patience-admin"],
  },
  {
    key: "skybot",
    label: "SkyBot Tournament",
    desc: "Accueil, dashboard et panel du service SkyBot",
    paths: ["/skybot"],
  },
  {
    key: "sertourn",
    label: "Tournely (SérTourn)",
    desc: "Accueil, dashboard, paiement et panel organisateur Tournely",
    paths: ["/sertourn"],
  },
  {
    key: "acting",
    label: "Acting Studio",
    desc: "Accueil, dashboard, panel et pages de téléchargement Acting Studio",
    paths: ["/acting"],
  },
  {
    key: "skweby",
    label: "Skweby",
    desc: "Navigateur embarqué : accueil, session live et pages de démarrage",
    paths: ["/skweby"],
  },
  {
    key: "skypointy",
    label: "Skypointy",
    desc: "Sondages rémunérés : accueil, consentement, mise en service, postbacks",
    paths: ["/skypointy"],
  },
  {
    key: "skymail",
    label: "SkyMail",
    desc: "Webmail et panel du service SkyMail",
    paths: ["/mail", "/skymail"],
  },
  {
    key: "skyads",
    label: "SkyAds (Annonceur / Publisher)",
    desc: "Espaces Annonceur et Publisher : campagnes, diffusion, gains",
    paths: ["/annonceur.html", "/publisher.html"],
  },
];

/**
 * Boutons verrouillables individuellement (attribut data-acttd="<key>").
 * Un service peut rester actif tout en bloquant une action précise.
 */
const BUTTONS = [
  { key: "card_patience", label: "Carte Patience Bot", desc: "Vignette Patience Bot sur la page d'accueil" },
  { key: "card_skybot", label: "Carte SkyBot", desc: "Vignette SkyBot Tournament sur la page d'accueil" },
  { key: "card_sertourn", label: "Carte Tournely", desc: "Vignette Tournely sur la page d'accueil" },
  { key: "card_acting", label: "Carte Acting Studio", desc: "Vignette Acting Studio sur la page d'accueil" },
  { key: "card_skweby", label: "Carte Skweby", desc: "Vignette Skweby sur la page d'accueil" },
  { key: "card_skypointy", label: "Carte Skypointy", desc: "Vignette Skypointy sur la page d'accueil" },
];

const SITE_KEYS = SITES.map((s) => s.key);
const BUTTON_KEYS = BUTTONS.map((b) => b.key);

const DEFAULT_SITES = Object.fromEntries(SITE_KEYS.map((k) => [k, "active"]));

const isState = (v) => STATES.includes(v);
const isSiteKey = (k) => SITE_KEYS.includes(k);
const isButtonKey = (k) => BUTTON_KEYS.includes(k);

module.exports = {
  STATES,
  STATE_LABELS,
  SITES,
  BUTTONS,
  SITE_KEYS,
  BUTTON_KEYS,
  DEFAULT_SITES,
  isState,
  isSiteKey,
  isButtonKey,
};
