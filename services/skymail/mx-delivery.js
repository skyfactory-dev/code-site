// ══════════════════════════════════════════════════════════════════════════
//  MX-DELIVERY — Envoi direct SANS CLÉ (le mécanisme standard de l'email).
//
//  Pourquoi ça existe : envoyer un email ne demande PAS de clé quand on parle
//  directement au serveur de messagerie du destinataire (record MX du domaine),
//  exactement comme le font tous les serveurs mail entre eux. Pas de clé API,
//  pas de mot de passe d'application : juste le protocole SMTP (RFC 5321/5322).
//
//  Ce module fait le client SMTP complet côté SkyMail :
//    - résolution DNS des MX du domaine destinataire (priorité croissante),
//    - sondage rapide des ports 25 / 465 / 587 (certains FAI bloquent 25,
//      Gmail accepte aussi 465 et 587 sur ses serveurs MX),
//    - session SMTP : EHLO → STARTTLS (si proposé) → MAIL FROM → RCPT TO →
//      DATA (dot-stuffing) → QUIT,
//    - construction d'un message RFC 5322 propre (headers encodés RFC 2047,
//      corps base64, multipart/alternative + pièces jointes).
//
//  Limite honnête : la livraison directe exige que le réseau PUISSE joindre
//  les ports SMTP sortants. Les FAI résidentiels et la plupart des hébergeurs
//  (Replit inclus) bloquent le port 25 sortant → sur ces réseaux, l'envoi
//  direct échoue proprement et il faut un relais authentifié (GMAIL_PASS /
//  MAIL_SMTP_*) ou un VPS avec le port 25 ouvert. La délivrabilité (SPF/DKIM/
//  réputation IP) dépend aussi du serveur expéditeur — rien de falsifié ici.
// ══════════════════════════════════════════════════════════════════════════
"use strict";
const net = require("net");
const tls = require("tls");
const dns = require("dns").promises;
const crypto = require("crypto");

const DEFAULT_PORTS = [25, 465, 587]; // 465 = TLS implicite, 587 = STARTTLS
const PROBE_TIMEOUT = 3500;            // sondage TCP rapide
const SESSION_TIMEOUT = 20000;         // timeout par étape de session
const MAX_MX_TRY = 3;                  // nb max de serveurs MX tentés

function ourHostname() {
  return process.env.HOSTNAME || "skypointy.local";
}

// ── Réponse SMTP multi-lignes ──
function readReply(sock, buf) {
  return new Promise((resolve, reject) => {
    let data = buf.data;
    const onData = (chunk) => {
      data += chunk.toString("utf8");
      // fin de réponse : ligne "NNN ..." (pas de tiret après le code)
      const m = data.match(/(?:^|\r?\n)(\d{3}) ([^\n]*)(?:\r?\n|$)/);
      if (m) {
        cleanup();
        resolve({ code: parseInt(m[1], 10), text: data.trim() });
      }
    };
    const onErr = (e) => { cleanup(); reject(e); };
    const onTimeout = () => { cleanup(); reject(new Error("timeout serveur SMTP")); };
    const cleanup = () => {
      sock.off("data", onData); sock.off("error", onErr); sock.off("timeout", onTimeout);
    };
    sock.on("data", onData);
    sock.on("error", onErr);
    sock.on("timeout", onTimeout);
  });
}

// ── Session SMTP complète vers un hôte/port ──
// secure=true → TLS dès la connexion (port 465) ; sinon EHLO puis STARTTLS si proposé.
function smtpDeliver(host, port, { from, to, raw }, secure) {
  return new Promise((resolve, reject) => {
    let sock;
    let settled = false;
    const fail = (e) => { if (!settled) { settled = true; try { sock && sock.destroy(); } catch (_) {} reject(e); } };
    const ok = (v) => { if (!settled) { settled = true; try { sock && sock.end(); } catch (_) {} resolve(v); } };

    const connectOpts = { host, port, timeout: SESSION_TIMEOUT };
    sock = secure
      ? tls.connect({ ...connectOpts, servername: host })
      : net.connect(connectOpts);

    sock.setTimeout(SESSION_TIMEOUT);
    sock.on("error", (e) => fail(new Error(e.code || e.message)));
    sock.on("timeout", () => fail(new Error("timeout connexion " + host + ":" + port)));

    const buf = { data: "" };
    const reply = () => readReply(sock, buf);
    const send = (line) => { buf.data = ""; sock.write(line + "\r\n"); return reply(); };

    sock.on("connect", async () => {
      try {
        let r = await reply();
        if (r.code !== 220) return fail(new Error("refusé (" + r.code + "): " + r.text.slice(0, 120)));
        r = await send("EHLO " + ourHostname());
        if (r.code !== 250) {
          // certains serveurs n'acceptent que HELO
          const h = await send("HELO " + ourHostname());
          if (h.code !== 250) return fail(new Error("EHLO refusé (" + r.code + ")"));
        }
        if (!secure && /STARTTLS/i.test(r.text)) {
          const st = await send("STARTTLS");
          if (st.code === 220) {
            await new Promise((res, rej) => {
              const t = tls.connect({ socket: sock, servername: host });
              t.once("secureConnect", () => { sock = t; t.setTimeout(SESSION_TIMEOUT); t.on("error", (e) => fail(new Error(e.code || e.message))); t.on("timeout", () => fail(new Error("timeout TLS " + host))); res(); });
              t.once("error", rej);
            });
            const eh = await send("EHLO " + ourHostname());
            if (eh.code !== 250) return fail(new Error("EHLO après STARTTLS refusé"));
          }
        }
        const mf = await send("MAIL FROM:<" + from + ">");
        if (mf.code !== 250) return fail(new Error("MAIL FROM refusé (" + mf.code + "): " + mf.text.slice(0, 120)));
        for (const rcpt of to) {
          const rp = await send("RCPT TO:<" + rcpt + ">");
          if (rp.code !== 250 && rp.code !== 251) return fail(new Error("RCPT refusé pour " + rcpt + " (" + rp.code + "): " + rp.text.slice(0, 120)));
        }
        const dt = await send("DATA");
        if (dt.code !== 354) return fail(new Error("DATA refusé (" + dt.code + ")"));
        // dot-stuffing : toute ligne commençant par "." est doublée
        const stuffed = raw.replace(/\r\n\./g, "\r\n..").replace(/^\./m, "..");
        sock.write(stuffed + "\r\n.\r\n");
        const done = await reply();
        if (done.code !== 250) return fail(new Error("message refusé (" + done.code + "): " + done.text.slice(0, 150)));
        try { await send("QUIT"); } catch (_) {}
        ok({ host, port, code: done.code });
      } catch (e) { fail(e); }
    });
  });
}

// ── Sondage rapide des ports SMTP d'un hôte (en parallèle) ──
function findOpenPort(host, ports) {
  return new Promise((resolve) => {
    let remaining = ports.length;
    let winner = null;
    for (const port of ports) {
      const s = net.connect({ host, port, timeout: PROBE_TIMEOUT });
      const done = (ok) => {
        s.destroy();
        if (ok && !winner) winner = port;
        if (--remaining === 0) resolve(winner);
      };
      s.on("connect", () => done(true));
      s.on("timeout", () => done(false));
      s.on("error", () => done(false));
    }
  });
}

// ── Résolution MX (priorité croissante) ──
async function resolveMx(domain) {
  const recs = await dns.resolveMx(domain);
  return recs.sort((a, b) => a.priority - b.priority).map((r) => r.exchange);
}

// ── Livraison directe : MX du domaine → ports SMTP ──
// opts : { from, to:[...], raw, hosts?, ports? } (hosts/ports = surcharge de test)
async function deliverViaMx({ from, to, raw, hosts, ports }) {
  const domain = String(to[0] || "").split("@")[1] || "";
  const list = hosts || (domain ? await resolveMx(domain) : []);
  const portList = ports || DEFAULT_PORTS;
  if (!list.length) throw new Error("aucun serveur mail (MX) pour " + domain);
  let lastErr = null;
  for (const host of list.slice(0, MAX_MX_TRY)) {
    const port = await findOpenPort(host, portList);
    if (!port) { lastErr = new Error("port SMTP sortant fermé (25/465/587) sur " + host); continue; }
    try {
      return await smtpDeliver(host, port, { from, to, raw }, port === 465);
    } catch (e) { lastErr = e; }
  }
  throw lastErr || new Error("livraison directe impossible");
}

// ══════════════════════════════════════════════════════════════════════════
//  Construction du message RFC 5322 (headers ASCII, corps base64)
// ══════════════════════════════════════════════════════════════════════════
function encHeader(s) {
  const str = String(s == null ? "" : s).replace(/[\r\n]+/g, " ").trim();
  return /[^\x20-\x7E]/.test(str)
    ? "=?UTF-8?B?" + Buffer.from(str, "utf8").toString("base64") + "?="
    : str;
}
function fmtAddr(a) {
  const addr = String((a && a.address) || a || "");
  if (!addr) return "";
  const name = a && a.name && a.name !== addr ? encHeader(a.name) : "";
  return name ? name + " <" + addr + ">" : addr;
}
function b64Part(s) {
  return Buffer.from(String(s == null ? "" : s), "utf8").toString("base64").replace(/(.{76})/g, "$1\r\n").replace(/\r\n$/, "");
}
function boundary(prefix) { return "----=_SkyMail_" + prefix + "_" + crypto.randomBytes(8).toString("hex"); }

// msg : { from:{name,address}, to:[...], cc:[...], subject, bodyText, bodyHtml, attachments:[{name,type,size,data(base64)}] }
function buildRawMessage(msg) {
  const b1 = boundary("ALT");
  const hasHtml = !!msg.bodyHtml;
  const parts = [];
  parts.push("--" + b1 + "\r\nContent-Type: text/plain; charset=utf-8\r\nContent-Transfer-Encoding: base64\r\n\r\n" + b64Part(msg.bodyText || ""));
  if (hasHtml) {
    parts.push("--" + b1 + "\r\nContent-Type: text/html; charset=utf-8\r\nContent-Transfer-Encoding: base64\r\n\r\n" + b64Part(msg.bodyHtml));
  }
  parts.push("--" + b1 + "--");

  const atts = Array.isArray(msg.attachments) ? msg.attachments : [];
  const b0 = boundary("MIX");
  let body = "";
  if (atts.length) {
    const alt = "--" + b1 + "\r\nContent-Type: text/plain; charset=utf-8\r\nContent-Transfer-Encoding: base64\r\n\r\n" + b64Part(msg.bodyText || "") + (hasHtml ? "\r\n--" + b1 + "\r\nContent-Type: text/html; charset=utf-8\r\nContent-Transfer-Encoding: base64\r\n\r\n" + b64Part(msg.bodyHtml) : "") + "\r\n--" + b1 + "--";
    const segs = ["--" + b0 + "\r\nContent-Type: multipart/alternative; boundary=\"" + b1 + "\"\r\n\r\n" + alt];
    for (const a of atts) {
      const fname = encHeader(a.name);
      const ctype = /^[\w.-]+\/[\w.+-]+$/.test(String(a.type || "")) ? a.type : "application/octet-stream";
      segs.push("--" + b0 + "\r\nContent-Type: " + ctype + "; name=\"" + fname + "\"\r\nContent-Disposition: attachment; filename=\"" + fname + "\"\r\nContent-Transfer-Encoding: base64\r\n\r\n" + String(a.data || "").replace(/(.{76})/g, "$1\r\n").replace(/\r\n$/, ""));
    }
    segs.push("--" + b0 + "--");
    body = segs.join("\r\n");
  } else {
    body = parts.join("\r\n");
  }

  const toH = (msg.to || []).map(fmtAddr).join(", ");
  const ccH = (msg.cc || []).map(fmtAddr).join(", ");
  const h = [
    "From: " + fmtAddr(msg.from || msg.fromAddr),
    "To: " + toH,
  ];
  if (ccH) h.push("Cc: " + ccH);
  // ⚠️ jamais de header Bcc : les destinataires cachés reçoivent le message sans le voir
  h.push("Subject: " + encHeader(msg.subject || ""));
  h.push("Date: " + new Date().toUTCString());
  h.push("Message-ID: <" + crypto.randomUUID() + "@" + (String((msg.from && msg.from.address) || "").split("@")[1] || "skymail.local") + ">");
  h.push("MIME-Version: 1.0");
  h.push("Content-Type: " + (atts.length ? "multipart/mixed; boundary=\"" + b0 + "\"" : "multipart/alternative; boundary=\"" + b1 + "\""));
  h.push("X-Mailer: SkyMail (livraison directe MX)");
  h.push("Auto-Submitted: no");
  return h.join("\r\n") + "\r\n\r\n" + body;
}

module.exports = { smtpDeliver, deliverViaMx, findOpenPort, resolveMx, buildRawMessage, DEFAULT_PORTS };
