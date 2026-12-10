// ══════════════════════════════════════════════════════════════════════════
//  SkyMail — serveur SMTP de RÉCEPTION (MX) — RFC 5321, zéro dépendance.
//  Écoute sur MAIL_SMTP_LISTEN_PORT (défaut 2525 — le port 25 requiert root et
//  un enregistrement MX pointant vers ce serveur ; en dev/Replit, port > 1024).
//  Chaque email reçu pour @<domaine> est livré dans la boîte SkyMail correspondante
//  via le callback `deliver(recipient, message)`. Aucun relais (RCPT étranger → 550).
// ══════════════════════════════════════════════════════════════════════════
"use strict";
const net = require("net");

const MAX_SIZE = 10 * 1024 * 1024; // 10 Mo par message
const MAX_LINE = 8192;

// "John Doe <john@x.fr>" → { name, address } ; "john@x.fr" → { name: "", address }
function parseAddress(raw) {
  const s = String(raw || "").trim();
  const m = s.match(/^(.*?)<([^>]+)>$/);
  if (m) return { name: m[1].trim().replace(/^"|"$/g, ""), address: m[2].trim() };
  return { name: "", address: s };
}
function parseAddressList(raw) {
  return String(raw || "").split(",").map((p) => parseAddress(p)).filter((a) => a.address);
}

// Sépare en-têtes / corps, retourne { headers: {clé: valeur}, body }
function splitHeaders(body) {
  const idx = body.indexOf("\r\n\r\n");
  const head = idx >= 0 ? body.slice(0, idx) : body;
  const rest = idx >= 0 ? body.slice(idx + 4) : "";
  const headers = {};
  let last = null;
  for (const line of head.split("\r\n")) {
    if (/^[ \t]/.test(line) && last) { headers[last] += " " + line.trim(); continue; }
    const c = line.indexOf(":");
    if (c > 0) { last = line.slice(0, c).trim().toLowerCase(); headers[last] = line.slice(c + 1).trim(); }
  }
  return { headers, body: rest };
}

function stripHtml(html) {
  return String(html || "")
    .replace(/<(script|style)[^>]*>[\s\S]*?<\/\1>/gi, " ")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/p>/gi, "\n\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">")
    .replace(/[ \t]+/g, " ").replace(/\n{3,}/g, "\n\n").trim();
}

// Décodage d'un corps MIME (base64 / quoted-printable / 7bit-8bit) → Buffer.
function decodeBody(cte, body) {
  const enc = String(cte || "").toLowerCase();
  if (enc === "base64") {
    try { return Buffer.from(body.replace(/\s+/g, ""), "base64"); } catch (e) { return Buffer.alloc(0); }
  }
  if (enc === "quoted-printable") {
    try {
      const s = body.replace(/=([0-9A-Fa-f]{2})/g, (m, h) => String.fromCharCode(parseInt(h, 16))).replace(/=\r?\n/g, "");
      return Buffer.from(s, "binary");
    } catch (e) { return Buffer.alloc(0); }
  }
  return Buffer.from(body, "binary"); // 7bit / 8bit
}
function parseHeaderBlock(head) {
  const h = {};
  let last = null;
  for (const line of String(head || "").split("\r\n")) {
    if (/^[ \t]/.test(line) && last) { h[last] += " " + line.trim(); continue; }
    const c = line.indexOf(":");
    if (c > 0) { last = line.slice(0, c).trim().toLowerCase(); h[last] = line.slice(c + 1).trim(); }
  }
  return h;
}
function filenameOf(part) {
  const cd = String(part.headers["content-disposition"] || "");
  const ct = String(part.headers["content-type"] || "");
  const m = (cd + " " + ct).match(/filename\*?=(?:UTF-8''|utf-8'')?"?([^";]+)"?/i) ||
            (cd + " " + ct).match(/name\*?=(?:UTF-8''|utf-8'')?"?([^";]+)"?/i);
  if (!m) return null;
  let name = decodeURIComponent(m[1].trim());
  try { name = Buffer.from(name, "binary").toString("utf8"); } catch (e) { /* latin1 déjà */ }
  name = name.replace(/[\\/\x00-\x1f]/g, "_").slice(-120);
  return name || null;
}
function typeOf(part) {
  const m = String(part.headers["content-type"] || "application/octet-stream").match(/^([^;]+)/i);
  const t = m ? m[1].trim().toLowerCase() : "application/octet-stream";
  return /^[a-z0-9.+-]+\/[a-z0-9.+-]+$/.test(t) ? t : "application/octet-stream";
}

// Parse MIME : retourne { parts: [{headers, body, type, filename, buffer}], … }
function parseMimeParts(body, boundary, out) {
  const delim = "--" + boundary;
  const chunks = String(body || "").split(delim);
  for (const chunk of chunks) {
    if (chunk === "--" || chunk.trim() === "" || chunk.startsWith("--")) continue;
    const idx = chunk.indexOf("\r\n\r\n");
    if (idx < 0) continue;
    const headers = parseHeaderBlock(chunk.slice(0, idx));
    const bodyPart = chunk.slice(idx + 4).replace(/\r\n$/, "");
    const type = typeOf({ headers });
    const sub = String(headers["content-type"] || "").match(/boundary\s*=\s*(?:"([^"]+)"|([^;\s]+))/i);
    if (type.startsWith("multipart/")) {
      if (sub) parseMimeParts(bodyPart, sub[1] || sub[2], out);
      continue;
    }
    out.push({ headers, type, body: bodyPart, buffer: decodeBody(headers["content-transfer-encoding"], bodyPart) });
  }
}

// Construit le message SkyMail depuis le corps SMTP brut (DATA) — MIME-aware :
// texte simple, HTML, pièces jointes (base64/QP), multipart mixte/alternative.
function parseMessage(raw) {
  const { headers, body } = splitHeaders(raw);
  const rootType = typeOf({ headers });
  const parts = [];
  const sub = String(headers["content-type"] || "").match(/boundary\s*=\s*(?:"([^"]+)"|([^;\s]+))/i);
  if (rootType.startsWith("multipart/") && sub) {
    parseMimeParts(body, sub[1] || sub[2], parts);
  } else {
    parts.push({ headers, type: rootType, body, buffer: decodeBody(headers["content-transfer-encoding"], body) });
  }
  let bodyText = "", bodyHtml = "";
  const attachments = [];
  for (const p of parts) {
    if (p.type === "text/plain" && !bodyText) bodyText = p.buffer.toString("utf8");
    else if (p.type === "text/html" && !bodyHtml) bodyHtml = p.buffer.toString("utf8");
    else {
      const fn = filenameOf(p);
      if (fn) attachments.push({ name: fn, type: p.type, size: p.buffer.length, data: p.buffer.toString("base64") });
      else if (!bodyText && p.buffer.length) bodyText = p.buffer.toString("utf8");
    }
  }
  return {
    from: parseAddress(headers.from || ""),
    to: parseAddressList(headers.to || ""),
    cc: parseAddressList(headers.cc || ""),
    subject: headers.subject || "",
    date: headers.date || new Date().toISOString(),
    bodyText: bodyText || (bodyHtml ? stripHtml(bodyHtml) : ""),
    bodyHtml,
    attachments,
  };
}

function startSmtpServer({ port, domain, deliver, log }) {
  const server = net.createServer((socket) => {
    socket.setEncoding("utf8");
    socket.setTimeout(120000);
    const remote = socket.remoteAddress;
    log("skymail:smtp:conn", remote || "?");

    let buffer = "";
    let state = "greeting"; // greeting | helo | mail | rcpt | data
    let fromAddr = null;
    let rcpts = [];
    let dataBuf = "";
    let size = 0;
    let dataMode = false;

    const send = (line) => { try { socket.write(line + "\r\n"); } catch (e) { /* socket fermé */ } };

    // ── Machine à états SMTP ──
    function handle(line) {
      const cmd = line.toUpperCase();

      if (dataMode) {
        if (line === ".") {
          dataMode = false;
          if (dataBuf.length > MAX_SIZE) { rcpts = []; send("552 Message too large"); return; }
          const msg = parseMessage(dataBuf);
          const ok = [];
          const fail = [];
          for (const r of rcpts) {
            try {
              const res = deliver(r, msg);
              if (res && res.ok) ok.push(r);
              else fail.push({ r, err: (res && res.error) || "échec livraison" });
            } catch (e) { fail.push({ r, err: e.message }); }
          }
          if (ok.length) {
            log("skymail:smtp:data", `Message « ${msg.subject} » de ${(msg.from && msg.from.address) || "?"} livré à ${ok.join(", ")}${fail.length ? " (échec: " + fail.map((f) => f.r + ":" + f.err).join(", ") + ")" : ""}`);
            send("250 OK: queued");
          } else {
            log("skymail:smtp:data", "Échec livraison: " + fail.map((f) => f.r + " (" + f.err + ")").join(", "));
            send("550 " + (fail[0] ? fail[0].err : "Delivery failed"));
          }
          rcpts = []; fromAddr = null;
          return;
        }
        // Dot-stuffing : une ligne commençant par ".." est stockée avec un seul "."
        const s = line.startsWith("..") ? line.slice(1) : line;
        dataBuf += s + "\r\n";
        size += Buffer.byteLength(s) + 2;
        if (size > MAX_SIZE) { dataMode = false; rcpts = []; dataBuf = ""; send("552 Message too large"); }
        return;
      }

      if (cmd.startsWith("EHLO")) {
        state = "helo";
        send("250-SkyMail ESMTP");
        send("250-SIZE " + MAX_SIZE);
        send("250 8BITMIME");
      } else if (cmd.startsWith("HELO")) {
        state = "helo";
        send("250 SkyMail");
      } else if (cmd === "QUIT") {
        send("221 Bye");
        socket.end();
      } else if (cmd === "NOOP") {
        send("250 OK");
      } else if (cmd === "RSET") {
        state = "helo"; fromAddr = null; rcpts = []; dataBuf = ""; size = 0;
        send("250 OK");
      } else if (cmd.startsWith("MAIL FROM")) {
        if (state === "greeting") { send("503 Send HELO/EHLO first"); return; }
        const m = line.match(/^MAIL\s+FROM:\s*<([^>]*)>\s*(.*)$/i);
        if (!m) { send("501 Syntax: MAIL FROM:<address>"); return; }
        if (/\bSIZE\s*=\s*(\d+)/i.test(m[2]) && parseInt(RegExp.$1, 10) > MAX_SIZE) { send("552 Message too large"); return; }
        fromAddr = m[1]; rcpts = [];
        state = "mail";
        send("250 OK");
      } else if (cmd.startsWith("RCPT TO")) {
        if (state !== "mail" && state !== "rcpt") { send("503 Bad sequence"); return; }
        const m = line.match(/^RCPT\s+TO:\s*<([^>]*)>/i);
        if (!m) { send("501 Syntax: RCPT TO:<address>"); return; }
        const addr = m[1].toLowerCase();
        const local = addr.endsWith("@" + domain.toLowerCase()) || addr === "postmaster@" + domain.toLowerCase();
        if (!local) { send("550 Relay not permitted"); return; }
        // Vérification d'existence de la boîte via le callback de validation (si fourni)
        if (deliver.validate && !deliver.validate(addr)) { send("550 No such user here"); return; }
        rcpts.push(addr);
        state = "rcpt";
        send("250 OK");
      } else if (cmd === "DATA") {
        if (state !== "rcpt" || !rcpts.length) { send("503 Need RCPT first"); return; }
        dataMode = true; dataBuf = ""; size = 0;
        send("354 End data with <CR><LF>.<CR><LF>");
      } else if (cmd === "VRFY" || cmd === "EXPN") {
        send("252 Cannot VRFY, but will accept message");
      } else {
        send("500 Command unrecognized");
      }
    }

    socket.on("data", (chunk) => {
      buffer += chunk;
      let nl;
      while ((nl = buffer.indexOf("\r\n")) >= 0) {
        const line = buffer.slice(0, nl);
        buffer = buffer.slice(nl + 2);
        if (line.length > MAX_LINE) { send("500 Line too long"); continue; }
        handle(line);
      }
    });
    socket.on("error", (e) => log("skymail:smtp:err", e.message));
    socket.on("timeout", () => { try { socket.end(); } catch (e) { /* déjà fermé */ } });
    socket.on("close", () => { if (dataMode) log("skymail:smtp:abort", "connexion fermée pendant DATA"); });

    send("220 " + (domain || "SkyMail") + " ESMTP SkyMail ready");
  });

  return new Promise((resolve, reject) => {
    server.once("error", (e) => { reject(e); });
    server.listen(port, "0.0.0.0", () => {
      server.removeListener("error", reject);
      resolve(server);
    });
  });
}

module.exports = { startSmtpServer, parseMessage, parseAddress, splitHeaders };
