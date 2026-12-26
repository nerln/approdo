// Several studies open at the same time (one shared calendar): the "active_studies" setting, the first step "Which study?" of the
// booking form (with and without JavaScript), the booking checked against the open set, the declarations and the "attended" rule per
// study, the panel (yes / no per study, archive refused only for an open one, one figure and one bar per open study), and the
// single-study page, which must stay byte for byte what it was.
import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import * as D from "../src/db.js";
import { T } from "../src/i18n.js";
import { esc } from "../src/util.js";
import { AT, ADMIN_TEXT_SETS } from "../src/admin_texts.js";
import { C, LANGS, TESTED, DAY, NOW, setup, call, req, text, book, rows, adminSession, adminDo, adminGet, code, relay, RELAY } from "./helpers.mjs";
import { formFields } from "./forms.mjs";

const L0 = TESTED[0];
const loc = (r) => new URL(r.headers.get("location"), "https://x.invalid");
const blank = () => Object.fromEntries(LANGS.flatMap((l) => [[`title_${l}`, ""], [`lead_${l}`, ""], [`does_${l}`, ""], [`reqs_${l}`, ""]]));
const fields = (o = {}) => ({ name: "Study", target: "", ...blank(), ...o });
let n = 0;
// A new study saved from the panel, with its own title in every language and the given declarations.
async function study(env, s, { epilepsy = false, vestibular = false, name } = {}) {
  const r = await adminDo(env, s, "study-new", { s: "studies" });
  const id = loc(r).searchParams.get("st");
  const titles = Object.fromEntries(LANGS.flatMap((l) => [[`title_${l}`, `Title ${id} ${l}`], [`does_${l}`, `Does ${id} ${l}`], [`reqs_${l}`, `Req ${id} ${l}`]]));
  const save = await adminDo(env, s, `study-save:${id}`, { s: "studies", ...fields({ name: name || `Many study ${++n}`, ...titles, ...(epilepsy ? { epilepsy: "1" } : {}), ...(vestibular ? { vestibular: "1" } : {}) }) });
  assert.equal(code(save), "study-saved");
  return id;
}
const home = async (env, q = "", lang = L0) => text(await call(env, req(`/?lang=${lang}${q}`)));
const open = async (env, s, id) => assert.equal(code(await adminDo(env, s, `study-open:${id}`, { s: "studies" })), "study-opened");
const two = async (o = {}) => {
  const { DB, env } = await setup(o);
  const s = await adminSession(env);
  const a = await study(env, s, { epilepsy: true, vestibular: false });
  const b = await study(env, s, { epilepsy: false, vestibular: true });
  await adminDo(env, s, `study:${a}`, { s: "studies" });
  await open(env, s, b);
  return { DB, env, s, a, b };
};
const slot = (i) => `${DAY}T${C.defaultTimes[i]}`;

test("the open set: absent setting = the single study active_study gives; a stored set is used in position order; unknown and archived ids are dropped", async () => {
  const { DB, env } = await setup();
  const s = await adminSession(env);
  const a = await study(env, s), b = await study(env, s), c = await study(env, s);
  // an upgraded site: only active_study exists
  await D.setSetting(DB, "active_study", b);
  let reg = await D.getRegistry(DB);
  assert.deepEqual(reg.activeIds, [b]); assert.equal(reg.active, b);
  // the set, written in any order, comes back in position order
  await D.setSetting(DB, "active_studies", JSON.stringify([c, a, "nope"]));
  reg = await D.getRegistry(DB);
  assert.deepEqual(reg.activeIds, [a, c]); assert.equal(reg.active, a, "the default is the first by position");
  // nothing usable in the set: back to the single study
  await D.setSetting(DB, "active_studies", "not json");
  assert.deepEqual((await D.getRegistry(DB)).activeIds, [b]);
  await D.setSetting(DB, "active_studies", JSON.stringify(["gone"]));
  assert.deepEqual((await D.getRegistry(DB)).activeIds, [b]);
  // archived ids are dropped
  await D.setSetting(DB, "active_studies", JSON.stringify([a, c]));
  await adminDo(env, s, `study-archive:${b}`, { s: "studies" });
  assert.deepEqual((await D.getRegistry(DB)).activeIds, [a, c]);
});

test("the upgrade path: a site with only active_study set shows one study, no choice step, and books as before", async () => {
  const { DB, env } = await setup();
  const s = await adminSession(env);
  const a = await study(env, s), b = await study(env, s);
  await D.setSetting(DB, "active_study", b);
  assert.equal(DB.raw.prepare("SELECT count(*) n FROM settings WHERE key = 'active_studies'").get().n, 0);
  const h = await home(env);
  assert.ok(!h.includes('name="study"') && !h.includes('id="s0"'), "one open study: no choice");
  assert.ok(h.includes(esc(`Title ${b} ${L0}`)) && !h.includes(esc(`Title ${a} ${L0}`)));
  const r = await book(env, { email: "up@example.org" });
  assert.equal(r.status, 200);
  assert.equal(rows(DB)[0].study, b);
});

test("one open study: the page ignores ?study= and the form carries no study field; a posted id must still be the open one", async () => {
  const { DB, env } = await setup();
  const s = await adminSession(env);
  const a = await study(env, s), b = await study(env, s);
  await adminDo(env, s, `study:${a}`, { s: "studies" });
  const plain = await home(env);
  assert.equal(await home(env, `&study=${b}`), plain, "?study= changes nothing with one open study");
  assert.ok(!plain.includes('name="study"'));
  const bad = await book(env, { study: b, email: "bad1@example.org" });
  assert.equal(bad.status, 400);
  assert.ok((await text(bad)).includes(esc(T[L0].err.studyBad)));
  assert.equal(rows(DB).length, 0);
  assert.equal((await book(env, { study: a, email: "ok1@example.org" })).status, 200);
});

test("several open studies: the form starts with 'Which study?', the first by position is the default, ?study= renders another one without JavaScript", async () => {
  const { env, a, b } = await two();
  const S = T[L0];
  const h = await home(env);
  assert.ok(h.includes(`id="s0"`) && h.includes(esc(S.stepStudy)), "the first step");
  assert.ok(h.indexOf('id="s0"') < h.indexOf('id="s1"'), "before the slots");
  assert.match(h, new RegExp(`<input type="radio" name="study" value="${a}" required checked>`), "radio, required, the first is the default");
  assert.match(h, new RegExp(`<input type="radio" name="study" value="${b}" required>`));
  assert.ok(h.includes(`<h1 id="hero-title" data-alt=`) && h.includes(`>${esc(`Title ${a} ${L0}`)}</h1>`), "the page shows the default study");
  assert.ok(h.includes(esc(`Does ${a} ${L0}`)) && h.includes(esc(`Req ${a} ${L0}`)));
  // a link per study that works without JavaScript
  assert.ok(h.includes(`href="/?study=${b}`), "a link to show the other study");
  const hb = await home(env, `&study=${b}`);
  assert.match(hb, new RegExp(`<input type="radio" name="study" value="${b}" required checked>`));
  assert.ok(hb.includes(`>${esc(`Title ${b} ${L0}`)}</h1>`) && hb.includes(`<p data-alt="`) && hb.includes(`<li>${esc(`Req ${b} ${L0}`)}</li>`));
  assert.ok(!hb.includes(`<li>${esc(`Req ${a} ${L0}`)}</li>`), "the requirements of the other study are not listed");
  // declarations: the selected study's boxes are active, the other's are disabled in their hidden pane
  assert.match(hb, /<div class="decl-pane" data-study="[^"]+" hidden>/);
  // an unknown id falls back to the default
  assert.match(await home(env, "&study=nope"), new RegExp(`value="${a}" required checked`));
  // the steps are numbered 1 to 4
  assert.match(h, /id="s0"><span class="num">1<\/span>/); assert.match(h, /id="s3"><span class="num">4<\/span>/);
});

test("booking: the study comes from the form and decides the declarations; a study that is not open, or none, is refused", async () => {
  const { DB, env, s, a, b } = await two();
  const S = T[L0];
  const c = await study(env, s); // exists, not open
  // not open / unknown / missing
  for (const bad of [c, "nope"]) {
    const r = await book(env, { study: bad, email: `x-${bad}@example.org` });
    assert.equal(r.status, 400);
    assert.ok((await text(r)).includes(esc(S.err.studyBad)), `${bad}: clear message`);
  }
  const none = await book(env, { email: "none@example.org" });
  assert.equal(none.status, 400);
  assert.ok((await text(none)).includes(esc(S.err.studyPick)));
  assert.equal(rows(DB).length, 0);
  // declarations per study: A asks for epilepsy only, B for vestibular only
  const noEpiA = await book(env, { study: a, noepi: "", vestibular: "", email: "a1@example.org" });
  assert.equal(noEpiA.status, 400); assert.ok((await text(noEpiA)).includes(esc(S.err.noepi)));
  const noVestB = await book(env, { study: b, noepi: "", vestibular: "", email: "b1@example.org" });
  assert.equal(noVestB.status, 400); assert.ok((await text(noVestB)).includes(esc(S.err.vest)));
  // the refusal shows the study that was posted, with its own boxes
  const re = await text(await book(env, { study: b, noepi: "", vestibular: "", email: "b2@example.org" }));
  assert.match(re, new RegExp(`value="${b}" required checked`));
  // each one books with its own declarations only
  assert.equal((await book(env, { study: a, noepi: "1", vestibular: "", slot: slot(0), email: "a2@example.org" })).status, 200);
  assert.equal((await book(env, { study: b, noepi: "", vestibular: "1", slot: slot(1), email: "b3@example.org" })).status, 200);
  assert.deepEqual(rows(DB).map((r) => r.study), [a, b]);
});

test("one slot still holds one session whatever the study; the e-mail limit is global too", async () => {
  const { DB, env, a, b } = await two();
  assert.equal((await book(env, { study: a, noepi: "1", slot: slot(0), email: "s1@example.org" })).status, 200);
  const clash = await book(env, { study: b, vestibular: "1", noepi: "", slot: slot(0), email: "s2@example.org" });
  assert.equal(clash.status, 409);
  assert.ok((await text(clash)).includes(esc(T[L0].err.taken)));
  assert.equal(rows(DB).length, 1);
});

test("the 'already took part' rule is per study", async () => {
  const { DB, env, a, b } = await two();
  const email = "done@example.org";
  DB.raw.prepare("INSERT INTO bookings (id,token,study,date,time,name,email,email_key,status,created_at,expires_at,reminded,lang) VALUES (?,?,?,?,?,?,?,?,?,?,?,0,?)")
    .run("old1", "old1".padEnd(30, "x"), a, "2026-11-10", "05:00", "Old Person", email, email, "attended", NOW.toISOString(), null, L0);
  const refused = await book(env, { study: a, noepi: "1", email, slot: slot(0) });
  assert.equal(refused.status, 409);
  assert.ok((await text(refused)).includes(esc(T[L0].err.liveEmailNoMail)));
  const ok = await book(env, { study: b, noepi: "", vestibular: "1", email, slot: slot(0) });
  assert.equal(ok.status, 200, "the same person may take part in the other study");
});

test("e-mails and the notice name the study when there is more than one", async () => {
  const { env, a, b } = await two({ ...RELAY });
  const s = await adminSession(env);
  const m = relay();
  await adminDo(env, s, "confirm-mode:instant", {}, NOW, m.fn);
  const res = await book(env, { study: b, noepi: "", vestibular: "1", email: "named@example.org" }, { fetchFn: m.fn, lang: L0 });
  assert.equal(res.status, 200);
  const notice = m.calls.find((c) => c.json.to === C.contactEmail).json;
  assert.ok(notice.text.includes(` · Title ${b} ${L0}`), "the notice names the study");
  assert.ok((await text(res)).includes(esc(`Title ${b} ${L0}`)), "and so does the booked page");
});

test("panel: yes / no per study; the last open one cannot be turned off; archive is refused only for an open study", async () => {
  const { DB, env, s, a, b } = await two();
  const c = await study(env, s);
  const page = await adminGet(env, s, "?s=studies");
  assert.ok(page.includes(`<h3>${esc(AT.studies.acceptsTitle)}</h3>`));
  assert.ok(page.includes(`value="study-open:${a}" class="on" aria-pressed="true"`) && page.includes(`value="study-close:${b}" class="plain" aria-pressed="false"`));
  assert.ok(page.includes(`value="study-open:${c}" class="plain" aria-pressed="false"`) && page.includes(`value="study-close:${c}" class="on" aria-pressed="true"`));
  assert.ok(!page.includes(`value="study:${a}"`) && !page.includes(AT.studies.makeActive), "no 'make this the active study'");
  // archive: refused for an open study (adapted message), allowed for the one that is not open
  assert.equal(code(await adminDo(env, s, `study-archive:${a}`, { s: "studies" })), "study-archive-open");
  assert.equal(code(await adminDo(env, s, `study-archive:${c}`, { s: "studies" })), "study-archived");
  assert.ok((await adminGet(env, s, `?s=studies&st=${a}`)).includes(AT.studies.cannotArchiveOpen));
  // close one; the other is the last
  assert.equal(code(await adminDo(env, s, `study-close:${b}`, { s: "studies" })), "study-closed");
  assert.deepEqual((await D.getRegistry(DB)).activeIds, [a]);
  assert.equal(code(await adminDo(env, s, `study-close:${a}`, { s: "studies" })), "study-last-active");
  assert.deepEqual((await D.getRegistry(DB)).activeIds, [a]);
  assert.match(await adminGet(env, s, "?s=studies"), new RegExp(`value="study-close:${a}" class="plain" aria-pressed="false" disabled`));
  // with one open the old message applies again
  assert.equal(code(await adminDo(env, s, `study-archive:${a}`, { s: "studies" })), "study-archive-active");
  // an archived or unknown study cannot be opened
  assert.equal(code(await adminDo(env, s, `study-open:${c}`, { s: "studies" })), "denied");
  assert.equal(code(await adminDo(env, s, "study-open:nope", { s: "studies" })), "denied");
  // 'save and accept bookings' adds the study to the set
  const f = formFields(await adminGet(env, s, `?s=studies&st=${b}`), `study-save-open:${b}`);
  assert.equal(code(await adminDo(env, s, `study-save-open:${b}`, { s: "studies", ...f })), "study-saved-open");
  assert.deepEqual((await D.getRegistry(DB)).activeIds, [a, b]);
  // the older verb still makes one study the only open one
  assert.equal(code(await adminDo(env, s, `study:${b}`, { s: "studies" })), "study");
  assert.deepEqual((await D.getRegistry(DB)).activeIds, [b]);
});

test("overview: one figure and one progress block per open study, and the timeline names the study only when several are open", async () => {
  const { DB, env, s, a, b } = await two();
  const OV = AT.overview;
  const q = (id, i, email) => DB.raw.prepare("INSERT INTO bookings (id,token,study,date,time,name,email,email_key,status,created_at,expires_at,reminded,lang) VALUES (?,?,?,?,?,?,?,?,?,?,?,0,?)")
    .run(id, id.padEnd(30, "x"), id === "ov-a" ? a : b, "2026-11-16", C.defaultTimes[i], `Name ${id}`, email, email, "confirmed", NOW.toISOString(), null, L0);
  q("ov-a", 0, "ova@example.org"); q("ov-b", 1, "ovb@example.org");
  const page = await adminGet(env, s, "?s=all");
  const nameOf = (id) => esc(JSON.parse(DB.raw.prepare("SELECT data FROM studies WHERE id = ?").get(id).data).name);
  assert.equal(page.split('class="overview-block recruitment o-prog"').length - 1, 2, "one progress block per open study");
  assert.equal(page.split('<li class="kpi"><span class="kpi-n">').filter((x) => x.includes(`${OV.kpiDone} · `)).length, 2, "one 'done' figure per open study");
  assert.ok(page.includes(`${esc(AT.progress.title)}: ${nameOf(a)}`) && page.includes(`${esc(AT.progress.title)}: ${nameOf(b)}`));
  assert.ok(page.includes(`<span class="count">${nameOf(a)}</span>`) && page.includes(`<span class="count">${nameOf(b)}</span>`), "the timeline names each session's study");
  // one open study: the overview is the single-study one
  await adminDo(env, s, `study-close:${b}`, { s: "studies" });
  const one = await adminGet(env, s, "?s=all");
  assert.equal(one.split('class="overview-block recruitment o-prog"').length - 1, 1);
  assert.ok(!one.includes(`${OV.kpiDone} · `) && !one.includes(`<span class="count">${nameOf(a)}</span>`));
  assert.ok(one.includes('<h3 id="prog-title">'));
});

test("every admin language has the new keys with the same shape", () => {
  const keys = ["acceptsTitle", "acceptsNote", "acceptsLabel", "acceptsYes", "acceptsNo", "acceptsLast", "cannotArchiveOpen", "saveOpen"];
  const flash = ["study-opened", "study-closed", "study-last-active", "study-archive-open", "study-saved-open"];
  for (const [lang, set] of Object.entries(ADMIN_TEXT_SETS)) {
    for (const k of keys) assert.equal(typeof set.studies[k], "string", `${lang}.studies.${k}`);
    for (const k of flash) assert.equal(typeof set.flash[k], "string", `${lang}.flash.${k}`);
  }
});

test("public texts: the new keys exist in every built-in language", () => {
  for (const l of TESTED) {
    const S = T[l];
    for (const k of ["stepStudy", "stepStudyHelp", "studyShow"]) assert.ok(S[k] && typeof S[k] === "string", `${l}.${k}`);
    for (const k of ["studyPick", "studyBad"]) assert.ok(S.err[k], `${l}.err.${k}`);
  }
});

test("with JavaScript: booking.js switches the page without a reload, and the choice of the study leads to the slots", () => {
  const js = readFileSync(new URL("../public/booking.js", import.meta.url), "utf8");
  assert.ok(js.includes("showStudy") && js.includes("data-alt-list") && js.includes(":not(:disabled)"));
  const mod = { exports: {} };
  new Function("module", "document", js)(mod, undefined);
  const { plan, firstIncomplete } = mod.exports;
  const none = { slot: false, name: "", emailValid: false, checks: [] };
  assert.equal(plan({ kind: "study", arrow: false }, none), "s1", "choosing the study leads to the slots");
  assert.equal(plan({ kind: "study", arrow: false }, { ...none, slot: true }), "", "but not once a slot is chosen");
  assert.equal(firstIncomplete({ ...none, slot: true }), "s2");
});

// ---- the single-study page, byte for byte ------------------------------------------------------------------------------------------
// The golden hashes were first taken with the code of the commit before this feature (the home page in every language, form token removed),
// for the shipped test configurations. In 0.6.0 they were taken again for the month calendar: the page of 0.5.0 with the block
// <div class="cal" id="cal" ...> removed and the data-date attributes of the day fieldsets removed is byte for byte the old page.
// A configuration of the repository (config/) that is not listed fails the test, with the way to regenerate its entry. The configuration of
// a lab has no golden page to be compared with, and the test is skipped for it.
test("the page with one open study is byte for byte what it was", async (t) => {
  const gold = JSON.parse(readFileSync(new URL("./golden_home.json", import.meta.url), "utf8"));
  const key = createHash("sha256").update(JSON.stringify(C)).digest("hex").slice(0, 16);
  if (!gold[key] && process.env.APPRODO_OWN_CONFIG === "1" && process.env.APPRODO_GOLDEN !== "print") return t.skip("your own configuration: nothing to compare its page with");
  const { env } = await setup();
  const pages = [];
  for (const l of LANGS) pages.push(((await text(await call(env, req(`/?lang=${l}`)))).replace(/name="t" value="[^"]*"/, 'name="t" value="T"')));
  const hash = createHash("sha256").update(pages.join("\n=====\n")).digest("hex");
  if (process.env.APPRODO_GOLDEN === "print") { console.log(`GOLDEN ${key} ${hash}`); return; }
  assert.ok(gold[key], `no golden hash for this configuration (key ${key}): the single-study page would go unchecked. Regenerate the entry: run this test with APPRODO_GOLDEN=print against the code of the commit before the several-studies feature, and add "${key}": "<hash>" to test-generic/golden_home.json`);
  assert.equal(hash, gold[key]);
});

test("a pending booking of a study that is closed and then archived afterwards can still be confirmed, shown and cancelled", async () => {
  const { DB, env, s, a, b } = await two({ ...RELAY });
  const m = relay();
  const r = await book(env, { study: b, noepi: "", vestibular: "1", email: "later@example.org" }, { fetchFn: m.fn, lang: L0 });
  assert.equal(r.status, 200);
  const bk = rows(DB)[0];
  assert.equal(bk.study, b); assert.equal(bk.status, "pending");
  assert.equal(code(await adminDo(env, s, `study-close:${b}`, { s: "studies" })), "study-closed");
  assert.equal(code(await adminDo(env, s, `study-archive:${b}`, { s: "studies" })), "study-archived");
  assert.equal((await call(env, req(`/c/${bk.token}?lang=${L0}`), NOW, m.fn)).status, 200);
  const k = await D.bookingCode(DB, bk);
  assert.equal((await call(env, req(`/c/${bk.token}?lang=${L0}`, { method: "POST", fields: { k } }), NOW, m.fn)).status, 200);
  assert.equal(rows(DB)[0].status, "confirmed");
  assert.equal((await call(env, req(`/ics/${bk.token}?lang=${L0}`), NOW, m.fn)).status, 200);
  assert.equal((await call(env, req(`/x/${bk.token}?lang=${L0}`, { method: "POST", fields: {} }), NOW, m.fn)).status, 200);
  assert.equal(rows(DB)[0].status, "cancelled");
  assert.deepEqual((await D.getRegistry(DB)).activeIds, [a]);
});

test("the 'several studies' card does not say 'one after the other' when more than one study is open; with one open study it keeps its text", async () => {
  const { env, s, a, b } = await two();
  for (const l of TESTED) {
    const S = T[l];
    assert.ok(S.manyIntroNow && S.manyIntroNow !== S.manyIntro, `${l}: a text of its own`);
    const h = await home(env, "", l);
    assert.ok(h.includes(`<h2>${esc(S.manyH)}</h2><p>${esc(S.manyIntroNow)}</p>`), `${l}: two open studies`);
    assert.ok(!h.includes(esc(S.manyIntro)), `${l}: the sequential sentence is gone`);
  }
  // close b: only one is open, the other is listed as a later study (hidden state is not shown), so the old sentence stays
  assert.equal(code(await adminDo(env, s, `study-close:${b}`, { s: "studies" })), "study-closed");
  const S0 = T[L0];
  const h1 = await home(env, "", L0);
  if (h1.includes(`<h2>${esc(S0.manyH)}</h2>`)) assert.ok(h1.includes(`<h2>${esc(S0.manyH)}</h2><p>${esc(S0.manyIntro)}</p>`));
});

test("two changes of the open set at the same time do not lose one: a write that finds the set changed reads it again", async () => {
  const { DB, env } = await setup();
  const s = await adminSession(env);
  const a = await study(env, s), b = await study(env, s), c = await study(env, s);
  await adminDo(env, s, `study:${a}`, { s: "studies" });
  // a rival request opens c in the middle of the request that opens b: the first write to "active_studies" is preceded by the rival's
  const prep = env.DB.prepare.bind(env.DB);
  let rival = false;
  env.DB.prepare = (sql) => {
    if (!rival && /active_studies/.test(sql) && /^\s*(INSERT|UPDATE)/i.test(sql) && !/SELECT value FROM settings/.test(sql.replace(/WHERE NOT EXISTS[^)]*\)/, ""))) {
      rival = true;
      const ids = (JSON.parse(DB.raw.prepare("SELECT value FROM settings WHERE key = 'active_studies'").get()?.value || "[]"));
      DB.raw.prepare("INSERT INTO settings (key, value) VALUES ('active_studies', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(JSON.stringify([...ids, c]));
    }
    return prep(sql);
  };
  assert.equal(code(await adminDo(env, s, `study-open:${b}`, { s: "studies" })), "study-opened");
  env.DB.prepare = prep;
  assert.ok(rival, "the rival write happened");
  assert.deepEqual((await D.getRegistry(DB)).activeIds.sort(), [a, b, c].sort(), "both changes are there");
});

test("without JavaScript: choosing the other study (whose declarations are in a hidden pane) shows that study with its boxes, and no error", async () => {
  const { env, a, b } = await two();
  const h = await home(env);
  assert.ok(h.includes(`name="shown" value="${a}"`), "the form says which study it showed");
  // what a browser without script posts: the radio of b, the boxes of the shown study (a) that were visible, none of b (disabled)
  const r = await book(env, { study: b, noepi: "", vestibular: "", accept: "1", shown: a }, { lang: L0 });
  assert.equal(r.status, 200);
  const page = await text(r);
  assert.ok(!page.includes(esc(T[L0].err.noepi)) && !page.includes(esc(T[L0].err.vest)), "no error about the declarations");
  assert.match(page, new RegExp(`<input type="radio" name="study" value="${b}" required checked>`), "the chosen study is the one shown");
  assert.match(page, /id="vestibular" name="vestibular" value="1" required/, "its box can be ticked now");
  assert.equal(rows(env.DB).length, 0, "nothing was booked");
  // a post that says the same study was shown (or the script, which does not send the field) still gets the error
  const e1 = await book(env, { study: b, noepi: "", vestibular: "", shown: b }, { lang: L0 });
  assert.equal(e1.status, 400);
  const e2 = await book(env, { study: b, noepi: "", vestibular: "" }, { lang: L0 });
  assert.equal(e2.status, 400);
});
