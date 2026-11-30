// The public booking form: the month calendar (markup drawn by src/pages.js) and the script public/booking.js (automatic scrolling, the
// calendar behaviour). The decision logic of the script is made of pure functions, run here without a browser; the DOM part of the
// script only starts when a document exists. The behaviour in a real browser is tried by hand with a headless browser (see the report of 0.6.0).
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { TESTED, DAY, MONDAY, C, setup, call, req, text, book, ENV, makeDB } from "./helpers.mjs";
import * as D from "../src/db.js";
import { T } from "../src/i18n.js";
import { indexPage } from "../src/pages.js";
import { prettyDay, prettyMonth, weekdayNames, monthWeeks, addDays, DAYS_AHEAD } from "../src/slots.js";

const SRC = readFileSync(new URL("../public/booking.js", import.meta.url), "utf8");
const CSS = readFileSync(new URL("../public/style.css", import.meta.url), "utf8");
const mod = { exports: {} };
vm.runInNewContext(SRC, { module: mod }, { filename: "booking.js" });
// Objects made inside the vm have another Object prototype: a JSON round trip makes them comparable with deepEqual.
const plain = (f) => (...a) => JSON.parse(JSON.stringify(f(...a)));
const { isComplete, inPlace, targetY, arrived, slotsDelta, isScrollKey, shouldFocusName, monthOf, neighbourMonth, dayInMonth, OFFSET, TOLERANCE } = mod.exports;
const firstIncomplete = plain(mod.exports.firstIncomplete), plan = plain(mod.exports.plan), pickDay = plain(mod.exports.pickDay);

test("the script loads without a document and exports its decision functions", () => {
  for (const k of ["firstIncomplete", "isComplete", "plan", "inPlace", "targetY", "arrived", "slotsDelta", "isScrollKey", "shouldFocusName", "pickDay", "monthOf", "neighbourMonth"]) assert.equal(typeof mod.exports[k], "function", k);
  assert.equal(OFFSET, 12);
  assert.equal(TOLERANCE, 8);
});

// ---- the markup ------------------------------------------------------------------------------------------------------------------------

test("markup: the step ids, the form and the script tag are there on every language", async () => {
  const { env } = await setup();
  for (const lang of TESTED) {
    const html = await text(await call(env, req(`/?lang=${lang}`)));
    for (const id of ["s1", "s2", "s3", "name", "email", "accept"]) assert.ok(html.includes(`id="${id}"`), `${lang}: #${id}`);
    assert.ok(html.includes('id="book-form"') && html.includes('type="submit"'), `${lang}: form and submit button`);
    assert.equal(html.split('<script src="/booking.js"').length - 1, 1, `${lang}: one script tag for /booking.js`);
    assert.ok(!/<script(?![^>]*\bsrc=)[^>]*>/.test(html.replace(/<script[^>]*turnstile[^>]*>/g, "")), `${lang}: no inline script`);
    assert.ok(!/\sstyle=/.test(html), `${lang}: no style attribute`);
  }
});

test("markup: the step titles carry a scroll margin, and the page has no script when there are no slots", async () => {
  assert.match(CSS, /\.step-title\{[^}]*scroll-margin-top:/);
  const { env } = await setup({}, { openDay: false });
  const html = await text(await call(env, req("/")));
  assert.ok(!html.includes("/booking.js") && !html.includes('id="book-form"') && !html.includes('id="cal"'));
});

test("a server error page keeps the error box, still loads the script, and the script does not hold its scroll back because of it", async () => {
  const { env } = await setup();
  const r = await book(env, { name: "" });
  const html = await text(r);
  assert.ok(html.includes('id="err"'), "the error box is there");
  assert.ok(html.includes('src="/booking.js"'));
  assert.ok(html.includes('id="cal"'), "and the calendar");
  assert.ok(!SRC.includes('getElementById("err")'), "R1: the error box is not a reason to stay where the page is");
});

// The page for given days, as the form draws it (without a database).
const page = (lang, days, today = "", values = {}) => indexPage(ENV(makeDB()), { lang, explicit: true }, { study: "study1", days, formToken: "T", today, values });
const DAYS = [
  { date: "2026-11-18", slots: ["10:00", "11:00", "12:00"] },
  { date: "2026-11-30", slots: ["10:00"] },
  { date: "2027-01-05", slots: ["10:00", "11:00"] },
];
const calOf = (html) => html.slice(html.indexOf('<div class="cal"'), html.indexOf("</form>"));

test("calendar: one month view for each month with a bookable day, hidden without the script, before the day fieldsets", () => {
  for (const lang of TESTED) {
    const html = page(lang, DAYS);
    const c = calOf(html);
    assert.match(c, /^<div class="cal" id="cal" role="group" aria-label="[^"]+" data-chosen="[^"]+" data-shown="[^"]+" hidden>/, lang);
    assert.ok(html.indexOf('id="cal"') < html.indexOf('<fieldset class="day"'), `${lang}: the calendar comes before the days`);
    const months = [...html.matchAll(/<div class="cal-month" data-month="([\d-]+)"( hidden)?>/g)];
    assert.deepEqual(months.map((m) => m[1]), ["2026-11", "2027-01"], `${lang}: December has no bookable day, so no view`);
    assert.deepEqual(months.map((m) => !!m[2]), [false, true], `${lang}: only the first view is visible`);
    for (const m of months) assert.ok(html.includes(`<caption>${prettyMonth(m[1], lang)}</caption>`), `${lang}: caption ${m[1]}`);
    // every fieldset of a day names its date
    assert.deepEqual([...html.matchAll(/<fieldset class="day" data-date="([\d-]+)">/g)].map((m) => m[1]), DAYS.map((d) => d.date), lang);
  }
});

test("calendar: Monday first, short names to see and full names to hear, in every language", () => {
  for (const lang of TESTED) {
    const html = page(lang, DAYS);
    const names = weekdayNames(lang);
    assert.equal(names.length, 7);
    const head = /<thead><tr>(.*?)<\/tr><\/thead>/.exec(html)[1];
    const ths = [...head.matchAll(/<th scope="col"><span aria-hidden="true">([^<]+)<\/span><span class="sr-only">([^<]+)<\/span><\/th>/g)];
    assert.deepEqual(ths.map((m) => [m[1], m[2]]), names.map((w) => [w.short, w.long]), lang);
  }
  assert.deepEqual(weekdayNames("en").map((w) => w.long), ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"]);
  assert.deepEqual(weekdayNames("it").map((w) => w.long.slice(0, 3)), ["lun", "mar", "mer", "gio", "ven", "sab", "dom"]);
  assert.deepEqual(weekdayNames("es").map((w) => w.long.slice(0, 3)), ["lun", "mar", "mié", "jue", "vie", "sáb", "dom"]);
});

test("monthWeeks: weeks start on Monday, the cells outside the month are empty", () => {
  const nov = monthWeeks("2026-11"); // the 1st is a Sunday
  assert.equal(nov.length, 6);
  assert.deepEqual(nov[0], [null, null, null, null, null, null, "2026-11-01"]);
  assert.deepEqual(nov[5], ["2026-11-30", null, null, null, null, null, null]);
  const feb = monthWeeks("2027-02"); // the 1st is a Monday, 28 days: exactly four weeks
  assert.equal(feb.length, 4);
  assert.equal(feb[0][0], "2027-02-01");
  assert.equal(feb[3][6], "2027-02-28");
  assert.equal(monthWeeks("2028-02").flat().filter(Boolean).length, 29, "a leap year");
  assert.equal(monthWeeks("2026-12").flat().filter(Boolean).length, 31);
});

test("calendar: a day with slots is a button with the number of free slots; every other day is a plain muted cell", () => {
  for (const lang of TESTED) {
    const S = T[lang];
    const html = page(lang, DAYS);
    for (const d of DAYS) {
      const re = new RegExp(`<button type="button" class="cal-day" data-date="${d.date}" aria-pressed="false" aria-label="([^"]+)"><span class="cal-num">${Number(d.date.slice(8))}</span></button>`);
      const m = re.exec(html);
      assert.ok(m, `${lang}: button of ${d.date}`);
      assert.equal(m[1], S.calDay(prettyDay(d.date, lang), d.slots.length), `${lang}: its name has the day and the count`);
    }
    assert.equal((html.match(/class="cal-day"/g) || []).length, DAYS.length, `${lang}: no other button`);
    assert.ok(html.includes('<td class="cal-off"><span class="cal-num">17</span></td>'), `${lang}: a day without slots is a plain cell`);
    assert.ok(!/<td class="cal-off"><button/.test(html));
  }
  // one slot and several slots say it differently, in every language
  for (const lang of TESTED) {
    const one = T[lang].calDay("X", 1), many = T[lang].calDay("X", 3);
    assert.notEqual(one, many, lang);
    assert.ok(many.includes("3"), lang);
  }
  // the name of a day that is offered "today" carries the same tag as the legend of its fieldset
  const html = page("en", [{ date: "2026-11-18", slots: ["10:00"], short: true }]);
  assert.ok(html.includes(`aria-label="${T.en.calDay("Wednesday 18 November" + T.en.todayTag, 1)}"`));
});

test("calendar: today is marked by a class (and aria-current on its button), whether or not it can be booked", () => {
  const off = page("en", DAYS, "2026-11-17");
  assert.ok(off.includes('<td class="cal-off cal-today"><span class="cal-num">17</span></td>'));
  const on = page("en", DAYS, "2026-11-18");
  assert.match(on, /<td class="cal-today"><button type="button" class="cal-day" data-date="2026-11-18" aria-pressed="false" aria-label="[^"]+" aria-current="date">/);
  assert.equal((on.match(/cal-today/g) || []).length, 1);
  assert.ok(!page("en", DAYS).includes("cal-today"), "no date given, no mark");
});

test("calendar: previous and next buttons only when there is more than one month, disabled at the two ends", () => {
  for (const lang of TESTED) {
    const S = T[lang];
    const html = page(lang, DAYS);
    const views = html.split('<div class="cal-month"').slice(1);
    assert.equal(views.length, 2);
    for (const [i, v] of views.entries()) {
      assert.equal((v.match(/class="cal-nav cal-prev"/g) || []).length, 1, `${lang}: view ${i} has a previous button`);
      assert.equal((v.match(/class="cal-nav cal-next"/g) || []).length, 1, `${lang}: view ${i} has a next button`);
      assert.ok(v.includes(`<button type="button" class="cal-nav cal-prev" aria-label="${S.calPrev}"${i === 0 ? " disabled" : ""}>`), `${lang}: previous, view ${i}`);
      assert.ok(v.includes(`<button type="button" class="cal-nav cal-next" aria-label="${S.calNext}"${i === 1 ? " disabled" : ""}>`), `${lang}: next, view ${i}`);
    }
  }
  const one = page("en", [DAYS[0], DAYS[1]]);
  assert.ok(!one.includes("cal-nav"), "one month: no buttons");
  assert.equal((one.match(/class="cal-month"/g) || []).length, 1);
});

test("calendar: every month view has the same number of weeks, so that the page below does not move", () => {
  const html = page("en", DAYS); // November 2026 has six weeks, January 2027 five
  const rows = (v) => (v.match(/<tr>|<tr aria-hidden="true">/g) || []).length - 1; // minus the weekday row
  const views = html.split('<div class="cal-month"').slice(1);
  assert.deepEqual(views.map(rows), [6, 6]);
  assert.equal((html.match(/<tr aria-hidden="true">/g) || []).length, 1);
});

test("calendar: the texts exist in every built-in language, none of them is the text of another", () => {
  for (const k of ["calLabel", "calPrev", "calNext", "calChosen", "calShown"]) {
    const set = new Set();
    for (const l of TESTED) { assert.ok(T[l][k] && typeof T[l][k] === "string", `${l}.${k}`); set.add(T[l][k]); }
    assert.equal(set.size, TESTED.length, `${k} is translated`);
  }
  for (const l of TESTED) assert.equal(typeof T[l].calDay, "function", l);
});

test("calendar: the real page draws it from the open days, in the language of the page", async (t) => {
  // A second month needs a booking window that reaches 15 days past the clock of the tests; a shorter window is reported as skipped.
  if (DAYS_AHEAD < 16) return t.skip(`the booking window is ${DAYS_AHEAD} days, too short to reach a second month`);
  const { DB, env } = await setup();
  const later = addDays(MONDAY, 15); // the first days of December with the clock of the tests
  await D.openDay(DB, later, C.defaultTimes);
  for (const lang of TESTED) {
    const html = await text(await call(env, req(`/?lang=${lang}`)));
    assert.ok(html.includes(`data-date="${DAY}"`) && html.includes(`data-date="${later}"`), lang);
    assert.ok(html.includes(`<caption>${prettyMonth(DAY.slice(0, 7), lang)}</caption>`) && html.includes(`<caption>${prettyMonth(later.slice(0, 7), lang)}</caption>`), lang);
    assert.ok(html.includes('class="cal-today"') || html.includes("cal-off cal-today"), `${lang}: today is marked (the clock of the tests is ${MONDAY})`);
    assert.ok(html.includes(`<td class="cal-off cal-today"><span class="cal-num">${Number(MONDAY.slice(8))}</span></td>`) || html.includes(`data-date="${MONDAY}"`), lang);
  }
});

test("calendar: when several studies are open the days are the same for every study, so the script never redraws the calendar", () => {
  assert.ok(!/\bcal\b|cal-/.test(SRC.slice(SRC.indexOf("function showStudy"), SRC.indexOf("// ---- The month calendar"))), "showStudy does not touch the calendar");
  assert.ok(!/study/i.test(SRC.slice(SRC.indexOf("// ---- The month calendar"), SRC.indexOf("form.addEventListener(\"change\""))), "the calendar code knows nothing of studies");
});

test("style: the calendar has its own rules, with the tokens of the theme, a focus ring and cells of at least 44 px", () => {
  assert.match(CSS, /\.cal\{[^}]*max-width:26\.25rem/);
  assert.match(CSS, /\.cal td\{height:44px/);
  assert.match(CSS, /\.cal \.cal-day\{[^}]*height:44px;min-height:44px/);
  assert.match(CSS, /\.cal \.cal-day:focus-visible\{outline:3px solid var\(--focus\)/);
  assert.match(CSS, /\.cal-today /);
  assert.match(CSS, /has-choice/);
  assert.match(CSS, /\.cal \.cal-nav\{[^}]*width:44px[^}]*height:44px/);
  const block = CSS.slice(CSS.indexOf("/* month calendar"), CSS.indexOf(".summary{"));
  assert.ok(!/#[0-9a-fA-F]{3,8}\b/.test(block), "no hard-coded colour in the calendar rules");
});

// ---- R1 to R4: what a change asks for ----------------------------------------------------------------------------------------------------

const full = { slot: true, name: "A", emailValid: true, checks: [true, true] };
const none = { slot: false, name: "", emailValid: false, checks: [false, false] };

test("firstIncomplete: the name, then the e-mail, then the boxes, then the button", () => {
  assert.equal(firstIncomplete({ ...full, name: "" }), "s2");
  assert.equal(firstIncomplete({ ...full, name: "   " }), "s2", "a blank name is empty");
  assert.equal(firstIncomplete({ ...full, emailValid: false }), "s2");
  assert.equal(firstIncomplete({ ...full, name: "", checks: [false, false] }), "s2", "step 2 comes before step 3");
  assert.equal(firstIncomplete({ ...full, checks: [true, false] }), "s3");
  assert.equal(firstIncomplete({ ...full, checks: [false, true] }), "s3");
  assert.equal(firstIncomplete(full), "submit");
  assert.equal(firstIncomplete({ ...full, checks: [] }), "submit", "no required box: nothing to tick");
});

test("isComplete: a slot, a name, a valid e-mail and every required box", () => {
  assert.ok(isComplete(full));
  assert.ok(!isComplete({ ...full, slot: false }));
  assert.ok(!isComplete({ ...full, name: " " }));
  assert.ok(!isComplete({ ...full, emailValid: false }));
  assert.ok(!isComplete({ ...full, checks: [true, false] }));
  assert.ok(!isComplete(none));
});

test("R1: every slot chosen by tap, click, Space or Enter leads to the first step that is not complete; also the second time", () => {
  const slot = { kind: "slot", arrow: false };
  assert.equal(plan(slot, { ...none, slot: true }), "s2");
  assert.equal(plan(slot, { ...none, slot: true, name: "A" }), "s2", "e-mail still missing");
  assert.equal(plan(slot, { ...none, slot: true, name: "A", emailValid: true }), "s3");
  assert.equal(plan(slot, { ...full, checks: [true, false] }), "s3");
  assert.equal(plan(slot, full), "submit");
  // "every time": the function keeps no memory, the same change gives the same answer again
  assert.equal(plan(slot, { ...none, slot: true }), plan(slot, { ...none, slot: true }));
  assert.equal(plan(slot, { ...none, slot: true }), "s2");
  assert.equal(plan(slot, none), "", "no slot checked, nothing to lead from");
});

test("R2: arrow keys moving through the slots never scroll", () => {
  const arrow = { kind: "slot", arrow: true };
  for (const f of [{ ...none, slot: true }, full, { ...full, checks: [false, false] }]) assert.equal(plan(arrow, f), "");
  assert.equal(plan({ kind: "study", arrow: true }, none), "");
  // the keys are told apart from a click by the script: an arrow key is down while the radio changes
  assert.match(SRC, /arrowHeld/);
  assert.match(SRC, /\^Arrow\(Up\|Down\|Left\|Right\)\$/);
});

test("R3: the last required box ticked on a complete form brings the button; any other box does not", () => {
  const tick = { kind: "check", checked: true };
  assert.equal(plan(tick, full), "submit");
  assert.equal(plan(tick, { ...full, checks: [true, false] }), "", "a box is still open");
  assert.equal(plan(tick, { ...full, name: "" }), "", "the form is not complete");
  assert.equal(plan(tick, { ...full, slot: false }), "", "no slot");
  assert.equal(plan({ kind: "check", checked: false }, { ...full, checks: [true, false] }), "", "unticking never scrolls");
  assert.equal(plan({ kind: "check", checked: false }, full), "", "a box unticked while the form is complete: not a tick");
});

test("R4: a change of the name or the e-mail never scrolls", () => {
  for (const f of [none, { ...none, slot: true }, full, { ...full, name: "" }]) assert.equal(plan({ kind: "other", arrow: false }, f), "");
  assert.ok(!/addEventListener\("input"/.test(SRC), "never on each keystroke");
  assert.ok(/addEventListener\("keyup", function \(\) \{ arrowHeld = false; \}, true\)/.test(SRC) && (SRC.match(/addEventListener\("keyup"/g) || []).length === 1, "the only key-up handler just clears the arrow flag");
  // the script reacts to the boxes marked required, not to the name and the e-mail
  assert.match(SRC, /t\.type === "checkbox" && t\.required/);
});

test("the choice of the study leads to the slots while no slot is chosen, and to nothing once one is", () => {
  assert.equal(plan({ kind: "study", arrow: false }, none), "s1");
  assert.equal(plan({ kind: "study", arrow: false }, { ...none, slot: true }), "");
});

// ---- R5: no scroll when the target is in place ---------------------------------------------------------------------------------------------

const view = { top: 0, height: 800 };
test("R5: a step whose title is between the top edge (after the offset) and the first quarter of the visible area is in place", () => {
  const at = (top) => inPlace("step", { top, bottom: top + 24 }, view, 0);
  assert.ok(at(12), "exactly where a scroll puts it");
  assert.ok(at(OFFSET - TOLERANCE), "a few pixels short of the offset still counts");
  assert.ok(at(150));
  assert.ok(at(200), "the first quarter of 800 is 200");
  assert.ok(!at(201), "below the first quarter");
  assert.ok(!at(500));
  assert.ok(!at(1000), "below the screen");
  assert.ok(!at(0), "touching the top edge: the offset is gone");
  assert.ok(!at(-40), "above the top edge");
  assert.ok(inPlace("step", { top: 60, bottom: 84 }, view, 48), "a sticky header of 48 px moves the limit");
  assert.ok(!inPlace("step", { top: 40, bottom: 64 }, view, 48));
  assert.ok(inPlace("step", { top: 260, bottom: 284 }, { top: 100, height: 800 }, 0), "the visible area may start lower (visual viewport)");
  assert.ok(!inPlace("step", { top: 301, bottom: 320 }, { top: 100, height: 800 }, 0));
});
test("R5: the button is in place when it is fully inside the visible area", () => {
  const b = (top, h = 48) => inPlace("button", { top, bottom: top + h }, view, 0);
  assert.ok(b(100) && b(0) && b(752), "fully visible");
  assert.ok(!b(753), "its bottom edge is 1 px below");
  assert.ok(!b(-1), "its top edge is above");
  assert.ok(!b(790) && !b(900));
  assert.ok(!inPlace("button", { top: 20, bottom: 68 }, view, 48), "under a sticky header");
  assert.ok(inPlace("button", { top: 100, bottom: 148 }, { top: 90, height: 300 }, 0));
  assert.ok(!inPlace("button", { top: 340, bottom: 388 }, { top: 0, height: 300 }, 0), "a keyboard makes the visible area smaller");
});

// ---- R6: mechanics -------------------------------------------------------------------------------------------------------------------------

test("R6: the target position puts a title 12 px below the top edge, or shows the button with a margin under it, and stays inside the page", () => {
  const max = 3000;
  assert.equal(targetY("step", { top: 500, height: 24 }, 1000, view, 0, max), 1488, "scrollY + top - 12");
  assert.equal(targetY("step", { top: -300, height: 24 }, 1000, view, 0, max), 688, "also backwards: the first step that is not complete may be above");
  assert.equal(targetY("step", { top: 500, height: 24 }, 1000, view, 48, max), 1440, "a sticky header of 48 px");
  assert.equal(targetY("step", { top: 500, height: 24 }, 1000, { top: 100, height: 500 }, 0, max), 1388, "the top of the visual viewport");
  assert.equal(targetY("button", { top: 700, height: 48 }, 1000, view, 0, max), 1000 + 748 - (view.top + view.height - 24), "a button below: its bottom ends 24 px above the bottom edge, no further");
  assert.equal(targetY("button", { top: 700, height: 48 }, 1000, { top: 0, height: 400 }, 0, max), 1372, "a smaller visible area");
  assert.equal(targetY("button", { top: -200, height: 48 }, 1000, view, 0, max), 788, "a button above the visible area ends 12 px below the top edge");
  assert.equal(targetY("step", { top: 9000, height: 24 }, 1000, view, 0, max), 3000, "never beyond the end of the page");
  assert.equal(targetY("button", { top: 2900, height: 48 }, 1000, view, 0, 1200), 1200);
  assert.equal(targetY("step", { top: -5000, height: 24 }, 1000, view, 0, max), 0, "never above the start");
  assert.equal(targetY("step", { top: 100.4, height: 24 }, 0, view, 0, max), 88, "whole pixels");
});

test("R6: the page has arrived when it is within 8 px of the target; a target at the end of the page is reached at the end", () => {
  assert.ok(arrived(1000, 1000) && arrived(1000, 1008) && arrived(1008, 1000));
  assert.ok(!arrived(1000, 1009) && !arrived(1009, 1000));
  const max = 1200, t = targetY("step", { top: 900, height: 24 }, 1000, view, 0, max); // 1888 wanted, the page ends at 1200
  assert.equal(t, max);
  assert.ok(arrived(1200, t), "at the end of the page");
  assert.ok(arrived(1195, t));
  assert.ok(!arrived(1100, t));
});

test("R6: the script decides after two frames, scrolls with window.scrollTo to an absolute position, smooth unless reduced motion, and checks the arrival", () => {
  assert.match(SRC, /requestAnimationFrame\(function \(\) \{ window\.requestAnimationFrame\(fn\)/, "two frames");
  assert.match(SRC, /window\.scrollTo\(\{ top: y, behavior: reduced\(\) \? "auto" : "smooth" \}\)/);
  assert.match(SRC, /prefers-reduced-motion: reduce/);
  assert.match(SRC, /"onscrollend" in window/);
  assert.match(SRC, /addEventListener\("scrollend"/);
  assert.match(SRC, /CONFIRM_MS/);
  assert.match(SRC, /window\.scrollTo\(\{ top: again, behavior: "auto" \}\)/, "one jump with behavior auto");
  for (const ev of ["touchstart", "wheel", "keydown"]) assert.match(SRC, new RegExp(`addEventListener\\("${ev}", hand`), `${ev} cancels the correction`);
  assert.ok(!/scrollIntoView/.test(SRC), "no scrollIntoView: its animation cannot be checked");
  assert.equal(mod.exports.CONFIRM_MS, 700);
});

test("R6: a touch, a wheel or a scroll key cancels the correction; keys that work inside a control do not", () => {
  for (const k of ["PageDown", "PageUp", "Home", "End"]) assert.ok(isScrollKey(k, "INPUT"), k);
  for (const k of ["ArrowDown", "ArrowUp", " "]) { assert.ok(isScrollKey(k, "BODY"), k); assert.ok(!isScrollKey(k, "INPUT"), k); assert.ok(!isScrollKey(k, "BUTTON"), k); }
  assert.ok(!isScrollKey("Tab", "BODY") && !isScrollKey("a", "BODY") && !isScrollKey("Enter", "BODY"));
});

// ---- R7: focus -----------------------------------------------------------------------------------------------------------------------------

test("R7: the name is focused only after a slot chosen with a mouse on a fine pointer while the name is empty; never on touch", () => {
  const ok = { kind: "slot", arrow: false, pointerType: "mouse", finePointer: true, nameEmpty: true };
  assert.equal(shouldFocusName(ok), true);
  assert.equal(shouldFocusName({ ...ok, pointerType: "touch" }), false, "a touch");
  assert.equal(shouldFocusName({ ...ok, pointerType: "pen" }), false);
  assert.equal(shouldFocusName({ ...ok, pointerType: "" }), false, "keyboard: no pointer pressed just before");
  assert.equal(shouldFocusName({ ...ok, finePointer: false }), false, "a coarse primary pointer");
  assert.equal(shouldFocusName({ ...ok, nameEmpty: false }), false);
  assert.equal(shouldFocusName({ ...ok, arrow: true }), false);
  assert.equal(shouldFocusName({ ...ok, kind: "check" }), false);
  assert.match(SRC, /focus\(\{ preventScroll: true \}\)/);
});

// ---- R8: the visual viewport -----------------------------------------------------------------------------------------------------------------

test("R8: every decision about what is visible uses the visual viewport where there is one", () => {
  assert.match(SRC, /window\.visualViewport/);
  assert.match(SRC, /vv\.offsetTop/);
  assert.match(SRC, /vv\.height/);
  assert.ok(!/inPlace\([^)]*innerHeight/.test(SRC), "no decision reads the window height directly");
  // the functions take the area as an argument, so an open keyboard (a smaller area) changes the answer
  assert.ok(inPlace("button", { top: 400, bottom: 448 }, { top: 0, height: 800 }, 0));
  assert.ok(!inPlace("button", { top: 400, bottom: 448 }, { top: 0, height: 420 }, 0));
});

// ---- the calendar behaviour ------------------------------------------------------------------------------------------------------------------

test("pickDay: the day of the slot that is already chosen, else the first day with slots", () => {
  const dates = ["2026-11-18", "2026-11-30", "2027-01-05"];
  assert.equal(pickDay(dates, ""), "2026-11-18");
  assert.equal(pickDay(dates, "2026-11-30T10:00"), "2026-11-30");
  assert.equal(pickDay(dates, "2027-01-05T11:00"), "2027-01-05");
  assert.equal(pickDay(dates, "2026-12-01T10:00"), "2026-11-18", "a slot of a day that is not listed");
  assert.equal(pickDay([], ""), "");
});

test("the month of the chosen day is the month shown; the neighbours come from the list of months", () => {
  assert.equal(monthOf("2026-11-30"), "2026-11");
  const months = ["2026-11", "2027-01", "2027-02"];
  assert.equal(neighbourMonth(months, "2026-11", 1), "2027-01", "empty months are skipped");
  assert.equal(neighbourMonth(months, "2027-01", -1), "2026-11");
  assert.equal(neighbourMonth(months, "2026-11", -1), "", "the start");
  const open = ["2026-11-27", "2026-11-30", "2027-01-04", "2027-01-05"];
  assert.equal(dayInMonth(open, "2027-01", ""), "2027-01-04", "moving to a month shows its first day with slots");
  assert.equal(dayInMonth(open, "2027-01", "2027-01-05T10:00"), "2027-01-05", "the day of the chosen slot when it is in that month");
  assert.equal(dayInMonth(open, "2026-11", "2027-01-05T10:00"), "2026-11-27", "a slot chosen in another month does not count");
  assert.equal(dayInMonth(open, "2026-12", ""), "", "a month without slots");
  assert.equal(neighbourMonth(months, "2027-02", 1), "", "the end");
  assert.equal(neighbourMonth(months, "2099-01", 1), "");
});

test("A7: after a day is tapped the page moves just enough to show the bottom of its slots, so the calendar stays when both fit", () => {
  const v = { top: 0, height: 640 };
  assert.equal(slotsDelta({ slotsBottom: 500, view: v }), 0, "already visible");
  assert.equal(slotsDelta({ slotsBottom: 628, view: v }), 0, "exactly at the margin of 12 px");
  assert.equal(slotsDelta({ slotsBottom: 700, view: v }), 72, "bottom 700, visible bottom 640 less the margin");
  assert.equal(slotsDelta({ slotsBottom: 100, view: v }), 0, "never upwards");
  assert.equal(slotsDelta({ slotsBottom: 700, view: { top: 0, height: 400 } }), 312, "a keyboard: the visible area is smaller");
  assert.equal(slotsDelta({ slotsBottom: 720, view: { top: 100, height: 600 } }), 32, "the visual viewport may start lower: its bottom is 700");
  // Both fit when slotsBottom - calTop <= height - 2 * 12: then the scroll that shows the slots keeps the top of the calendar at or below the offset.
  for (const [calTop, slotsBottom] of [[200, 700], [100, 690], [20, 636], [12, 628], [300, 900]]) {
    const d = slotsDelta({ slotsBottom, view: v });
    if (slotsBottom - calTop <= 640 - 24) assert.ok(calTop - d >= 12 - 1, `fits: calendar top ${calTop} - ${d} stays on screen`);
  }
});

test("with JavaScript: the calendar is shown, only the chosen day is listed, the choice is marked (source checks of what the DOM part does)", () => {
  assert.match(SRC, /cal\.hidden = false/);
  assert.match(SRC, /form\.classList\.add\("has-cal"\)/);
  assert.match(SRC, /dayLists\[i\]\.hidden = dayLists\[i\]\.getAttribute\("data-date"\) !== date/);
  assert.match(SRC, /setAttribute\("aria-pressed", dates\[j\] === date \? "true" : "false"\)/);
  assert.match(SRC, /toggle\("has-choice", on\)/);
  assert.match(SRC, /prev\.classList\.toggle\("has-choice", !!day && month < months\[j\]\)/, "the button toward the month of the choice carries the mark");
  assert.match(SRC, /selectDay\(pickDay\(dates, chosenValue\(\)\)\)/);
  assert.match(SRC, /to\.focus\(\{ preventScroll: true \}\)/, "the focus follows the month change");
  assert.ok(!/\.style\./.test(SRC) && !/setAttribute\("style"/.test(SRC), "no inline style from the script");
});

test("with JavaScript: tapping a day announces where its slots are, and the end of the page is measured on the layout viewport", () => {
  assert.match(SRC, /announce\(labels\[dates\.indexOf\(selected\)\] \+ ", " \+ \(cal\.getAttribute\("data-shown"\) \|\| ""\)\)/, "the live region names the day, the number of times and where they are");
  assert.match(SRC, /announce\(cap\.textContent\)/, "the month change is announced too");
  assert.match(SRC, /h - \(de\.clientHeight \|\| window\.innerHeight\)/, "maxY does not use the height that shrinks with a pinch zoom");
});

test("the script keeps its promises in source: no wait for the anti-bot widget, the disabled 'shown' field, the summary", () => {
  assert.ok(!/turnstile|cf-turnstile/i.test(SRC));
  assert.match(SRC, /shown\.disabled = true/);
  assert.match(SRC, /out\.textContent = r\.getAttribute\("data-label"\)/);
  assert.match(SRC, /function showStudy/);
});
