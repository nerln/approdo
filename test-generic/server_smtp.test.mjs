// The SMTP client of server/smtp.mjs against a fake SMTP server that lives inside the test and listens on 127.0.0.1 only.
import test from "node:test";
import assert from "node:assert/strict";
import net from "node:net";
import tls from "node:tls";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { sendSmtp, mayUsePlain, SmtpError, buildMessage, dotStuff, quotedPrintable, encodeWords, createMailFetch, SMTP_RELAY_URL } from "../server/smtp.mjs";
import { loadConfig, ConfigError } from "../server/config.mjs";
import { scratch, configFor, start, get } from "./server_helpers.mjs";

const FROM = "Lab Studies <studies@lab.example.org>";
const PASS = "s3cret-pass-word-xyz";

// A fake server. `opts`: refuse (a recipient that gets 550), silent (never answers the greeting), auth ("plain"|"login"|"none"),
// starttls (TLS context), secure (TLS from the start). `transcript` collects what the client sent, DATA included.
async function fakeSmtp(t, opts = {}) {
  const transcript = [];
  let data = null;
  const onSocket = (sock) => {
    let buf = "", inData = false, dataBuf = "", step = null, cur = sock;
    const send = (s) => cur.write(s + "\r\n");
    if (opts.silent) return;
    if (opts.mute) { sock.on("error", () => {}); sock.resume(); return; } // accepts the connection and says nothing at all (it does not even start a TLS handshake)
    send("220 fake ESMTP");
    const line = (l) => {
      transcript.push(l);
      if (step === "login-user") { step = "login-pass"; return send("334 UGFzc3dvcmQ6"); }
      if (step === "login-pass") { step = null; return send(opts.badAuth ? "535 no" : "235 ok"); }
      if (/^EHLO /i.test(l)) {
        const lines = ["250-fake", "250-8BITMIME", ...(opts.starttls && !cur.encrypted ? ["250-STARTTLS"] : []), ...(opts.auth === "none" ? [] : [`250-AUTH ${opts.auth === "login" ? "LOGIN" : "PLAIN LOGIN"}`])];
        lines.push("250 SIZE 100000");
        return send(lines.join("\r\n"));
      }
      if (/^STARTTLS/i.test(l)) {
        send("220 go ahead");
        // Never starts the handshake, and stops reading lines: the random bytes of the client's hello can hold a line break, and an answer to
        // that "line" would end the handshake at once (about one time in fifty).
        if (opts.hangTls) { sock.removeAllListeners("data"); sock.resume(); return; }
        sock.removeAllListeners("data");
        const ts = new tls.TLSSocket(sock, { isServer: true, ...opts.starttls });
        ts.encrypted = true;
        cur = ts;
        wire(ts);
        return;
      }
      if (/^AUTH PLAIN /i.test(l)) return send(opts.badAuth ? "535 no" : "235 ok");
      if (/^AUTH LOGIN/i.test(l)) { step = "login-user"; return send("334 VXNlcm5hbWU6"); }
      if (/^MAIL FROM:/i.test(l)) return send("250 ok");
      if (/^RCPT TO:/i.test(l)) return send(opts.refuse && l.includes(opts.refuse) ? "550 no such user" : "250 ok");
      if (/^DATA/i.test(l)) { inData = true; return send("354 go"); }
      if (/^QUIT/i.test(l)) { send("221 bye"); return cur.end(); }
      send("500 what");
    };
    const wire = (s) => {
      s.on("error", () => {});
      s.on("data", (d) => {
        buf += d.toString("utf8");
        let i;
        while ((i = buf.indexOf("\r\n")) >= 0) {
          const l = buf.slice(0, i); buf = buf.slice(i + 2);
          if (inData) {
            if (l === ".") { inData = false; data = dataBuf; transcript.push("<data " + dataBuf.length + " bytes>"); dataBuf = ""; send("250 queued"); } else dataBuf += l + "\r\n";
          } else line(l);
        }
      });
    };
    sock.encrypted = false;
    wire(sock);
    sock.on("error", () => {});
  };
  const server = opts.secure ? tls.createServer(opts.secure, onSocket) : net.createServer(onSocket);
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  t.after(() => new Promise((r) => { server.close(r); server.closeAllConnections?.(); }));
  return { port: server.address().port, transcript, data: () => data };
}

const settings = (port, extra = {}) => ({ host: "127.0.0.1", port, secure: false, user: "mailer", pass: PASS, from: FROM, ...extra });
const msg = { to: "person@example.com", subject: "Turno confirmado: sábado", text: "Hola María,\nel turno es mañana.\n.punto al principio\n", html: "<p>Hola María</p>\n<p>.punto</p>" };

test("smtp: the transcript of a message, with AUTH PLAIN, accents and dot-stuffing", async (t) => {
  const f = await fakeSmtp(t, { auth: "plain" });
  await sendSmtp(settings(f.port), msg, { boundary: "=_b1" });
  const tr = f.transcript;
  assert.match(tr[0], /^EHLO lab\.example\.org$/);
  assert.match(tr[1], /^AUTH PLAIN /);
  assert.equal(Buffer.from(tr[1].slice(11), "base64").toString(), `\0mailer\0${PASS}`);
  assert.deepEqual(tr.slice(2, 5), ["MAIL FROM:<studies@lab.example.org>", "RCPT TO:<person@example.com>", "DATA"]);
  assert.equal(tr[6], "QUIT");
  const d = f.data();
  assert.match(d, /^From: "Lab Studies" <studies@lab\.example\.org>\r\nTo: person@example\.com\r\n/m);
  assert.match(d, /Subject: =\?UTF-8\?B\?[A-Za-z0-9+/=]+\?=\r\n/);
  assert.match(d, /Content-Type: multipart\/alternative; boundary="=_b1"/);
  assert.match(d, /Content-Type: text\/plain; charset=utf-8/);
  assert.match(d, /Content-Type: text\/html; charset=utf-8/);
  assert.match(d, /Hola Mar=C3=ADa,/, "the accent is UTF-8, quoted-printable");
  assert.match(d, /^\.\.punto al principio\r$/m, "a line that starts with a dot got a second dot on the wire");
  assert.ok(!/^\.punto/m.test(d), "no line is left with a single leading dot");
  assert.ok(d.split("\r\n").every((l) => l.length <= 78), "no line is too long");
  assert.ok(!d.includes(PASS), "the password is not in the message");
});

test("smtp: AUTH LOGIN when the server offers only that", async (t) => {
  const f = await fakeSmtp(t, { auth: "login" });
  await sendSmtp(settings(f.port), msg);
  const tr = f.transcript;
  assert.equal(tr[1], "AUTH LOGIN");
  assert.equal(Buffer.from(tr[2], "base64").toString(), "mailer");
  assert.equal(Buffer.from(tr[3], "base64").toString(), PASS);
});

test("smtp: a wrong password is a short error with no secret in it", async (t) => {
  const f = await fakeSmtp(t, { badAuth: true });
  await assert.rejects(() => sendSmtp(settings(f.port), msg), (e) => e instanceof SmtpError && e.message === "smtp auth 535" && !e.message.includes(PASS));
});

test("smtp: a refused recipient is reported with the step and the code", async (t) => {
  const f = await fakeSmtp(t, { refuse: "nobody@" });
  await assert.rejects(() => sendSmtp(settings(f.port), { ...msg, to: "nobody@example.com" }), (e) => e.message === "smtp rcpt 550" && e.code === 550);
  assert.ok(!f.transcript.includes("DATA"), "no data was sent after the refusal");
});

test("smtp: a server that does not answer ends in a timeout", async (t) => {
  const f = await fakeSmtp(t, { silent: true });
  const t0 = Date.now();
  await assert.rejects(() => sendSmtp(settings(f.port), msg, { timeoutMs: 300 }), (e) => e.message === "smtp timeout");
  assert.ok(Date.now() - t0 < 3000);
});

test("smtp: the timeout also ends a TLS handshake that never starts (SMTP_SECURE)", async (t) => {
  const f = await fakeSmtp(t, { mute: true });
  const t0 = Date.now();
  await assert.rejects(() => sendSmtp(settings(f.port, { secure: true }), msg, { timeoutMs: 300 }), (e) => e.message === "smtp timeout");
  assert.ok(Date.now() - t0 < 3000, "it did not wait for the operating system");
});

test("smtp: the timeout also ends a STARTTLS upgrade that never starts", async (t) => {
  const f = await fakeSmtp(t, { starttls: {}, hangTls: true });
  const t0 = Date.now();
  const outcome = await Promise.race([
    sendSmtp(settings(f.port), msg, { timeoutMs: 300 }).then(() => "sent", (e) => e.message),
    new Promise((r) => setTimeout(() => r("hangs"), 3000)),
  ]);
  assert.equal(outcome, "smtp timeout");
  assert.ok(Date.now() - t0 < 3000);
});

test("smtp: no encryption, no message, unless the server is on this machine or the operator allowed it", (t) => {
  assert.equal(mayUsePlain({ host: "127.0.0.1" }), true);
  assert.equal(mayUsePlain({ host: "localhost" }), true);
  assert.equal(mayUsePlain({ host: "mail.example.org" }), false);
  assert.equal(mayUsePlain({ host: "10.0.0.5" }), false);
  assert.equal(mayUsePlain({ host: "10.0.0.5", allowPlain: true }), true);
  const dir = scratch(t);
  const base = { SMTP_HOST: "mail.example.org", SMTP_FROM: "a@b.example" };
  assert.equal(configFor(dir, base).smtp.allowPlain, false);
  assert.equal(configFor(dir, { ...base, SMTP_ALLOW_PLAIN: "1" }).smtp.allowPlain, true);
  assert.throws(() => configFor(dir, { ...base, SMTP_ALLOW_PLAIN: "maybe" }), /SMTP_ALLOW_PLAIN/);
});

test("smtp: a port where nobody listens is a network error", async () => {
  await assert.rejects(() => sendSmtp(settings(1), msg, { timeoutMs: 2000 }), (e) => e instanceof SmtpError && /^smtp (network|connection closed)$/.test(e.message));
});

test("smtp: header injection in To and in Subject", async (t) => {
  const f = await fakeSmtp(t);
  for (const to of ["a@b.example\r\nBcc: x@y.example", "a@b.example\nBcc: x@y.example", "a@b.example,x@y.example", "<a@b.example>", "a b@example.com", "a@b.example>\r\nRCPT TO:<x@y.example", ""]) {
    await assert.rejects(() => sendSmtp(settings(f.port), { ...msg, to }), (e) => e.message === "smtp bad address", JSON.stringify(to));
  }
  assert.equal(f.transcript.length, 0, "nothing was even sent to the server");
  await sendSmtp(settings(f.port), { ...msg, subject: "Hello\r\nBcc: x@y.example\r\n\r\nInjected body", text: "x" });
  const d = f.data();
  const headers = d.slice(0, d.indexOf("\r\n\r\n"));
  assert.ok(!/^Bcc:/mi.test(headers), "the subject could not start a new header");
  assert.match(headers, /^Subject: Hello Bcc: x@y\.example Injected body\r$/m);
  await assert.rejects(() => sendSmtp({ ...settings(f.port), from: "a@b.example\r\nBcc: x@y.example" }, msg), (e) => e.message === "smtp bad from address");
});

test("smtp: a message that is too large is refused before it is sent", async (t) => {
  const f = await fakeSmtp(t);
  await assert.rejects(() => sendSmtp(settings(f.port), { ...msg, text: "x".repeat(5000) }, { maxBytes: 3000 }), (e) => e.message === "smtp message too large");
  assert.equal(f.transcript.length, 0);
  await assert.rejects(() => sendSmtp(settings(f.port), { ...msg, text: "y".repeat(120_000) }), (e) => e.message === "smtp message too large", "also above the SIZE the server announces");
});

test("smtp: the pure helpers", () => {
  assert.equal(quotedPrintable("a=b é \n.x"), "a=3Db =C3=A9=20\r\n.x".replace("=20", "=20"));
  assert.equal(encodeWords("plain ascii"), "plain ascii");
  assert.match(encodeWords("ñ".repeat(60)), /^=\?UTF-8\?B\?.+\?=\r\n =\?UTF-8\?B\?/s, "a long accented subject is folded in several words");
  assert.equal(dotStuff("a\r\n.b\r\n"), "a\r\n..b\r\n.\r\n");
  const plain = buildMessage({ from: "a@b.example", to: "c@d.example", subject: "s", text: "only text" });
  assert.match(plain, /Content-Type: text\/plain; charset=utf-8/);
  assert.ok(!/multipart/.test(plain));
});

// STARTTLS and TLS from the start need a certificate: one is made here with openssl, in a scratch folder. Without openssl the two tests are skipped.
let cert = null;
try {
  const dir = mkdtempSync(join(tmpdir(), "approdo-cert-"));
  execFileSync("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-keyout", join(dir, "k.pem"), "-out", join(dir, "c.pem"), "-subj", "/CN=127.0.0.1", "-days", "1"], { stdio: "ignore" });
  cert = { key: readFileSync(join(dir, "k.pem")), cert: readFileSync(join(dir, "c.pem")) };
  rmSync(dir, { recursive: true, force: true });
} catch { /* no openssl */ }

test("smtp: STARTTLS, then AUTH on the encrypted channel", { skip: !cert }, async (t) => {
  const f = await fakeSmtp(t, { starttls: cert });
  await sendSmtp(settings(f.port), msg, { tls: { rejectUnauthorized: false } });
  const tr = f.transcript;
  assert.deepEqual(tr.slice(0, 3).map((l) => l.split(" ")[0]), ["EHLO", "STARTTLS", "EHLO"]);
  assert.match(tr[3], /^AUTH PLAIN /, "the login came after the upgrade");
  assert.ok(tr.includes("DATA"));
});

test("smtp: a certificate that is not trusted stops the message", { skip: !cert }, async (t) => {
  const f = await fakeSmtp(t, { starttls: cert });
  await assert.rejects(() => sendSmtp(settings(f.port), msg), (e) => e instanceof SmtpError && /^smtp tls failed$/.test(e.message));
  assert.ok(!f.transcript.some((l) => /^AUTH|^MAIL/.test(l)), "nothing but the greeting went through before the failure");
});

test("smtp: TLS from the first byte (SMTP_SECURE)", { skip: !cert }, async (t) => {
  const f = await fakeSmtp(t, { secure: cert });
  await sendSmtp(settings(f.port, { secure: true }), msg, { tls: { rejectUnauthorized: false } });
  assert.ok(f.transcript.includes("DATA"));
});

test("smtp: createMailFetch answers like the relay", async (t) => {
  const f = await fakeSmtp(t, { refuse: "nobody@" });
  const inner = async () => new Response("inner");
  const fetchFn = createMailFetch(settings(f.port), inner);
  const post = (to) => fetchFn(SMTP_RELAY_URL + "?sig=abc", { method: "POST", body: JSON.stringify({ ts: 1, to, subject: "Hola", text: "t", html: "<p>h</p>" }) });
  assert.deepEqual(await (await post("person@example.com")).json(), { ok: true });
  assert.deepEqual(await (await post("nobody@example.com")).json(), { ok: false, error: "smtp rcpt 550" });
  assert.deepEqual(await (await post("bad\r\naddress")).json(), { ok: false, error: "smtp bad address" });
  assert.equal(await (await fetchFn("https://example.org/x")).text(), "inner", "other addresses go to the normal fetch");
});

test("smtp config: the settings, the defaults, and the placeholders", (t) => {
  const dir = scratch(t);
  assert.equal(configFor(dir).smtp, null);
  assert.equal(configFor(dir, { SMTP_HOST: "change-me" }).smtp, null, "a placeholder is not a setting");
  const c = configFor(dir, { SMTP_HOST: "mail.example.org", SMTP_USER: "mailer", SMTP_PASS: PASS, SMTP_FROM: "studies@lab.example.org" });
  assert.deepEqual({ ...c.smtp }, { host: "mail.example.org", port: 587, secure: false, user: "mailer", pass: PASS, from: "studies@lab.example.org", replyTo: undefined, allowPlain: false });
  assert.equal(configFor(dir, { SMTP_HOST: "mail.example.org", SMTP_SECURE: "1", SMTP_FROM: "a@b.example" }).smtp.port, 465);
  assert.equal(c.appEnv.MAIL_RELAY_URL, SMTP_RELAY_URL);
  assert.match(c.appEnv.MAIL_RELAY_KEY, /^[0-9a-f]{64}$/);
  const withRelay = configFor(dir, { SMTP_HOST: "mail.example.org", SMTP_FROM: "a@b.example", MAIL_RELAY_URL: "https://script.example.org/x", MAIL_RELAY_KEY: "k".repeat(20) });
  assert.equal(withRelay.appEnv.MAIL_RELAY_URL, SMTP_RELAY_URL);
  assert.ok(withRelay.warnings.some((w) => /ignored because SMTP_HOST is set/.test(w)));
  assert.throws(() => configFor(dir, { SMTP_HOST: "mail.example.org" }), /SMTP_FROM is required/);
  assert.throws(() => configFor(dir, { SMTP_HOST: "mail.example.org", SMTP_FROM: "not an address" }), ConfigError);
  assert.throws(() => configFor(dir, { SMTP_HOST: "mail.example.org", SMTP_FROM: "a@b.example", SMTP_PORT: "x" }), /SMTP_PORT must be a whole number/);
  assert.throws(() => configFor(dir, { SMTP_HOST: "mail.example.org\r\nX", SMTP_FROM: "a@b.example" }), /SMTP_HOST/);
  assert.throws(() => configFor(dir, { SMTP_HOST: "mail.example.org", SMTP_FROM: "a@b.example", SMTP_PASS: "p" }), /SMTP_USER/);
  assert.equal(loadConfig({ DB_PATH: "x" }).smtp, null);
});

test("smtp in the server: a booking mail goes out through SMTP and the password never reaches the log", async (t) => {
  const dir = scratch(t);
  const sent = [];
  const config = configFor(dir, { PUBLIC_HOST: "study.example.org", ADMIN_PASSWORD: "a-very-long-admin-password-1", SMTP_HOST: "mail.example.org", SMTP_USER: "mailer", SMTP_PASS: PASS, SMTP_FROM: FROM });
  const { app, port, lines } = await start(t, config, { smtpSend: async (s, m) => { sent.push({ s, m }); } });
  const r = await get(port, "/healthz");
  assert.equal(r.status, 200);
  // the application's own sender, called as the application calls it
  const { sendMail } = await import("../src/mail.js");
  const res = await sendMail(app.config?.appEnv ?? config.appEnv, { to: "person@example.com", subject: "Hola", text: "t", html: "<p>h</p>" }, (u, i) => app.fetchFn(u, i));
  assert.deepEqual(res, { ok: true, error: "" });
  assert.equal(sent.length, 1);
  assert.equal(sent[0].m.to, "person@example.com");
  assert.ok(!lines.join("\n").includes(PASS), "no log line holds the password");
});
