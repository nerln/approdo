// The researcher's desk in the day panel: booking a free slot for someone (with or without an address) and moving a booking.
import test from "node:test";
import assert from "node:assert/strict";
import * as D from "../src/db.js";
import { addDays, addMinutes, SLOT_MINUTES } from "../src/slots.js";
import { ADMIN_TEXT_SETS } from "../src/admin_texts.js";
import { sendReminders } from "../src/mail.js";
import { C, DAY, MONDAY, NOW, RELAY, setup, relay, call, req, adminSession, adminGet, code } from "./helpers.mjs";

const T0 = C.defaultTimes[0], T1 = C.defaultTimes[1] || addMinutes(T0, SLOT_MINUTES);
const NEXT = addDays(DAY, 1);
const ready = async (extra = {}) => {
  const { env } = await setup(extra);
  if (!C.defaultTimes[1]) await D.addSlot(env.DB, DAY, T1);
  return { env, s: await adminSession(env) };
};
const post = (env, s, verb, fields = {}, opt = {}) =>
  call(env, req("/admin/do", { method: "POST", cookie: s.cookie, fields: { csrf: s.csrf, do: verb, day: DAY, ...fields } }), NOW, opt.fetchFn);
const rows = (env) => env.DB.raw.prepare("SELECT * FROM bookings ORDER BY created_at, date, time").all();
const who = { bk_name: "Ada", bk_email: "ada@example.org", bk_agree: "1" };

test("booking for someone: confirmed at once, the person gets the confirmation, the slot is taken", async () => {
  const { env, s } = await ready(RELAY);
  const m = relay();
  const r = await post(env, s, `add:${DAY}T${T0}`, who, { fetchFn: m.fn });
  assert.equal(r.status, 303);
  assert.equal(code(r), "add-ok");
  const [b] = rows(env);
  assert.deepEqual([b.name, b.email, b.status, b.date, b.time, b.expires_at], ["Ada", "ada@example.org", "confirmed", DAY, T0, null]);
  assert.equal(m.calls.length, 1, "one e-mail: to the person, no notice to the researcher who did it");
  assert.equal(m.calls[0].json.to, "ada@example.org");
  assert.ok(!r.headers.get("location").includes("ada"), "no name and no address in the URL");
  assert.equal((await post(env, s, `add:${DAY}T${T0}`, { ...who, bk_email: "eva@example.org" })).status, 400, "a taken slot is refused");
  assert.equal(rows(env).length, 1);
});

test("booking for someone without an address: nothing is sent, ever, and two such people do not clash", async () => {
  const { env, s } = await ready(RELAY);
  const m = relay();
  assert.equal(code(await post(env, s, `add:${DAY}T${T0}`, { ...who, bk_email: "" }, { fetchFn: m.fn })), "add-plain");
  assert.equal(code(await post(env, s, `add:${DAY}T${T1}`, { ...who, bk_name: "Bo", bk_email: "" }, { fetchFn: m.fn })), "add-plain");
  assert.equal(rows(env).length, 2);
  const html = await adminGet(env, s, `?day=${DAY}`);
  assert.ok(!html.includes('href="mailto:?subject'), "no link to write to nobody");
  assert.ok(!html.includes("none:"), "the internal key is never shown");
  const c = { db: env.DB, today: addDays(DAY, -1), nowMs: NOW.getTime(), fetchFn: m.fn };
  assert.equal((await sendReminders({ ...env, ...RELAY }, c)).total, 0, "no reminder to nobody");
  assert.equal(code(await post(env, s, `cancel:${rows(env)[0].id}`, {}, { fetchFn: m.fn })), "cancel-plain");
  assert.equal(m.calls.length, 0);
});

test("booking for someone: every mistake answers with the same form, filled in, and writes nothing", async () => {
  const { env, s } = await ready();
  for (const [change, field] of [[{ bk_name: "" }, "bk-name"], [{ bk_name: "a<b" }, "bk-name"], [{ bk_email: "nope" }, "bk-email"], [{ bk_agree: "" }, "bk_agree"]]) {
    const r = await post(env, s, `add:${DAY}T${T0}`, { ...who, ...change });
    const html = await r.text();
    assert.equal(r.status, 400, JSON.stringify(change));
    assert.ok(new RegExp(`<input[^>]*${field}"[^>]*aria-invalid="true"`).test(html), `${field} is marked`);
    assert.ok(html.includes('id="desk-err"'));
    if (!("bk_name" in change)) assert.ok(html.includes('value="Ada"'), "what was typed is still there");
    assert.ok(!html.includes("a<b"), "escaped");
  }
  assert.equal(rows(env).length, 0);
});

test("booking for someone keeps the rules: one live booking per address, once per study, only open slots, a valid csrf", async () => {
  const { env, s } = await ready();
  await post(env, s, `add:${DAY}T${T0}`, who);
  assert.equal((await post(env, s, `add:${DAY}T${T1}`, who)).status, 400);
  await D.setStatus(env.DB, rows(env)[0].id, "attended", ["confirmed"]);
  assert.equal((await post(env, s, `add:${DAY}T${T1}`, who)).status, 400, "already took part");
  assert.equal((await post(env, s, `add:${NEXT}T${T0}`, { ...who, bk_email: "" })).status, 400, "a closed day");
  assert.equal(code(await post(env, s, `add:${addDays(MONDAY, -1)}T${T0}`, who)), "bad-date");
  assert.equal((await post(env, s, `add:${DAY}T${T1}`, { ...who, bk_study: "nope", bk_email: "" })).status, 400, "a study that takes no bookings");
  assert.equal((await post(env, s, `add:${DAY}T${T1}`, { ...who, bk_email: "", csrf: "x" })).status, 403);
  assert.equal(rows(env).length, 1);
});

test("moving a booking: the old slot is free again, the person is told old and new, the reminder starts again", async () => {
  const { env, s } = await ready(RELAY);
  const m = relay();
  await D.openDay(env.DB, NEXT, [T0]);
  await post(env, s, `add:${DAY}T${T0}`, who, { fetchFn: m.fn });
  const b = rows(env)[0];
  env.DB.raw.prepare("UPDATE bookings SET reminded = 1").run();
  const form = await adminGet(env, s, `?day=${DAY}&mv=${b.id}`);
  assert.ok(form.includes(`value="${NEXT}T${T0}"`) && !form.includes(`<option value="${DAY}T${T0}"`), "the free slots, not its own");
  const r = await post(env, s, `move:${b.id}`, { move_from: `${DAY}T${T0}`, move_to: `${NEXT}T${T0}`, [`note_${b.id}`]: "See you <there>" }, { fetchFn: m.fn });
  assert.equal(code(r), "move-ok");
  const a = rows(env)[0];
  assert.deepEqual([a.date, a.time, a.status, a.reminded, a.token], [NEXT, T0, "confirmed", 0, b.token]);
  const mail = m.calls.at(-1).json;
  assert.equal(mail.to, "ada@example.org");
  assert.ok(mail.text.includes(`/ics/${b.token}`) && mail.text.includes(`/x/${b.token}`) && mail.text.includes("See you <there>"));
  assert.ok(mail.html.includes("See you &lt;there&gt;"));
  const log = env.DB.raw.prepare("SELECT kind, ok FROM mail_log ORDER BY id DESC LIMIT 1").get();
  assert.deepEqual({ ...log }, { kind: "moved", ok: 1 });
  assert.equal(code(await post(env, s, `add:${DAY}T${T0}`, { ...who, bk_name: "Bo", bk_email: "" }, { fetchFn: m.fn })), "add-plain", "the old slot can be booked");
});

test("moving refuses a taken slot, a closed one, a stale form and a booking that is not confirmed; nothing changes", async () => {
  const { env, s } = await ready();
  await post(env, s, `add:${DAY}T${T0}`, who);
  await post(env, s, `add:${DAY}T${T1}`, { ...who, bk_name: "Bo", bk_email: "" });
  const [a] = rows(env).filter((x) => x.time === T0);
  const move = (to, from = `${DAY}T${T0}`) => post(env, s, `move:${a.id}`, { move_from: from, move_to: to });
  await D.openDay(env.DB, NEXT, [T0]);
  assert.equal(code(await move(`${DAY}T${T1}`)), "move-taken");
  assert.equal(code(await move(`${addDays(DAY, 5)}T${T0}`)), "move-taken");
  assert.equal(code(await move(`${NEXT}T${T0}`, `${DAY}T${T1}`)), "move-taken", "a form drawn before another move");
  assert.equal(code(await move("garbage")), "move-taken");
  await D.setStatus(env.DB, a.id, "cancelled", ["confirmed"]);
  assert.equal(code(await move(`${NEXT}T${T0}`)), "state");
  assert.equal(rows(env).find((x) => x.id === a.id).date, DAY);
});

test("an address without links gets the move without any link", async () => {
  const { env, s } = await ready({ ...RELAY, NOLINK_DOMAINS: "example.edu" });
  const m = relay();
  await post(env, s, `add:${DAY}T${T0}`, { ...who, bk_email: "ada@example.edu" }, { fetchFn: m.fn });
  const b = rows(env)[0];
  await post(env, s, `move:${b.id}`, { move_from: `${DAY}T${T0}`, move_to: `${DAY}T${T1}` }, { fetchFn: m.fn });
  const mail = m.calls.at(-1).json;
  assert.ok(!/https?:|href|www\./i.test(mail.text + mail.html));
});

test("the desk texts exist in the three languages of the panel, with the same keys", () => {
  const k = (l) => Object.keys(ADMIN_TEXT_SETS[l].desk).sort();
  assert.deepEqual(k("en"), k("es"));
  assert.deepEqual(k("en"), k("it"));
});

test("a booking that is moved or cancelled while the reminders go out gets no reminder of the old slot, and the right one later", async () => {
  const { env, s } = await ready(RELAY);
  await D.openDay(env.DB, NEXT, [T0]);
  const quiet = relay();
  await post(env, s, `add:${DAY}T${T0}`, who, { fetchFn: quiet.fn });
  await post(env, s, `add:${DAY}T${T1}`, { ...who, bk_name: "Bo", bk_email: "bo@example.org" }, { fetchFn: quiet.fn });
  const bo = rows(env).find((x) => x.name === "Bo");
  const sent = [];
  const slow = async (url, init) => {
    const m = JSON.parse(init.body); sent.push(m);
    if (sent.length === 1) assert.ok(await D.moveBooking(env.DB, bo, NEXT, T0)); // the researcher moves the second one meanwhile
    return new Response(JSON.stringify({ ok: true }));
  };
  const c = (today) => ({ db: env.DB, today, nowMs: NOW.getTime(), fetchFn: slow });
  await sendReminders(env, c(addDays(DAY, -1)));
  assert.deepEqual(sent.map((m) => m.to), ["ada@example.org"]);
  await sendReminders(env, c(DAY));
  assert.deepEqual(sent.map((m) => m.to), ["ada@example.org", "bo@example.org"], "the reminder of the new slot goes out the day before it");
});

test("who cancelled is written down, and only a cancellation of the lab offers the message to send", async () => {
  const { env, s } = await ready();
  await post(env, s, `add:${DAY}T${T0}`, who);
  await post(env, s, `add:${DAY}T${T1}`, { ...who, bk_name: "Bo", bk_email: "bo@example.org" });
  const [a, b] = rows(env).sort((x, y) => x.time.localeCompare(y.time));
  await call(env, req(`/x/${a.token}`, { method: "POST" }));
  await post(env, s, `cancel:${b.id}`);
  const h = await adminGet(env, s, `?day=${DAY}`);
  const line = (name) => new RegExp(`<li class="now-row">(?:(?!</li>).)*<strong>${name}</strong>(?:(?!</li>).)*</li>`).exec(h.split('class="cancelled"')[1])[0];
  assert.ok(!line("Ada").includes("&amp;body="), "the person knows: no apology to send");
  assert.ok(line("Bo").includes("&amp;body="));
});

test("nobody is booked from the desk while the site holds the sample values, and a session that is over sends nothing", async () => {
  const { env, s } = await ready(RELAY);
  const m = relay();
  const { handle } = await import("../src/app.js");
  if (C.unconfigured.length) {
    const r = await handle(req("/admin/do", { method: "POST", cookie: s.cookie, fields: { csrf: s.csrf, do: `add:${DAY}T${T0}`, day: DAY, ...who } }), env, { now: NOW, fetchFn: m.fn });
    assert.equal(code(r), "unconfigured");
    assert.equal(rows(env).length, 0);
  }
  const late = new Date(`${DAY}T22:30:00Z`);
  const s2 = await adminSession(env, late);
  const r = await call(env, req("/admin/do", { method: "POST", cookie: s2.cookie, fields: { csrf: s2.csrf, do: `add:${DAY}T${T0}`, day: DAY, ...who } }), late, m.fn);
  if (code(r) !== "bad-date") assert.equal(code(r), "add-over");
  assert.equal(m.calls.length, 0);
});

test("the slip for a person without e-mail: the slot, a code that opens the booking, the message to copy; only for who is signed in", async () => {
  const { qrSvg } = await import("../src/qr.js");
  const { T } = await import("../src/i18n.js");
  const { BASE, LANGS } = await import("./helpers.mjs");
  for (const lang of LANGS) {
    const { env, s } = await ready(RELAY);
    await post(env, s, `add:${DAY}T${T0}`, { ...who, bk_name: "A <b>", bk_email: "", bk_lang: lang }).catch(() => {});
    await post(env, s, `add:${DAY}T${T0}`, { ...who, bk_email: "", bk_lang: lang });
    await post(env, s, `add:${DAY}T${T1}`, { ...who, bk_name: "Bo", bk_email: "bo@example.org" }, { fetchFn: relay().fn });
    const [a, b] = rows(env).sort((x, y) => x.time.localeCompare(y.time));
    const panel = await adminGet(env, s, `?day=${DAY}`);
    assert.ok(panel.includes(`/admin/slip?id=${a.id}`) && !panel.includes(`/admin/slip?id=${b.id}`), "only where no e-mail goes");
    const get = (id, cookie = s.cookie) => call(env, req(`/admin/slip?id=${id}`, { cookie }));
    const r = await get(a.id), h = await r.text();
    assert.equal(r.status, 200);
    const url = `${BASE}/c/${a.token}?lang=${lang}`;
    assert.ok(h.includes(qrSvg(url, T[lang].slipH)), "the code opens this booking");
    assert.ok(new RegExp(`<textarea[^>]*>[^<]*Ada[^<]*${T0}[^<]*/c/${a.token}`).test(h), "and so does the message");
    assert.ok(!h.includes(T[lang].slipQuest), "no questionnaire, no word about it");
    assert.equal((await call(env, req(`/c/${a.token}?lang=${lang}`))).status, 200);
    assert.equal((await get("nope")).status, 404);
    assert.equal((await call(env, req(`/admin/slip?id=${a.id}`))).status, 303);
    await D.cancelBooking(env.DB, a.id, "lab");
    assert.equal((await get(a.id)).status, 404, "a cancelled booking has no slip");
  }
});
