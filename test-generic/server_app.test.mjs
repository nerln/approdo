// The whole application on the SQLite file: a booking from the dashboard to the cancellation, through handle() and through the
// HTTP server, then a restart on the same file.
import test from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { openD1 } from "../server/d1.mjs";
import { ensureSchema } from "../src/migrate.js";
import * as D from "../src/db.js";
import { addDays, nowLocal, DAYS_AHEAD } from "../src/slots.js";
import { C, DAY, NOW, RELAY, A, ENV, PW, book, call, req, rows, relay, text, tokenFrom, adminSession, adminDo, code } from "./helpers.mjs";
import { scratch, configFor, start, get } from "./server_helpers.mjs";

const HOST = "approdo.example.org";

test("a booking end to end on the file: open a day in the dashboard, book, confirm, cancel; then restart and find it all", async (t) => {
  const path = join(scratch(t), "data", "e2e.sqlite");
  let db = openD1(path);
  t.after(() => db.close());
  let env = ENV(db, RELAY);
  const m = relay();
  await ensureSchema(db); // the server does this at the first request; the helpers below talk to the database before one is made

  // the dashboard opens a day (the first request also creates the tables and the schema_version row)
  const s = await adminSession(env);
  assert.equal(code(await adminDo(env, s, `open:${DAY}`)), "open");
  assert.deepEqual(await D.openDays(db, DAY, DAY), [DAY]);
  assert.equal(await D.getSetting(db, "schema_version"), "4");

  // a visitor books: pending, a mail with the confirmation link
  const r = await book(env, { slot: `${DAY}T${A}` }, { fetchFn: m.fn });
  assert.equal(r.status, 200);
  const [b] = rows(db);
  assert.equal(b.status, "pending");
  assert.equal(m.calls.length, 1);
  assert.ok(m.calls[0].json.text.includes(`/c/${b.token}`));

  // confirm with the link, then the confirmation page offers the calendar and the cancel link
  const conf = await call(env, req(`/c/${b.token}`, { method: "POST" }), NOW, m.fn);
  assert.equal(conf.status, 200);
  assert.equal(rows(db)[0].status, "confirmed");
  const ics = await call(env, req(`/ics/${b.token}`));
  assert.equal(ics.status, 200);
  assert.match(await text(ics), /BEGIN:VCALENDAR/);

  // the whole thing survives a restart: close the file, open it again with a new connection and a new env
  db.close();
  db = openD1(path);
  env = ENV(db, RELAY);
  assert.equal(rows(db).length, 1);
  assert.equal(rows(db)[0].status, "confirmed");
  assert.deepEqual(await D.openDays(db, DAY, DAY), [DAY]);
  const s2 = await adminSession(env);
  assert.ok(s2.cookie && s2.csrf, "the admin password and the signing key are still valid on the reopened file");

  // cancel from the link of the mail; the slot is free again and can be booked by somebody else
  const cancel = await call(env, req(`/x/${b.token}`, { method: "POST" }), NOW, m.fn);
  assert.equal(cancel.status, 200);
  assert.equal(rows(db)[0].status, "cancelled");
  const again = await book(env, { slot: `${DAY}T${A}` }, { fetchFn: m.fn });
  assert.equal(again.status, 200);
  assert.equal(rows(db).filter((x) => x.status !== "cancelled").length, 1);
  assert.ok(m.calls.length >= 3);
});

test("a booking page flow without a mail relay is confirmed at once, and the cancel token page works, on the file", async (t) => {
  const db = openD1(join(scratch(t), "plain.sqlite"));
  t.after(() => db.close());
  const env = ENV(db);
  await ensureSchema(db);
  await D.openDay(db, DAY, C.defaultTimes);
  const html = await text(await book(env, { slot: `${DAY}T${C.defaultTimes[0]}` }));
  assert.equal(rows(db)[0].status, "confirmed");
  const token = tokenFrom(html);
  assert.ok(token);
  assert.equal((await call(env, req(`/x/${token}`, { method: "POST" }))).status, 200);
  assert.equal(rows(db)[0].status, "cancelled");
});

// A form post and a cookie jar of one: what a browser does, over the real server.
const form = (fields) => ({ method: "POST", headers: { host: HOST, "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams(fields).toString() });

test("through the HTTP server: public pages, the admin login and an open day, and the data is there after a restart", async (t) => {
  const dir = scratch(t);
  const config = configFor(dir, { PUBLIC_HOST: HOST, ADMIN_PASSWORD: PW });
  const date = addDays(nowLocal(new Date()).date, Math.min(Math.max(3, Math.ceil(C.minNoticeHours / 24) + 1), DAYS_AHEAD - 1));

  let run = await start(t, config);
  let port = run.port;
  const home = await get(port, "/", { headers: { host: HOST } });
  assert.equal(home.status, 200);
  assert.match(home.headers["content-type"], /text\/html/);
  assert.match(home.headers["content-security-policy"], /default-src 'none'/);
  assert.equal((await get(port, "/style.css", { headers: { host: HOST } })).status, 200);
  assert.equal((await get(port, "/no-such-page", { headers: { host: HOST } })).status, 404);
  assert.equal((await get(port, "/theme.css", { headers: { host: HOST } })).status, 200);

  const login = (await get(port, "/admin", { headers: { host: HOST } })).body.toString();
  const t0 = /name="t" value="([^"]+)"/.exec(login)?.[1];
  assert.ok(t0, "the login form carries its signed token");
  const logged = await get(port, "/admin/login", form({ password: PW, t: t0 }));
  assert.ok([200, 302, 303].includes(logged.status), String(logged.status));
  const cookie = String(logged.headers["set-cookie"]).split(";")[0];
  assert.ok(cookie);
  const panel = (await get(port, "/admin?s=all", { headers: { host: HOST, cookie } })).body.toString();
  const csrf = /name="csrf" value="([^"]+)"/.exec(panel)?.[1];
  assert.ok(csrf, "logged in: the dashboard shows its forms");
  const opened = await get(port, "/admin/do", { ...form({ csrf, do: `open:${date}` }), headers: { host: HOST, cookie, "content-type": "application/x-www-form-urlencoded" } });
  assert.equal(opened.status, 303);
  assert.match(opened.headers.location, /m=open/);

  // restart on the same file
  await run.app.shutdown("restart");
  run = await start(t, config);
  port = run.port;
  const db = openD1(config.dbPath);
  t.after(() => db.close());
  assert.deepEqual(await D.openDays(db, date, date), [date], "the day opened before the restart is still open");
  // the signed cookie of the first run is still good: the signing key lives in the file
  const again = (await get(port, "/admin?s=all", { headers: { host: HOST, cookie } })).body.toString();
  assert.match(again, /name="csrf" value="/, "the session survives the restart");
  assert.ok(!run.lines.some((l) => /error/i.test(l)), run.lines.join("\n"));
});

test("an empty or placeholder admin password keeps the panel closed; nothing from the environment but the known settings reaches the application", async (t) => {
  const dir = scratch(t);
  const config = configFor(dir, { PUBLIC_HOST: HOST, ADMIN_PASSWORD: "change-me-use-16-or-more-characters", HOME: "/root", SECRET_UNRELATED: "x", MAIL_RELAY_KEY: "k".repeat(32) });
  const { port, app } = await start(t, config);
  assert.deepEqual(Object.keys(app.env).sort(), ["ASSETS", "DB", "MAIL_RELAY_KEY", "SELF_HOSTED"], "only the settings that were given, plus the two bindings and the note that this is the self-hosted server");
  const r = await get(port, "/admin", { headers: { host: HOST } });
  assert.equal(r.status, 503, "the panel answers that it is closed");
  assert.ok(!/name="password"/.test(r.body.toString()), "no login form while there is no real password");
});
