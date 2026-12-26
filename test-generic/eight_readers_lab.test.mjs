// Defects found by eight readers of the code (25 December 2026): the parts that only this version has, and the own server.
import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import * as D from "../src/db.js";
import worker from "../src/index.js";
import { ADMIN_TEXT_SETS } from "../src/admin_texts.js";
import { addDays, nowLocal } from "../src/slots.js";
import { buildMessage, SmtpError } from "../server/smtp.mjs";
import { loadConfig, ConfigError } from "../server/config.mjs";
import { pruneBackups } from "../server/backup.mjs";
import { createReminderTimer } from "../server/reminders.mjs";
import { C, DAY, NOW, RELAY, at, setup, relay, book, rows, adminSession, adminDo, adminGet, code } from "./helpers.mjs";

const T0 = C.defaultTimes[0], T1 = C.defaultTimes[C.defaultTimes.length - 1];
const AFTER = at(DAY, T0, 5);
const old = (DB, id, date) => DB.raw.prepare("INSERT INTO bookings (id,token,study,date,time,name,email,email_key,status,created_at,reminded,lang) VALUES (?,?,'study1',?,?,'Old',?,?,'attended',?,0,'en')").run(id, id.repeat(15), date, T0, `${id}@example.org`, `${id}@example.org`, NOW.toISOString());
const ids = (DB) => rows(DB).map((b) => b.id).sort();

test("3: on Cloudflare the nightly round deletes expired data without any visit", async () => {
  const { DB, env } = await setup({});
  const today = nowLocal(new Date()).date;
  old(DB, "o1", addDays(today, -40)); old(DB, "o2", addDays(today, -20));
  await worker.scheduled({}, env);
  assert.deepEqual(ids(DB), ["o2"]);
});

test("3: the own server does the same once a day, with no mail service", async () => {
  const { DB, env } = await setup({});
  old(DB, "o1", addDays(DAY, -40)); old(DB, "o2", addDays(DAY, -20));
  const timer = createReminderTimer({ handle: async () => new Response("{}"), env, now: () => at(DAY, "09:00").getTime(), hour: 10, log: () => {}, origin: "https://study.example.org" });
  await timer.tick();
  assert.deepEqual(ids(DB), ["o2"]);
});

test("4: old copies are deleted only when asked, and only the program's own", () => {
  const dir = mkdtempSync(join(tmpdir(), "approdo-prune-"));
  try {
    const now = Date.UTC(2026, 11, 25, 12), names = ["approdo-20261101-120000.sqlite", "approdo-20261126-130000.sqlite", "approdo-20261224-120000.sqlite", "mine-20260101-120000.sqlite"];
    for (const n of names) writeFileSync(join(dir, n), "");
    assert.equal(pruneBackups(dir, 0, now), 0);
    assert.equal(readdirSync(dir).length, 4);
    assert.equal(pruneBackups(dir, 30, now), 1);
    assert.deepEqual(readdirSync(dir).sort(), names.slice(1).sort());
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("20: the backup says which database it copied and how many bookings it holds", () => {
  const dir = mkdtempSync(join(tmpdir(), "approdo-backup-"));
  try {
    const file = join(dir, "real.sqlite"), db = new DatabaseSync(file);
    db.exec("CREATE TABLE bookings (id TEXT); INSERT INTO bookings VALUES ('a'), ('b')"); db.close();
    const root = fileURLToPath(new URL("..", import.meta.url));
    const r = spawnSync(process.execPath, ["server/backup.mjs", join(dir, "out")], { cwd: root, env: { PATH: process.env.PATH, DB_PATH: file, ADMIN_PASSWORD: "invented-long-password", BASE_URL: "https://study.example.org" }, encoding: "utf8" });
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /real\.sqlite \(2 bookings\)/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("30: with SMTP, replies go to the address of the lab, and a broken one is refused", () => {
  const m = { from: "a@b.example", to: "c@d.example", subject: "s", text: "t" };
  const raw = (x) => String(x && x.data ? x.data : x);
  assert.equal((raw(buildMessage({ ...m, replyTo: "lab@b.example" })).match(/^Reply-To: lab@b\.example\r?$/gm) || []).length, 1);
  assert.doesNotMatch(raw(buildMessage(m)), /Reply-To/);
  assert.throws(() => buildMessage({ ...m, replyTo: "lab@b.example\r\nBcc: x@y.example" }), SmtpError);
  assert.throws(() => loadConfig({ ADMIN_PASSWORD: "invented-long-password", BASE_URL: "https://study.example.org", SMTP_HOST: "smtp.example.org", SMTP_FROM: "a@b.example", SMTP_REPLY_TO: "nope" }), ConfigError);
});

test("17, 19: moving a booking starts with no slot chosen, and can close the old one", async () => {
  for (const close of [false, true]) {
    const { DB, env } = await setup({});
    await book(env, {});
    const [b] = rows(DB), s = await adminSession(env), was = `${DAY}T${T0}`;
    const page = await adminGet(env, s, `?s=agenda&day=${DAY}&mv=${b.id}`);
    const select = /<select id="move-to"[\s\S]*?<\/select>/.exec(page)[0];
    assert.match(select, /^<select[^>]*required><option value="" selected disabled>/);
    assert.equal((select.match(/ selected/g) || []).length, 1);
    assert.equal(code(await adminDo(env, s, `move:${b.id}`, { move_from: was })), "move-taken");
    assert.equal(code(await adminDo(env, s, `move:${b.id}`, { move_from: was, move_to: `${DAY}T${T1}`, ...(close ? { [`close_${b.id}`]: "1" } : {}) })), "move-plain");
    assert.equal(rows(DB)[0].time, T1);
    assert.equal(!!(await D.isSlotOpen(DB, DAY, T0)), !close);
  }
});

test("31: 'Attended' asks first when it sends the questionnaire at once, and a code of a no-show says to throw it away", async () => {
  const { DB, env } = await setup(RELAY);
  await D.seedConfigStudies(DB);
  const { dataOf } = await import("../src/studies.js");
  const st = (await D.getRegistry(DB)).studies.find((x) => x.id === "study1");
  await D.updateStudy(DB, "study1", dataOf(st, { quest: { url: "https://q.example.org/#code={code}", when: "attended", shape: "A123" } }), NOW.toISOString(), st.raw);
  await D.setSetting(DB, "confirm_mode", "instant");
  await book(env, {}, { fetchFn: relay().fn });
  const [b] = rows(DB), s = await adminSession(env, AFTER), page = () => adminGet(env, s, `?s=agenda&day=${DAY}`, AFTER);
  const asks = new RegExp(`<div class="confirm-box"><p>[^\\n]{10,200}</p><button name="do" value="attended:${b.id}"`);
  assert.match(await page(), asks);
  await adminDo(env, s, `noshow:${b.id}`, {}, AFTER, relay().fn);
  const gone = await page();
  assert.match(gone, asks);
  assert.ok(ADMIN_TEXT_SETS && Object.values(ADMIN_TEXT_SETS).some((A) => gone.includes(A.day.codeDiscard)));
  await adminDo(env, s, `attended:${b.id}`, {}, AFTER, relay().fn);
  assert.doesNotMatch(await page(), asks, "it went out: the plain button is back");
});
