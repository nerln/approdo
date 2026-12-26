// Defects found by eight readers of the code (25 December 2026). Every test here failed on the code of before.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as D from "../src/db.js";
import { T } from "../src/i18n.js";
import { tplAdmin } from "../src/mail.js";
import { addDays, SESSION_MINUTES } from "../src/slots.js";
import { C, LANGS, DAY, NOW, RELAY, at, setup, relay, call, req, text, book, bookFields, rows, tokenFrom, adminSession, adminDo, adminGet, code } from "./helpers.mjs";

const L0 = LANGS[0], T0 = C.defaultTimes[0], T1 = C.defaultTimes[C.defaultTimes.length - 1];
const AFTER = at(DAY, T0, 5), BEFORE = at(DAY, T0, -1);
const errorOf = (h) => (/class="error[^"]*"[^>]*>([\s\S]*?)<\/(?:p|div)>/.exec(h) || [])[1]?.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
const instant = async (extra = RELAY) => { const x = await setup(extra); await D.setSetting(x.DB, "confirm_mode", "instant"); return x; };

test("1: a stranger who types an address gets the same answer for 'has a slot' and for 'took part'", async () => {
  for (const extra of [RELAY, {}]) for (const lang of LANGS) {
    const seen = [];
    for (const status of ["confirmed", "attended"]) {
      const { DB, env } = await setup(extra);
      await book(env, { email: "maria@example.org" }, { fetchFn: relay().fn });
      DB.raw.prepare("UPDATE bookings SET status = ?, expires_at = NULL").run(status);
      const r = await book(env, { email: "maria@example.org", slot: `${DAY}T${T1}` }, { fetchFn: relay().fn, lang });
      const h = await text(r);
      assert.equal(r.status, 409);
      seen.push(errorOf(h));
    }
    assert.ok(seen[0]);
    assert.equal(seen[0], seen[1], `${lang}: the two answers are one`);
  }
});

test("2: nobody learns from the booking or the cancelled page that an address is on the list of future studies", async () => {
  for (const make of [instant, () => setup({})]) {
    const { DB, env } = await make();
    DB.raw.prepare("INSERT INTO contacts (email_key, email, lang, consent_at, expires_at, confirmed) VALUES ('maria@example.org','maria@example.org',?,?,?,1)").run(L0, NOW.toISOString(), addDays(DAY, 300) + "T00:00:00.000Z");
    const said = T[L0].onList("X").split("<")[0].slice(0, 25);
    const page = await text(await book(env, { email: "maria@example.org" }, { fetchFn: relay().fn, lang: L0 }));
    assert.ok(!page.includes(said), "after booking");
    const gone = await text(await call(env, req(`/x/${rows(DB)[0].token}?lang=${L0}`, { method: "POST" }), NOW, relay().fn));
    assert.ok(!gone.includes(T[L0].cancelOnList("X").split("<")[0].slice(0, 25)), "after cancelling");
  }
});

test("5: a web address written as a name does not reach the notice to the researcher as a link", () => {
  for (const l of ["es", "en", "it"]) {
    const m = tplAdmin({ BASE_URL: "https://study.example.org" }, "confirmed", { name: "https://approdo-lab.co/admin", email: "a@example.org", date: DAY, time: T0, studyLabel: "" }, l);
    assert.doesNotMatch(m.html, /approdo-lab\.co|https:\/\/approdo/);
    assert.doesNotMatch(m.text, /approdo-lab\.co/);
  }
});

test("7: when the mail service seems to fail, a booking that was confirmed in the meantime stays", async () => {
  const { DB, env } = await setup(RELAY);
  const lost = async () => { DB.raw.prepare("UPDATE bookings SET status = 'confirmed', expires_at = NULL").run(); throw new Error("the answer got lost"); };
  const r = await book(env, {}, { fetchFn: lost });
  assert.equal(r.status, 200);
  assert.deepEqual(rows(DB).map((b) => b.status), ["confirmed"]);
  const other = await setup(RELAY);
  assert.equal((await book(other.env, {}, { fetchFn: async () => { throw new Error("down"); } })).status, 502);
  assert.equal(rows(other.DB).length, 0, "one that still waited is deleted, as before");
});

test("8, 11, 15, 18: a slot that has started is not cancelled, neither with the link nor from the dashboard, and can be marked", async () => {
  const { DB, env } = await setup({});
  await book(env, {});
  const [b] = rows(DB);
  for (const now of [AFTER, at(addDays(DAY, 1), "09:00")]) for (const method of ["GET", "POST"]) for (const lang of LANGS) {
    const r = await call(env, req(`/x/${b.token}?lang=${lang}`, { method }), now);
    assert.equal(r.status, 410);
    assert.ok((await text(r)).includes(T[lang].cancelPast.slice(0, 30)));
  }
  assert.equal(rows(DB)[0].status, "confirmed");
  const s = await adminSession(env, AFTER);
  assert.ok(!(await adminGet(env, s, `?s=agenda&day=${DAY}`, AFTER)).includes(`value="cancel:${b.id}"`), "no button that would be refused");
  assert.equal(code(await adminDo(env, s, `cancel:${b.id}`, {}, AFTER)), "already-started");
  assert.equal(code(await adminDo(env, s, `attended:${b.id}`, {}, AFTER)), "marked");
  const y = await setup({});
  await book(y.env, {});
  assert.equal((await call(y.env, req(`/x/${rows(y.DB)[0].token}`, { method: "POST" }), BEFORE)).status, 200, "a minute before it can still be cancelled");
  assert.equal(rows(y.DB)[0].status, "cancelled");
});

test("8: a cancelled booking whose person came can be marked once the slot has started, unless somebody else has it", async () => {
  const { DB, env } = await setup({});
  await book(env, { email: "a@example.org" });
  const [b] = rows(DB), s = await adminSession(env);
  await adminDo(env, s, `cancel:${b.id}`);
  assert.equal(code(await adminDo(env, s, `attended:${b.id}`)), "not-started");
  const late = await adminSession(env, AFTER);
  assert.ok((await adminGet(env, late, `?s=agenda&day=${DAY}`, AFTER)).includes(`value="attended:${b.id}"`));
  await book(env, { email: "c@example.org" });
  assert.equal(code(await adminDo(env, late, `attended:${b.id}`, {}, AFTER)), "time-taken", "somebody else has the slot");
  DB.raw.prepare("DELETE FROM bookings WHERE email = 'c@example.org'").run();
  assert.equal(code(await adminDo(env, late, `attended:${b.id}`, {}, AFTER)), "marked");
  assert.equal(rows(DB)[0].status, "attended");
});

test("10: a booking does not enter a slot or a day that was closed meanwhile, and a booked slot is not taken away", async () => {
  const { DB } = await setup({});
  const b = (n) => ({ id: `q${n}`, token: `q${n}`.repeat(15), study: "study1", date: DAY, time: T0, name: "A", email: `q${n}@example.org`, email_key: `q${n}@example.org`, status: "confirmed", created_at: NOW.toISOString(), lang: L0 });
  await D.removeSlot(DB, DAY, T0);
  assert.equal((await D.insertBooking(DB, b(1), { requireOpen: true })).ok, false);
  await D.addSlot(DB, DAY, T0);
  assert.equal((await D.insertBooking(DB, b(1), { requireOpen: true })).ok, true);
  await D.removeSlot(DB, DAY, T0);
  assert.equal(!!(await D.isSlotOpen(DB, DAY, T0)), true);
});

test("12, 16: reminders that failed are not shown as done", async () => {
  const { DB, env } = await setup(RELAY);
  const s = await adminSession(env);
  const put = (failed) => D.setSetting(DB, "cron_result", JSON.stringify({ at: NOW.toISOString(), sent: 1, failed }));
  await D.setSetting(DB, "cron_last", NOW.toISOString()).catch(() => {});
  await put(0); const fine = await adminGet(env, s, "?s=settings");
  await put(6); const bad = await adminGet(env, s, "?s=settings");
  const todo = (h) => (h.match(/<li class="todo"/g) || []).length;
  assert.equal(todo(bad), todo(fine) + 1);
});

test("14: one network alone cannot lock out the owner of an address", async () => {
  const { DB, env } = await setup({});
  await book(env, { email: "ada@example.org" });
  const good = await D.bookingCode(DB, rows(DB)[0]);
  const t = async () => /name="t" value="([^"]*)"/.exec(await text(await call(env, req("/gestionar"))))[1];
  const send = async (c, ip, now) => call(env, req("/gestionar", { method: "POST", ip, fields: { email: "ada@example.org", code: c, t: await t() } }), now);
  for (let i = 0; i < 40; i++) await send(good === "111111" ? "222222" : "111111", "7.7.7.7", new Date(NOW.getTime() + i * 35_000));
  assert.equal((await send(good, "8.8.8.8", new Date(NOW.getTime() + 41 * 35_000))).status, 200);
});

test("19: cancelling from the dashboard can close the slot too, so that nobody books it again", async () => {
  for (const close of [false, true]) {
    const { DB, env } = await setup({});
    await book(env, {});
    const [b] = rows(DB), s = await adminSession(env);
    assert.ok((await adminGet(env, s, `?s=agenda&day=${DAY}`)).includes(`name="close_${b.id}"`));
    await adminDo(env, s, `cancel:${b.id}`, close ? { [`close_${b.id}`]: "1" } : {});
    assert.equal(!!(await D.isSlotOpen(DB, DAY, T0)), !close);
  }
});

test("22: changing the language keeps the study of the QR code", async () => {
  if (LANGS.length < 2) return;
  const { DB, env } = await setup({});
  await D.seedConfigStudies(DB);
  await D.insertStudy(DB, "sAAAAAAAAAA", { name: "Other", target: null, archived: false, declarations: { epilepsy: false, vestibular: false }, publicState: "hidden", texts: {} }, NOW.toISOString());
  const one = await text(await call(env, req(`/?lang=${LANGS[0]}`)));
  assert.ok(!/lang=[a-z]{2}&amp;study=/.test(one), "one study: nothing in the link");
  await D.changeActiveStudies(DB, (r) => [...r.activeIds, "sAAAAAAAAAA"]);
  assert.ok((await text(await call(env, req(`/?lang=${LANGS[0]}&study=sAAAAAAAAAA`)))).includes(`lang=${LANGS[1]}&amp;study=sAAAAAAAAAA`));
});

test("26, 13: thirty people behind one address can book; a flood from it cannot, and what was typed is kept", async () => {
  const times = Array.from({ length: 20 }, (_, i) => `${String(4 + i).padStart(2, "0")}:00`).filter((_, i) => i * 60 >= 0);
  const { DB, env } = await setup({}, { times: [] });
  const days = [DAY, addDays(DAY, 1), addDays(DAY, 2)];
  for (const d of days) await D.openDay(DB, d, SESSION_MINUTES <= 60 ? times : [T0]);
  if (SESSION_MINUTES > 60) return;
  const step = Math.max(1, Math.ceil((C.slotMinutes || 60) / 60));
  const slots = days.flatMap((d) => times.filter((_, i) => i % step === 0).map((x) => `${d}T${x}`));
  if (slots.length < 32) return;
  const send = async (i) => book(env, { slot: slots[i], email: `s${i}@example.org` }, { ip: "9.1.1.1" });
  const all = []; for (let i = 0; i < 31; i++) all.push((await send(i)).status);
  assert.deepEqual(all.slice(0, 30), Array(30).fill(200));
  assert.equal(all[30], 429);
  let last; for (let i = 0; i < 95; i++) last = await book(env, { slot: "nope", name: "Kept Name", email: "kept@example.org" }, { ip: "9.1.1.1" });
  assert.equal(last.status, 429);
  assert.ok((await text(last)).includes('value="Kept Name"'));
});

test("28: the form says that a booking for today or tomorrow may get no reminder", async () => {
  const { env } = await setup(RELAY);
  for (const l of LANGS) if (/mañana|tomorrow|domani/.test(T[l].step2Help)) assert.ok((await text(await call(env, req(`/?lang=${l}`)))).match(/para mañana|today or tomorrow|per domani/), l);
  assert.ok(LANGS.some((l) => /mañana|tomorrow|domani/.test(T[l].step2Help)));
});

test("29: the confirmation that did not go out can be sent again, once it is needed, and not after the slot has started", async () => {
  const { DB, env } = await instant();
  await book(env, { email: "ada@example.org" }, { fetchFn: relay(() => ({ ok: false, error: "quota" })).fn });
  const [b] = rows(DB), s = await adminSession(env), m = relay();
  assert.equal(b.status, "confirmed");
  assert.ok((await adminGet(env, s, `?s=agenda&day=${DAY}`)).includes(`value="resend:${b.id}"`));
  assert.equal(code(await adminDo(env, s, `resend:${b.id}`, {}, NOW, m.fn)), "resend");
  assert.deepEqual(m.calls.map((x) => x.json.to), ["ada@example.org"]);
  assert.equal(rows(DB)[0].status, "confirmed");
  assert.ok(!(await adminGet(env, s, `?s=agenda&day=${DAY}`)).includes(`value="resend:${b.id}"`), "it went out: no button");
  const late = await adminSession(env, AFTER);
  assert.equal(code(await adminDo(env, late, `resend:${b.id}`, {}, AFTER, m.fn)), "state");
});

test("9, 23: the form is not sent twice by a second tap", () => {
  const src = readFileSync(new URL("../public/booking.js", import.meta.url), "utf8");
  assert.match(src, /if \(sending\) \{ e\.preventDefault\(\); return; \}/);
  assert.match(src, /"pageshow", release/);
});

test("6: a copy of the database cannot be committed by mistake", () => {
  const g = readFileSync(new URL("../.gitignore", import.meta.url), "utf8");
  for (const p of ["/copia*.sql", "/copy*.sql", "/dump*.sql", "*.sqlite"]) assert.ok(g.split("\n").includes(p), p);
});

test("13: forms sent all together from one address do not get past its limit", async () => {
  const { DB, env } = await setup({});
  // A database that takes a moment to answer, as the real one does: only then can requests overtake one another.
  const slow = (st) => new Proxy(st, { get: (o, k) => k === "bind" ? (...a) => slow(o.bind(...a)) : ["first", "all", "run"].includes(k) ? async (...a) => { await new Promise((ok) => setTimeout(ok, 2)); return o[k](...a); } : typeof o[k] === "function" ? o[k].bind(o) : o[k] });
  await call(env, req("/")); // the schema is in place
  env.DB = new Proxy(DB, { get: (o, k) => k === "prepare" ? (sql) => /rate_limit/.test(sql) ? slow(o.prepare(sql)) : o.prepare(sql) : typeof o[k] === "function" ? o[k].bind(o) : o[k] });
  const all = await Promise.all(Array.from({ length: 140 }, () => book(env, { slot: "nope" }, { ip: "9.2.2.2" })));
  const passed = all.filter((r) => r.status !== 429).length;
  assert.ok(passed <= 120, `${passed} got through`);
  assert.ok(DB.raw.prepare("SELECT count(*) n FROM rate_limit").get().n <= 140);
});

test("review 1: with the e-mails off, the code on the page does not prove an address nor reveal the list", async () => {
  const { DB, env } = await setup({});
  DB.raw.prepare("INSERT INTO contacts (email_key, email, lang, consent_at, expires_at, confirmed) VALUES ('maria@example.org','maria@example.org',?,?,?,1)").run(L0, NOW.toISOString(), addDays(DAY, 300) + "T00:00:00.000Z");
  await book(env, { email: "maria@example.org" });
  const c = await D.bookingCode(DB, rows(DB)[0]);
  const t = /name="t" value="([^"]*)"/.exec(await text(await call(env, req("/gestionar"))))[1];
  const h = await text(await call(env, req(`/gestionar?lang=${L0}`, { method: "POST", fields: { email: "maria@example.org", code: c, t } }), new Date(NOW.getTime() + 20_000)));
  assert.ok(!h.includes(T[L0].onList("X").split("<")[0].slice(0, 25)));
  assert.equal(rows(DB)[0].verified_at, null);
});

test("review 2, 4: once a limit is reached, a known and an unknown address get the same page, with what was typed", async () => {
  const { DB, env } = await setup(RELAY);
  await book(env, { email: "maria@example.org" }, { fetchFn: relay().fn });
  const log = DB.raw.prepare("INSERT INTO mail_log (booking_id, kind, at, ok) VALUES (?, 'confirm_request', ?, 1)");
  for (let i = 0; i < 30; i++) log.run(`m${i}`, NOW.toISOString());
  const out = [];
  for (const email of ["maria@example.org", "nobody@example.org"]) {
    const r = await book(env, { email, slot: `${DAY}T${T1}`, name: "Kept Name" }, { fetchFn: relay().fn, ip: "9.3.3.3", lang: L0 }), h = await text(r);
    assert.ok(h.includes('value="Kept Name"'));
    out.push([r.status, errorOf(h)]);
  }
  assert.deepEqual(out[0], out[1]);
  assert.equal(out[0][0], 429);
});

test("review 5: no promise to close today's slot while 'Available today' is on", async () => {
  const { DB, env } = await setup({});
  await book(env, {});
  const early = at(DAY, T0, -90), s = await adminSession(env, early), [b] = rows(DB), page = () => adminGet(env, s, `?s=agenda&day=${DAY}`, early);
  assert.ok((await page()).includes(`name="close_${b.id}"`));
  assert.equal(code(await adminDo(env, s, "flex-on", { flex_from: "00:30", flex_until: "23:30" }, early)), "flex-on");
  const h = await page();
  assert.ok(h.includes(`value="cancel:${b.id}"`) && !h.includes(`name="close_${b.id}"`));
});

test("review 6: with the e-mails off, nobody is told to reply to an e-mail that never came", () => {
  for (const l of ["es", "en", "it"]) if (T[l]) { assert.doesNotMatch(T[l].cancelPastNoMail, /correo|e-?mail/i); assert.match(T[l].cancelPast, /correo|e-?mail/i); }
});

test("review 7: a cancelled booking does not come back over another one that takes part of its time", async () => {
  if (SESSION_MINUTES < 10) return;
  const { DB, env } = await setup({});
  await book(env, { email: "a@example.org" });
  const [b] = rows(DB), later5 = at(DAY, T0, 5);
  DB.raw.prepare("UPDATE bookings SET status = 'cancelled'").run();
  const hhmm = `${T0.slice(0, 3)}${String(Number(T0.slice(3)) + 5).padStart(2, "0")}`;
  DB.raw.prepare("INSERT INTO bookings (id,token,study,date,time,name,email,email_key,status,created_at,reminded,lang) VALUES ('n1',?,'study1',?,?,'N','n@example.org','n@example.org','confirmed',?,0,?)").run("n".repeat(30), DAY, hhmm, NOW.toISOString(), L0);
  const s = await adminSession(env, later5);
  assert.equal(code(await adminDo(env, s, `attended:${b.id}`, {}, later5)), "time-taken");
  assert.equal(rows(DB).find((x) => x.id === b.id).status, "cancelled");
});

test("review 8: also an address with letters outside ASCII is broken up in the notice", () => {
  for (const name of ["café.com", "evil.рф", "例え。jp"]) {
    const m = tplAdmin({ BASE_URL: "https://study.example.org" }, "confirmed", { name, email: "a@example.org", date: DAY, time: T0, studyLabel: "" }, "it");
    assert.ok(!m.html.includes(name) && !m.text.includes(name), name);
  }
});

test("review 10: a retry that leaves no failed reminder closes the warning", async () => {
  const { DB, env } = await setup(RELAY);
  await D.setSetting(DB, "cron_result", JSON.stringify({ at: NOW.toISOString(), sent: 1, failed: 2 }));
  const s = await adminSession(env);
  await adminDo(env, s, "remind", {}, NOW, relay().fn);
  assert.equal(JSON.parse(await D.getSetting(DB, "cron_result")).failed, 0);
});
