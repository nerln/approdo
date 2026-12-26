// Approdo on a plain server: the same application as the Cloudflare Worker (src/app.js handle()), on node:http, with its data in
// ONE SQLite file. Needs Node 22.13 or newer and nothing else (no npm install). Start it with `node server/server.mjs`.
// The guide for the person who installs it is docs/server.md; every environment variable is listed in server/env.example.
//
// The file is also a module: createApp() builds everything without opening a port, which is how the tests use it.
import { createServer } from "node:http";
import { fileURLToPath, pathToFileURL } from "node:url";
import { resolve } from "node:path";
import { handle as defaultHandle } from "../src/app.js";
import { C } from "../src/config.js";
import { cleanEnv, requestEnv } from "../src/env.js";
import { USAGE_URL } from "../src/product.js";
import { relayOn } from "../src/mail.js";
import { openD1 } from "./d1.mjs";
import { createAssets } from "./assets.mjs";
import { ConfigError, loadConfig, normalizeHost } from "./config.mjs";
import { HttpError, toRequest } from "./proxy.mjs";
import { createReminderTimer } from "./reminders.mjs";
import { createMailFetch, isAddress } from "./smtp.mjs";

const PUBLIC_DIR = fileURLToPath(new URL("../public/", import.meta.url));
const NODE_MIN = [22, 13];

// The path as it may appear in a log: no query string (it can carry codes and addresses), no secret token of a link
// (/c/<token>, /x/<token> and /ics/<token> are the keys of a booking), no control characters, a bounded length.
export function logPath(target) {
  let p = String(target ?? "").split(/[?#]/)[0];
  p = p.replace(/^\/(c|x|ics)\/[^/]*/i, "/$1/:token");
  return p.replace(/[^\x20-\x7e]/g, "?").slice(0, 120) || "/";
}

// An error as one short line for the log: its name and its message without anything that looks like an address.
// (The application's own errors never carry participant data, but a database message might quote a value.)
export function errorLine(e) {
  const message = String((e && e.message) || e).replace(/[^\s<>"',;:()]+@[^\s<>"',;:()]+/g, "[address]").replace(/\s+/g, " ").slice(0, 200);
  return `${(e && e.name) || "Error"}: ${message}`;
}

const plain = (res, status, text) => {
  if (res.headersSent) { res.destroy(); return; }
  const body = Buffer.from(`${text}\n`);
  res.writeHead(status, { "content-type": "text/plain; charset=utf-8", "content-length": body.length, "cache-control": "no-store", "x-content-type-options": "nosniff", connection: "close" });
  res.end(body);
};

// Writes a Fetch Response on a Node response. The body is read whole: pages and exports of this application are small.
async function send(res, response, head) {
  const headers = {};
  response.headers.forEach((value, name) => { if (name !== "set-cookie" && name !== "transfer-encoding" && name !== "connection") headers[name] = value; });
  const cookies = typeof response.headers.getSetCookie === "function" ? response.headers.getSetCookie() : [];
  if (cookies.length) headers["set-cookie"] = cookies;
  const body = Buffer.from(await response.arrayBuffer());
  const noBody = response.status === 204 || response.status === 304 || (response.status >= 100 && response.status < 200);
  if (noBody) delete headers["content-length"];
  else if (!(head && headers["content-length"] !== undefined)) headers["content-length"] = body.length; // a HEAD keeps the length of the GET
  res.writeHead(response.status, headers);
  res.end(head || noBody ? undefined : body);
}

// Builds the server and everything around it, without listening. `config` comes from loadConfig(); `deps` is for the tests:
//   handle, log, now, db, assets, setInterval, clearInterval
export function createApp(config, deps = {}) {
  const log = deps.log || ((line) => process.stdout.write(`${new Date().toISOString()} ${line}\n`));
  const handle = deps.handle || defaultHandle;
  const db = deps.db || openD1(config.dbPath, { busyTimeoutMs: config.busyTimeoutMs });
  const assets = deps.assets || createAssets(PUBLIC_DIR);
  const env = { ...config.appEnv, DB: db, ASSETS: assets, SELF_HOSTED: true }; // SELF_HOSTED: the privacy page names no Cloudflare and no Google

  // The hosts that may appear in the Host header: the ones named for the server, and the ones of the addresses the site is
  // configured with. Anything else is refused, so that a forged Host cannot make the e-mails carry somebody else's links.
  const clean = cleanEnv(config.appEnv);
  const allowedHosts = [...config.publicHosts];
  for (const address of [clean.BASE_URL, C.baseUrl]) {
    let host = null;
    try { host = address ? normalizeHost(new URL(address).host) : null; } catch { /* not an address: the application ignores it as well */ }
    if (host && !allowedHosts.includes(host)) allowedHosts.push(host);
  }

  // waitUntil: work that outlives the request (the application uses it for the anonymous usage count only). Failures are logged
  // and swallowed; a promise that never settles cannot hold the shutdown longer than its grace time.
  const background = new Set();
  const waitUntil = (promise) => {
    const p = Promise.resolve(promise).catch((e) => log(`background task failed: ${errorLine(e)}`)).finally(() => background.delete(p));
    background.add(p);
  };
  // Called as a bare function by the application. The anonymous usage count goes to a server of the author of Approdo, which a lab
  // that wants its data to stay in the university does not want: it is off unless USAGE_COUNT=1 (docs/server.md).
  const plainFetch = (url, init) => {
    if (!config.usageCount && String(url) === USAGE_URL) return Promise.reject(new Error("usage count is off on this server"));
    return fetch(url, init);
  };
  // With SMTP_HOST the "mail relay" of the application is answered here, by sending the message through SMTP (server/smtp.mjs).
  const fetchFn = config.smtp ? createMailFetch({ ...config.smtp, replyTo: config.smtp.replyTo ?? (isAddress(C.contactEmail) ? C.contactEmail : undefined) }, plainFetch, { send: deps.smtpSend, options: deps.smtpOptions }) : plainFetch;
  const makeCtx = (now) => ({ waitUntil, fetchFn, ...(now ? { now } : {}) });
  const requestCtx = () => makeCtx(null);

  const internalHost = allowedHosts[0] || "localhost";
  const reminders = config.reminderIntervalMinutes > 0 ? createReminderTimer({
    handle, env, makeCtx, log, hour: config.reminderHour, intervalMs: config.reminderIntervalMinutes * 60_000,
    origin: `${config.trustProxy ? "https" : "http"}://${internalHost}`, now: deps.now,
    setInterval: deps.setInterval, clearInterval: deps.clearInterval,
  }) : null;

  let shuttingDown = false;
  let inflight = 0;

  async function onRequest(req, res) {
    const started = performance.now();
    const method = String(req.method || "?").toUpperCase();
    const path = logPath(req.url);
    inflight++;
    res.on("close", () => {
      inflight--;
      log(`${method} ${path} ${res.writableFinished ? res.statusCode : "aborted"} ${Math.round(performance.now() - started)}ms`);
    });
    if (shuttingDown) res.setHeader("connection", "close");
    try {
      // The health check of a proxy or a container: no Host rule, no application, one query that proves the file answers.
      if ((method === "GET" || method === "HEAD") && String(req.url).split("?")[0] === "/healthz") {
        try { await db.prepare("SELECT 1 AS ok").first(); } catch { plain(res, 503, "database unavailable"); return; }
        res.writeHead(200, { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" });
        res.end(method === "HEAD" ? undefined : "ok\n");
        return;
      }
      const request = await toRequest(req, { trustProxy: config.trustProxy, allowedHosts, maxBodyBytes: config.maxBodyBytes });
      const response = await handle(request, env, requestCtx());
      await send(res, response, method === "HEAD");
    } catch (e) {
      if (e instanceof HttpError) {
        plain(res, e.status, e.message);
      } else {
        log(`error handling ${method} ${path}: ${errorLine(e)}`);
        plain(res, 500, "Internal Server Error");
      }
    }
  }

  const checkMs = Math.max(50, Math.min(5000, Math.floor(config.headersTimeoutMs / 2)));
  const server = createServer({
    headersTimeout: config.headersTimeoutMs, requestTimeout: config.requestTimeoutMs, keepAliveTimeout: 5000,
    maxHeaderSize: 16384, connectionsCheckingInterval: checkMs,
  }, (req, res) => { onRequest(req, res).catch((e) => { log(`error: ${errorLine(e)}`); plain(res, 500, "Internal Server Error"); }); });
  server.on("clientError", (_err, socket) => { if (socket.writable) socket.end("HTTP/1.1 400 Bad Request\r\nconnection: close\r\ncontent-length: 0\r\n\r\n"); else socket.destroy(); });

  let stopping = null;
  return {
    server, db, env, fetchFn, reminders, allowedHosts, background, log,
    listen(port = config.port, host = config.host) {
      return new Promise((ok, fail) => {
        server.once("error", fail);
        server.listen(port, host, () => {
          server.off("error", fail);
          if (reminders) reminders.start();
          ok(server.address());
        });
      });
    },
    // Stops accepting, lets the requests in progress finish (up to the grace time), then closes the database. Safe to call twice.
    shutdown(reason = "shutdown") {
      if (stopping) return stopping;
      shuttingDown = true;
      log(`${reason}: stopping, waiting for ${inflight} request(s) in progress`);
      stopping = (async () => {
        const closed = new Promise((ok) => server.close(() => ok()));
        server.closeIdleConnections();
        const sweep = setInterval(() => server.closeIdleConnections(), 100);
        const timeout = new Promise((ok) => { const t = setTimeout(() => ok("timeout"), config.shutdownGraceMs); t.unref(); });
        const outcome = await Promise.race([closed.then(() => "closed"), timeout]);
        clearInterval(sweep);
        if (outcome === "timeout") { log("grace time over: closing the connections that are left"); server.closeAllConnections(); }
        if (reminders) await reminders.stop();
        await Promise.race([Promise.allSettled([...background]), new Promise((ok) => { const t = setTimeout(ok, 2000); t.unref(); })]);
        db.close();
        log("stopped");
      })();
      return stopping;
    },
  };
}

// What the person who starts the server should know at once, one line each, never a value.
export function startupNotes(config) {
  const notes = [];
  const clean = cleanEnv(config.appEnv);
  const probe = requestEnv({ ...clean }, new URL("http://localhost/"));
  if (!probe.ADMIN_PASSWORD) notes.push(probe.__adminPasswordTooShort
    ? `ADMIN_PASSWORD is shorter than ${C.minAdminPasswordLength} characters: the admin panel stays closed`
    : "ADMIN_PASSWORD is not set (or is still the placeholder): the admin panel stays closed");
  if (config.smtp) notes.push(`e-mail goes out through SMTP (${config.smtp.host}:${config.smtp.port}, ${config.smtp.secure ? "TLS" : "STARTTLS when offered"})`);
  else if (!relayOn(clean)) notes.push("no mail relay is configured (MAIL_RELAY_URL and MAIL_RELAY_KEY, or SMTP_HOST): bookings are confirmed at once, no e-mail is sent and no reminders go out");
  if (config.publicHosts.length === 0 && !clean.BASE_URL && !C.baseUrl) notes.push("PUBLIC_HOST is not set: only localhost is accepted as a host name, so a reverse proxy will get 421 until you set it");
  if (!clean.BASE_URL && !C.baseUrl) notes.push("BASE_URL is not set: the links in e-mails use the address of each request; set BASE_URL to the public address of the site");
  if (config.trustProxy && !["127.0.0.1", "::1", "localhost"].includes(config.host)) notes.push("TRUST_PROXY is on but HOST is not a loopback address: make sure only your proxy can reach this port, or anybody can forge client addresses");
  if (C.unconfigured && C.unconfigured.length > 0) notes.push(`site.config.js still holds example values (${C.unconfigured.length}): bookings are refused until you edit them, the admin panel lists which`);
  if (!config.usageCount && C.usageCount !== false) notes.push("the anonymous usage count is off on this server (USAGE_COUNT=1 turns it on)");
  return [...config.warnings, ...notes];
}

export async function main(env = process.env) {
  const [major, minor] = process.versions.node.split(".").map(Number);
  if (major < NODE_MIN[0] || (major === NODE_MIN[0] && minor < NODE_MIN[1])) {
    console.error(`Approdo needs Node ${NODE_MIN.join(".")} or newer (this is ${process.versions.node}).`);
    return 1;
  }
  let config;
  try { config = loadConfig(env); } catch (e) {
    if (e instanceof ConfigError) { console.error(`configuration error: ${e.message}`); return 2; }
    throw e;
  }
  const app = createApp(config);
  for (const line of startupNotes(config)) app.log(`note: ${line}`);
  let address;
  try { address = await app.listen(); } catch (e) {
    console.error(`cannot listen on ${config.host}:${config.port}: ${e.code || e.message}`);
    app.db.close();
    return 1;
  }
  app.log(`listening on http://${address.family === "IPv6" ? `[${address.address}]` : address.address}:${address.port}, database ${resolve(config.dbPath)}`);

  let code = 0;
  const stop = (reason) => app.shutdown(reason).then(() => process.exit(code));
  let signalled = false;
  for (const sig of ["SIGTERM", "SIGINT"]) {
    process.on(sig, () => {
      if (signalled) { process.stderr.write("second signal: leaving now\n"); process.exit(1); }
      signalled = true;
      stop(sig);
    });
  }
  // A promise nobody awaited must not take the server down: log it and go on. A real uncaught exception leaves the process in
  // an unknown state, so it stops cleanly with a failure code and the service manager restarts it.
  process.on("unhandledRejection", (e) => process.stderr.write(`${new Date().toISOString()} unhandled rejection: ${errorLine(e)}\n`));
  process.on("uncaughtException", (e) => { process.stderr.write(`${new Date().toISOString()} uncaught exception: ${errorLine(e)}\n`); code = 1; if (!signalled) { signalled = true; stop("uncaught exception"); } });
  return null; // running
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().then((exit) => { if (exit !== null && exit !== undefined) process.exit(exit); }, (e) => { console.error(errorLine(e)); process.exit(1); });
}
