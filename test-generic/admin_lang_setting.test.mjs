// The researcher chooses the admin language in the Settings section (setting "admin_lang"). It decides the language of the next admin
// request, of the e-mails the researcher receives and of the exports; absent or unknown, the language of site.config.js applies.
// Any admin language renders, even when the site does not offer it to the public.
import test from "node:test";
import assert from "node:assert/strict";
import * as D from "../src/db.js";
import { ADMIN_TEXT_SETS } from "../src/admin_texts.js";
import { ADMIN_LANGS } from "../src/config.js";
import { makeAdmin } from "../src/admin.js";
import { configIds, legacyName, usesConfigNames } from "../src/studies.js";
import { nowLocal, dayMonth } from "../src/slots.js";
import { T } from "../src/i18n.js";
import { C, DAY, A, NOW, RELAY, setup, call, req, relay, book, adminSession, adminDo, adminGet, code, rawConfig, withConfig } from "./helpers.mjs";

const htmlLang = (h) => /<html lang="([a-z]{2})"/.exec(h)?.[1];
const strip = (h) => h.replace(/(name="csrf" value=")[^"]*/g, "$1X").replace(/\d{3} \d{3}/g, "D");
const get = async (env, s, qs = "?s=settings") => (await call(env, req(`/admin${qs}`, { cookie: s.cookie }))).text();
const OTHERS = ADMIN_LANGS.filter((l) => l !== C.adminLanguage);

test("the admin languages are es, en and it, each with a text set of the same shape", () => {
  assert.deepEqual([...ADMIN_LANGS].sort(), ["en", "es", "it"]);
  const shape = (v) => (typeof v === "function" ? "fn" : Array.isArray(v) ? v.map(shape) : v && typeof v === "object" ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, shape(x)])) : typeof v);
  assert.deepEqual(shape(ADMIN_TEXT_SETS.en), shape(ADMIN_TEXT_SETS.es));
  assert.deepEqual(shape(ADMIN_TEXT_SETS.en), shape(ADMIN_TEXT_SETS.it));
  for (const l of ADMIN_LANGS) assert.ok(T[l], `the page layout has texts for ${l}`);
});

test("the English admin texts contain no Spanish or Italian telltale words", () => {
  // The three subject builders are the participants' invitation subjects, in all three languages, shared by every admin set.
  const { subjectOne, subjectAll, subjectName, ...own } = ADMIN_TEXT_SETS.en;
  const flat = JSON.stringify(own, (_k, v) => (typeof v === "function" ? String(v) : v));
  for (const w of ["Reservas", "Cerrar", "Ajustes", "Asistió", "turno", "prenotazion", "Impostazioni", "correo", "foglio", "undefined"]) assert.ok(!new RegExp(w, "i").test(flat), w);
});

test("without the setting the panel is in the configured language", async () => {
  const { DB, env } = await setup();
  const s = await adminSession(env);
  assert.equal(await D.getSetting(DB, "admin_lang"), null);
  assert.equal(await D.getAdminLang(DB), C.adminLanguage);
  assert.equal(htmlLang(await get(env, s)), C.adminLanguage);
});

test("saving a language changes the language of the next request, and the message is in the new language", async () => {
  const { DB, env } = await setup();
  const s = await adminSession(env);
  for (const l of [...OTHERS, C.adminLanguage, ...OTHERS.reverse()]) {
    const r = await adminDo(env, s, `admin-lang:${l}`, { s: "settings" });
    assert.equal(code(r), "admin-lang");
    assert.equal(await D.getSetting(DB, "admin_lang"), l);
    const page = await (await call(env, req(r.headers.get("location"), { cookie: s.cookie }))).text();
    assert.equal(htmlLang(page), l);
    assert.ok(page.includes(ADMIN_TEXT_SETS[l].flash["admin-lang"]), `the confirmation is in ${l}`);
    assert.ok(page.includes(`<summary>${ADMIN_TEXT_SETS[l].set.summary}</summary>`), l);
    assert.ok(page.includes(`value="admin-lang:${l}" class="on" aria-pressed="true"`), "the chosen language is marked");
    for (const o of ADMIN_LANGS.filter((x) => x !== l)) assert.ok(page.includes(`value="admin-lang:${o}" class="plain" aria-pressed="false"`), o);
  }
});

test("an unknown language is refused, and a stored unknown value falls back to the configured language", async () => {
  const { DB, env } = await setup();
  const s = await adminSession(env);
  for (const bad of ["fr", "", "EN", "en ", "__proto__"]) {
    assert.equal(code(await adminDo(env, s, `admin-lang:${bad}`, { s: "settings" })), "denied", JSON.stringify(bad));
    assert.equal(await D.getSetting(DB, "admin_lang"), null, "nothing was stored");
  }
  assert.equal(code(await adminDo(env, s, "admin-lang", { s: "settings" })), "denied");
  for (const junk of ["fr", "", "EN", "1", "{}"]) {
    await D.setSetting(DB, "admin_lang", junk);
    assert.equal(await D.getAdminLang(DB), C.adminLanguage, JSON.stringify(junk));
    assert.equal(htmlLang(await get(env, s)), C.adminLanguage, JSON.stringify(junk));
  }
  await D.deleteSetting(DB, "admin_lang");
  assert.equal(htmlLang(await get(env, s)), C.adminLanguage);
});

test("the login page and a request without a session use the configured language, and nothing about the setting leaks", async () => {
  const { DB, env } = await setup();
  await D.setAdminLang(DB, OTHERS[0]);
  const r = await call(env, req("/admin"));
  assert.equal(htmlLang(await r.text()), C.adminLanguage);
});

test("every part of the panel the researcher downloads follows the stored language", async () => {
  const { DB, env } = await setup();
  const s = await adminSession(env);
  for (const l of ADMIN_LANGS) {
    await D.setAdminLang(DB, l);
    const csv = await call(env, req("/admin/csv", { cookie: s.cookie }));
    assert.match(csv.headers.get("content-disposition"), new RegExp(`filename="${ADMIN_TEXT_SETS[l].csv.bookingsFile}-`), l);
    assert.ok((await csv.text()).includes(ADMIN_TEXT_SETS[l].csv.bookingsHead), l);
    const sum = await call(env, req("/admin/csv-resumen", { cookie: s.cookie }));
    assert.match(sum.headers.get("content-disposition"), new RegExp(`filename="${ADMIN_TEXT_SETS[l].csv.summaryFile}-`), l);
  }
});

test("the e-mails the researcher receives (new booking, test e-mail) are in the stored language", async () => {
  for (const l of ADMIN_LANGS) {
    const { DB, env } = await setup({ ...RELAY, ADMIN_EMAIL: "researcher@example.org" });
    await D.setSetting(DB, "confirm_mode", "instant");
    await D.setAdminLang(DB, l);
    const m = relay();
    assert.equal((await book(env, { slot: `${DAY}T${A}` }, { fetchFn: m.fn })).status, 200);
    const toAdmin = m.calls.map((c) => c.json).filter((j) => j.to === "researcher@example.org");
    assert.equal(toAdmin.length, 1, l);
    assert.equal(toAdmin[0].subject, `${ADMIN_TEXT_SETS[l].mail.noticeConfirmed}: ${dayMonth(DAY)} ${A}`, l);
    assert.ok(toAdmin[0].text.includes(ADMIN_TEXT_SETS[l].mail.panelLine), l);
    // the test e-mail goes out through the panel, in the same language
    const s = await adminSession(env);
    const t = relay();
    assert.equal(code(await adminDo(env, s, "testmail", { s: "settings" }, NOW, t.fn)), "testmail");
    assert.equal(t.calls.at(-1).json.subject, ADMIN_TEXT_SETS[l].mail.testSubject, l);
  }
});

test("a booking cancelled by the person notifies the researcher in the stored language", async () => {
  const l = OTHERS[0];
  const { DB, env } = await setup({ ...RELAY, ADMIN_EMAIL: "researcher@example.org" });
  await D.setSetting(DB, "confirm_mode", "instant");
  await D.setAdminLang(DB, l);
  const m = relay();
  const r = await book(env, { slot: `${DAY}T${A}` }, { fetchFn: m.fn });
  const token = /\/(?:x|c)\/([A-Za-z0-9_-]{20,})/.exec(await r.text())?.[1];
  assert.ok(token, "the booking page carries the manage link");
  m.calls.length = 0;
  assert.equal((await call(env, req(`/x/${token}`, { method: "POST" }), NOW, m.fn)).status, 200);
  const toAdmin = m.calls.map((c) => c.json).filter((j) => j.to === "researcher@example.org");
  assert.equal(toAdmin.length, 1);
  assert.equal(toAdmin[0].subject, `${ADMIN_TEXT_SETS[l].mail.noticeCancelled}: ${dayMonth(DAY)} ${A}`);
});

test("an English admin works on a site whose public languages are only Spanish", () => {
  const cfg = rawConfig();
  cfg.languages = ["es"]; cfg.adminLanguage = "es";
  const some = () => ({ es: "a" });
  cfg.place = { long: some(), short: some(), room: some() };
  cfg.hero = { creditHtml: null }; cfg.texts = {};
  const script = `
import assert from "node:assert/strict";
import * as D from "./src/db.js";
import { T } from "./src/i18n.js";
import { AT } from "./src/admin_texts.js";
import { ADMIN_TEXT_SETS } from "./src/admin_texts.js";
import { C, setup, adminSession, adminDo, adminGet, call, req, code, relay, book, RELAY, DAY, NOW } from "./test-generic/helpers.mjs";
assert.deepEqual(Object.keys(T).sort(), ["en", "es", "it"], "every admin language has page texts");
const E = ADMIN_TEXT_SETS.en;
const { DB, env } = await setup({ ...RELAY, ADMIN_EMAIL: "researcher@example.org" });
const s = await adminSession(env);
assert.match(await adminGet(env, s), /<html lang="es"/);
assert.equal(code(await adminDo(env, s, "admin-lang:en", { s: "settings" })), "admin-lang");
for (const qs of ["?s=all", "?s=settings", "?s=studies", "?s=data", "?s=contacts", "?day=" + DAY]) {
  const h = await adminGet(env, s, qs);
  assert.match(h, /<html lang="en"/, qs);
  assert.ok(h.includes(E.title), qs);
  assert.ok(!/undefined|\\[object/.test(h), qs);
}
const settings = await adminGet(env, s, "?s=settings");
assert.ok(settings.includes(E.set.langTitle) && settings.includes('value="admin-lang:en" class="on"'));
assert.ok((await (await call(env, req("/admin/csv", { cookie: s.cookie }))).text()).includes(E.csv.bookingsHead));
// the public site is untouched: Spanish only
const home = await (await call(env, req("/"))).text();
assert.match(home, /<html lang="es"/);
assert.ok(!home.includes(E.title));
// the study editor and the printable consent sheet labels
const st = await adminGet(env, s, "?s=studies&st=study1&c=consent");
assert.ok(st.includes(E.consent.title) || st.includes(E.studies.editTitle));
// e-mail to the researcher
await D.setSetting(DB, "confirm_mode", "instant");
const m = relay();
assert.equal((await book(env, { slot: DAY + "T" + C.defaultTimes[0] }, { fetchFn: m.fn })).status, 200);
const toAdmin = m.calls.map((c) => c.json).filter((j) => j.to === "researcher@example.org");
assert.equal(toAdmin.length, 1);
assert.ok(toAdmin[0].subject.startsWith(E.mail.noticeConfirmed + ":"), toAdmin[0].subject);
console.log("ok");
`;
  const r = withConfig(cfg, script);
  assert.equal(r.status, 0, r.err + r.out);
  assert.match(r.out, /ok/);
});

test("requests in three admin languages in flight at the same time do not mix", async () => {
  // Three sites (three databases) with three stored languages, served by the same module instance at the same time.
  const sites = await Promise.all(ADMIN_LANGS.map(async (l) => {
    const { DB, env } = await setup({ ...RELAY });
    await D.setAdminLang(DB, l);
    return { l, env, s: await adminSession(env) };
  }));
  const qs = `?day=${DAY}&s=all`;
  const alone = Object.fromEntries(await Promise.all(sites.map(async ({ l, env, s }) => [l, strip(await get(env, s, qs))])));
  const order = [0, 1, 2, 2, 1, 0, 1, 0, 2, 0, 2, 1].map((i) => sites[i]);
  const got = await Promise.all(order.map(({ env, s }) => get(env, s, qs)));
  got.forEach((h, i) => {
    assert.equal(htmlLang(h), order[i].l, `request ${i}`);
    assert.equal(strip(h), alone[order[i].l], `request ${i} (${order[i].l}) equals the same request made alone`);
  });
  // the same through the per-language panels (what handleAdmin picks), all at once, on one database
  const { env } = await setup({ ...RELAY });
  const s = await adminSession(env);
  const loc = nowLocal(NOW);
  const ctx = { db: env.DB, now: NOW, nowMs: NOW.getTime(), today: loc.date, nowTime: loc.time, fetchFn: async () => { throw new Error("no network"); }, waitUntil: null, unconfigured: false, ipKey: async () => "k" };
  const direct = (l) => makeAdmin(l).handleAdmin(req(`/admin${qs}`, { cookie: s.cookie }), env, ctx).then((r) => r.text());
  const langs = ["en", "es", "it", "it", "en", "es", "en", "it", "es"];
  const pages = await Promise.all(langs.map(direct));
  pages.forEach((h, i) => assert.equal(htmlLang(h), langs[i], `direct request ${i}`));
  const singles = Object.fromEntries(await Promise.all(ADMIN_LANGS.map(async (l) => [l, strip(await direct(l))])));
  pages.forEach((h, i) => assert.equal(strip(h), singles[langs[i]], `direct request ${i} equals the one made alone`));
});

test("a language change while a request is in flight does not change that request", async () => {
  const { DB, env } = await setup({ ...RELAY });
  const s = await adminSession(env);
  const first = OTHERS[0], second = OTHERS[1];
  await D.setAdminLang(DB, first);
  // Start a request, change the language at once, start another: each page is wholly in one language.
  const p1 = get(env, s, "?s=all");
  const flip = D.setAdminLang(DB, second);
  const p2 = get(env, s, "?s=all");
  const [h1, , h2] = await Promise.all([p1, flip, p2]);
  for (const h of [h1, h2]) {
    const l = htmlLang(h);
    assert.ok([first, second].includes(l));
    const other = ADMIN_LANGS.filter((x) => x !== l);
    for (const o of other) assert.ok(!h.includes(`<summary>${ADMIN_TEXT_SETS[o].set.summary}</summary>`) || ADMIN_TEXT_SETS[o].set.summary === ADMIN_TEXT_SETS[l].set.summary);
  }
  assert.equal(htmlLang(await get(env, s, "?s=all")), second);
});

test("studies named by the panel in one admin language still count as the configuration's names in another", () => {
  for (const written of ADMIN_LANGS) {
    const reg = { table: true, studies: configIds().map((id) => ({ id, name: legacyName(id, written) })) };
    for (const reading of ADMIN_LANGS) assert.ok(usesConfigNames(reg, reading), `${written} read as ${reading}`);
    const renamed = { table: true, studies: configIds().map((id) => ({ id, name: "A name of my own" })) };
    for (const reading of ADMIN_LANGS) assert.ok(!usesConfigNames(renamed, reading));
  }
});
