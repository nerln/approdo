// The bridge to a questionnaire tool: the address of a study with {code} and {lang}, the codes, where the link appears and what the
// privacy page says when a code is in use.
import test from "node:test";
import assert from "node:assert/strict";
import * as D from "../src/db.js";
import { questUrl, parseQuest, randomCode, fillQuest, questIsLocal } from "../src/quest.js";
import { ensureSchema, UPGRADES } from "../src/migrate.js";
import { ADMIN_TEXT_SETS } from "../src/admin_texts.js";
import { sendReminders } from "../src/mail.js";
import { T } from "../src/i18n.js";
import { addDays, SESSION_MINUTES } from "../src/slots.js";
import { formFields } from "./forms.mjs";
import { C, LANGS, DAY, NOW, RELAY, at, makeDB, setup, relay, call, req, text, book, adminSession, adminDo, adminGet, code } from "./helpers.mjs";

const T0 = C.defaultTimes[0];
const URL1 = "https://q.example.org/page.html#code={code}&lang={lang}";
const AFTER = at(DAY, T0, SESSION_MINUTES);
async function withQuest(quest, extra = RELAY) {
  const { env } = await setup(extra);
  await D.seedConfigStudies(env.DB);
  const st = (await D.getRegistry(env.DB)).studies.find((x) => x.id === "study1");
  const { dataOf } = await import("../src/studies.js");
  assert.ok(await D.updateStudy(env.DB, "study1", dataOf(st, { quest }), NOW.toISOString(), st.raw));
  await D.setSetting(env.DB, "confirm_mode", "instant");
  return env;
}
const one = (env) => env.DB.raw.prepare("SELECT * FROM bookings ORDER BY created_at DESC, rowid DESC LIMIT 1").get();
const given = (env) => env.DB.raw.prepare("SELECT code FROM quest_codes").all().map((r) => r.code);

test("the address: https anywhere, http only for this computer, two placeholders and only after the host", () => {
  for (const ok of [URL1, "https://q.example.org/s?c={code}", "https://q.example.org", "https://q.example.org/{lang}/x", "http://127.0.0.1:8780/#code={code}", "http://localhost:8780/"]) assert.equal(questUrl(ok), ok);
  for (const bad of ["", "q.example.org", "http://q.example.org/", "http://127.0.0.1.example.org/", "http://localhost@example.org/", "https://{code}.example.org/", "https://q.example.org{code}/", "https://u:p@example.org/", "https://q.example.org/{name}", "https://q.example.org/{code", "javascript:alert(1)//{code}", "https://q.example.org/a b", 'https://q.example.org/"x', "https://q.example.org/<x>", "https://q.example.org/\u202ex", `https://q.example.org/${"x".repeat(500)}`]) assert.equal(questUrl(bad), null, bad);
  assert.equal(fillQuest(URL1, "K482", "es"), "https://q.example.org/page.html#code=K482&lang=es");
  assert.equal(questIsLocal(parseQuest({ url: "http://localhost:1/" })), true);
  assert.equal(questIsLocal(parseQuest({ url: "https://127.0.0.1:1/" })), true, "also with https");
  assert.equal(questIsLocal(parseQuest({ url: URL1 })), false);
  assert.deepEqual(parseQuest({ url: URL1, when: "x", shape: "constructor" }), { url: URL1, when: "booked", shape: "A123" });
});

test("codes have the agreed shapes and are never given twice in a study, not even after the booking is deleted", async () => {
  for (let i = 0; i < 200; i++) { assert.match(randomCode("A123"), /^[A-Z][0-9]{3}$/); assert.match(randomCode("AB1234"), /^[A-Z]{2}[0-9]{4}$/); }
  const env = await withQuest({ url: URL1, when: "booked", shape: "A123" });
  await book(env, {}, { fetchFn: relay().fn });
  const b = one(env);
  assert.match(b.qcode, /^[A-Z][0-9]{3}$/);
  assert.equal((await D.questOf(env.DB, b)).code, b.qcode);
  const { qcode, ...stale } = b;
  assert.deepEqual(await Promise.all([1, 2, 3].map(() => D.questCode(env.DB, stale, "A123"))), [qcode, qcode, qcode], "a caller with an old copy gets the same code");
  assert.deepEqual(given(env), [qcode], "and no claim is left behind");
  await D.purgeOldBookings(env.DB, addDays(DAY, 1));
  assert.equal(one(env), undefined, "the booking, and with it the link between person and code, is gone");
  assert.deepEqual(given(env), [qcode], "the bare code stays, so it is not given again");
});

test("when every code is taken there is no link, and booking still works", async () => {
  const env = await withQuest({ url: URL1, when: "booked", shape: "A123" });
  const ins = env.DB.raw.prepare("INSERT INTO quest_codes VALUES ('study1', ?)");
  env.DB.raw.exec("BEGIN");
  for (let l = 0; l < 26; l++) for (let n = 0; n < 1000; n++) ins.run(String.fromCharCode(65 + l) + String(n).padStart(3, "0"));
  env.DB.raw.exec("COMMIT");
  const r = await book(env, {}, { fetchFn: relay().fn });
  assert.equal(r.status, 200);
  assert.equal(one(env).status, "confirmed");
  assert.ok(!(await text(r)).includes("q.example.org"));
});

test("before the session: the link, with code and language, is on the page, in the confirmation and in the reminder", async () => {
  for (const lang of LANGS) {
    const env = await withQuest({ url: URL1, when: "booked", shape: "AB1234" });
    const m = relay();
    const page = await text(await book(env, {}, { fetchFn: m.fn, lang }));
    const b = one(env), link = `https://q.example.org/page.html#code=${b.qcode}&lang=${lang}`;
    assert.match(b.qcode, /^[A-Z]{2}[0-9]{4}$/);
    assert.ok(page.includes(link.replace("&", "&amp;")), "on the page");
    const mail = m.calls.find((x) => x.json.to === b.email).json;
    assert.ok(mail.text.includes(link) && mail.html.includes(link.replace("&", "&amp;")), "in the e-mail");
    await sendReminders(env, { db: env.DB, today: addDays(DAY, -1), nowMs: NOW.getTime(), fetchFn: m.fn });
    assert.ok(m.calls.at(-1).json.text.includes(link), "in the reminder");
    const again = await text(await call(env, req(`/c/${b.token}?lang=${lang}`)));
    assert.ok(again.includes(link.replace("&", "&amp;")), "on the page of the booking, later");
  }
});

test("a booking that waits for its confirmation shows no questionnaire; a cancelled one neither", async () => {
  const env = await withQuest({ url: URL1, when: "booked", shape: "A123" });
  await D.setSetting(env.DB, "confirm_mode", "email");
  const m = relay();
  const page = await text(await book(env, {}, { fetchFn: m.fn }));
  assert.ok(!(page + m.calls.map((x) => x.json.text).join()).includes("q.example.org"));
  const b = one(env);
  assert.equal(b.status, "pending");
  const done = await text(await call(env, req(`/c/${b.token}`, { method: "POST" }), NOW, m.fn));
  assert.ok(done.includes("q.example.org"), "after confirming it is there");
  await D.setStatus(env.DB, b.id, "cancelled", ["confirmed"]);
  assert.ok(!(await text(await call(env, req(`/c/${b.token}`)))).includes("q.example.org"));
});

test("after the session: nothing before, one e-mail when the researcher marks the person as attended, never a second one", async () => {
  const env = await withQuest({ url: URL1, when: "attended", shape: "A123" });
  const m = relay();
  const page = await text(await book(env, {}, { fetchFn: m.fn }));
  assert.ok(!(page + m.calls.map((x) => x.json.text).join()).includes("q.example.org"));
  const b = one(env), s = await adminSession(env, AFTER), before = m.calls.length;
  assert.equal(code(await adminDo(env, s, `attended:${b.id}`, {}, AFTER, m.fn)), "marked-quest");
  assert.equal(m.calls.length, before + 1);
  assert.equal(m.calls.at(-1).json.to, b.email);
  assert.ok(m.calls.at(-1).json.text.includes(`#code=${one(env).qcode}&`));
  await adminDo(env, s, `noshow:${b.id}`, {}, AFTER, m.fn);
  assert.equal(code(await adminDo(env, s, `attended:${b.id}`, {}, AFTER, m.fn)), "marked");
  assert.equal(m.calls.length, before + 1, "not twice");
  assert.ok((await text(await call(env, req(`/c/${b.token}`), AFTER))).includes("q.example.org"), "and it is on the page of the booking");
});

test("an address of the lab's own computer is only in the dashboard: never on a public page, never in an e-mail", async () => {
  for (const when of ["booked", "attended"]) {
    const env = await withQuest({ url: "http://127.0.0.1:8780/#code={code}&lang={lang}", when, shape: "A123" });
    const m = relay();
    let seen = await text(await book(env, {}, { fetchFn: m.fn }));
    const b = one(env), s = await adminSession(env, AFTER);
    const panel = await adminGet(env, s, `?s=agenda&day=${DAY}`, AFTER);
    const c = one(env).qcode;
    assert.ok(panel.includes(`http://127.0.0.1:8780/#code=${c}&amp;`) && panel.includes(`<strong>${c}</strong>`));
    const r = code(await adminDo(env, s, `attended:${b.id}`, {}, AFTER, m.fn));
    assert.equal(r, when === "attended" ? "marked-quest-hand" : "marked");
    seen += await text(await call(env, req(`/c/${b.token}`), AFTER));
    assert.ok(!(seen + JSON.stringify(m.calls)).includes("127.0.0.1"), when);
  }
});

test("an address that gets no links never gets this one either", async () => {
  for (const when of ["booked", "attended"]) {
    const env = await withQuest({ url: URL1, when, shape: "A123" }, { ...RELAY, NOLINK_DOMAINS: "example.edu" });
    const m = relay();
    await book(env, { email: "ada@example.edu" }, { fetchFn: m.fn });
    const s = await adminSession(env, AFTER);
    const r = code(await adminDo(env, s, `attended:${one(env).id}`, {}, AFTER, m.fn));
    assert.equal(r, when === "attended" ? "marked-quest-hand" : "marked");
    const sent = m.calls.filter((x) => x.json.to === "ada@example.edu").map((x) => x.json.text + x.json.html).join();
    assert.ok(sent && !/https?:|href|q\.example\.org/i.test(sent));
  }
});

test("privacy: without a code the page keeps its promise; with one it says pseudonymous and when the link is deleted", async () => {
  const page = async (env, l) => text(await call(env, req(`/privacidad?lang=${l}`)));
  for (const l of LANGS) {
    const [old, whole, mail] = T[l].privacyQuest, now = whole.replace("{mail}", mail);
    const plain = await withQuest({ url: "https://q.example.org/", when: "booked", shape: "A123" });
    assert.ok(!(await page(plain, l)).includes(now), `${l}: no code, no change`);
    const env = await withQuest({ url: URL1, when: "booked", shape: "A123" });
    const h = await page(env, l);
    assert.ok(h.includes(now) && !h.includes(old), l);
    assert.ok(now.includes(String(C.bookingRetentionDays)), `${l}: it says when`);
    // with the e-mails off no message carries the link, and the page does not speak of any
    const off = await page({ ...env, MAIL_RELAY_URL: undefined, MAIL_RELAY_KEY: undefined }, l);
    assert.ok(off.includes(whole.replace("{mail}", "")) && !off.includes(mail), `${l}: e-mails off`);
  }
  const env = await withQuest({ url: "https://q.example.org/", when: "booked", shape: "A123" });
  await book(env, {}, { fetchFn: relay().fn });
  assert.equal(one(env).qcode, null);
  assert.deepEqual(given(env), []);
});

test("the form of a study saves, refuses and removes the address; a form without the field leaves it alone; the codes are listed", async () => {
  const env = await withQuest(undefined, {});
  const s = await adminSession(env);
  const form = async () => formFields(await adminGet(env, s, "?s=studies&st=study1"), "study-save:study1");
  const stored = async () => (await D.getRegistry(env.DB)).studies.find((x) => x.id === "study1").quest;
  const save = async (over) => adminDo(env, s, "study-save:study1", { ...(await form()), ...over });
  assert.equal(code(await save({ quest_url: ` ${URL1} `, quest_when: "attended", quest_shape: "AB1234" })), "study-saved");
  assert.deepEqual(await stored(), { url: URL1, when: "attended", shape: "AB1234" });
  assert.equal(code(await save({ name: "Renamed" })), "study-saved");
  assert.deepEqual(await stored(), { url: URL1, when: "attended", shape: "AB1234" }, "an unrelated save keeps it");
  const { quest_url, ...without } = await form();
  await adminDo(env, s, "study-save:study1", without);
  assert.equal((await stored()).url, URL1);
  const bad = await save({ quest_url: "http://q.example.org/<b>" });
  const h = await text(bad);
  assert.equal(bad.status, 200);
  assert.ok(h.includes('value="http://q.example.org/&lt;b&gt;"') && !h.includes("/<b>"), "refused, with what was typed");
  assert.equal((await stored()).url, URL1);
  await book(env);
  await D.questOf(env.DB, one(env));
  assert.ok((await adminGet(env, s, "?s=studies&st=study1")).includes(`rows="6">${one(env).qcode}</textarea>`));
  await save({ quest_url: "" });
  assert.equal(await stored(), undefined);
});

test("a database of version 3 gets the column and the table, keeps its bookings, and the step can run twice", async () => {
  const DB = makeDB();
  DB.raw.exec("DROP TABLE quest_codes; ALTER TABLE bookings DROP COLUMN qcode; UPDATE settings SET value = '3' WHERE key = 'schema_version'");
  DB.raw.prepare("INSERT INTO bookings (id,token,study,date,time,name,email,email_key,status,created_at,reminded,lang) VALUES ('o','tok-old-aaaaaaaaaaaaaaaaaa','study1',?,?,'Old','old@example.org','old@example.org','confirmed',?,0,'en')").run(DAY, T0, NOW.toISOString());
  await ensureSchema(DB);
  await UPGRADES[3].run(DB);
  assert.equal(DB.raw.prepare("SELECT qcode FROM bookings WHERE id = 'o'").get().qcode, null);
  assert.equal(DB.raw.prepare("SELECT count(*) n FROM quest_codes").get().n, 0);
  assert.equal(DB.raw.prepare("SELECT value FROM settings WHERE key = 'schema_version'").get().value, "4");
});

test("the questionnaire texts exist in the three languages of the panel, with the same keys", () => {
  const k = (l) => JSON.stringify(Object.entries(ADMIN_TEXT_SETS[l].quest).map(([a, b]) => (typeof b === "object" ? [a, Object.keys(b)] : a)).sort());
  assert.equal(k("en"), k("es"));
  assert.equal(k("en"), k("it"));
});

test("the consent sheet the person signs: the built-in text tells about the code, and a text of the lab that does not is pointed out", async () => {
  const { consentWarnings, resolveConsent } = await import("../src/consent.js");
  const get = async (quest, consent) => {
    const env = await withQuest(quest);
    const x = (await D.getRegistry(env.DB)).studies.find((y) => y.id === "study1");
    return consent ? { ...x, consent } : x;
  };
  const words = { es: "seudónimas", en: "pseudonymous", it: "pseudonime" };
  for (const l of LANGS) {
    const plain = resolveConsent(l, await get({ url: "https://q.example.org/", when: "booked", shape: "A123" })).fields.storage;
    const coded = resolveConsent(l, await get({ url: URL1, when: "booked", shape: "A123" })).fields.storage;
    assert.ok(!plain.includes(words[l]) && /no se vinculan|non vengono collegati|not linked/.test(plain), l);
    assert.ok(coded.includes(words[l]) && !/no se vinculan|non vengono collegati|not linked/.test(coded), l);
    const own = await get({ url: URL1, when: "booked", shape: "A123" });
    const { parseConsent } = await import("../src/studies.js");
    for (const [storage, warned] of [["On a disk in the lab.", true], ["Under a participant code (código, codice); not linked to the booking.", true], ["Pseudonymous, seudónimas, pseudonime.", false]]) {
      own.consent = parseConsent({ [l]: { storage } });
      assert.equal(resolveConsent(l, own).fields.storage, storage);
      assert.equal(consentWarnings(l, own).includes("code"), warned, storage);
    }
    own.consent = undefined;
    assert.ok(!consentWarnings(l, { ...own, quest: undefined }).includes("code"));
  }
});

test("taking {code} out of the address does not bring the promise back while bookings still carry a code", async () => {
  const { dataOf } = await import("../src/studies.js");
  const { resolveConsent } = await import("../src/consent.js");
  const env = await withQuest({ url: URL1, when: "booked", shape: "A123" });
  await book(env, {}, { fetchFn: relay().fn });
  const study = async () => (await D.getRegistry(env.DB)).studies.find((x) => x.id === "study1");
  const st = await study();
  await D.updateStudy(env.DB, "study1", dataOf(st, { quest: undefined }), NOW.toISOString(), st.raw);
  assert.equal((await study()).quest, undefined);
  const l = LANGS[0], page = async () => text(await call(env, req(`/privacidad?lang=${l}`)));
  assert.ok(!(await page()).includes(T[l].privacyQuest[0]));
  assert.match(resolveConsent(l, await study()).fields.storage, /p?seud[oó]n/i);
  const s = await adminSession(env);
  assert.ok((await adminGet(env, s, `?s=agenda&day=${DAY}`)).includes(`<strong>${one(env).qcode}</strong>`), "the dashboard still shows the code that is stored");
  await D.purgeOldBookings(env.DB, addDays(DAY, 1));
  assert.ok((await page()).includes(T[l].privacyQuest[0]), "once those bookings are deleted the promise is true again");
});

test("two presses on Attended at the same moment send one e-mail; a failed one can be tried again", async () => {
  const env = await withQuest({ url: URL1, when: "attended", shape: "A123" });
  await book(env, {}, { fetchFn: relay().fn });
  const b = one(env), s = await adminSession(env, AFTER);
  const bad = relay(() => ({ ok: false, error: "quota" }));
  assert.equal(code(await adminDo(env, s, `attended:${b.id}`, {}, AFTER, bad.fn)), "mail-fail");
  const m = relay();
  await Promise.all([1, 2, 3].map(() => adminDo(env, s, `attended:${b.id}`, {}, AFTER, m.fn)));
  assert.equal(m.calls.length, 1);
});

test("an address copied from a browser, with the braces as %7B and %7D, is understood", () => {
  assert.equal(questUrl("https://q.example.org/?c=%7Bcode%7D&l=%7blang%7d"), "https://q.example.org/?c={code}&l={lang}");
});

test("the privacy page names the site of the questionnaire, and only when people are sent to it", async () => {
  for (const l of LANGS) {
    const page = async (env) => text(await call(env, req(`/privacidad?lang=${l}`)));
    const li = T[l].privacyQuestHost.replace("{host}", "q.example.org");
    const env = await withQuest({ url: URL1, when: "booked", shape: "A123" });
    const own = !/<li>(Cloudflare|La web y su base|The website and its database|Il sito e il suo database)/.test(T[l].privacy);
    assert.equal((await page(env)).includes(li), !own, l);
    assert.equal((await page({ ...env, SELF_HOSTED: true })).includes(li), !own, `${l}: own server`);
    assert.ok(!(await page(await withQuest({ url: "http://127.0.0.1:8780/", when: "booked", shape: "A123" }))).includes("127.0.0.1"));
    assert.ok(!(await page(await withQuest(undefined))).includes(T[l].privacyQuestHost.replace("<li>{host}: ", "")));
  }
});

test("the consent sheet has a line for the participant code when there is one", async () => {
  const sheet = async (quest) => { const env = await withQuest(quest); const s = await adminSession(env); return text(await call(env, req(`/admin/consent?study=study1&lang=${LANGS[0]}`, { cookie: s.cookie }))); };
  assert.ok((await sheet({ url: URL1, when: "booked", shape: "A123" })).includes("sheet-code"));
  assert.ok(!(await sheet({ url: "https://q.example.org/", when: "booked", shape: "A123" })).includes("sheet-code"));
});
