// Opening and closing SEVERAL CHOSEN DAYS at once (the days-open and days-close verbs of the admin calendar): one POST, one batch,
// every date checked like the single-day verbs, and the calendar form that sends it works with no JavaScript.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as D from "../src/db.js";
import { addDays, DAYS_AHEAD, BULK_DAYS_MAX, dayMonth } from "../src/slots.js";
import { ADMIN_TEXT_SETS } from "../src/admin_texts.js";
import { C, MONDAY, NOW, setup, call, req, adminSession, adminDo, adminGet, code } from "./helpers.mjs";

const TODAY = MONDAY;
const day = (n) => addDays(TODAY, n);
// A POST with a repeated field "d", as the calendar form sends it.
const bulk = (env, s, verb, dates, { csrf = s.csrf, extra = [] } = {}) =>
  call(env, req("/admin/do", { method: "POST", cookie: s.cookie, fields: [...(csrf === null ? [] : [["csrf", csrf]]), ["do", verb], ["day", day(1)], ...dates.map((d) => ["d", d]), ...extra] }));
const params = (r) => new URL(r.headers.get("location"), "https://x.invalid").searchParams;
const openDates = (DB) => DB.raw.prepare("SELECT date FROM days ORDER BY date").all().map((r) => r.date);
const slotsOf = (DB, date) => DB.raw.prepare("SELECT time FROM day_slots WHERE date = ? ORDER BY time").all(date).map((r) => r.time);
let k = 0;
function insert(DB, o = {}) {
  k++;
  const b = { id: `bulk${k}`, date: day(1), time: C.defaultTimes[0], name: "Test Person", email: `bulk${k}@example.org`, status: "confirmed", lang: C.languages[0], study: "study1", ...o };
  DB.raw.prepare("INSERT INTO bookings (id,token,study,date,time,name,email,email_key,status,created_at,expires_at,reminded,lang) VALUES (?,?,?,?,?,?,?,?,?,?,NULL,0,?)")
    .run(b.id, b.id.padEnd(30, "x"), b.study, b.date, b.time, b.name, b.email, b.email, b.status, NOW.toISOString(), b.lang);
  return b;
}
const fresh = async () => { const { env } = await setup({}, { openDay: false }); return { env, s: await adminSession(env) }; };

test("days-open opens days that are not consecutive, with the default times, and touches no other day", async () => {
  const { env, s } = await fresh();
  const chosen = [day(1), day(3), day(8), day(10)]; // Tuesday, Thursday, next Tuesday, next Thursday
  const r = await bulk(env, s, "days-open", chosen);
  assert.equal(r.status, 303);
  assert.equal(code(r), "days-open");
  assert.equal(params(r).get("n"), "4");
  assert.deepEqual(openDates(env.DB), chosen);
  for (const d of chosen) assert.deepEqual(slotsOf(env.DB, d), [...C.defaultTimes], d);
});

test("days-open uses the default times the panel has set, as the single-day verb does", async () => {
  const { env, s } = await fresh();
  await D.setSetting(env.DB, "slot_times", JSON.stringify([C.defaultTimes[0]]));
  await bulk(env, s, "days-open", [day(1), day(2)]);
  const one = await adminDo(env, s, `open:${day(3)}`);
  assert.equal(code(one), "open");
  assert.deepEqual(slotsOf(env.DB, day(1)), slotsOf(env.DB, day(3)));
  assert.deepEqual(slotsOf(env.DB, day(2)), slotsOf(env.DB, day(3)));
});

test("days-open is idempotent: days that are already open are left alone and counted as such", async () => {
  const { env, s } = await fresh();
  await bulk(env, s, "days-open", [day(1), day(2)]);
  await D.addSlot(env.DB, day(1), "23:00"); // an edit of the day must survive a second open
  const again = await bulk(env, s, "days-open", [day(1), day(2), day(3)]);
  assert.equal(code(again), "days-open");
  assert.equal(params(again).get("n"), "1");
  assert.equal(params(again).get("w"), "2");
  assert.ok(slotsOf(env.DB, day(1)).includes("23:00"), "the slot added by hand is still there");
  const third = await bulk(env, s, "days-open", [day(1), day(2), day(3)]);
  assert.equal(params(third).get("n"), "0");
  assert.deepEqual(openDates(env.DB), [day(1), day(2), day(3)]);
});

test("days-close closes the chosen days and leaves the others open; closing again changes nothing", async () => {
  const { env, s } = await fresh();
  await bulk(env, s, "days-open", [day(1), day(2), day(3), day(4)]);
  const r = await bulk(env, s, "days-close", [day(1), day(3)]);
  assert.equal(code(r), "days-close");
  assert.equal(params(r).get("n"), "2");
  assert.equal(params(r).get("f"), "0");
  assert.deepEqual(openDates(env.DB), [day(2), day(4)]);
  assert.deepEqual(slotsOf(env.DB, day(1)), []);
  assert.deepEqual(slotsOf(env.DB, day(2)), [...C.defaultTimes]);
  const again = await bulk(env, s, "days-close", [day(1), day(3)]);
  assert.equal(params(again).get("n"), "0");
  assert.equal(params(again).get("w"), "2");
  assert.deepEqual(openDates(env.DB), [day(2), day(4)]);
});

test("days-close skips a day with a pending or confirmed booking, closes the rest and says which day was skipped", async () => {
  const { env, s } = await fresh();
  await bulk(env, s, "days-open", [day(1), day(2), day(3)]);
  insert(env.DB, { date: day(2), status: "pending", time: C.defaultTimes[0] });
  insert(env.DB, { date: day(3), status: "cancelled", time: C.defaultTimes[0] }); // a cancelled booking does not block
  const r = await bulk(env, s, "days-close", [day(1), day(2), day(3)]);
  assert.equal(code(r), "days-close");
  assert.equal(params(r).get("n"), "2");
  assert.equal(params(r).get("f"), "1");
  assert.deepEqual(openDates(env.DB), [day(2)]);
  assert.deepEqual(slotsOf(env.DB, day(2)), [...C.defaultTimes], "the day with the booking keeps all its slots");
  assert.equal(env.DB.raw.prepare("SELECT count(*) AS n FROM bookings WHERE status = 'pending'").get().n, 1, "no booking was touched");
  const page = await call(env, req(r.headers.get("location"), { cookie: s.cookie }));
  const html = await page.text();
  assert.ok(html.includes(dayMonth(day(2))), "the message names the skipped day");
  assert.match(html, /class="error" role="status"/, "a skipped day makes the message an alert-styled one");
});

test("the day with a booking is also protected at the database: closeDaysBulk never deletes it, even if the caller did not check", async () => {
  const { env } = await fresh();
  await D.openDaysBulk(env.DB, [day(1), day(2)], [...C.defaultTimes]);
  insert(env.DB, { date: day(1), status: "confirmed" });
  await D.closeDaysBulk(env.DB, [day(1), day(2)]);
  assert.deepEqual(openDates(env.DB), [day(1)]);
  assert.deepEqual(slotsOf(env.DB, day(1)), [...C.defaultTimes]);
  assert.deepEqual(slotsOf(env.DB, day(2)), []);
});

test("one date in the past, beyond the horizon or not a real date refuses the whole request and changes nothing", async () => {
  const { env, s } = await fresh();
  await bulk(env, s, "days-open", [day(5)]);
  const bad = [day(-1), addDays(TODAY, DAYS_AHEAD + 1), "2026-02-30", "garbage", "", "2026-13-01", "2026-11-5"];
  for (const verb of ["days-open", "days-close"]) {
    for (const b of bad) {
      const r = await bulk(env, s, verb, [day(1), day(5), b]);
      assert.equal(code(r), "bad-date", `${verb} with "${b}"`);
    }
  }
  assert.deepEqual(openDates(env.DB), [day(5)], "nothing was opened or closed");
  // today and the last day of the horizon are fine
  assert.equal(code(await bulk(env, s, "days-open", [TODAY, addDays(TODAY, DAYS_AHEAD)])), "days-open");
});

test("no day ticked: nothing is changed and the message says so", async () => {
  const { env, s } = await fresh();
  for (const verb of ["days-open", "days-close"]) assert.equal(code(await bulk(env, s, verb, [])), "days-none");
  assert.deepEqual(openDates(env.DB), []);
});

test("a POST without the CSRF token, or with a wrong one, is refused and changes nothing", async () => {
  const { env, s } = await fresh();
  assert.equal((await bulk(env, s, "days-open", [day(1)], { csrf: null })).status, 403);
  assert.equal((await bulk(env, s, "days-open", [day(1)], { csrf: "x".repeat(24) })).status, 403);
  assert.equal((await call(env, req("/admin/do", { method: "POST", fields: [["csrf", s.csrf], ["do", "days-open"], ["d", day(1)]] }))).status, 401, "and without the session");
  assert.deepEqual(openDates(env.DB), []);
});

test(`at most ${BULK_DAYS_MAX} days at once: ${BULK_DAYS_MAX + 1} are refused whole, repeated dates count once`, async () => {
  const { env, s } = await fresh();
  const many = Array.from({ length: BULK_DAYS_MAX + 1 }, (_, i) => day(i));
  assert.equal(BULK_DAYS_MAX, 60);
  assert.equal(code(await bulk(env, s, "days-open", many)), "days-too-many");
  assert.equal(code(await bulk(env, s, "days-close", many)), "days-too-many");
  assert.deepEqual(openDates(env.DB), []);
  const r = await bulk(env, s, "days-open", [day(1), day(1), day(1)]);
  assert.equal(params(r).get("n"), "1");
  assert.deepEqual(openDates(env.DB), [day(1)]);
});

test("as many days as fit in the horizon, up to 60, are accepted in one request", async () => {
  const { env, s } = await fresh();
  const N = Math.min(60, DAYS_AHEAD + 1);
  const sixty = Array.from({ length: N }, (_, i) => day(i));
  const r = await bulk(env, s, "days-open", sixty);
  assert.equal(code(r), "days-open");
  assert.equal(params(r).get("n"), String(N));
  assert.equal(openDates(env.DB).length, N);
  assert.equal(code(await bulk(env, s, "days-close", sixty)), "days-close");
  assert.deepEqual(openDates(env.DB), []);
});

test("the single-day verbs still work as before", async () => {
  const { env, s } = await fresh();
  assert.equal(code(await adminDo(env, s, `open:${day(1)}`)), "open");
  insert(env.DB, { date: day(1) });
  assert.equal(code(await adminDo(env, s, `close:${day(1)}`)), "has-bookings");
  assert.equal(code(await adminDo(env, s, `open:${day(2)}`)), "open");
  assert.equal(code(await adminDo(env, s, `close:${day(2)}`)), "closed");
});

// ---- the calendar form: it has to work with no JavaScript -------------------------------------------------------
const cellsOf = (html) => [...html.matchAll(/<div class="cw"><a class="([^"]*)" href="\/admin\?month=[\d-]+&amp;day=([\d-]+)"[^>]*>.*?<\/a>(.*?)<\/div>/g)].map((m) => ({ cls: m[1], date: m[2], pick: m[3] }));

test("every day that can be opened has a real checkbox with a visible label, and its number stays a link to the day panel", async () => {
  const { env, s } = await fresh();
  const html = await adminGet(env, s, `?month=${TODAY.slice(0, 7)}&day=${day(1)}`);
  const cells = cellsOf(html);
  assert.ok(cells.length >= 28);
  for (const c of cells) {
    const selectable = c.date >= TODAY && c.date <= addDays(TODAY, DAYS_AHEAD);
    if (selectable) {
      assert.match(c.pick, new RegExp(`<label class="pick" for="pick-${c.date}"><input type="checkbox" id="pick-${c.date}" name="d" value="${c.date}"><span class="pk-t">[^<]+</span>`), c.date);
    } else {
      assert.ok(!c.pick.includes("<input"), `${c.date} (past or beyond the horizon) has no checkbox`);
    }
  }
  assert.ok(cells.some((c) => c.pick.includes("<input")) && cells.some((c) => !c.pick.includes("<input")));
  assert.match(html, /<span class="dn">\d+<\/span>/, "the day number is still inside the link");
});

test("the checkboxes, the CSRF token and the two buttons are in ONE post form, and nothing needs JavaScript", async () => {
  const { env, s } = await fresh();
  const html = await adminGet(env, s, `?month=${TODAY.slice(0, 7)}&day=${day(1)}`);
  const form = /<form method="post" action="\/admin\/do" class="cal-form"[^>]*>(.*?)<\/form>/s.exec(html)?.[1];
  assert.ok(form, "the calendar is inside a post form");
  assert.match(form, /name="csrf" value="[^"]+"/);
  assert.ok((form.match(/name="d" value="/g) || []).length >= 10);
  assert.match(form, /<button name="do" value="days-open"/);
  assert.match(form, /<button name="do" value="days-close"/);
  assert.ok(!/<form/.test(form), "no form is nested inside it");
  assert.ok(!/<script|\sonclick=|\sonchange=/.test(html.replace(/<script src="\/admin\.js" defer><\/script>/, "")), "no inline script");
  // what the browser sends for ticked boxes is exactly what the server takes
  const r = await call(env, req("/admin/do", { method: "POST", cookie: s.cookie, fields: [["csrf", s.csrf], ["day", day(1)], ["d", day(1)], ["d", day(3)], ["do", "days-open"]] }));
  assert.equal(code(r), "days-open");
  assert.deepEqual(openDates(env.DB), [day(1), day(3)]);
  // and after the redirect the calendar shows them open, in the same month
  const after = await call(env, req(r.headers.get("location"), { cookie: s.cookie }));
  assert.equal(after.status, 200);
  assert.match(await after.text(), new RegExp(`id="cal-title">`));
});

test("the weekday form is a plain GET that comes back with those weekdays ticked, only on days that can be opened", async () => {
  const { env, s } = await fresh();
  const month = day(14).slice(0, 7);
  const html = await adminGet(env, s, `?month=${month}&day=${day(14)}&wd=2&wd=4`);
  const form = /<form method="get" action="\/admin" class="pattern-form">/.test(html);
  assert.ok(form);
  const ticked = [...html.matchAll(/name="d" value="([\d-]+)" checked/g)].map((m) => m[1]);
  assert.ok(ticked.length >= 4, "Tuesdays and Thursdays of the month");
  for (const d of ticked) {
    assert.ok([2, 4].includes(new Date(`${d}T00:00:00Z`).getUTCDay()), d);
    assert.ok(d >= TODAY && d <= addDays(TODAY, DAYS_AHEAD), d);
  }
  assert.match(html, /name="wd" value="2" checked/);
  // junk in wd is ignored
  const junk = await adminGet(env, s, `?month=${month}&wd=9&wd=x&wd=-1`);
  assert.ok(!/name="d" value="[\d-]+" checked/.test(junk));
  // the ticked days go through the bulk verb as they are
  const r = await bulk(env, s, "days-open", ticked.slice(0, 5));
  assert.equal(params(r).get("n"), String(ticked.slice(0, 5).length));
});

test("the live count and the shift-click range are in an optional file; the page does not depend on it", async () => {
  const { env, s } = await fresh();
  const html = await adminGet(env, s);
  assert.match(html, /<script src="\/admin\.js" defer><\/script>/);
  const js = readFileSync(new URL("../public/admin.js", import.meta.url), "utf8");
  assert.ok(!/fetch\(|XMLHttpRequest|eval\(|innerHTML/.test(js), "the script only ticks boxes and writes a count");
  const login = await (await call(env, req("/admin"))).text();
  const anon = await text0(env);
  assert.ok(!login.includes("/admin.js") && !anon.includes("/admin.js"), "the login page does not load it");
});
const text0 = async (env) => (await call(env, req("/admin/login"))).text();

test("the new texts exist in every admin language, have the same shape and never print undefined", () => {
  for (const [lang, A] of Object.entries(ADMIN_TEXT_SETS)) {
    for (const key of ["days-none", "days-too-many"]) assert.ok(typeof A.flash[key] === "string" && A.flash[key].length > 10, `${lang} flash ${key}`);
    for (const key of ["days-open", "days-close"]) {
      for (const p of [{ n: 0, f: 0, w: 0, e: "" }, { n: 1, f: 1, w: 1, e: "03/12" }, { n: 5, f: 2, w: 3, e: "03/12, 05/12" }]) {
        const [msg, isErr] = A.dyn[key](p);
        assert.ok(msg.length > 5 && !/undefined|NaN|\[object/.test(msg), `${lang} ${key} ${JSON.stringify(p)}: ${msg}`);
        assert.equal(typeof isErr, "boolean");
      }
    }
    assert.ok(A.dyn["days-close"]({ n: 1, f: 2, w: 0, e: "03/12" })[1], `${lang}: a skipped day is an error-styled message`);
    assert.ok(!A.dyn["days-close"]({ n: 1, f: 0, w: 0, e: "" })[1]);
    const b = A.cal.bulk;
    for (const key of ["title", "help", "none", "one", "many", "openBtn", "closeBtn", "patternSummary", "patternHelp", "patternBtn", "clear"]) assert.ok(typeof b[key] === "string" && b[key].length > 2, `${lang} cal.bulk.${key}`);
    assert.ok(b.many.includes("{n}"));
    assert.ok(A.cal.pick.length > 2);
  }
});

test("the stylesheet lays the bulk bar and the pick strip out for a phone as well", () => {
  const css = readFileSync(new URL("../public/admin.css", import.meta.url), "utf8");
  assert.match(css, /\.pick\{[^}]*min-height:(?:3\d|4\d)px/);
  assert.match(css, /\.pick input\{width:22px;height:22px/);
  assert.match(css, /\.bulk-bar\{[^}]*position:sticky;bottom:0/);
  assert.match(css, /\.bulk-btns\{display:flex;flex-wrap:wrap/);
  assert.match(css, /\.wd-row\{display:flex;flex-wrap:wrap/);
  // under 600px the label text is hidden for the eye only (it stays in the accessible name); from 600px it is shown
  assert.match(css, /\.pk-t\{position:absolute;width:1px/);
  assert.match(css, /@media \(min-width:600px\)\{[\s\S]*?\.pk-t\{position:static/);
});

test("days-close: a booking that arrives between the read and the batch keeps the day open and the message does not count it as closed", async () => {
  const { env, s } = await fresh();
  await bulk(env, s, "days-open", [day(1), day(2), day(3)]);
  // a booking lands on day(2) right before the batch of closing runs
  const real = env.DB.batch.bind(env.DB);
  let hit = false;
  env.DB.batch = async (st) => { if (!hit) { hit = true; insert(env.DB, { date: day(2), status: "pending" }); } return real(st); };
  const r = await bulk(env, s, "days-close", [day(1), day(2), day(3)]);
  assert.ok(hit);
  assert.equal(code(r), "days-close");
  assert.deepEqual(openDates(env.DB), [day(2)]);
  assert.equal(params(r).get("n"), "2", "only the two really closed days are counted");
  assert.equal(params(r).get("f"), "1");
  const html = await (await call(env, req(r.headers.get("location"), { cookie: s.cookie }))).text();
  assert.ok(html.includes(dayMonth(day(2))), "the kept day is named");
});
