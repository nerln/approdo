// Automatic scrolling of the public booking form (public/booking.js): the markup it relies on, and its decision logic
// (pure functions, run here without a browser; the DOM part of the script only starts when a document exists).
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { TESTED, DAY, C, setup, call, req, text, book } from "./helpers.mjs";

const SRC = readFileSync(new URL("../public/booking.js", import.meta.url), "utf8");
const mod = { exports: {} };
vm.runInNewContext(SRC, { module: mod }, { filename: "booking.js" });
// Objects made inside the vm have another Object prototype: a JSON round trip makes them comparable with deepEqual.
const plain = (f) => (...a) => JSON.parse(JSON.stringify(f(...a)));
const { nextStep, isScrollKey } = mod.exports;
const readiness = plain(mod.exports.readiness), decide = plain(mod.exports.decide);

test("the script loads without a document and exports its decision functions", () => {
  for (const k of ["readiness", "nextStep", "isScrollKey", "decide"]) assert.equal(typeof mod.exports[k], "function");
});

test("markup: the step ids, the form and the script tag are there on every language", async () => {
  const { env } = await setup();
  for (const lang of TESTED) {
    const html = await text(await call(env, req(`/?lang=${lang}`)));
    for (const id of ["s1", "s2", "s3", "name", "email", "accept"]) assert.ok(html.includes(`id="${id}"`), `${lang}: #${id}`);
    assert.ok(html.includes('id="book-form"') && html.includes('type="submit"'), `${lang}: form and submit button`);
    assert.equal(html.split('<script src="/booking.js"').length - 1, 1, `${lang}: one script tag for /booking.js`);
    assert.ok(!/<script(?![^>]*\bsrc=)[^>]*>/.test(html.replace(/<script[^>]*turnstile[^>]*>/g, "")), `${lang}: no inline script`);
  }
});

test("markup: the step titles carry a scroll margin, and the page has no script when there are no slots", async () => {
  assert.match(readFileSync(new URL("../public/style.css", import.meta.url), "utf8"), /\.step-title\{[^}]*scroll-margin-top:/);
  const { env } = await setup({}, { openDay: false });
  const html = await text(await call(env, req("/")));
  assert.ok(!html.includes("/booking.js") && !html.includes('id="book-form"'));
});

test("a server error page keeps the error box the script looks for, and still loads the script", async () => {
  const { env } = await setup();
  const r = await book(env, { name: "" });
  const html = await text(r);
  assert.ok(html.includes('id="err"'), "the error box has the id the script checks");
  assert.ok(html.includes('src="/booking.js"'));
  assert.ok(SRC.includes('getElementById("err")'));
});

const none = { slot: false, name: "", emailValid: false, checks: [false, false] };
test("readiness: each step needs the ones before it", () => {
  assert.deepEqual(readiness(none), { s2: false, s3: false, submit: false });
  assert.deepEqual(readiness({ ...none, slot: true }), { s2: true, s3: false, submit: false });
  assert.deepEqual(readiness({ ...none, slot: true, name: "  ", emailValid: true }), { s2: true, s3: false, submit: false }, "a blank name is empty");
  assert.deepEqual(readiness({ ...none, slot: true, name: "A", emailValid: false }).s3, false, "an invalid e-mail is not enough");
  assert.deepEqual(readiness({ slot: true, name: "A", emailValid: true, checks: [true, false] }), { s2: true, s3: true, submit: false });
  assert.deepEqual(readiness({ slot: true, name: "A", emailValid: true, checks: [true, true] }), { s2: true, s3: true, submit: true });
  assert.equal(readiness({ slot: true, name: "A", emailValid: true, checks: [] }).submit, false, "no required boxes is not a step");
  assert.equal(readiness({ slot: false, name: "A", emailValid: true, checks: [true] }).submit, false, "ticking first does not jump to the button");
});

test("nextStep: the furthest ready step that is not handled; each step once", () => {
  const f = (o) => ({ slot: true, name: "A", emailValid: true, checks: [true], ...o });
  assert.equal(nextStep(none, {}), "");
  assert.equal(nextStep({ ...none, slot: true }, {}), "s2");
  assert.equal(nextStep({ ...none, slot: true }, { s2: true }), "", "once per step");
  assert.equal(nextStep(f({ checks: [false] }), { s2: true }), "s3");
  assert.equal(nextStep(f({ checks: [false] }), { s2: true, s3: true }), "");
  assert.equal(nextStep(f(), { s2: true, s3: true }), "submit");
  assert.equal(nextStep(f(), {}), "submit", "everything filled out of order: straight to the button, not to the steps behind");
  assert.equal(nextStep(f(), { s2: true, s3: true, submit: true }), "");
  assert.equal(nextStep(f({ name: "" }), { s2: true, s3: true }), "", "a step already handled is not repeated when a field is emptied");
});

test("isScrollKey: page keys always, arrows and space only outside form controls", () => {
  for (const k of ["PageDown", "PageUp", "Home", "End"]) assert.ok(isScrollKey(k, "INPUT"));
  for (const k of ["ArrowDown", "ArrowUp", " "]) { assert.ok(isScrollKey(k, "BODY"), k); assert.ok(!isScrollKey(k, "INPUT"), k); assert.ok(!isScrollKey(k, "BUTTON"), k); }
  assert.ok(!isScrollKey("Tab", "BODY") && !isScrollKey("a", "BODY") && !isScrollKey("Enter", "BODY"));
});

const base = { hasError: false, recentManual: Infinity, keyboardBrowse: false, top: 900, bottom: 1200, vh: 800, align: "start" };
test("decide: scrolls forward to a block below the viewport", () => {
  assert.deepEqual(decide(base), { go: true, consume: true });
  assert.deepEqual(decide({ ...base, top: 700, bottom: 1100 }), { go: true, consume: true }, "partly visible still scrolls");
  assert.deepEqual(decide({ ...base, align: "center", top: 700, bottom: 760 + 100 }), { go: true, consume: true });
});
test("decide: nothing when the target is fully visible, behind, or the page showed an error", () => {
  assert.deepEqual(decide({ ...base, top: 100, bottom: 400 }), { go: false, consume: true }, "fully visible");
  assert.deepEqual(decide({ ...base, top: -300, bottom: 200 }), { go: false, consume: true }, "already above: never backwards");
  assert.deepEqual(decide({ ...base, top: 4, bottom: 1000 }), { go: false, consume: true }, "already at the top edge");
  assert.deepEqual(decide({ ...base, align: "center", top: -50, bottom: 10 }), { go: false, consume: true }, "button above");
  assert.deepEqual(decide({ ...base, hasError: true }), { go: false, consume: true }, "server error page");
});
test("decide: a manual scroll in the last second, or arrow keys on the slots, hold the scroll without using up the step", () => {
  assert.deepEqual(decide({ ...base, recentManual: 400 }), { go: false, consume: false });
  assert.deepEqual(decide({ ...base, recentManual: 999 }), { go: false, consume: false });
  assert.deepEqual(decide({ ...base, recentManual: 1000 }), { go: true, consume: true });
  assert.deepEqual(decide({ ...base, keyboardBrowse: true }), { go: false, consume: false });
});

test("the script keeps its promises in source: smooth unless reduced motion, no focus on touch, no wait for the anti-bot widget", () => {
  assert.match(SRC, /prefers-reduced-motion: reduce/);
  assert.match(SRC, /"smooth"/);
  assert.match(SRC, /touchDevice\(\)/);
  assert.ok(!/turnstile|cf-turnstile/i.test(SRC));
  assert.ok(!/addEventListener\("(input|keyup)"/.test(SRC), "never on each keystroke");
});
