// The admin overview (top of the agenda): four figures, what needs attention, one timeline, ONE stacked bar, the secondary controls
// in a collapsed details. Read-only: nothing here writes, and no person is named that the agenda did not already name.
import test from "node:test";
import assert from "node:assert/strict";
import { parseStored, progressOf, stackedParts } from "../src/studies.js";
import { esc } from "../src/util.js";
import { ADMIN_TEXT_SETS, AT } from "../src/admin_texts.js";
import { C, DAY, MONDAY, NOW, A, at, setup, adminSession, adminDo, adminGet, code } from "./helpers.mjs";

const L0 = C.languages[0];
const loc = (r) => new URL(r.headers.get("location"), "https://x.invalid");
const blank = () => Object.fromEntries(C.languages.flatMap((l) => [[`title_${l}`, ""], [`lead_${l}`, ""], [`does_${l}`, ""], [`reqs_${l}`, ""]]));
let k = 0;
function ins(DB, o = {}) {
  k++;
  const b = { id: `ov${k}`, date: DAY, time: A, name: "Test Person", email: `ov${k}@example.org`, status: "confirmed", lang: L0, study: "study1", expires_at: null, ...o };
  DB.raw.prepare("INSERT INTO bookings (id,token,study,date,time,name,email,email_key,status,created_at,expires_at,reminded,lang) VALUES (?,?,?,?,?,?,?,?,?,?,?,0,?)")
    .run(b.id, b.id.padEnd(30, "x"), b.study, b.date, b.time, b.name, b.email, b.email, b.status, NOW.toISOString(), b.expires_at, b.lang);
  return b;
}
// A study made active from the panel, with a target and a number done outside the site.
async function activeStudy(env, s, { target = "10", outside = "" } = {}) {
  const r = await adminDo(env, s, "study-new", { s: "studies" });
  const id = loc(r).searchParams.get("st");
  const r2 = await adminDo(env, s, `study-save:${id}`, { s: "studies", name: "Overview", target, outside, ...blank() });
  assert.equal(code(r2), "study-saved");
  await adminDo(env, s, `study:${id}`, { s: "studies" });
  return id;
}
const overviewOf = (html) => html.slice(html.indexOf('id="now-title"'), html.indexOf('id="cal-title"'));
const legendN = (html, kind) => Number(new RegExp(`<i class="stk-sw sw-${kind}" aria-hidden="true"></i><span>[^<]*</span> <strong>(\\d+)</strong>`).exec(html)[1]);
const rectWidths = (html) => [...html.matchAll(/<rect class="sw-[a-z]+" x="[\d.]+" y="0" width="([\d.]+)" height="1"\/>/g)].map((m) => Number(m[1]));
const sum = (a) => a.reduce((t, n) => t + n, 0);

test("stackedParts: done on the site + done outside + still booked + missing always add up to the target", () => {
  const cases = [[0, 0, 0, 10], [3, 4, 2, 10], [3, 4, 9, 10], [3, 0, 7, 10], [10, 0, 0, 10], [5, 5, 3, 10], [1, 0, 0, 1], [2, 0, 40, 100], [0, 99, 5, 100]];
  for (const [site, outside, upcoming, target] of cases) {
    const p = stackedParts(progressOf({ target, outside }, { attended: site, upcoming }));
    assert.equal(p.site + p.outside + p.booked + p.missing, target, JSON.stringify({ site, outside, upcoming, target }));
    assert.equal(p.total, target);
    assert.ok(p.booked <= Math.max(0, target - site - outside) && p.missing >= 0);
  }
  // booked is counted only up to what is missing; the rest of the missing is "missing"
  assert.deepEqual(stackedParts(progressOf({ target: 10, outside: 4 }, { attended: 3, upcoming: 9 })), { site: 3, outside: 4, booked: 3, missing: 0, total: 10 });
  // the target is passed: nothing is booked or missing, the parts are what was done
  const over = stackedParts(progressOf({ target: 10, outside: 30 }, { attended: 3, upcoming: 2 }));
  assert.deepEqual([over.booked, over.missing, over.total], [0, 0, 33]);
  // no target: no bar
  assert.equal(stackedParts(progressOf({ target: null, outside: 2 }, { attended: 3, upcoming: 2 })), null);
});

test("the agenda draws ONE stacked bar whose parts, in the bar and in the legend, add up to the target", async () => {
  const { DB, env } = await setup();
  const s = await adminSession(env);
  const id = await activeStudy(env, s, { target: "10", outside: "3" });
  ins(DB, { study: id, status: "attended", date: "2026-11-09", time: A });
  ins(DB, { study: id, status: "attended", date: "2026-11-10", time: A });
  ins(DB, { study: id, status: "confirmed", date: DAY, time: A });
  ins(DB, { study: id, status: "confirmed", date: "2026-11-19", time: A });
  const ov = overviewOf(await adminGet(env, s, "?s=agenda"));
  assert.equal((ov.match(/<svg class="stack"/g) || []).length, 1, "one bar");
  assert.ok(!ov.includes("<progress"), "no second bar");
  const parts = ["site", "outside", "booked", "missing"].map((kd) => legendN(ov, kd));
  assert.deepEqual(parts, [2, 3, 2, 3]);
  assert.equal(sum(parts), 10, "the legend adds up to the target");
  assert.ok(Math.abs(sum(rectWidths(ov)) - 100) < 0.05, "the rectangles fill the bar");
  assert.equal(rectWidths(ov).length, 4);
  assert.ok(ov.includes(esc(AT.progress.of(5, 10))));
  assert.match(ov, /<svg class="stack"[^>]* role="img" aria-label="[^"]*[^"]*"/);
  assert.ok(!/style=/.test(ov), "no style attribute (strict Content-Security-Policy)");
  assert.ok(!/<script/.test(ov), "no script");
});

test("without a target the counts show and the bar does not", async () => {
  const { DB, env } = await setup();
  const s = await adminSession(env);
  const id = await activeStudy(env, s, { target: "" });
  ins(DB, { study: id, status: "attended", date: "2026-11-09", time: A });
  const ov = overviewOf(await adminGet(env, s, "?s=agenda"));
  assert.ok(!ov.includes('class="stack"'));
  assert.equal(legendN(ov, "site"), 1);
  assert.ok(!ov.includes('class="stk-sw sw-missing"'));
  assert.ok(ov.includes(`<span class="kpi-n">1</span><span class="kpi-l">${esc(AT.overview.kpiDone)}</span><span class="kpi-s">${esc(AT.overview.kpiNoTarget)}</span>`));
});

test("four figures at the top: sessions today with the next one, sessions tomorrow, done out of the target, free slots in the next seven days", async () => {
  const { DB, env } = await setup();
  const s = await adminSession(env);
  const id = await activeStudy(env, s, { target: "8" });
  ins(DB, { study: id, status: "confirmed", date: MONDAY, time: "15:00" });
  ins(DB, { study: id, status: "cancelled", date: MONDAY, time: "16:00" });
  ins(DB, { study: id, status: "confirmed", date: "2026-11-17", time: A });
  ins(DB, { study: id, status: "attended", date: "2026-11-09", time: A });
  const ov = overviewOf(await adminGet(env, s, "?s=agenda"));
  const kpis = /<ul class="kpis">([\s\S]*?)<\/ul>/.exec(ov)[1];
  assert.equal((kpis.match(/<li class="kpi">/g) || []).length, 4);
  const O = AT.overview;
  assert.ok(kpis.includes(`<span class="kpi-n">1</span><span class="kpi-l">${esc(O.kpiToday)}</span><span class="kpi-s">${esc(O.kpiNext("15:00"))}</span>`), "a cancelled booking is not a session");
  assert.ok(kpis.includes(`<span class="kpi-n">1</span><span class="kpi-l">${esc(O.kpiTomorrow)}</span>`));
  assert.ok(kpis.includes(`<span class="kpi-n">1/8</span><span class="kpi-l">${esc(O.kpiDone)}</span><span class="kpi-s">${esc(O.kpiOfTarget(8))}</span>`));
  assert.match(kpis, new RegExp(`<span class="kpi-n">[1-9]\\d*</span><span class="kpi-l">${esc(O.kpiSlots)}</span>`), "the open days of the test have free slots");
});

test("today and tomorrow are ONE timeline; a day with no session is one quiet line, not a block", async () => {
  const { DB, env } = await setup();
  const s = await adminSession(env);
  let ov = overviewOf(await adminGet(env, s, "?s=agenda"));
  assert.equal((ov.match(/class="tl-day tl-quiet"/g) || []).length, 2);
  assert.ok(!ov.includes('class="now-list"'));
  ins(DB, { date: MONDAY, time: "15:00", status: "confirmed" });
  ov = overviewOf(await adminGet(env, s, "?s=agenda"));
  assert.equal((ov.match(/class="tl-day tl-quiet"/g) || []).length, 1, "only tomorrow is quiet");
  assert.equal((ov.match(/<div class="overview-block o-time">/g) || []).length, 1, "one timeline block");
  assert.match(ov, /<li class="now-row"><span class="now-time">15:00/);
});

test("needs attention: shown only when something needs it, and only as counts with a link", async () => {
  const { DB, env } = await setup();
  const s = await adminSession(env);
  assert.ok(!overviewOf(await adminGet(env, s, "?s=agenda")).includes("o-attn"), "nothing to say, no block");
  const O = AT.overview;
  // a pending booking that expires in ten minutes
  ins(DB, { date: "2026-11-17", time: A, status: "pending", expires_at: at(MONDAY, "10:00", 10).toISOString() });
  // a session of an earlier day still "confirmed"
  ins(DB, { date: "2026-11-12", time: A, status: "confirmed" });
  const ov = overviewOf(await adminGet(env, s, "?s=agenda"));
  assert.ok(ov.includes(esc(O.expiring(1, 30))));
  assert.ok(ov.includes(esc(O.unmarked(1))));
  assert.ok(!ov.includes(esc(O.noSlots)));
  const attn = /<ul class="attn">([\s\S]*?)<\/ul>/.exec(ov)[1];
  assert.ok(!/@|ov\d/.test(attn), "no address and no name in the list");
  // a pending booking that still has time left is not "about to expire"
  const { DB: DB2, env: env2 } = await setup();
  const s2 = await adminSession(env2);
  ins(DB2, { date: "2026-11-17", time: A, status: "pending", expires_at: at(MONDAY, "10:00", 90).toISOString() });
  assert.ok(!overviewOf(await adminGet(env2, s2, "?s=agenda")).includes("o-attn"));
});

test("needs attention: no open slot in the next seven days", async () => {
  const { env } = await setup({}, { openDay: false });
  const s = await adminSession(env);
  const ov = overviewOf(await adminGet(env, s, "?s=agenda"));
  assert.ok(ov.includes(esc(AT.overview.noSlots)));
  assert.match(ov, new RegExp(`<span class="kpi-n">0</span><span class="kpi-l">${esc(AT.overview.kpiSlots)}</span>`));
});

test("the flexible 'available today' form and the daily break sit in a details element that is collapsed", async () => {
  const { env } = await setup();
  const s = await adminSession(env);
  const ov = overviewOf(await adminGet(env, s, "?s=agenda"));
  const m = /<details class="overview-block o-more">([\s\S]*?)<\/details>/.exec(ov);
  assert.ok(m, "a details element without the open attribute");
  assert.ok(m[1].startsWith(`<summary>${esc(AT.overview.more)}`));
  assert.ok(m[1].includes('name="flex_from"') && m[1].includes('value="flex-on"'));
  assert.ok(m[1].includes(esc(AT.now.breakNone)));
  assert.ok(!ov.slice(0, ov.indexOf("<details")).includes('name="flex_from"'), "not outside it");
  // an active flexible window is said in the summary, so it is not lost behind the fold
  await adminDo(env, s, "flex-on", { s: "agenda", flex_from: "10:30", flex_until: "17:00" });
  const ov2 = overviewOf(await adminGet(env, s, "?s=agenda"));
  assert.ok(ov2.includes(esc(AT.overview.flexOn("10:30", "17:00"))));
});

test("every admin language has the same overview keys, with the same shape", () => {
  const shape = (o) => Object.fromEntries(Object.entries(o).map(([key, v]) => [key, typeof v === "function" ? `fn${v.length}` : typeof v]));
  const langs = Object.keys(ADMIN_TEXT_SETS);
  assert.ok(langs.length >= 2);
  for (const l of langs) assert.deepEqual(shape(ADMIN_TEXT_SETS[l].overview), shape(ADMIN_TEXT_SETS.es.overview), l);
  for (const l of langs) for (const [key, v] of Object.entries(ADMIN_TEXT_SETS[l].overview)) {
    const out = typeof v === "function" ? v(...Array.from({ length: v.length }, (_, i) => (i === 0 ? 2 : 30))) : v;
    assert.ok(typeof out === "string" && out.trim().length > 0, `${l}.overview.${key}`);
  }
});
