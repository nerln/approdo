// The reminders of tomorrow's bookings, run by the server itself.
//
// On Cloudflare the Apps Script of the mail relay calls /cron/remind once a day, signed with the relay key. Here the server makes
// the same call to the same code (handle() in src/app.js), but without a network: it builds the signed Request and hands it
// straight to handle(). The application checks the signature, the clock and the relay exactly as it does for the Apps Script.
//
// The application sends "tomorrow's reminders" whenever it is called, so calling it every 15 minutes would remind people at
// midnight, and a booking made in the evening for the next day would get its reminder minutes after its confirmation.
// The Apps Script calls once a day, at a fixed hour. The timer keeps that rhythm: it wakes up every few minutes, but it calls
// the application only when the local time of the lab has reached REMINDER_HOUR and today's run has not succeeded yet.
// Claims in the database (src/db.js claimReminder) make a repeated call harmless in any case.
import { createHmac } from "node:crypto";
import { cleanEnv } from "../src/env.js";
import { relayOn } from "../src/mail.js";
import { nowLocal } from "../src/slots.js";
import * as D from "../src/db.js";
import { ensureSchema } from "../src/migrate.js";

const MAX_TRIES_PER_DAY = 4; // a day on which the relay keeps failing is retried a few times, not every tick until midnight

// options:
//   handle      the application's handle(request, env, ctx)
//   env         the env of the application (with DB)
//   makeCtx     (now: Date) => ctx for handle(): waitUntil and fetchFn of the server, plus the clock
//   origin      the scheme and host the internal request carries; links in e-mails use it only when neither BASE_URL nor baseUrl is set
//   hour        local hour of the lab after which the daily run is due
//   intervalMs  how often the timer wakes up
//   now         () => milliseconds; replaced by a fake clock in the tests
//   log         (line) => void
//   setInterval, clearInterval   replaced in the tests
export function createReminderTimer(options) {
  const {
    handle, env, makeCtx, origin = "http://localhost", hour = 10, intervalMs = 15 * 60_000,
    now = () => Date.now(), log = () => {}, setInterval: setTimer = setInterval, clearInterval: clearTimer = clearInterval,
    clean = async (db, ms, today) => { await ensureSchema(db); await D.cleanup(db, ms, today); },
  } = options;

  let timer = null;
  let running = null; // the promise of the run in progress: a second wake-up while it is pending does nothing
  let doneDate = null; // the local date whose run succeeded
  let tries = { date: null, n: 0 };
  let loadedFromDb = false;
  let relayNoticeGiven = false;

  async function loadLastRun() {
    loadedFromDb = true;
    try {
      const last = JSON.parse((await D.getSetting(env.DB, "cron_result")) || "null");
      // A run of the same application made by anyone (an Apps Script that is still installed) counts, when nothing failed in it.
      if (last && last.failed === 0 && typeof last.at === "string" && Number.isFinite(Date.parse(last.at))) doneDate = nowLocal(new Date(last.at)).date;
    } catch { /* a new database has no tables yet: the first request creates them, and there is no earlier run to learn from */ }
  }

  async function run(date) {
    const t = now();
    const body = JSON.stringify({ ts: t });
    const sig = createHmac("sha256", env.MAIL_RELAY_KEY).update(body).digest("hex");
    const request = new Request(`${origin}/cron/remind?sig=${sig}`, { method: "POST", headers: { "content-type": "application/json", "cf-connecting-ip": "127.0.0.1" }, body });
    const response = await handle(request, env, makeCtx(new Date(t)));
    let result = null;
    try { result = await response.json(); } catch { /* not JSON: reported below as a status */ }
    if (response.status === 200 && result && result.ok) {
      if (result.failed === 0) doneDate = date;
      if (result.sent > 0 || result.failed > 0) log(`reminders: ${result.sent} sent, ${result.failed} failed`);
    } else {
      log(`reminders: the application answered ${response.status}${result && result.error ? ` (${String(result.error).slice(0, 40)})` : ""}`);
    }
  }

  let cleanedDate = null;
  // Once a day, mail or no mail: expired data goes even when nobody opens the site. A failure here does not stop the reminders.
  async function cleanOnce() {
    const at = new Date(now()), today = nowLocal(at).date;
    if (cleanedDate === today) return;
    await clean(env.DB, at.getTime(), today);
    cleanedDate = today;
  }
  async function tickInner() {
    await cleanOnce().catch((e) => log(`cleanup: failed (${e && e.name ? e.name : "Error"})`));
    if (!relayOn(cleanEnv(env))) {
      if (!relayNoticeGiven) { relayNoticeGiven = true; log("reminders: off, because no mail relay is configured"); }
      return;
    }
    if (!loadedFromDb) await loadLastRun();
    const local = nowLocal(new Date(now()));
    if (Number(local.time.slice(0, 2)) < hour) return; // too early today
    if (doneDate === local.date) return; // already done today
    if (tries.date !== local.date) tries = { date: local.date, n: 0 };
    if (tries.n >= MAX_TRIES_PER_DAY) return;
    tries.n++;
    await run(local.date);
  }

  // One wake-up. Never throws: a failure is logged without its details beyond the error name and a short message.
  function tick() {
    if (running) return running;
    running = tickInner()
      .catch((e) => log(`reminders: failed (${e && e.name ? e.name : "Error"})`))
      .finally(() => { running = null; });
    return running;
  }

  return {
    tick,
    start({ immediately = true } = {}) {
      if (timer) return;
      timer = setTimer(tick, intervalMs);
      if (timer && typeof timer.unref === "function") timer.unref(); // the timer alone never keeps the process alive
      if (immediately) tick();
    },
    // Stops the timer and resolves when a run in progress has ended.
    async stop() {
      if (timer) { clearTimer(timer); timer = null; }
      if (running) await running;
    },
    get running() { return running !== null; },
  };
}
