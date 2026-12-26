// server/reminders.mjs: the daily reminders run by a timer inside the server, with a fake clock and with the real application.
import test from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { createReminderTimer } from "../server/reminders.mjs";
import * as D from "../src/db.js";
import { addDays } from "../src/slots.js";
import { DAY, RELAY, A, at, book, rows, relay, setup } from "./helpers.mjs";

// A clock that the test moves, and a handle() that records what it was asked.
const clock = (start) => { let ms = start.getTime(); return { now: () => ms, set: (d) => { ms = d.getTime(); }, advance: (n) => { ms += n; } }; };
const KEY = "k".repeat(64);
const relayEnv = (extra = {}) => ({ DB: {}, MAIL_RELAY_URL: "https://relay.example/exec", MAIL_RELAY_KEY: KEY, ...extra });
function recorder(answer = () => ({ ok: true, sent: 0, failed: 0 })) {
  const calls = [];
  const handle = async (request, env, ctx) => {
    const body = await request.text();
    calls.push({ method: request.method, url: new URL(request.url), body, ctx });
    const a = await answer(calls.length);
    return new Response(JSON.stringify(a.json ?? a), { status: a.status ?? 200 });
  };
  return { handle, calls };
}
const timer = (over) => createReminderTimer({ makeCtx: (now) => ({ now }), setInterval: () => 1, clearInterval: () => {}, clean: async () => {}, ...over });

test("the signed request is the one the application checks: POST /cron/remind?sig= HMAC-SHA256 of the body, with a timestamp", async () => {
  const c = clock(at(DAY, "10:05"));
  const r = recorder();
  const logs = [];
  await timer({ handle: r.handle, env: relayEnv(), now: c.now, hour: 10, log: (l) => logs.push(l), origin: "https://study.example.org" }).tick();
  assert.equal(r.calls.length, 1);
  const call1 = r.calls[0];
  assert.equal(call1.method, "POST");
  assert.equal(call1.url.origin + call1.url.pathname, "https://study.example.org/cron/remind");
  assert.equal(call1.url.searchParams.get("sig"), createHmac("sha256", KEY).update(call1.body).digest("hex"));
  assert.equal(JSON.parse(call1.body).ts, c.now());
  assert.equal(call1.ctx.now.getTime(), c.now(), "the application sees the same instant as the signature");
  assert.deepEqual(logs, [], "a run that sent nothing logs nothing");
});

test("once a day, after REMINDER_HOUR of the lab, and not again until the next day", async () => {
  const c = clock(at(DAY, "07:00"));
  const r = recorder(() => ({ ok: true, sent: 2, failed: 0 }));
  const logs = [];
  const tm = timer({ handle: r.handle, env: relayEnv(), now: c.now, hour: 10, log: (l) => logs.push(l) });
  await tm.tick();
  assert.equal(r.calls.length, 0, "too early");
  c.set(at(DAY, "09:59")); await tm.tick();
  assert.equal(r.calls.length, 0, "one minute early");
  c.set(at(DAY, "10:00")); await tm.tick();
  assert.equal(r.calls.length, 1, "at the hour");
  for (const time of ["10:15", "10:30", "14:00", "23:45"]) { c.set(at(DAY, time)); await tm.tick(); }
  assert.equal(r.calls.length, 1, "done for today");
  c.set(at(addDays(DAY, 1), "00:15")); await tm.tick();
  assert.equal(r.calls.length, 1, "a new day, but before the hour: no reminders at midnight");
  c.set(at(addDays(DAY, 1), "10:15")); await tm.tick();
  assert.equal(r.calls.length, 2, "the next day, after the hour");
  assert.deepEqual(logs, ["reminders: 2 sent, 0 failed", "reminders: 2 sent, 0 failed"]);
});

test("a run with failures is retried at the next wake-up, at most four times a day", async () => {
  const c = clock(at(DAY, "10:00"));
  const r = recorder(() => ({ ok: true, sent: 1, failed: 1 }));
  const tm = timer({ handle: r.handle, env: relayEnv(), now: c.now, hour: 10 });
  for (let i = 0; i < 8; i++) { await tm.tick(); c.advance(15 * 60_000); }
  assert.equal(r.calls.length, 4);
  c.set(at(addDays(DAY, 1), "10:00")); await tm.tick();
  assert.equal(r.calls.length, 5, "the counter starts again the next day");
  // an error answer (the application refused) is logged with its status, never thrown, and also retried
  const bad = recorder(() => ({ status: 403, json: { ok: false, error: "bad signature" } }));
  const logs = [];
  const t2 = timer({ handle: bad.handle, env: relayEnv(), now: c.now, hour: 10, log: (l) => logs.push(l) });
  await t2.tick();
  assert.deepEqual(logs, ["reminders: the application answered 403 (bad signature)"]);
  const boom = timer({ handle: async () => { throw new Error("db down for ada@example.org"); }, env: relayEnv(), now: c.now, hour: 10, log: (l) => logs.push(l) });
  await assert.doesNotReject(() => boom.tick());
  assert.equal(logs.at(-1), "reminders: failed (Error)", "the log carries the error name only");
});

test("two wake-ups at once do not overlap: the second one waits for nothing and does nothing", async () => {
  const c = clock(at(DAY, "10:00"));
  let release;
  const gate = new Promise((ok) => { release = ok; });
  const r = recorder(async () => { await gate; return { ok: true, sent: 0, failed: 0 }; });
  const tm = timer({ handle: r.handle, env: relayEnv(), now: c.now, hour: 10 });
  const first = tm.tick();
  const second = tm.tick();
  assert.equal(tm.running, true);
  assert.strictEqual(first, second, "the second wake-up is the run in progress");
  await new Promise((ok) => setTimeout(ok, 20));
  assert.equal(r.calls.length, 1);
  release();
  await first;
  assert.equal(tm.running, false);
});

test("without a mail relay the timer never calls the application, and says so once", async () => {
  const c = clock(at(DAY, "11:00"));
  const r = recorder();
  const logs = [];
  const tm = timer({ handle: r.handle, env: { DB: {}, MAIL_RELAY_URL: "https://script.google.com/macros/s/PASTE-YOUR-ID/exec", MAIL_RELAY_KEY: "change-me-random-key" }, now: c.now, hour: 10, log: (l) => logs.push(l) });
  await tm.tick(); await tm.tick(); await tm.tick();
  assert.equal(r.calls.length, 0);
  assert.equal(logs.length, 1);
  assert.match(logs[0], /no mail relay/);
});

test("start and stop: the timer is scheduled with the interval, does not keep the process alive, and stop waits for a run in progress", async () => {
  const c = clock(at(DAY, "10:00"));
  const scheduled = [];
  let cleared = 0;
  let release;
  const gate = new Promise((ok) => { release = ok; });
  const r = recorder(async () => { await gate; return { ok: true, sent: 0, failed: 0 }; });
  const handle = { unref: () => { handle.unrefd = true; } };
  const tm = createReminderTimer({ handle: r.handle, env: relayEnv(), makeCtx: (now) => ({ now }), now: c.now, hour: 10, intervalMs: 900_000,
    setInterval: (fn, ms) => { scheduled.push(ms); return handle; }, clearInterval: (h) => { assert.strictEqual(h, handle); cleared++; } });
  tm.start();
  tm.start(); // twice does not schedule twice
  assert.deepEqual(scheduled, [900_000]);
  assert.equal(handle.unrefd, true);
  await new Promise((ok) => setTimeout(ok, 20));
  assert.equal(r.calls.length, 1, "the first wake-up is at start");
  let stopped = false;
  const stopping = tm.stop().then(() => { stopped = true; });
  await new Promise((ok) => setTimeout(ok, 20));
  assert.equal(cleared, 1);
  assert.equal(stopped, false, "stop waits for the run in progress");
  release();
  await stopping;
  assert.equal(stopped, true);
});

test("with the real application: the reminder of tomorrow's booking goes out once, through the relay, with the right link", async () => {
  const { DB, env } = await setup(RELAY);
  await D.setSetting(DB, "confirm_mode", "instant");
  const m = relay();
  assert.equal((await book(env, { slot: `${DAY}T${A}` }, { fetchFn: m.fn })).status, 200);
  const b = rows(DB)[0];
  assert.equal(b.status, "confirmed");
  const before = m.calls.length;
  const { handle } = await import("../src/app.js");
  const eve = addDays(DAY, -1); // the day before the booking
  const c = clock(at(eve, "08:00"));
  const tm = createReminderTimer({ handle, env, now: c.now, hour: 10, origin: "https://study.example.org",
    makeCtx: (now) => ({ now, fetchFn: m.fn, ignoreUnconfigured: true }), setInterval: () => 1, clearInterval: () => {} });
  await tm.tick();
  assert.equal(m.calls.length, before, "08:00: not yet");
  c.set(at(eve, "10:05")); await tm.tick();
  const mails = m.calls.slice(before).filter((x) => x.json.to === b.email);
  assert.equal(mails.length, 1, "one reminder for the person");
  assert.ok(mails[0].json.text.includes(`/x/${b.token}`), "it carries the cancel link");
  assert.equal(rows(DB)[0].reminded, 1);
  const stored = JSON.parse(await D.getSetting(DB, "cron_result"));
  assert.equal(stored.sent, 1);
  assert.equal(stored.failed, 0);
  c.set(at(eve, "10:20")); await tm.tick();
  assert.equal(m.calls.filter((x) => x.json.to === b.email).length, 2, "nothing more for the person (the confirmation and the one reminder)");
  // a restarted timer learns from the database that today's run is done, instead of running again
  const reborn = createReminderTimer({ handle, env, now: c.now, hour: 10, origin: "https://study.example.org", makeCtx: (now) => ({ now, fetchFn: m.fn, ignoreUnconfigured: true }), setInterval: () => 1, clearInterval: () => {} });
  const count = m.calls.length;
  c.set(at(eve, "11:00")); await reborn.tick();
  assert.equal(m.calls.length, count);
});
