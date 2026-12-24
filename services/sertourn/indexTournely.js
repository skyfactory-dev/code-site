// ══════════════════════════════════════════════════════
//  TOURNELY — SERVICE SERVEUR (étape 15 : séparation)
//  Routes et logique propres à Tournely, extraites de index.js.
//  Le module reçoit l'app Express + les dépendances partagées.
//  URLs inchangées : /api/tourn/*, /api/sertourn/extension/download, /download/tm-extension
// ══════════════════════════════════════════════════════
const { v4: uuidv4 } = require("uuid");
const fs = require("fs");
const path = require("path");
const DOWNLOADS_DIR = path.join(__dirname, "..", "..", "downloads");

// Exposé pour les tests et la réutilisation : collecte des messages Discord
let _collectDiscordMessage = null;

function initTournely(app, deps) {
  const { tournDB, saveTournDB, tournLog, sendMail, emailHtml } = deps;

  // ── Vérification par code à la connexion Tournely (moteur partagé du site) ──
  const tournVerifyCodes = new Map(); // userId → { code, expiresAt, n }  (n = tentatives)
  const VERIFY_CODE_TTL = 10 * 60 * 1000;
  _collectDiscordMessage = collectDiscordMessage; // portée module (voir exports en bas)

  // ── Codes d'activation Discord (nouveau flux : /activate CODE) ──
  // Compte créé → code unique (ex. SKY-7F42-X9). Les comptes existants en reçoivent
  // un automatiquement (migration). Le code sert UNIQUEMENT à l'activation d'un serveur,
  // vérifié côté serveur — jamais les infos du compte dans le bot directement.
  const ACT_CHARS = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; // sans I,O,0,1
  function genActivationCode() {
    let s = "";
    for (let i = 0; i < 6; i++) s += ACT_CHARS[Math.floor(Math.random() * ACT_CHARS.length)];
    return "SKY-" + s.slice(0, 4) + "-" + s.slice(4);
  }
  let migratedCodes = 0;
  for (const u of tournDB.users) {
    if (!u.activationCode) { u.activationCode = genActivationCode(); migratedCodes++; }
  }
  if (migratedCodes) {
    saveTournDB();
    console.log(`[Tournely] 🔑 ${migratedCodes} code(s) d'activation généré(s) (migration)`);
  }
// ══════════════════════════════════════════════════════
//  TOURNAMENT MANAGER — API ROUTES (/api/tourn/)
// ══════════════════════════════════════════════════════

// ── Tokens temporaires d'accès au panel organisateur ──
// Créés par le mini-panel (bouton « Accéder au panel ») au lieu d'exposer le token de session
// dans l'URL. Courte durée (60 s) ; le panel les échange contre le vrai token via /me.
const panelTokens = new Map(); // tempToken -> { userId, expiresAt }
const PANEL_TOKEN_TTL = 60 * 1000;

// Middleware auth pour Tournament Manager
function requireTournAuth(req, res, next) {
  const token = req.headers["x-tourn-token"] || req.query.token;
  if (!token) return res.status(401).json({ success: false, message: "Non authentifié" });
  let user = tournDB.users.find(u => u.token === token);
  if (!user) {
    // Token temporaire de panel : valide si non expiré → l'échange contre le vrai token se fait dans /me
    const pt = panelTokens.get(token);
    if (pt && pt.expiresAt >= Date.now()) {
      user = tournDB.users.find(u => u.id === pt.userId);
      if (user) req.tournViaPanelToken = true;
    }
  }
  if (!user) return res.status(401).json({ success: false, message: "Token invalide" });
  // Bannissement : source de vérité = base ; le cache est tenu à jour (étape 18)
  const banned = tournBanActive(user);
  if (banned) tournBanCacheSet(user.id, user.banUntil || null);
  else tournBanCacheInvalidate(user.id);
  if (banned)
    return res.status(403).json({ success: false, message: "Compte suspendu", bannedReason: user.bannedReason || "", banUntil: user.banUntil || null });
  // Maintenance Tournely (priorité 1) : seuls admin/superadmin peuvent continuer
  if (tournDB.settings && tournDB.settings.maintenance && !["admin","superadmin"].includes(user.role))
    return res.status(503).json({ success: false, maintenance: true, message: "Tournely est actuellement indisponible pour maintenance." });
  req.tournUser = user;
  next();
}
function requireTournAdmin(req, res, next) {
  requireTournAuth(req, res, () => {
    if (!["admin","superadmin"].includes(req.tournUser.role))
      return res.status(403).json({ success: false, message: "Accès refusé (admin requis)" });
    next();
  });
}
// ── Hiérarchie des rôles Tournely (étape 3.6 / 9-10) ──
const TOURN_ROLE_LEVEL = { member: 0, trial_moderateur: 1, moderateur: 2, admin: 3, superadmin: 4 };
// Étape 37 : nombre de tournois gérables par tier organisateur (2+ = illimité) — fonctionnalités extension/panel organisateur
const TIER_TOURNAMENT_LIMIT = { 0: 1, 1: 3 };
const TOURN_ROLE_LABEL = { member: "Membre", trial_moderateur: "Trial Mod", moderateur: "Mod", admin: "Admin", superadmin: "Super Admin" };

function requireTournMod(req, res, next) {
  requireTournAuth(req, res, () => {
    if ((TOURN_ROLE_LEVEL[req.tournUser.role] || 0) < 1)
      return res.status(403).json({ success: false, message: "Accès refusé (modérateur requis)" });
    next();
  });
}
function requireTournDecision(req, res, next) {
  requireTournAuth(req, res, () => {
    if ((TOURN_ROLE_LEVEL[req.tournUser.role] || 0) < 2)
      return res.status(403).json({ success: false, message: "Accès refusé (modérateur confirmé requis)" });
    next();
  });
}
function requireTournSuperAdmin(req, res, next) {
  requireTournAuth(req, res, () => {
    if (req.tournUser.role !== "superadmin")
      return res.status(403).json({ success: false, message: "Accès refusé (super admin requis)" });
    next();
  });
}

// ══════════════════════════════════════════════════════
//  BANNISSEMENTS TOURNELY — CACHE (étape 18)
//  Le cache n'est JAMAIS la source de vérité : la base (tournDB) prime.
// ══════════════════════════════════════════════════════
const tournBanCache = new Map(); // userId → { until, cachedAt }

// Vérifie le bannissement dans la base (source de vérité) + expiration automatique.
function tournBanActive(user) {
  if (!user.banned) return false;
  if (user.banUntil && Date.now() >= user.banUntil) {
    // Expiré → déban automatique
    user.banned = false;
    user.banUntil = null;
    user.banReason = "";
    user.bannedAt = null;
    user.bannedBy = null;
    tournBanCache.delete(user.id);
    saveTournDB();
    return false;
  }
  return true;
}
function tournBanCacheSet(userId, until) {
  tournBanCache.set(userId, { until, cachedAt: Date.now() });
}
function tournBanCacheInvalidate(userId) {
  tournBanCache.delete(userId);
}
function tournBanCacheActive(userId) {
  const e = tournBanCache.get(userId);
  if (!e) return null;
  if (Date.now() - e.cachedAt > 30000) { tournBanCache.delete(userId); return null; }
  return e.until; // null = permanent, sinon timestamp de fin
}

// POST /api/tourn/login
app.post("/api/tourn/login", async (req, res) => {
  const { identifier, password } = req.body;
  if (!identifier || !password)
    return res.status(400).json({ success: false, message: "Identifiant et mot de passe requis" });
  const id = String(identifier).trim().toLowerCase();
  const user = tournDB.users.find(u =>
    u.email.toLowerCase() === id ||
    u.name.toLowerCase() === id ||
    u.id === identifier
  );
  if (!user || user.password !== password)
    return res.status(401).json({ success: false, message: "Identifiant ou mot de passe incorrect" });
  if (tournBanActive(user))
    return res.status(403).json({ success: false, message: "Compte suspendu", bannedReason: user.bannedReason || "", banUntil: user.banUntil || null });

  // Vérification par code (2e étape) — politique partagée du site (off/auto/forced)
  const needsCode = deps.verifyLoginPolicy ? deps.verifyLoginPolicy("sertourn", user) : false;
  if (needsCode) {
    const code = String(Math.floor(100000 + Math.random() * 900000));
    tournVerifyCodes.set(user.id, { code, expiresAt: Date.now() + VERIFY_CODE_TTL, n: 0 });
    const html = emailHtml(
      "Code de vérification — Tournely",
      `<p style="color:#94a3b8;margin:0 0 1.5rem">Bonjour <strong style="color:#e2e8f0">${user.name}</strong>, votre code de connexion Tournely :</p>
       <div style="font-size:3rem;font-weight:900;letter-spacing:.6rem;color:#60a5fa;text-align:center;margin:1.5rem 0;background:rgba(59,130,246,.1);border-radius:12px;padding:1rem">${code}</div>
       <p style="color:#64748b;font-size:.85rem">⏱ Ce code expire dans <strong>10 minutes</strong>. Si vous n'êtes pas à l'origine de cette connexion, changez votre mot de passe.</p>`,
      "Ne partagez jamais ce code.",
    );
    let sent = false;
    try { sent = await sendMail(user.email, "🔐 Votre code de vérification — Tournely", html); } catch (e) { sent = false; }
    // devmode=yes → le code est renvoyé dans la réponse (affiché sur la page),
    // même si l'email part normalement. devmode=no → code uniquement si l'email échoue.
    const devMode = deps.isDevMode ? deps.isDevMode() : false;
    if (!sent || devMode) console.log(`🔑 CODE VÉRIFICATION [DEV] ${code}`);
    tournLog("login", user.name, user.name, "Code de vérification envoyé (2e étape)");
    return res.json({
      success: true,
      needsCode: true,
      userId: user.id,
      emailSent: sent,
      devCode: devMode ? code : sent ? undefined : code,
    });
  }

  user.token = uuidv4();
  user.lastLogin = Date.now();
  saveTournDB();
  tournLog("login", user.name, user.name, "Connexion réussie");
  if (deps.logSecurityEvent) {
    deps.logSecurityEvent({
      event: "login_no_code",
      userId: user.id,
      role: user.role || "member",
      service: "sertourn",
      reason: user.requireCode === false ? "désactivée sur le compte" : "désactivée par défaut (compte Tournely)",
      ip: (req.headers["x-forwarded-for"] || "").split(",")[0] || req.socket.remoteAddress || null,
    });
  }
  res.json({ success: true, token: user.token, user: { id: user.id, name: user.name, email: user.email, role: user.role, discord: user.discord, matcherinoId: user.matcherinoId || "" } });
});

// POST /api/tourn/verify-code — 2e étape : valide le code envoyé par email
app.post("/api/tourn/verify-code", (req, res) => {
  const { userId, code } = req.body || {};
  if (!userId || !code)
    return res.status(400).json({ success: false, message: "Paramètres manquants" });
  const entry = tournVerifyCodes.get(userId);
  const user = tournDB.users.find(u => u.id === userId);
  if (!user) return res.status(404).json({ success: false, message: "Compte introuvable" });
  if (!entry) return res.status(400).json({ success: false, message: "Aucun code actif — reconnectez-vous" });
  if (Date.now() > entry.expiresAt) {
    tournVerifyCodes.delete(userId);
    return res.status(400).json({ success: false, message: "Code expiré — reconnectez-vous" });
  }
  entry.n++;
  if (entry.n > 5) {
    tournVerifyCodes.delete(userId);
    return res.status(429).json({ success: false, message: "Trop de tentatives — reconnectez-vous" });
  }
  if (String(entry.code) !== String(code).trim())
    return res.status(400).json({ success: false, message: "Code incorrect" });
  tournVerifyCodes.delete(userId);

  user.token = uuidv4();
  user.lastLogin = Date.now();
  saveTournDB();
  tournLog("login", user.name, user.name, "Connexion réussie (code vérifié)");
  res.json({ success: true, token: user.token, user: { id: user.id, name: user.name, email: user.email, role: user.role, discord: user.discord, matcherinoId: user.matcherinoId || "" } });
});

// POST /api/tourn/logout
app.post("/api/tourn/logout", requireTournAuth, (req, res) => {
  req.tournUser.token = null;
  saveTournDB();
  res.json({ success: true });
});

// POST /api/tourn/panel/token — mini-panel « Accéder au panel » : crée un token TEMPORAIRE
// (courte durée) au lieu d'exposer le token de session dans l'URL de la page panel.
app.post("/api/tourn/panel/token", requireTournAuth, (req, res) => {
  const temp = uuidv4();
  panelTokens.set(temp, { userId: req.tournUser.id, expiresAt: Date.now() + PANEL_TOKEN_TTL });
  // Purge des expirés (mémoire bornée)
  for (const [k, v] of panelTokens) if (v.expiresAt < Date.now()) panelTokens.delete(k);
  tournLog("panel_token", req.tournUser.name, req.tournUser.name, "Token temporaire de panel créé");
  res.json({ success: true, panelToken: temp, ttl: PANEL_TOKEN_TTL });
});

// GET /api/tourn/me
app.get("/api/tourn/me", requireTournAuth, (req, res) => {
  const u = req.tournUser;
  // Panel organisateur : accessible à TOUS les comptes Tournely (membres/T0 inclus) —
  // les permissions d'administration restent gated par le rôle côté serveur.
  const tier = Math.min(Math.max(Number(u.tier) || 0, 0), 4);
  // « Accéder au panel » mène TOUJOURS au panel organisateur
  // /sertourn/panel/:matcherinoId/:userId (le portail admin /sertourn/dashboard.html
  // reste accessible aux staff via la connexion login.html).
  const panelUrl = "/sertourn/panel/" + encodeURIComponent(u.matcherinoId || "none") + "/" + u.id;
  // Échange du token temporaire → vrai token de session (le panel le stocke en localStorage,
  // le token court dans l'URL ne sert plus). Jamais envoyé sinon.
  const out = {
    success: true,
    user: { id: u.id, name: u.name, email: u.email, role: u.role, tier, discord: u.discord, matcherinoId: u.matcherinoId || "", matcherinoAccounts: (u.matcherinoAccounts || []).map(a => ({ id: a.id, name: a.name || "", primary: !!a.primary })), activationCode: u.activationCode || "", createdAt: u.createdAt },
    // Apparence du compte (personnalisation du panel) — appliquée à tous les tournois
    appearance: (u.appearance instanceof Object && !Array.isArray(u.appearance)) ? u.appearance : null,
    entitlements: computeEntitlements(u),
    access: { panel: true, panelUrl, botInviteUrl: BOT_CLIENT ? "https://discord.com/oauth2/authorize?client_id=" + BOT_CLIENT + "&scope=bot%20applications.commands&permissions=268561489" : "" }
  };
  if (req.tournViaPanelToken) {
    out.token = u.token; // usage unique : échange validé
    delete req.tournViaPanelToken;
  }
  res.json(out);
});

// 💾 Apparence du compte — sauvegardée au niveau du compte (pas seulement par tournoi).
// Sert de valeur par défaut pour tous les tournois de l'utilisateur.
app.put("/api/tourn/me/appearance", requireTournAuth, (req, res) => {
  const u = req.tournUser;
  const ap = (req.body && req.body.appearance) instanceof Object && !Array.isArray(req.body.appearance) ? req.body.appearance : {};
  const clean = {
    color: String(ap.color || "").slice(0, 20),
    background: String(ap.background || "").slice(0, 200),
    logo: String(ap.logo || "").slice(0, 500),
    style: ap.style === "neon" ? (computeEntitlements(u).neon ? "neon" : "classic") : "classic",
    layout: ap.layout === "list" ? "list" : "grid",
  };
  u.appearance = clean;
  // Si demandé, applique aussi à tous les tournois de l'utilisateur
  if (req.body && req.body.applyToAll) {
    for (const s of (tournDB.tournamentSettings || [])) {
      if (s.userId === u.id) s.appearance = Object.assign({}, clean);
    }
  }
  saveTournDB();
  tournLog("appearance_save", u.name, u.name, `Apparence ${clean.style}${clean.color ? " · " + clean.color : ""}${req.body && req.body.applyToAll ? " (tous les tournois)" : ""}`);
  res.json({ success: true, appearance: clean });
});

// ── Paiements : Mode IA (15 €/mois) & Style Néon (3 € une fois) ──
// Provider abstrait : « simulate » par défaut (aucune clé requise), « paypal » réel,
// « stripe » à venir. La confirmation finale passe TOUJOURS par le serveur (jamais
// trust du frontend) : markOrderPaid() est le seul point qui octroie les entitlements.
const IA_PRICE = 15, NEON_PRICE = 3, IA_DURATION_MS = 30 * 24 * 3600 * 1000;
const PAYMENT_PROVIDER = process.env.PAYMENT_PROVIDER || "simulate";

// ── PayPal REST API v2 (via fetch Node, aucune dépendance à installer) ──
let ppToken = null, ppTokenAt = 0;
function paypalEnv() {
  return {
    id: process.env.PAYPAL_CLIENT_ID || "",
    secret: process.env.PAYPAL_CLIENT_SECRET || "",
    // PAYPAL_MODE=live → api-m / api-m.paypal.com ; sinon sandbox (api-m.sandbox.paypal.com).
    // PAYPAL_API_OVERRIDE permet de pointer un autre endpoint (proxy, tests, autres régions).
    api: process.env.PAYPAL_API_OVERRIDE || (process.env.PAYPAL_MODE === "live" ? "https://api-m.paypal.com" : "https://api-m.sandbox.paypal.com"),
  };
}
async function paypalToken() {
  const cfg = paypalEnv();
  if (!cfg.id || !cfg.secret) return null;
  if (ppToken && Date.now() - ppTokenAt < 25 * 60 * 1000) return ppToken; // expire à 30 min
  const auth = Buffer.from(cfg.id + ":" + cfg.secret).toString("base64");
  const r = await fetch(cfg.api + "/v1/oauth2/token", {
    method: "POST",
    headers: { "Authorization": "Basic " + auth, "Content-Type": "application/x-www-form-urlencoded" },
    body: "grant_type=client_credentials",
  });
  if (!r.ok) throw new Error("PayPal auth " + r.status + ": " + (await r.text()).slice(0, 200));
  const j = await r.json();
  ppToken = j.access_token; ppTokenAt = Date.now();
  return ppToken;
}
// Crée une commande PayPal et renvoie { ppOrderId, approveUrl }
async function paypalCreateOrder(order) {
  const cfg = paypalEnv();
  const token = await paypalToken();
  const r = await fetch(cfg.api + "/v2/checkout/orders", {
    method: "POST",
    headers: { "Authorization": "Bearer " + token, "Content-Type": "application/json" },
    body: JSON.stringify({
      intent: "CAPTURE",
      purchase_units: [{
        reference_id: order.id, // notre commande Tournely
        description: order.plan === "ia" ? "Tournely — Mode IA (15 €/mois)" : "Tournely — Style Néon (3 €)",
        amount: { currency_code: "EUR", value: order.amount.toFixed(2) },
      }],
      application_context: {
        brand_name: "Tournely",
        user_action: "PAY_NOW",
        return_url: "", // géré côté client (redirection puis capture par le panel)
        cancel_url: "",
      },
    }),
  });
  if (!r.ok) throw new Error("PayPal create order " + r.status + ": " + (await r.text()).slice(0, 300));
  const j = await r.json();
  const link = (j.links || []).find(l => l.rel === "approve");
  return { ppOrderId: j.id, approveUrl: link ? link.href : null };
}
// Capture (débite) une commande PayPal approuvée — retourne true si COMPLETED
async function paypalCapture(ppOrderId) {
  const cfg = paypalEnv();
  const token = await paypalToken();
  const r = await fetch(cfg.api + "/v2/checkout/orders/" + encodeURIComponent(ppOrderId) + "/capture", {
    method: "POST",
    headers: { "Authorization": "Bearer " + token, "Content-Type": "application/json" },
  });
  if (!r.ok) throw new Error("PayPal capture " + r.status + ": " + (await r.text()).slice(0, 300));
  const j = await r.json();
  return (j.status === "COMPLETED") || ((j.purchase_units || [])[0] || {}).payments?.captures?.[0]?.status === "COMPLETED";
}
// Point unique qui octroie les droits après paiement confirmé (simulate, PayPal, futur webhook)
function markOrderPaid(order) {
  if (!order || order.status === "paid") return;
  const now = Date.now();
  order.status = "paid"; order.paidAt = now;
  if (order.plan === "ia") order.expiresAt = now + IA_DURATION_MS;
  saveTournDB();
  tournLog("payment_paid", order.userName, order.userName, `${order.plan === "ia" ? "Mode IA (15 €/mois)" : "Style Néon (3 €)"} — ${order.id}`);
}
function userPayments(u) {
  return Array.isArray(tournDB.payments) ? tournDB.payments.filter(p => p.userId === u.id) : [];
}
function computeEntitlements(u) {
  const paid = userPayments(u).filter(p => p.status === "paid");
  const iaOrder = paid.filter(p => p.plan === "ia").sort((a, b) => (b.paidAt || 0) - (a.paidAt || 0))[0];
  const iaActive = !!iaOrder && (iaOrder.expiresAt || 0) > Date.now();
  const neon = paid.some(p => p.plan === "neon");
  return { ia: iaActive, iaExpiresAt: iaActive ? (iaOrder.expiresAt || null) : null, neon };
}

// Mes commandes + droits (entitlements) — source pour le panel.
// `user` (id + matcherinoId) permet à la page de paiement de construire le retour
// canonique vers /sertourn/panel/{matcherinoId}/{userId} après l'achat.
app.get("/api/tourn/payments", requireTournAuth, (req, res) => {
  const u = req.tournUser;
  res.json({
    success: true,
    payments: userPayments(u),
    entitlements: computeEntitlements(u),
    user: { id: u.id, matcherinoId: u.matcherinoId || "none", name: u.name },
    // Prix en points virtuels Skypointy (1 € = 1,08 $ ; 1 $ = 113 pts) — pour affichage
    skypoints: {
      ia: skypPointsFor(IA_PRICE),
      neon: skypPointsFor(NEON_PRICE),
      rate: { eurToUsd: SKYP_EUR_TO_USD, pointsPerUsd: SKYP_POINTS_PER_USD },
    },
  });
});

// Créer une commande (checkout). Provider « paypal » : crée aussi la commande PayPal
// et renvoie l'URL d'approbation ; la page redirige l'utilisateur, puis la capture
// est faite côté serveur (paypal/capture) après approbation.
app.post("/api/tourn/payments/checkout", requireTournAuth, async (req, res) => {
  const u = req.tournUser;
  const { plan } = req.body || {};
  if (plan !== "ia" && plan !== "neon") return res.status(400).json({ success: false, message: "Plan invalide" });
  const amount = plan === "ia" ? IA_PRICE : NEON_PRICE;
  const order = {
    id: "ORD-" + Date.now().toString(36).toUpperCase(),
    userId: u.id, userName: u.name, plan, amount, currency: "EUR",
    status: "pending", createdAt: Date.now(), paidAt: null, expiresAt: null, provider: PAYMENT_PROVIDER,
  };
  if (!tournDB.payments) tournDB.payments = [];
  tournDB.payments.push(order);
  saveTournDB();
  tournLog("payment_checkout", u.name, u.name, `${plan === "ia" ? "Mode IA" : "Style Néon"} ${amount} € — commande ${order.id}`);
  let ppOrderId = null, approveUrl = null;
  if (PAYMENT_PROVIDER === "paypal") {
    try {
      const pp = await paypalCreateOrder(order);
      ppOrderId = pp.ppOrderId; approveUrl = pp.approveUrl;
      order.ppOrderId = ppOrderId;
      saveTournDB();
    } catch (e) {
      order.status = "failed"; order.failReason = String(e.message || e).slice(0, 300);
      saveTournDB();
      return res.status(502).json({ success: false, message: "PayPal indisponible : " + (e.message || e), provider: PAYMENT_PROVIDER });
    }
  }
  res.json({
    success: true, order,
    paymentUrl: "/sertourn/payment.html?order=" + order.id + "&token=" + u.token,
    provider: PAYMENT_PROVIDER, ppOrderId, approveUrl,
  });
});

// Confirmer un paiement. Mode « simulate » (dev, aucune clé de paiement) : l'utilisateur
// confirme depuis la page de paiement. PayPal : capture via paypal/capture. En production
// avec webhook : le webhook appelle markOrderPaid() (même point unique).
app.post("/api/tourn/payments/confirm", requireTournAuth, (req, res) => {
  const u = req.tournUser;
  const { orderId } = req.body || {};
  const order = (tournDB.payments || []).find(p => p.id === orderId && p.userId === u.id);
  if (!order) return res.status(404).json({ success: false, message: "Commande introuvable" });
  if (order.status === "paid") return res.json({ success: true, entitlements: computeEntitlements(u) });
  if (PAYMENT_PROVIDER !== "simulate")
    return res.status(403).json({ success: false, message: "La confirmation passe par le provider de paiement (PayPal capture ou webhook)." });
  markOrderPaid(order);
  res.json({ success: true, entitlements: computeEntitlements(u) });
});

// Capture PayPal — appelé après le retour de l'utilisateur depuis PayPal (approbation).
// Le serveur vérifie la commande PayPal ET qu'elle référence notre commande Tournely.
app.post("/api/tourn/payments/paypal/capture", requireTournAuth, async (req, res) => {
  const u = req.tournUser;
  const { orderId } = req.body || {};
  const order = (tournDB.payments || []).find(p => p.id === orderId && p.userId === u.id);
  if (!order) return res.status(404).json({ success: false, message: "Commande introuvable" });
  if (order.status === "paid") return res.json({ success: true, entitlements: computeEntitlements(u) });
  if (PAYMENT_PROVIDER !== "paypal" || !order.ppOrderId)
    return res.status(400).json({ success: false, message: "Ce n'est pas une commande PayPal." });
  try {
    const ok = await paypalCapture(order.ppOrderId);
    if (!ok) return res.status(402).json({ success: false, message: "PayPal n'a pas confirmé la capture (paiement annulé ou en attente)." });
    markOrderPaid(order);
    res.json({ success: true, entitlements: computeEntitlements(u) });
  } catch (e) {
    res.status(502).json({ success: false, message: "Capture PayPal échouée : " + (e.message || e) });
  }
});

// ── Paiement en points virtuels Skypointy (1 € = 1,08 $ ; 1 $ = 113 points) ──
// Flux « à la Twitch/YouTube » : Tournely dépose une demande signée dans le pont
// partagé (index.js → skypOAuthBridge) ; l'utilisateur l'autorise connecté au site
// (/skypointy/oauth.html) ; Skypointy délivre un code ; Tournely le consomme ici
// pour débiter les points via le ledger Skypointy (idempotent par ID externe).
const SKYP_EUR_TO_USD = 1.08;
const SKYP_POINTS_PER_USD = 113;
function skypPointsFor(amountEur) {
  return Math.ceil(Number(amountEur || 0) * SKYP_EUR_TO_USD * SKYP_POINTS_PER_USD);
}

// Débuter un paiement en points : crée la demande dans le pont et renvoie l'URL
// de consentement Skypointy. Le montant (points) est FIXÉ ici côté serveur,
// jamais par l'URL ou le frontend.
app.post("/api/tourn/payments/skypoints/begin", requireTournAuth, (req, res) => {
  const u = req.tournUser;
  const { orderId } = req.body || {};
  const order = (tournDB.payments || []).find(p => p.id === orderId && p.userId === u.id);
  if (!order) return res.status(404).json({ success: false, message: "Commande introuvable" });
  if (order.status === "paid") return res.json({ success: true, alreadyPaid: true, entitlements: computeEntitlements(u) });
  const bridge = deps.skypOAuthBridge;
  if (!bridge) return res.status(503).json({ success: false, message: "Paiement Skypoints indisponible (pont manquant)." });
  const points = skypPointsFor(order.amount);
  const planLabel = order.plan === "ia" ? "Mode IA (15 €/mois)" : order.plan === "neon" ? "Style Néon (3 €)" : order.plan;
  const reqId = uuidv4();
  bridge.requests.set(reqId, {
    app: "Tournely",
    orderId: order.id,
    plan: order.plan,
    planLabel,
    points,
    expiresAt: Date.now() + 10 * 60 * 1000,
    // Retour après consentement : la page Skypointy renvoie vers le panel paiement avec le code
    redirectUrl: "/sertourn/payment.html?order=" + encodeURIComponent(order.id) + "&token=" + encodeURIComponent(u.token) + "&skp_code=",
  });
  tournLog("payment_skypoints_begin", u.name, u.name, `${planLabel} = ${points} pts (ordre ${order.id})`);
  res.json({ success: true, points, consentUrl: "/skypointy/oauth.html?app=tournely&request=" + encodeURIComponent(reqId), orderId: order.id });
});

// Confirmer un paiement en points : consomme le code Skypointy (débit ledger),
// puis marque la commande payée via le point unique markOrderPaid().
app.post("/api/tourn/payments/skypoints/confirm", requireTournAuth, async (req, res) => {
  const u = req.tournUser;
  const { orderId, code } = req.body || {};
  const order = (tournDB.payments || []).find(p => p.id === orderId && p.userId === u.id);
  if (!order) return res.status(404).json({ success: false, message: "Commande introuvable" });
  if (order.status === "paid") return res.json({ success: true, alreadyPaid: true, entitlements: computeEntitlements(u) });
  if (!code) return res.status(400).json({ success: false, message: "Code d'autorisation manquant." });
  const bridge = deps.skypOAuthBridge;
  if (!bridge) return res.status(503).json({ success: false, message: "Paiement Skypoints indisponible (pont manquant)." });
  try {
    // Consomme le code auprès de Skypointy (même process → fetch local).
    const proto = req.protocol || "http";
    const host = req.get("host") || ("localhost:" + (process.env.PORT || 3000));
    const r = await fetch(proto + "://" + host + "/api/skypointy/oauth/consume", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ code }),
    });
    const j = await r.json().catch(() => ({ success: false, message: "Réponse invalide de Skypointy" }));
    if (!r.ok || !j.success) {
      if (j.duplicate) return res.status(409).json({ success: false, message: "Cette commande a déjà été payée." });
      return res.status(r.status || 402).json({ success: false, message: j.message || "Débit Skypoints refusé." });
    }
    if (String(j.orderId) !== String(order.id))
      return res.status(400).json({ success: false, message: "Code valide mais pour une autre commande." });
    order.provider = "skypoints";
    order.skypUserId = j.userId;
    order.skypTransactionId = j.transactionId;
    order.pointsPaid = j.points;
    markOrderPaid(order);
    res.json({ success: true, entitlements: computeEntitlements(u), points: j.points });
  } catch (e) {
    res.status(502).json({ success: false, message: "Échec du paiement Skypoints : " + (e.message || e) });
  }
});

// ── ADMIN : achats / annulations (remboursement Skypoints optionnel) ──
// Liste tous les paiements (avec le nom de l'utilisateur) pour la gestion admin.
app.get("/api/tourn/admin/payments", requireTournAdmin, (req, res) => {
  const list = (tournDB.payments || [])
    .map(p => {
      const u = tournDB.users.find(x => x.id === p.userId);
      return { ...p, userName: u ? u.name : p.userName };
    })
    .sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
  res.json({ success: true, payments: list });
});

// Annuler un achat. `refund=true` : rembourse les points Skypoints si le paiement
// a été fait en points (via le pont → ledger, idempotent par commande).
// `refund=false` : annulation sèche (aucun crédit en retour).
// L'entitlement est recalculé automatiquement (computeEntitlements ne regarde
// que les paiements `paid`).
app.post("/api/tourn/admin/payments/:id/cancel", requireTournAdmin, async (req, res) => {
  const admin = req.tournUser;
  const { refund } = req.body || {};
  const order = (tournDB.payments || []).find(p => p.id === req.params.id);
  if (!order) return res.status(404).json({ success: false, message: "Paiement introuvable" });
  if (order.status === "cancelled")
    return res.status(409).json({ success: false, message: "Ce paiement est déjà annulé." });
  if (order.status !== "paid")
    return res.status(400).json({ success: false, message: "Seul un paiement payé peut être annulé." });

  let refundInfo = null;
  if (refund) {
    // Remboursement des points uniquement si le paiement a été fait en points Skypoints
    if (order.provider === "skypoints" && order.pointsPaid) {
      const bridge = deps.skypOAuthBridge;
      if (!bridge || !bridge.refund)
        return res.status(503).json({ success: false, message: "Pont Skypointy indisponible pour le remboursement." });
      const r = bridge.refund({
        orderId: order.id,
        userId: order.skypUserId || order.userId,
        points: order.pointsPaid,
        app: "Tournely",
      });
      if (!r.ok) {
        if (r.duplicate) return res.status(409).json({ success: false, message: r.error });
        return res.status(402).json({ success: false, message: r.error || "Remboursement refusé." });
      }
      refundInfo = { amount: order.pointsPaid, transactionId: r.transactionId };
    }
    // Paiement non-Skypoints (PayPal/simulate) : l'annulation est enregistrée sans crédit
    // automatique (le remboursement PayPal se fait depuis le dashboard PayPal).
  }

  order.status = "cancelled";
  order.cancelledAt = Date.now();
  order.cancelledBy = admin.name;
  order.refunded = refundInfo ? { points: refundInfo.amount, transactionId: refundInfo.transactionId } : (refund ? { points: 0, note: "paiement non-Skypoints — remboursement manuel" } : null);
  saveTournDB();
  tournLog("payment_cancel", admin.name, order.userName || order.userId,
    `${order.plan === "ia" ? "Mode IA" : "Style Néon"} ${order.id} annulé${refundInfo ? ` — remboursé ${refundInfo.amount} pts` : (refund ? " — remboursement manuel" : " — sans remboursement")}`);
  const owner = tournDB.users.find(u => u.id === order.userId);
  res.json({ success: true, order, entitlements: owner ? computeEntitlements(owner) : null });
});

// Exécuter l'IA — vérifiée côté serveur (entitlement actif requis)
// ── Assistant IA (T4, 15 €/mois) — analyse les DONNÉES RÉELLES du tournoi et propose
//    des actions validables par l'organisateur. Aucune donnée inventée : quand une
//    information manque, le constat l'indique (données à synchroniser via l'extension).
function iaFindEvent(u, eventId) {
  const synced = (tournDB.matcherinoEvents || []).find(m => m.userId === u.id && (m.events || []).some(ev => String(ev.id) === String(eventId)));
  if (!synced) return null;
  return (synced.events || []).find(ev => String(ev.id) === String(eventId)) || null;
}
function iaAnalyze(u, eventId) {
  const event = iaFindEvent(u, eventId);
  const settings = (tournDB.tournamentSettings || []).find(s => s.userId === u.id && s.eventId === String(eventId)) || {};
  const messages = tournamentMessages(u, eventId);
  const servers = (tournDB.discordServers || []).filter(s => s.userId === u.id);
  const ent = computeEntitlements(u);
  const tier = Math.min(Math.max(Number(u.tier) || 0, 0), 4);
  const teams = event ? (Array.isArray(event.teamsList) ? event.teamsList.length : Number(event.teams) || 0) : 0;
  const bracket = (event && event.bracket) || {};
  const bracketSize = Number(bracket.actualSize || bracket.size || 0);
  const delay = Number(settings.presenceDelay);
  const autoPresence = !!settings.autoPresence;
  const tkt = (settings.ticketOptions && typeof settings.ticketOptions === "object") ? settings.ticketOptions : {};
  const langs = Array.isArray(tkt.languages) ? tkt.languages : [];
  const brEvents = (tournDB.bracketEvents || []).filter(b => b.userId === u.id && String(b.eventId) === String(eventId));
  const discordMsgs = messages.filter(m => m.kind === "discord");
  const noShow = brEvents.filter(b => b.noShow && b.noShowAt && b.noShowAt < Date.now());
  const f = (level, text) => ({ level, text });
  const analysis = [];

  // 🏆 Structure
  const struct = { findings: [], actions: [] };
  if (!event) {
    struct.findings.push(f("info", "Aucune donnée synchronisée pour ce tournoi. Ouvre l'extension Tournely sur la page Matcherino du tournoi pour synchroniser les informations (équipes, bracket, participants)."));
  } else {
    const st = String(event.status || "");
    const stLabel = { "in-progress": "en cours", "ready": "prêt", "completed": "terminé", "published": "publié" }[st] || st || "inconnu";
    struct.findings.push(f("ok", `Tournoi « ${event.name || eventId} » — statut : ${stLabel}.`));
    if (bracketSize && teams > 0) {
      if (teams === bracketSize) struct.findings.push(f("ok", `${teams} équipes pour un bracket de ${bracketSize} — structure complète.`));
      else if (teams > bracketSize) struct.findings.push(f("danger", `${teams} équipes pour un bracket de ${bracketSize} — trop d'équipes, la structure doit être ajustée.`));
      else struct.findings.push(f("warn", `${teams} équipes synchronisées pour un bracket de ${bracketSize} — des équipes peuvent manquer.`));
    } else if (teams > 0) {
      struct.findings.push(f("info", `${teams} équipe(s) détectée(s) — taille du bracket inconnue.`));
    } else {
      struct.findings.push(f("info", "Aucune équipe synchronisée pour l'instant (données Matcherino à rafraîchir via l'extension)."));
    }
  }
  if (tier < 4) struct.findings.push(f("info", `Mode IA disponible au tier 4 (actuel : tier ${tier}).`));
  analysis.push({ id: "structure", icon: "🏆", title: "Structure du tournoi", ...struct });

  // 👥 Équipes
  const tFind = [], tAct = [];
  const list = event && Array.isArray(event.teamsList) ? event.teamsList : [];
  const incomplete = list.filter(t => !Array.isArray(t.members) || t.members.length === 0);
  const noCapt = list.filter(t => !t.captain && (!Array.isArray(t.members) || !t.members.some(m => m.captain)));
  if (list.length === 0) tFind.push(f("info", "Aucune liste d'équipes synchronisée — les données arrivent quand l'extension lit la page Matcherino."));
  else {
    tFind.push(f("ok", `${list.length} équipe(s) dans la liste synchronisée.`));
    if (incomplete.length) tFind.push(f("warn", `${incomplete.length} équipe(s) sans membre déclaré : ${incomplete.slice(0, 5).map(t => t.name || t.id).join(", ")}${incomplete.length > 5 ? "…" : ""}.`));
    if (noCapt.length) tFind.push(f("warn", `${noCapt.length} équipe(s) sans capitaine identifié.`));
    if (!incomplete.length && !noCapt.length) tFind.push(f("ok", "Toutes les équipes semblent complètes (membres + capitaine)."));
  }
  analysis.push({ id: "teams", icon: "👥", title: "Équipes", findings: tFind, actions: tAct });

  // 🧩 Bracket
  const bFind = [], bAct = [];
  const bStatus = String(bracket.status || "");
  if (!bracket || !bStatus) bFind.push(f("info", "Statut du bracket inconnu (non synchronisé — l'extension doit être ouverte sur le bracket Matcherino)."));
  else {
    const label = { "ready": "prêt à démarrer", "in-progress": "en cours", "completed": "terminé" }[bStatus] || bStatus;
    bFind.push(f("ok", `Bracket ${bracket.kind || ""} — statut : ${label} (${Number(bracket.entrants) || 0} inscrits).`));
  }
  if (brEvents.length) bFind.push(f("ok", `${brEvents.length} événement(s) de bracket détecté(s) par l'extension.`));
  else bFind.push(f("info", "Aucun événement de bracket détecté pour l'instant (démarrage, matchs prêts, scores)."));
  analysis.push({ id: "bracket", icon: "🧩", title: "Bracket", findings: bFind, actions: bAct });

  // ⚔️ Matchs
  const mFind = [], mAct = [];
  const matchEvents = brEvents.filter(b => /match|set|score|prêt|prêt|prépar/i.test(b.text || ""));
  if (matchEvents.length) {
    mFind.push(f("ok", `${matchEvents.length} événement(s) de match/set détecté(s).`));
    matchEvents.slice(-3).forEach(b => mFind.push(f("info", `· ${b.text}`)));
  } else mFind.push(f("info", "Aucun match/set détecté pour l'instant."));
  if (noShow.length) {
    mFind.push(f("danger", `${noShow.length} équipe(s) potentiellement absente(s) après le délai de présence (${delay || 10} min) : ${noShow.slice(0, 5).map(b => b.team || b.text || "?").join(", ")}.`));
    mAct.push({ label: "Voir les équipes absentes", kind: "goto", data: "participants" });
  }
  analysis.push({ id: "matchs", icon: "⚔️", title: "Matchs / Sets", findings: mFind, actions: mAct });

  // ⏱️ Présence
  const pFind = [], pAct = [];
  if (delay > 0) pFind.push(f("ok", `Délai de présence configuré : ${delay} minute(s).`));
  else { pFind.push(f("warn", "Aucun délai de présence configuré — les équipes absentes ne seront pas détectées automatiquement.")); pAct.push({ label: "Définir un délai de 10 min", kind: "apply", data: { presenceDelay: 10 } }); }
  pFind.push(f(autoPresence ? "ok" : "warn", autoPresence ? "Détection automatique des équipes absentes : active." : "Détection automatique des équipes absentes : désactivée."));
  if (!pAct.length && delay !== 10) pAct.push({ label: `Régler le délai à 10 min`, kind: "apply", data: { presenceDelay: 10 } });
  analysis.push({ id: "presence", icon: "⏱️", title: "Présence", findings: pFind, actions: pAct });

  // 📢 Communications
  const cFind = [], cAct = [];
  if (discordMsgs.length) cFind.push(f("ok", `${discordMsgs.length} message(s) Discord récent(s) lié(s) au tournoi.`));
  else cFind.push(f("info", "Aucun message Discord synchronisé (le canal Discord du tournoi doit être configuré dans Paramètres → Discord)."));
  const annonce = event
    ? `📢 ${event.name} — le tournoi ${String(event.status || "") === "in-progress" ? "est en cours" : "se prépare"} !\n\n${teams ? `👥 ${teams} équipe(s) engagée(s).` : "👥 Inscriptions en cours."}${event.streamLink ? `\n📺 Suivez le live : ${event.streamLink}` : ""}\nBonne chance à tous ! 🏆`
    : `📢 Tournoi — les inscriptions sont ouvertes ! Rendez-vous sur Matcherino pour participer. 🏆`;
  cAct.push({ label: "Copier l'annonce", kind: "copy", data: annonce });
  cAct.push({ label: "Copier un message de check-in", kind: "copy", data: `⏱️ Équipes, pensez à vous présenter avant le début des matchs (délai : ${delay || 10} min). Une équipe absente sera considérée comme forfait. Bonne chance ! 🏆` });
  analysis.push({ id: "comm", icon: "📢", title: "Communications", findings: cFind, actions: cAct });

  // 🎫 Tickets
  const kFind = [], kAct = [];
  if (langs.length) kFind.push(f("ok", `Langues des tickets : ${langs.join(", ")} (défaut : ${tkt.defaultLang || langs[0] || "fr"}).`));
  else { kFind.push(f("warn", "Aucune langue configurée pour les tickets.")); kAct.push({ label: "Configurer les langues", kind: "goto", data: "discord" }); }
  if (!settings.discordChannel) {
    kFind.push(f("warn", "Aucun canal Discord configuré — les tickets ne peuvent pas être créés automatiquement."));
    kAct.push({ label: "Configurer le canal Discord", kind: "goto", data: "discord" });
  }
  analysis.push({ id: "tickets", icon: "🎫", title: "Tickets", findings: kFind, actions: kAct });

  // 📺 Live
  const lFind = [], lAct = [];
  if (event && event.streamLink) lFind.push(f("ok", `Lien de stream configuré : ${event.streamLink}`));
  else { lFind.push(f("warn", "Aucun lien de stream configuré pour ce tournoi.")); lAct.push({ label: "Configurer le live", kind: "goto", data: "live" }); }
  const q = settings.liveQuality || "720";
  lFind.push(f(tier >= 3 && q === "1080" ? "ok" : "info", `Qualité live : ${q}p${tier >= 3 ? "" : " (1080p disponible au tier 3+)"}.`));
  if (tier < 2) lFind.push(f("info", "Le live est disponible à partir du tier 2."));
  analysis.push({ id: "live", icon: "📺", title: "Live", findings: lFind, actions: lAct });

  // Bilan
  const levels = { danger: 0, warn: 0, ok: 0, info: 0 };
  analysis.forEach(a => a.findings.forEach(x => levels[x.level]++));
  const summary = `Analyse terminée : ${levels.danger} point(s) critique(s), ${levels.warn} à surveiller, ${levels.ok} au vert.`;
  return { summary, analysis, draft: annonce, prompt: "" };
}

// ── IA automatique : fournisseur LLM réel (clé optionnelle) ──
// IA_PROVIDER=gemini (défaut auto) | openrouter | openai. Gemini 2.5 Flash dispose d'un
// tier GRATUIT (clé sans carte bancaire, Google AI Studio → aistudio.google.com/api-keys).
// Sans clé configurée (ou si l'API échoue), le moteur local (iaAnalyze) prend le relais :
// le panel ne tombe jamais en panne.
const IA_PROVIDER = process.env.IA_PROVIDER || "auto";
const IA_MODEL = process.env.IA_MODEL || "";
// Lecture lazy des clés : process.env puis fichier .env racine (botEnv n'est défini qu'après)
let _iaEnv = null;
function iaEnvFile() {
  if (!_iaEnv) {
    try { _iaEnv = parseDotEnvFile(path.join(__dirname, "..", "..", ".env")) || {}; } catch { _iaEnv = {}; }
  }
  return _iaEnv;
}
const iaKey = (k) => process.env[k] || iaEnvFile()[k] || "";

function iaProvider() {
  const want = IA_PROVIDER;
  const has = (n, k) => ({ name: n, key: k, label: n === "gemini" ? "Gemini" : n === "openrouter" ? "OpenRouter" : "OpenAI" });
  if (want === "gemini" && iaKey("GEMINI_API_KEY")) return has("gemini", iaKey("GEMINI_API_KEY"));
  if (want === "openrouter" && iaKey("OPENROUTER_API_KEY")) return has("openrouter", iaKey("OPENROUTER_API_KEY"));
  if (want === "openai" && iaKey("OPENAI_API_KEY")) return has("openai", iaKey("OPENAI_API_KEY"));
  if (want === "auto") {
    if (iaKey("GEMINI_API_KEY")) return has("gemini", iaKey("GEMINI_API_KEY"));
    if (iaKey("OPENROUTER_API_KEY")) return has("openrouter", iaKey("OPENROUTER_API_KEY"));
    if (iaKey("OPENAI_API_KEY")) return has("openai", iaKey("OPENAI_API_KEY"));
  }
  return null; // moteur local (aucune clé)
}

async function iaLLM(provider, systemPrompt, userText) {
  const model = IA_MODEL || (provider.name === "gemini" ? "gemini-2.5-flash" : provider.name === "openrouter" ? "meta-llama/llama-3.3-70b-instruct:free" : "gpt-4o-mini");
  let url, body, headers = { "Content-Type": "application/json" };
  if (provider.name === "gemini") {
    url = "https://generativelanguage.googleapis.com/v1beta/models/" + model + ":generateContent?key=" + encodeURIComponent(provider.key);
    body = { contents: [{ parts: [{ text: systemPrompt + "\n\n" + userText }] }], generationConfig: { temperature: 0.4, maxOutputTokens: 3000 } };
  } else {
    url = provider.name === "openrouter" ? "https://openrouter.ai/api/v1/chat/completions" : "https://api.openai.com/v1/chat/completions";
    headers.Authorization = "Bearer " + provider.key;
    body = { model, messages: [{ role: "system", content: systemPrompt }, { role: "user", content: userText }], temperature: 0.4, max_tokens: 3000 };
  }
  const override = process.env.IA_API_OVERRIDE || "";
  if (override) url = override;
  const r = await fetch(url, { method: "POST", headers, body: JSON.stringify(body), signal: AbortSignal.timeout(60000) });
  if (!r.ok) {
    const t = await r.text().catch(() => "");
    throw new Error("LLM " + r.status + " " + t.slice(0, 200));
  }
  const j = await r.json();
  if (provider.name === "gemini") return ((j.candidates && j.candidates[0] && j.candidates[0].content && j.candidates[0].content.parts) || []).map(p => p.text || "").join("\n");
  return (j.choices && j.choices[0] && j.choices[0].message && j.choices[0].message.content) || "";
}

// Contexte compact des données RÉELLES du tournoi envoyé au LLM
function iaContext(u, eventId) {
  const event = iaFindEvent(u, eventId);
  const settings = (tournDB.tournamentSettings || []).find(s => s.userId === u.id && s.eventId === String(eventId)) || {};
  const messages = tournamentMessages(u, eventId).slice(0, 15);
  const servers = (tournDB.discordServers || []).filter(s => s.userId === u.id).map(s => ({ name: s.serverName, id: s.serverId }));
  const ent = computeEntitlements(u);
  return JSON.stringify({
    tournoi: event ? { nom: event.name, id: event.id, statut: event.status, equipes: Array.isArray(event.teamsList) ? event.teamsList.length : event.teams || 0, participants: event.participantsCount || 0, bracket: event.bracket || {}, stream: event.streamLink || "", staff: Array.isArray(event.staff) ? event.staff.length : 0 } : null,
    parametres: { delaiPresenceMin: settings.presenceDelay, detectionAuto: !!settings.autoPresence, languesTickets: (settings.ticketOptions && settings.ticketOptions.languages) || [], canalDiscord: settings.discordChannel || "" },
    messagesRecents: messages,
    serveursDiscord: servers,
    abonnementIA: { actif: ent.ia, expire: ent.iaExpiresAt || null },
  }, null, 1);
}

const IA_SYSTEM_PROMPT = `Tu es l'assistant IA de Tournely, un outil de gestion de tournois esport relié à Matcherino et Discord.
Tu reçois les données RÉELLES d'un tournoi (elles peuvent être incomplètes : si une donnée manque, dis-le honnêtement, n'invente JAMAIS de chiffres).
Réponds UNIQUEMENT avec un JSON valide (pas de texte autour, pas de bloc markdown) au format exact :
{"analysis":[{"id":"structure|teams|bracket|matchs|presence|comm|tickets|live","icon":"🏆|👥|🧩|⚔️|⏱️|📢|🎫|📺","title":"titre","findings":[{"level":"ok|info|warn|danger","text":"constat concis"}],"actions":[{"label":"libellé bouton","kind":"copy|apply|goto","data":"texte à copier (copy) | objet réglage comme {"presenceDelay":10} (apply) | onglet comme discord, live, participants (goto)"}]}],"draft":"brouillon d'annonce du tournoi à copier"}
Règles : couvre les 8 domaines ; constats courts en français ; actions seulement quand pertinentes (0 à 3 par domaine) ; le brouillon est un message public attractif.`;

// Parse la réponse LLM → schéma du panel (fallback : null → moteur local)
function iaParseLLM(text) {
  try {
    let t = String(text || "").trim();
    t = t.replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "").trim();
    const j = JSON.parse(t);
    if (!j || !Array.isArray(j.analysis)) return null;
    const ids = ["structure", "teams", "bracket", "matchs", "presence", "comm", "tickets", "live"];
    const icons = { structure: "🏆", teams: "👥", bracket: "🧩", matchs: "⚔️", presence: "⏱️", comm: "📢", tickets: "🎫", live: "📺" };
    const analysis = j.analysis.slice(0, 8).map(a => ({
      id: ids.includes(a.id) ? a.id : "info",
      icon: a.icon || icons[a.id] || "🤖",
      title: String(a.title || a.id).slice(0, 60),
      findings: Array.isArray(a.findings) ? a.findings.slice(0, 8).map(x => ({ level: ["ok", "info", "warn", "danger"].includes(x.level) ? x.level : "info", text: String(x.text || "").slice(0, 300) })) : [],
      actions: Array.isArray(a.actions) ? a.actions.slice(0, 3).map(x => ({ label: String(x.label || "").slice(0, 60), kind: ["copy", "apply", "goto"].includes(x.kind) ? x.kind : "copy", data: x.data })) : [],
    }));
    const levels = { danger: 0, warn: 0, ok: 0, info: 0 };
    analysis.forEach(a => a.findings.forEach(x => levels[x.level]++));
    return { analysis, draft: String(j.draft || "").slice(0, 1500), summary: `Analyse IA : ${levels.danger} critique(s), ${levels.warn} à surveiller, ${levels.ok} au vert.` };
  } catch { return null; }
}

app.post("/api/tourn/ia/run", requireTournAuth, async (req, res) => {
  const u = req.tournUser;
  const ent = computeEntitlements(u);
  if (!ent.ia)
    return res.status(403).json({ success: false, iaRequired: true, entitlements: ent, message: "Le Mode IA nécessite un abonnement actif (15 €/mois)." });
  const { eventId } = req.body || {};
  if (!eventId) return res.status(400).json({ success: false, message: "eventId requis — sélectionnez d'abord un tournoi." });
  const found = requireTournamentAuth(u, String(eventId));
  if (!found) return res.status(403).json({ success: false, message: "Accès non autorisé à ce tournoi" });
  const prompt = String((req.body || {}).prompt || "").slice(0, 500);
  const local = iaAnalyze(u, String(eventId));
  const provider = iaProvider();
  let out = local, llmError = null, llmUsed = false;
  if (provider) {
    try {
      const userText = iaContext(u, String(eventId)) + (prompt ? "\n\nQuestion de l'organisateur : " + prompt : "\n\nFais l'analyse complète du tournoi et propose tes actions.");
      const llm = await iaLLM(provider, IA_SYSTEM_PROMPT, userText);
      const parsed = iaParseLLM(llm);
      if (parsed) { out = parsed; llmUsed = true; }
      else llmError = "réponse LLM non interprétable — analyse locale utilisée";
    } catch (e) {
      llmError = String(e.message || e).slice(0, 200);
    }
  }
  out.llm = llmUsed;
  out.provider = provider ? provider.label : "local";
  out.llmError = llmError;
  tournLog("ia_run", found.event.name || String(eventId), u.name, `Analyse IA (${out.provider}${llmUsed ? " · LLM" : ""})`);
  res.json({ success: true, message: "Analyse IA terminée", eventId: String(eventId), prompt, ...out });
});

// GET /api/tourn/status — statut public (maintenance = priorité 1 du popup)
app.get("/api/tourn/status", (req, res) => {
  const s = tournDB.settings || {};
  res.json({ success: true, maintenance: !!s.maintenance, message: s.maintenanceMessage || "Tournely est actuellement indisponible pour maintenance." });
});

// POST /api/tourn/matcherino/sync — readEvent.js → Backend Manager → serveur
app.post("/api/tourn/matcherino/sync", requireTournAuth, (req, res) => {
  const u = req.tournUser;
  const { matcherinoId, matcherinoName, events, analytics, activity, liveEvents, bracketEvents } = req.body || {};
  if (!matcherinoId) return res.status(400).json({ success: false, message: "matcherinoId requis" });
  const mid = String(matcherinoId);
  const safeEvents = Array.isArray(events) ? events.map(e => ({
    id: String(e.id || ""), name: String(e.name || ""), type: e.type || "",
    created: e.created || "", status: e.status || "", adminUrl: e.adminUrl || "",
    // Champs riches envoyés par readEvent.js v2 (API Matcherino) — facultatifs, conservés tels quels
    startAt: e.startAt || "", game: e.game || "", goal: Number(e.goal) || 0,
    visits: Number(e.visits) || 0, description: String(e.description || "").slice(0, 500),
    url: e.url || "", source: e.source || "",
    // Nombre d'équipes (bracket) — lu par readEvent.js depuis events/search (bracketActualSize/bracketSize)
    teams: Number(e.teams) || 0,
    // Champs riches readEvent.js v3 (bounties/findById + participants — API Matcherino publique)
    participantsCount: Number(e.participantsCount) || 0,
    staff: Array.isArray(e.staff) ? e.staff.slice(0, 50).map(m => ({ userId: m.userId, name: String(m.name || ""), role: String(m.role || "") })) : [],
    streamLink: String(e.streamLink || ""),
    followers: Number(e.followers) || 0,
    // ── Overview enrichi v4 : goal / payout / stream / bracket (API Matcherino publique) ──
    // ⚠️ goal : readEvent envoie déjà des DOLLARS (meta.goal ÷100, car l'API renvoie des centimes).
    goal: Number(e.goal) || 0,
    timezone: String(e.timezone || ""),
    entryFee: Number(e.entryFee) || 0,
    isTeam: !!e.isTeam,
    playerPoolSize: Number(e.playerPoolSize) || 0,
    teamPoolSize: Number(e.teamPoolSize) || 0,
    payouts: Array.isArray(e.payouts) ? e.payouts.slice(0, 30).map(p => ({
      title: String(p.title || ""), payout: Number(p.payout) || 0,
      placeLow: Number(p.placeLow) || 0, placeHigh: Number(p.placeHigh) || 0, private: !!p.private,
    })) : [],
    streams: Array.isArray(e.streams) ? e.streams.slice(0, 10).map(s => ({
      kind: String(s.kind || ""), url: String(s.url || ""), main: !!s.main,
      verified: !!s.verified, streamerName: String(s.streamerName || ""),
    })) : [],
    sponsorsCount: Number(e.sponsorsCount) || 0,
    activities: Array.isArray(e.activities) ? e.activities.slice(0, 20).map(a => ({
      action: String(a.action || ""), amount: Number(a.amount) || 0,
      by: String(a.by || ""), at: a.at || "",
    })) : [],
    bracket: e.bracket instanceof Object && !Array.isArray(e.bracket) ? {
      id: e.bracket.id || null, size: Number(e.bracket.size) || 0, actualSize: Number(e.bracket.actualSize) || 0,
      kind: String(e.bracket.kind || ""), status: String(e.bracket.status || ""), entrants: Number(e.bracket.entrants) || 0,
      title: String(e.bracket.title || ""), phase: Number(e.bracket.phase) || 0,
      publishedAt: e.bracket.publishedAt || "", statusAt: e.bracket.statusAt || "",
      rounds: Array.isArray(e.bracket.rounds) ? e.bracket.rounds.slice(0, 30).map(x => ({ roundNum: Number(x.roundNum) || 0, status: String(x.status || "") })) : [],
      matches: Array.isArray(e.bracket.matches) ? e.bracket.matches.slice(0, 200).map(m => ({
        id: String(m.id || ""), matchNum: Number(m.matchNum) || 0, status: String(m.status || ""),
        roundNum: Number(m.roundNum) || 0, totalRounds: Number(m.totalRounds) || 0, bracketNum: Number(m.bracketNum) || 0,
        winnerPlacement: Number(m.winnerPlacement) || 0, placement: Number(m.placement) || 0,
        winner: Number(m.winner) || 0, loser: Number(m.loser) || 0,
        winnerMatch: Number(m.winnerMatch) || 0, loserMatch: Number(m.loserMatch) || 0,
        endAt: m.endAt || "", statusAt: m.statusAt || "", createdAt: m.createdAt || "",
        entrantA: m.entrantA ? { entrantId: Number(m.entrantA.entrantId) || 0, score: m.entrantA.score || null, readyAt: m.entrantA.readyAt || null } : null,
        entrantB: m.entrantB ? { entrantId: Number(m.entrantB.entrantId) || 0, score: m.entrantB.score || null, readyAt: m.entrantB.readyAt || null } : null,
        score: String(m.score || ""),
      })) : [],
    } : {},
    teamsList: Array.isArray(e.teamsList) ? e.teamsList.slice(0, 200).map(t => ({
      id: t.id, name: String(t.name || ""), avatar: String(t.avatar || ""),
      complete: !!t.complete, placement: Number(t.placement) || 0, captain: String(t.captain || ""),
      members: Array.isArray(t.members) ? t.members.map(m => ({
        userId: m.userId, name: String(m.name || ""), authId: String(m.authId || ""),
        provider: String(m.provider || ""), captain: !!m.captain,
        character: String(m.character || ""), bgcolor: String(m.bgcolor || ""),
        gameUsername: String(m.gameUsername || ""),
      })) : [],
    })) : [],
    participants: Array.isArray(e.participants) ? e.participants.slice(0, 500).map(p => ({
      userId: p.userId, name: String(p.name || ""), gameUsername: String(p.gameUsername || ""),
      character: String(p.character || ""), provider: String(p.provider || ""), placement: Number(p.placement) || 0,
    })) : [],
  })).filter(e => e.id) : [];
  // ── Étape 26-27 : identité Matcherino associée (vérifiée côté serveur — jamais trust du frontend) ──
  const accounts = Array.isArray(u.matcherinoAccounts) ? u.matcherinoAccounts : (u.matcherinoAccounts = []);
  const linkedToOther = tournDB.users.some(x => x.id !== u.id && Array.isArray(x.matcherinoAccounts) && x.matcherinoAccounts.some(a => a.id === mid));
  if (linkedToOther)
    return res.status(403).json({ success: false, message: "Ce compte Matcherino est déjà associé à un autre compte Tournely." });
  if (!accounts.some(a => a.id === mid)) {
    const utier = Math.min(Math.max(Number(u.tier) || 0, 0), 4);
    // Bloqué uniquement si l'ID est DIFFÉRENT de l'identité primaire ET que le multi-comptes
    // n'est pas disponible (tier < 3). Un premier sync avec le MÊME id que le primaire
    // (ex. matcherinoId en base sans matcherinoAccounts) reste autorisé.
    if (String(u.matcherinoId || "") !== mid && utier < 3 && (accounts.length > 0 || u.matcherinoId)) {
      // Étape 26 : notification au titulaire du compte (log + email)
      tournLog("matcherino_mismatch", u.name, u.name, `Tentative de sync avec un compte Matcherino non associé (${mid})`);
      sendMail(u.email, "⚠️ Compte Matcherino non associé", emailHtml(
        "Tentative détectée",
        `<p style="color:#94a3b8">Bonjour <strong>${u.name}</strong>,</p>
        <p style="color:#e2e8f0">Une tentative d'utilisation de votre compte Tournely avec un <strong>compte Matcherino non associé</strong> (${mid}) a été détectée et bloquée.</p>
        <p style="color:#94a3b8">Si c'était vous, associez le compte depuis le mini-panel (tier 3+). Sinon, contactez un administrateur.</p>`
      )).catch(() => {});
      return res.status(403).json({ success: false, message: "Ce compte Matcherino n'est pas associé à votre compte Tournely. Le multi-comptes est réservé au tier 3 (Élite).", matcherinoMismatch: true });
    }
    // Premier compte = identité primaire ; comptes suivants = associés (tier 3+)
    accounts.push({ id: mid, name: matcherinoName || "", primary: !u.matcherinoId, addedAt: Date.now() });
    if (!u.matcherinoId) u.matcherinoId = mid;
    tournLog("matcherino_associate", u.name, u.name, `Compte Matcherino ${mid} associé`);
  }
  const entry = tournDB.matcherinoEvents.find(x => x.userId === u.id && x.matcherinoId === mid);
  const safeActivity = Array.isArray(activity) ? activity.map(a => String(a).slice(0, 300)).slice(0, 20) : [];
  // 🧩 Événements bracket détectés par readEvent.js (démarrage, match prêt, score…)
  const safeBracketEvents = Array.isArray(bracketEvents) ? bracketEvents.map(b => ({
    eventId: String(b.eventId || ""), type: String(b.type || ""), text: String(b.text || "").slice(0, 300), ts: Number(b.ts) || Date.now(),
  })).filter(b => b.eventId) : [];
  if (safeBracketEvents.length) {
    if (!Array.isArray(tournDB.bracketEvents)) tournDB.bracketEvents = [];
    for (const b of safeBracketEvents) {
      // Dédup : on n'enregistre qu'une fois chaque texte d'événement (par utilisateur/événement)
      const dup = tournDB.bracketEvents.some(x => x.userId === u.id && x.eventId === b.eventId && x.text === b.text);
      if (!dup) { tournDB.bracketEvents.push({ ...b, userId: u.id }); }
    }
    // Garde-fou : 100 événements bracket max par utilisateur
    const mine = tournDB.bracketEvents.filter(x => x.userId === u.id);
    if (mine.length > 100) {
      const excess = mine.length - 100;
      const sorted = [...mine].sort((a, b) => (a.ts || 0) - (b.ts || 0));
      for (let i = 0; i < excess; i++) {
        const idx = tournDB.bracketEvents.indexOf(sorted[i]);
        if (idx >= 0) tournDB.bracketEvents.splice(idx, 1);
      }
    }
  }
  // Événements « Live » découverts sur /supercell/events ou /supercell/live (scraper 2)
  const safeLiveEvents = Array.isArray(liveEvents) ? liveEvents.map(e => ({
    id: String(e.id || ""), name: String(e.name || "").slice(0, 200),
    date: String(e.date || ""), prizePool: String(e.prizePool || ""),
    url: String(e.url || ""), source: "live",
  })).filter(e => e.id) : [];
  if (entry) {
    entry.events = safeEvents;
    entry.analytics = analytics || {};
    entry.activity = safeActivity;
    entry.liveEvents = safeLiveEvents;
    entry.matcherinoName = matcherinoName || entry.matcherinoName;
    entry.updatedAt = Date.now();
  } else {
    tournDB.matcherinoEvents.push({ userId: u.id, matcherinoId: mid, matcherinoName: matcherinoName || "", events: safeEvents, analytics: analytics || {}, activity: safeActivity, liveEvents: safeLiveEvents, updatedAt: Date.now() });
  }
  // 🧹 Nettoyage auto des tournois TERMINÉS : tout ce qui a été enregistré pendant
  // le tournoi (tickets, messages Discord, événements bracket, annonces, paramètres)
  // est supprimé pour libérer de la place. Déclenché quand l'événement Matcherino
  // passe au statut terminé (completed/ended/finished).
  const FINISHED = new Set(["completed", "ended", "finished"]);
  let cleaned = 0;
  for (const ev of safeEvents) {
    if (FINISHED.has(String(ev.status || "").toLowerCase())) {
      const eid = String(ev.id);
      const before = tournDB.tickets.length + tournDB.discordMessages.length + tournDB.bracketEvents.length + tournDB.announcements.length + tournDB.tournamentSettings.length;
      tournDB.tickets = (tournDB.tickets || []).filter(x => !(x.userId === u.id && String(x.eventId) === eid));
      tournDB.discordMessages = (tournDB.discordMessages || []).filter(x => !(x.userId === u.id && String(x.eventId) === eid));
      tournDB.bracketEvents = (tournDB.bracketEvents || []).filter(x => !(x.userId === u.id && String(x.eventId) === eid));
      tournDB.announcements = (tournDB.announcements || []).filter(x => !(x.userId === u.id && String(x.eventId) === eid));
      tournDB.tournamentSettings = (tournDB.tournamentSettings || []).filter(x => !(x.userId === u.id && String(x.eventId) === eid));
      const after = tournDB.tickets.length + tournDB.discordMessages.length + tournDB.bracketEvents.length + tournDB.announcements.length + tournDB.tournamentSettings.length;
      if (before !== after) { cleaned++; tournLog("tournament_cleanup", ev.name || eid, u.name, `Tournoi terminé — données nettoyées (${before - after} entrées)`); }
    }
  }
  if (cleaned) saveTournDB();
  res.json({ success: true, count: safeEvents.length, cleaned });
});

// ── Étape 27 : gestion des comptes Matcherino associés (multi-comptes, tier 3+) ──
app.post("/api/tourn/matcherino/associate", requireTournAuth, (req, res) => {
  const u = req.tournUser;
  const { matcherinoId, matcherinoName } = req.body || {};
  if (!matcherinoId) return res.status(400).json({ success: false, message: "matcherinoId requis" });
  const tier = Math.min(Math.max(Number(u.tier) || 0, 0), 4);
  if (tier < 3) return res.status(403).json({ success: false, message: "L'association de comptes Matcherino est réservée au tier 3 (Élite)." });
  const accounts = Array.isArray(u.matcherinoAccounts) ? u.matcherinoAccounts : (u.matcherinoAccounts = []);
  const mid = String(matcherinoId);
  if (accounts.some(a => a.id === mid)) return res.json({ success: true, already: true });
  const linkedToOther = tournDB.users.some(x => x.id !== u.id && Array.isArray(x.matcherinoAccounts) && x.matcherinoAccounts.some(a => a.id === mid));
  if (linkedToOther) return res.status(403).json({ success: false, message: "Ce compte Matcherino est déjà associé à un autre compte Tournely." });
  accounts.push({ id: mid, name: matcherinoName || "", primary: false, addedAt: Date.now() });
  saveTournDB();
  tournLog("matcherino_associate", u.name, u.name, `Compte Matcherino ${mid} associé`);
  res.json({ success: true });
});

app.delete("/api/tourn/matcherino/accounts/:id", requireTournAuth, (req, res) => {
  const u = req.tournUser;
  const accounts = Array.isArray(u.matcherinoAccounts) ? u.matcherinoAccounts : [];
  const acc = accounts.find(a => a.id === String(req.params.id));
  if (!acc) return res.status(404).json({ success: false, message: "Compte non associé" });
  if (acc.primary || accounts.length === 1) return res.status(400).json({ success: false, message: "Impossible de retirer le compte primaire" });
  u.matcherinoAccounts = accounts.filter(a => a.id !== String(req.params.id));
  tournDB.matcherinoEvents = tournDB.matcherinoEvents.filter(x => !(x.userId === u.id && x.matcherinoId === String(req.params.id)));
  saveTournDB();
  tournLog("matcherino_unlink", u.name, u.name, `Compte Matcherino ${req.params.id} retiré`);
  res.json({ success: true });
});

// GET /api/tourn/me/tournaments — tournois synchronisés + état des demandes d'accès (étape 37 : tier + limites)
app.get("/api/tourn/me/tournaments", requireTournAuth, (req, res) => {
  const u = req.tournUser;
  const synced = tournDB.matcherinoEvents.filter(x => x.userId === u.id);
  const myReqs = tournDB.tournamentRequests.filter(r => r.userId === u.id);
  const acceptedIds = new Set(myReqs.filter(r => r.status === "accepted").map(r => r.eventId));
  const pendingIds = new Set(myReqs.filter(r => r.status === "pending").map(r => r.eventId));
  const tier = Math.min(Math.max(Number(u.tier) || 0, 0), 4);
  const limit = TIER_TOURNAMENT_LIMIT[tier]; // undefined = illimité
  const used = new Set(myReqs.filter(r => r.status === "accepted" || r.status === "pending").map(r => r.eventId)).size;
  res.json({
    success: true,
    tier: { tier, limit: limit !== undefined ? limit : null, used },
    accounts: synced.map(x => ({ matcherinoId: x.matcherinoId, matcherinoName: x.matcherinoName, updatedAt: x.updatedAt, primary: String(x.matcherinoId) === String(u.matcherinoId) })),
    tournaments: synced.flatMap(x => (x.events || []).map(ev => ({
      ...ev, matcherinoId: x.matcherinoId,
      analytics: x.analytics || {},
      authStatus: acceptedIds.has(ev.id) ? "authorized" : pendingIds.has(ev.id) ? "pending" : "none",
    }))),
    // Événements « Live » découverts (source 2) — prêts à être affichés dans le panel
    liveEvents: synced.flatMap(x => (x.liveEvents || []).map(ev => ({ ...ev, matcherinoId: x.matcherinoId, updatedAt: x.updatedAt }))),
    requests: myReqs,
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// ─────────────────────────────────────────────────────────────────────────────
// Actions réelles Matcherino (check-in, force check-in, démarrage, validation)
// Appels API DIRECTS vers api.matcherino.com : le serveur échange le
// refreshToken (cookie « credentials » du navigateur connecté) contre un
// access token JWT (POST /__api/auth/token), puis appelle les endpoints
// /__api/brackets/* avec le header x-mno-auth. L'état du bracket se lit sur
// l'API publique (GET sans session).
// ─────────────────────────────────────────────────────────────────────────────
const PW_BASE = `http://localhost:${process.env.PORT || 3000}`;
const sleepMs = (ms) => new Promise((r) => setTimeout(r, ms));

// L'événement appartient-il à l'utilisateur ? (même logique que les autres routes)
function ownedEvent(u, eventId) {
  return tournDB.matcherinoEvents.some(x => x.userId === u.id && (x.events || []).some(ev => String(ev.id) === String(eventId)));
}
function findEvent(eventId) {
  for (const x of (tournDB.matcherinoEvents || [])) {
    const ev = (x.events || []).find(e => String(e.id) === String(eventId));
    if (ev) return ev;
  }
  return null;
}

// Session Matcherino : refreshToken + access token (JWT) mémorisés côté serveur.
// Le refreshToken est lu depuis le navigateur connecté (cookie credentials) ou
// depuis le fichier .freebuff/mc-credentials.txt (fallback) ; le JWT est obtenu
// par échange POST /__api/auth/token { appName: "WEB", refreshToken } et
// rafraîchi automatiquement.
let mcRefresh = null;
let mcJwt = null;
let mcJwtAt = 0;

const MC_CRED_FILE = require("path").join(require("os").homedir() ? process.cwd() : "", ".freebuff/mc-credentials.txt");

function mcSaveRefreshToFile(rt) {
  try {
    require("fs").writeFileSync(MC_CRED_FILE, "credentials=" + encodeURIComponent(JSON.stringify({ refreshToken: rt })), "utf8");
  } catch (e) {}
}

function mcReadRefreshFromFile() {
  try {
    if (require("fs").existsSync(MC_CRED_FILE)) {
      const c = require("fs").readFileSync(MC_CRED_FILE, "utf8").trim();
      const m = c.match(/credentials=([^;]*)/);
      if (m) {
        const j = JSON.parse(decodeURIComponent(m[1]));
        if (j && j.refreshToken) return j.refreshToken;
      }
    }
  } catch (e) {}
  return null;
}

async function mcReadRefreshFromBrowser() {
  try {
    const r = await fetch(PW_BASE + "/pw/eval", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ js: "document.cookie" }) });
    const d = await r.json();
    if (!d.ok) return;
    const c = String(d.result || "");
    const m = c.match(/credentials=([^;]*)/);
    if (m) {
      const j = JSON.parse(decodeURIComponent(m[1]));
      if (j && j.refreshToken) {
        mcRefresh = j.refreshToken;
        mcSaveRefreshToFile(j.refreshToken);
      }
    }
  } catch (e) {}
}

// Access token JWT : échange du refreshToken (ou réutilisation du JWT en cours).
async function mcJwtToken() {
  if (mcJwt && Date.now() - mcJwtAt < 50 * 60 * 1000) return mcJwt;
  await mcReadRefreshFromBrowser();
  if (!mcRefresh) mcRefresh = mcReadRefreshFromFile();
  if (!mcRefresh) throw new Error("Session Matcherino non disponible — ouvrez le navigateur connecté à Matcherino.");
  const r = await fetch("https://api.matcherino.com/__api/auth/token", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ appName: "WEB", refreshToken: mcRefresh }),
  });
  const j = await r.json().catch(() => null);
  const tok = j && j.body && j.body.accessToken;
  if (!tok) {
    const msg = (j && j.error && j.error.message) || (j && j.body && j.body.message) || ("HTTP " + r.status);
    throw new Error("Échange de session Matcherino refusé — reconnectez-vous sur Matcherino. (" + msg + ")");
  }
  mcJwt = tok;
  mcJwtAt = Date.now();
  if (j.body.refreshToken) {
    mcRefresh = j.body.refreshToken;
    mcSaveRefreshToFile(j.body.refreshToken);
  }
  return mcJwt;
}

// État réel du bracket — API publique (lecture sans session).
async function mcBracket(eventId) {
  const r = await fetch(`https://api.matcherino.com/__api/brackets?bountyId=${eventId}&id=0&cb=${Date.now()}`, { cache: "no-store" });
  const j = await r.json().catch(() => null);
  const b = j && j.body && j.body[0];
  if (!b) throw new Error("Impossible de lire l'état du bracket (ID tournoi invalide ?)");
  return {
    id: b.id,
    status: b.status || "",
    phase: b.phase,
    startAt: b.startAt || null,
    kind: b.kind || "",
    title: b.title || "",
    size: b.size || 0,
    actualSize: b.actualSize || 0,
    publishedAt: b.publishedAt || null,
    config: b.config || null,
    checkIn: b.config && b.config.checkInStart ? { start: b.config.checkInStart, end: (b.config && b.config.checkInEnd) || null } : null,
    entrants: (b.entrants || []).map(e => ({ id: e.id, name: e.name, status: e.status, ready: !!e.ready, teamId: e.teamId || 0 })),
    readyCount: (b.entrants || []).filter(e => e.ready).length,
    entrantCount: (b.entrants || []).length,
    matches: (b.matches || []).map(m => ({
      id: m.id,
      matchNum: m.matchNum || 0,
      status: m.status || "",
      roundNum: m.roundNum || 0,
      totalRounds: m.totalRounds || 0,
      placement: m.placement || 0,
      entrantA: m.entrantA ? { entrantId: m.entrantA.entrantId, score: m.entrantA.score != null ? m.entrantA.score : null } : null,
      entrantB: m.entrantB ? { entrantId: m.entrantB.entrantId, score: m.entrantB.score != null ? m.entrantB.score : null } : null,
      winner: m.winner || 0,
    })),
  };
}

// POST authentifié vers l'API Matcherino.
async function mcApiPost(path, body) {
  const jwt = await mcJwtToken();
  const r = await fetch("https://api.matcherino.com/__api" + path, {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-mno-auth": "Bearer " + jwt },
    body: JSON.stringify(body),
  });
  const txt = await r.text();
  let j = null;
  try { j = JSON.parse(txt); } catch (e) {}
  if (r.status !== 200) {
    const msg = (j && j.error && j.error.message) || txt.slice(0, 160);
    throw new Error("Matcherino: " + msg);
  }
  return j;
}

// Action check-in (POST /brackets/action) : "check-in", "check-in:end", "check-in:pause", "clear-check-in".
async function mcCheckin(bracketId, action) {
  await mcApiPost("/brackets/action", { bracketId, action });
  return { done: true };
}

// Force check-in d'une équipe : si entrantId est fourni → entrant/checkIn/force
// {bracketId, entrantId} (admin) ; sinon entrant/checkIn {bracketId, ready}
// (équipe de la session courante).
async function mcTeamReady(bracketId, ready, entrantId) {
  if (entrantId) {
    await mcApiPost("/brackets/entrant/checkIn/force", { bracketId, entrantId: Number(entrantId) });
  } else {
    await mcApiPost("/brackets/entrant/checkIn", { bracketId, ready: !!ready });
  }
  return { done: true };
}

// Démarre le tournoi : action "start" sur /brackets/action (le bouton réel
// « Start Tournament » du menu Admin Actions envoie cette action).
async function mcStartTournament(bracketId) {
  await mcApiPost("/brackets/action", { bracketId, action: "start" });
  return { done: true };
}

// Clear check-in : vide la fenêtre de check-in configurée (checkInStart/End)
// comme le bouton « Clear Check In » de Matcherino → POST /brackets/update
// avec la config actuelle dont les dates sont vidées.
async function mcClearCheckin(eventId, bracket) {
  const cfg = JSON.parse(JSON.stringify(bracket.config || {}));
  cfg.checkInStart = null;
  cfg.checkInEnd = null;
  if (!cfg.phaseTopN) cfg.phaseTopN = 4;
  const body = { bracketId: bracket.id, bountyId: Number(eventId), kind: bracket.kind || "single-elim", title: bracket.title || "", config: cfg };
  await mcApiPost("/brackets/update", body);
  return { done: true };
}

// Valide / gère une équipe (action sur entrant, admin) — utilisé quand une
// équipe est en attente (pending).
async function mcTeamAction(bracketId, teamId, action) {
  await mcApiPost("/brackets/entrant/action", { bracketId, teamId: Number(teamId) || undefined, action });
  return { done: true };
}


// GET /api/tourn/matcherino/bracket/:eventId — état réel du bracket (check-in, équipes prêtes…)
app.get("/api/tourn/matcherino/bracket/:eventId", requireTournAuth, async (req, res) => {
  try {
    const u = req.tournUser;
    if (!ownedEvent(u, req.params.eventId)) return res.status(403).json({ success: false, message: "Tournoi non rattaché à votre compte" });
    const bracket = await mcBracket(req.params.eventId);
    res.json({ success: true, bracket, browser: { connected: true } });
  } catch (e) {
    res.status(409).json({ success: false, message: e.message, browser: { connected: false } });
  }
});

// POST /api/tourn/matcherino/bracket/:eventId/action
// body: { action: "check-in" | "check-in:end" | "check-in:pause" | "clear-check-in" | "start" | "team-ready" | "team-action", teamId? }
app.post("/api/tourn/matcherino/bracket/:eventId/action", requireTournAuth, async (req, res) => {
  try {
    const u = req.tournUser;
    if (!ownedEvent(u, req.params.eventId)) return res.status(403).json({ success: false, message: "Tournoi non rattaché à votre compte" });
    const { action, teamId, entrantId } = req.body || {};
    if (!action) return res.status(400).json({ success: false, message: "action requise" });
    const eventId = req.params.eventId;
    // bracketId réel (lecture publique)
    const pre = await mcBracket(eventId);
    const bracketId = pre.id;
    let result;
    if (action === "check-in" || action === "check-in:end" || action === "check-in:pause") {
      result = await mcCheckin(bracketId, action);
    } else if (action === "clear-check-in") {
      result = await mcClearCheckin(eventId, pre);
    } else if (action === "start") {
      result = await mcStartTournament(bracketId);
    } else if (action === "team-ready") {
      // Force le check-in d'une équipe précise (entrantId) ou de la session courante
      result = await mcTeamReady(bracketId, true, entrantId);
    } else if (action === "team-action") {
      // Action admin sur une équipe précise (forfeit / drop / requalify / disqualify)
      const sub = (req.body && req.body.subAction) || "disqualify";
      result = await mcTeamAction(bracketId, Number(teamId) || 0, sub);
    } else {
      return res.status(400).json({ success: false, message: "Action inconnue: " + action });
    }
    if (!result.done) return res.status(400).json({ success: false, message: result.message });
    // Relire l'état réel après l'action
    await sleepMs(1200);
    const bracket = await mcBracket(eventId);
    tournLog("matcherino_" + action, eventId, u.name, "");
    res.json({ success: true, action, bracket, message: "Action exécutée sur Matcherino." });
  } catch (e) {
    res.status(409).json({ success: false, message: e.message, session: { connected: false } });
  }
});

// POST /api/tourn/tournament/request — demander l'accès à un tournoi (serveur = source de vérité)
app.post("/api/tourn/tournament/request", requireTournAuth, (req, res) => {
  const u = req.tournUser;
  const { eventId, eventName, matcherinoId } = req.body || {};
  if (!eventId) return res.status(400).json({ success: false, message: "eventId requis" });
  const owned = tournDB.matcherinoEvents.some(x => x.userId === u.id && (!matcherinoId || x.matcherinoId === String(matcherinoId)) && (x.events || []).some(ev => String(ev.id) === String(eventId)));
  if (!owned) return res.status(403).json({ success: false, message: "Tournoi non rattaché à un compte Matcherino synchronisé" });
  // Étape 37 : limite de tournois selon le tier organisateur (extension/panel organisateur) — vérifiée côté serveur
  const tier = Math.min(Math.max(Number(u.tier) || 0, 0), 4);
  const limit = TIER_TOURNAMENT_LIMIT[tier];
  if (limit !== undefined) {
    const used = new Set(tournDB.tournamentRequests.filter(r => r.userId === u.id && (r.status === "accepted" || r.status === "pending")).map(r => r.eventId));
    if (!used.has(String(eventId)) && used.size >= limit)
      return res.status(403).json({ success: false, tierLimit: true, tier, limit, message: `Limite du tier T${tier} atteinte (${limit} tournoi${limit > 1 ? "s" : ""}) — le palier supérieur débloque plus de tournois.` });
  }
  const existing = tournDB.tournamentRequests.find(r => r.userId === u.id && r.eventId === String(eventId));
  if (existing && existing.status === "pending")
    return res.status(400).json({ success: false, message: "Demande déjà en attente" });
  if (existing) { existing.status = "pending"; existing.createdAt = Date.now(); existing.message = ""; }
  else tournDB.tournamentRequests.push({ id: uuidv4(), userId: u.id, userName: u.name, matcherinoId: matcherinoId || "", eventId: String(eventId), eventName: eventName || "", status: "pending", message: "", createdAt: Date.now(), processedAt: null, processedBy: null });
  saveTournDB();
  tournLog("request_tournament", eventName || eventId, u.name, "Demande d'accès tournoi");
  res.json({ success: true });
});

// POST /api/tourn/request — demande d'accès (publique)
app.post("/api/tourn/request", (req, res) => {
  const { name, email, phone, discord, password } = req.body;
  if (!name || !email || !password)
    return res.status(400).json({ success: false, message: "Champs obligatoires manquants (nom, email, mot de passe)" });
  // Refus temporaire (étape 19) : bloquer une nouvelle inscription tant que la période court
  const blocked = tournDB.requests.find(r => r.email.toLowerCase() === email.toLowerCase() && r.status === "rejected" && r.rejectUntil && r.rejectUntil > Date.now());
  if (blocked) return res.status(400).json({ success: false, message: `Inscription refusée — réessayez après le ${new Date(blocked.rejectUntil).toLocaleDateString("fr-FR")}` });
  const existing = tournDB.requests.find(r => r.email.toLowerCase() === email.toLowerCase() && r.status === "pending");
  if (existing) return res.status(400).json({ success: false, message: "Une demande est déjà en attente pour cet email" });
  const alreadyUser = tournDB.users.find(u => u.email.toLowerCase() === email.toLowerCase());
  if (alreadyUser) return res.status(400).json({ success: false, message: "Un compte existe déjà avec cet email" });
  const entry = { id: uuidv4(), name: String(name).trim(), email: String(email).trim().toLowerCase(), phone: phone || "", discord: discord || "", password, status: "pending", message: "", rejectUntil: null, autoToken: null, createdAt: Date.now(), processedAt: null, processedBy: null };
  tournDB.requests.push(entry);
  saveTournDB();
  res.json({ success: true, requestId: entry.id });
});

// GET /api/tourn/request/:id — statut d'une demande
app.get("/api/tourn/request/:id", (req, res) => {
  const r = tournDB.requests.find(x => x.id === req.params.id);
  if (!r) return res.status(404).json({ success: false, message: "Demande introuvable" });
  res.json({
    success: true,
    status: r.status,
    message: r.message || "",
    rejectUntil: r.rejectUntil || null,
    // Connexion automatique après acceptation (étape 2) : token délivré à l'acceptation
    ...(r.status === "accepted" && r.autoToken ? { token: r.autoToken } : {}),
  });
});

// ── Admin: Demandes ──
app.get("/api/tourn/admin/requests", requireTournMod, (req, res) => {
  const { status } = req.query;
  let list = [...tournDB.requests].sort((a,b) => b.createdAt - a.createdAt);
  if (status) list = list.filter(r => r.status === status);
  res.json({ success: true, requests: list.map(r => ({ ...r, password: undefined })) });
});

app.put("/api/tourn/admin/requests/:id/accept", requireTournDecision, (req, res) => {
  const r = tournDB.requests.find(x => x.id === req.params.id);
  if (!r) return res.status(404).json({ success: false, message: "Demande introuvable" });
  if (r.status !== "pending") return res.status(400).json({ success: false, message: "Demande déjà traitée" });
  r.status = "accepted"; r.processedAt = Date.now(); r.processedBy = req.tournUser.name;
  const autoToken = uuidv4();
  const newUser = { id: uuidv4(), name: r.name, email: r.email, phone: r.phone, discord: r.discord, password: r.password, role: req.body.role || "member", tier: Math.min(Math.max(Number(req.body.tier) || 0, 0), 4), banned: false, bannedReason: "", bannedAt: null, banUntil: null, bannedBy: null, matcherinoId: "", token: autoToken, activationCode: genActivationCode(), lastLogin: null, createdAt: Date.now() };
  tournDB.users.push(newUser);
  r.autoToken = autoToken;
  saveTournDB();
  syncAcceptedUser(newUser); // 🤖 bot : suivi + rôle Discord de l'utilisateur accepté
  tournLog("accept_request", r.name, req.tournUser.name, `Demande acceptée, compte créé (tier ${newUser.tier})`);
  // Email de décision (étape 2)
  sendMail(r.email, "✅ Accès Tournely accepté", emailHtml(
    "Votre demande d'accès a été acceptée",
    `<p style="color:#94a3b8">Bonjour <strong>${r.name}</strong>,</p>
     <p style="color:#94a3b8;margin:.75rem 0">Votre demande d'accès à <strong style="color:#60a5fa">Tournely</strong> a été <span style="color:#4ade80;font-weight:700">acceptée</span>.</p>
     <p style="color:#94a3b8;margin:.75rem 0">Ouvrez Matcherino, cliquez sur le bouton <strong>🏆 Tournely</strong> puis connectez-vous avec votre identifiant : <strong style="color:#e2e8f0">${r.email}</strong></p>`,
    "L'équipe Tournely"
  )).catch(() => {});
  res.json({ success: true, userId: newUser.id });
});

app.put("/api/tourn/admin/requests/:id/reject", requireTournDecision, (req, res) => {
  const r = tournDB.requests.find(x => x.id === req.params.id);
  if (!r) return res.status(404).json({ success: false, message: "Demande introuvable" });
  r.status = "rejected"; r.processedAt = Date.now(); r.processedBy = req.tournUser.name; r.message = req.body.message || "";
  // Refus temporaire (étape 19) : durée optionnelle (ms ou jours)
  const durationMs = Number(req.body.durationMs) > 0 ? Number(req.body.durationMs) : 0;
  const durationDays = Number(req.body.durationDays) > 0 ? Number(req.body.durationDays) * 86400000 : 0;
  r.rejectUntil = durationMs || durationDays ? Date.now() + (durationMs || durationDays) : null;
  saveTournDB();
  tournLog("reject_request", r.name, req.tournUser.name, `${r.message}${r.rejectUntil ? ` — réessai après ${new Date(r.rejectUntil).toLocaleDateString("fr-FR")}` : " — refus définitif"}`);
  // Email de refus (étape 2 / 19)
  sendMail(r.email, "❌ Demande d'accès refusée — Tournely", emailHtml(
    "Votre demande d'accès a été refusée",
    `<p style="color:#94a3b8">Bonjour <strong>${r.name}</strong>,</p>
     <p style="color:#94a3b8;margin:.75rem 0">Votre demande d'accès à Tournely a été <span style="color:#f87171;font-weight:700">refusée</span>.</p>
     ${r.message ? `<div style="background:rgba(239,68,68,.08);border:1px solid rgba(239,68,68,.25);border-radius:8px;padding:.9rem;margin:.75rem 0"><p style="color:#f87171;margin:0"><strong>Motif :</strong> ${r.message}</p></div>` : ""}
     ${r.rejectUntil ? `<p style="color:#94a3b8;margin:.75rem 0">Vous pourrez refaire une demande à partir du <strong style="color:#e2e8f0">${new Date(r.rejectUntil).toLocaleDateString("fr-FR")}</strong>.</p>` : `<p style="color:#64748b;font-size:.85rem;margin:.75rem 0">Ce refus est définitif. Contactez un administrateur pour plus d'informations.</p>`}`,
    "L'équipe Tournely"
  )).catch(() => {});
  res.json({ success: true, rejectUntil: r.rejectUntil });
});

app.delete("/api/tourn/admin/requests/:id", requireTournDecision, (req, res) => {
  const idx = tournDB.requests.findIndex(x => x.id === req.params.id);
  if (idx === -1) return res.status(404).json({ success: false });
  tournDB.requests.splice(idx, 1);
  saveTournDB();
  res.json({ success: true });
});

// ── Admin: Utilisateurs ──
app.get("/api/tourn/admin/users", requireTournAdmin, (req, res) => {
  const { q } = req.query;
  let list = [...tournDB.users].sort((a,b) => b.createdAt - a.createdAt);
  if (q) { const ql = q.toLowerCase(); list = list.filter(u => u.name.toLowerCase().includes(ql) || u.email.toLowerCase().includes(ql)); }
  res.json({ success: true, users: list.map(u => ({ ...u, password: undefined, token: undefined })) });
});

app.put("/api/tourn/admin/users/:id/role", requireTournAdmin, (req, res) => {
  const user = tournDB.users.find(u => u.id === req.params.id);
  if (!user) return res.status(404).json({ success: false });
  const { role } = req.body;
  if (!(role in TOURN_ROLE_LEVEL)) return res.status(400).json({ success: false, message: "Rôle invalide" });
  // Seul un superadmin peut accorder le rôle superadmin
  if (role === "superadmin" && req.tournUser.role !== "superadmin")
    return res.status(403).json({ success: false, message: "Seul un Super Admin peut accorder ce rôle" });
  const old = user.role; user.role = role;
  saveTournDB();
  tournLog("change_role", user.name, req.tournUser.name, `${old} → ${role}`);
  res.json({ success: true });
});

// Étape 37 : définir le tier organisateur d'un utilisateur (fonctionnalités extension/panel organisateur)
app.put("/api/tourn/admin/users/:id/tier", requireTournAdmin, (req, res) => {
  const user = tournDB.users.find(u => u.id === req.params.id);
  if (!user) return res.status(404).json({ success: false });
  const tier = Math.round(Number(req.body.tier));
  if (isNaN(tier) || tier < 0 || tier > 4) return res.status(400).json({ success: false, message: "Tier invalide (0-4)" });
  const old = typeof user.tier === "number" ? user.tier : 0;
  user.tier = tier;
  saveTournDB();
  tournLog("change_tier", user.name, req.tournUser.name, `Tier ${old} → ${tier}`);
  res.json({ success: true, tier });
});

app.put("/api/tourn/admin/users/:id/ban", requireTournAdmin, (req, res) => {
  const user = tournDB.users.find(u => u.id === req.params.id);
  if (!user) return res.status(404).json({ success: false });
  // Bannissement daté (étape 17) : durée optionnelle (ms ou jours), null = permanent
  const durationMs = Number(req.body.durationMs) > 0 ? Number(req.body.durationMs) : 0;
  const durationDays = Number(req.body.durationDays) > 0 ? Number(req.body.durationDays) * 86400000 : 0;
  user.banned = true;
  user.bannedReason = req.body.reason || "";
  user.bannedAt = Date.now();
  user.banUntil = durationMs || durationDays ? Date.now() + (durationMs || durationDays) : null;
  user.bannedBy = req.tournUser.name;
  user.token = null;
  tournBanCacheSet(user.id, user.banUntil);
  saveTournDB();
  tournLog("ban", user.name, req.tournUser.name, `${user.bannedReason}${user.banUntil ? ` — jusqu'au ${new Date(user.banUntil).toLocaleDateString("fr-FR")}` : " — permanent"}`);
  res.json({ success: true, banUntil: user.banUntil });
});

app.put("/api/tourn/admin/users/:id/unban", requireTournAdmin, (req, res) => {
  const user = tournDB.users.find(u => u.id === req.params.id);
  if (!user) return res.status(404).json({ success: false });
  user.banned = false; user.bannedReason = ""; user.bannedAt = null; user.banUntil = null; user.bannedBy = null;
  tournBanCacheInvalidate(user.id);
  saveTournDB();
  tournLog("unban", user.name, req.tournUser.name, "");
  res.json({ success: true });
});

// Forcer l'invalidation du cache de bannissement d'un utilisateur (étape 18)
app.post("/api/tourn/admin/users/:id/invalidate-ban-cache", requireTournAdmin, (req, res) => {
  tournBanCacheInvalidate(req.params.id);
  res.json({ success: true, invalidated: true });
});

app.delete("/api/tourn/admin/users/:id", requireTournAdmin, (req, res) => {
  const idx = tournDB.users.findIndex(u => u.id === req.params.id);
  if (idx === -1) return res.status(404).json({ success: false });
  const name = tournDB.users[idx].name;
  tournDB.users.splice(idx, 1);
  saveTournDB();
  tournLog("delete_user", name, req.tournUser.name, "");
  res.json({ success: true });
});

app.put("/api/tourn/admin/users/:id/reset-password", requireTournAdmin, (req, res) => {
  const user = tournDB.users.find(u => u.id === req.params.id);
  if (!user) return res.status(404).json({ success: false });
  const { newPassword } = req.body;
  if (!newPassword) return res.status(400).json({ success: false, message: "Nouveau mot de passe requis" });
  user.password = newPassword; user.token = null;
  saveTournDB();
  tournLog("reset_password", user.name, req.tournUser.name, "");
  res.json({ success: true });
});

// ── Admin: Logs ──
app.get("/api/tourn/admin/logs", requireTournAdmin, (req, res) => {
  res.json({ success: true, logs: tournDB.actionLogs.slice(0, 200) });
});

// ── Admin: Stats ──
app.get("/api/tourn/admin/stats", requireTournAdmin, (req, res) => {
  res.json({ success: true, stats: {
    totalUsers: tournDB.users.length,
    bannedUsers: tournDB.users.filter(u => u.banned).length,
    pendingRequests: tournDB.requests.filter(r => r.status === "pending").length,
    totalRequests: tournDB.requests.length,
    totalTournaments: tournDB.tournaments.length,
  }});
});

// ── Admin: Create user manually ──
app.post("/api/tourn/admin/users", requireTournAdmin, (req, res) => {
  const { name, email, password, role, discord } = req.body;
  if (!name || !email || !password) return res.status(400).json({ success: false, message: "Champs requis manquants" });
  if (tournDB.users.find(u => u.email.toLowerCase() === email.toLowerCase()))
    return res.status(400).json({ success: false, message: "Email déjà utilisé" });
  const user = { id: uuidv4(), name, email: email.toLowerCase(), password, role: role || "member", tier: Math.min(Math.max(Number(req.body.tier) || 0, 0), 4), discord: discord || "", phone: "", banned: false, bannedReason: "", matcherinoId: "", token: null, lastLogin: null, createdAt: Date.now() };
  tournDB.users.push(user);
  saveTournDB();
  tournLog("create_user", name, req.tournUser.name, `Rôle: ${user.role}, tier: ${user.tier}`);
  res.json({ success: true, userId: user.id });
});

// ── Admin: Tournaments CRUD ──
app.get("/api/tourn/admin/tournaments", requireTournAdmin, (req, res) => {
  res.json({ success: true, tournaments: tournDB.tournaments || [] });
});
app.post("/api/tourn/admin/tournaments", requireTournAdmin, (req, res) => {
  const { name, game, format, status, description, prize, maxParticipants, date } = req.body;
  if (!name) return res.status(400).json({ success: false, message: "Nom requis" });
  const t = {
    id: uuidv4(), name, game: game || "clash-royale", format: format || "1v1",
    status: status || "draft", description: description || "", prize: prize || "",
    maxParticipants: maxParticipants || null, date: date || null,
    participants: [], createdBy: req.tournUser.id, createdAt: Date.now(),
  };
  tournDB.tournaments.unshift(t);
  saveTournDB();
  tournLog("create_tournament", name, req.tournUser.name, `Statut: ${t.status}`);
  res.json({ success: true, tournament: t });
});
app.put("/api/tourn/admin/tournaments/:id", requireTournAdmin, (req, res) => {
  const t = tournDB.tournaments.find((x) => x.id === req.params.id);
  if (!t) return res.status(404).json({ success: false, message: "Tournoi introuvable" });
  const { name, game, format, status, description, prize, maxParticipants, date } = req.body;
  if (name) t.name = name;
  if (game) t.game = game;
  if (format) t.format = format;
  if (status) t.status = status;
  if (description !== undefined) t.description = description;
  if (prize !== undefined) t.prize = prize;
  if (maxParticipants !== undefined) t.maxParticipants = maxParticipants;
  if (date !== undefined) t.date = date;
  t.updatedAt = Date.now();
  saveTournDB();
  tournLog("update_tournament", t.name, req.tournUser.name, `Statut: ${t.status}`);
  res.json({ success: true, tournament: t });
});
app.delete("/api/tourn/admin/tournaments/:id", requireTournAdmin, (req, res) => {
  const t = tournDB.tournaments.find((x) => x.id === req.params.id);
  if (!t) return res.status(404).json({ success: false, message: "Tournoi introuvable" });
  tournDB.tournaments = tournDB.tournaments.filter((x) => x.id !== req.params.id);
  saveTournDB();
  tournLog("delete_tournament", t.name, req.tournUser.name);
  res.json({ success: true });
});

// ── Admin: Demandes d'accès aux tournois (étapes 3.4 / 36) ──
app.get("/api/tourn/admin/tournament-requests", requireTournMod, (req, res) => {
  const { status } = req.query;
  let list = [...tournDB.tournamentRequests].sort((a, b) => b.createdAt - a.createdAt);
  if (status) list = list.filter(r => r.status === status);
  res.json({ success: true, requests: list });
});
app.put("/api/tourn/admin/tournament-requests/:id/accept", requireTournDecision, (req, res) => {
  const r = tournDB.tournamentRequests.find(x => x.id === req.params.id);
  if (!r) return res.status(404).json({ success: false, message: "Demande introuvable" });
  r.status = "accepted"; r.processedAt = Date.now(); r.processedBy = req.tournUser.name;
  saveTournDB();
  // 🤖 bot : l'organisateur accepté sur un tournoi est suivi + reçoit le rôle Discord
  const accUser = tournDB.users.find(u => u.id === r.userId);
  if (accUser) syncAcceptedUser(accUser);
  tournLog("accept_tournament", r.eventName || r.eventId, req.tournUser.name, "");
  res.json({ success: true });
});
app.put("/api/tourn/admin/tournament-requests/:id/reject", requireTournDecision, (req, res) => {
  const r = tournDB.tournamentRequests.find(x => x.id === req.params.id);
  if (!r) return res.status(404).json({ success: false, message: "Demande introuvable" });
  r.status = "rejected"; r.processedAt = Date.now(); r.processedBy = req.tournUser.name; r.message = req.body.message || "";
  saveTournDB();
  tournLog("reject_tournament", r.eventName || r.eventId, req.tournUser.name, r.message);
  res.json({ success: true });
});

// ── Admin: Paramètres Tournely (maintenance — priorité 1 popup/panel) ──
app.get("/api/tourn/admin/settings", requireTournAdmin, (req, res) => {
  res.json({ success: true, settings: tournDB.settings || {} });
});
app.put("/api/tourn/admin/settings", requireTournSuperAdmin, (req, res) => {
  const { maintenance, maintenanceMessage } = req.body || {};
  tournDB.settings = tournDB.settings || {};
  if (maintenance !== undefined) tournDB.settings.maintenance = !!maintenance;
  if (maintenanceMessage !== undefined) tournDB.settings.maintenanceMessage = String(maintenanceMessage);
  saveTournDB();
  tournLog("settings", "Tournely", req.tournUser.name, `Maintenance: ${tournDB.settings.maintenance ? "ON" : "OFF"}`);
  res.json({ success: true, settings: tournDB.settings });
});

// ══════════════════════════════════════════════════════
//  DISCORD — DEMANDES DE CONNEXION DU BOT (étape 6)
//  L'organisateur demande l'autorisation de connecter le bot à son serveur.
//  Jamais de mot de passe Discord : seul le nom/id du serveur est enregistré.
// ══════════════════════════════════════════════════════
app.post("/api/tourn/discord/request", requireTournAuth, (req, res) => {
  const u = req.tournUser;
  const { firstName, lastName, reason, serverName, serverId, info } = req.body || {};
  if (!firstName || !lastName || !reason || !serverName)
    return res.status(400).json({ success: false, message: "Champs requis : prénom, nom, raison et serveur" });
  const existing = tournDB.discordRequests.find(r => r.userId === u.id && r.status === "pending");
  if (existing) return res.status(400).json({ success: false, message: "Une demande de connexion est déjà en attente" });
  const entry = {
    id: uuidv4(), userId: u.id, userName: u.name,
    firstName: String(firstName).trim(), lastName: String(lastName).trim(),
    reason: String(reason).trim(), serverName: String(serverName).trim(),
    serverId: String(serverId || "").trim(), info: String(info || "").trim().slice(0, 1000),
    status: "pending", message: "",
    createdAt: Date.now(), processedAt: null, processedBy: null,
  };
  tournDB.discordRequests.push(entry);
  saveTournDB();
  tournLog("discord_request", u.name, u.name, `Demande de connexion du bot — serveur ${entry.serverName}`);
  res.json({ success: true, requestId: entry.id });
});

// Mes demandes Discord + serveurs connectés (mini-panel / panel organisateur)
app.get("/api/tourn/me/discord", requireTournAuth, (req, res) => {
  const u = req.tournUser;
  const requests = tournDB.discordRequests.filter(r => r.userId === u.id).sort((a, b) => b.createdAt - a.createdAt);
  const servers = tournDB.discordServers.filter(s => s.userId === u.id);
  res.json({ success: true, requests, servers });
});

// ── Admin: Demandes Discord ──
app.get("/api/tourn/admin/discord-requests", requireTournMod, (req, res) => {
  const { status } = req.query;
  let list = [...tournDB.discordRequests].sort((a, b) => b.createdAt - a.createdAt);
  if (status) list = list.filter(r => r.status === status);
  res.json({ success: true, requests: list });
});

app.put("/api/tourn/admin/discord-requests/:id/accept", requireTournDecision, (req, res) => {
  const r = tournDB.discordRequests.find(x => x.id === req.params.id);
  if (!r) return res.status(404).json({ success: false, message: "Demande introuvable" });
  if (r.status !== "pending") return res.status(400).json({ success: false, message: "Demande déjà traitée" });
  r.status = "accepted"; r.processedAt = Date.now(); r.processedBy = req.tournUser.name;
  // Le serveur devient « connecté » : les fonctionnalités du bot sont disponibles pour ce serveur.
  const srv = {
    id: uuidv4(), userId: r.userId, userName: r.userName,
    name: r.serverName, serverId: r.serverId || "",
    approvedBy: req.tournUser.name, approvedAt: Date.now(),
  };
  tournDB.discordServers.push(srv);
  saveTournDB();
  tournLog("discord_accept", r.userName, req.tournUser.name, `Serveur ${r.serverName} connecté`);
  // Email de décision
  const owner = tournDB.users.find(u => u.id === r.userId);
  if (owner) sendMail(owner.email, "✅ Bot Discord autorisé — Tournely", emailHtml(
    "Votre demande de connexion a été acceptée",
    `<p style="color:#94a3b8">Bonjour <strong>${owner.name}</strong>,</p>
     <p style="color:#94a3b8;margin:.75rem 0">Votre demande de connexion du bot <strong style="color:#60a5fa">Tournely</strong> au serveur <strong style="color:#e2e8f0">${r.serverName}</strong> a été <span style="color:#4ade80;font-weight:700">acceptée</span>.</p>
     <p style="color:#94a3b8;margin:.75rem 0">Les fonctionnalités du bot sont maintenant disponibles pour ce serveur (tickets, annonces, présence).</p>`,
    "L'équipe Tournely"
  )).catch(() => {});
  res.json({ success: true, server: srv });
});

app.put("/api/tourn/admin/discord-requests/:id/reject", requireTournDecision, (req, res) => {
  const r = tournDB.discordRequests.find(x => x.id === req.params.id);
  if (!r) return res.status(404).json({ success: false, message: "Demande introuvable" });
  r.status = "rejected"; r.processedAt = Date.now(); r.processedBy = req.tournUser.name; r.message = req.body.message || "";
  saveTournDB();
  tournLog("discord_reject", r.userName, req.tournUser.name, r.message || "");
  const owner = tournDB.users.find(u => u.id === r.userId);
  if (owner) sendMail(owner.email, "❌ Demande de connexion refusée — Tournely", emailHtml(
    "Votre demande de connexion a été refusée",
    `<p style="color:#94a3b8">Bonjour <strong>${owner.name}</strong>,</p>
     <p style="color:#94a3b8;margin:.75rem 0">Votre demande de connexion du bot au serveur <strong style="color:#e2e8f0">${r.serverName}</strong> a été <span style="color:#f87171;font-weight:700">refusée</span>.</p>
     ${r.message ? `<div style="background:rgba(239,68,68,.08);border:1px solid rgba(239,68,68,.25);border-radius:8px;padding:.9rem;margin:.75rem 0"><p style="color:#f87171;margin:0"><strong>Motif :</strong> ${r.message}</p></div>` : ""}`,
    "L'équipe Tournely"
  )).catch(() => {});
  res.json({ success: true });
});

// ── Admin: Serveurs Discord connectés ──
app.get("/api/tourn/admin/discord-servers", requireTournMod, (req, res) => {
  res.json({ success: true, servers: tournDB.discordServers });
});

app.delete("/api/tourn/admin/discord-servers/:id", requireTournAdmin, (req, res) => {
  const idx = tournDB.discordServers.findIndex(s => s.id === req.params.id);
  if (idx === -1) return res.status(404).json({ success: false });
  const srv = tournDB.discordServers[idx];
  tournDB.discordServers.splice(idx, 1);
  saveTournDB();
  tournLog("discord_disconnect", srv.userName, req.tournUser.name, `Serveur ${srv.name} déconnecté`);
  res.json({ success: true });
});

// ══════════════════════════════════════════════════════
//  PANEL ORGANISATEUR — DONNÉES D'UN TOURNOI AUTORISÉ (étape 4)
//  Modules affichés selon le tier (étape 37) — la permission d'accès au
//  tournoi est vérifiée côté serveur (jamais de trust du frontend).
// ══════════════════════════════════════════════════════
function requireTournamentAuth(u, eventId) {
  const acc = tournDB.tournamentRequests.find(r => r.userId === u.id && r.eventId === String(eventId) && r.status === "accepted");
  if (!acc) return null;
  const synced = tournDB.matcherinoEvents.find(x => x.userId === u.id && (x.events || []).some(ev => String(ev.id) === String(eventId)));
  if (!synced) return null;
  const event = (synced.events || []).find(ev => String(ev.id) === String(eventId));
  return { acc, synced, event };
}
// Modules du panel organisateur débloqués par tier (étape 4/37)
function tournamentModules(tier) {
  return {
    tournament: true,          // tous les tiers
    sets: true,                // matchs/sets : tous
    settings: true,            // paramètres : tous
    bracket: tier >= 1,        // bracket : T1+
    live: tier >= 1,           // live : T1+
    teams: tier >= 2,          // équipes : T2+
    discord: tier >= 2,        // intégration Discord : T2+
    automation: tier >= 3,     // automatisation (délai de présence) : T3+
  };
}

app.get("/api/tourn/tournament/:eventId", requireTournAuth, (req, res) => {
  const u = req.tournUser;
  const found = requireTournamentAuth(u, req.params.eventId);
  if (!found) return res.status(403).json({ success: false, message: "Accès non autorisé à ce tournoi" });
  const tier = Math.min(Math.max(Number(u.tier) || 0, 0), 4);
  const settings = (tournDB.tournamentSettings || []).find(s => s.userId === u.id && s.eventId === String(req.params.eventId)) || {};
  res.json({
    success: true,
    tournament: { ...found.event, matcherinoId: found.synced.matcherinoId, analytics: found.synced.analytics || {} },
    modules: tournamentModules(tier),
    tier: { tier, limit: TIER_TOURNAMENT_LIMIT[tier] !== undefined ? TIER_TOURNAMENT_LIMIT[tier] : null },
    settings,
    discordServers: tournDB.discordServers.filter(s => s.userId === u.id),
    // Flux de messages : activité Matcherino + événements bracket + messages Discord
    messages: tournamentMessages(u, String(req.params.eventId)),
    // Apparence du compte (défaut pour les tournois sans apparence personnalisée)
    accountAppearance: (u.appearance instanceof Object && !Array.isArray(u.appearance)) ? u.appearance : null,
  });
});

// ── Statut LIVE réel d'un tournoi (vérification Twitch côté serveur — jamais inventé) ──
// Le lien streamLink/streams est une CONFIGURATION : il ne prouve pas que le stream est en direct.
// Cette route interroge l'API publique d'embed Twitch (gql.twitch.tv, client-id public) pour
// confirmer le direct. Cache court (60 s) + timeout 4 s ; tout échec → live:false (pas de faux ON).
const TWITCH_EMBED_CLIENT = "kimne78kx3ncx6brgo4mv6wki5h1ko"; // client-id public des embeds Twitch
const _liveCache = new Map(); // eventId -> { live, at, by }
const TWITCH_LIVE_TTL = 60 * 1000;
function extractTwitchLogin(streamLink) {
  const s = String(streamLink || "");
  if (!/twitch\.tv/i.test(s)) return null;
  const m = s.match(/twitch\.tv\/([\w_]+)/i);
  return m ? m[1].toLowerCase() : null;
}
async function checkTwitchLive(login) {
  try {
    const ctl = AbortSignal.timeout ? AbortSignal.timeout(4000) : undefined;
    const r = await fetch("https://gql.twitch.tv/gql", {
      method: "POST",
      headers: { "Client-ID": TWITCH_EMBED_CLIENT, "Content-Type": "application/json" },
      body: JSON.stringify([{ query: "query($l:String!){ user(login:$l){ stream { id type } } }", variables: { l: login } }]),
      signal: ctl,
    });
    const j = await r.json();
    const st = j && j[0] && j[0].data && j[0].data.user && j[0].data.user.stream;
    return !!st;
  } catch (e) { return false; }
}
app.get("/api/tourn/tournament/:eventId/live", requireTournAuth, (req, res) => {
  const u = req.tournUser;
  const found = requireTournamentAuth(u, req.params.eventId);
  if (!found) return res.status(403).json({ success: false, message: "Accès non autorisé à ce tournoi" });
  const ev = found.event || {};
  const streams = Array.isArray(ev.streams) && ev.streams.length ? ev.streams : [];
  const logins = new Set();
  for (const s of streams) { const l = extractTwitchLogin(s.url); if (l) logins.add(l); }
  const l0 = extractTwitchLogin(ev.streamLink);
  if (l0) logins.add(l0);
  const eventId = String(req.params.eventId);
  const cached = _liveCache.get(eventId);
  if (cached && Date.now() - cached.at < TWITCH_LIVE_TTL) {
    return res.json({ success: true, live: cached.live, checkedAt: cached.at, streamers: [...logins] });
  }
  checkTwitchLive([...logins][0] || "").then(live => {
    _liveCache.set(eventId, { live, at: Date.now() });
    res.json({ success: true, live, checkedAt: Date.now(), streamers: [...logins] });
  }).catch(() => res.json({ success: true, live: false, streamers: [...logins] }));
});

// Paramètres d'un tournoi autorisé (langues, délai de présence, options Discord, staff)
app.put("/api/tourn/tournament/:eventId/settings", requireTournAuth, (req, res) => {
  const u = req.tournUser;
  const found = requireTournamentAuth(u, req.params.eventId);
  if (!found) return res.status(403).json({ success: false, message: "Accès non autorisé à ce tournoi" });
  const eventId = String(req.params.eventId);
  let entry = (tournDB.tournamentSettings || []).find(s => s.userId === u.id && s.eventId === eventId);
  if (!entry) {
    entry = { userId: u.id, eventId, createdAt: Date.now() };
    tournDB.tournamentSettings.push(entry);
  }
  const b = req.body || {};
  if (b.languages !== undefined) entry.languages = Array.isArray(b.languages) ? b.languages.filter(l => ["fr", "en", "es", "de", "ar", "zh"].includes(l)) : [];
  if (b.presenceDelay !== undefined) entry.presenceDelay = Math.min(Math.max(Number(b.presenceDelay) || 0, 0), 120);
  if (b.autoPresence !== undefined) entry.autoPresence = !!b.autoPresence;
  if (b.discordChannel !== undefined) entry.discordChannel = String(b.discordChannel || "");
  if (b.discordServerId !== undefined) entry.discordServerId = String(b.discordServerId || "");
  if (b.ticketOptions !== undefined) entry.ticketOptions = b.ticketOptions instanceof Object && !Array.isArray(b.ticketOptions) ? b.ticketOptions : {};
  if (b.appearance !== undefined) {
    const ap = b.appearance instanceof Object && !Array.isArray(b.appearance) ? b.appearance : {};
    // Style Néon = option payante (3 € une fois) — refusé côté serveur sans entitlement
    if (ap.style === "neon" && !computeEntitlements(u).neon) {
      ap.style = "classic";
      entry.appearance = ap; entry.updatedAt = Date.now(); saveTournDB();
      return res.status(403).json({ success: false, neonRequired: true, settings: entry, message: "Le style Néon est une option payante (3 € une fois). Achetez-la depuis Paramètres → Compte." });
    }
    entry.appearance = ap;
    // L'apparence est aussi sauvegardée au niveau du compte (valeur par défaut pour
    // tous les tournois), sauf si on la veut limitée à ce tournoi.
    if (b.appearanceAccount === false) { /* volontairement limité à ce tournoi */ }
    else {
      u.appearance = Object.assign({}, ap);
    }
    // « Appliquer à tous mes tournois » : copie l'apparence sur chaque paramètre du compte
    if (b.applyToAll) {
      for (const s of (tournDB.tournamentSettings || [])) {
        if (s.userId === u.id) s.appearance = Object.assign({}, ap);
      }
    }
  }
  if (b.description !== undefined) entry.description = String(b.description || "").slice(0, 2000);
  entry.updatedAt = Date.now();
  saveTournDB();
  tournLog("tournament_settings", found.event.name || eventId, u.name, "Paramètres du tournoi mis à jour");
  res.json({ success: true, settings: entry });
});

// ── Staff d'un tournoi autorisé (étape 3 — gestion du staff) ──
app.get("/api/tourn/tournament/:eventId/staff", requireTournAuth, (req, res) => {
  const u = req.tournUser;
  const found = requireTournamentAuth(u, req.params.eventId);
  if (!found) return res.status(403).json({ success: false, message: "Accès non autorisé à ce tournoi" });
  const entry = (tournDB.tournamentSettings || []).find(s => s.userId === u.id && s.eventId === String(req.params.eventId));
  res.json({ success: true, staff: (entry && entry.staff) || [] });
});

app.post("/api/tourn/tournament/:eventId/staff", requireTournAuth, (req, res) => {
  const u = req.tournUser;
  const found = requireTournamentAuth(u, req.params.eventId);
  if (!found) return res.status(403).json({ success: false, message: "Accès non autorisé à ce tournoi" });
  const tier = Math.min(Math.max(Number(u.tier) || 0, 0), 4);
  if (tier < 2) return res.status(403).json({ success: false, tierLimit: true, tier, message: "La gestion du staff est réservée au tier 2 (Pro)." });
  const eventId = String(req.params.eventId);
  const { name, role, matcherinoId } = req.body || {};
  if (!name) return res.status(400).json({ success: false, message: "Nom requis" });
  let entry = (tournDB.tournamentSettings || []).find(s => s.userId === u.id && s.eventId === eventId);
  if (!entry) { entry = { userId: u.id, eventId, staff: [], createdAt: Date.now() }; tournDB.tournamentSettings.push(entry); }
  if (!Array.isArray(entry.staff)) entry.staff = [];
  if (entry.staff.length >= 12) return res.status(400).json({ success: false, message: "Limite de 12 membres de staff atteinte" });
  entry.staff.push({ id: uuidv4(), name: String(name).trim(), role: String(role || "staff").trim().slice(0, 40), matcherinoId: String(matcherinoId || ""), addedAt: Date.now() });
  entry.updatedAt = Date.now();
  saveTournDB();
  tournLog("tournament_staff", found.event.name || eventId, u.name, `Staff ajouté : ${name}`);
  res.json({ success: true, staff: entry.staff });
});

app.delete("/api/tourn/tournament/:eventId/staff/:staffId", requireTournAuth, (req, res) => {
  const u = req.tournUser;
  const found = requireTournamentAuth(u, req.params.eventId);
  if (!found) return res.status(403).json({ success: false, message: "Accès non autorisé à ce tournoi" });
  const entry = (tournDB.tournamentSettings || []).find(s => s.userId === u.id && s.eventId === String(req.params.eventId));
  if (!entry || !Array.isArray(entry.staff)) return res.status(404).json({ success: false, message: "Staff introuvable" });
  entry.staff = entry.staff.filter(m => m.id !== req.params.staffId);
  entry.updatedAt = Date.now();
  saveTournDB();
  tournLog("tournament_staff", found.event.name || req.params.eventId, u.name, "Staff retiré");
  res.json({ success: true, staff: entry.staff });
});

// ══════════════════════════════════════════════════════
//  👮 COMPTES STAFF TEMPORAIRES (cahier des charges — étape staff/organisateur)
//  Un compte STAFF est temporaire, lié à UN tournoi précis :
//    - ID généré (STAFF-XXXXX) + mot de passe généré
//    - rôle + permissions limitées (jamais tous les droits organisateur)
//    - expiration → désactivation → suppression automatique à la fin du tournoi
//  Le STAFF se connecte via le mini-panel Matcherino (connexion Staff).
//  Ne jamais confondre : ADMINISTRATEUR EXTENSION ≠ ORGANISATEUR ≠ STAFF ≠ ARBITRE.
// ══════════════════════════════════════════════════════
const STAFF_ROLES = ["arbitre", "moderateur", "support", "observateur", "responsable_match"];
const STAFF_ROLE_LABEL = { arbitre: "Arbitre", moderateur: "Modérateur", support: "Support", observateur: "Observateur", responsable_match: "Responsable match" };
// Permissions par rôle (toujours limitées — le staff ne modifie jamais tout).
const STAFF_PERMISSIONS = {
  arbitre: ["sets:view", "sets:manage", "tickets:view", "tickets:reply"],
  moderateur: ["sets:view", "tickets:view", "tickets:reply", "tickets:manage", "participants:view"],
  support: ["tickets:view", "tickets:reply", "tickets:manage"],
  observateur: ["sets:view", "tickets:view", "participants:view"],
  responsable_match: ["sets:view", "sets:manage", "tickets:view", "tickets:reply", "participants:view"],
};
const STAFF_CHARS = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; // sans I,O,0,1
const STAFF_PASS_CHARS = "abcdefghjkmnpqrstuvwxyzABCDEFGHJKMNPQRSTUVWXYZ23456789!@#$%&*?";
function genStaffId() {
  let s = "";
  for (let i = 0; i < 5; i++) s += STAFF_CHARS[Math.floor(Math.random() * STAFF_CHARS.length)];
  return "STAFF-" + s;
}
function genStaffPassword() {
  let s = "";
  const n = 8 + Math.floor(Math.random() * 4); // 8-11 caractères
  for (let i = 0; i < n; i++) s += STAFF_PASS_CHARS[Math.floor(Math.random() * STAFF_PASS_CHARS.length)];
  // Garantit 1 majuscule, 1 chiffre, 1 spécial (pour les règles de validation côté client)
  s = "A1!" + s.slice(3);
  return s;
}
// Sessions STAFF (mémoire, courte durée) — le compte reste la source de vérité.
const staffSessions = new Map(); // token -> accountId
// État d'un tournoi (depuis les données syncées Matcherino) : terminé si statut connu comme final.
const STAFF_FINAL_STATUSES = new Set(["finished", "completed", "ended", "complete", "closed", "archived"]);
function staffAccountStatus(acc) {
  // Source de vérité : le compte. Le tournoi terminé → désactivé (jamais supprimé avant délai).
  if (acc.status !== "active") return acc.status; // disabled | deleted
  if (acc.expiresAt && Date.now() >= acc.expiresAt) return "expired";
  // Tournoi terminé → désactivation automatique (sans suppression immédiate).
  const synced = (tournDB.matcherinoEvents || []).find(x => (x.events || []).some(ev => String(ev.id) === String(acc.tournamentId)));
  const ev = synced && (synced.events || []).find(ev => String(ev.id) === String(acc.tournamentId));
  if (ev && STAFF_FINAL_STATUSES.has(String(ev.status || "").toLowerCase())) return "disabled";
  return "active";
}
// Nettoyage périodique des comptes STAFF (silencieux, ~5 min).
//  - expiré/disabled depuis > 24 h → suppression définitive (compte + sessions).
//  - le nettoyage ne fait JAMAIS confiance au frontend : il lit la base.
setInterval(() => {
  try {
    if (!Array.isArray(tournDB.staffAccounts)) return;
    const now = Date.now();
    let removed = 0;
    tournDB.staffAccounts = tournDB.staffAccounts.filter(acc => {
      const st = staffAccountStatus(acc);
      if (st === "active") return true;
      // Suppression : expiré il y a plus de 24 h, ou désactivé (tournoi fini) depuis plus de 24 h.
      const since = (acc.expiresAt && st === "expired") ? now - acc.expiresAt : (acc.disabledAt ? now - acc.disabledAt : now - (acc.createdAt || now));
      if (st === "expired" && since > 24 * 3600 * 1000) { removed++; return false; }
      if (st === "disabled" && since > 24 * 3600 * 1000) { removed++; return false; }
      if (acc.status === "deleted") return false;
      return true;
    });
    if (removed) {
      for (const [tok, id] of staffSessions) {
        if (!tournDB.staffAccounts.some(a => a.id === id)) staffSessions.delete(tok);
      }
      saveTournDB();
      console.log(`[Tournely] 👮 ${removed} compte(s) STAFF expiré(s) supprimé(s) automatiquement`);
    }
  } catch (e) { /* silencieux */ }
}, 5 * 60 * 1000);

// ── Création d'un compte STAFF (par l'ORGANISATEUR du tournoi) ──
// POST /api/tourn/tournament/:eventId/staff/account
app.post("/api/tourn/tournament/:eventId/staff/account", requireTournAuth, (req, res) => {
  const u = req.tournUser;
  const found = requireTournamentAuth(u, req.params.eventId);
  if (!found) return res.status(403).json({ success: false, message: "Accès non autorisé à ce tournoi" });
  const tier = Math.min(Math.max(Number(u.tier) || 0, 0), 4);
  if (tier < 1) return res.status(403).json({ success: false, tierLimit: true, tier, message: "La gestion du staff est réservée au tier 1 (Starter)." });
  const eventId = String(req.params.eventId);
  const { name, role, expiresInDays } = req.body || {};
  if (!name || String(name).trim().length < 2) return res.status(400).json({ success: false, message: "Nom requis (min 2 caractères)" });
  const roleKey = STAFF_ROLES.includes(String(role || "")) ? String(role) : "arbitre";
  if (!Array.isArray(tournDB.staffAccounts)) tournDB.staffAccounts = [];
  const activeCount = tournDB.staffAccounts.filter(a => a.tournamentId === eventId && staffAccountStatus(a) === "active").length;
  if (activeCount >= 12) return res.status(400).json({ success: false, message: "Limite de 12 comptes STAFF actifs atteinte pour ce tournoi" });
  // Expiration : défaut = fin de tournoi (null) ; sinon durée en jours (1-365).
  const days = Math.min(Math.max(Number(expiresInDays) || 0, 0), 365);
  const password = genStaffPassword();
  const acc = {
    id: uuidv4(),
    staffId: genStaffId(),
    password, // généré serveur, montré UNE fois à la création
    name: String(name).trim().slice(0, 60),
    role: roleKey,
    permissions: STAFF_PERMISSIONS[roleKey] || [],
    tournamentId: eventId,
    tournamentName: found.event.name || eventId,
    createdBy: u.id,
    createdByName: u.name,
    createdAt: Date.now(),
    expiresAt: days > 0 ? Date.now() + days * 24 * 3600 * 1000 : null, // null = fin de tournoi
    disabledAt: null,
    status: "active",
    lastLogin: null,
  };
  tournDB.staffAccounts.push(acc);
  saveTournDB();
  tournLog("staff_account", found.event.name || eventId, u.name, `Compte STAFF créé : ${acc.staffId} (${STAFF_ROLE_LABEL[roleKey]})`);
  res.json({ success: true, account: { id: acc.id, staffId: acc.staffId, password, name: acc.name, role: roleKey, roleLabel: STAFF_ROLE_LABEL[roleKey], permissions: acc.permissions, expiresAt: acc.expiresAt, expiresInDays: days } });
});

// ── Liste des comptes STAFF du tournoi (orga) — jamais le mot de passe ──
app.get("/api/tourn/tournament/:eventId/staff/accounts", requireTournAuth, (req, res) => {
  const u = req.tournUser;
  const found = requireTournamentAuth(u, req.params.eventId);
  if (!found) return res.status(403).json({ success: false, message: "Accès non autorisé à ce tournoi" });
  const eventId = String(req.params.eventId);
  const list = (tournDB.staffAccounts || [])
    .filter(a => a.tournamentId === eventId)
    .map(a => ({ id: a.id, staffId: a.staffId, name: a.name, role: a.role, roleLabel: STAFF_ROLE_LABEL[a.role] || a.role, permissions: a.permissions || [], createdAt: a.createdAt, expiresAt: a.expiresAt, status: staffAccountStatus(a), lastLogin: a.lastLogin }));
  res.json({ success: true, accounts: list });
});

// ── Suppression d'un compte STAFF (orga) ──
app.delete("/api/tourn/tournament/:eventId/staff/account/:accountId", requireTournAuth, (req, res) => {
  const u = req.tournUser;
  const found = requireTournamentAuth(u, req.params.eventId);
  if (!found) return res.status(403).json({ success: false, message: "Accès non autorisé à ce tournoi" });
  const eventId = String(req.params.eventId);
  if (!Array.isArray(tournDB.staffAccounts)) return res.status(404).json({ success: false, message: "Compte STAFF introuvable" });
  const acc = tournDB.staffAccounts.find(a => a.id === req.params.accountId && a.tournamentId === eventId);
  if (!acc) return res.status(404).json({ success: false, message: "Compte STAFF introuvable" });
  tournDB.staffAccounts = tournDB.staffAccounts.filter(a => a.id !== acc.id);
  for (const [tok, id] of staffSessions) if (id === acc.id) staffSessions.delete(tok); // sessions supprimées
  saveTournDB();
  tournLog("staff_account", found.event.name || eventId, u.name, `Compte STAFF supprimé : ${acc.staffId}`);
  res.json({ success: true });
});

// ── LOGIN STAFF (mini-panel Matcherino → « Connexion Staff ») ──
// POST /api/tourn/staff/login — vérifie TOUJOURS la base (source de vérité), jamais le frontend.
app.post("/api/tourn/staff/login", (req, res) => {
  const { staffId, password } = req.body || {};
  if (!staffId || !password) return res.status(400).json({ success: false, message: "Identifiant STAFF et mot de passe requis" });
  const sid = String(staffId).trim().toUpperCase();
  const acc = (tournDB.staffAccounts || []).find(a => a.staffId.toUpperCase() === sid);
  if (!acc || acc.password !== String(password))
    return res.status(401).json({ success: false, message: "Identifiant STAFF ou mot de passe incorrect" });
  const st = staffAccountStatus(acc);
  if (st !== "active")
    return res.status(403).json({ success: false, message: st === "disabled" ? "Ce compte STAFF est désactivé (tournoi terminé)." : "Ce compte STAFF a expiré." });
  const token = uuidv4();
  staffSessions.set(token, acc.id);
  acc.lastLogin = Date.now();
  saveTournDB();
  tournLog("staff_login", acc.tournamentName || acc.tournamentId, acc.name, `Connexion STAFF ${acc.staffId}`);
  res.json({ success: true, token, staff: { staffId: acc.staffId, name: acc.name, role: acc.role, roleLabel: STAFF_ROLE_LABEL[acc.role] || acc.role, permissions: acc.permissions || [], tournamentId: acc.tournamentId, tournamentName: acc.tournamentName, createdAt: acc.createdAt, expiresAt: acc.expiresAt } });
});

// ── Infos du compte STAFF connecté (mini-panel) ──
app.get("/api/tourn/staff/me", (req, res) => {
  const token = req.headers["x-tourn-staff-token"] || req.query.staffToken;
  if (!token) return res.status(401).json({ success: false, message: "Non authentifié" });
  const accId = staffSessions.get(token);
  const acc = accId && (tournDB.staffAccounts || []).find(a => a.id === accId);
  if (!acc) return res.status(401).json({ success: false, message: "Session STAFF invalide" });
  const st = staffAccountStatus(acc);
  if (st !== "active") {
    staffSessions.delete(token);
    return res.status(403).json({ success: false, message: st === "disabled" ? "Ce compte STAFF est désactivé (tournoi terminé)." : "Ce compte STAFF a expiré." });
  }
  // Demande « devenir organisateur » existante (pour afficher son statut dans le mini-panel)
  const orgReq = (tournDB.staffOrganizerRequests || []).find(r => r.staffAccountId === acc.id) || null;
  res.json({ success: true, staff: { staffId: acc.staffId, name: acc.name, role: acc.role, roleLabel: STAFF_ROLE_LABEL[acc.role] || acc.role, permissions: acc.permissions || [], tournamentId: acc.tournamentId, tournamentName: acc.tournamentName, createdAt: acc.createdAt, expiresAt: acc.expiresAt }, organizerRequest: orgReq ? { status: orgReq.status, message: orgReq.status === "rejected" ? orgReq.rejectMessage : "" } : null });
});

// ── STAFF → ORGANISATEUR : demande (mini-panel « Devenir organisateur ») ──
app.post("/api/tourn/staff/become-organizer", (req, res) => {
  const token = req.headers["x-tourn-staff-token"] || req.query.staffToken;
  if (!token) return res.status(401).json({ success: false, message: "Non authentifié" });
  const accId = staffSessions.get(token);
  const acc = accId && (tournDB.staffAccounts || []).find(a => a.id === accId);
  if (!acc) return res.status(401).json({ success: false, message: "Session STAFF invalide" });
  const st = staffAccountStatus(acc);
  if (st !== "active") return res.status(403).json({ success: false, message: "Compte STAFF inactif" });
  if (!Array.isArray(tournDB.staffOrganizerRequests)) tournDB.staffOrganizerRequests = [];
  const existing = tournDB.staffOrganizerRequests.find(r => r.staffAccountId === acc.id && r.status === "pending");
  if (existing) return res.status(400).json({ success: false, message: "Une demande est déjà en attente." });
  const { name, email, phone, message, desiredPassword } = req.body || {};
  if (!email || !String(email).includes("@")) return res.status(400).json({ success: false, message: "Un email valide est requis pour devenir organisateur." });
  const reqPassword = desiredPassword && String(desiredPassword).length >= 6 ? String(desiredPassword) : genStaffPassword();
  const r = {
    id: uuidv4(),
    staffAccountId: acc.id,
    staffId: acc.staffId,
    staffName: acc.name,
    role: acc.role,
    tournamentId: acc.tournamentId,
    tournamentName: acc.tournamentName,
    name: String(name || acc.name).trim().slice(0, 60),
    email: String(email).trim().slice(0, 120),
    phone: String(phone || "").trim().slice(0, 40),
    message: String(message || "").slice(0, 500),
    password: reqPassword, // sert à créer le compte organisateur si acceptée (jamais renvoyé côté client)
    status: "pending",
    rejectMessage: "",
    decidedBy: null,
    decidedAt: null,
    createdAt: Date.now(),
  };
  tournDB.staffOrganizerRequests.push(r);
  saveTournDB();
  tournLog("staff_to_organizer", acc.tournamentName || acc.tournamentId, acc.name, `Demande devenir organisateur : ${r.email}`);
  res.json({ success: true, request: { id: r.id, status: r.status } });
});

// ── ADMIN : demandes STAFF → ORGANISATEUR ──
app.get("/api/tourn/admin/staff-requests", requireTournAdmin, (req, res) => {
  const list = (tournDB.staffOrganizerRequests || [])
    .slice()
    .sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0))
    .map(r => ({ id: r.id, staffId: r.staffId, staffName: r.staffName, role: r.role, tournamentName: r.tournamentName, tournamentId: r.tournamentId, name: r.name, email: r.email, phone: r.phone, message: r.message, status: r.status, rejectMessage: r.rejectMessage, createdAt: r.createdAt, decidedAt: r.decidedAt, decidedBy: r.decidedBy }));
  res.json({ success: true, requests: list });
});
app.put("/api/tourn/admin/staff-requests/:id/accept", requireTournAdmin, (req, res) => {
  const r = (tournDB.staffOrganizerRequests || []).find(x => x.id === req.params.id);
  if (!r) return res.status(404).json({ success: false, message: "Demande introuvable" });
  if (r.status !== "pending") return res.status(400).json({ success: false, message: "Demande déjà traitée" });
  // Le STAFF devient ORGANISATEUR permanent : création du compte organisateur à partir
  // des informations fournies dans la demande (il se reconnecte avec ses nouveaux accès).
  const email = String(r.email || "").toLowerCase();
  const existingUser = tournDB.users.find(x => x.email && x.email.toLowerCase() === email);
  if (existingUser) {
    // Compte déjà existant → le rendre organisateur (tier 1+ par défaut) et conserver son compte.
    existingUser.tier = Math.max(Number(existingUser.tier) || 0, 1);
    r.status = "accepted"; r.decidedAt = Date.now(); r.decidedBy = req.tournUser.name;
    saveTournDB();
    tournLog("staff_to_organizer", r.tournamentName || r.tournamentId, r.staffName, `Devenu organisateur (compte existant) : ${email}`);
    return res.json({ success: true, message: "Le compte existant est maintenant organisateur." });
  }
  const newUser = {
    id: uuidv4(),
    name: String(r.name || r.staffName || "").trim() || "Organisateur",
    email,
    phone: r.phone || "",
    discord: "",
    password: r.password || genStaffPassword(),
    role: "member",
    tier: 1,
    matcherinoId: "",
    matcherinoAccounts: [],
    status: "accepted",
    token: null,
    activationCode: genActivationCode(),
    createdAt: Date.now(),
    source: "staff-promotion",
  };
  tournDB.users.push(newUser);
  r.status = "accepted"; r.decidedAt = Date.now(); r.decidedBy = req.tournUser.name;
  saveTournDB();
  // Email de confirmation (identifiants fournis dans la demande)
  try {
    sendMail(newUser.email, "✅ Tournely — Votre compte organisateur", emailHtml(
      "Votre compte organisateur est actif",
      `<p style="color:#94a3b8">Bonjour <strong>${String(newUser.name).replace(/</g, "&lt;")}</strong>,</p>
       <p style="color:#94a3b8;margin:.75rem 0">Votre demande de passage <strong>STAFF → Organisateur</strong> a été <span style="color:#4ade80;font-weight:700">acceptée</span>.</p>
       <p style="color:#94a3b8;margin:.75rem 0">Votre compte organisateur permanent est actif. Connectez-vous à Tournely avec votre email : <strong style="color:#e2e8f0">${String(newUser.email).replace(/</g, "&lt;")}</strong></p>`,
      "L'équipe Tournely"
    )).catch(() => {});
  } catch (e) { /* email non bloquant */ }
  tournLog("staff_to_organizer", r.tournamentName || r.tournamentId, r.staffName, `Devenu organisateur : ${newUser.email}`);
  res.json({ success: true, message: "Compte organisateur créé.", email: newUser.email });
});
app.put("/api/tourn/admin/staff-requests/:id/reject", requireTournAdmin, (req, res) => {
  const r = (tournDB.staffOrganizerRequests || []).find(x => x.id === req.params.id);
  if (!r) return res.status(404).json({ success: false, message: "Demande introuvable" });
  if (r.status !== "pending") return res.status(400).json({ success: false, message: "Demande déjà traitée" });
  r.status = "rejected";
  r.rejectMessage = String((req.body || {}).message || "").slice(0, 300) || "Demande refusée.";
  r.decidedAt = Date.now();
  r.decidedBy = req.tournUser.name;
  saveTournDB();
  tournLog("staff_to_organizer", r.tournamentName || r.tournamentId, r.staffName, `Demande organisateur refusée`);
  res.json({ success: true });
});

// ══════════════════════════════════════════════════════
//  📝 DEMANDE POUR DEVENIR STAFF (cahier des charges — étape staff)
//  Une personne postule pour rejoindre le staff d'un tournoi :
//    - la demande arrive dans l'administration de l'extension ;
//    - acceptation → compte STAFF temporaire généré AUTOMATIQUEMENT (ID + mdp),
//      identifiants envoyés par email au demandeur ;
//    - refus → motif enregistré et visible par le demandeur.
// ══════════════════════════════════════════════════════

// POST /api/tourn/staff/apply — postuler pour devenir staff (depuis le mini-panel)
app.post("/api/tourn/staff/apply", requireTournAuth, (req, res) => {
  const u = req.tournUser;
  const { tournamentId, tournamentName, requestedRole, message } = req.body || {};
  if (!tournamentId || !String(tournamentId).trim())
    return res.status(400).json({ success: false, message: "Tournoi requis" });
  const roleKey = STAFF_ROLES.includes(String(requestedRole || "")) ? String(requestedRole) : "arbitre";
  // Une seule demande en attente par utilisateur (anti-spam + clarté)
  if (!Array.isArray(tournDB.staffApplications)) tournDB.staffApplications = [];
  const existing = tournDB.staffApplications.find(a => a.userId === u.id && a.status === "pending");
  if (existing) return res.status(400).json({ success: false, message: "Vous avez déjà une demande en attente." });
  const app = {
    id: uuidv4(),
    userId: u.id,
    userName: u.name || "",
    userEmail: u.email || "",
    matcherinoId: u.matcherinoId || "",
    tournamentId: String(tournamentId).trim(),
    tournamentName: String(tournamentName || tournamentId).trim().slice(0, 120),
    requestedRole: roleKey,
    requestedRoleLabel: STAFF_ROLE_LABEL[roleKey] || roleKey,
    message: String(message || "").slice(0, 500),
    status: "pending",
    rejectMessage: "",
    decidedBy: null,
    decidedAt: null,
    createdAt: Date.now(),
    createdAccountId: null, // compte STAFF généré si acceptée
  };
  tournDB.staffApplications.push(app);
  saveTournDB();
  tournLog("staff_apply", app.tournamentName, u.name, `Postulation STAFF (${app.requestedRoleLabel})`);
  res.json({ success: true, requestId: app.id, status: app.status });
});

// GET /api/tourn/me/staff-applications — statut de MES postulations (mini-panel)
app.get("/api/tourn/me/staff-applications", requireTournAuth, (req, res) => {
  const u = req.tournUser;
  const list = (tournDB.staffApplications || [])
    .filter(a => a.userId === u.id)
    .sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0))
    .map(a => ({
      id: a.id, tournamentId: a.tournamentId, tournamentName: a.tournamentName,
      requestedRole: a.requestedRole, requestedRoleLabel: a.requestedRoleLabel,
      status: a.status, rejectMessage: a.rejectMessage, createdAt: a.createdAt,
      // Identifiants du compte STAFF généré (visible une fois, après acceptation)
      credentials: a.status === "accepted" && a.createdAccount ? {
        staffId: a.createdAccount.staffId, password: a.createdAccount.password,
      } : null,
    }));
  res.json({ success: true, applications: list });
});

// ── ADMIN : postulations STAFF ──
app.get("/api/tourn/admin/staff-applications", requireTournAdmin, (req, res) => {
  const list = (tournDB.staffApplications || [])
    .slice()
    .sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0))
    .map(a => ({
      id: a.id, userName: a.userName, userEmail: a.userEmail, matcherinoId: a.matcherinoId,
      tournamentId: a.tournamentId, tournamentName: a.tournamentName,
      requestedRole: a.requestedRole, requestedRoleLabel: a.requestedRoleLabel,
      message: a.message, status: a.status, rejectMessage: a.rejectMessage,
      createdAt: a.createdAt, decidedAt: a.decidedAt, decidedBy: a.decidedBy,
      // Identifiants générés (renvoyés UNIQUEMENT à l'admin, pour transmission au staff)
      credentials: a.status === "accepted" && a.createdAccount ? {
        staffId: a.createdAccount.staffId, password: a.createdAccount.password,
      } : null,
    }));
  res.json({ success: true, applications: list });
});
app.put("/api/tourn/admin/staff-applications/:id/accept", requireTournAdmin, (req, res) => {
  const app = (tournDB.staffApplications || []).find(x => x.id === req.params.id);
  if (!app) return res.status(404).json({ success: false, message: "Demande introuvable" });
  if (app.status !== "pending") return res.status(400).json({ success: false, message: "Demande déjà traitée" });
  // Génère le compte STAFF temporaire (rôle demandé, expiration = fin de tournoi)
  const password = genStaffPassword();
  const acc = {
    id: uuidv4(),
    staffId: genStaffId(),
    password,
    name: app.userName || "Staff",
    role: app.requestedRole,
    permissions: STAFF_PERMISSIONS[app.requestedRole] || [],
    tournamentId: app.tournamentId,
    tournamentName: app.tournamentName,
    createdBy: req.tournUser.id,
    createdByName: req.tournUser.name,
    createdAt: Date.now(),
    expiresAt: null, // fin de tournoi
    disabledAt: null,
    status: "active",
    lastLogin: null,
  };
  if (!Array.isArray(tournDB.staffAccounts)) tournDB.staffAccounts = [];
  tournDB.staffAccounts.push(acc);
  app.status = "accepted";
  app.decidedAt = Date.now();
  app.decidedBy = req.tournUser.name;
  app.createdAccountId = acc.id;
  app.createdAccount = { staffId: acc.staffId, password };
  saveTournDB();
  // Email au demandeur avec ses identifiants STAFF
  try {
    sendMail(app.userEmail, "👮 Tournely — Votre compte STAFF est prêt", emailHtml(
      "Votre demande STAFF a été acceptée",
      `<p style="color:#94a3b8">Bonjour <strong>${String(app.userName).replace(/</g, "&lt;")}</strong>,</p>
       <p style="color:#94a3b8;margin:.75rem 0">Votre demande pour rejoindre le staff de <strong style="color:#60a5fa">${String(app.tournamentName).replace(/</g, "&lt;")}</strong> a été <span style="color:#4ade80;font-weight:700">acceptée</span> (rôle : <strong>${app.requestedRoleLabel}</strong>).</p>
       <div style="background:rgba(76,209,55,.08);border:1px solid rgba(76,209,55,.25);border-radius:8px;padding:.9rem;margin:.75rem 0">
         <p style="color:#e2e8f0;margin:0 0 .3rem"><strong>ID STAFF :</strong> <span style="font-family:monospace;font-size:1.05em">${acc.staffId}</span></p>
         <p style="color:#e2e8f0;margin:0"><strong>Mot de passe :</strong> <span style="font-family:monospace;font-size:1.05em">${acc.password}</span></p>
       </div>
       <p style="color:#94a3b8;margin:.75rem 0">Connectez-vous avec ces identifiants via le bouton <strong>Connexion Staff</strong> du mini-panel Tournely sur Matcherino.</p>`,
      "L'équipe Tournely"
    )).catch(() => {});
  } catch (e) { /* email non bloquant */ }
  tournLog("staff_apply", app.tournamentName, req.tournUser.name, `Postulation acceptée → compte ${acc.staffId} créé (${app.userName})`);
  res.json({ success: true, message: "Compte STAFF créé.", credentials: { staffId: acc.staffId, password } });
});
app.put("/api/tourn/admin/staff-applications/:id/reject", requireTournAdmin, (req, res) => {
  const app = (tournDB.staffApplications || []).find(x => x.id === req.params.id);
  if (!app) return res.status(404).json({ success: false, message: "Demande introuvable" });
  if (app.status !== "pending") return res.status(400).json({ success: false, message: "Demande déjà traitée" });
  app.status = "rejected";
  app.rejectMessage = String((req.body || {}).message || "").slice(0, 300) || "Demande refusée.";
  app.decidedAt = Date.now();
  app.decidedBy = req.tournUser.name;
  saveTournDB();
  // Email de refus avec motif (visible aussi dans le mini-panel)
  try {
    sendMail(app.userEmail, "❌ Tournely — Demande STAFF refusée", emailHtml(
      "Votre demande STAFF a été refusée",
      `<p style="color:#94a3b8">Bonjour <strong>${String(app.userName).replace(/</g, "&lt;")}</strong>,</p>
       <p style="color:#94a3b8;margin:.75rem 0">Votre demande pour rejoindre le staff de <strong style="color:#60a5fa">${String(app.tournamentName).replace(/</g, "&lt;")}</strong> a été <span style="color:#f87171;font-weight:700">refusée</span>.</p>
       ${app.rejectMessage ? `<div style="background:rgba(239,68,68,.08);border:1px solid rgba(239,68,68,.25);border-radius:8px;padding:.9rem;margin:.75rem 0"><p style="color:#f87171;margin:0"><strong>Motif :</strong> ${String(app.rejectMessage).replace(/</g, "&lt;")}</p></div>` : ""}`,
      "L'équipe Tournely"
    )).catch(() => {});
  } catch (e) { /* email non bloquant */ }
  tournLog("staff_apply", app.tournamentName, req.tournUser.name, `Postulation refusée (${app.userName})`);
  res.json({ success: true });
});

// ══════════════════════════════════════════════════════
//  🛠️ OUTILS STAFF (mini-panel — « le staff effectue réellement ses tâches »)
//  Le staff connecté (session staff, jamais le frontend) lit/agit sur les données
//  du tournoi auquel il est lié, UNIQUEMENT selon ses permissions (serveur-side).
//  Il retrouve le propriétaire du tournoi via les autorisations acceptées.
// ══════════════════════════════════════════════════════
function requireStaffAccount(req, res) {
  const token = req.headers["x-tourn-staff-token"] || req.query.staffToken;
  if (!token) return res.status(401).json({ success: false, message: "Non authentifié" });
  const accId = staffSessions.get(token);
  const acc = accId && (tournDB.staffAccounts || []).find(a => a.id === accId);
  if (!acc) return res.status(401).json({ success: false, message: "Session STAFF invalide" });
  const st = staffAccountStatus(acc);
  if (st !== "active") { staffSessions.delete(token); return res.status(403).json({ success: false, message: "Compte STAFF inactif" }); }
  return acc;
}
function staffOwnerOf(acc) {
  // L'organisateur propriétaire du tournoi = l'utilisateur dont l'autorisation a été acceptée
  const reqAcc = (tournDB.tournamentRequests || []).find(r => r.eventId === String(acc.tournamentId) && r.status === "accepted");
  return reqAcc ? tournDB.users.find(u => u.id === reqAcc.userId) || null : null;
}
function staffHas(acc, perm) { return Array.isArray(acc.permissions) && acc.permissions.includes(perm); }

// GET /api/tourn/staff/tournament — infos du tournoi + tickets visibles (selon permissions)
app.get("/api/tourn/staff/tournament", (req, res) => {
  const acc = requireStaffAccount(req, res);
  if (!acc) return;
  const owner = staffOwnerOf(acc);
  if (!owner) return res.status(404).json({ success: false, message: "Tournoi introuvable" });
  const synced = (tournDB.matcherinoEvents || []).find(x => x.userId === owner.id && (x.events || []).some(ev => String(ev.id) === String(acc.tournamentId)));
  const event = synced && (synced.events || []).find(ev => String(ev.id) === String(acc.tournamentId));
  const tickets = staffHas(acc, "tickets:view")
    ? (tournDB.tickets || [])
        .filter(t => t.userId === owner.id && String(t.eventId) === String(acc.tournamentId))
        .sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0))
        .slice(0, 50)
        .map(t => ({ id: t.id, subject: t.subject, categoryName: t.categoryName, categoryIcon: t.categoryIcon, lang: t.lang, userName: t.userName, teamName: t.teamName, status: t.status, urgent: !!t.urgent, unread: !!t.unread, createdAt: t.createdAt, messages: Array.isArray(t.messages) ? t.messages : [], fields: t.fields || [] }))
    : [];
  const settings = (tournDB.tournamentSettings || []).find(s => s.userId === owner.id && s.eventId === String(acc.tournamentId)) || {};
  res.json({
    success: true,
    tournament: event ? { id: event.id, name: event.name, status: event.status, teams: event.teams || 0, participantsCount: event.participantsCount || 0 } : { id: acc.tournamentId, name: acc.tournamentName },
    permissions: acc.permissions || [],
    tickets,
    canReply: staffHas(acc, "tickets:reply"),
    canManage: staffHas(acc, "tickets:manage"),
    canViewSets: staffHas(acc, "sets:view"),
    presenceDelay: Number(settings.presenceDelay) || 0,
  });
});

// ↩️ STAFF : répondre à un ticket (permission tickets:reply)
app.post("/api/tourn/staff/tickets/:ticketId/reply", (req, res) => {
  const acc = requireStaffAccount(req, res);
  if (!acc) return;
  if (!staffHas(acc, "tickets:reply")) return res.status(403).json({ success: false, message: "Permission requise : répondre aux tickets" });
  const owner = staffOwnerOf(acc);
  if (!owner) return res.status(404).json({ success: false, message: "Tournoi introuvable" });
  const t = (tournDB.tickets || []).find(x => x.id === req.params.ticketId && x.userId === owner.id && String(x.eventId) === String(acc.tournamentId));
  if (!t) return res.status(404).json({ success: false, message: "Ticket introuvable" });
  const text = String((req.body || {}).message || "").trim().slice(0, 2000);
  if (!text) return res.status(400).json({ success: false, message: "Message requis" });  if (!Array.isArray(t.messages)) t.messages = [];
  t.messages.push({ id: uuidv4(), by: `${acc.staffId} · ${acc.name}`, role: "staff", text, at: Date.now() });
  t.unread = true;
  t.updatedAt = Date.now();
  if (t.status === "closed") t.status = "open";
  // 👮 Le staff qui répond prend aussi le ticket en charge
  t.assignee = `${acc.staffId} · ${acc.name}`;
  if (t.status === "open") t.status = "in_progress";

  saveTournDB();
  updateTicketEmbed(t); // embed Discord persistant mis à jour
  tournLog("staff_ticket_reply", t.eventName || t.eventId, acc.staffId, `Réponse STAFF sur ${t.id.slice(0, 8)} (assigné à ${acc.staffId})`);
  res.json({ success: true, ticket: { id: t.id, messages: t.messages, status: t.status } });
});

// 🏷️ STAFF : changer le statut d'un ticket (permission tickets:manage)
app.put("/api/tourn/staff/tickets/:ticketId/status", (req, res) => {
  const acc = requireStaffAccount(req, res);
  if (!acc) return;
  if (!staffHas(acc, "tickets:manage")) return res.status(403).json({ success: false, message: "Permission requise : gérer les tickets" });
  const owner = staffOwnerOf(acc);
  if (!owner) return res.status(404).json({ success: false, message: "Tournoi introuvable" });
  const t = (tournDB.tickets || []).find(x => x.id === req.params.ticketId && x.userId === owner.id && String(x.eventId) === String(acc.tournamentId));
  if (!t) return res.status(404).json({ success: false, message: "Ticket introuvable" });
  const status = String((req.body || {}).status || "");
  if (!["open", "in_progress", "pending", "resolved", "closed"].includes(status)) return res.status(400).json({ success: false, message: "Statut invalide" });
  t.status = status;
  if (status === "closed") { t.closedAt = Date.now(); t.closedBy = acc.staffId; }
  t.updatedAt = Date.now();
  saveTournDB();
  updateTicketEmbed(t); // embed Discord persistant mis à jour
  tournLog("staff_ticket_status", t.eventName || t.eventId, acc.staffId, `Statut → ${status}`);
  res.json({ success: true, ticket: { id: t.id, status: t.status } });
});

// ── 🎫 Tickets du panel organisateur — système complet (cahier des charges) ──
// Catégories par défaut (l'organisateur peut supprimer/modifier/ajouter) + formulaire propre à chaque catégorie.
// Groupes de catégories de tickets — chaque groupe contient des sous-catégories (cahier des charges)
const TICKET_GROUPS = [
  { id: "competition", icon: "🏆", name: "Compétition" },
  { id: "registration", icon: "📝", name: "Inscription" },
  { id: "technical", icon: "🛠️", name: "Technique" },
  { id: "staff", icon: "👮", name: "Staff" },
];
const TICKET_GROUP_IDS = new Set(TICKET_GROUPS.map(g => g.id));
// Chaque catégorie appartient à un groupe (`group`) et possède son propre formulaire (`fields`).
const TICKET_DEFAULT_CATEGORIES = [
  // ── 🏆 Compétition ──
  { id: "rematch", group: "competition", icon: "🔄", name: "Demande de rematch", fields: [{ k: "matchId", l: "ID du match", type: "text", ph: "Ex. 18452" }, { k: "team", l: "Nom de votre équipe", type: "text" }, { k: "set", l: "Numéro du set", type: "text" }, { k: "reason", l: "Pourquoi demandez-vous un rematch ?", type: "textarea" }, { k: "proof", l: "Preuve / capture d'écran", type: "file" }] },
  { id: "match_problem", group: "competition", icon: "🛑", name: "Problème pendant un match", fields: [{ k: "matchId", l: "ID du match", type: "text" }, { k: "team", l: "Votre équipe", type: "text" }, { k: "desc", l: "Description du problème", type: "textarea" }, { k: "proof", l: "Preuve", type: "file" }] },
  { id: "score_problem", group: "competition", icon: "📊", name: "Problème de score", fields: [{ k: "matchId", l: "ID du match", type: "text" }, { k: "team", l: "Équipe", type: "text" }, { k: "shown", l: "Score affiché", type: "text" }, { k: "real", l: "Score réel", type: "text" }, { k: "proof", l: "Preuve", type: "file" }] },
  { id: "dispute", group: "competition", icon: "⚔️", name: "Litige entre équipes", fields: [{ k: "matchId", l: "ID du match", type: "text" }, { k: "team", l: "Votre équipe", type: "text" }, { k: "opp", l: "Équipe adverse", type: "text" }, { k: "desc", l: "Description", type: "textarea" }, { k: "proof", l: "Preuves", type: "file" }] },
  { id: "disqualification", group: "competition", icon: "🚫", name: "Demande de disqualification", fields: [{ k: "matchId", l: "ID du match", type: "text" }, { k: "team", l: "Équipe concernée", type: "text" }, { k: "reason", l: "Motif", type: "textarea" }, { k: "proof", l: "Preuve", type: "file" }] },
  { id: "late_team", group: "competition", icon: "🕐", name: "Retard d'une équipe", fields: [{ k: "matchId", l: "ID du match", type: "text" }, { k: "team", l: "Équipe en retard", type: "text" }, { k: "delay", l: "Délai écoulé (min)", type: "text" }] },
  { id: "player_problem", group: "competition", icon: "👤", name: "Problème avec un joueur", fields: [{ k: "player", l: "Joueur concerné", type: "text" }, { k: "team", l: "Son équipe", type: "text" }, { k: "desc", l: "Description", type: "textarea" }] },
  { id: "venue_problem", group: "competition", icon: "🏟️", name: "Problème avec le match", fields: [{ k: "matchId", l: "ID du match", type: "text" }, { k: "desc", l: "Description", type: "textarea" }] },
  // ── 📝 Inscription ──
  { id: "registration_help", group: "registration", icon: "🆘", name: "Aide à l'inscription", fields: [{ k: "name", l: "Votre nom", type: "text" }, { k: "team", l: "Équipe", type: "text" }, { k: "problem", l: "Problème rencontré", type: "textarea" }] },
  { id: "edit_team", group: "registration", icon: "👥", name: "Modifier mon équipe", fields: [{ k: "team", l: "Équipe", type: "text" }, { k: "change", l: "Changement souhaité", type: "textarea" }] },
  { id: "add_player", group: "registration", icon: "➕", name: "Ajouter un joueur", fields: [{ k: "team", l: "Équipe", type: "text" }, { k: "player", l: "Joueur à ajouter (nom + ID)", type: "text" }] },
  { id: "remove_player", group: "registration", icon: "➖", name: "Retirer un joueur", fields: [{ k: "team", l: "Équipe", type: "text" }, { k: "player", l: "Joueur à retirer", type: "text" }] },
  { id: "change_captain", group: "registration", icon: "🔄", name: "Changer de capitaine", fields: [{ k: "team", l: "Équipe", type: "text" }, { k: "newCaptain", l: "Nouveau capitaine", type: "text" }] },
  { id: "registration_issue", group: "registration", icon: "❓", name: "Problème d'inscription", fields: [{ k: "team", l: "Équipe", type: "text" }, { k: "problem", l: "Problème", type: "textarea" }] },
  // ── 🛠️ Technique ──
  { id: "tech_problem", group: "technical", icon: "💻", name: "Problème technique", fields: [{ k: "platform", l: "Plateforme", type: "text" }, { k: "matchId", l: "ID du match", type: "text" }, { k: "desc", l: "Description", type: "textarea" }, { k: "proof", l: "Capture / vidéo", type: "file" }] },
  { id: "matcherino_problem", group: "technical", icon: "🔗", name: "Problème avec Matcherino", fields: [{ k: "desc", l: "Description", type: "textarea" }] },
  { id: "connection_problem", group: "technical", icon: "🎮", name: "Problème de connexion", fields: [{ k: "platform", l: "Plateforme", type: "text" }, { k: "matchId", l: "ID du match", type: "text" }, { k: "desc", l: "Description", type: "textarea" }] },
  { id: "server_problem", group: "technical", icon: "📡", name: "Problème de serveur", fields: [{ k: "server", l: "Serveur", type: "text" }, { k: "matchId", l: "ID du match", type: "text" }, { k: "desc", l: "Description", type: "textarea" }] },
  { id: "bracket_problem", group: "technical", icon: "🖥️", name: "Problème avec le bracket", fields: [{ k: "matchId", l: "ID du match", type: "text" }, { k: "desc", l: "Description", type: "textarea" }] },
  // ── 👮 Staff ──
  { id: "contact_referee", group: "staff", icon: "🧑‍⚖️", name: "Contacter un arbitre", fields: [{ k: "matchId", l: "ID du match", type: "text" }, { k: "desc", l: "Description", type: "textarea" }] },
  { id: "contact_organizer", group: "staff", icon: "👨‍💼", name: "Contacter l'organisateur", fields: [{ k: "topic", l: "Sujet", type: "text" }, { k: "desc", l: "Description", type: "textarea" }] },
  { id: "report_behavior", group: "staff", icon: "📢", name: "Signaler un comportement", fields: [{ k: "player", l: "Joueur concerné", type: "text" }, { k: "desc", l: "Description", type: "textarea" }, { k: "proof", l: "Preuve", type: "file" }] },
  { id: "urgent", group: "staff", icon: "🚨", name: "Signaler un problème urgent", fields: [{ k: "matchId", l: "ID du match", type: "text" }, { k: "desc", l: "Description", type: "textarea" }] },
  { id: "other", group: "staff", icon: "💬", name: "Autre", fields: [{ k: "desc", l: "Description", type: "textarea" }] },
  { id: "general_question", group: "staff", icon: "❓", name: "Question générale", fields: [{ k: "question", l: "Votre question", type: "textarea" }] },
  { id: "suggestion", group: "staff", icon: "💡", name: "Suggestion", fields: [{ k: "suggestion", l: "Votre suggestion", type: "textarea" }] },
  { id: "other_request", group: "staff", icon: "📩", name: "Autre demande", fields: [{ k: "desc", l: "Description", type: "textarea" }] },
];

// Normalise des catégories (anciennes configs sans groupe → affectation par id, anciens en-têtes retirés)
function normalizeTicketCategories(cats) {
  if (!Array.isArray(cats)) return [];
  const byId = {};
  TICKET_DEFAULT_CATEGORIES.forEach(c => { byId[c.id] = c.group; });
  return cats
    .filter(c => c && String(c.id || "") && !TICKET_GROUP_IDS.has(c.id)) // les anciens en-têtes (competition…) ne sont plus des catégories
    .map(c => ({
      id: String(c.id).slice(0, 40),
      group: byId[c.id] || (TICKET_GROUP_IDS.has(String(c.group)) ? String(c.group) : "staff"),
      icon: String(c.icon || "🎫").slice(0, 4),
      name: String(c.name || c.id).slice(0, 80),
      fields: Array.isArray(c.fields) ? c.fields
        .filter(f => f && String(f.k || ""))
        .map(f => ({ k: String(f.k).slice(0, 40), l: String(f.l || f.k).slice(0, 120), type: ["text", "textarea", "file", "number"].includes(f.type) ? f.type : "text", ph: String(f.ph || "").slice(0, 120) }))
        : [],
    }));
}

// Configuration par défaut du système de tickets (Paramètres → Tickets)
function defaultTicketConfig(prev) {
  const base = {
    languages: ["fr", "en"],        // langues des embeds / interface
    defaultLang: "fr",
    channelId: "",                  // 📌 salon des embeds (Discord)
    rolesView: [],                  // 👥 rôles pouvant voir/gérer
    roleMention: "",                // 🔔 rôle à mentionner à la création
    openingMessage: "Cliquez sur le bouton pour créer un ticket.", // 📨 message d'ouverture
    autoClose: false,               // 🔒 fermeture automatique
    autoCloseMin: 1440,             // ⏱️ délai avant fermeture auto (min)
    autoDelete: false,              // 🗑️ suppression après fermeture
    transcript: false,              // 📋 transcript
    transcriptChannelId: "",        // 📥 salon des transcripts
    maxPerPerson: 5,                // 🔢 max tickets / personne
    allowReopen: true,              // 🔄 rouvrir
    allowAddPerson: false,          // 👤 ajouter une personne
    allowCreatorClose: true,        // 🚫 fermeture par le créateur
    staffCanClose: true,            // 🛡️ staff peut fermer/modifier
    embedColor: "#f59e0b",         // 🎨 couleur des embeds
    embedImage: "",                // 🖼️ image/logo
    embedTitle: "Besoin d'aide ?",  // ✏️ titre
    embedDescription: "",          // ✏️ description
    groups: TICKET_GROUPS.map(g => ({ ...g })),
    categories: normalizeTicketCategories(TICKET_DEFAULT_CATEGORIES),
  };
  if (!prev || typeof prev !== "object") return base;
  return {
    ...base,
    ...prev,
    languages: Array.isArray(prev.languages) ? prev.languages : base.languages,
    groups: Array.isArray(prev.groups) && prev.groups.length ? prev.groups.map(g => ({
      id: String(g && g.id || "").slice(0, 20),
      icon: String(g && g.icon || "🎫").slice(0, 4),
      name: String(g && g.name || (g && g.id) || "").slice(0, 60),
    })).filter(g => g.id) : base.groups,
    categories: Array.isArray(prev.categories) && prev.categories.length ? normalizeTicketCategories(prev.categories) : base.categories,
  };
}

// Fusionne la config ticket avec les langues déjà stockées (rétro-compatibilité ticketOptions)
function ticketConfigFromSettings(s) {
  const prev = (s && s.ticketOptions) || {};
  const cfg = defaultTicketConfig(prev);
  return cfg;
}

// Tickets d'un tournoi autorisé (filtres : catégorie, langue, statut)
app.get("/api/tourn/tournament/:eventId/tickets", requireTournAuth, (req, res) => {
  const u = req.tournUser;
  const found = requireTournamentAuth(u, req.params.eventId);
  if (!found) return res.status(403).json({ success: false, message: "Accès non autorisé à ce tournoi" });
  const eventId = String(req.params.eventId);
  const { category, lang, status } = req.query;
  let list = (tournDB.tickets || [])
    .filter(t => t.userId === u.id && String(t.eventId) === eventId)
    .sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
  if (category) list = list.filter(t => t.category === category);
  if (lang) list = list.filter(t => t.lang === lang);
  if (status) list = list.filter(t => t.status === status);
  // Filtres du cahier des charges : « mes tickets » (assignés à moi) · « urgents »
  if (req.query.mine === "1") list = list.filter(t => String(t.assignee || "") === String(u.name));
  if (req.query.urgent === "1") list = list.filter(t => !!t.urgent);
  res.json({ success: true, tickets: list });
});

// ⚙️ Configuration du système de tickets (Paramètres → Tickets)
app.get("/api/tourn/tournament/:eventId/ticket-config", requireTournAuth, (req, res) => {
  const u = req.tournUser;
  const found = requireTournamentAuth(u, req.params.eventId);
  if (!found) return res.status(403).json({ success: false, message: "Accès non autorisé à ce tournoi" });
  const entry = (tournDB.tournamentSettings || []).find(s => s.userId === u.id && s.eventId === String(req.params.eventId));
  const cfg = ticketConfigFromSettings(entry || {});
  res.json({ success: true, config: cfg });
});

app.put("/api/tourn/tournament/:eventId/ticket-config", requireTournAuth, (req, res) => {
  const u = req.tournUser;
  const found = requireTournamentAuth(u, req.params.eventId);
  if (!found) return res.status(403).json({ success: false, message: "Accès non autorisé à ce tournoi" });
  const eventId = String(req.params.eventId);
  let entry = (tournDB.tournamentSettings || []).find(s => s.userId === u.id && s.eventId === eventId);
  if (!entry) { entry = { userId: u.id, eventId, createdAt: Date.now() }; tournDB.tournamentSettings.push(entry); }
  const cfg = req.body && req.body.config instanceof Object && !Array.isArray(req.body.config) ? req.body.config : {};
  // Sanitisation des catégories (formulaire par catégorie + groupe)
  const cats = Array.isArray(cfg.categories) ? normalizeTicketCategories(cfg.categories)
    : ticketConfigFromSettings(entry).categories;
  const saved = defaultTicketConfig({
    languages: Array.isArray(cfg.languages) ? cfg.languages.filter(l => ["fr", "en", "es", "de", "ar", "zh", "ru", "pt", "it", "nl"].includes(l)) : undefined,
    defaultLang: String(cfg.defaultLang || "") || undefined,
    channelId: String(cfg.channelId || ""),
    rolesView: Array.isArray(cfg.rolesView) ? cfg.rolesView.map(r => String(r)) : [],
    roleMention: String(cfg.roleMention || ""),
    openingMessage: String(cfg.openingMessage || ""),
    autoClose: !!cfg.autoClose,
    autoCloseMin: Math.min(Math.max(Number(cfg.autoCloseMin) || 1440, 1), 43200),
    autoDelete: !!cfg.autoDelete,
    transcript: !!cfg.transcript,
    transcriptChannelId: String(cfg.transcriptChannelId || ""),
    maxPerPerson: Math.min(Math.max(Number(cfg.maxPerPerson) || 5, 1), 50),
    allowReopen: cfg.allowReopen !== undefined ? !!cfg.allowReopen : true,
    allowAddPerson: !!cfg.allowAddPerson,
    allowCreatorClose: cfg.allowCreatorClose !== undefined ? !!cfg.allowCreatorClose : true,
    staffCanClose: cfg.staffCanClose !== undefined ? !!cfg.staffCanClose : true,
    embedColor: String(cfg.embedColor || "#f59e0b"),
    embedImage: String(cfg.embedImage || ""),
    embedTitle: String(cfg.embedTitle || ""),
    embedDescription: String(cfg.embedDescription || ""),
    groups: Array.isArray(cfg.groups) && cfg.groups.length ? cfg.groups
      .filter(g => g && String(g.id || ""))
      .map(g => ({ id: String(g.id).slice(0, 20), icon: String(g.icon || "🎫").slice(0, 4), name: String(g.name || g.id).slice(0, 60) }))
      : ticketConfigFromSettings(entry).groups,
    categories: cats,
  });
  entry.ticketOptions = saved;
  entry.updatedAt = Date.now();
  saveTournDB();
  tournLog("ticket_config", found.event.name || eventId, u.name, `Config tickets (${saved.languages.length} langues, ${saved.categories.length} catégories)`);
  res.json({ success: true, config: saved });
});

// Créer un ticket — formulaire dynamique par catégorie (champs `data` = réponses du formulaire)
app.post("/api/tourn/tournament/:eventId/tickets", requireTournAuth, (req, res) => {
  const u = req.tournUser;
  const found = requireTournamentAuth(u, req.params.eventId);
  if (!found) return res.status(403).json({ success: false, message: "Accès non autorisé à ce tournoi" });
  const b = req.body || {};
  const entry = (tournDB.tournamentSettings || []).find(s => s.userId === u.id && s.eventId === String(req.params.eventId));
  const cfg = ticketConfigFromSettings(entry || {});
  const category = String(b.category || "");
  const catDef = cfg.categories.find(c => c.id === category);
  if (!catDef) return res.status(400).json({ success: false, message: "Catégorie de ticket invalide" });
  const lang = String(b.lang || cfg.defaultLang || "fr");
  if (!cfg.languages.includes(lang)) return res.status(400).json({ success: false, message: "Langue non activée pour ce tournoi" });
  // 🔢 Limite max de tickets par personne (config)
  // Tickets actifs = open / in_progress / pending (resolved/closed ne comptent pas)
  const mine = (tournDB.tickets || []).filter(x => x.userId === u.id && String(x.eventId) === String(req.params.eventId) && ["open", "in_progress", "pending"].includes(x.status)).length;
  if (mine >= (cfg.maxPerPerson || 5)) return res.status(400).json({ success: false, message: `Limite atteinte : ${cfg.maxPerPerson} ticket(s) ouvert(s) maximum par personne.` });
  if (!Array.isArray(tournDB.tickets)) tournDB.tickets = [];
  // Réponses du formulaire (jamais coupées) + sujet auto depuis la catégorie
  const data = b.data instanceof Object && !Array.isArray(b.data) ? b.data : {};
  const fields = (catDef.fields || [])
    .map(f => ({ k: f.k, l: f.l, type: f.type, v: String(data[f.k] || "").slice(0, 1500) }))
    .filter(f => f.v);
  const firstVal = fields[0] ? fields[0].v.slice(0, 80) : "";
  const subject = String(b.subject || "").slice(0, 200) || (catDef.name + (firstVal ? " — " + firstVal : ""));
  // Message récapitulatif structuré (formulaire complet, lisible)
  const lines = [`${catDef.icon} ${catDef.name}`, `👤 Joueur : ${u.name}`]
    .concat(fields.map(f => `${f.l} : ${f.v}`))
    .concat([`🌍 Langue : ${lang}`, `🕐 Créé le : ${new Date().toISOString().slice(0, 10)}`]);
  const message = lines.join("\n");
  const ticket = {
    id: uuidv4(),
    userId: u.id, userName: u.name,
    eventId: String(req.params.eventId), eventName: found.event.name || "",
    category: catDef.id, categoryName: catDef.name, categoryIcon: catDef.icon,
    lang,
    subject, message,
    fields, // réponses structurées du formulaire
    // Infos du cahier des charges (ticket « équipe absente ») : ID Matcherino, équipes, set
    matcherinoId: String(b.matcherinoId || data.matchId || ""),
    teamName: String(b.teamName || data.team || ""),
    concernTeam: String(data.opp || ""),
    setMatch: String(data.set || ""),
    status: "open",
    // 📖 Lecture complète : messages échangés + marqueurs de lecture (exigence « tickets lisibles »)
    messages: [],
    unread: true,          // nouveau pour l'organisateur (badge 🔔)
    lastReadAt: null,
    createdAt: Date.now(), closedAt: null, closedBy: null,
  };
  if (ticket.message) {
    ticket.messages.push({ id: uuidv4(), by: u.name, role: "organisateur", text: ticket.message, at: Date.now() });
  }
  tournDB.tickets.push(ticket);
  saveTournDB();
  tournLog("ticket_create", ticket.eventName || ticket.eventId, u.name, `Ticket ${catDef.name} (${lang}) créé`);
  res.json({ success: true, ticket });
});

// ↩️ Répondre à un ticket (message ajouté à l'historique — contenu complet, jamais tronqué)
app.post("/api/tourn/tournament/:eventId/tickets/:ticketId/reply", requireTournAuth, (req, res) => {
  const u = req.tournUser;
  const found = requireTournamentAuth(u, req.params.eventId);
  if (!found) return res.status(403).json({ success: false, message: "Accès non autorisé à ce tournoi" });
  const t = (tournDB.tickets || []).find(x => x.id === req.params.ticketId && x.userId === u.id && String(x.eventId) === String(req.params.eventId));
  if (!t) return res.status(404).json({ success: false, message: "Ticket introuvable" });
  const text = String((req.body || {}).message || "").trim().slice(0, 2000);
  if (!text) return res.status(400).json({ success: false, message: "Message requis" });
  if (!Array.isArray(t.messages)) t.messages = [];
  t.messages.push({ id: uuidv4(), by: u.name, role: "organisateur", text, at: Date.now() });
  t.unread = true; // nouvelle activité → badge 🔔
  t.updatedAt = Date.now();
  if (t.status === "closed") t.status = "open"; // répondre rouvre le ticket
  // 👮 Qui répond prend le ticket en charge : l'admin qui répond devient responsable
  // et le gère jusqu'à résolution. S'il ne peut pas, il transfère (bouton dédié).
  t.assignee = u.name;
  if (t.status === "open") t.status = "in_progress";
  saveTournDB();
  updateTicketEmbed(t); // embed Discord persistant mis à jour
  tournLog("ticket_reply", t.eventName || t.eventId, u.name, `Réponse sur ${t.id.slice(0, 8)} (assigné à ${u.name})`);
  res.json({ success: true, ticket: t });
});

// 👁️ Marquer un ticket comme lu (badge 🔔 retiré, lastReadAt mis à jour)
app.post("/api/tourn/tournament/:eventId/tickets/:ticketId/read", requireTournAuth, (req, res) => {
  const u = req.tournUser;
  const found = requireTournamentAuth(u, req.params.eventId);
  if (!found) return res.status(403).json({ success: false, message: "Accès non autorisé à ce tournoi" });
  const t = (tournDB.tickets || []).find(x => x.id === req.params.ticketId && x.userId === u.id && String(x.eventId) === String(req.params.eventId));
  if (!t) return res.status(404).json({ success: false, message: "Ticket introuvable" });
  t.unread = false;
  t.lastReadAt = Date.now();
  saveTournDB();
  res.json({ success: true, ticket: t });
});

// Changer le statut d'un ticket (open → resolved/closed, ou reopen)
app.put("/api/tourn/tournament/:eventId/tickets/:ticketId", requireTournAuth, (req, res) => {
  const u = req.tournUser;
  const found = requireTournamentAuth(u, req.params.eventId);
  if (!found) return res.status(403).json({ success: false, message: "Accès non autorisé à ce tournoi" });
  const t = (tournDB.tickets || []).find(x => x.id === req.params.ticketId && x.userId === u.id && String(x.eventId) === String(req.params.eventId));
  if (!t) return res.status(404).json({ success: false, message: "Ticket introuvable" });
  const status = String((req.body || {}).status || "");
  // 5 statuts du cahier des charges : open · in_progress · pending · resolved · closed
  if (!["open", "in_progress", "pending", "resolved", "closed"].includes(status))
    return res.status(400).json({ success: false, message: "Statut invalide" });
  t.status = status;
  if (status === "open" || status === "in_progress" || status === "pending") { t.closedAt = null; t.closedBy = null; }
  else { t.closedAt = Date.now(); t.closedBy = u.name; }
  // 👮 Transférer le ticket : le select assignee (avec bouton dédié) change l'admin
  // responsable — l'ancien se retire, le nouveau gère jusqu'à résolution.
  // 🔄 Changer de catégorie depuis le ticket (validé contre la config du tournoi)
  const cat = String((req.body || {}).category || "");
  if (cat) {
    const entry = (tournDB.tournamentSettings || []).find(s => s.userId === u.id && s.eventId === String(req.params.eventId));
    const cfg = ticketConfigFromSettings(entry || {});
    if (cfg.categories.some(c => c.id === cat)) t.category = cat;
  }
  // 👮 Attribution à un membre du staff (nom — vérifié contre la liste staff du tournoi)
  const assignee = String((req.body || {}).assignee || "").trim();
  if (assignee) {
    const entry = (tournDB.tournamentSettings || []).find(s => s.userId === u.id && s.eventId === String(req.params.eventId));
    const staff = (entry && Array.isArray(entry.staff)) ? entry.staff.map(m => String(m.name || "")) : [];
    if (staff.includes(assignee) || assignee === u.name) t.assignee = assignee;
  } else if ((req.body || {}).assignee !== undefined) t.assignee = "";
  // 🚨 Marquer urgent / retirer l'urgence (champ réel, jamais déduit)
  if ((req.body || {}).urgent !== undefined) t.urgent = !!req.body.urgent;
  // 📝 Note interne (visible uniquement par l'organisateur — pas envoyée au créateur)
  const note = String((req.body || {}).internalNote || "").trim().slice(0, 1500);
  if (note) {
    if (!Array.isArray(t.internalNotes)) t.internalNotes = [];
    t.internalNotes.push({ by: u.name, text: note, at: Date.now() });
  }
  t.updatedAt = Date.now();
  saveTournDB();
  updateTicketEmbed(t); // embed Discord persistant mis à jour
  tournLog("ticket_status", t.eventName || t.eventId, u.name, `Ticket ${t.id.slice(0, 8)} → ${status}`);
  res.json({ success: true, ticket: t });
});

// 🗑️ Vider TOUS les tickets d'un tournoi (organisateur uniquement) + salons Discord associés
app.delete("/api/tourn/tournament/:eventId/tickets", requireTournAuth, (req, res) => {
  const u = req.tournUser;
  const found = requireTournamentAuth(u, req.params.eventId);
  if (!found) return res.status(403).json({ success: false, message: "Accès non autorisé à ce tournoi" });
  const eid = String(req.params.eventId);
  const mine = (tournDB.tickets || []).filter(x => x.userId === u.id && String(x.eventId) === eid);
  const count = mine.length;
  if (!count) return res.json({ success: true, deleted: 0 });
  // Meilleur effort : supprimer aussi les salons Discord des tickets (silencieux)
  if (tournelyBot && tournelyBot.ready) {
    for (const t of mine) {
      if (!t.channelId) continue;
      try {
        const ch = tournelyBot.client.channels.cache.get(String(t.channelId));
        if (ch && typeof ch.delete === "function") ch.delete().catch(() => {});
      } catch (e) { /* silencieux */ }
    }
  }
  const ids = new Set(mine.map(t => t.id));
  tournDB.tickets = (tournDB.tickets || []).filter(x => !ids.has(x.id));
  saveTournDB();
  tournLog("tickets_clear", found.event.name || eid, u.name, `Tous les tickets vidés (${count})`);
  res.json({ success: true, deleted: count });
});

// ── 📡 Communication : annonces du panel (cahier des charges — liées à Matcherino/Discord) ──
// L'annonce est enregistrée et, si un serveur Discord activé + canal configuré existent,
// envoyée sur le canal (bot). Matcherino n'expose pas d'API d'annonce publique → clairement indiqué.
app.post("/api/tourn/tournament/:eventId/announce", requireTournAuth, (req, res) => {
  const u = req.tournUser;
  const found = requireTournamentAuth(u, req.params.eventId);
  if (!found) return res.status(403).json({ success: false, message: "Accès non autorisé à ce tournoi" });
  const b = req.body || {};
  const text = String(b.message || "").trim().slice(0, 1500);
  if (!text) return res.status(400).json({ success: false, message: "Message requis" });
  const toDiscord = !!b.toDiscord;
  const toMatcherino = !!b.toMatcherino; // ⚠️ pas d'API publique Matcherino → non envoyé, noté dans la réponse
  const isDraft = !!b.draft; // 📝 brouillon : enregistré mais jamais envoyé
  const entry = (tournDB.tournamentSettings || []).find(s => s.userId === u.id && s.eventId === String(req.params.eventId));
  const channelId = (entry && entry.discordChannel) ? String(entry.discordChannel).replace(/[<#>]/g, "") : "";
  const serverId = (entry && entry.discordServerId) ? String(entry.discordServerId) : "";
  // ⏰ Programmation / automatisation : scheduledAt (date fixe) ou trigger (événement tournoi)
  const scheduledAt = Number(b.scheduledAt) > Date.now() ? Number(b.scheduledAt) : null;
  const trigger = (b.trigger === "checkin_start" || b.trigger === "tournament_start") ? b.trigger : null;
  const isScheduled = !!scheduledAt || !!trigger;
  const ann = {
    id: uuidv4(), userId: u.id, eventId: String(req.params.eventId),
    eventName: found.event.name || "", text, by: u.name,
    toDiscord, toMatcherino, sentDiscord: false, discordError: "",
    draft: isDraft,
    scheduledAt, trigger, firedAt: null, sentAt: null,
    createdAt: Date.now(),
  };
  if (!Array.isArray(tournDB.announcements)) tournDB.announcements = [];
  // 📝 Brouillon → enregistré, aucun envoi
  if (isDraft) {
    tournDB.announcements.push(ann);
    saveTournDB();
    tournLog("announce_draft", ann.eventName || ann.eventId, u.name, "Brouillon d'annonce");
    return res.json({ success: true, announcement: ann, draft: true });
  }
  // ⏰ Programmée (date fixe) ou automatique (trigger) → enregistrée, envoyée par le scheduler
  if (isScheduled) {
    tournDB.announcements.push(ann);
    // Garde-fou : 200 annonces max par utilisateur
    const mine = tournDB.announcements.filter(a => a.userId === u.id);
    if (mine.length > 200) {
      const excess = mine.length - 200;
      for (let i = 0; i < excess; i++) tournDB.announcements.splice(tournDB.announcements.indexOf(mine[i]), 1);
    }
    saveTournDB();
    tournLog("announce_schedule", ann.eventName || ann.eventId, u.name, trigger ? `Annonce automatique (${trigger})` : "Annonce programmée");
    return res.json({ success: true, announcement: ann, scheduled: true });
  }
  // Envoi Discord (bot connecté + serveur activé + canal configuré)
  if (toDiscord && tournelyBot && tournelyBot.ready && channelId) {
    const ch = tournelyBot.client.channels.cache.get(channelId);
    if (ch && ch.isTextBased && ch.isTextBased()) {
      ch.send({ content: `📢 **${found.event.name || "Tournoi"}** — annonce de ${u.name}\n\n${text}` })
        .then(() => { ann.sentDiscord = true; saveTournDB(); })
        .catch(e => { ann.discordError = String(e.message || "").slice(0, 300); saveTournDB(); });
    } else {
      ann.discordError = "Canal Discord introuvable sur le bot (serveur activé ?)";
    }
  } else if (toDiscord) {
    ann.discordError = !tournelyBot || !tournelyBot.ready
      ? "Bot Discord non connecté (token manquant dans le .env sertourn)"
      : !channelId ? "Aucun canal Discord configuré pour ce tournoi (Paramètres → Discord)" : "Serveur non activé";
  }
  tournDB.announcements.push(ann);
  // Garde-fou : 200 annonces max par utilisateur
  const mine = tournDB.announcements.filter(a => a.userId === u.id);
  if (mine.length > 200) {
    const excess = mine.length - 200;
    for (let i = 0; i < excess; i++) tournDB.announcements.splice(tournDB.announcements.indexOf(mine[i]), 1);
  }
  saveTournDB();
  tournLog("announce_create", ann.eventName || ann.eventId, u.name, `Annonce (${toDiscord ? "Discord" : ""}${toMatcherino ? "+Matcherino" : ""})`);
  res.json({
    success: true, announcement: ann,
    // Honnêteté : Matcherino ne fournit pas d'API publique pour poster une annonce.
    matcherinoNote: toMatcherino ? "Matcherino ne fournit pas d'API publique d'annonce — l'annonce est enregistrée ici mais ne peut pas être publiée sur Matcherino automatiquement." : "",
  });
});

// Liste des annonces d'un tournoi (panel organisateur)
app.get("/api/tourn/tournament/:eventId/announcements", requireTournAuth, (req, res) => {
  const u = req.tournUser;
  const found = requireTournamentAuth(u, req.params.eventId);
  if (!found) return res.status(403).json({ success: false, message: "Accès non autorisé à ce tournoi" });
  const list = (tournDB.announcements || [])
    .filter(a => a.userId === u.id && String(a.eventId) === String(req.params.eventId))
    .sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0))
    .slice(0, 100);
  res.json({ success: true, announcements: list });
});

// ↩️ Renvoyer une annonce depuis l'historique (même texte, mêmes canaux)
app.post("/api/tourn/tournament/:eventId/announcements/:id/resend", requireTournAuth, (req, res) => {
  const u = req.tournUser;
  const found = requireTournamentAuth(u, req.params.eventId);
  if (!found) return res.status(403).json({ success: false, message: "Accès non autorisé à ce tournoi" });
  const a = (tournDB.announcements || []).find(x => x.id === req.params.id && x.userId === u.id && String(x.eventId) === String(req.params.eventId));
  if (!a) return res.status(404).json({ success: false, message: "Annonce introuvable" });
  if (a.draft) return res.status(400).json({ success: false, message: "Impossible de renvoyer un brouillon (publiez-le d'abord)" });
  a.sentDiscord = false;
  a.discordError = "";
  sendScheduledAnnouncement(a);
  saveTournDB();
  tournLog("announce_resend", a.eventName || a.eventId, u.name, `Annonce renvoyée (${a.id.slice(0, 8)})`);
  res.json({ success: true, announcement: a });
});

// 🗑️ Supprimer une annonce de l'historique
app.delete("/api/tourn/tournament/:eventId/announcements/:id", requireTournAuth, (req, res) => {
  const u = req.tournUser;
  const found = requireTournamentAuth(u, req.params.eventId);
  if (!found) return res.status(403).json({ success: false, message: "Accès non autorisé à ce tournoi" });
  if (!Array.isArray(tournDB.announcements)) return res.status(404).json({ success: false, message: "Annonce introuvable" });
  const idx = tournDB.announcements.findIndex(x => x.id === req.params.id && x.userId === u.id && String(x.eventId) === String(req.params.eventId));
  if (idx < 0) return res.status(404).json({ success: false, message: "Annonce introuvable" });
  const a = tournDB.announcements[idx];
  tournDB.announcements.splice(idx, 1);
  saveTournDB();
  tournLog("announce_delete", a.eventName || a.eventId, u.name, `Annonce supprimée (${a.id.slice(0, 8)})`);
  res.json({ success: true });
});

// ⏰ Envoi d'une annonce (envoi immédiat d'un message programmé/renvoyé vers Discord)
function sendScheduledAnnouncement(a) {
  if (!a || !a.toDiscord) return;
  if (!tournelyBot || !tournelyBot.ready) { a.discordError = "Bot Discord non connecté (token manquant dans le .env sertourn)"; return; }
  const entry = (tournDB.tournamentSettings || []).find(s => s.userId === a.userId && s.eventId === String(a.eventId));
  const channelId = (entry && entry.discordChannel) ? String(entry.discordChannel).replace(/[<#>]/g, "") : "";
  if (!channelId) { a.discordError = "Aucun canal Discord configuré pour ce tournoi (Paramètres → Discord)"; return; }
  const ch = tournelyBot.client.channels.cache.get(channelId);
  if (ch && ch.isTextBased && ch.isTextBased()) {
    ch.send({ content: `📢 **${a.eventName || "Tournoi"}** — annonce de ${a.by}\n\n${a.text}` })
      .then(() => { a.sentDiscord = true; a.discordError = ""; a.sentAt = Date.now(); saveTournDB(); })
      .catch(e => { a.discordError = String(e.message || "").slice(0, 300); saveTournDB(); });
  } else {
    a.discordError = "Canal Discord introuvable sur le bot (serveur activé ?)";
  }
}

// ⏰ Scheduler des annonces programmées / automatiques (check toutes les 30 s)
setInterval(() => {
  try {
    if (!Array.isArray(tournDB.announcements)) return;
    const now = Date.now();
    let changed = false;
    for (const a of tournDB.announcements) {
      if (a.draft || a.firedAt) continue; // brouillon ou déjà déclenché
      let fire = false;
      if (a.scheduledAt) {
        fire = now >= a.scheduledAt; // date fixe atteinte
      } else if (a.trigger === "checkin_start") {
        const synced = (tournDB.matcherinoEvents || []).find(m => m.userId === a.userId && (m.events || []).some(ev => String(ev.id) === String(a.eventId)));
        const ev = synced && (synced.events || []).find(ev => String(ev.id) === String(a.eventId));
        fire = !!ev && String((ev.bracket || {}).status || "").toLowerCase() === "check-in";
      } else if (a.trigger === "tournament_start") {
        const synced = (tournDB.matcherinoEvents || []).find(m => m.userId === a.userId && (m.events || []).some(ev => String(ev.id) === String(a.eventId)));
        const ev = synced && (synced.events || []).find(ev => String(ev.id) === String(a.eventId));
        fire = !!ev && String(ev.status || "").toLowerCase() === "in-progress";
      }
      if (fire) {
        a.firedAt = now;
        sendScheduledAnnouncement(a);
        changed = true;
      }
    }
    if (changed) saveTournDB();
  } catch (e) { /* silencieux — ne casse jamais le serveur */ }
}, 30 * 1000);

// Extension Tournament Manager
app.get("/api/sertourn/extension/download", (req, res) => {
  const browser = req.query.browser || 'chrome';
  const files = { chrome: 'tm-extension-chrome.zip', firefox: 'tm-extension-firefox.zip', edge: 'tm-extension-edge.zip' };
  const filename = files[browser] || files.chrome;
  const filepath = path.join(DOWNLOADS_DIR, filename);
  if (!fs.existsSync(filepath)) return res.status(404).json({ message: "Fichier non disponible" });
  res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
  res.setHeader('Content-Type', 'application/zip');
  res.sendFile(filepath);
});

app.get("/download/tm-extension", (req, res) => {
  const filepath = path.join(DOWNLOADS_DIR, 'tm-extension-chrome.zip');
  if (!fs.existsSync(filepath)) return res.status(404).send("Fichier non disponible");
  res.setHeader('Content-Disposition', 'attachment; filename="tm-extension.zip"');
  res.setHeader('Content-Type', 'application/zip');
  res.sendFile(filepath);
});

// Fichiers individuels de l'extension (preview dans le portail : le dashboard charge
// backendManager.js + popup.js et exécute le code de l'extension depuis cette page).
const TM_EXT_FILES = ['backendManager.js', 'popup.js', 'content.js', 'readEvent.js', 'style.css', 'manifest.json'];
app.get("/api/sertourn/extension/file", (req, res) => {
  const name = String(req.query.name || "").replace(/[^a-zA-Z0-9_.-]/g, "");
  if (!TM_EXT_FILES.includes(name)) return res.status(400).json({ message: "Fichier non autorisé" });
  const filepath = path.join(DOWNLOADS_DIR, 'tm-extension', name);
  if (!fs.existsSync(filepath)) return res.status(404).json({ message: "Fichier non disponible" });
  const ct = name.endsWith('.js') ? 'application/javascript' : name.endsWith('.css') ? 'text/css' : 'application/json';
  res.setHeader('Content-Type', ct);
  res.sendFile(filepath);
});

// ── Portail membre (panel organisateur) séparé du portail admin ──
// URL : /sertourn/panel/:matcherinoId/:userId — se termine par l'ID Matcherino + l'ID extension.
app.get("/sertourn/panel/:matcherinoId/:userId", (req, res) => {
  const filepath = path.join(__dirname, "..", "..", "public", "sertourn", "panel-organisateur.html");
  if (!fs.existsSync(filepath)) return res.status(404).send("Page non disponible");
  // Contrôle serveur : si un token est fourni (header ou query), l'identité doit correspondre à l'URL.
  // Le bouton « Accéder au panel » ouvre la page avec un TOKEN TEMPORAIRE (60 s, panelTokens)
  // — accepté ici comme dans requireTournAuth, jamais seulement user.token.
  const token = req.headers["x-tourn-token"] || req.query.token;
  if (token) {
    let user = tournDB.users.find(u => u.token === token);
    if (!user) {
      const pt = panelTokens.get(token);
      if (pt && pt.expiresAt >= Date.now()) user = tournDB.users.find(u => u.id === pt.userId);
    }
    // Token invalide/expiré → retour vers Matcherino (spec : « si le token n'est pas bon, retour à matcherino »)
    if (!user) return res.redirect("https://www.matcherino.com/supercell");
    if (req.params.userId !== user.id) return res.redirect("https://www.matcherino.com/supercell");
    if (req.params.matcherinoId !== "none") {
      const accounts = Array.isArray(user.matcherinoAccounts) ? user.matcherinoAccounts : [];
      const allowed = [String(user.matcherinoId || ""), ...accounts.map(a => String(a.id))].filter(Boolean);
      // Aucun compte Matcherino → seul « none » est valide ; sinon l'ID doit appartenir à l'utilisateur.
      if (!allowed.length || !allowed.includes(req.params.matcherinoId))
        return res.redirect("https://www.matcherino.com/supercell");
    }
  }
  // Sans token (navigation directe), la page charge sa session via /api/tourn/me (gated serveur)
  // et redirige vers son URL canonique si l'URL ne correspond pas à l'identité connectée.
  res.sendFile(filepath);
});

// ══════════════════════════════════════════════════════
//  🤖 BOT DISCORD TOURNELY — intégré au service
//  Config : fichier `.env` à la racine du projet (appartient à Tournely) :
//    DISCORD_TOKEN, CLIENT_ID, GUILD_ID (optionnel), ADMIN_ROLE_ID (optionnel)
//  Rôle : les utilisateurs ACCEPTÉS sont suivis dans tournDB.acceptedUsers et
//  reçoivent un rôle Discord (« Organisateur ») sur les serveurs du bot.
// ══════════════════════════════════════════════════════
const BOT_ENV_FILE = path.join(__dirname, "..", "..", ".env");
const BOT_ROLE_NAME = "Organisateur";

function parseDotEnvFile(filePath) {
  const out = {};
  try {
    if (!fs.existsSync(filePath)) return out;
    fs.readFileSync(filePath, "utf8").split("\n").forEach(line => {
      const t = line.trim();
      if (!t || t.startsWith("#")) return;
      const eq = t.indexOf("=");
      if (eq === -1) return;
      const k = t.slice(0, eq).trim();
      const v = t.slice(eq + 1).trim().replace(/^["']|["']$/g, "");
      if (k) out[k] = v;
    });
  } catch { /* silencieux */ }
  return out;
}

const botEnv      = parseDotEnvFile(BOT_ENV_FILE);
const BOT_TOKEN   = botEnv.DISCORD_TOKEN || botEnv.BOT_TOKEN || "";
const BOT_CLIENT  = botEnv.CLIENT_ID || "";
const BOT_GUILD   = botEnv.GUILD_ID || "";
const BOT_ADMIN_ROLE = botEnv.ADMIN_ROLE_ID || "";
let tournelyBot   = null; // { client, ready, roleName }

// Suivre un utilisateur accepté + lui attribuer le rôle Discord (migration/« muter »)
async function grantDiscordRole(user) {
  if (!tournelyBot || !tournelyBot.ready || !user || !user.discord) return false;
  try {
    const tag = String(user.discord).trim();
    if (!tag) return false;
    for (const guild of tournelyBot.client.guilds.cache.values()) {
      let member = null;
      if (/^\d{17,20}$/.test(tag)) member = await guild.members.fetch(tag).catch(() => null);
      if (!member) member = guild.members.cache.find(m => m.user.tag === tag);
      if (member) {
        let role = guild.roles.cache.find(r => r.name === tournelyBot.roleName);
        if (!role) role = await guild.roles.create({ name: tournelyBot.roleName, color: 0xf59e0b, reason: "Rôle Tournely — organisateur accepté" });
        if (!member.roles.cache.has(role.id)) await member.roles.add(role);
        try { await member.send(`🎉 **Votre accès Tournely a été accepté.** Le rôle **${role.name}** vous a été attribué sur **${guild.name}**.`); } catch { /* silencieux */ }
        return true;
      }
    }
  } catch (e) { console.error("[TournelyBot] ⚠️ grantDiscordRole:", e.message); }
  return false;
}

// 🔑 Vérification du code d'activation (côté serveur) + association du serveur Discord au compte.
// Appelée par la commande /activate du bot. Ne fait JAMAIS confiance aux données du client :
// le code est comparé à tournDB.users.activationCode, et le serveur est enregistré ici.
function activateGuild(code, guild) {
  const c = String(code || "").trim().toUpperCase();
  const user = tournDB.users.find(u => String(u.activationCode || "").trim().toUpperCase() === c);
  if (!user) return { success: false, message: "Code d'activation invalide. Vérifiez votre code dans le panel Tournely (onglet Discord)." };
  const serverId = String(guild && guild.id ? guild.id : "");
  if (!serverId) return { success: false, message: "Serveur Discord non identifié." };
  if (!Array.isArray(tournDB.discordServers)) tournDB.discordServers = [];
  const existing = tournDB.discordServers.find(s => s.serverId === serverId);
  if (existing) {
    if (existing.userId === user.id) return { success: true, already: true, user: { id: user.id, name: user.name } };
    return { success: false, message: "Ce serveur est déjà associé à un autre compte Tournely." };
  }
  tournDB.discordServers.push({
    id: uuidv4(), userId: user.id, userName: user.name,
    name: String(guild && guild.name ? guild.name : "").slice(0, 100),
    serverId, ownerId: String(guild && guild.ownerId ? guild.ownerId : ""),
    activatedAt: Date.now(), via: "activate"
  });
  saveTournDB();
  tournLog("discord_activate", user.name, user.name, `Serveur ${guild && guild.name ? guild.name : serverId} (${serverId}) activé via code`);
  return { success: true, already: false, user: { id: user.id, name: user.name } };
}

// 🎫 Config ticket + création depuis Discord (/ticket) — MÊME système que le panel :
// la commande utilise les groupes/catégories/formulaires configurés dans Paramètres → Tickets,
// et le ticket est écrit dans tournDB.tickets → visible dans l'onglet Tickets du panel organisateur.
function guildTicketContext(guildId) {
  const g = (tournDB.discordServers || []).find(s => String(s.serverId) === String(guildId));
  if (!g) return null;
  const user = tournDB.users.find(u => u.id === g.userId);
  const settings = (tournDB.tournamentSettings || []).filter(s => s.userId === g.userId);
  settings.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
  const entry = settings[0] || null;
  const cfg = ticketConfigFromSettings(entry || {});
  let eventName = "";
  if (entry) {
    const synced = (tournDB.matcherinoEvents || []).find(m => m.userId === g.userId && (m.events || []).some(ev => String(ev.id) === String(entry.eventId)));
    const ev = synced && synced.events.find(ev => String(ev.id) === String(entry.eventId));
    eventName = (ev && ev.name) || "";
  }
  return {
    server: g,
    user: user ? { id: user.id, name: user.name } : null,
    eventId: entry ? String(entry.eventId) : "",
    eventName,
    config: cfg,
  };
}

function createGuildTicket(guildId, payload) {
  const gctx = guildTicketContext(guildId);
  if (!gctx || !gctx.user) return { success: false, message: "Serveur non activé pour Tournely." };
  const cfg = gctx.config;
  const category = String(payload && payload.category || "");
  const catDef = cfg.categories.find(c => c.id === category);
  if (!catDef) return { success: false, message: "Catégorie de ticket invalide." };
  const lang = String(payload && payload.lang || cfg.defaultLang || "fr");
  if (!cfg.languages.includes(lang)) return { success: false, message: "Langue non activée pour ce tournoi." };
  const data = (payload && payload.data instanceof Object && !Array.isArray(payload.data)) ? payload.data : {};
  // 🔢 Limite max de tickets ouverts par personne (option du panel)
  const openCount = (tournDB.tickets || []).filter(t => t.userId === gctx.user.id && String(t.eventId) === gctx.eventId && t.status === "open").length;
  if (cfg.maxPerPerson > 0 && openCount >= cfg.maxPerPerson)
    return { success: false, message: `Limite de ${cfg.maxPerPerson} ticket(s) ouvert(s) atteinte.` };
  const fields = (catDef.fields || []).map(f => ({ k: String(f.k || ""), l: String(f.l || f.k || ""), type: f.type || "text", v: String(data[f.k] !== undefined ? data[f.k] : "") }));
  const message = fields.map(f => `${f.l} : ${f.v}`).join("\n") || "—";
  const who = String(payload && payload.userName || gctx.user.name || "");
  const t = {
    id: uuidv4(), userId: gctx.user.id, eventId: gctx.eventId, eventName: gctx.eventName || "",
    category, categoryName: catDef.name || category, categoryIcon: catDef.icon || "🎫",
    lang, subject: String(payload && payload.subject || catDef.name || category),
    message, fields, userName: who,
    discordUserId: String(payload && payload.discordUserId || ""),
    serverId: String(guildId), serverName: gctx.server.name || "",
    status: "open", unread: true, createdAt: Date.now(), updatedAt: Date.now(),
    closedAt: null, closedBy: null, lastReadAt: null,
    channelId: String(payload && payload.channelId || "") || null,
    source: "discord",
    messages: [{ id: uuidv4(), by: who, role: "participant", text: message, at: Date.now() }],
  };
  if (!Array.isArray(tournDB.tickets)) tournDB.tickets = [];
  tournDB.tickets.push(t);
  saveTournDB();
  tournLog("ticket_create", gctx.eventName || gctx.eventId, who, `Ticket ${catDef.name} (${lang}) via Discord`);
  return { success: true, ticket: t };
}

// 📌 EMBED PERSISTANT d'un ticket Discord — mis à jour à chaque réponse/statut.
// Le message d'origine (channelId + messageId, épinglé) est édité : l'historique du
// ticket reste visible dans Discord sans dupliquer d'embeds. Silencieux si le bot
// n'est pas connecté ou si le message n'existe plus.
function updateTicketEmbed(t) {
  if (!tournelyBot || !tournelyBot.ready || !t || !t.channelId || !t.messageId) return;
  try {
    const ch = tournelyBot.client.channels.cache.get(String(t.channelId));
    if (!ch || !ch.isTextBased || !ch.isTextBased()) return;
    ch.messages.fetch(String(t.messageId)).then(msg => {
      const STATUS_LABEL = { open: "🟢 Ouvert", in_progress: "🔵 En cours", pending: "🟡 En attente", resolved: "✅ Résolu", closed: "🔴 Fermé" };
      const lastMsg = Array.isArray(t.messages) && t.messages.length ? t.messages[t.messages.length - 1] : null;
      const embed = new (require("discord.js").EmbedBuilder)()
        .setColor(0xf59e0b)
        .setTitle(`🎫 ${t.categoryName || t.category || "Ticket"}`)
        .setDescription((t.fields || []).map(f => `**${f.l}** : ${f.v || "—"}`).join("\n") || t.message || "")
        .addFields(
          { name: "🌍", value: String(t.lang || "fr").toUpperCase(), inline: true },
          { name: "Statut", value: STATUS_LABEL[t.status] || t.status || "🟢 Ouvert", inline: true },
          { name: "Ouvert par", value: String(t.userName || "—"), inline: true },
          { name: "📩 Dernière réponse", value: lastMsg ? `${lastMsg.by} : ${String(lastMsg.text).slice(0, 120)}` : "—" },
          { name: "👮 Assigné à", value: String(t.assignee || "—"), inline: true },
        )
        .setFooter({ text: `Tournely • ${String(t.id).slice(0, 8).toUpperCase()} • ${(t.messages || []).length} message(s)` })
        .setTimestamp();
      return msg.edit({ embeds: [embed] }).catch(() => {});
    }).catch(() => {});
  } catch (e) { /* silencieux */ }
}

// 📥 Messages Discord du bot → tableau de bord Tournely.
// Le bot écoute les messages des serveurs activés ; les messages postés dans un canal
// configuré (Paramètres → Discord → canal) sont enregistrés et remontés dans le panel.
function collectDiscordMessage(msg) {
  try {
    const guildId = String(msg.guild && msg.guild.id ? msg.guild.id : "");
    if (!guildId) return;
    if (!Array.isArray(tournDB.discordServers)) tournDB.discordServers = [];
    const server = tournDB.discordServers.find(s => s.serverId === guildId);
    if (!server) return; // serveur non activé → ignoré
    const userId = server.userId;
    const channelId = String(msg.channel && msg.channel.id ? msg.channel.id : "");
    // Le canal configuré pour l'utilisateur (tous ses tournois) ; on associe au bon tournoi
    const settings = (tournDB.tournamentSettings || []).filter(s => s.userId === userId);
    const match = settings.find(s => s.discordChannel && String(s.discordChannel).replace(/[<#>]/g, "") === channelId);
    if (!match) return; // canal non configuré → ignoré (aucun tournoi lié)
    const eventId = match.eventId;
    if (!Array.isArray(tournDB.discordMessages)) tournDB.discordMessages = [];
    tournDB.discordMessages.push({
      id: uuidv4(), userId, eventId, serverId: guildId, serverName: server.name || "",
      channelId, channelName: String(msg.channel && msg.channel.name ? msg.channel.name : ""),
      author: String(msg.author && (msg.author.username || msg.author.tag) ? (msg.author.username || msg.author.tag) : "Inconnu"),
      authorId: String(msg.author && msg.author.id ? msg.author.id : ""),
      content: String(msg.content || "").slice(0, 500) || "[Pièce jointe]",
      createdAt: Date.now(),
    });
    // Garde-fou : 300 messages max par utilisateur (FIFO)
    const mine = tournDB.discordMessages.filter(m => m.userId === userId);
    if (mine.length > 300) {
      const excess = mine.length - 300;
      for (let i = 0; i < excess; i++) {
        const idx = tournDB.discordMessages.indexOf(mine[i]);
        if (idx >= 0) tournDB.discordMessages.splice(idx, 1);
      }
    }
    saveTournDB();
  } catch (e) { /* silencieux — ne casse jamais le bot pour un message */ }
}

// Tous les messages du tableau de bord pour un tournoi : activité Matcherino + événements
// bracket (readEvent) + messages Discord (bot). Trié du plus récent au plus ancien.
function tournamentMessages(u, eventId) {
  const out = [];
  // Le synced correspond à l'événement (ev.id) — pas au matcherinoId du compte
  const synced = (tournDB.matcherinoEvents || []).find(m => m.userId === u.id && (m.events || []).some(ev => String(ev.id) === String(eventId)));
  if (synced && Array.isArray(synced.activity)) {
    for (const a of synced.activity.slice(-15)) out.push({ kind: "matcherino", text: String(a), ts: null });
  }
  for (const b of (tournDB.bracketEvents || [])) {
    if (b.userId === u.id && String(b.eventId) === String(eventId)) out.push({ kind: "bracket", text: b.text, ts: b.ts || null });
  }
  for (const m of (tournDB.discordMessages || [])) {
    if (m.userId === u.id && m.eventId === eventId) out.push({ kind: "discord", text: m.content, ts: m.createdAt, meta: m.author + (m.channelName ? " · #" + m.channelName : "") });
  }
  out.sort((a, b) => (b.ts || 0) - (a.ts || 0));
  return out.slice(0, 40);
}

// Enregistrer un utilisateur accepté (base + bot) — appelé par les routes d'acceptation
function syncAcceptedUser(u) {
  if (!u) return;
  try {
    if (!Array.isArray(tournDB.acceptedUsers)) tournDB.acceptedUsers = [];
    const existing = tournDB.acceptedUsers.find(a => a.userId === u.id);
    if (!existing) {
      tournDB.acceptedUsers.push({ userId: u.id, name: u.name, email: u.email, discord: u.discord || "", matcherinoId: u.matcherinoId || "", role: u.role, tier: u.tier ?? 0, acceptedAt: Date.now(), discordGrantedAt: null });
      saveTournDB();
    }
    grantDiscordRole(u).then(ok => {
      if (ok) {
        const a = tournDB.acceptedUsers.find(x => x.userId === u.id);
        if (a) { a.discordGrantedAt = Date.now(); saveTournDB(); }
      }
    }).catch(() => {});
  } catch (e) { /* silencieux */ }
}

// Migration initiale : tous les comptes existants sont des utilisateurs acceptés
async function syncAllAcceptedUsers() {
  try {
    if (!Array.isArray(tournDB.acceptedUsers)) tournDB.acceptedUsers = [];
    const before = tournDB.acceptedUsers.length;
    let granted = 0;
    for (const u of tournDB.users) {
      const existing = tournDB.acceptedUsers.find(a => a.userId === u.id);
      if (!existing) {
        tournDB.acceptedUsers.push({ userId: u.id, name: u.name, email: u.email, discord: u.discord || "", matcherinoId: u.matcherinoId || "", role: u.role, tier: u.tier ?? 0, acceptedAt: u.createdAt || Date.now(), discordGrantedAt: null });
      }
      if (await grantDiscordRole(u)) granted++;
    }
    saveTournDB();
    console.log(`[TournelyBot] 👥 Utilisateurs acceptés synchronisés : ${tournDB.acceptedUsers.length} (${tournDB.acceptedUsers.length - before} ajouté(s), ${granted} rôle(s) attribué(s))`);
  } catch (e) { console.error("[TournelyBot] ⚠️ syncAllAcceptedUsers:", e.message); }
}

async function initTournelyBot() {
  // Sandbox (devmode/server) : jamais de session Discord depuis le serveur de dev —
  // deux clients sur le même token feraient tomber la session de production.
  if (process.env.DEVMODE) {
    console.log("[TournelyBot] 🔧 DevMode — bot Discord Tournely non démarré (session de production préservée)");
    return;
  }
  if (!BOT_TOKEN) {
    console.log("[TournelyBot] ⚠️ .env sans DISCORD_TOKEN — bot Discord Tournely non démarré");
    return;
  }
  try {
    const { Client, GatewayIntentBits, Collection, REST, Routes } = await import("discord.js");
    const client = new Client({
      intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildMessages, GatewayIntentBits.MessageContent, GatewayIntentBits.DirectMessages],
    });
    client.commands = new Collection();

    // Charger les commandes depuis services/sertourn/bot/commands/
    const cmdDir = path.join(__dirname, "bot", "commands");
    const files = fs.existsSync(cmdDir) ? fs.readdirSync(cmdDir).filter(f => f.endsWith(".js")) : [];
    const cmdData = [];
    for (const f of files) {
      try {
        const mod = await import("file://" + path.join(cmdDir, f).replace(/\\/g, "/"));
        const cmd = mod.default;
        if (!cmd || !cmd.data || !cmd.execute) continue;
        client.commands.set(cmd.data.name, cmd);
        cmdData.push(cmd.data.toJSON());
        console.log(`[TournelyBot] ✅ Cmd: /${cmd.data.name}`);
      } catch (e) { console.error(`[TournelyBot] ❌ Cmd ${f}:`, e.message); }
    }

    const deploy = async () => {
      if (!BOT_CLIENT) { console.warn("[TournelyBot] ⚠️ CLIENT_ID manquant — pas de deploy"); return; }
      try {
        const rest = new REST({ version: "10" }).setToken(BOT_TOKEN);
        if (BOT_GUILD) await rest.put(Routes.applicationGuildCommands(BOT_CLIENT, BOT_GUILD), { body: cmdData });
        else await rest.put(Routes.applicationCommands(BOT_CLIENT), { body: cmdData });
        console.log(`[TournelyBot] ✅ ${cmdData.length} commande(s) déployée(s)${BOT_GUILD ? " sur guild " + BOT_GUILD : " (globales)"}`);
      } catch (e) { console.warn("[TournelyBot] ⚠️ Deploy commandes:", e.message); }
    };

    client.once("ready", async () => {
      console.log(`[TournelyBot] 🟢 Connecté: ${client.user.tag}`);
      tournelyBot = { client, ready: true, roleName: BOT_ROLE_NAME };
      await deploy();
      await syncAllAcceptedUsers(); // migrer/gérer les utilisateurs acceptés
    });

    // 📥 Messages des serveurs activés → stockés pour le panel organisateur
    // (canaux configurés dans Paramètres → Discord). Silencieux : jamais de log par message.
    client.on("messageCreate", msg => {
      if (msg.author && msg.author.bot) return; // ignore le bot lui-même
      collectDiscordMessage(msg);
    });

    const botCtx = { tournDB, saveTournDB, grantAcceptedUser: syncAcceptedUser, adminRole: BOT_ADMIN_ROLE, activateGuild, collectDiscordMessage, guildTicketContext, createGuildTicket };
    client.on("interactionCreate", async interaction => {
      try {
        if (interaction.isChatInputCommand()) {
          const cmd = client.commands.get(interaction.commandName);
          if (!cmd) return;
          await cmd.execute(interaction, client, botCtx);
        } else if (interaction.isMessageComponent() || interaction.isModalSubmit()) {
          const cid = interaction.customId || "";
          if (!cid.startsWith("ticket:")) return;
          const cmd = client.commands.get("ticket");
          if (!cmd) return;
          if (interaction.isModalSubmit()) await cmd.handleModal(interaction, client, botCtx);
          else await cmd.handleComponent(interaction, client, botCtx);
        }
      } catch (e) {
        console.error(`[TournelyBot] ❌ /${interaction.commandName || interaction.customId || "?"}:`, e.message);
        if (!interaction.replied && !interaction.deferred) {
          await interaction.reply({ content: "❌ Une erreur est survenue.", ephemeral: true }).catch(() => {});
        }
      }
    });

    await client.login(BOT_TOKEN);
    console.log("[TournelyBot] 🔑 Connexion Discord…");
  } catch (e) {
    console.error("[TournelyBot] ❌ Init:", e.message);
  }
}

// Démarrage non bloquant (le serveur web répond même si le bot échoue)
initTournelyBot().catch(e => console.error("[TournelyBot] ❌", e.message));
}
module.exports = {
  initTournely,
  get collectDiscordMessage() { return _collectDiscordMessage; },
};
