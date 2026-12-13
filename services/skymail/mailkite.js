// ══════════════════════════════════════════════════════════════════════════
//  SKYMAIL ↔ MAILKITE — module d'intégration (doc officielle : mailkite.dev/docs)
//  • Réception : webhook `email.received` signé (x-mailkite-signature).
//    Signature = HMAC-SHA256(secret, t + "." + rawBody) en hexadécimal.
//    Le payload d'un retry est IDENTIQUE (même `t`, même signature) : un retry
//    arrive jusqu'à 27,5 h après, et un replay manuel des mois après. On accepte
//    donc un `t` ancien (la doc MailKite prévoit toleranceMs=0). L'anti-replay
//    est assuré par l'identifiant d'événement persisté, pas par l'horloge.
//  • Envoi : POST https://api.mailkite.dev/v1/send (Authorization: Bearer <key>).
//    Réponse 202 Accepted { id, status }. from doit être sur un domaine vérifié.
//  Aucune clé n'est exposée au frontend : tout passe par le backend SkyMail.
// ══════════════════════════════════════════════════════════════════════════
"use strict";
const crypto = require("crypto");
const dns = require("dns").promises;

const API_BASE = "https://api.mailkite.dev";
const SEND_PATH = "/v1/send";
const WEBHOOK_PATH = "/api/mail/inbound";
const REPLAY_WINDOW_MS = 5 * 60 * 1000; // fraîcheur « normale » : ±5 min (doc officielle)
const CLOCK_SKEW_MS = 5 * 60 * 1000;   // marge pour une horloge un peu en avance
// Âge maximal accepté pour un `t` ancien. Infinity = les retries et les replays
// MailKite passent (bornés par la rétention du compte). Surchargeable.
function maxAgeMs() {
  const v = Number(process.env.MAILKITE_WEBHOOK_MAX_AGE_MS);
  return Number.isFinite(v) && v >= 0 ? v : Infinity;
}

// ── Signature du webhook ──
// Header : `x-mailkite-signature: t=<ms>,v1=<hex>` — v1 = HMAC-SHA256(secret, t + "." + rawBody).
// rawBody doit être le corps BRUT reçu (octets exacts), jamais un objet ré-sérialisé.
function verifyWebhookSignature(header, rawBody, secret) {
  if (!header || !secret || !rawBody) return false;
  const parts = {};
  for (const p of String(header).split(",")) {
    const i = p.indexOf("=");
    if (i > 0) parts[p.slice(0, i).trim()] = p.slice(i + 1).trim();
  }
  const t = parts.t, v1 = parts.v1;
  if (!t || !/^\d+$/.test(t) || !v1) return false;
  const ts = Number(t);
  // Fenêtre anti-replay : ±5 minutes (doc officielle).
  if (Math.abs(Date.now() - ts) > REPLAY_WINDOW_MS) return false;
  const signed = Buffer.concat([Buffer.from(t + "."), Buffer.from(rawBody)]);
  const expected = crypto.createHmac("sha256", String(secret)).update(signed).digest("hex");
  const got = String(v1).toLowerCase();
  if (expected.length !== got.length) return false;
  try { return crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(got)); } catch (e) { return false; }
}

// Version détaillée : teste plusieurs secrets (secret de la route ET secret du compte)
// et renvoie la raison exacte d'un refus — utile quand le tableau de bord affiche
// « Unhealthy » sans dire pourquoi.
function verifyWebhookDetailed(header, rawBody, secrets) {
  const list = (Array.isArray(secrets) ? secrets : [secrets]).filter(Boolean).map(String);
  if (!header) return { ok: false, reason: "en-tête x-mailkite-signature absent" };
  if (!rawBody || !rawBody.length) return { ok: false, reason: "corps vide" };
  if (!list.length) return { ok: false, reason: "aucun secret configuré" };
  const parts = {};
  for (const p of String(header).split(",")) {
    const i = p.indexOf("=");
    if (i > 0) parts[p.slice(0, i).trim()] = p.slice(i + 1).trim();
  }
  const t = parts.t, v1 = parts.v1;
  if (!t || !/^\d+$/.test(t)) return { ok: false, reason: "horodatage t illisible" };
  if (!v1) return { ok: false, reason: "signature v1 absente" };
  // `t` = instant de SIGNATURE, figé pour un retry/replay : on refuse un `t`
  // dans le futur (horloge déréglée) mais on accepte un `t` ancien.
  const ecart = Date.now() - Number(t);
  const limite = maxAgeMs();
  if (ecart < -CLOCK_SKEW_MS) return { ok: false, reason: `horodatage dans le futur (${Math.round(-ecart / 1000)} s)` };
  if (ecart > limite) return { ok: false, reason: `horodatage trop ancien (${Math.round(ecart / 1000)} s)` };
  const signed = Buffer.concat([Buffer.from(t + "."), Buffer.from(rawBody)]);
  const got = String(v1).toLowerCase();
  for (const secret of list) {
    const expected = crypto.createHmac("sha256", secret).update(signed).digest("hex");
    if (expected.length === got.length) {
      try {
        if (crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(got))) {
          const age = ecart > REPLAY_WINDOW_MS ? `retry/replay de ${Math.round(ecart / 3600000)} h accepté` : "";
          return { ok: true, reason: age, ageMs: ecart };
        }
      } catch (e) { /* longueur différente → secret suivant */ }
    }
  }
  return { ok: false, reason: "signature différente : le secret ne correspond pas à celui de MailKite" };
}

// ── Secret courant de l'endpoint, lu par l'API MailKite ──
// Un secret rotationné (bouton « Rotate ») casse la vérification sans prévenir.
// Quand une signature ne correspond à aucun secret configuré, on demande à l'API
// le secret actuel de l'endpoint et on réessaie. Résultat gardé 10 minutes.
let secretEndpointCache = { at: 0, secret: "" };
async function currentWebhookSecret(apiKey, domaine) {
  if (!apiKey) return "";
  if (secretEndpointCache.secret && Date.now() - secretEndpointCache.at < 10 * 60 * 1000) return secretEndpointCache.secret;
  const entetes = { authorization: "Bearer " + String(apiKey) };
  try {
    const r = await fetch(API_BASE + "/api/domains", { headers: entetes, signal: AbortSignal.timeout(8000) });
    if (!r.ok) return "";
    const liste = await r.json();
    const d = (Array.isArray(liste) ? liste : []).find((x) => !domaine || x.domain === domaine) || (Array.isArray(liste) ? liste[0] : null);
    if (!d || !d.id) return "";
    const r2 = await fetch(API_BASE + "/api/domains/" + d.id + "/webhook/secret", { headers: entetes, signal: AbortSignal.timeout(8000) });
    if (!r2.ok) return "";
    const j = await r2.json();
    const s = (j && j.secret) || "";
    if (!s) return "";
    secretEndpointCache = { at: Date.now(), secret: s };
    return s;
  } catch (e) {
    return "";
  }
}

// Construit la signature (pour les tests locaux qui simulent MailKite).
function computeSignature(rawBody, secret, t) {
  const ts = t || Date.now();
  const signed = Buffer.concat([Buffer.from(String(ts) + "."), Buffer.from(rawBody)]);
  return { t: String(ts), v1: crypto.createHmac("sha256", String(secret)).update(signed).digest("hex") };
}

// ── Payload d'envoi (POST /v1/send) ──
// attachments : [{ name, type, data(base64) }] SkyMail → [{ filename, content(base64), contentType }].
function buildSendPayload({ boxAddress, to, cc, bcc, subject, bodyText, bodyHtml, attachments, inReplyTo, replyTo }) {
  const payload = { from: boxAddress, to };
  if (Array.isArray(cc) && cc.length) payload.cc = cc;
  if (Array.isArray(bcc) && bcc.length) payload.bcc = bcc;
  if (subject) payload.subject = String(subject);
  if (bodyText) payload.text = String(bodyText);
  if (bodyHtml) payload.html = String(bodyHtml);
  if (inReplyTo) payload.inReplyTo = String(inReplyTo); // fil de discussion (threadId)
  if (replyTo) payload.replyTo = String(replyTo);
  if (Array.isArray(attachments) && attachments.length) {
    payload.attachments = attachments.map((a) => ({
      filename: String((a && a.name) || "fichier").slice(0, 120),
      content: String((a && a.data) || ""),
      contentType: (a && a.type) || "application/octet-stream",
    }));
  }
  return payload;
}

// Appel d'envoi — jamais depuis le navigateur. Retourne { ok, status, id, error }.
async function sendViaApi(payload, apiKey) {
  if (!apiKey) return { ok: false, status: 503, error: "MAILKITE_API_KEY non configurée" };
  try {
    const res = await fetch(API_BASE + SEND_PATH, {
      method: "POST",
      headers: { Authorization: "Bearer " + apiKey, "Content-Type": "application/json" },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(20000),
    });
    const text = await res.text();
    let json = null;
    try { json = JSON.parse(text); } catch (e) { json = null; }
    if (res.ok) return { ok: true, status: res.status, id: (json && json.id) || null };
    return { ok: false, status: res.status, error: (json && (json.error || json.message)) || text.slice(0, 200), json: json && !res.ok ? json : undefined };
  } catch (e) {
    return { ok: false, status: 0, error: e.message };
  }
}

// ── Vérification DNS du domaine (état réel, jamais deviné) ──
// MX, SPF, DMARC : vérifiés par requêtes DNS réelles. DKIM : sélecteur inconnu →
// on sonde les sélecteurs courants et on n'accepte qu'un record `v=DKIM1` réel.
const DKIM_SELECTORS = ["mailkite", "default", "dkim", "k1", "s1", "selector1", "mailkite2024", "2025", "2024"];
let dnsCache = null, dnsCacheAt = 0;
async function dnsStatus(domain) {
  const d = String(domain || "").trim();
  if (dnsCache && dnsCache.domain === d && Date.now() - dnsCacheAt < 10 * 60 * 1000) return dnsCache.result;
  const result = { domain: d, mx: { state: "non_vérifié", detail: "" }, spf: { state: "non_vérifié", detail: "" }, dkim: { state: "non_vérifié", detail: "sélecteur inconnu" }, dmarc: { state: "non_vérifié", detail: "" }, checkedAt: new Date().toISOString() };
  try {
    const mx = await dns.resolveMx(d);
    result.mx = mx.length ? { state: "ok", detail: mx.slice().sort((a, b) => a.priority - b.priority).map((m) => m.priority + " " + m.exchange).join(", ") } : { state: "missing", detail: "aucun enregistrement MX" };
  } catch (e) { result.mx = { state: "missing", detail: e.code || e.message }; }
  try {
    const txts = (await dns.resolveTxt(d)).map((t) => t.join(""));
    const spf = txts.find((t) => /^v=spf1\b/.test(t));
    result.spf = spf ? { state: "ok", detail: spf } : { state: "missing", detail: "aucun enregistrement SPF (v=spf1)" };
  } catch (e) { result.spf = { state: "missing", detail: e.code || e.message }; }
  try {
    const txts = (await dns.resolveTxt("_dmarc." + d)).map((t) => t.join(""));
    const dmarc = txts.find((t) => /^v=DMARC1/.test(t));
    result.dmarc = dmarc ? { state: "ok", detail: dmarc } : { state: "missing", detail: "aucun enregistrement _dmarc (v=DMARC1)" };
  } catch (e) { result.dmarc = { state: "missing", detail: e.code || e.message }; }
  let found = false;
  for (const sel of DKIM_SELECTORS) {
    try {
      const txts = (await dns.resolveTxt(sel + "._domainkey." + d)).map((t) => t.join(""));
      const rec = txts.find((t) => /^v=DKIM1/i.test(t) || /^k=rsa/.test(t));
      if (rec) { result.dkim = { state: "ok", detail: sel + "._domainkey (" + rec.slice(0, 40) + "…)" }; found = true; break; }
    } catch (e) { /* sélecteur absent → suivant */ }
  }
  if (!found) result.dkim.state = "non_vérifié"; // jamais « ok » sans v=DKIM1 réel
  dnsCache = { domain: d, result };
  dnsCacheAt = Date.now();
  return result;
}

module.exports = { API_BASE, SEND_PATH, WEBHOOK_PATH, REPLAY_WINDOW_MS, maxAgeMs, verifyWebhookSignature, verifyWebhookDetailed, currentWebhookSecret, computeSignature, buildSendPayload, sendViaApi, dnsStatus };