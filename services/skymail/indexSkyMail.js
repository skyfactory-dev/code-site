// ══════════════════════════════════════════════════════════════════════════
//  SKYMAIL — Webmail du site (service séparé, rien ne casse dans l'existant).
//  Frontend → API sécurisée → base JSON serveur. JAMAIS de fichier contenant
//  des emails/mots de passe servi au frontend : la base vit côté serveur
//  (services/skymail/mail-database.json) et n'est accessible que via les routes.
//  Mots de passe : hash scrypt + sel par boîte (jamais en clair).
//  Sessions : token Bearer en mémoire (pas de cookie → pas de CSRF exploitable).
//  Envoi externe : SMTP authentifié (GMAIL_PASS / MAIL_SMTP_*) si configuré, sinon
//  LIVRAISON DIRECTE MX (mx-delivery.js) — zéro clé, le client parle directement au
//  serveur du destinataire (exige un réseau avec SMTP sortant ouvert).
//  Réception entrante externe : serveur SMTP local (smtp-server.js) + MX du domaine.
// ══════════════════════════════════════════════════════════════════════════
"use strict";
const path = require("path");
const crypto = require("crypto");
const express = require("express");
try { require("dotenv").config(); } catch (e) { /* lecture directe ci-dessous */ }

const { startSmtpServer } = require("./smtp-server");
const { deliverViaMx, buildRawMessage } = require("./mx-delivery");
const mailkite = require("./mailkite");

const DATA_DIR = path.join(__dirname, "..", "..", "data");
const DB_PATH = path.join(DATA_DIR, "mail-database.json");
const PAGE_DIR = path.join(__dirname, "..", "..", "public", "skymail");
const DEFAULT_QUOTA = 100 * 1024 * 1024; // 100 Mo par boîte
const MAX_ATTACHMENT_TOTAL = 10 * 1024 * 1024; // 10 Mo max par message
const SESSION_TTL = 24 * 60 * 60 * 1000;
const ADMIN_ROLES = ["admin", "superadmin", "builder"];

// ── Helpers ──
// Ordre : variable du panel (process.env), puis .env.b2, puis .env.
// .env fait partie du dépôt : un `git reset` du panel le réécrit. .env.b2 n'est
// pas suivi par git, donc une valeur ajoutée à la main y survit aux déploiements
// (même usage que pour les clés B2).
function readEnvFile(key) {
  const fs = require("fs");
  for (const fichier of [".env.b2", ".env"]) {
    try {
      const s = fs.readFileSync(path.join(process.cwd(), fichier), "utf8");
      const m = s.match(new RegExp("^" + key + "=(.*)$", "m"));
      if (m && m[1].trim()) return m[1].trim();
    } catch (e) { /* fichier absent → suivant */ }
  }
  return "";
}
function env(key) {
  return process.env[key] !== undefined && process.env[key] !== "" ? process.env[key] : readEnvFile(key);
}
// Valeur d'une clé dans un fichier, sans passer par process.env.
function fileValue(key, fichier) {
  try {
    const s = require("fs").readFileSync(path.join(process.cwd(), fichier), "utf8");
    const m = s.match(new RegExp("^" + key + "=(.*)$", "m"));
    return m ? m[1].trim() : "";
  } catch (e) { return ""; }
}
// D'où vient la valeur réellement utilisée : panel, .env.b2, .env, ou rien.
// process.env contient aussi ce que le panel a injecté depuis .env : on compare
// donc avec les fichiers pour nommer la vraie origine.
function envSource(key) {
  const pv = process.env[key];
  const b2 = fileValue(key, ".env.b2"), dot = fileValue(key, ".env");
  if (pv !== undefined && pv !== "") {
    if (b2 && b2 === pv) return ".env.b2";
    if (dot && dot === pv) return ".env";
    return "panel";
  }
  if (b2) return ".env.b2";
  if (dot) return ".env";
  return "absent";
}
// Secret masqué dans les logs : début + longueur, jamais la valeur complète.
function masqueSecret(s) {
  const v = String(s || "");
  return v.slice(0, 12) + "…" + v.length + "c";
}
// Tous les secrets de signature acceptés, avec leur origine.
function mailkiteSecrets() {
  const secrets = [], sources = [];
  for (const cle of ["MAILKITE_WEBHOOK_SECRET", "MAILKITE_WEBHOOK_SECRET_ROUTE", "MAILKITE_WEBHOOK_SECRETS"]) {
    for (const v of String(env(cle) || "").split(",")) {
      const s = v.trim();
      if (s && !secrets.includes(s)) { secrets.push(s); sources.push(cle + "@" + envSource(cle)); }
    }
  }
  return { secrets, sources };
}
function uid() { return crypto.randomUUID(); }
function nowIso() { return new Date().toISOString(); }
function loadDb() {
  try { return JSON.parse(require("fs").readFileSync(DB_PATH, "utf8")); }
  catch (e) { return { version: 1, domain: env("MAIL_DOMAIN") || "script-project--interwineskydev.replit.app", mailboxes: [], messages: [], audit: [] }; }
}
const esc = (s) => String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

// ── Sanitisation HTML (anti-XSS) — liste blanche stricte, appliquée à la LECTURE ──
// Le contenu reçu reste brut en base ; la version servie au navigateur est assainie.
// Scripts, iframes, objets, formulaires, handlers d'événements et URL dangereuses
// (javascript:, data: non-image) sont supprimés.
const ALLOWED_TAGS = new Set(["p", "br", "b", "strong", "i", "em", "u", "s", "a", "ul", "ol", "li", "blockquote", "h1", "h2", "h3", "h4", "pre", "code", "hr", "table", "thead", "tbody", "tr", "td", "th", "div", "span", "img", "sup", "sub"]);
const ALLOWED_ATTRS = new Set(["href", "src", "alt", "title", "name", "target", "rel", "width", "height", "colspan", "rowspan", "align"]);
// Texte brut d'un HTML (repli quand un email n'a que du HTML).
function stripHtml(html) {
  return String(html || "")
    .replace(/<(script|style)[^>]*>[\s\S]*?<\/\1>/gi, " ")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/p>/gi, "\n\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">")
    .replace(/[ \t]+/g, " ").replace(/\n{3,}/g, "\n\n").trim();
}
function sanitizeHtml(html) {
  let s = String(html || "");
  if (!s) return "";
  s = s.replace(/<(script|style|iframe|object|embed|form|input|button|textarea|select|option|svg|math|template|link|meta|base|noscript)[^>]*>[\s\S]*?<\/\1>/gi, "");
  s = s.replace(/<\/(script|style|iframe|object|embed|form|input|button|textarea|select|option|svg|math|template|link|meta|base|noscript)>/gi, "");
  s = s.replace(/<!--[\s\S]*?-->/g, "");
  s = s.replace(/<(script|style)[^>]*>/gi, "");
  s = s.replace(/<(\/?)([a-zA-Z][a-zA-Z0-9]*)((?:\s+[a-zA-Z-]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+))?)*)\s*\/?>/g, (full, slash, tag, attrsRaw) => {
    const t = tag.toLowerCase();
    if (!ALLOWED_TAGS.has(t)) return "";
    const attrs = [];
    const attrRe = /([a-zA-Z-]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g;
    let m;
    while ((m = attrRe.exec(attrsRaw))) {
      const name = m[1].toLowerCase();
      const val = m[2] !== undefined ? m[2] : m[3] !== undefined ? m[3] : (m[4] !== undefined ? m[4] : "");
      if (!ALLOWED_ATTRS.has(name)) continue;
      if (name === "href" || name === "src") {
        const v = val.trim().toLowerCase();
        if (name === "src" && t === "img" && v.startsWith("data:image/")) { attrs.push(name + '="' + val + '"'); continue; }
        if (!/^(https?:|mailto:|#|\/)/.test(v)) continue;
      }
      if (name === "target" && val.toLowerCase() !== "_blank") continue;
      attrs.push(name + '="' + val.replace(/"/g, "&quot;") + '"');
    }
    return "<" + slash + t + (attrs.length ? " " + attrs.join(" ") : "") + (t === "a" && attrs.some((a) => a.startsWith('target="_blank"')) && !attrs.some((a) => a.startsWith('rel=')) ? ' rel="noopener"' : "") + ">";
  });
  return s;
}

// ── Mots de passe : scrypt + sel ──
function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString("hex");
  const hash = crypto.scryptSync(String(password), salt, 64).toString("hex");
  return { salt, hash };
}
function verifyPassword(password, salt, hash) {
  if (!salt || !hash) return false;
  try {
    const h = crypto.scryptSync(String(password), salt, 64).toString("hex");
    const a = Buffer.from(h, "hex"), b = Buffer.from(hash, "hex");
    return a.length === b.length && crypto.timingSafeEqual(a, b);
  } catch (e) { return false; }
}

// ── TOTP (RFC 6238) — HMAC-SHA1, 6 chiffres, période 30 s, secret base32 ──
const B32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
function base32Encode(buf) {
  let bits = 0, value = 0, out = "";
  for (const b of buf) {
    value = (value << 8) | b; bits += 8;
    while (bits >= 5) { out += B32[(value >>> (bits - 5)) & 31]; bits -= 5; }
  }
  if (bits > 0) out += B32[(value << (5 - bits)) & 31];
  return out;
}
function base32Decode(s) {
  const clean = String(s).toUpperCase().replace(/[^A-Z2-7]/g, "");
  let bits = 0, value = 0, out = [];
  for (const c of clean) {
    value = (value << 5) | B32.indexOf(c); bits += 5;
    if (bits >= 8) { out.push((value >>> (bits - 8)) & 255); bits -= 8; }
  }
  return Buffer.from(out);
}
function totp(secret, time = Date.now()) {
  const counter = Math.floor(time / 30000);
  const buf = Buffer.alloc(8);
  buf.writeBigUInt64BE(BigInt(counter));
  const h = crypto.createHmac("sha1", base32Decode(secret)).update(buf).digest();
  const off = h[h.length - 1] & 15;
  const code = ((h[off] & 127) << 24 | (h[off + 1] << 16) | (h[off + 2] << 8) | h[off + 3]) % 1000000;
  return String(code).padStart(6, "0");
}
function verifyTotp(secret, code) {
  const c = String(code || "").trim();
  if (!/^\d{6}$/.test(c)) return false;
  // Tolérance ±1 période (dérive d'horloge)
  for (const delta of [0, -1, 1]) {
    if (totp(secret, Date.now() + delta * 30000) === c) return true;
  }
  return false;
}
function newTotpSecret() { return base32Encode(crypto.randomBytes(20)); }
function sha256(s) { return crypto.createHash("sha256").update(String(s)).digest("hex"); }
function newRecoveryCodes(n) {
  // 8 codes alphanumériques 10 caractères — stockés HASHÉS, affichés une seule fois.
  const codes = [];
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  for (let i = 0; i < (n || 8); i++) {
    let c = "";
    for (let j = 0; j < 10; j++) c += chars[Math.floor(Math.random() * chars.length)];
    codes.push(c);
  }
  return codes;
}

// ── Session ──
function initSkyMail(app, deps) {
  const { getSession, mainDb, log } = deps || {};
  const mailDb = loadDb();
  // Restauration depuis le stockage cloud (Turso, clé "mail") : les données cloud
  // priment sur le fichier local au démarrage, puis chaque save() les re-synchronise.
  if (deps && deps.onMailDb && deps.onMailDb.loaded) deps.onMailDb.loaded(mailDb);
  if (!mailDb.domain) mailDb.domain = env("MAIL_DOMAIN") || "script-project--interwineskydev.replit.app";
  // Migration : si aucune boîte n'est admin, la boîte maîtresse (skycat@/skykat@) le devient.
  if (!mailDb.mailboxes.some((b) => b.isAdmin)) {
    const d = String(mailDb.domain || "").toLowerCase();
    const master = mailDb.mailboxes.find((b) => ["skycat@" + d, "skykat@" + d].includes(b.address.toLowerCase())) || mailDb.mailboxes[0] || null;
    if (master) { master.isAdmin = true; try { require("fs").writeFileSync(DB_PATH, JSON.stringify(mailDb, null, 2)); } catch (e) { /* réécrit au prochain save */ } }
  }
  function save() {
    try { require("fs").writeFileSync(DB_PATH, JSON.stringify(mailDb, null, 2)); } catch (e) { if (log) log("skymail:save", e.message); }
    if (deps && deps.onMailDb && deps.onMailDb.save) { try { deps.onMailDb.save(mailDb); } catch (e) { if (log) log("skymail:save:cloud", e.message); } }
  }
  // Boîtes admin déclarées par réglage : MAIL_ADMIN_ADDRESSES=adresse1,adresse2
  // (dans .env ou .env.b2). Idempotent : n'écrit que si un drapeau manque.
  // Appelé au démarrage, puis toutes les 60 s : la restauration Turso arrive après
  // l'init et remplace les boîtes, donc un seul passage au démarrage ne suffit pas.
  function ensureAdminFromEnv() {
    const liste = String(env("MAIL_ADMIN_ADDRESSES") || "").split(",").map((s) => s.trim().toLowerCase()).filter(Boolean);
    if (!liste.length) return;
    let change = false;
    const passees = [];
    for (const b of mailDb.mailboxes || []) {
      const a = String((b && b.address) || "").toLowerCase();
      if (liste.includes(a) && !b.isAdmin) { b.isAdmin = true; change = true; passees.push(a); }
    }
    if (change) {
      save();
      console.log("[SkyMail] admin : boite(s) passee(s) admin via MAIL_ADMIN_ADDRESSES — " + passees.join(", "));
      if (typeof log === "function") log("skymail:admin", "MAIL_ADMIN_ADDRESSES " + passees.join(", "));
    }
  }
  ensureAdminFromEnv();
  setInterval(ensureAdminFromEnv, 60 * 1000).unref?.();

  function audit(ev, detail) {
    mailDb.audit.push({ ts: nowIso(), event: ev, detail: detail || null });
    if (mailDb.audit.length > 2000) mailDb.audit = mailDb.audit.slice(-1500);
    save();
  }

  const sessions = new Map(); // token → { boxId, createdAt, ip, ua, lastActiveAt, expiresAt }
  const loginAttempts = new Map(); // ip → { n, ts }
  const loginFailures = new Map(); // boxId → { n, ts } (anti-bruteforce par compte)
  const sendThrottle = new Map(); // boxId → [timestamps] (max 60 envois/heure)
  const resetCodes = new Map(); // boxId → { code, expiresAt }

  // Anti-bruteforce par compte : 10 échecs → verrouillé 15 min.
  function boxLocked(boxId) {
    const rec = loginFailures.get(boxId);
    if (!rec) return false;
    if (Date.now() - rec.ts > 15 * 60 * 1000) { loginFailures.delete(boxId); return false; }
    return rec.n >= 10;
  }
  function registerLoginFailure(boxId) {
    const rec = loginFailures.get(boxId) || { n: 0, ts: Date.now() };
    rec.n++; rec.ts = Date.now();
    loginFailures.set(boxId, rec);
  }
  // Limitation d'envoi : 60 emails/heure par boîte.
  function canSend(boxId) {
    const now = Date.now();
    const list = (sendThrottle.get(boxId) || []).filter((t) => now - t < 60 * 60 * 1000);
    if (list.length >= 60) { sendThrottle.set(boxId, list); return false; }
    list.push(now);
    sendThrottle.set(boxId, list);
    return true;
  }

  // ── Premier démarrage : boîte skycat@<domaine> auto-créée (2FA désactivée) ──
  (function bootstrap() {
    if (mailDb.mailboxes.length) return;
    const address = "skycat@" + mailDb.domain;
    const pw = crypto.randomBytes(4).toString("hex");
    const { salt, hash } = hashPassword(pw);
    mailDb.mailboxes.push({
      id: uid(), address, displayName: "Skycat", passwordSalt: salt, passwordHash: hash,
      disabled: false, quotaBytes: DEFAULT_QUOTA, quotaUsed: 0, aliases: [],
      folders: [], twoFactor: { enabled: false, secret: null },
      isAdmin: true, // la boîte maîtresse peut administrer les autres boîtes
      createdAt: nowIso(), lastLoginAt: null,
    });
    save();
    console.log(`📧 SkyMail : boîte "${address}" créée — mot de passe initial : ${pw}`);
    console.log(`   (changez-le depuis Paramètres ou via l'admin — jamais stocké en clair)`);
  })();

  // ── Boîte principale de la plateforme : skyfactory@<domaine> ──
  // Compte spécial : accès uniquement depuis le portail super admin avec le code
  // dédié (route /api/mail/admin/superaccess). Le mot de passe est aléatoire et
  // inutilisé — personne ne peut se connecter normalement à cette boîte.
  (function ensureSkyfactoryBox() {
    const domain = String(mailDb.domain || "").toLowerCase();
    if (!domain) return;
    const address = "skyfactory@" + domain;
    if (mailDb.mailboxes.some((b) => b.address.toLowerCase() === address)) return;
    const pw = crypto.randomBytes(8).toString("hex");
    const { salt, hash } = hashPassword(pw);
    mailDb.mailboxes.push({
      id: uid(), address, displayName: "Skyfactory — Compte principal",
      passwordSalt: salt, passwordHash: hash, disabled: false,
      quotaBytes: DEFAULT_QUOTA, quotaUsed: 0, aliases: [], folders: [],
      twoFactor: { enabled: false, secret: null }, isAdmin: false,
      system: "skyfactory", createdAt: nowIso(), lastLoginAt: null,
    });
    save();
    console.log(`📧 Boîte principale SkyMail "${address}" prête (accès portail super admin, code dédié).`);
  })();

  function findBoxByAddress(a) {
    const addr = String(a || "").trim().toLowerCase();
    if (!addr) return null;
    return mailDb.mailboxes.find((b) => b.address.toLowerCase() === addr) ||
      mailDb.mailboxes.find((b) => (b.aliases || []).some((al) => String(al).toLowerCase() === addr)) || null;
  }
  function rateLimit(ip) {
    const rec = loginAttempts.get(ip);
    const now = Date.now();
    if (!rec || now - rec.ts > 15 * 60 * 1000) { loginAttempts.set(ip, { n: 1, ts: now }); return true; }
    rec.n++;
    return rec.n <= 10;
  }
  function currentBox(req) {
    const auth = req.headers.authorization || "";
    const token = auth.startsWith("Bearer ") ? auth.slice(7) : (req.query.token || null);
    if (!token) return null;
    const s = sessions.get(token);
    if (!s) return null;
    if (Date.now() > s.expiresAt) { sessions.delete(token); return null; }
    const box = mailDb.mailboxes.find((b) => b.id === s.boxId);
    if (!box || box.disabled) return null;
    s.lastActiveAt = Date.now();
    return box;
  }
  function currentToken(req) {
    const auth = req.headers.authorization || "";
    return auth.startsWith("Bearer ") ? auth.slice(7) : (req.query.token || null);
  }
  function boxSessions(boxId) {
    const out = [];
    for (const [token, s] of sessions) {
      if (s.boxId !== boxId) continue;
      out.push({ token, createdAt: s.createdAt, ip: s.ip || null, ua: s.ua || "", lastActiveAt: s.lastActiveAt || s.createdAt, expiresAt: s.expiresAt });
    }
    return out.sort((a, b) => (b.lastActiveAt || 0) - (a.lastActiveAt || 0));
  }
  function requireMailAuth(req, res, next) {
    const box = currentBox(req);
    if (!box) return res.status(401).json({ success: false, message: "Non authentifié" });
    req.mailBox = box;
    next();
  }
  function requireAdmin(req, res, next) {
    // 1) Boîte mail marquée administrateur (ex. skycat@) — session mail suffit.
    const mailBox = currentBox(req);
    if (mailBox && mailBox.isAdmin) { req.adminBox = mailBox; return next(); }
    // 2) Compte du site principal avec rôle admin — token du site.
    const sess = getSession && getSession(req);
    const u = sess && mainDb && mainDb.users ? mainDb.users.find((x) => String(x.id) === String(sess.userId)) : null;
    if (!u || !ADMIN_ROLES.includes(u.role)) return res.status(403).json({ success: false, message: "Accès administrateur requis" });
    req.adminUser = u;
    next();
  }
  function clientIp(req) {
    return (req.headers["x-forwarded-for"] || "").split(",")[0].trim() || req.socket.remoteAddress || "?";
  }
  function sizeOf(msg) {
    let n = Buffer.byteLength(msg.bodyText || "") + Buffer.byteLength(msg.bodyHtml || "");
    for (const a of msg.attachments || []) n += Number(a.size) || 0;
    return n;
  }
  function sanitizeBox(b) {
    return { id: b.id, address: b.address, displayName: b.displayName, disabled: b.disabled, quotaBytes: b.quotaBytes, quotaUsed: b.quotaUsed, aliases: b.aliases || [], folders: b.folders || [], twoFactorEnabled: !!(b.twoFactor && b.twoFactor.enabled), isAdmin: !!b.isAdmin, createdAt: b.createdAt, lastLoginAt: b.lastLoginAt };
  }
  function msgList(m) {
    return { id: m.id, owner: m.owner, folder: m.folder, read: m.read, starred: m.starred, from: m.from, to: m.to, cc: m.cc, bcc: m.bcc, subject: m.subject, date: m.date, snippet: String(m.bodyText || "").replace(/\s+/g, " ").slice(0, 160), attachments: (m.attachments || []).map((a) => ({ name: a.name, size: a.size, type: a.type })), inReplyTo: m.inReplyTo || null, threadId: m.threadId || null };
  }
  function fullMsg(m) { return { ...msgList(m), bodyText: m.bodyText || "", bodyHtml: sanitizeHtml(m.bodyHtml || ""), attachments: (m.attachments || []).map((a) => ({ name: a.name, size: a.size, type: a.type, data: a.data })) }; }
  function counts(box) {
    const owned = mailDb.messages.filter((m) => m.owner === box.address.toLowerCase());
    const c = { INBOX: 0, SENT: 0, DRAFT: 0, SPAM: 0, TRASH: 0, total: owned.length, unread: 0 };
    const custom = {};
    for (const m of owned) {
      if (m.folder === "INBOX") c.INBOX++;
      else if (m.folder === "SENT") c.SENT++;
      else if (m.folder === "DRAFT") c.DRAFT++;
      else if (m.folder === "SPAM") c.SPAM++;
      else if (m.folder === "TRASH") c.TRASH++;
      else custom[m.folder] = (custom[m.folder] || 0) + 1;
      if (m.folder !== "TRASH" && m.folder !== "SPAM" && !m.read) c.unread++;
    }
    c.starred = owned.filter((m) => m.starred && m.folder === "INBOX").length;
    c.custom = Object.keys(custom).map((k) => ({ name: k, count: custom[k] }));
    return c;
  }
  function addMessage(boxAddress, msg) {
    const box = mailDb.mailboxes.find((b) => b.address.toLowerCase() === boxAddress.toLowerCase());
    if (!box) return { ok: false, error: "boîte inconnue" };
    if (box.disabled) return { ok: false, error: "boîte désactivée" };
    const sz = sizeOf(msg);
    if (box.quotaUsed + sz > box.quotaBytes) return { ok: false, error: "Quota de la boîte dépassé" };
    mailDb.messages.push(msg);
    box.quotaUsed += sz;
    save();
    return { ok: true };
  }

  // ═══════════════ SERVEUR SMTP — RÉCEPTION MX (RFC 5321) ═══════════════
  // Reçoit les emails pour @<domaine> sur MAIL_SMTP_LISTEN_PORT (défaut 2525,
  // le port 25 requiert root + un enregistrement MX pointant vers ce serveur)
  // et les livre dans la boîte SkyMail correspondante (dossier INBOX).
  let smtpReceiveActive = false;
  let smtpReceivePort = parseInt(env("MAIL_SMTP_LISTEN_PORT") || "2525", 10);
  (async function startMx() {
    try {
      const srv = await startSmtpServer({
        port: smtpReceivePort,
        domain: mailDb.domain,
        log: (ev, d) => { if (log) log(ev, d); },
        deliver: Object.assign(
          (recipient, msg) => {
            const box = findBoxByAddress(recipient);
            if (!box || box.disabled) return { ok: false, error: "boîte inconnue ou désactivée" };
            const attachments = (msg.attachments || []).map((a) => ({ name: String(a.name || "fichier").slice(0, 120), type: a.type || "application/octet-stream", size: Number(a.size) || 0, data: String(a.data || "") }));
            const totalAtt = attachments.reduce((s, a) => s + a.size, 0);
            if (totalAtt > MAX_ATTACHMENT_TOTAL) return { ok: false, error: "Pièces jointes trop lourdes (10 Mo max.)" };
            const m = {
              id: uid(), owner: box.address.toLowerCase(), folder: "INBOX", read: false, starred: false,
              from: msg.from || { name: "", address: recipient }, to: msg.to || [], cc: msg.cc || [], bcc: [],
              subject: msg.subject || "", bodyText: msg.bodyText || "", bodyHtml: msg.bodyHtml || "",
              attachments, date: msg.date || nowIso(), inReplyTo: null, source: "smtp",
            };
            const r = addMessage(box.address.toLowerCase(), m);
            if (r.ok) audit("smtp_receive", recipient + " — " + (msg.subject || "(sans objet)") + (attachments.length ? " +" + attachments.length + " PJ" : ""));
            return r;
          },
          { validate: (addr) => { const b = findBoxByAddress(addr); return !!b && !b.disabled; } }
        ),
      });
      smtpReceiveActive = true;
      if (log) log("skymail:smtp", `Serveur SMTP (réception MX) actif sur le port ${smtpReceivePort} pour @${mailDb.domain}`);
    } catch (e) {
      if (log) log("skymail:smtp", "Serveur SMTP non démarré : " + e.message);
    }
  })();
  function moveMessage(box, msgId, folder) {
    const m = mailDb.messages.find((x) => x.id === msgId && x.owner === box.address.toLowerCase());
    if (!m) return { ok: false, error: "message introuvable" };
    m.folder = folder;
    save();
    return { ok: true, message: m };
  }

  // ═══════════════ RÉCEPTION MAILKITE — webhook (email.received) ═══════════════
  // Internet → MX mailkite → POST JSON signé → /api/mail/inbound → INBOX SkyMail.
  // Signature HMAC-SHA256 vérifiée sur le corps BRUT (mailkite.verifyWebhookSignature),
  // anti-doublon persisté par event.id (MailKite retente le MÊME payload), pièces
  // jointes : content base64 OU url signée (https://api.mailkite.dev uniquement).
  function visibleName(c) { return String((c && c.name) || "").trim().slice(0, 120); }
  function cleanFilename(name) {
    // Anti path-traversal : on ne garde que la partie de droite de tout séparateur.
    const base = String(name || "fichier").replace(/\\/g, "/").split("/").pop().replace(/\.\.+/g, "").replace(/^\s+|\s+$/g, "").slice(0, 120);
    return base || "fichier";
  }
  async function fetchAttachment(a) {
    // Format 1 : content base64 (domaine zerog-retention/encryption → inline).
    if (a && a.content) {
      const buf = Buffer.from(String(a.content), "base64");
      return { name: cleanFilename(a.filename), type: a.contentType || "application/octet-stream", size: buf.length, data: buf.toString("base64") };
    }
    // Format 2 : url signée (7 jours) — https + hôte api.mailkite.dev uniquement (anti-SSRF).
    if (a && a.url && /^https:\/\/api\.mailkite\.dev\//i.test(String(a.url))) {
      const r = await fetch(String(a.url), { signal: AbortSignal.timeout(20000) });
      if (!r.ok) return null;
      const buf = Buffer.from(await r.arrayBuffer());
      const cap = Number(a.size) || buf.length;
      return { name: cleanFilename(a.filename), type: a.contentType || "application/octet-stream", size: buf.length, data: buf.toString("base64"), declaredSize: cap };
    }
    return null;
  }
  async function deliverMailkiteEvent(event) {
    if (!event || event.type !== "email.received") return { delivered: false, reason: "type_non_traite" };
    const eventId = String((event && event.id) || "");
    // Récipients ciblés — on livre UNIQUEMENT aux boîtes locales existantes.
    const targets = (Array.isArray(event.to) ? event.to : []).map((t) => t && t.address).filter(Boolean);
    if (!targets.length) return { delivered: false, reason: "aucun_destinataire" };
    const boxes = [];
    for (const addr of targets) {
      const b = findBoxByAddress(addr);
      if (b && !b.disabled && !boxes.includes(b)) boxes.push(b);
    }
    if (!boxes.length) {
      audit("mailkite_receive", "aucune boîte locale pour : " + targets.join(", "));
      return { delivered: false, reason: "boîte_inconnue" };
    }
    // Pièces jointes (content base64 ou url signée) — cap total 10 Mo (règle existante).
    const attachments = [];
    let totalAtt = 0;
    for (const a of Array.isArray(event.attachments) ? event.attachments : []) {
      try {
        const att = await fetchAttachment(a);
        if (!att) continue;
        totalAtt += att.size;
        if (totalAtt > MAX_ATTACHMENT_TOTAL) { attachments.length = 0; audit("mailkite_attach_too_large", eventId + " — pièces jointes > 10 Mo"); break; }
        attachments.push(att);
      } catch (e) { /* pièce jointe non récupérable → ignorée */ }
    }
    const from = (event.from && event.from.address) ? { name: visibleName(event.from), address: String(event.from.address).slice(0, 320) } : null;
    const date = event.receivedAtIso || (event.receivedAt ? new Date(Number(event.receivedAt)).toISOString() : nowIso());
    let deliveredTo = 0;
    for (const box of boxes) {
      const m = {
        id: uid(), owner: box.address.toLowerCase(), folder: "INBOX", read: false, starred: false,
        from, to: (event.to || []).map((t) => ({ name: visibleName(t), address: String(t.address).slice(0, 320) })),
        cc: (Array.isArray(event.cc) ? event.cc : []).map((t) => ({ name: visibleName(t), address: String(t.address).slice(0, 320) })),
        bcc: [],
        subject: String(event.subject || "").slice(0, 500), bodyText: String(event.text || (event.html ? stripHtml(event.html) : "")), bodyHtml: String(event.html || ""),
        attachments, date, inReplyTo: event.inReplyTo ? String(event.inReplyTo).slice(0, 320) : null,
        threadId: event.threadId ? String(event.threadId).slice(0, 320) : null,
        messageId: event.messageId ? String(event.messageId).slice(0, 320) : (event.threadId ? String(event.threadId).slice(0, 320) : null),
        references: event.references ? String(event.references).slice(0, 1000) : null,
        auth: event.auth || null, mailkiteId: event.id || null, source: "mailkite",
      };
      const r = addMessage(box.address.toLowerCase(), m);
      if (r.ok) deliveredTo++;
    }
    if (deliveredTo) audit("mailkite_receive", eventId + " — « " + (event.subject || "(sans objet)") + " » de " + ((from && from.address) || "?") + " → " + deliveredTo + " boîte(s)" + (attachments.length ? " +" + attachments.length + " PJ" : ""));
    return { delivered: deliveredTo > 0, count: deliveredTo };
  }

  // Anti-doublon PERSISTÉ par event.id (survit aux redémarrages — les retries
  // MailKite renvoient le MÊME payload ; un même événement ne crée qu'un email).
  if (!Array.isArray(mailDb.mailkiteProcessedIds)) mailDb.mailkiteProcessedIds = [];

  // ── Journal de démarrage ──
  // Affiche une fois, au démarrage, ce que le serveur a réellement lu : nombre de
  // secrets, origine (panel / .env.b2 / .env) et empreinte masquée. Si MailKite
  // répond 401, ce bloc dit immédiatement quel secret est chargé.
  {
    const { secrets, sources } = mailkiteSecrets();
    const dire = (msg) => { console.log("[SkyMail] webhook : " + msg); if (typeof log === "function") log("skymail:webhook", msg); };
    const url = mailkite.WEBHOOK_PATH;
    if (!secrets.length) {
      dire(`AUCUN secret de signature (MAILKITE_WEBHOOK_SECRET vide, source ${envSource("MAILKITE_WEBHOOK_SECRET")}) → ${url} répondra 503, puis 401 pour tout envoi signé.`);
    } else {
      dire(`${secrets.length} secret(s) chargé(s) pour ${url} : ${secrets.map(masqueSecret).join(", ")} — source : ${sources.join(", ")}`);
    }
    const apres = ["MAILKITE_WEBHOOK_SECRET", "MAILKITE_WEBHOOK_SECRET_ROUTE", "MAILKITE_WEBHOOK_SECRETS"]
      .map((c) => c + "=" + envSource(c)).join(", ");
    dire(`Origine des variables : ${apres}`);
    dire(`MAILKITE_API_KEY=${envSource("MAILKITE_API_KEY")} · MAILKITE_DOMAIN=${env("MAILKITE_DOMAIN") || "(vide)"} → lecture automatique du secret après rotation : ${env("MAILKITE_API_KEY") ? "possible" : "impossible"}`);
  }

  app.post(mailkite.WEBHOOK_PATH, async (req, res) => {
    // Plusieurs secrets acceptés : le secret de l'endpoint, celui de la route et
    // celui du compte. MAILKITE_WEBHOOK_SECRETS accepte une liste séparée par des
    // virgules, pour corriger un secret sans casser l'autre.
    const { secrets } = mailkiteSecrets();
    if (!secrets.length) return res.status(503).json({ success: false, message: "Webhook MailKite non configuré (MAILKITE_WEBHOOK_SECRET vide)" });
    if (req.rawBodyTooLarge) return res.status(413).json({ success: false, message: "Payload trop volumineux" });
    const raw = req.rawBody || Buffer.alloc(0);
    if (!raw.length) return res.status(400).json({ success: false, message: "Corps vide" });
    // 1. Signature HMAC-SHA256 (timing-safe). Un retry (jusqu'à 27,5 h) et un
    //    replay manuel (des mois après) portent la signature d'origine : un `t`
    //    ancien est donc accepté, sinon MailKite reste « Unhealthy » à vie.
    //    L'anti-replay vient de l'identifiant d'événement (étape 3).
    const hdr = String(req.headers["x-mailkite-signature"] || "");
    let check = mailkite.verifyWebhookDetailed(hdr, raw, secrets);
    // Aucun secret configuré ne correspond ? Le secret a peut-être été rotationné
    // dans MailKite. On demande le secret actuel à l'API et on réessaie une fois.
    if (!check.ok) {
      const auto = await mailkite.currentWebhookSecret(env("MAILKITE_API_KEY"), env("MAILKITE_DOMAIN"));
      if (auto && !secrets.includes(auto)) {
        const re = mailkite.verifyWebhookDetailed(hdr, raw, [auto]);
        if (re.ok) {
          secrets.push(auto);
          console.log("[SkyMail] webhook : secret actuel récupéré par l'API MailKite (" + masqueSecret(auto) + ") — signature acceptée");
          check = re;
        }
      }
    }
    // Une ligne par appel reçu : horodatage signé, verdict, taille du corps.
    const trace = `appel ${new Date().toISOString()} · signature=${hdr ? "oui" : "non"} · ${raw.length} o · ${check.ok ? "OK" + (check.reason ? " (" + check.reason + ")" : "") : "REFUSÉ : " + check.reason} · ${secrets.length} secret(s) chargé(s)`;
    console.log("[SkyMail] webhook reçu : " + trace);
    if (typeof log === "function") log("skymail:webhook", trace);
    if (!check.ok) {
      audit("mailkite_bad_signature", "x-mailkite-signature refusée : " + check.reason);
      return res.status(401).json({ success: false, message: "Signature invalide : " + check.reason });
    }
    res.set("x-mailkite-ack", "ok"); // mode d'acquittement « ack » côté MailKite
    if (check.reason) audit("mailkite_retry", check.reason);
    // 2. JSON validé UNIQUEMENT après la signature.
    let event = null;
    try { event = JSON.parse(raw.toString("utf8")); } catch (e) { return res.status(400).json({ success: false, message: "JSON invalide" }); }
    if (!event || typeof event !== "object") return res.status(400).json({ success: false, message: "Payload invalide" });
    if (event.type !== "email.received") return res.status(200).send("ok"); // autres types (sent/bounced/…) : acquittés, ignorés
    // Le corps d'acquittement respecte les trois modes de MailKite.
    // 3. Anti-doublon par event.id — idempotence même après redémarrage.
    const eventId = String((event && event.id) || "");
    if (eventId) {
      if (mailDb.mailkiteProcessedIds.includes(eventId)) return res.status(200).send("ok"); // déjà traité
      mailDb.mailkiteProcessedIds.push(eventId);
      if (mailDb.mailkiteProcessedIds.length > 20000) mailDb.mailkiteProcessedIds = mailDb.mailkiteProcessedIds.slice(-15000);
    }
    // 4. Livraison INBOX (from/to/cc/subject/text/html/receivedAt/threadId/auth/PJ).
    try {
      const r = await deliverMailkiteEvent(event);
      save();
      if (r.delivered && deps && deps.notifyMail) { try { deps.notifyMail(); } catch (e) { /* non bloquant */ } }
      return res.status(200).send("ok");
    } catch (e) {
      audit("mailkite_delivery_error", String(e && e.message).slice(0, 300));
      return res.status(500).json({ success: false, message: "Erreur de livraison" });
    }
  });

  // ═══════════════ AUTH ═══════════════
  app.post("/api/mail/login", (req, res) => {
    const ip = clientIp(req);
    if (!rateLimit(ip)) return res.status(429).json({ success: false, message: "Trop de tentatives. Réessayez dans 15 minutes." });
    const { address, password, code } = req.body || {};
    const box = findBoxByAddress(address);
    if (box && boxLocked(box.id)) return res.status(429).json({ success: false, message: "Trop de tentatives. Compte verrouillé 15 minutes." });
    if (!box || !verifyPassword(password || "", box.passwordSalt, box.passwordHash)) {
      if (box) { registerLoginFailure(box.id); audit("login_fail", box.address); }
      return res.status(401).json({ success: false, message: "Identifiants incorrects" });
    }
    if (box.disabled) return res.status(403).json({ success: false, message: "Boîte désactivée" });
    if (box.twoFactor && box.twoFactor.enabled) {
      const totpOk = verifyTotp(box.twoFactor.secret, code);
      if (!totpOk) {
        // Repli : code de récupération à usage unique (si 2FA activée)
        const rc = (box.twoFactor.recoveryCodes || []).find((r) => !r.used && r.code === sha256(String(code || "").trim().toUpperCase()));
        if (rc) { rc.used = true; rc.usedAt = nowIso(); save(); audit("2fa_recovery_used", box.address); }
        else return res.status(401).json({ success: false, message: "Code 2FA invalide", twoFactor: true });
      }
    }
    loginFailures.delete(box.id);
    const token = uid();
    const sessIp = clientIp(req), sessUa = String(req.headers["user-agent"] || "").slice(0, 200);
    sessions.set(token, { boxId: box.id, createdAt: Date.now(), ip: sessIp, ua: sessUa, lastActiveAt: Date.now(), expiresAt: Date.now() + SESSION_TTL });
    box.lastLoginAt = nowIso();
    save();
    audit("login", box.address);
    res.json({ success: true, token, box: sanitizeBox(box) });
  });

  // ═══════════════ INSCRIPTION LIBRE ═══════════════
  // Création de boîte par l'utilisateur : captcha serveur à usage unique,
  // consentement explicite (case à cocher côté UI → acceptedTerms/acceptedPrivacy),
  // rate-limit 3 inscriptions/heure/IP, adresses réservées interdites.
  const RESERVED_MAIL_LOCALS = new Set([
    "skyfactory", "skykat", "skycat", "admin", "administrator", "abuse", "postmaster",
    "webmaster", "root", "support", "contact", "info", "noreply", "no-reply",
    "mailer", "hostmaster", "security", "billing", "payments", "system", "newsletter",
  ]);
  const regLimits = new Map(); // ip → { ok, fail, ts } (3 succès / 20 échecs par heure)
  app.post("/api/mail/register", (req, res) => {
    // Rate limit par IP : les SUCCÈS comptent (3/heure), les échecs aussi mais
    // avec une marge supérieure (20/heure) pour ne pas bloquer les vrais humains.
    const ip = clientIp(req);
    const now = Date.now();
    let rRec = regLimits.get(ip);
    if (!rRec || now - rRec.ts >= 60 * 60 * 1000) { rRec = { ok: 0, fail: 0, ts: now }; regLimits.set(ip, rRec); }
    const rejectLimit = () => res.status(429).json({ success: false, message: "Trop d'inscriptions depuis cette adresse. Réessayez plus tard." });
    const fail = () => { rRec.fail++; regLimits.set(ip, rRec); };
    const bail = (status, message) => { fail(); return res.status(status).json({ success: false, message }); };
    if (rRec.ok >= 3) return rejectLimit();
    if (rRec.fail >= 20) return rejectLimit();

    // Consentement explicite — exigence RGPD/CCPA : case à cocher dans le formulaire.
    const { local, displayName, password, confirmPassword, captchaNonce, captchaAnswer, acceptedTerms, acceptedPrivacy } = req.body || {};
    if (!acceptedTerms || !acceptedPrivacy)
      return bail(400, "Vous devez accepter les conditions d'utilisation et la politique de confidentialité.");
    // Captcha serveur (même mécanisme que l'inscription du site principal).
    if (!deps || !deps.checkCaptcha)
      return bail(503, "Vérification anti-robot indisponible.");
    if (!deps.checkCaptcha(captchaNonce, captchaAnswer))
      return bail(400, "Vérification anti-robot incorrecte ou expirée. Réessayez.");

    const domain = String(mailDb.domain || "").toLowerCase();
    const loc = String(local || "").trim().toLowerCase();
    if (!/^[a-z0-9][a-z0-9._-]{2,31}$/.test(loc))
      return bail(400, "Adresse invalide (3 à 32 caractères : lettres, chiffres, . _ -).");
    if (RESERVED_MAIL_LOCALS.has(loc))
      return bail(400, "Cette adresse est réservée.");
    const address = loc + "@" + domain;
    if (findBoxByAddress(address))
      return bail(409, "Cette adresse est déjà utilisée.");
    const pw = String(password || "");
    if (pw.length < 8) return bail(400, "Mot de passe trop court (8 caractères minimum).");
    if (!/[A-Z]/.test(pw) || !/[0-9]/.test(pw))
      return bail(400, "Le mot de passe doit contenir une majuscule et un chiffre.");
    if (String(confirmPassword || "") !== pw)
      return bail(400, "La confirmation ne correspond pas au mot de passe.");

    const name = String(displayName || "").trim().slice(0, 60) || loc;
    const { salt, hash } = hashPassword(pw);
    const box = {
      id: uid(), address, displayName: name, passwordSalt: salt, passwordHash: hash,
      disabled: false, quotaBytes: DEFAULT_QUOTA, quotaUsed: 0, aliases: [], folders: [],
      twoFactor: { enabled: false, secret: null }, isAdmin: false,
      createdAt: nowIso(), lastLoginAt: null,
    };
    mailDb.mailboxes.push(box);
    save();
    rRec.ok++; regLimits.set(ip, rRec);
    audit("register", address + " — inscription libre (captcha + consentement validés)");
    // Connexion automatique après inscription.
    const token = uid();
    sessions.set(token, { boxId: box.id, createdAt: now, ip, ua: String(req.headers["user-agent"] || "").slice(0, 200), lastActiveAt: now, expiresAt: now + SESSION_TTL });
    box.lastLoginAt = nowIso();
    res.json({ success: true, token, box: sanitizeBox(box) });
  });

  // ═══════════════ SUPER ADMIN — BOÎTE PRINCIPALE (skyfactory@) ═══════════════
  // Seul un compte du site avec le rôle superadmin/builder peut demander l'accès,
  // et le code dédié (par défaut 1515) est exigé : le contenu de la boîte
  // principale n'est jamais ouvert sans ce code (anti-fraude / confidentialité).
  const SUPER_BOX_CODE = String(env("SKYFACTORY_MAILBOX_CODE") || "1515").trim();
  const superAttempts = new Map(); // ip → { n, ts } (anti-bruteforce du code)
  app.post("/api/mail/admin/superaccess", (req, res) => {
    const sess = getSession && getSession(req);
    const u = sess && mainDb && mainDb.users ? mainDb.users.find((x) => String(x.id) === String(sess.userId)) : null;
    if (!u || !["superadmin", "builder"].includes(u.role))
      return res.status(403).json({ success: false, message: "Réservé au super administrateur." });
    const ip = clientIp(req);
    const now = Date.now();
    const sRec = superAttempts.get(ip);
    if (sRec && now - sRec.ts < 15 * 60 * 1000 && sRec.n >= 5)
      return res.status(429).json({ success: false, message: "Trop de tentatives. Réessayez dans 15 minutes." });
    const code = String((req.body || {}).code || "").trim();
    if (code !== SUPER_BOX_CODE) {
      if (!sRec || now - sRec.ts >= 15 * 60 * 1000) superAttempts.set(ip, { n: 1, ts: now });
      else { sRec.n++; superAttempts.set(ip, sRec); }
      audit("superaccess_fail", (u.name || u.email) + " — code refusé");
      return res.status(403).json({ success: false, message: "Code incorrect." });
    }
    const box = findBoxByAddress("skyfactory@" + String(mailDb.domain || "").toLowerCase());
    if (!box) return res.status(404).json({ success: false, message: "Boîte principale introuvable." });
    superAttempts.delete(ip);
    const token = uid();
    sessions.set(token, { boxId: box.id, createdAt: now, ip, ua: String(req.headers["user-agent"] || "").slice(0, 200), lastActiveAt: now, expiresAt: now + SESSION_TTL });
    box.lastLoginAt = nowIso();
    save();
    audit("superaccess", (u.name || u.email) + " → boîte " + box.address);
    res.json({ success: true, token, box: sanitizeBox(box) });
  });
  app.get("/api/mail/sessions", requireMailAuth, (req, res) => {
    const tok = currentToken(req);
    const list = boxSessions(req.mailBox.id).map((s) => ({ id: s.token.slice(0, 8), token: s.token, current: s.token === tok, createdAt: new Date(s.createdAt).toISOString(), ip: s.ip, ua: s.ua, lastActiveAt: new Date(s.lastActiveAt).toISOString() }));
    res.json({ success: true, sessions: list });
  });
  app.post("/api/mail/sessions/revoke", requireMailAuth, (req, res) => {
    const t = String((req.body || {}).token || "");
    if (!t) return res.status(400).json({ success: false, message: "token requis" });
    const s = sessions.get(t);
    if (!s || s.boxId !== req.mailBox.id) return res.status(404).json({ success: false, message: "Session introuvable" });
    sessions.delete(t);
    audit("session_revoke", req.mailBox.address);
    res.json({ success: true });
  });
  app.post("/api/mail/sessions/logout-all", requireMailAuth, (req, res) => {
    const tok = currentToken(req);
    let n = 0;
    for (const [t, s] of sessions) {
      if (s.boxId === req.mailBox.id && t !== tok) { sessions.delete(t); n++; }
    }
    audit("session_logout_all", req.mailBox.address + " (" + n + ")");
    res.json({ success: true, revoked: n });
  });
  app.post("/api/mail/logout", requireMailAuth, (req, res) => {
    const auth = req.headers.authorization || "";
    const token = auth.startsWith("Bearer ") ? auth.slice(7) : null;
    if (token) sessions.delete(token);
    res.json({ success: true });
  });
  app.get("/api/mail/me", requireMailAuth, async (req, res) => {
    const mkDomain = env("MAILKITE_DOMAIN") || mailDb.domain;
    const base = String(process.env.PUBLIC_BASE_URL || env("PUBLIC_BASE_URL") || "").replace(/\/+$/, "") || ("https://" + (req.headers.host || mailDb.domain));
    let dns = { state: "non_vérifié", detail: "vérification DNS indisponible" };
    try { dns = await mailkite.dnsStatus(mkDomain); } catch (e) { dns = { state: "non_vérifié", detail: e.message }; }
    res.json({
      success: true, box: sanitizeBox(req.mailBox), domain: mailDb.domain, counts: counts(req.mailBox),
      smtpConfigured: !!getSmtp(), smtpFrom: smtpFromUser() || null, smtpReceiveActive, smtpReceivePort, mxDelivery: true,
      mailkite: {
        provider: env("MAIL_PROVIDER") || "legacy",
        domain: mkDomain,
        sendConfigured: !!env("MAILKITE_API_KEY"),
        inboundConfigured: !!env("MAILKITE_WEBHOOK_SECRET"),
        webhookUrl: base + mailkite.WEBHOOK_PATH,
        apiBase: mailkite.API_BASE,
        dns,
      },
    });
  });

  // Mot de passe oublié : code à usage unique (affiché en console en dev, envoyé par
  // email si le transporter du site est disponible).
  app.post("/api/mail/forgot", (req, res) => {
    const { address } = req.body || {};
    const box = findBoxByAddress(address);
    if (!box) return res.json({ success: true, message: "Si la boîte existe, un code a été envoyé." });
    const code = String(Math.floor(100000 + Math.random() * 900000));
    resetCodes.set(box.id, { code, expiresAt: Date.now() + 10 * 60 * 1000 });
    console.log(`📧 SkyMail : code réinitialisation ${box.address} → ${code}`);
    if (deps && deps.sendMail) {
      deps.sendMail(box.address, "🔑 Réinitialisation de mot de passe — SkyMail", `<p>Votre code de réinitialisation : <b>${code}</b> (valable 10 min).</p>`).catch(() => {});
    }
    audit("forgot", box.address);
    res.json({ success: true, message: "Si la boîte existe, un code a été envoyé." });
  });
  app.post("/api/mail/reset", (req, res) => {
    const { address, code, newPassword } = req.body || {};
    const box = findBoxByAddress(address);
    const entry = box && resetCodes.get(box.id);
    if (!entry || entry.code !== String(code || "").trim() || Date.now() > entry.expiresAt)
      return res.status(400).json({ success: false, message: "Code invalide ou expiré" });
    if (!newPassword || String(newPassword).length < 6)
      return res.status(400).json({ success: false, message: "Mot de passe trop court (6 caractères min.)" });
    const { salt, hash } = hashPassword(newPassword);
    box.passwordSalt = salt; box.passwordHash = hash;
    resetCodes.delete(box.id);
    save();
    audit("password_reset", box.address);
    res.json({ success: true, message: "Mot de passe réinitialisé" });
  });

  // ═══════════════ MESSAGES ═══════════════
  app.get("/api/mail/messages", requireMailAuth, (req, res) => {
    const box = req.mailBox;
    let rows = mailDb.messages.filter((m) => m.owner === box.address.toLowerCase());
    const folder = String(req.query.folder || "INBOX");
    const q = String(req.query.q || "").toLowerCase();
    if (folder === "STARRED") rows = rows.filter((m) => m.starred && m.folder === "INBOX");
    else if (folder === "ALL") { /* tout */ }
    else rows = rows.filter((m) => m.folder === folder);
    if (q) rows = rows.filter((m) => (m.subject + " " + m.bodyText + " " + (m.from.address || "") + " " + (m.from.name || "")).toLowerCase().includes(q));
    rows = rows.slice().sort((a, b) => (b.date || "").localeCompare(a.date || ""));
    const page = Math.max(1, parseInt(req.query.page, 10) || 1);
    const per = 50;
    const slice = rows.slice((page - 1) * per, page * per);
    res.json({ success: true, messages: slice.map(msgList), page, total: rows.length, counts: counts(box) });
  });
  app.get("/api/mail/messages/:id", requireMailAuth, (req, res) => {
    const box = req.mailBox;
    const m = mailDb.messages.find((x) => x.id === req.params.id && x.owner === box.address.toLowerCase());
    if (!m) return res.status(404).json({ success: false, message: "Message introuvable" });
    if (!m.read) { m.read = true; save(); }
    res.json({ success: true, message: fullMsg(m) });
  });
  app.post("/api/mail/messages/:id/action", requireMailAuth, (req, res) => {
    const box = req.mailBox;
    const m = mailDb.messages.find((x) => x.id === req.params.id && x.owner === box.address.toLowerCase());
    if (!m) return res.status(404).json({ success: false, message: "Message introuvable" });
    const act = String((req.body || {}).action || "");
    if (act === "read") m.read = true;
    else if (act === "unread") m.read = false;
    else if (act === "star") m.starred = true;
    else if (act === "unstar") m.starred = false;
    else if (act === "trash") { m.folder = "TRASH"; m.read = true; }
    else if (act === "restore") { m.folder = m.folder === "SPAM" ? "SPAM" : "INBOX"; }
    else if (act === "spam") { m.folder = "SPAM"; m.read = true; }
    else if (act === "unspam") { m.folder = "INBOX"; }
    else if (act === "delete") {
      const idx = mailDb.messages.indexOf(m);
      mailDb.messages.splice(idx, 1);
      const box2 = mailDb.mailboxes.find((b) => b.id === box.id);
      if (box2) box2.quotaUsed = Math.max(0, (box2.quotaUsed || 0) - sizeOf(m));
      save();
      return res.json({ success: true, deleted: true });
    }
    else return res.status(400).json({ success: false, message: "Action inconnue" });
    save();
    res.json({ success: true });
  });
  app.post("/api/mail/bulk", requireMailAuth, (req, res) => {
    const box = req.mailBox;
    const { ids, action } = req.body || {};
    const list = Array.isArray(ids) ? ids : [];
    if (!list.length || !action) return res.status(400).json({ success: false, message: "ids et action requis" });
    const valid = new Set(["read", "unread", "star", "unstar", "trash", "spam", "unspam", "restore", "delete"]);
    if (!valid.has(action)) return res.status(400).json({ success: false, message: "Action inconnue" });
    let n = 0;
    for (const id of list) {
      const m = mailDb.messages.find((x) => x.id === id && x.owner === box.address.toLowerCase());
      if (!m) continue;
      if (action === "read") m.read = true;
      else if (action === "unread") m.read = false;
      else if (action === "star") m.starred = true;
      else if (action === "unstar") m.starred = false;
      else if (action === "trash") { m.folder = "TRASH"; m.read = true; }
      else if (action === "spam") { m.folder = "SPAM"; m.read = true; }
      else if (action === "unspam") m.folder = "INBOX";
      else if (action === "restore") m.folder = "INBOX";
      else if (action === "delete") {
        const idx = mailDb.messages.indexOf(m);
        mailDb.messages.splice(idx, 1);
        const b2 = mailDb.mailboxes.find((x) => x.id === box.id);
        if (b2) b2.quotaUsed = Math.max(0, (b2.quotaUsed || 0) - sizeOf(m));
      }
      n++;
    }
    save();
    audit("bulk_" + action, box.address + " (" + n + ")");
    res.json({ success: true, affected: n });
  });
  app.post("/api/mail/empty", requireMailAuth, (req, res) => {
    const box = req.mailBox;
    const folder = String((req.body || {}).folder || "TRASH");
    if (!["TRASH", "SPAM"].includes(folder)) return res.status(400).json({ success: false, message: "Dossier invalide" });
    const doomed = mailDb.messages.filter((m) => m.owner === box.address.toLowerCase() && m.folder === folder);
    let freed = 0;
    for (const m of doomed) {
      freed += sizeOf(m);
      const idx = mailDb.messages.indexOf(m);
      mailDb.messages.splice(idx, 1);
    }
    const box2 = mailDb.mailboxes.find((b) => b.id === box.id);
    if (box2) box2.quotaUsed = Math.max(0, (box2.quotaUsed || 0) - freed);
    save();
    audit("empty_" + folder.toLowerCase(), box.address + " (" + doomed.length + ")");
    res.json({ success: true, deleted: doomed.length });
  });

  // ═══════════════ ENVOI + BROUILLONS ═══════════════
  function parseRecipients(v) {
    const out = [];
    const arr = Array.isArray(v) ? v : String(v || "").split(/[;,]/);
    for (const raw of arr) {
      const s = String(raw || "").trim();
      if (!s) continue;
      const m = s.match(/^(.*?)<([^>]+)>$/);
      if (m) out.push({ name: m[1].trim().replace(/^"|"$/g, ""), address: m[2].trim() });
      else out.push({ name: "", address: s });
    }
    return out;
  }
  function validRecipients(list) { return list.filter((r) => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(r.address)); }

  app.post("/api/mail/drafts", requireMailAuth, (req, res) => {
    const box = req.mailBox;
    const b = req.body || {};
    const draftId = b.draftId || null;
    let draft = draftId ? mailDb.messages.find((x) => x.id === draftId && x.owner === box.address.toLowerCase() && x.folder === "DRAFT") : null;
    if (!draft) {
      draft = { id: uid(), owner: box.address.toLowerCase(), folder: "DRAFT", read: true, starred: false, from: { name: box.displayName, address: box.address }, to: parseRecipients(b.to), cc: parseRecipients(b.cc), bcc: parseRecipients(b.bcc), subject: String(b.subject || ""), bodyText: String(b.bodyText || ""), bodyHtml: String(b.bodyHtml || ""), attachments: [], date: nowIso(), inReplyTo: null };
      const r = addMessage(box.address.toLowerCase(), draft);
      if (!r.ok) return res.status(400).json({ success: false, message: r.error });
    } else {
      draft.to = parseRecipients(b.to); draft.cc = parseRecipients(b.cc); draft.bcc = parseRecipients(b.bcc);
      draft.subject = String(b.subject || ""); draft.bodyText = String(b.bodyText || ""); draft.bodyHtml = String(b.bodyHtml || "");
      draft.date = nowIso();
      save();
    }
    res.json({ success: true, draftId: draft.id });
  });
  app.delete("/api/mail/drafts/:id", requireMailAuth, (req, res) => {
    const box = req.mailBox;
    const m = mailDb.messages.find((x) => x.id === req.params.id && x.owner === box.address.toLowerCase() && x.folder === "DRAFT");
    if (!m) return res.status(404).json({ success: false, message: "Brouillon introuvable" });
    const idx = mailDb.messages.indexOf(m);
    mailDb.messages.splice(idx, 1);
    const box2 = mailDb.mailboxes.find((b) => b.id === box.id);
    if (box2) box2.quotaUsed = Math.max(0, (box2.quotaUsed || 0) - sizeOf(m));
    save();
    res.json({ success: true });
  });

  // SMTP sortant réel (nodemailer) — activé quand MAIL_SMTP_* est configuré,
  // sinon repli sur le Gmail du site (GMAIL_USER/GMAIL_PASS dans .env — mot de
  // passe d'application Gmail, 2 étapes). Gmail exige From = compte authentifié.
  let smtp = null;
  function getSmtp() {
    if (smtp) return smtp;
    const host = env("MAIL_SMTP_HOST");
    const nodemailer = require("nodemailer");
    if (host) {
      smtp = nodemailer.createTransport({
        host,
        port: parseInt(env("MAIL_SMTP_PORT") || "587", 10),
        secure: String(env("MAIL_SMTP_SECURE")) === "true",
        auth: { user: env("MAIL_SMTP_USER"), pass: env("MAIL_SMTP_PASS") },
      });
      return smtp;
    }
    const gUser = env("GMAIL_USER"), gPass = env("GMAIL_PASS");
    if (!gUser || !gPass) return null;
    smtp = nodemailer.createTransport({ host: "smtp.gmail.com", port: 465, secure: true, auth: { user: gUser, pass: gPass } });
    return smtp;
  }
  // Adresse d'expédition réelle (compte SMTP authentifié) — Gmail refuse un From
  // différent du compte : les envois externes partent du compte configuré.
  function smtpFromUser() {
    if (env("MAIL_SMTP_HOST")) return env("MAIL_SMTP_USER") || null;
    return env("GMAIL_USER") || null;
  }
  async function deliverInternal(recipientAddr, msg, senderBox) {
    const box = findBoxByAddress(recipientAddr);
    if (!box) return { ok: false, reason: "extern" };
    const copy = { ...JSON.parse(JSON.stringify(msg)), id: uid(), owner: box.address.toLowerCase(), folder: "INBOX", read: false, starred: false, date: nowIso() };
    copy.to = msg.to || []; copy.cc = msg.cc || []; copy.bcc = msg.bcc || [];
    const r = addMessage(box.address.toLowerCase(), copy);
    if (!r.ok) return { ok: false, reason: r.error };
    return { ok: true };
  }

  app.post("/api/mail/send", requireMailAuth, async (req, res) => {
    const box = req.mailBox;
    if (!canSend(box.id)) return res.status(429).json({ success: false, message: "Limite d'envoi atteinte (60/heure)" });
    const b = req.body || {};
    const to = validRecipients(parseRecipients(b.to));
    const cc = validRecipients(parseRecipients(b.cc));
    const bcc = validRecipients(parseRecipients(b.bcc));
    if (!to.length) return res.status(400).json({ success: false, message: "Au moins un destinataire (À) valide est requis" });
    const subject = String(b.subject || "").slice(0, 500);
    const bodyText = String(b.bodyText || "");
    const bodyHtml = String(b.bodyHtml || "");
    const attachments = Array.isArray(b.attachments) ? b.attachments.filter((a) => a && a.name && a.data) : [];
    const totalAtt = attachments.reduce((s, a) => s + (Number(a.size) || 0), 0);
    if (totalAtt > MAX_ATTACHMENT_TOTAL) return res.status(400).json({ success: false, message: "Pièces jointes trop lourdes (10 Mo max.)" });

    // Supprime le brouillon correspondant s'il existe
    if (b.draftId) {
      const d = mailDb.messages.find((x) => x.id === b.draftId && x.owner === box.address.toLowerCase() && x.folder === "DRAFT");
      if (d) { const idx = mailDb.messages.indexOf(d); mailDb.messages.splice(idx, 1); const b2 = mailDb.mailboxes.find((x) => x.id === box.id); if (b2) b2.quotaUsed = Math.max(0, (b2.quotaUsed || 0) - sizeOf(d)); }
    }

    const msg = { id: uid(), owner: box.address.toLowerCase(), folder: "SENT", read: true, starred: false, from: { name: box.displayName, address: box.address }, to, cc, bcc, subject, bodyText, bodyHtml, attachments: attachments.map((a) => ({ name: String(a.name).slice(0, 200), type: a.type || "application/octet-stream", size: Number(a.size) || 0, data: String(a.data) })), date: nowIso(), inReplyTo: b.inReplyTo || null };

    // 1. Livraison interne (boîtes locales) — fonctionne toujours
    const internal = [];
    for (const r of [...to, ...cc, ...bcc]) {
      const d = await deliverInternal(r.address, msg, box);
      if (d.ok) internal.push(r.address);
    }
    // 2. Destinataires externes → MailKite (prioritaire) → SMTP → MX (fallback)
    const allRecip = [...to, ...cc, ...bcc].map((r) => r.address);
    const external = allRecip.filter((a) => !findBoxByAddress(a));
    let extResult = null;
    if (external.length) {
      const mkKey = env("MAILKITE_API_KEY");
      if (mkKey && env("MAIL_PROVIDER") === "mailkite") {
        // Envoi via l'API MailKite (POST /v1/send, Bearer) — jamais depuis le navigateur.
        try {
          const payload = mailkite.buildSendPayload({
            boxAddress: box.address,
            to: to.map((r) => r.address), cc: cc.map((r) => r.address), bcc: bcc.map((r) => r.address),
            subject, bodyText, bodyHtml,
            attachments: attachments.map((a) => ({ name: a.name, type: a.type, data: String(a.data) })),
            inReplyTo: msg.inReplyTo || undefined,
          });
          const r = await mailkite.sendViaApi(payload, mkKey);
          extResult = r.ok ? { attempted: true, ok: true, mode: "mailkite", external, id: r.id } : { attempted: true, ok: false, mode: "mailkite", error: r.error, status: r.status, external };
          if (r.ok) audit("send_mailkite", box.address + " → " + external.join(", ") + " (" + (r.id || "") + ")");
        } catch (e) {
          extResult = { attempted: true, ok: false, mode: "mailkite", error: e.message, external };
        }
      } else {
      const t = getSmtp();
      if (!t) {
        // Aucune clé SMTP → livraison DIRECTE au serveur du destinataire (record MX),
        // le mécanisme standard de l'email : zéro clé, zéro config. Fonctionne depuis
        // un serveur dont le réseau laisse sortir le SMTP (port 25/465/587).
        try {
          const raw = buildRawMessage({
            from: { name: box.displayName, address: box.address },
            to: [...to, ...cc],
            subject, bodyText, bodyHtml,
            attachments: attachments.map((a) => ({ name: a.name, type: a.type, size: a.size, data: String(a.data) })),
          });
          await deliverViaMx({ from: box.address, to: external, raw });
          extResult = { attempted: true, ok: true, mode: "mx", external };
          audit("send_mx", box.address + " → " + external.join(", "));
        } catch (e) {
          extResult = { attempted: true, ok: false, mode: "mx", error: e.message, external };
        }
      } else {
        try {
          const fromAddr = smtpFromUser() || box.address;
          await t.sendMail({
            from: `"${box.displayName || box.address}" <${fromAddr}>`,
            to: to.map((r) => r.address).join(", "),
            cc: cc.map((r) => r.address).join(", "),
            bcc: bcc.map((r) => r.address).join(", "),
            subject, text: bodyText, html: bodyHtml || undefined,
            attachments: attachments.map((a) => ({ filename: a.name, content: Buffer.from(String(a.data), "base64") })),
          });
          extResult = { attempted: true, ok: true, mode: "smtp", external };
        } catch (e) {
          extResult = { attempted: true, ok: false, mode: "smtp", error: e.message, external };
        }
      }
      }
    }
    // 3. Copie dans Envoyés (avec statut externe)
    msg.metadata = { external: extResult };
    const r = addMessage(box.address.toLowerCase(), msg);
    if (!r.ok) return res.status(400).json({ success: false, message: r.error });
    audit("send", box.address + " → " + allRecip.join(", "));
    const ok = !external.length || (extResult && extResult.ok);
    res.json({ success: true, message: ok ? "Message envoyé" : "Envoyé en interne ; l'envoi externe a échoué", internal: internal.length, external: extResult, sentId: msg.id });
  });

  // ═══════════════ PARAMÈTRES + 2FA ═══════════════
  app.put("/api/mail/settings", requireMailAuth, (req, res) => {
    const box = req.mailBox;
    const b = req.body || {};
    if (typeof b.displayName === "string") box.displayName = String(b.displayName).slice(0, 80);
    if (typeof b.signature === "string") box.signature = String(b.signature).slice(0, 2000);
    save();
    res.json({ success: true, box: sanitizeBox(box) });
  });
  app.post("/api/mail/2fa/enable", requireMailAuth, (req, res) => {
    const box = req.mailBox;
    if (!box.twoFactor) box.twoFactor = { enabled: false, secret: null };
    if (!box.twoFactor.secret) box.twoFactor.secret = newTotpSecret();
    const label = encodeURIComponent(box.address);
    const issuer = encodeURIComponent("SkyMail");
    const otpauth = "otpauth://totp/" + label + "?secret=" + box.twoFactor.secret + "&issuer=" + issuer;
    res.json({ success: true, secret: box.twoFactor.secret, otpauth, qr: "https://api.qrserver.com/v1/create-qr-code/?size=200x200&data=" + encodeURIComponent(otpauth) });
  });
  app.post("/api/mail/2fa/confirm", requireMailAuth, (req, res) => {
    const box = req.mailBox;
    if (!box.twoFactor || !box.twoFactor.secret) return res.status(400).json({ success: false, message: "Activation 2FA requise d'abord" });
    if (!verifyTotp(box.twoFactor.secret, (req.body || {}).code)) return res.status(400).json({ success: false, message: "Code invalide" });
    box.twoFactor.enabled = true;
    const codes = newRecoveryCodes(8);
    box.twoFactor.recoveryCodes = codes.map((c) => ({ code: sha256(c), used: false, createdAt: nowIso() }));
    save();
    audit("2fa_enable", box.address);
    res.json({ success: true, message: "2FA activée", recoveryCodes: codes });
  });
  app.post("/api/mail/2fa/recovery", requireMailAuth, (req, res) => {
    const box = req.mailBox;
    if (!box.twoFactor || !box.twoFactor.secret || !box.twoFactor.enabled) return res.status(400).json({ success: false, message: "2FA non activée" });
    if (!verifyTotp(box.twoFactor.secret, (req.body || {}).code)) return res.status(400).json({ success: false, message: "Code invalide" });
    const codes = newRecoveryCodes(8);
    box.twoFactor.recoveryCodes = codes.map((c) => ({ code: sha256(c), used: false, createdAt: nowIso() }));
    save();
    audit("2fa_recovery_regenerate", box.address);
    res.json({ success: true, recoveryCodes: codes });
  });
  app.post("/api/mail/password", requireMailAuth, (req, res) => {
    const box = req.mailBox;
    const { current, next } = req.body || {};
    if (!verifyPassword(current || "", box.passwordSalt, box.passwordHash)) return res.status(401).json({ success: false, message: "Mot de passe actuel incorrect" });
    if (!next || String(next).length < 6) return res.status(400).json({ success: false, message: "Nouveau mot de passe trop court (6 caractères min.)" });
    const h = hashPassword(next);
    box.passwordSalt = h.salt; box.passwordHash = h.hash;
    const tok = currentToken(req);
    for (const [t, s] of sessions) if (s.boxId === box.id && t !== tok) sessions.delete(t);
    save();
    audit("password_change", box.address);
    res.json({ success: true, message: "Mot de passe modifié (autres sessions déconnectées)" });
  });
  app.post("/api/mail/2fa/disable", requireMailAuth, (req, res) => {
    const box = req.mailBox;
    if (!box.twoFactor || !box.twoFactor.enabled) return res.status(400).json({ success: false, message: "2FA non activée" });
    if (!verifyTotp(box.twoFactor.secret, (req.body || {}).code)) return res.status(400).json({ success: false, message: "Code invalide" });
    box.twoFactor.enabled = false; box.twoFactor.secret = null;
    save();
    audit("2fa_disable", box.address);
    res.json({ success: true, message: "2FA désactivée" });
  });

  // Dossiers personnalisés
  app.post("/api/mail/folders", requireMailAuth, (req, res) => {
    const box = req.mailBox;
    const name = String((req.body || {}).name || "").trim().slice(0, 40);
    if (!name || /^(INBOX|SENT|DRAFT|SPAM|TRASH)$/i.test(name)) return res.status(400).json({ success: false, message: "Nom invalide" });
    if ((box.folders || []).some((f) => f.name.toLowerCase() === name.toLowerCase())) return res.status(400).json({ success: false, message: "Dossier existant" });
    box.folders.push({ name });
    save();
    res.json({ success: true, folders: box.folders });
  });
  app.put("/api/mail/folders/:name", requireMailAuth, (req, res) => {
    const box = req.mailBox;
    const f = (box.folders || []).find((x) => x.name.toLowerCase() === String(req.params.name).toLowerCase());
    if (!f) return res.status(404).json({ success: false, message: "Dossier introuvable" });
    const nn = String((req.body || {}).name || "").trim().slice(0, 40);
    if (!nn) return res.status(400).json({ success: false, message: "Nom invalide" });
    for (const m of mailDb.messages) if (m.owner === box.address.toLowerCase() && m.folder === f.name) m.folder = nn;
    f.name = nn;
    save();
    res.json({ success: true, folders: box.folders });
  });
  app.delete("/api/mail/folders/:name", requireMailAuth, (req, res) => {
    const box = req.mailBox;
    const name = String(req.params.name);
    box.folders = (box.folders || []).filter((f) => f.name.toLowerCase() !== name.toLowerCase());
    for (const m of mailDb.messages) if (m.owner === box.address.toLowerCase() && m.folder === name) m.folder = "INBOX";
    save();
    res.json({ success: true, folders: box.folders });
  });

  // ═══════════════ ADMIN (rôle admin du site principal) ═══════════════
  app.get("/api/mail/admin/mailboxes", requireAdmin, (req, res) => {
    res.json({ success: true, mailboxes: mailDb.mailboxes.map(sanitizeBox), domain: mailDb.domain });
  });
  app.post("/api/mail/admin/mailboxes", requireAdmin, (req, res) => {
    const b = req.body || {};
    const local = String(b.address || "").trim().toLowerCase().replace(/^@/, "");
    if (!/^[a-z0-9._-]+@[a-z0-9.-]+\.[a-z]{2,}$/.test(local)) return res.status(400).json({ success: false, message: "Adresse invalide" });
    if (findBoxByAddress(local)) return res.status(400).json({ success: false, message: "Boîte existante" });
    let pw = b.password ? String(b.password) : null;
    let salt, hash;
    if (pw && pw.length < 6) return res.status(400).json({ success: false, message: "Mot de passe trop court (6 caractères min.)" });
    if (!pw) { pw = crypto.randomBytes(3).toString("hex"); }
    const h = hashPassword(pw); salt = h.salt; hash = h.hash;
    const box = { id: uid(), address: local, displayName: String(b.displayName || local.split("@")[0]).slice(0, 80), passwordSalt: salt, passwordHash: hash, disabled: !!b.disabled, quotaBytes: parseInt(b.quotaBytes, 10) || DEFAULT_QUOTA, quotaUsed: 0, aliases: Array.isArray(b.aliases) ? b.aliases : [], folders: [], twoFactor: { enabled: false, secret: null }, isAdmin: !!b.isAdmin, createdAt: nowIso(), lastLoginAt: null };
    mailDb.mailboxes.push(box);
    save();
    audit("admin_create_box", local);
    res.json({ success: true, box: sanitizeBox(box), generatedPassword: b.password ? undefined : pw });
  });
  app.put("/api/mail/admin/mailboxes/:id", requireAdmin, (req, res) => {
    const box = mailDb.mailboxes.find((x) => x.id === req.params.id);
    if (!box) return res.status(404).json({ success: false, message: "Boîte introuvable" });
    const b = req.body || {};
    if (typeof b.displayName === "string") box.displayName = String(b.displayName).slice(0, 80);
    if (typeof b.disabled === "boolean") box.disabled = b.disabled;
    if (b.quotaBytes) box.quotaBytes = parseInt(b.quotaBytes, 10) || box.quotaBytes;
    if (Array.isArray(b.aliases)) box.aliases = b.aliases.map((a) => String(a).toLowerCase());
    if (b.password) {
      if (String(b.password).length < 6) return res.status(400).json({ success: false, message: "Mot de passe trop court" });
      const h = hashPassword(b.password); box.passwordSalt = h.salt; box.passwordHash = h.hash;
    }
    save();
    audit("admin_update_box", box.address);
    res.json({ success: true, box: sanitizeBox(box) });
  });
  app.delete("/api/mail/admin/mailboxes/:id", requireAdmin, (req, res) => {
    const box = mailDb.mailboxes.find((x) => x.id === req.params.id);
    if (!box) return res.status(404).json({ success: false, message: "Boîte introuvable" });
    const idx = mailDb.mailboxes.indexOf(box);
    mailDb.mailboxes.splice(idx, 1);
    mailDb.messages = mailDb.messages.filter((m) => m.owner !== box.address.toLowerCase());
    for (const [k, s] of sessions) if (s.boxId === box.id) sessions.delete(k);
    save();
    audit("admin_delete_box", box.address);
    res.json({ success: true });
  });
  app.get("/api/mail/admin/stats", requireAdmin, (req, res) => {
    const boxes = mailDb.mailboxes.length;
    const messages = mailDb.messages.length;
    const storage = mailDb.mailboxes.reduce((s, b) => s + (b.quotaUsed || 0), 0);
    const byFolder = {};
    for (const m of mailDb.messages) byFolder[m.folder] = (byFolder[m.folder] || 0) + 1;
    res.json({ success: true, stats: { boxes, messages, storage, byFolder, domain: mailDb.domain } });
  });

  // ═══════════════ STATIQUE ═══════════════
  app.use("/mail", express.static(PAGE_DIR));
  app.get("/mail", (req, res) => res.sendFile(path.join(PAGE_DIR, "index.html")));
  app.get("/mail/", (req, res) => res.sendFile(path.join(PAGE_DIR, "index.html")));

  // ── Copie des emails de la plateforme dans la boîte principale (skyfactory@) ──
  // Les emails envoyés par le site (codes de vérification, notifications…) sont
  // stockés en dossier SENT de la boîte skyfactory@<domaine> : depuis le portail,
  // le bouton « Voir la boîte skyfactory » (code 1515) les retrouve directement.
  function storePlatformSent({ from, to, subject, html, bodyText }) {
    const box = mailDb.mailboxes.find((b) => b.address.toLowerCase() === "skyfactory@" + String(mailDb.domain || "").toLowerCase());
    if (!box) return false;
    const toArr = Array.isArray(to)
      ? to.map((a) => (typeof a === "string" ? { name: "", address: a } : a))
      : [{ name: "", address: to }];
    mailDb.messages.push({
      id: uid(),
      owner: box.address,
      folder: "SENT",
      read: true,
      starred: false,
      from: { name: "Skyfactory", address: from || box.address },
      to: toArr,
      cc: [],
      bcc: [],
      subject: subject || "",
      bodyText: bodyText != null ? String(bodyText) : stripHtml(html || ""),
      ...(html ? { bodyHtml: sanitizeHtml(html) } : {}),
      date: nowIso(),
      createdAt: nowIso(),
      status: "sent",
      platform: true,
    });
    if (mailDb.messages.length > 3000) mailDb.messages = mailDb.messages.slice(-2500);
    save();
    return true;
  }

  return { mailDb, save, counts, findBoxByAddress, storePlatformSent };
}

module.exports = { initSkyMail };
