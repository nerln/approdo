// Local preview without Cloudflare: the real app (src/app.js) on an in-memory SQLite database, serving the files of public/.
// Usage: node scripts/preview.mjs [port] [--demo] [--now <ISO date-time>]   (default port 8799). It never touches a production database and
// never sends e-mail. Six upcoming weekdays are opened with the default times of site.config.js. Needs Node 22 or newer (node:sqlite).
// --demo fills it with invented bookings, in the middle of a working day: sessions already done, one to mark as attended, others to come.
// It also shows the booking form while site.config.js still holds the example values.
// --now starts the clock of the whole site at that moment, for example --now 2026-11-16T10:00:00+01:00 (an instant with its offset, or
// "Z"), and lets it run from there:
// the days that open, the slots that are offered, the attendance buttons ("the session has started"), the purge of old bookings
// and the weekly summary all follow that time, so those can be tried without waiting. Without it the clock is the real one.
// It never reports to the anonymous usage count either: it gives handle() no waitUntil (src/usage.js needs one) and runs on an in-memory
// database. test/helpers.mjs, imported below for its database adapter, also replaces the global fetch with a function that throws.
// Stop it with Ctrl+C (or, if you started it in the background, by stopping that process).
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { randomBytes } from "node:crypto";
import { extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";
import * as D from "../src/db.js";
import { handle } from "../src/app.js";
import { makeDB } from "../test/helpers.mjs";
import { nowLocal, addDays, weekday, localToUtc, DEFAULT_TIMES } from "../src/slots.js";
import { emailKey } from "../src/util.js";
import { LANGS } from "../src/config.js";

// node:sqlite prints a warning that means nothing to whoever is trying the site.
process.removeAllListeners("warning");

// Arguments: an optional port, and --now <ISO date-time> for a fixed clock.
const argv = process.argv.slice(2);
let PORT = 8799;
let NOW = null; // the moment the clock starts from, or null for the real clock
let DEMO = false;
for (let i = 0; i < argv.length; i++) {
  if (argv[i] === "--now") {
    const v = argv[++i];
    // an instant written with its zone (Z or +hh:mm): without one the text would depend on the time zone of the computer
    const t = v && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/.test(v) ? Date.parse(v) : NaN;
    if (!Number.isFinite(t)) { console.error(`--now needs an ISO date-time with its offset, for example 2026-11-16T10:00:00+01:00 (got ${JSON.stringify(v)})`); process.exit(2); }
    NOW = new Date(t);
  } else if (argv[i] === "--demo") DEMO = true;
  else if (/^\d+$/.test(argv[i])) PORT = Number(argv[i]);
  else { console.error(`Unexpected argument: ${argv[i]}\nUsage: node scripts/preview.mjs [port] [--demo] [--now <ISO date-time>]`); process.exit(2); }
}
if (DEMO && !NOW) {
  // Five minutes after the second default time (or the only one) of today, or of the coming Monday when today is a Saturday or a Sunday.
  let d = nowLocal(new Date()).date;
  while (weekday(d) === 0 || weekday(d) === 6) d = addDays(d, 1);
  NOW = new Date(localToUtc(d, DEFAULT_TIMES[Math.min(1, DEFAULT_TIMES.length - 1)]).getTime() + 5 * 60_000);
}
const started = Date.now();
const clock = () => (NOW ? new Date(NOW.getTime() + Date.now() - started) : new Date());
const PUBLIC = fileURLToPath(new URL("../public/", import.meta.url));
const TYPES = { ".css": "text/css; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".svg": "image/svg+xml", ".webp": "image/webp", ".png": "image/png", ".txt": "text/plain; charset=utf-8" };

// The admin password of the preview: a new random one at every start (printed below), so no fixed password is ever known. It only
// exists in this process and protects nothing but an in-memory database.
const PREVIEW_PASSWORD = randomBytes(18).toString("base64url");
const DB = makeDB();
const today = nowLocal(clock()).date;
for (let i = 1, n = 0; n < 6; i++) {
  const d = addDays(today, i);
  if (weekday(d) === 0 || weekday(d) === 6) continue;
  await D.openDay(DB, d, await D.getDefaultTimes(DB));
  n++;
}
// Invented people. The first slots of today are over (one attended, one still to mark), the others are to come; a free slot is left on each day.
if (DEMO) {
  const names = ["Ada", "Bruno", "Carmen", "Dario", "Elena", "Farid", "Greta", "Hugo", "Ines", "Jonas", "Kira", "Luca", "Marta", "Nadia", "Oscar", "Paula"];
  const times = await D.getDefaultTimes(DB);
  await D.openDay(DB, today, times);
  let k = 0;
  const add = async (date, time, status) => {
    const name = names[k];
    if (!name) return;
    const email = `${name.toLowerCase()}@example.org`;
    k++;
    await D.insertBooking(DB, { id: crypto.randomUUID(), token: D.newToken(), study: "study1", date, time, name, email, email_key: emailKey(email), status, created_at: new Date(clock().getTime() - 3 * 86400_000).toISOString(), expires_at: null, lang: LANGS[k % LANGS.length] });
  };
  for (const [i, t] of times.slice(0, -1).entries()) await add(today, t, i === 0 && times.length > 2 ? "attended" : "confirmed");
  const later = (await D.openDays(DB, addDays(today, 1), addDays(today, 14)));
  for (const [i, d] of later.entries()) for (const t of times.filter((_, j) => (j + i) % 3 !== 0)) await add(d, t, "confirmed");
}
const ASSETS = {
  async fetch(request) {
    const p = normalize(decodeURIComponent(new URL(request.url).pathname)).replace(/^(\.\.[/\\])+/, "");
    try {
      const body = await readFile(join(PUBLIC, p));
      return new Response(body, { headers: { "content-type": TYPES[extname(p)] || "application/octet-stream", "cache-control": "no-store" } });
    } catch {
      return new Response("not found", { status: 404 });
    }
  },
};
const env = { DB, ASSETS, BASE_URL: `http://localhost:${PORT}`, ADMIN_PASSWORD: PREVIEW_PASSWORD };

createServer(async (req, res) => {
  const chunks = [];
  for await (const c of req) chunks.push(c);
  const headers = new Headers(Object.entries(req.headers).filter(([, v]) => typeof v === "string"));
  headers.set("cf-connecting-ip", "127.0.0.1");
  const init = { method: req.method, headers };
  if (!["GET", "HEAD"].includes(req.method)) init.body = Buffer.concat(chunks);
  const r = await handle(new Request(`http://localhost:${PORT}${req.url}`, init), env, { ...(NOW ? { now: clock() } : {}), ...(DEMO ? { ignoreUnconfigured: true } : {}) });
  const out = {};
  r.headers.forEach((v, k) => { if (k !== "strict-transport-security") out[k] = v; });
  res.writeHead(r.status, out);
  res.end(Buffer.from(await r.arrayBuffer()));
}).on("error", (e) => {
  if (e.code !== "EADDRINUSE") throw e;
  console.error(`Port ${PORT} is already in use, perhaps by another preview that is still open. Close it, or choose another port: node scripts/preview.mjs ${PORT + 1}${DEMO ? " --demo" : ""}`);
  process.exit(1);
}).listen(PORT, "127.0.0.1", () => {
  console.log(`Preview running at http://localhost:${PORT}`);
  console.log(`Admin panel:       http://localhost:${PORT}/admin`);
  console.log(`Admin password:    ${PREVIEW_PASSWORD}`);
  console.log("In-memory database, no e-mail is sent. Stop with Ctrl+C.");
  if (DEMO) console.log("Demo: every person and booking in it is invented.");
  if (NOW) console.log(`Clock of the site: it started at ${NOW.toISOString()} and runs from there.`);
});
