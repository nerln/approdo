// The features of 0.5.0 through the HTTP server on the SQLite file: the admin script that goes with the calendar, several days opened
// in one request, the admin language chosen in the Settings, and several studies open at the same time. They need no code of their
// own in server/: this test pins that the server hands them to the application as they are.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { openD1 } from "../server/d1.mjs";
import * as D from "../src/db.js";
import { addDays, nowLocal, DAYS_AHEAD } from "../src/slots.js";
import { C, PW } from "./helpers.mjs";
import { scratch, configFor, start, get } from "./server_helpers.mjs";

const HOST = "approdo.example.org";
const FORM = { host: HOST, "content-type": "application/x-www-form-urlencoded" };
const post = (fields) => ({ method: "POST", headers: FORM, body: new URLSearchParams(fields).toString() });

async function login(port) {
  const page = (await get(port, "/admin", { headers: { host: HOST } })).body.toString();
  const t0 = /name="t" value="([^"]+)"/.exec(page)?.[1];
  const r = await get(port, "/admin/login", post({ password: PW, t: t0 }));
  const cookie = String(r.headers["set-cookie"]).split(";")[0];
  const panel = (await get(port, "/admin?s=all", { headers: { host: HOST, cookie } })).body.toString();
  return { cookie, csrf: /name="csrf" value="([^"]+)"/.exec(panel)?.[1], panel };
}
const act = (port, s, fields) => get(port, "/admin/do", { method: "POST", headers: { ...FORM, cookie: s.cookie }, body: new URLSearchParams([["csrf", s.csrf], ...Object.entries(fields)]).toString() });
const adminPage = async (port, s, qs = "") => (await get(port, `/admin?s=all${qs}`, { headers: { host: HOST, cookie: s.cookie } })).body.toString();

test("the admin script of the calendar is served as it is in public/, with a type and an ETag, and the calendar page links it", async (t) => {
  const { port } = await start(t, configFor(scratch(t), { PUBLIC_HOST: HOST, ADMIN_PASSWORD: PW }));
  const js = await get(port, "/admin.js", { headers: { host: HOST } });
  assert.equal(js.status, 200);
  assert.match(js.headers["content-type"], /text\/javascript/);
  assert.equal(js.body.toString(), readFileSync(new URL("../public/admin.js", import.meta.url), "utf8"));
  assert.ok(js.headers.etag);
  assert.equal((await get(port, "/admin.js", { headers: { host: HOST, "if-none-match": js.headers.etag } })).status, 304);
  assert.equal((await get(port, "/admin.css", { headers: { host: HOST } })).status, 200);
  const s = await login(port);
  assert.match(await adminPage(port, s), /<script[^>]+src="\/admin\.js"/, "the calendar section sends the script");
  assert.ok(js.body.toString().includes("cal-form"), "the script is the one that drives the calendar form");
});

test("several days opened and closed in one request, through the server; the days are on the file", async (t) => {
  const dir = scratch(t);
  const config = configFor(dir, { PUBLIC_HOST: HOST, ADMIN_PASSWORD: PW });
  const { port } = await start(t, config);
  const s = await login(port);
  const base = nowLocal(new Date()).date;
  const first = Math.min(Math.max(3, Math.ceil(C.minNoticeHours / 24) + 1), DAYS_AHEAD - 5);
  const dates = [first, first + 2, first + 4].map((n) => addDays(base, n));
  const body = new URLSearchParams([["csrf", s.csrf], ["do", "days-open"], ["day", dates[0]], ...dates.map((d) => ["d", d])]).toString();
  const r = await get(port, "/admin/do", { method: "POST", headers: { ...FORM, cookie: s.cookie }, body });
  assert.equal(r.status, 303);
  assert.match(r.headers.location, /m=days-open/);
  assert.match(r.headers.location, /n=3/);
  const db = openD1(config.dbPath);
  t.after(() => db.close());
  assert.deepEqual(await D.openDays(db, dates[0], dates[2]), dates);
  const body2 = new URLSearchParams([["csrf", s.csrf], ["do", "days-close"], ["day", dates[0]], ["d", dates[1]]]).toString();
  const c = await get(port, "/admin/do", { method: "POST", headers: { ...FORM, cookie: s.cookie }, body: body2 });
  assert.match(c.headers.location, /m=days-close/);
  assert.deepEqual(await D.openDays(db, dates[0], dates[2]), [dates[0], dates[2]]);
});

test("the admin language is a setting on the file: the panel follows it at once and after a restart; the login page keeps the configured one", async (t) => {
  const dir = scratch(t);
  const config = configFor(dir, { PUBLIC_HOST: HOST, ADMIN_PASSWORD: PW });
  let run = await start(t, config);
  let s = await login(run.port);
  const lang = (html) => /<html[^>]*lang="([^"]+)"/.exec(html)?.[1];
  assert.equal(lang(await adminPage(run.port, s)), C.adminLanguage, "no setting: the language of site.config.js, as before");
  const other = C.adminLanguage === "en" ? "it" : "en";
  const r = await act(run.port, s, { do: `admin-lang:${other}` });
  assert.match(r.headers.location, /m=admin-lang/);
  assert.equal(lang(await adminPage(run.port, s)), other);
  const db = openD1(config.dbPath);
  t.after(() => db.close());
  assert.equal(await D.getSetting(db, "admin_lang"), other);
  assert.equal((await act(run.port, s, { do: "admin-lang:xx" })).headers.location.includes("m=denied"), true, "an unknown language is refused");
  await run.app.shutdown("restart");
  run = await start(t, config);
  assert.equal(lang(await adminPage(run.port, s)), other, "the choice survives a restart");
  assert.equal(lang((await get(run.port, "/admin", { headers: { host: HOST } })).body.toString()), C.adminLanguage, "the login page keeps the configured language");
  assert.ok(!run.lines.some((l) => /error/i.test(l)), run.lines.join("\n"));
});

test("several studies open at the same time: the setting active_studies is written through the server and the panel shows both as open", async (t) => {
  const dir = scratch(t);
  const config = configFor(dir, { PUBLIC_HOST: HOST, ADMIN_PASSWORD: PW });
  const { port } = await start(t, config);
  const s = await login(port);
  const ids = [];
  for (const name of ["Prova Uno", "Prova Due"]) {
    const r = await act(port, s, { do: "study-new", s: "studies" });
    const id = new URL(r.headers.location, "https://x.invalid").searchParams.get("st");
    assert.ok(id, "a new study");
    ids.push(id);
    const fields = { do: `study-save:${id}`, s: "studies", name, target: "" };
    for (const l of C.languages) Object.assign(fields, { [`title_${l}`]: `${name} ${l}`, [`lead_${l}`]: "", [`does_${l}`]: `Does ${name}`, [`reqs_${l}`]: "" });
    assert.match((await act(port, s, fields)).headers.location, /m=study-saved/);
  }
  const db = openD1(config.dbPath);
  t.after(() => db.close());
  assert.equal(await D.getSetting(db, "active_studies"), null, "nothing changed until the researcher opens a study");
  for (const id of ids) assert.match((await act(port, s, { do: `study-open:${id}`, s: "studies" })).headers.location, /m=study-opened/);
  const reg = await D.getRegistry(db);
  assert.equal(reg.activeIds.length >= 2, true);
  for (const id of ids) assert.ok(reg.activeIds.includes(id));
  // the panel offers "not open" for each of them, so both are open (the choice step of the public form is not rendered while the example
  // configuration still has placeholder values; many_studies.test.mjs covers it through handle(), which is what the server calls)
  const panel = await adminPage(port, s, "&s=studies");
  for (const id of ids) assert.ok(panel.includes(`value="study-close:${id}"`), `${id} can be closed, so it is open`);
});
