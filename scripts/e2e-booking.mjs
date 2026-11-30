// End-to-end checks of the public booking form in a headless browser: the month calendar and the automatic scroll of public/booking.js.
// It drives a running copy of the site, for example `node scripts/preview.mjs 8799`, whose configuration must be a finished one: the preview
// of the shipped site.config.js answers "not configured yet" and draws no form. Run the preview from a copy of the repository whose
// site.config.js is config/fixture-lab.config.js (it also has two studies and the required declarations). The browser is a headless Chromium
// driven through puppeteer-core, on phone viewports (touch) and on wide viewports (mouse and keyboard). The script prints one
// line per check (PASS or FAIL with the measured numbers), saves screenshots and exits with a non-zero code when a check fails.
//
//   node scripts/e2e-booking.mjs --base http://localhost:8799 --browser <path of chrome-headless-shell or chromium> \
//        --puppeteer <path of puppeteer-core.js> --out <folder for the screenshots> [--profile <folder>] [--tz <IANA zone of the site>]
//        [--langs it,en] [--today <YYYY-MM-DD>] [--extra <url>=<YYYY-MM-DD>]... [--only 1,3,7] [--devices 360x640,1280x850]
//
// Every option has an environment variable: BOOKING_E2E_BASE, BOOKING_E2E_BROWSER, BOOKING_E2E_PUPPETEER, BOOKING_E2E_OUT,
// BOOKING_E2E_PROFILE, BOOKING_E2E_TZ, BOOKING_E2E_LANGS (the public languages of the site, for the month scenarios; default it,en).
// --today is the date the main site's clock says (default: today in --tz, for a site on the real clock).
// --extra gives other copies of the site, each with the date its clock says "today" is (a preview started with --now): the month scenarios (11)
// and the keyboard scenario (15) also run there. Use one whose open days cross from one month into the next to try the month buttons.
// The site must be a preview with an in-memory database: the scenarios book a few slots with invented data (addresses at example.org).
// The main site must run on the real clock: scenarios 14 and 16 submit the form, and a preview started with --now never ages the form token, so
// the server answers "too quickly". Only the --extra copies, which get scenarios 11 and 15, may use --now.
// The scenarios (numbers as in --only): 1 load, 2 day then slot, 3 slot tapped soon after a hand scroll, 4 choosing again, 5 choosing again
// with the fields filled, 6 fields never scroll, 7 last required box, 8 touch during the scroll, 9 a scroll cut short, 10 reduced motion,
// 11 months, 12 the choice on another day, 13 the form drawn again by the server, 14 no JavaScript, 15 keyboard, 16 whole booking, 17 look,
// 18 the visual viewport (page scale), 19 a browser without the scrollend event, 20 the window height changing during the scroll.
import { mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { tmpdir } from "node:os";

// ---------------------------------------------------------------- arguments
const argv = process.argv.slice(2);
const opt = { extra: [] };
for (let i = 0; i < argv.length; i++) {
  const a = argv[i];
  const next = () => argv[++i];
  if (a === "--base") opt.base = next();
  else if (a === "--browser") opt.browser = next();
  else if (a === "--puppeteer") opt.puppeteer = next();
  else if (a === "--out") opt.out = next();
  else if (a === "--profile") opt.profile = next();
  else if (a === "--tz") opt.tz = next();
  else if (a === "--today") opt.today = next();
  else if (a === "--langs") opt.langs = next();
  else if (a === "--only") opt.only = next();
  else if (a === "--devices") opt.devices = next();
  else if (a === "--extra") opt.extra.push(next());
  else { console.error(`Unknown argument ${a}. See the header of this file.`); process.exit(2); }
}
const BASE = (opt.base || process.env.BOOKING_E2E_BASE || "").replace(/\/$/, "");
const BROWSER = opt.browser || process.env.BOOKING_E2E_BROWSER;
const PPTR = opt.puppeteer || process.env.BOOKING_E2E_PUPPETEER;
const OUT = resolve(opt.out || process.env.BOOKING_E2E_OUT || join(tmpdir(), "booking-e2e"));
const PROFILE = resolve(opt.profile || process.env.BOOKING_E2E_PROFILE || join(tmpdir(), "booking-e2e-profile"));
const LANGS = (opt.langs || process.env.BOOKING_E2E_LANGS || "it,en").split(",");
const TZ = opt.tz || process.env.BOOKING_E2E_TZ || "UTC";
if (!BASE || !BROWSER || !PPTR) { console.error("Needs --base, --browser and --puppeteer (or the BOOKING_E2E_* variables). See the header of this file."); process.exit(2); }
const ONLY = opt.only ? new Set(opt.only.split(",").map((x) => Number(x))) : null;
const EXTRAS = opt.extra.map((e) => { const [url, today] = e.split("="); return { base: url.replace(/\/$/, ""), today }; });
mkdirSync(OUT, { recursive: true });

const puppeteer = (await import(pathToFileURL(resolve(PPTR)).href)).default;

// ---------------------------------------------------------------- reporting
let failures = 0, passes = 0;
const check = (id, dev, label, ok, info = "") => {
  if (ok) passes++; else failures++;
  console.log(`${ok ? "PASS" : "FAIL"} [S${String(id).padStart(2, "0")} ${dev}] ${label}${info ? " | " + info : ""}`);
};
const note = (id, dev, text) => console.log(`NOTE [S${String(id).padStart(2, "0")} ${dev}] ${text}`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const f1 = (n) => (Math.round(n * 10) / 10).toString();
const pad = (n) => String(n).padStart(2, "0");
let uniq = 0;
const email = () => `e2e-${Date.now().toString(36)}-${++uniq}@example.org`;
const wants = (n) => !ONLY || ONLY.has(Math.floor(n));

// ---------------------------------------------------------------- devices
const phone = (w, h) => ({ name: `${w}x${h}`, w, h, touch: true });
const wide = (w, h) => ({ name: `${w}x${h}`, w, h, touch: false });
const PHONES = [phone(360, 640), phone(390, 844), phone(412, 915)];
const WIDES = [wide(768, 1024), wide(1280, 850)];
const wantDev = (d) => !opt.devices || opt.devices.split(",").includes(d.name);

let browser;
// ---------------------------------------------------------------- pages
// Opens a page on the device. Collects what a person would not want to happen: console errors, page errors, CSP violations, failed requests.
async function open(dev, o = {}) {
  const page = await browser.newPage();
  const cdp = await page.createCDPSession();
  await page.setViewport({ width: dev.w, height: dev.h, isMobile: dev.touch, hasTouch: dev.touch, deviceScaleFactor: dev.touch ? 2 : 1 });
  if (o.reduced) await page.emulateMediaFeatures([{ name: "prefers-reduced-motion", value: "reduce" }]);
  if (o.dark) await page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "dark" }]);
  const ctx = { page, cdp, dev, problems: [], ignore: o.ignore || null };
  page.on("console", (m) => { if (m.type() === "error") ctx.problems.push("console: " + m.text()); });
  page.on("pageerror", (e) => ctx.problems.push("pageerror: " + e.message));
  page.on("requestfailed", (r) => { if (!(ctx.ignore && ctx.ignore.test(r.url()))) ctx.problems.push("request failed: " + r.url()); });
  page.on("response", (r) => { if (r.status() >= 400 && !o.allowHttpError) ctx.problems.push(`http ${r.status()}: ${r.url()}`); });
  await page.evaluateOnNewDocument(() => {
    window.__csp = [];
    window.__log = [];
    window.__mark = 0;
    document.addEventListener("securitypolicyviolation", (e) => window.__csp.push(e.violatedDirective + " " + e.blockedURI), true);
    window.addEventListener("scroll", () => window.__log.push([performance.now(), window.scrollY]), { passive: true });
  });
  if (o.noScrollEnd) await page.evaluateOnNewDocument(() => { delete window.onscrollend; });
  if (o.noJs) await page.setJavaScriptEnabled(false);
  ctx.response = await page.goto((o.base || BASE) + (o.path ?? "/?lang=en"), { waitUntil: "load" });
  if (!o.noJs) await page.waitForSelector("#cal:not([hidden])", { timeout: 8000 });
  ctx.loadedAt = Date.now();
  return ctx;
}
const close = async (ctx) => { try { await ctx.page.close(); } catch { /* already closed */ } };

// The state of the page that the checks read: positions in the visible area (visual viewport) and the scroll position.
const state = (ctx) => ctx.page.evaluate(() => {
  const vv = window.visualViewport;
  const rect = (el) => { if (!el) return null; const r = el.getBoundingClientRect(); return { top: r.top, bottom: r.bottom, height: r.height, left: r.left, right: r.right, width: r.width }; };
  const de = document.documentElement;
  return {
    y: window.scrollY, max: Math.max(0, Math.max(de.scrollHeight, document.body.scrollHeight) - window.innerHeight),
    vh: vv ? vv.height : window.innerHeight, vtop: vv ? vv.offsetTop : 0,
    s1: rect(document.getElementById("s1")), s2: rect(document.getElementById("s2")), s3: rect(document.getElementById("s3")),
    btn: rect(document.querySelector("#book-form button[type=submit]")), cal: rect(document.getElementById("cal")),
    day: rect(document.querySelector("fieldset.day:not([hidden])"))
  };
});
const rectOf = (ctx, sel) => ctx.page.evaluate((s) => {
  const e = document.querySelector(s);
  if (!e) return null;
  const r = e.getBoundingClientRect(), vv = window.visualViewport;
  return { x: r.left + r.width / 2, y: r.top + r.height / 2, w: r.width, h: r.height, top: r.top, bottom: r.bottom, vh: vv ? vv.height : window.innerHeight };
}, sel);
const pctOfTitle = (st, which = "s2") => ((st[which].top - st.vtop) / st.vh) * 100;
const titleInPlace = (st, which = "s2") => st[which].top >= st.vtop - 0.5 && pctOfTitle(st, which) <= 25.05;
const btnVisible = (st) => st.btn.top >= st.vtop - 0.5 && st.btn.bottom <= st.vtop + st.vh + 0.5;

// Waits until the page has not scrolled for `quiet` ms (and at least `min` ms since mark()). Returns how long the scroll took.
const mark = (ctx) => ctx.page.evaluate(() => { window.__log.length = 0; window.__mark = performance.now(); });
async function settle(ctx, o = {}) {
  const quiet = o.quiet ?? 700, min = o.min ?? 900, max = o.max ?? 7000;
  const t0 = Date.now();
  for (;;) {
    await sleep(60);
    const r = await ctx.page.evaluate(() => { const l = window.__log; return { now: performance.now(), mark: window.__mark, last: l.length ? l[l.length - 1][0] : 0, n: l.length, ys: new Set(l.map((e) => Math.round(e[1]))).size, y: window.scrollY }; });
    const since = r.now - Math.max(r.last, r.mark);
    if ((Date.now() - t0 >= min && since >= quiet) || Date.now() - t0 > max) return { ms: r.last > r.mark ? Math.round(r.last - r.mark) : 0, events: r.n, distinctY: r.ys, y: r.y };
  }
}
// Waits for the page to stop moving (no mark): used after a setup step.
const still = async (ctx, ms = 350) => { await mark(ctx); await settle(ctx, { quiet: ms, min: ms + 100 }); };
const jump = async (ctx, y) => { await ctx.page.evaluate((v) => window.scrollTo({ top: v, behavior: "instant" }), y); await sleep(200); };
const placeTop = async (ctx, sel, top) => { const r = await rectOf(ctx, sel); const st = await state(ctx); await jump(ctx, st.y + r.top - top); };
const placeBottom = async (ctx, sel, gap) => { const r = await rectOf(ctx, sel); const st = await state(ctx); await jump(ctx, st.y + r.bottom - (st.vh - gap)); };

// ---------------------------------------------------------------- input
// A hand scroll: a finger gesture on a phone (CDP touch scroll gesture), the mouse wheel on a wide screen. dy > 0 goes down the page.
async function hand(ctx, dy, speed = 1500) {
  if (ctx.dev.touch) await ctx.cdp.send("Input.synthesizeScrollGesture", { x: ctx.dev.w - 6, y: Math.round(ctx.dev.h / 2), yDistance: -dy, speed, gestureSourceType: "touch", preventFling: true });
  else { await ctx.page.mouse.move(ctx.dev.w / 2, ctx.dev.h / 2); await ctx.page.mouse.wheel({ deltaY: dy }); }
}
// Brings an element into the visible area by hand (never by script), so that the page is in the state a person leaves it in.
async function bringByHand(ctx, sel) {
  for (let i = 0; i < 6; i++) {
    const c = await rectOf(ctx, sel);
    if (!c) throw new Error("no element " + sel);
    if (c.top >= 8 && c.bottom <= c.vh - 8) return;
    await hand(ctx, Math.max(-700, Math.min(700, c.y - c.vh / 2)));
    await still(ctx, 300);
  }
  throw new Error("could not bring into view by hand: " + sel);
}
async function tapAt(ctx, x, y) { if (ctx.dev.touch) await ctx.page.touchscreen.tap(x, y); else await ctx.page.mouse.click(x, y); }
async function tap(ctx, sel) {
  let c = await rectOf(ctx, sel);
  if (!c) throw new Error("no element " + sel);
  if (c.top < 2 || c.bottom > c.vh - 2) { await bringByHand(ctx, sel); c = await rectOf(ctx, sel); }
  await tapAt(ctx, c.x, c.y);
}
const dayBtn = (d) => `.cal-day[data-date="${d}"]`;
const slotSel = (d, k) => `fieldset.day[data-date="${d}"] label.slot:nth-of-type(${k})`;
const visibleDays = (ctx) => ctx.page.evaluate(() => [...document.querySelectorAll(".cal-month:not([hidden]) .cal-day")].map((b) => b.dataset.date));
const allDays = (ctx) => ctx.page.evaluate(() => [...document.querySelectorAll(".cal-day")].map((b) => b.dataset.date));
const checkedSlot = (ctx) => ctx.page.evaluate(() => { const r = document.querySelector("input[name=slot]:checked"); return r ? r.value : ""; });
const requiredBoxes = (ctx) => ctx.page.evaluate(() => [...document.querySelectorAll("#book-form input[type=checkbox][required]:not(:disabled)")].map((b) => b.id));
const isChecked = (ctx, sel) => ctx.page.evaluate((s) => document.querySelector(s).checked, sel);
const startFlow = async (ctx) => { await placeTop(ctx, "#cal", 10); await still(ctx, 250); };
const fillPerson = async (ctx, nm = "Ada Test") => { await ctx.page.type("#name", nm); await ctx.page.type("#email", email()); };

// ---------------------------------------------------------------- S01 load
async function s01(dev) {
  const ctx = await open(dev);
  const r = await ctx.page.evaluate(() => {
    const cal = document.getElementById("cal"), form = document.getElementById("book-form");
    const cr = cal.getBoundingClientRect(), de = document.documentElement;
    const shown = [...document.querySelectorAll("fieldset.day")].filter((f) => !f.hidden && f.getBoundingClientRect().height > 0);
    const btns = [...document.querySelectorAll(".cal-month:not([hidden]) .cal-day")].map((b) => { const r = b.getBoundingClientRect(); return [r.width, r.height]; });
    const pressed = [...document.querySelectorAll(".cal-day[aria-pressed=true]")].map((b) => b.dataset.date);
    return {
      calShown: !cal.hidden && cr.width > 0 && cr.height > 0, calW: cr.width, hasCal: form.classList.contains("has-cal"),
      shown: shown.map((f) => f.dataset.date), total: document.querySelectorAll("fieldset.day").length, pressed,
      scrollW: de.scrollWidth, clientW: de.clientWidth, bodyW: document.body.scrollWidth, innerW: window.innerWidth,
      minW: btns.length ? Math.min(...btns.map((b) => b[0])) : 0, minH: btns.length ? Math.min(...btns.map((b) => b[1])) : 0, n: btns.length,
      csp: window.__csp, finePointer: window.matchMedia("(pointer: fine)").matches, coarse: window.matchMedia("(pointer: coarse)").matches
    };
  });
  const d = dev.name;
  check(1, d, "calendar visible, form has class has-cal", r.calShown && r.hasCal, `width ${f1(r.calW)}px`);
  check(1, d, "exactly one day's slots visible, and it is the selected day", r.shown.length === 1 && r.pressed.length === 1 && r.shown[0] === r.pressed[0], `visible ${r.shown.join(",")} of ${r.total}; pressed ${r.pressed.join(",")}`);
  check(1, d, "no horizontal scroll", r.scrollW <= r.clientW && r.bodyW <= r.innerW, `scrollWidth ${r.scrollW}, clientWidth ${r.clientW}, body ${r.bodyW}, innerWidth ${r.innerW}`);
  check(1, d, "every bookable day cell is at least 44x44", r.minW >= 43.95 && r.minH >= 43.95, `${r.n} cells, smallest ${f1(r.minW)}x${f1(r.minH)}`);
  if (!dev.touch && dev.w >= 768) check(1, d, "calendar does not stretch beyond about 420px", r.calW <= 430, `width ${f1(r.calW)}px`);
  check(1, d, "no CSP violation", r.csp.length === 0, r.csp.join("; "));
  check(1, d, "no console error, page error or failed request", ctx.problems.length === 0, ctx.problems.join(" | "));
  note(1, d, `pointer: fine=${r.finePointer} coarse=${r.coarse}`);
  await close(ctx);
}
async function s01narrow() {
  const dev = phone(320, 568);
  const ctx = await open(dev);
  const r = await ctx.page.evaluate(() => {
    const de = document.documentElement;
    const btns = [...document.querySelectorAll(".cal-month:not([hidden]) .cal-day")].map((b) => b.getBoundingClientRect());
    return { scrollW: de.scrollWidth, clientW: de.clientWidth, bodyW: document.body.scrollWidth, innerW: window.innerWidth, minW: Math.min(...btns.map((b) => b.width)), minH: Math.min(...btns.map((b) => b.height)) };
  });
  check(1, dev.name, "no horizontal scroll at 320px", r.scrollW <= r.clientW && r.bodyW <= r.innerW, `scrollWidth ${r.scrollW}, clientWidth ${r.clientW}, body ${r.bodyW}, innerWidth ${r.innerW}`);
  note(1, dev.name, `smallest day cell ${f1(r.minW)}x${f1(r.minH)}`);
  await close(ctx);
}

// ---------------------------------------------------------------- S02 day then slot
async function s02(dev) {
  const ctx = await open(dev);
  const d = dev.name;
  const days = await visibleDays(ctx);
  // the calendar a little low on the screen, so that the slots of a day may end below the bottom edge
  await placeTop(ctx, "#cal", Math.round(dev.h * 0.3));
  await still(ctx, 250);
  // the day: its slots must come into view, no further than needed
  const before = await state(ctx);
  await mark(ctx);
  await tap(ctx, dayBtn(days[1]));
  const r1 = await settle(ctx);
  const st1 = await state(ctx);
  const fits = st1.cal && before.cal && (before.cal.height + (st1.day.bottom - st1.cal.bottom)) < st1.vh - 24;
  const slotsSeen = st1.day.bottom <= st1.vtop + st1.vh + 0.5;
  check(2, d, "tapping a day brings the bottom of its slots into view", slotsSeen, `slots bottom ${f1(st1.day.bottom)} of ${f1(st1.vh)}, scrolled ${f1(st1.y - before.y)}px`);
  if (fits) check(2, d, "...and the top of the calendar stays on the screen when both fit", st1.cal.top >= -0.5, `calendar top ${f1(st1.cal.top)}`);
  const moved = Math.abs(st1.y - before.y) > 1;
  if (moved) check(2, d, "...and scrolls just enough (slots end about 12px above the bottom edge)", Math.abs((st1.vtop + st1.vh - st1.day.bottom) - 12) <= 9, `gap ${f1(st1.vtop + st1.vh - st1.day.bottom)}px`);
  else note(2, d, "the slots were already in view: no scroll");
  // the slot
  await mark(ctx);
  const t0 = Date.now();
  await tap(ctx, slotSel(days[1], 2));
  const r2 = await settle(ctx);
  const st2 = await state(ctx);
  check(2, d, "tap a day, then a slot: title of step 2 within 0..25% of the visible height", titleInPlace(st2), `top ${f1(st2.s2.top)}px = ${f1(pctOfTitle(st2))}% of ${f1(st2.vh)}; scroll took ${r2.ms}ms, ${r2.events} scroll events, ${r2.distinctY} positions; page ${f1(st2.y)} of ${f1(st2.max)}`);
  const active = await ctx.page.evaluate(() => (document.activeElement && document.activeElement.id) || document.activeElement.tagName);
  const textFocused = await ctx.page.evaluate(() => !!document.activeElement && document.activeElement.matches("input[type=text],input[type=email],textarea"));
  if (dev.touch) check(2, d, "R7 on a touch device no text field is focused", !textFocused, `active: ${active}`);
  else check(2, d, "R7 with a fine pointer the name field is focused without moving the page", active === "name" && titleInPlace(st2), `active: ${active}`);
  await ctx.page.screenshot({ path: join(OUT, `s02-${d}-after-slot${dev.touch ? "" : "-mouse"}.png`) });
  void t0; void r1;
  check(2, d, "no console error or failed request", ctx.problems.length === 0, ctx.problems.join(" | "));
  await close(ctx);
}

// ---------------------------------------------------------------- S03 the reported bug
async function s03(dev) {
  const d = dev.name;
  for (const delay of dev.touch ? [150, 400, 900] : [400, 900]) {
    const ctx = await open(dev);
    const days = await visibleDays(ctx);
    await startFlow(ctx);
    await tap(ctx, dayBtn(days[1]));
    await still(ctx, 500);
    const y0 = (await state(ctx)).y;
    await hand(ctx, 40);
    await sleep(delay);
    const handMoved = (await state(ctx)).y - y0;
    const c = await rectOf(ctx, slotSel(days[1], 2));
    const visible = c && c.top >= 0 && c.bottom <= c.vh;
    if (!visible) { check(3, d, `slot tapped ${delay}ms after the hand scroll`, false, "setup: the slot left the screen"); await close(ctx); continue; }
    await mark(ctx);
    await tapAt(ctx, c.x, c.y);
    const r = await settle(ctx);
    const st = await state(ctx);
    check(3, d, `slot tapped ${delay}ms after a hand scroll goes to step 2`, handMoved >= 10 && titleInPlace(st) && (await checkedSlot(ctx)) !== "", `hand scroll moved the page ${f1(handMoved)}px; top ${f1(st.s2.top)}px = ${f1(pctOfTitle(st))}%; took ${r.ms}ms, ${r.events} events`);
    await close(ctx);
  }
}

// ---------------------------------------------------------------- S04 choosing again
async function s04(dev) {
  const ctx = await open(dev);
  const d = dev.name;
  const days = await visibleDays(ctx);
  await startFlow(ctx);
  await tap(ctx, dayBtn(days[0]));
  await still(ctx, 500);
  await mark(ctx);
  await tap(ctx, slotSel(days[0], 1));
  let r = await settle(ctx), st = await state(ctx);
  check(4, d, "first slot: step 2", titleInPlace(st), `top ${f1(st.s2.top)}px = ${f1(pctOfTitle(st))}%, ${r.ms}ms`);
  // back up by hand, another slot on the same day
  await bringByHand(ctx, slotSel(days[0], 2));
  await sleep(300);
  await mark(ctx);
  await tap(ctx, slotSel(days[0], 2));
  r = await settle(ctx); st = await state(ctx);
  check(4, d, "second slot, same day, after scrolling back by hand: step 2 again", titleInPlace(st) && (await checkedSlot(ctx)).endsWith("T" + (await ctx.page.evaluate((x) => document.querySelector(x + " input").value.slice(11), slotSel(days[0], 2)))), `top ${f1(st.s2.top)}px = ${f1(pctOfTitle(st))}%, ${r.ms}ms`);
  // another day
  await bringByHand(ctx, dayBtn(days[2]));
  await sleep(300);
  await tap(ctx, dayBtn(days[2]));
  await still(ctx, 500);
  await mark(ctx);
  await tap(ctx, slotSel(days[2], 1));
  r = await settle(ctx); st = await state(ctx);
  const v = await checkedSlot(ctx);
  check(4, d, "third slot, another day: step 2 again", titleInPlace(st) && v.startsWith(days[2]), `top ${f1(st.s2.top)}px = ${f1(pctOfTitle(st))}%, ${r.ms}ms, chosen ${v}`);
  await close(ctx);
}

// ---------------------------------------------------------------- S05 choosing again with the fields filled
async function s05(dev) {
  const ctx = await open(dev);
  const d = dev.name;
  const days = await visibleDays(ctx);
  await startFlow(ctx);
  await tap(ctx, dayBtn(days[0]));
  await still(ctx, 500);
  await tap(ctx, slotSel(days[0], 1));
  await mark(ctx); await settle(ctx);
  await fillPerson(ctx);
  await still(ctx, 300);
  await bringByHand(ctx, slotSel(days[0], 2));
  await sleep(300);
  await mark(ctx);
  await tap(ctx, slotSel(days[0], 2));
  let r = await settle(ctx), st = await state(ctx);
  check(5, d, "name and e-mail filled, another slot: goes to step 3, not step 2", titleInPlace(st, "s3") && st.s2.top < st.s3.top, `step 3 top ${f1(st.s3.top)}px = ${f1(pctOfTitle(st, "s3"))}%, ${r.ms}ms`);
  const boxes = await requiredBoxes(ctx);
  for (const id of boxes) { await tap(ctx, "#" + id); await sleep(250); }
  await still(ctx, 900);
  const allOn = (await Promise.all(boxes.map((id) => isChecked(ctx, "#" + id)))).every(Boolean);
  await bringByHand(ctx, slotSel(days[0], 3));
  await sleep(300);
  await mark(ctx);
  await tap(ctx, slotSel(days[0], 3));
  r = await settle(ctx); st = await state(ctx);
  const centre = (st.btn.top + st.btn.bottom) / 2 - st.vtop;
  check(5, d, "everything filled, another slot: goes to the button, fully visible", allOn && btnVisible(st), `boxes ticked ${allOn}; button ${f1(st.btn.top)}..${f1(st.btn.bottom)} of ${f1(st.vh)}, centre ${f1(centre)} (middle ${f1(st.vh / 2)}); page ${f1(st.y)} of ${f1(st.max)}; ${r.ms}ms`);
  check(5, d, "...with 24 px under it and no further (or the page is at its end)", Math.abs(st.vtop + st.vh - st.btn.bottom - 24) <= 12 || st.y >= st.max - 8, `under the button ${f1(st.vtop + st.vh - st.btn.bottom)}px`);
  await close(ctx);
}

// ---------------------------------------------------------------- S05b R5: nothing to do when the title is already in place
async function s05b(dev) {
  const ctx = await open(dev);
  const d = dev.name;
  const days = await visibleDays(ctx);
  await placeTop(ctx, "#cal", 10);
  await tap(ctx, dayBtn(days[0]));
  await still(ctx, 500);
  // the first slot near the top edge: the title of step 2 sits a little below it
  await placeTop(ctx, slotSel(days[0], 1), 24);
  await still(ctx, 300);
  const before = await state(ctx);
  const rr = await rectOf(ctx, slotSel(days[0], 1));
  if (!(rr && rr.top >= 0 && before.s2.top >= before.vtop + 4 && pctOfTitle(before) <= 25)) { note(5, d, `R5 not tried: with the slot at the top the title is at ${f1(pctOfTitle(before))}% of the visible height`); await close(ctx); return; }
  await mark(ctx);
  await tapAt(ctx, rr.x, rr.y);
  await settle(ctx, { min: 1800 });
  const after = await state(ctx);
  check(5, d, "R5 the title of step 2 is already in place: choosing a slot does not scroll", Math.abs(after.y - before.y) <= 1 && (await checkedSlot(ctx)) !== "", `title at ${f1(before.s2.top)}px (${f1(pctOfTitle(before))}%); scrollY ${f1(before.y)} -> ${f1(after.y)}`);
  await close(ctx);
}

// ---------------------------------------------------------------- S06 the fields never scroll
async function s06(dev) {
  const ctx = await open(dev);
  const d = dev.name;
  const days = await visibleDays(ctx);
  await startFlow(ctx);
  await tap(ctx, dayBtn(days[0]));
  await still(ctx, 500);
  await tap(ctx, slotSel(days[0], 1));
  await mark(ctx); await settle(ctx);
  const typedY = await state(ctx);
  await fillPerson(ctx);
  await sleep(200);
  const afterType = await state(ctx);
  check(6, d, "typing in name and e-mail does not move the page", Math.abs(afterType.y - typedY.y) <= 1, `scrollY ${f1(typedY.y)} -> ${f1(afterType.y)}`);
  // blur by tapping a required checkbox
  let box = "#noepi";
  let c = await rectOf(ctx, box);
  if (c.bottom > c.vh - 2) { await bringByHand(ctx, box); }
  let before = await state(ctx);
  await mark(ctx);
  await tap(ctx, box);
  await settle(ctx, { min: 1800 });
  let after = await state(ctx);
  check(6, d, "leaving the fields by tapping a checkbox does not move the page, and the box got ticked", Math.abs(after.y - before.y) <= 1 && (await isChecked(ctx, box)), `scrollY ${f1(before.y)} -> ${f1(after.y)}; ticked ${await isChecked(ctx, box)}`);
  // blur without a checkbox: retype, then tap the title of step 3
  await ctx.page.focus("#name");
  await ctx.page.keyboard.type("x");
  await ctx.page.focus("#email");
  await ctx.page.keyboard.press("Backspace");
  await ctx.page.keyboard.type("a");
  await sleep(200);
  before = await state(ctx);
  const t3 = await rectOf(ctx, "#s3");
  await mark(ctx);
  if (t3.top >= 0 && t3.bottom <= t3.vh) await tapAt(ctx, t3.x, t3.y);
  else await ctx.page.evaluate(() => document.activeElement && document.activeElement.blur());
  await settle(ctx, { min: 1800 });
  after = await state(ctx);
  check(6, d, "leaving the fields by tapping text (change event fired on blur) does not move the page", Math.abs(after.y - before.y) <= 1, `scrollY ${f1(before.y)} -> ${f1(after.y)}`);
  await close(ctx);
}

// ---------------------------------------------------------------- S07 the last required box
async function s07(dev) {
  const ctx = await open(dev);
  const d = dev.name;
  const days = await visibleDays(ctx);
  await startFlow(ctx);
  await tap(ctx, dayBtn(days[0]));
  await still(ctx, 500);
  await tap(ctx, slotSel(days[0], 1));
  await mark(ctx); await settle(ctx);
  await fillPerson(ctx);
  const boxes = await requiredBoxes(ctx);
  const last = "#" + boxes[boxes.length - 1];
  for (const id of boxes.slice(0, -1)) { await tap(ctx, "#" + id); await sleep(250); }
  await still(ctx, 800);
  // the last box low on the screen, the button below the visible area
  await placeBottom(ctx, last, 40);
  await still(ctx, 300);
  let before = await state(ctx);
  if (btnVisible(before)) { check(7, d, "setup: the button is outside the visible area", false, `button ${f1(before.btn.top)}..${f1(before.btn.bottom)} of ${f1(before.vh)}`); await close(ctx); return; }
  await mark(ctx);
  await tap(ctx, last);
  let r = await settle(ctx);
  let st = await state(ctx);
  const centre = (st.btn.top + st.btn.bottom) / 2 - st.vtop;
  check(7, d, "last required box ticked, button outside the visible area: the button ends fully visible", btnVisible(st) && (await isChecked(ctx, last)), `button was at ${f1(before.btn.top)}; now ${f1(st.btn.top)}..${f1(st.btn.bottom)} of ${f1(st.vh)}, centre ${f1(centre)}; ${r.ms}ms`);
  check(7, d, "...with 24 px under it and no further (or the page is at its end)", Math.abs(st.vtop + st.vh - st.btn.bottom - 24) <= 12 || st.y >= st.max - 8, `under the button ${f1(st.vtop + st.vh - st.btn.bottom)}px`);
  // untick, put the box high so that the button is visible, tick again: no movement
  await tap(ctx, last);
  await still(ctx, 800);
  await placeTop(ctx, last, 80);
  await still(ctx, 300);
  before = await state(ctx);
  if (!btnVisible(before)) { note(7, d, `no-move variant not tried: the button is not visible with the box at the top (${f1(before.btn.top)}..${f1(before.btn.bottom)} of ${f1(before.vh)})`); await close(ctx); return; }
  await mark(ctx);
  await tap(ctx, last);
  r = await settle(ctx, { min: 1800 });
  st = await state(ctx);
  check(7, d, "last box ticked with the button already fully visible: no movement", Math.abs(st.y - before.y) <= 1 && (await isChecked(ctx, last)), `scrollY ${f1(before.y)} -> ${f1(st.y)}`);
  await close(ctx);
}

// ---------------------------------------------------------------- S08 touch during the scroll
async function s08(dev) {
  const d = dev.name;
  for (const kind of dev.touch ? ["gesture", "tap"] : ["wheel"]) {
    const ctx = await open(dev);
    const days = await visibleDays(ctx);
    await startFlow(ctx);
    await tap(ctx, dayBtn(days[1]));
    await still(ctx, 500);
    // where step 2 should end up, from the geometry (no scroll): absolute position of its title minus the offset
    const g = await ctx.page.evaluate(() => ({ t: document.getElementById("s2").getBoundingClientRect().top + window.scrollY }));
    const target = Math.round(g.t - 12);
    await mark(ctx);
    await tap(ctx, slotSel(days[1], 2));
    await sleep(120);
    const midY = (await state(ctx)).y;
    if (kind === "gesture") await hand(ctx, -120, 300);
    else if (kind === "wheel") await hand(ctx, -120);
    else await tapAt(ctx, ctx.dev.w - 4, Math.round(ctx.dev.h * 0.6));
    const yEnd = (await state(ctx)).y;
    await mark(ctx);
    await settle(ctx, { min: 2600, quiet: 1500 });
    const fin = await state(ctx);
    const log = await ctx.page.evaluate(() => window.__log.map((e) => e[1]));
    const jumpMax = log.length > 1 ? Math.max(...log.slice(1).map((y, i) => Math.abs(y - log[i]))) : 0;
    const short = Math.abs(fin.y - target) > 8;
    if (kind !== "gesture") check(8, d, `a ${kind === "tap" ? "touch (tap)" : "mouse wheel"} during the scroll: no jump afterwards`, jumpMax < 150, `started at ${f1(midY)}, target ${target}, ended ${f1(fin.y)} (${short ? "stopped short" : "the animation went on and arrived"}); largest step after the touch ${f1(jumpMax)}px`);
    else check(8, d, `a ${kind} during the scroll cancels the correction: the page stays where the person left it`, Math.abs(fin.y - yEnd) <= 1 && short, `at the touch ${f1(midY)}, after the ${kind} ${f1(yEnd)}, 2.6s later ${f1(fin.y)}, target ${target}`);
    await close(ctx);
  }
}

// ---------------------------------------------------------------- S09 a scroll cut short from the test
async function s09(dev) {
  const ctx = await open(dev);
  const d = dev.name;
  const days = await visibleDays(ctx);
  await startFlow(ctx);
  await tap(ctx, dayBtn(days[1]));
  await still(ctx, 500);
  const start = (await state(ctx)).y;
  await mark(ctx);
  await tap(ctx, slotSel(days[1], 2));
  await sleep(100);
  const mid = (await state(ctx)).y;
  await ctx.page.evaluate((y) => window.scrollTo({ top: y, behavior: "instant" }), start);
  const r = await settle(ctx, { quiet: 900, min: 2500 });
  const st = await state(ctx);
  check(9, d, "a scroll cut short by window.scrollTo (no touch): the page still arrives at step 2", titleInPlace(st), `start ${f1(start)}, at the cut ${f1(mid)}, final ${f1(st.y)}; step 2 top ${f1(st.s2.top)}px = ${f1(pctOfTitle(st))}%; last movement ${r.ms}ms after the tap`);
  await close(ctx);
}

// ---------------------------------------------------------------- S10 reduced motion
async function s10(dev) {
  const d = dev.name;
  for (const reduced of [true, false]) {
    const ctx = await open(dev, { reduced });
    const days = await visibleDays(ctx);
    await startFlow(ctx);
    await tap(ctx, dayBtn(days[1]));
    await still(ctx, 500);
    await mark(ctx);
    await tap(ctx, slotSel(days[1], 2));
    const r = await settle(ctx);
    const st = await state(ctx);
    if (reduced) check(10, d, "prefers-reduced-motion: the page arrives at step 2 without animation", titleInPlace(st) && r.distinctY <= 2, `${r.distinctY} scroll position(s), ${r.events} event(s), last movement ${r.ms}ms after the tap; top ${f1(st.s2.top)}px`);
    else check(10, d, "control without reduced motion: the scroll is animated (intermediate positions)", r.distinctY > 2, `${r.distinctY} positions, ${r.events} events, ${r.ms}ms`);
    await close(ctx);
  }
}

// ---------------------------------------------------------------- S11 months
const LOCALES = { it: "it-IT", en: "en-GB", es: "es-ES" };
const daysIn = (y, m) => new Date(Date.UTC(y, m, 0)).getUTCDate();
async function readMonths(ctx) {
  return ctx.page.evaluate(() => [...document.querySelectorAll(".cal-month")].map((m) => {
    const prev = m.querySelector(".cal-prev"), next = m.querySelector(".cal-next");
    const btnInfo = (b) => (b ? { disabled: b.disabled, label: b.getAttribute("aria-label") || "", type: b.type } : null);
    return {
      month: m.dataset.month, hidden: m.hidden, caption: m.querySelector("caption").textContent.trim(), prev: btnInfo(prev), next: btnInfo(next),
      heads: [...m.querySelectorAll("thead th")].map((th) => ({ short: th.children[0].textContent.trim(), long: th.children[1].textContent.trim(), scope: th.getAttribute("scope") })),
      rows: [...m.querySelectorAll("tbody tr")].map((tr) => [...tr.children].map((td) => {
        const b = td.querySelector("button");
        return { cls: td.className, text: td.textContent.trim(), col: td.cellIndex, btn: b ? { date: b.dataset.date, pressed: b.getAttribute("aria-pressed"), label: b.getAttribute("aria-label"), type: b.type, current: b.getAttribute("aria-current") } : null, focusable: !!td.querySelector("button,a,input,[tabindex]") };
      }))
    };
  }));
}
async function s11one(dev, base, today, lang) {
  const d = `${dev.name} ${lang}${base === BASE ? "" : " " + base.replace(/^https?:\/\//, "")}`;
  const ctx = await open(dev, { base, path: `/?lang=${lang}` });
  const loc = LOCALES[lang];
  const months = await readMonths(ctx);
  const nDays = await allDays(ctx);
  const fieldsets = await ctx.page.evaluate(() => [...document.querySelectorAll("fieldset.day")].map((f) => f.dataset.date));
  check(11, d, `${months.length} month view(s), in order, with a bookable day each; one button per listed day`, months.length >= 1 && months.every((m, i) => i === 0 || months[i - 1].month < m.month) && JSON.stringify([...nDays].sort()) === JSON.stringify([...fieldsets].sort()) && months.every((m) => nDays.some((x) => x.startsWith(m.month))), `months ${months.map((m) => m.month).join(",")}; ${nDays.length} day buttons, ${fieldsets.length} lists`);
  check(11, d, "only one month view is visible, the month of the selected day", months.filter((m) => !m.hidden).length === 1 && (await ctx.page.evaluate(() => { const p = document.querySelector(".cal-day[aria-pressed=true]"); return p && !p.closest(".cal-month").hidden; })));
  const fmtCap = new Intl.DateTimeFormat(loc, { month: "long", year: "numeric", timeZone: "UTC" });
  const fmtWd = new Intl.DateTimeFormat(loc, { weekday: "long", timeZone: "UTC" });
  const monday = Date.UTC(2026, 10, 30); // a Monday
  const expWd = [0, 1, 2, 3, 4, 5, 6].map((i) => fmtWd.format(new Date(monday + i * 86400000)));
  let allOk = true, detail = [];
  for (const m of months) {
    const [y, mo] = m.month.split("-").map(Number);
    const expCap = fmtCap.format(new Date(Date.UTC(y, mo - 1, 1)));
    const capOk = m.caption.toLowerCase() === expCap.toLowerCase();
    const headOk = m.heads.length === 7 && m.heads.every((h, i) => h.long.toLowerCase() === expWd[i].toLowerCase() && h.short.length > 0 && h.scope === "col");
    // the days: every day of the month once, in the column of its weekday, rows of seven
    const seen = new Map();
    let colOk = true, rowsOk = m.rows.every((r) => r.length === 7), focusOk = true, labelOk = true, btnOk = true;
    for (const row of m.rows) for (const c of row) {
      if (!c.text) continue;
      const day = Number(c.text);
      seen.set(day, (seen.get(day) || 0) + 1);
      const wd = (new Date(Date.UTC(y, mo - 1, day)).getUTCDay() + 6) % 7;
      if (c.col !== wd) colOk = false;
      if (c.btn) {
        btnOk = btnOk && c.btn.date === `${m.month}-${pad(day)}` && c.btn.type === "button" && (c.btn.pressed === "true" || c.btn.pressed === "false");
        labelOk = labelOk && c.btn.label.toLowerCase().includes(expWd[wd].toLowerCase()) && new RegExp(`\\b${day}\\b`).test(c.btn.label);
      } else if (c.focusable) focusOk = false;
    }
    const dayCount = daysIn(y, mo);
    const daysOk = seen.size === dayCount && [...seen.values()].every((n) => n === 1) && [...seen.keys()].every((k) => k >= 1 && k <= dayCount);
    const ok = capOk && headOk && colOk && rowsOk && daysOk && focusOk && labelOk && btnOk;
    if (!ok) allOk = false;
    detail.push(`${m.month}: caption "${m.caption}"${capOk ? "" : " (expected " + expCap + ")"}, head ${m.heads.map((h) => h.short).join("/")}${headOk ? "" : " WRONG"}, columns ${colOk ? "ok" : "WRONG"}, days ${daysOk ? "ok" : "WRONG " + seen.size + "/" + dayCount}, inert ${focusOk ? "ok" : "WRONG"}, labels ${labelOk ? "ok" : "WRONG"}`);
  }
  check(11, d, "caption and weekday names in the language; Monday first; every date in the column of its weekday; other days inert", allOk, detail.join(" ; "));
  // today
  const todayWant = today || opt.today || new Intl.DateTimeFormat("en-CA", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
  const marks = await ctx.page.evaluate(() => [...document.querySelectorAll(".cal-today")].map((td) => td.closest(".cal-month").dataset.month + "-" + String(td.textContent.trim()).padStart(2, "0")));
  const todayShown = months.some((m) => m.month === todayWant.slice(0, 7));
  check(11, d, "today is marked when its month is shown, and only then", todayShown ? marks.length === 1 && marks[0] === todayWant : marks.length === 0, `expected ${todayShown ? todayWant : "none"}, marked ${marks.join(",") || "none"}`);
  // the buttons
  if (months.length === 1) check(11, d, "one month only: no previous or next buttons", !months[0].prev && !months[0].next);
  else {
    const navOk = months.every((m, i) => m.prev && m.next && m.prev.type === "button" && m.next.type === "button" && m.prev.label && m.next.label && m.prev.disabled === (i === 0) && m.next.disabled === (i === months.length - 1));
    check(11, d, "previous and next: type button, labelled, disabled exactly at the two ends", navOk, months.map((m) => `${m.month} prev ${m.prev && m.prev.disabled ? "off" : "on"} next ${m.next && m.next.disabled ? "off" : "on"}`).join("; "));
    await ctx.page.screenshot({ path: join(OUT, `s11-${dev.name}-${lang}-${base === BASE ? "main" : "x" + EXTRAS.findIndex((e) => e.base === base)}-month1.png`) });
    // walk forward to the end, then back to the start, with taps or clicks
    let walkOk = true, why = [];
    const visibleMonth = () => ctx.page.evaluate(() => { const v = [...document.querySelectorAll(".cal-month:not([hidden])")]; return { n: v.length, month: v[0] && v[0].dataset.month, active: document.activeElement && document.activeElement.className, activeTag: document.activeElement && document.activeElement.tagName, live: document.getElementById("cal-live") && document.getElementById("cal-live").textContent }; });
    await placeTop(ctx, "#cal", 10);
    for (let i = 1; i < months.length; i++) {
      await tap(ctx, ".cal-month:not([hidden]) .cal-next");
      await sleep(250);
      const v = await visibleMonth();
      const dayMin = await ctx.page.evaluate(() => Math.min(...[...document.querySelectorAll(".cal-month:not([hidden]) .cal-day")].map((b) => Math.min(b.getBoundingClientRect().width, b.getBoundingClientRect().height))));
      if (v.n !== 1 || v.month !== months[i].month) { walkOk = false; why.push(`forward ${i}: shows ${v.n} view(s), month ${v.month}`); }
      if (!/cal-nav/.test(String(v.active))) { walkOk = false; why.push(`forward ${i}: focus on ${v.activeTag}.${v.active}`); }
      if (!v.live || !v.live.includes(months[i].caption)) { walkOk = false; why.push(`forward ${i}: announcement "${v.live}"`); }
      if (dayMin < 43.95) { walkOk = false; why.push(`forward ${i}: smallest day cell ${f1(dayMin)}`); }
      await ctx.page.screenshot({ path: join(OUT, `s11-${dev.name}-${lang}-${base === BASE ? "main" : "x" + EXTRAS.findIndex((e) => e.base === base)}-month${i + 1}.png`) });
      if (i === months.length - 1) {
        const last = await ctx.page.evaluate(() => { const m = document.querySelector(".cal-month:not([hidden])"); return { next: m.querySelector(".cal-next").disabled, prev: m.querySelector(".cal-prev").disabled }; });
        if (!last.next || last.prev) { walkOk = false; why.push(`at the end: next disabled ${last.next}, prev disabled ${last.prev}`); }
      }
    }
    for (let i = months.length - 2; i >= 0; i--) {
      await tap(ctx, ".cal-month:not([hidden]) .cal-prev");
      await sleep(250);
      const v = await visibleMonth();
      if (v.n !== 1 || v.month !== months[i].month) { walkOk = false; why.push(`back ${i}: shows ${v.n} view(s), month ${v.month}`); }
      if (!/cal-nav/.test(String(v.active))) { walkOk = false; why.push(`back ${i}: focus on ${v.activeTag}.${v.active}`); }
    }
    check(11, d, "tapping next and previous walks the months one view at a time; focus stays on a month button; the month is announced; day cells stay 44px", walkOk, why.join("; ") || `${months.length} months both ways`);
    // a day in another month: its slots show
    const lastMonth = months[months.length - 1].month;
    const target = nDays.filter((x) => x.startsWith(lastMonth))[0];
    for (let i = 1; i < months.length; i++) { await tap(ctx, ".cal-month:not([hidden]) .cal-next"); await sleep(200); }
    await tap(ctx, dayBtn(target));
    await still(ctx, 500);
    const sh = await ctx.page.evaluate(() => [...document.querySelectorAll("fieldset.day:not([hidden])")].map((f) => f.dataset.date));
    check(11, d, "a day in the last month: only its slots show", sh.length === 1 && sh[0] === target, `shown ${sh.join(",")}, wanted ${target}`);
    // the chosen slot in a month: the buttons that lead there carry the mark
    await tap(ctx, slotSel(target, 1));
    await sleep(400);
    await tap(ctx, ".cal-month:not([hidden]) .cal-prev");
    await sleep(250);
    const mk = await ctx.page.evaluate(() => { const m = document.querySelector(".cal-month:not([hidden])"); return { next: m.querySelector(".cal-next").classList.contains("has-choice"), prev: m.querySelector(".cal-prev").classList.contains("has-choice") }; });
    check(11, d, "slot chosen in the last month: the button that leads there is marked from the month before", mk.next && !mk.prev, `next marked ${mk.next}, prev marked ${mk.prev}`);
  }
  check(11, d, "no console error or failed request", ctx.problems.length === 0, ctx.problems.join(" | "));
  await close(ctx);
}
async function s11(dev) {
  for (const lang of LANGS) await s11one(dev, BASE, "", lang);
  for (const x of EXTRAS) for (const lang of LANGS) await s11one(dev, x.base, x.today, lang);
}

// ---------------------------------------------------------------- S12 the choice on another day
async function s12(dev) {
  const ctx = await open(dev);
  const d = dev.name;
  const days = await visibleDays(ctx);
  await startFlow(ctx);
  await tap(ctx, dayBtn(days[0]));
  await still(ctx, 500);
  await tap(ctx, slotSel(days[0], 2));
  await mark(ctx); await settle(ctx);
  const A = await checkedSlot(ctx);
  const labelA = await ctx.page.evaluate(() => document.querySelector("input[name=slot]:checked").dataset.label);
  await bringByHand(ctx, dayBtn(days[1]));
  await sleep(250);
  await tap(ctx, dayBtn(days[1]));
  await still(ctx, 600);
  const r = await ctx.page.evaluate((a, b) => {
    const sum = document.getElementById("summary");
    const ba = document.querySelector(`.cal-day[data-date="${a}"]`), bb = document.querySelector(`.cal-day[data-date="${b}"]`);
    const ra = ba.getBoundingClientRect();
    const mk = getComputedStyle(ba, "::after");
    return {
      summary: document.getElementById("summary-text").textContent, summaryShown: !sum.hidden, checked: document.querySelector("input[name=slot]:checked").value,
      markA: ba.classList.contains("has-choice"), markB: bb.classList.contains("has-choice"), pressedA: ba.getAttribute("aria-pressed"), pressedB: bb.getAttribute("aria-pressed"),
      live: document.getElementById("cal-live").textContent, labelB: bb.getAttribute("aria-label"), shownText: document.getElementById("cal").dataset.shown, labelA: ba.getAttribute("aria-label"), pseudoA: getComputedStyle(ba.querySelector(".cal-num"), "::after").content, bw: ra.width, shown: [...document.querySelectorAll("fieldset.day:not([hidden])")].map((f) => f.dataset.date), mk: mk.content
    };
  }, days[0], days[1]);
  check(12, d, "slot chosen on day A, day B viewed: the summary still shows A, the choice is kept", r.summaryShown && r.summary === labelA && r.checked === A && r.shown.length === 1 && r.shown[0] === days[1], `summary "${r.summary}", chosen ${r.checked}, viewing ${r.shown.join(",")}`);
  check(12, d, "day A carries has-choice (visible mark, and in its accessible name), day B is the pressed one", r.markA && !r.markB && r.pressedB === "true" && r.pressedA === "false" && r.pseudoA !== "none", `markA ${r.markA}, markB ${r.markB}; label A "${r.labelA}"`);
  check(12, d, "tapping a day announces it in the live region: its name, the number of times and that they are listed below", !!r.shownText && r.live === `${r.labelB}, ${r.shownText}`, `live "${r.live}"`);
  await ctx.page.screenshot({ path: join(OUT, `s12-${d}-choice-on-A-viewing-B.png`) });
  // submit: the request carries A (the request is stopped before it reaches the server)
  await bringByHand(ctx, "#s2").catch(() => {});
  await fillPerson(ctx);
  for (const id of await requiredBoxes(ctx)) { await tap(ctx, "#" + id); await sleep(200); }
  // the submit is stopped in the page, after the browser has built the data it would send
  await ctx.page.evaluate(() => { const f = document.getElementById("book-form"); f.addEventListener("submit", (e) => { window.__sent = new FormData(f).getAll("slot"); e.preventDefault(); }); });
  await still(ctx, 700);
  await tap(ctx, "#book-form button[type=submit]");
  await sleep(600);
  const slots = await ctx.page.evaluate(() => window.__sent || []);
  check(12, d, "submitting sends A (exactly one slot value)", slots.length === 1 && slots[0] === A, `sent slot ${slots.join(",") || "nothing"}, A ${A}`);
  // choosing a slot on B moves the mark
  await tap(ctx, slotSel(days[1], 1));
  await sleep(400);
  const m2 = await ctx.page.evaluate((a, b) => ({ a: document.querySelector(`.cal-day[data-date="${a}"]`).classList.contains("has-choice"), b: document.querySelector(`.cal-day[data-date="${b}"]`).classList.contains("has-choice"), n: document.querySelectorAll(".cal-day.has-choice").length }), days[0], days[1]);
  check(12, d, "choosing a slot on day B moves the mark to B", !m2.a && m2.b && m2.n === 1, `mark A ${m2.a}, mark B ${m2.b}, marked days ${m2.n}`);
  check(12, d, "no console error", ctx.problems.length === 0, ctx.problems.join(" | "));
  await close(ctx);
}

// ---------------------------------------------------------------- S13 the form drawn again by the server
async function s13(dev) {
  const d = dev.name;
  let ctx = await open(dev, { allowHttpError: true });
  const days = await visibleDays(ctx);
  const day = days[2] || days[1];
  await startFlow(ctx);
  await tap(ctx, dayBtn(day));
  await still(ctx, 500);
  await tap(ctx, slotSel(day, 2));
  await mark(ctx); await settle(ctx);
  const chosen = await checkedSlot(ctx);
  await ctx.page.type("#name", "Ada Test");
  await ctx.page.type("#email", "not-an-email");
  for (const id of await requiredBoxes(ctx)) { await tap(ctx, "#" + id); await sleep(200); }
  const wait = 5200 - (Date.now() - ctx.loadedAt);
  if (wait > 0) await sleep(wait);
  await Promise.all([ctx.page.waitForNavigation({ waitUntil: "load" }), tap(ctx, "#book-form button[type=submit]")]);
  await ctx.page.waitForSelector("#cal:not([hidden])", { timeout: 8000 });
  await sleep(300);
  const r = await ctx.page.evaluate(() => ({
    err: !!document.getElementById("err"), errText: document.getElementById("err") ? document.getElementById("err").textContent.trim().slice(0, 80) : "",
    checked: (document.querySelector("input[name=slot]:checked") || {}).value || "", pressed: [...document.querySelectorAll(".cal-day[aria-pressed=true]")].map((b) => b.dataset.date),
    shown: [...document.querySelectorAll("fieldset.day:not([hidden])")].map((f) => f.dataset.date), mark: [...document.querySelectorAll(".cal-day.has-choice")].map((b) => b.dataset.date),
    month: (document.querySelector(".cal-month:not([hidden])") || {}).dataset ? document.querySelector(".cal-month:not([hidden])").dataset.month : "", summary: document.getElementById("summary-text").textContent
  }));
  check(13, d, "the page drawn again after an error: calendar open on the day of the chosen slot, slot still checked", r.err && r.checked === chosen && r.pressed.length === 1 && r.pressed[0] === day && r.shown.length === 1 && r.shown[0] === day && r.month === day.slice(0, 7) && r.mark[0] === day, `error "${r.errText}"; checked ${r.checked}; pressed ${r.pressed}; shown ${r.shown}; month ${r.month}; marked ${r.mark}; summary "${r.summary}"`);
  await ctx.page.screenshot({ path: join(OUT, `s13-${d}-after-error.png`) });
  // choosing another slot scrolls by R1: the e-mail is still wrong, so step 2
  await placeTop(ctx, "#cal", 10);
  await still(ctx, 300);
  await tap(ctx, dayBtn(days[0]));
  await still(ctx, 500);
  await mark(ctx);
  await tap(ctx, slotSel(days[0], 1));
  const rs = await settle(ctx);
  const st = await state(ctx);
  check(13, d, "on that page, choosing another slot goes to step 2 (the e-mail is still wrong)", titleInPlace(st), `top ${f1(st.s2.top)}px = ${f1(pctOfTitle(st))}%, ${rs.ms}ms`);
  check(13, d, "no console error or CSP violation (HTTP 400 of the refused form is expected)", ctx.problems.filter((p) => !/^http 400/.test(p) && !/status of 400/.test(p)).length === 0 && (await ctx.page.evaluate(() => window.__csp.length)) === 0, ctx.problems.join(" | "));
  await close(ctx);
}

// ---------------------------------------------------------------- S14 no JavaScript
async function s14(dev) {
  const ctx = await open(dev, { noJs: true });
  const d = dev.name;
  const r = await ctx.page.evaluate(() => {
    const cal = document.getElementById("cal");
    const sets = [...document.querySelectorAll("fieldset.day")];
    return { calHidden: !cal || cal.hidden || getComputedStyle(cal).display === "none", calW: cal ? cal.getBoundingClientRect().width : 0, shown: sets.filter((f) => f.getBoundingClientRect().height > 0).length, total: sets.length, hasCal: document.getElementById("book-form").classList.contains("has-cal"), noPressed: document.querySelectorAll(".cal-day[aria-pressed=true]").length };
  });
  check(14, d, "JavaScript off: no calendar, all days listed, the form is the one it was", r.calHidden && r.calW === 0 && !r.hasCal && r.shown === r.total && r.total > 1, `calendar hidden ${r.calHidden}; ${r.shown} of ${r.total} day lists visible`);
  const days = await ctx.page.evaluate(() => [...document.querySelectorAll("fieldset.day")].map((f) => f.dataset.date));
  const last = days[days.length - 1];
  await ctx.page.click(slotSel(last, 3));
  await ctx.page.type("#name", "Ada Test");
  await ctx.page.type("#email", email());
  for (const id of await requiredBoxes(ctx)) await ctx.page.click("#" + id);
  const wait = 9000 - (Date.now() - ctx.loadedAt);
  if (wait > 0) await sleep(wait);
  const [resp] = await Promise.all([ctx.page.waitForNavigation({ waitUntil: "load" }), ctx.page.click("#book-form button[type=submit]")]);
  const res = await ctx.page.evaluate(() => ({ err: !!document.getElementById("err"), h: (document.querySelector("h1,h2") || {}).textContent, path: location.pathname }));
  check(14, d, "JavaScript off: the form can be submitted and is accepted", resp.status() === 200 && !res.err, `HTTP ${resp.status()}, ${res.path}, "${res.h}"`);
  await ctx.page.screenshot({ path: join(OUT, `s14-${d}-nojs-confirmation.png`) });
  await close(ctx);
}

// ---------------------------------------------------------------- S15 keyboard
async function s15(dev, base, label) {
  const ctx = await open(dev, { base });
  const d = `${dev.name}${label}`;
  const key = (k) => ctx.page.keyboard.press(k);
  const active = () => ctx.page.evaluate(() => { const a = document.activeElement; return { tag: a.tagName, cls: a.className, date: a.dataset && a.dataset.date, id: a.id, name: a.name, body: a === document.body || a === document.documentElement, pressed: a.getAttribute && a.getAttribute("aria-pressed"), outline: getComputedStyle(a).outlineStyle + " " + getComputedStyle(a).outlineWidth, y: window.scrollY }; });
  const multi = (await ctx.page.evaluate(() => document.querySelectorAll(".cal-month").length)) > 1;
  // Tab from the top until a day button is reached, noting what is passed
  const seen = [];
  let a = await active();
  for (let i = 0; i < 80 && !/cal-day/.test(a.cls); i++) { await key("Tab"); a = await active(); seen.push(`${a.tag.toLowerCase()}${a.cls ? "." + String(a.cls).split(" ").join(".") : ""}`); }
  const reachedNav = seen.some((s) => /cal-nav/.test(s));
  check(15, d, "Tab reaches the day buttons" + (multi ? " and the month buttons" : ""), /cal-day/.test(a.cls) && (!multi || reachedNav), `after ${seen.length} Tab presses; nav reached ${reachedNav}`);
  check(15, d, "the focused day button shows a focus ring", !/^none/.test(a.outline) && parseFloat(a.outline.split(" ")[1]) >= 2, `outline ${a.outline}`);
  await ctx.page.screenshot({ path: join(OUT, `s15-${d}-focus-ring.png`) });
  const all = await allDays(ctx);
  // Enter on the next day button
  await key("Tab");
  a = await active();
  const second = a.date;
  await key("Enter");
  await sleep(500);
  a = await active();
  let st = await ctx.page.evaluate(() => ({ pressed: [...document.querySelectorAll(".cal-day[aria-pressed=true]")].map((b) => b.dataset.date), shown: [...document.querySelectorAll("fieldset.day:not([hidden])")].map((f) => f.dataset.date) }));
  check(15, d, "Enter on a day button chooses the day, focus stays on it", st.pressed[0] === second && st.shown[0] === second && a.date === second && !a.body, `pressed ${st.pressed}; shown ${st.shown}; focus ${a.tag}.${a.cls} ${a.date}`);
  await key("Tab");
  a = await active();
  const third = a.date;
  await key("Space");
  await sleep(500);
  a = await active();
  st = await ctx.page.evaluate(() => ({ pressed: [...document.querySelectorAll(".cal-day[aria-pressed=true]")].map((b) => b.dataset.date), shown: [...document.querySelectorAll("fieldset.day:not([hidden])")].map((f) => f.dataset.date) }));
  check(15, d, "Space on a day button chooses the day, focus stays on it", third && st.pressed[0] === third && st.shown[0] === third && a.date === third && !a.body, `pressed ${st.pressed}; shown ${st.shown}; focus ${a.tag}.${a.cls} ${a.date}`);
  // Tab on to the slots, then the arrow keys inside the radios: they choose a slot and never scroll
  for (let i = 0; i < all.length + 6 && !(a.tag === "INPUT" && a.name === "slot"); i++) { await key("Tab"); a = await active(); }
  check(15, d, "Tab leaves the calendar for the slots of the chosen day", a.tag === "INPUT" && a.name === "slot");
  await still(ctx, 400);
  const y0 = (await state(ctx)).y;
  await key("ArrowDown"); await sleep(250); await key("ArrowRight"); await sleep(250);
  await mark(ctx);
  await settle(ctx, { min: 1800 });
  const s1 = await state(ctx);
  const picked = await checkedSlot(ctx);
  check(15, d, "arrow keys inside the slot radios choose slots and never scroll", Math.abs(s1.y - y0) <= 1 && picked.startsWith(third), `scrollY ${f1(y0)} -> ${f1(s1.y)}; chosen ${picked}`);
  // the month buttons with the keyboard
  if (multi) {
    await ctx.page.evaluate(() => document.querySelector(".cal-month:not([hidden]) .cal-next:not(:disabled)").focus());
    const before = await ctx.page.evaluate(() => document.querySelector(".cal-month:not([hidden])").dataset.month);
    await key("Enter");
    await sleep(400);
    a = await active();
    const after = await ctx.page.evaluate(() => document.querySelector(".cal-month:not([hidden])").dataset.month);
    check(15, d, "Enter on the next-month button changes the month and the focus stays on a month button", after !== before && /cal-nav/.test(a.cls) && !a.body, `${before} -> ${after}; focus ${a.tag}.${a.cls}`);
    for (let i = 0; i < 6; i++) { const dis = await ctx.page.evaluate(() => document.querySelector(".cal-month:not([hidden]) .cal-next").disabled); if (dis) break; await ctx.page.evaluate(() => document.querySelector(".cal-month:not([hidden]) .cal-next").focus()); await key("Space"); await sleep(300); }
    a = await active();
    check(15, d, "at the last month the next button is disabled and the focus moved to the previous button, not to the page", !a.body && /cal-prev/.test(a.cls), `focus ${a.tag}.${a.cls}`);
    await key("Space");
    await sleep(300);
    a = await active();
    check(15, d, "Space on previous goes back; focus is never lost to the body", !a.body && /cal-nav/.test(a.cls), `focus ${a.tag}.${a.cls}`);
  }
  check(15, d, "no console error", ctx.problems.length === 0, ctx.problems.join(" | "));
  // Space on the first slot radio reached with Tab chooses it like a tap does: the page goes to step 2 (a fresh page, nothing chosen yet)
  await close(ctx);
  const c2 = await open(dev, { base });
  const k2 = (k) => c2.page.keyboard.press(k);
  const cur = () => c2.page.evaluate(() => { const a = document.activeElement; return a.tagName === "INPUT" && a.name === "slot"; });
  let onSlot = false;
  for (let i = 0; i < 40 && !onSlot; i++) { await k2("Tab"); onSlot = await cur(); }
  const t0 = await state(c2);
  await mark(c2);
  await k2("Space");
  const rs = await settle(c2);
  const t1 = await state(c2);
  check(15, d, "Space on a slot radio (reached with Tab) chooses it and goes to step 2", onSlot && (await checkedSlot(c2)) !== "" && !titleInPlace(t0) && titleInPlace(t1), `step 2 top ${f1(t0.s2.top)}px -> ${f1(t1.s2.top)}px (${f1(pctOfTitle(t1))}%); ${rs.ms}ms`);
  check(15, d, "no console error (second page)", c2.problems.length === 0, c2.problems.join(" | "));
  await close(c2);
  return;
}

// ---------------------------------------------------------------- S16 a whole booking
async function s16(dev, index) {
  const ctx = await open(dev);
  const d = dev.name;
  const days = await visibleDays(ctx);
  const day = days[days.length - 1 - index] || days[days.length - 1];
  await startFlow(ctx);
  await tap(ctx, dayBtn(day));
  await still(ctx, 500);
  await tap(ctx, slotSel(day, 1));
  await mark(ctx); await settle(ctx);
  const chosen = await checkedSlot(ctx);
  await fillPerson(ctx, "Ada Test");
  for (const id of await requiredBoxes(ctx)) { await tap(ctx, "#" + id); await sleep(250); }
  await still(ctx, 700);
  const wait = 9500 - (Date.now() - ctx.loadedAt);
  if (wait > 0) await sleep(wait);
  await bringByHand(ctx, "#book-form button[type=submit]").catch(() => {});
  const c = await rectOf(ctx, "#book-form button[type=submit]");
  const [resp] = await Promise.all([ctx.page.waitForNavigation({ waitUntil: "load" }), tapAt(ctx, c.x, c.y)]);
  const res = await ctx.page.evaluate(() => ({ err: !!document.getElementById("err"), h: (document.querySelector("h1") || document.querySelector("h2") || {}).textContent, path: location.pathname, text: document.querySelector("main").textContent.replace(/\s+/g, " ").slice(0, 400) }));
  check(16, d, "a whole booking from the phone ends on the confirmation page", resp.status() === 200 && !res.err && res.text.includes(chosen.slice(11)), `confirmation names the chosen time ${chosen.slice(11)}; slot ${chosen}; HTTP ${resp.status()}, ${res.path}, "${res.h}": ${res.text}`);
  await ctx.page.screenshot({ path: join(OUT, `s16-${d}-confirmation.png`) });
  check(16, d, "no console error or failed request", ctx.problems.length === 0, ctx.problems.join(" | "));
  await close(ctx);
}

// ---------------------------------------------------------------- S17 look (screenshots)
async function s17(dev) {
  const d = dev.name;
  const shots = [];
  for (const scheme of ["light", "dark"]) {
    const ctx = await open(dev, { dark: scheme === "dark", path: `/?lang=${LANGS[0]}` });
    const days = await visibleDays(ctx);
    await startFlow(ctx);
    // the whole step (title, calendar, slots), with a little of the page on each side
    const step = async (name) => {
      const p = join(OUT, `s17-${d}-${scheme}-${name}.png`);
      await ctx.page.evaluate(() => { const e = document.getElementById("s1").closest(".step"); window.scrollTo({ top: window.scrollY + e.getBoundingClientRect().top - 8, behavior: "instant" }); });
      await sleep(250);
      const box = await ctx.page.evaluate(() => { const r = document.getElementById("s1").closest(".step").getBoundingClientRect(); return { x: 0, y: Math.max(0, r.top + window.scrollY - 4), width: window.innerWidth, height: r.height + 8 }; });
      await ctx.page.screenshot({ path: p, clip: box });
      shots.push(p);
    };
    await step("1-initial");
    await tap(ctx, dayBtn(days[2]));
    await still(ctx, 500);
    await tap(ctx, slotSel(days[2], 2));
    await mark(ctx); await settle(ctx);
    await placeTop(ctx, "#cal", 10);
    await tap(ctx, dayBtn(days[0]));
    await still(ctx, 500);
    await step("2-choice-on-another-day");
    await ctx.page.screenshot({ path: join(OUT, `s17-${d}-${scheme}-3-viewport.png`) });
    await close(ctx);
  }
  note(17, d, "screenshots: " + shots.map((s) => s.split("/").pop()).join(", "));
  check(17, d, "screenshots written", shots.length === 4);
}

// ---------------------------------------------------------------- S18 R8: the visual viewport is the visible area
// A page scale (pinch zoom) makes the visual viewport smaller than the window, as an open on-screen keyboard does. Every "is it visible"
// decision must use the visual viewport: the title of step 2 ends near its top, the button ends fully inside it with a margin under it.
async function s18(dev) {
  const ctx = await open(dev);
  const d = dev.name;
  const days = await visibleDays(ctx);
  await startFlow(ctx);
  await ctx.cdp.send("Emulation.setPageScaleFactor", { pageScaleFactor: 1.8 });
  await sleep(300);
  const vv = await ctx.page.evaluate(() => ({ h: window.visualViewport.height, ih: window.innerHeight, top: window.visualViewport.offsetTop }));
  const click = (sel) => ctx.page.evaluate((x) => document.querySelector(x).click(), sel);
  await click(dayBtn(days[1]));
  await still(ctx, 600);
  await mark(ctx);
  await click(slotSel(days[1], 2));
  let r = await settle(ctx), st = await state(ctx);
  check(18, d, "R8 with a page scale (visual viewport smaller than the window): step 2 ends near the top of what is visible", Math.abs(st.vh - vv.h) < 1 && st.vh < vv.ih - 100 && titleInPlace(st), `visual viewport ${f1(vv.h)}px of ${vv.ih}; step 2 top ${f1(st.s2.top)}px (${f1(pctOfTitle(st))}% of the visual viewport); ${r.ms}ms`);
  await fillPerson(ctx);
  const boxes = await requiredBoxes(ctx);
  for (const id of boxes.slice(0, -1)) await click("#" + id);
  await still(ctx, 600);
  await placeBottom(ctx, "#" + boxes[boxes.length - 1], 20);
  await still(ctx, 300);
  const before = await state(ctx);
  await mark(ctx);
  await click("#" + boxes[boxes.length - 1]);
  r = await settle(ctx); st = await state(ctx);
  const centre = (st.btn.top + st.btn.bottom) / 2 - st.vtop;
  check(18, d, "R8 the button ends fully inside the visual viewport, with 24 px under it", btnVisible(st) && (Math.abs(st.vtop + st.vh - st.btn.bottom - 24) <= 12 || st.y >= st.max - 8), `button was at ${f1(before.btn.top)}; now ${f1(st.btn.top)}..${f1(st.btn.bottom)} in a visual viewport of ${f1(st.vh)} (top ${f1(st.vtop)}), centre ${f1(centre)}, middle ${f1(st.vh / 2)}`);
  await close(ctx);
}

// ---------------------------------------------------------------- S19 a browser without the scrollend event
// The arrival is then checked after a fixed delay. The same slot choice, and a scroll cut short from the test, must still end at step 2.
async function s19(dev) {
  const d = dev.name;
  const ctx = await open(dev, { noScrollEnd: true });
  const has = await ctx.page.evaluate(() => "onscrollend" in window);
  const days = await visibleDays(ctx);
  await startFlow(ctx);
  await tap(ctx, dayBtn(days[1]));
  await still(ctx, 500);
  await mark(ctx);
  await tap(ctx, slotSel(days[1], 2));
  let r = await settle(ctx), st = await state(ctx);
  check(19, d, "without scrollend: a slot choice ends at step 2", !has && titleInPlace(st), `scrollend present ${has}; step 2 top ${f1(st.s2.top)}px = ${f1(pctOfTitle(st))}%; ${r.ms}ms`);
  await close(ctx);
  const c2 = await open(dev, { noScrollEnd: true });
  const d2 = await visibleDays(c2);
  await startFlow(c2);
  await tap(c2, dayBtn(d2[1]));
  await still(c2, 500);
  const start = (await state(c2)).y;
  await mark(c2);
  await tap(c2, slotSel(d2[1], 2));
  await sleep(100);
  await c2.page.evaluate((y) => window.scrollTo({ top: y, behavior: "instant" }), start);
  r = await settle(c2, { quiet: 900, min: 2500 }); st = await state(c2);
  check(19, d, "without scrollend: a scroll cut short is corrected after the fixed delay", titleInPlace(st), `step 2 top ${f1(st.s2.top)}px = ${f1(pctOfTitle(st))}%; last movement ${r.ms}ms after the tap`);
  await close(c2);
}

// ---------------------------------------------------------------- S20 the visible height changes during the scroll
// A browser bar that hides or shows during the scroll changes the height of the window: the page must still end at step 2 for the new height.
async function s20(dev) {
  const d = dev.name;
  for (const delta of [+60, -60]) {
    const ctx = await open(dev);
    const days = await visibleDays(ctx);
    await startFlow(ctx);
    await tap(ctx, dayBtn(days[1]));
    await still(ctx, 500);
    await mark(ctx);
    await tap(ctx, slotSel(days[1], 2));
    await sleep(150);
    await ctx.page.setViewport({ width: dev.w, height: dev.h + delta, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
    const r = await settle(ctx, { quiet: 900, min: 2500 });
    const st = await state(ctx);
    check(20, d, `the window gets ${delta > 0 ? "taller" : "shorter"} by ${Math.abs(delta)}px during the scroll: step 2 still ends in place`, titleInPlace(st), `visible height ${f1(st.vh)}; step 2 top ${f1(st.s2.top)}px = ${f1(pctOfTitle(st))}%; last movement ${r.ms}ms after the tap`);
    await close(ctx);
  }
}

// ---------------------------------------------------------------- run
async function run(label, fn) {
  try { await fn(); } catch (e) { check(label.id, label.dev, `${label.what} (the scenario stopped)`, false, String((e && e.stack) || e).split("\n").slice(0, 3).join(" / ")); }
}
const pagePrefix = (id, dev) => ({ id, dev, what: "scenario" });
browser = await puppeteer.launch({
  executablePath: BROWSER, headless: "shell",
  args: ["--use-mock-keychain", "--disable-features=MacAppCodeSignClone", `--user-data-dir=${PROFILE}`, "--no-sandbox"]
});
try {
  if (wants(1)) await run(pagePrefix(1, "320x568"), s01narrow);
  const single = [[1, s01], [2, s02], [3, s03], [4, s04], [5, s05], [5.5, s05b], [6, s06], [7, s07], [8, s08], [9, s09], [10, s10], [12, s12], [13, s13], [17, s17]];
  for (const dev of [...PHONES, ...WIDES]) {
    if (!wantDev(dev)) continue;
    console.log(`--- ${dev.name} ${dev.touch ? "touch" : "mouse"}`);
    for (const [n, fn] of single) {
      if (!wants(n)) continue;
      // some scenarios only make sense with a finger or only on the widest screens
      if (!dev.touch && [3, 4, 6, 8, 9, 10, 13].includes(n) && dev.w < 1280) continue;
      if (!dev.touch && [12].includes(n) && dev.w < 1280) continue;
      if (n === 17 && dev.w !== 360 && dev.w !== 1280) continue;
      await run(pagePrefix(n, dev.name), () => fn(dev));
    }
    if (wants(11)) await run(pagePrefix(11, dev.name), () => s11(dev));
  }
  const ph = PHONES.filter(wantDev);
  if (wants(20) && wantDev(PHONES[1])) await run(pagePrefix(20, PHONES[1].name), () => s20(PHONES[1]));
  if (wants(19) && wantDev(PHONES[1])) await run(pagePrefix(19, PHONES[1].name), () => s19(PHONES[1]));
  if (wants(18) && wantDev(PHONES[1])) await run(pagePrefix(18, PHONES[1].name), () => s18(PHONES[1]));
  if (wants(14) && ph[0]) await run(pagePrefix(14, ph[0].name), () => s14(ph[0]));
  if (wants(15)) {
    const dev = wide(1280, 850);
    if (wantDev(dev)) {
      await run(pagePrefix(15, dev.name), () => s15(dev, BASE, ""));
      for (const x of EXTRAS) await run(pagePrefix(15, dev.name), () => s15(dev, x.base, " " + x.base.replace(/^https?:\/\//, "")));
    }
  }
  if (wants(16)) for (const [i, dev] of ph.entries()) await run(pagePrefix(16, dev.name), () => s16(dev, i));
} finally {
  await browser.close();
}
writeFileSync(join(OUT, "result.txt"), `${passes} passed, ${failures} failed\n`);
console.log(`\n${passes} passed, ${failures} failed`);
process.exit(failures ? 1 : 0);
