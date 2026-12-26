// A small SMTP client on node:net and node:tls, so that the server can send its e-mails without any package.
// It speaks the part of SMTP that a submission server needs: EHLO, STARTTLS, AUTH PLAIN or LOGIN, MAIL FROM, RCPT TO, DATA.
// The message is multipart/alternative (text and html), UTF-8, quoted-printable.
//
// What it never does: log or return a password, an address or a server reply. An error carries only a short fixed text and, when
// the server refused something, the three-digit code and the step ("smtp rcpt 550"). That text ends up in mail_log, which the
// admin panel shows, so it must hold nothing private.
//
// The application (src/mail.js) knows only the mail relay: a signed JSON POST. createMailFetch() below stands in for that relay:
// it answers the POST by sending the message through SMTP and replies the way the relay does ({ok:true} or {ok:false,error}).
import net from "node:net";
import tls from "node:tls";
import { randomBytes } from "node:crypto";

// The address the application believes is its relay. Nothing is ever sent there: createMailFetch() catches it.
export const SMTP_RELAY_URL = "http://smtp-relay.invalid/send";
export const DEFAULT_TIMEOUT_MS = 30_000;
export const DEFAULT_MAX_BYTES = 2_000_000;

export class SmtpError extends Error {
  constructor(message, { code = 0, stage = "" } = {}) {
    super(message);
    this.name = "SmtpError";
    this.code = code;
    this.stage = stage;
  }
}

// Is it fine to talk to this server without encryption? Only a server on this very machine, or one the operator named with
// SMTP_ALLOW_PLAIN (an internal relay on a private network). Otherwise a man in the middle could strip STARTTLS from the
// server's answer and read the messages, which carry the participants' names and booking links.
const LOCAL_HOSTS = ["127.0.0.1", "::1", "[::1]", "localhost"];
export const mayUsePlain = (settings) => LOCAL_HOSTS.includes(settings.host) || settings.allowPlain === true;

// ---- addresses and headers -------------------------------------------------------------------------------------------------
// A plain address (no name, no comment, no list, ASCII only). Anything with a control character, a space, a quote, a comma or an
// angle bracket is refused, which is also what stops a second header from being smuggled in through "To".
const ADDRESS = /^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]{1,64}@[A-Za-z0-9](?:[A-Za-z0-9.-]{0,253}[A-Za-z0-9])?$/;
export const isAddress = (s) => typeof s === "string" && s.length <= 254 && ADDRESS.test(s) && !s.includes("..");

// Subject and display names: line breaks and other control characters become one space, so the text can never end its header.
const oneLine = (s) => String(s ?? "").replace(/[\u0000-\u001f\u007f\u2028\u2029]+/g, " ").trim();

// A header value that may hold non-ASCII text: plain when it is printable ASCII, else encoded words (RFC 2047, base64).
export function encodeWords(text) {
  const s = oneLine(text);
  if (/^[\x20-\x7e]*$/.test(s)) return s;
  const words = [];
  let chunk = "", bytes = 0;
  for (const ch of s) { // by code point, so a character is never cut in two
    const n = Buffer.byteLength(ch);
    if (bytes + n > 42) { words.push(chunk); chunk = ""; bytes = 0; }
    chunk += ch; bytes += n;
  }
  if (chunk) words.push(chunk);
  return words.map((w) => `=?UTF-8?B?${Buffer.from(w, "utf8").toString("base64")}?=`).join("\r\n ");
}

// "Name <a@b.c>" or "a@b.c" -> { address, header }. Throws SmtpError when it is neither.
export function parseFrom(text) {
  const s = String(text ?? "").trim();
  if (/[\r\n\0]/.test(s)) throw new SmtpError("smtp bad from address");
  const m = /^(.*?)\s*<([^<>]+)>$/.exec(s);
  const address = m ? m[2].trim() : s;
  if (!isAddress(address)) throw new SmtpError("smtp bad from address");
  const name = m ? oneLine(m[1]).replace(/^"(.*)"$/, "$1") : "";
  if (!name) return { address, header: address };
  const enc = encodeWords(name);
  const shown = enc.startsWith("=?") ? enc : `"${enc.replace(/["\\]/g, "\\$&")}"`;
  return { address, header: `${shown} <${address}>` };
}

// ---- the message -----------------------------------------------------------------------------------------------------------
// Quoted-printable of UTF-8 text, lines of at most 76 characters, CRLF line ends.
export function quotedPrintable(text) {
  const out = [];
  for (const line of String(text ?? "").replace(/\r\n?/g, "\n").split("\n")) {
    const bytes = Buffer.from(line, "utf8");
    let cur = "";
    const parts = [];
    for (let i = 0; i < bytes.length; i++) {
      const b = bytes[i];
      const last = i === bytes.length - 1;
      let enc;
      if (b === 0x20 || b === 0x09) enc = last ? "=" + b.toString(16).toUpperCase().padStart(2, "0") : String.fromCharCode(b); // a space at the end of a line would be lost
      else if (b >= 0x21 && b <= 0x7e && b !== 0x3d) enc = String.fromCharCode(b);
      else enc = "=" + b.toString(16).toUpperCase().padStart(2, "0");
      if (cur.length + enc.length > 75) { parts.push(cur + "="); cur = ""; }
      cur += enc;
    }
    parts.push(cur);
    out.push(...parts);
  }
  return out.join("\r\n");
}

// The whole message, with CRLF line ends and no dot-stuffing yet. Throws SmtpError("smtp bad address") for a "to" that is not one
// plain address.
export function buildMessage({ from, to, replyTo, subject, text, html }, { now = new Date(), boundary = "=_approdo_" + randomBytes(12).toString("hex"), messageId } = {}) {
  const sender = parseFrom(from);
  if (!isAddress(to)) throw new SmtpError("smtp bad address");
  if (replyTo && !isAddress(replyTo)) throw new SmtpError("smtp bad reply address");
  const id = messageId || `<${randomBytes(12).toString("hex")}@${sender.address.split("@")[1]}>`;
  const head = [
    `Date: ${now.toUTCString().replace("GMT", "+0000")}`,
    `From: ${sender.header}`,
    `To: ${to}`,
    ...(replyTo ? [`Reply-To: ${replyTo}`] : []),
    `Subject: ${encodeWords(subject)}`,
    `Message-ID: ${id}`,
    "MIME-Version: 1.0",
  ];
  const part = (type, body) => [`--${boundary}`, `Content-Type: ${type}; charset=utf-8`, "Content-Transfer-Encoding: quoted-printable", "", quotedPrintable(body), ""].join("\r\n");
  const hasHtml = typeof html === "string" && html !== "";
  const hasText = typeof text === "string" && text !== "";
  if (!hasText && !hasHtml) throw new SmtpError("smtp empty message");
  if (hasText && hasHtml) {
    head.push(`Content-Type: multipart/alternative; boundary="${boundary}"`);
    return head.join("\r\n") + "\r\n\r\n" + part("text/plain", text) + part("text/html", html) + `--${boundary}--\r\n`;
  }
  head.push(`Content-Type: ${hasHtml ? "text/html" : "text/plain"}; charset=utf-8`, "Content-Transfer-Encoding: quoted-printable");
  return head.join("\r\n") + "\r\n\r\n" + quotedPrintable(hasHtml ? html : text) + "\r\n";
}

// A line that starts with a dot gets a second one; the end of the data is a line with one dot.
export const dotStuff = (message) => message.replace(/(^|\r\n)\./g, "$1..") + (message.endsWith("\r\n") ? "" : "\r\n") + ".\r\n";

// ---- the connection --------------------------------------------------------------------------------------------------------
// Reads replies: lines "250-..." continue, "250 ..." ends. Everything fails with an SmtpError, never hangs: one timer covers the
// whole conversation.
class Conn {
  constructor(socket, fail) {
    this.socket = socket;
    this.buf = "";
    this.lines = [];
    this.pending = null;
    this.error = null;
    this.fail = fail;
    socket.setEncoding("utf8");
    socket.on("data", (d) => { this.buf += d; this.pump(); });
    socket.on("error", () => this.die(new SmtpError("smtp network")));
    socket.on("close", () => this.die(new SmtpError("smtp connection closed")));
  }
  die(err) {
    if (!this.error) this.error = this.fail && this.fail.error ? this.fail.error : err;
    if (this.pending) { const p = this.pending; this.pending = null; p.reject(this.error); }
  }
  pump() {
    let i;
    while ((i = this.buf.indexOf("\n")) >= 0) {
      this.lines.push(this.buf.slice(0, i).replace(/\r$/, ""));
      this.buf = this.buf.slice(i + 1);
    }
    if (this.buf.length > 20_000) this.die(new SmtpError("smtp reply too long"));
    const last = this.lines[this.lines.length - 1];
    if (this.pending && last !== undefined && /^\d{3}( |$)/.test(last)) {
      const lines = this.lines; this.lines = [];
      const p = this.pending; this.pending = null;
      p.resolve({ code: Number(lines[lines.length - 1].slice(0, 3)), lines: lines.map((l) => l.slice(4)) });
    }
  }
  reply() {
    if (this.error) return Promise.reject(this.error);
    return new Promise((resolve, reject) => { this.pending = { resolve, reject }; this.pump(); });
  }
  write(text) {
    if (this.error) return Promise.reject(this.error);
    return new Promise((resolve, reject) => this.socket.write(text, "utf8", (e) => (e ? reject(new SmtpError("smtp network")) : resolve())));
  }
}

// Sends one message. `settings`: { host, port, secure, user, pass, from }. `options`: timeoutMs, maxBytes, tls (extra options for
// node:tls, used by the tests), hello (the name for EHLO), now, boundary. Resolves with nothing; throws SmtpError.
export async function sendSmtp(settings, { to, subject, text, html }, options = {}) {
  const { timeoutMs = DEFAULT_TIMEOUT_MS, maxBytes = DEFAULT_MAX_BYTES } = options;
  const from = parseFrom(settings.from);
  // Everything that can be wrong with the message is found before the first byte goes out.
  const message = buildMessage({ from: settings.from, to, replyTo: settings.replyTo, subject, text, html }, { now: options.now, boundary: options.boundary });
  const data = dotStuff(message);
  if (Buffer.byteLength(data) > maxBytes) throw new SmtpError("smtp message too large");
  const hello = options.hello || from.address.split("@")[1];

  const fail = { error: null };
  let socket;
  let conn;
  const timer = setTimeout(() => { fail.error = new SmtpError("smtp timeout"); if (conn) conn.die(fail.error); if (socket) socket.destroy(); }, timeoutMs);
  const tlsOptions = { servername: net.isIP(settings.host) ? undefined : settings.host, ...(options.tls || {}) };
  try {
    socket = await new Promise((resolve, reject) => {
      const s = settings.secure
        ? tls.connect({ host: settings.host, port: settings.port, ...tlsOptions })
        : net.connect({ host: settings.host, port: settings.port });
      socket = s; // from now on the timer can destroy it, also while the connection or the handshake is still going on
      s.once(settings.secure ? "secureConnect" : "connect", () => { s.removeListener("error", onErr); resolve(s); });
      const onErr = () => reject(fail.error || new SmtpError("smtp network"));
      s.once("error", onErr);
      s.once("close", () => reject(fail.error || new SmtpError("smtp network")));
    });
    conn = new Conn(socket, fail);
    let encrypted = !!settings.secure;
    const expect = async (stage, ...codes) => {
      const r = await conn.reply();
      if (!codes.includes(r.code)) throw new SmtpError(`smtp ${stage} ${r.code}`, { code: r.code, stage });
      return r;
    };
    const command = async (stage, line, ...codes) => { await conn.write(line + "\r\n"); return expect(stage, ...codes); };

    await expect("greeting", 220);
    let ehlo = await command("ehlo", `EHLO ${hello}`, 250);
    const has = (word) => ehlo.lines.some((l) => l.toUpperCase().split(/\s+/)[0] === word);
    if (!encrypted && has("STARTTLS")) {
      await command("starttls", "STARTTLS", 220);
      socket.removeAllListeners("data"); socket.removeAllListeners("close"); socket.removeAllListeners("error");
      const secured = await new Promise((resolve, reject) => {
        const t = tls.connect({ socket, ...tlsOptions }, () => resolve(t));
        socket = t; // the timer destroys the handshake in progress, not the plain socket under it
        t.once("error", () => reject(fail.error || new SmtpError("smtp tls failed")));
        t.once("close", () => reject(fail.error || new SmtpError("smtp tls failed")));
      });
      socket = secured;
      conn = new Conn(socket, fail);
      encrypted = true;
      ehlo = await command("ehlo", `EHLO ${hello}`, 250);
    }
    if (settings.user) {
      // The password never crosses the network in the clear, except to a server on this very machine.
      if (!encrypted && !mayUsePlain({ host: settings.host })) throw new SmtpError("smtp refuses to send the password without encryption");
      const mechs = ehlo.lines.filter((l) => /^AUTH[ =]/i.test(l)).flatMap((l) => l.slice(5).toUpperCase().split(/\s+/));
      const b64 = (s) => Buffer.from(s, "utf8").toString("base64");
      if (mechs.includes("PLAIN") || mechs.length === 0) {
        await command("auth", `AUTH PLAIN ${b64(`\0${settings.user}\0${settings.pass ?? ""}`)}`, 235);
      } else if (mechs.includes("LOGIN")) {
        await command("auth", "AUTH LOGIN", 334);
        await command("auth", b64(settings.user), 334);
        await command("auth", b64(settings.pass ?? ""), 235);
      } else throw new SmtpError("smtp no usable login method");
    }
    if (!encrypted && !mayUsePlain(settings)) throw new SmtpError("smtp refuses to send without encryption");
    const size = ehlo.lines.map((l) => /^SIZE\s+(\d+)/i.exec(l)).find(Boolean);
    if (size && Number(size[1]) > 0 && Buffer.byteLength(data) > Number(size[1])) throw new SmtpError("smtp message too large");
    await command("mail", `MAIL FROM:<${from.address}>`, 250);
    await command("rcpt", `RCPT TO:<${to}>`, 250, 251);
    await command("data", "DATA", 354);
    await conn.write(data);
    await expect("end", 250);
    try { await conn.write("QUIT\r\n"); await conn.reply(); } catch { /* the message is accepted; the goodbye does not matter */ }
  } finally {
    clearTimeout(timer);
    if (socket) socket.destroy();
  }
}

// ---- the stand-in for the relay ----------------------------------------------------------------------------------------------
// Wraps a fetch function. A POST to SMTP_RELAY_URL carries the JSON that sendMail() builds ({ts, to, subject, text, html}); it is
// sent through SMTP and answered like the relay would: 200 {ok:true} or 200 {ok:false,error}. Any other URL goes to `inner`.
// The signature in the query string is not checked: the request never leaves this process.
export function createMailFetch(settings, inner, { send = sendSmtp, options = {} } = {}) {
  return async (url, init) => {
    if (!String(url).startsWith(SMTP_RELAY_URL)) return inner(url, init);
    let msg;
    try { msg = JSON.parse(String(init && init.body)); } catch { return Response.json({ ok: false, error: "bad request" }); }
    try {
      await send(settings, { to: msg.to, subject: msg.subject, text: msg.text, html: msg.html }, options);
      return Response.json({ ok: true });
    } catch (e) {
      return Response.json({ ok: false, error: e instanceof SmtpError ? e.message.slice(0, 100) : "smtp network" });
    }
  };
}
