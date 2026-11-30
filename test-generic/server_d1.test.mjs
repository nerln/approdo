// server/d1.mjs: the D1-compatible adapter over a SQLite file. Result shapes against the adapter of the tests, atomic batches,
// two processes on one file, persistence.
import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { openD1 } from "../server/d1.mjs";
import * as D from "../src/db.js";
import { ensureSchema } from "../src/migrate.js";
import { makeDB } from "./helpers.mjs";
import { scratch } from "./server_helpers.mjs";

const schema = readFileSync(new URL("../schema.sql", import.meta.url), "utf8");
const fileDb = (t, name = "d.sqlite") => { const db = openD1(join(scratch(t), "sub", name)); t.after(() => db.close()); return db; };

test("the file, its folder and the pragmas: created if missing, private, WAL, a busy timeout, foreign keys on", (t) => {
  const dir = scratch(t);
  const path = join(dir, "not", "yet", "there.sqlite");
  const db = openD1(path, { busyTimeoutMs: 1234 });
  t.after(() => db.close());
  assert.ok(existsSync(path));
  const pragma = (name) => Object.values(db.raw.prepare(`PRAGMA ${name}`).get())[0];
  assert.equal(pragma("journal_mode"), "wal");
  assert.equal(pragma("busy_timeout"), 1234);
  assert.equal(pragma("foreign_keys"), 1);
  if (process.platform !== "win32") {
    assert.equal(statSync(path).mode & 0o077, 0, "the database file is not readable by other accounts");
    assert.equal(statSync(join(dir, "not", "yet")).mode & 0o077, 0, "nor is the folder that was created for it");
  }
  assert.throws(() => openD1(path, { busyTimeoutMs: -1 }), /busyTimeoutMs/);
});

test("result shapes: first, all and run give what the application reads, the same as the adapter of the tests", async (t) => {
  const mine = fileDb(t), theirs = makeDB(false);
  for (const db of [mine, theirs]) {
    (db.raw ?? db).exec("CREATE TABLE kv (k TEXT PRIMARY KEY, v TEXT, n INTEGER)");
  }
  const same = async (label, fn) => {
    const a = await fn(mine), b = await fn(theirs);
    assert.deepEqual(a, b, label);
    return a;
  };
  await same("insert", async (db) => (await db.prepare("INSERT INTO kv (k, v, n) VALUES (?1, ?2, ?3)").bind("a", "x", 1).run()).meta.changes);
  await same("insert more", async (db) => { await db.prepare("INSERT INTO kv VALUES ('b', NULL, 2)").run(); return (await db.prepare("INSERT INTO kv (k) VALUES (?1)").bind("c").run()).meta.changes; });
  assert.equal(await same("update", async (db) => (await db.prepare("UPDATE kv SET n = n + 1 WHERE n IS NOT NULL").run()).meta.changes), 2);
  assert.equal(await same("update nothing", async (db) => (await db.prepare("UPDATE kv SET n = 0 WHERE k = ?1").bind("zzz").run()).meta.changes), 0);
  assert.equal(await same("upsert changes", async (db) => (await db.prepare("INSERT INTO kv (k, v) VALUES ('a', 'y') ON CONFLICT(k) DO UPDATE SET v = excluded.v WHERE kv.v < excluded.v").run()).meta.changes), 1);
  assert.equal(await same("upsert no change", async (db) => (await db.prepare("INSERT INTO kv (k, v) VALUES ('a', 'a') ON CONFLICT(k) DO UPDATE SET v = excluded.v WHERE kv.v < excluded.v").run()).meta.changes), 0);
  const row = await same("first", (db) => db.prepare("SELECT k, v, n FROM kv WHERE k = ?1").bind("a").first());
  assert.deepEqual(row, { k: "a", v: "y", n: 2 });
  assert.equal(Object.getPrototypeOf(row), Object.prototype, "a plain object, not a null-prototype row");
  assert.equal(await same("first, no row", (db) => db.prepare("SELECT * FROM kv WHERE k = 'none'").first()), null);
  assert.deepEqual(await same("all", async (db) => (await db.prepare("SELECT k FROM kv ORDER BY k").all()).results), [{ k: "a" }, { k: "b" }, { k: "c" }]);
  assert.deepEqual(await same("all, empty", async (db) => (await db.prepare("SELECT k FROM kv WHERE 0").all()).results), []);
  assert.equal(await same("count is a number", async (db) => (await db.prepare("SELECT count(*) AS n FROM kv").first()).n), 3);
  assert.equal(await same("no bind", async (db) => (await db.prepare("SELECT 1 AS one").first()).one), 1);
  // D1's own extras, which the application does not use but a user of the API may: first(column), success, results on a run
  assert.equal(await mine.prepare("SELECT v FROM kv WHERE k = 'a'").first("v"), "y");
  await assert.rejects(() => mine.prepare("SELECT v FROM kv WHERE k = 'a'").first("nope"), /no such column/);
  const r = await mine.prepare("INSERT INTO kv (k) VALUES ('d')").run();
  assert.equal(r.success, true);
  assert.equal(r.meta.last_row_id > 0, true);
  // the errors that migrate.js tells apart by their text
  await assert.rejects(() => mine.prepare("SELECT * FROM missing_table").all(), /no such table/i);
  await assert.rejects(() => mine.prepare("ALTER TABLE kv ADD COLUMN n INTEGER").run(), /duplicate column name/i);
});

test("the application's own database layer gives the same results on the file as on the adapter of the tests", async (t) => {
  const mine = fileDb(t), theirs = makeDB(false);
  const script = async (db) => {
    await ensureSchema(db);
    await D.setSetting(db, "a", "1");
    await D.setSetting(db, "a", "2");
    await D.openDay(db, "2026-11-18", ["10:00", "11:30"]);
    await D.openDay(db, "2026-11-19", ["10:00"]);
    const days = await D.openDays(db, "2026-11-01", "2026-11-30");
    const claim1 = await D.claimDaily(db, "k", "2026-11-18T10:00:00.000Z", "2026-11-17T10:00:00.000Z", "2026-11-19T10:00:00.000Z");
    const claim2 = await D.claimDaily(db, "k", "2026-11-18T10:05:00.000Z", "2026-11-17T10:05:00.000Z", "2026-11-19T10:05:00.000Z");
    const purged = await D.purgeOldBookings(db, "2026-12-31");
    return { a: await D.getSetting(db, "a"), version: await D.getSetting(db, "schema_version"), days, claim1, claim2, purged, none: await D.getSetting(db, "missing") };
  };
  const a = await script(mine), b = await script(theirs);
  assert.deepEqual(a, b);
  assert.equal(a.claim1, true);
  assert.equal(a.claim2, false);
  assert.equal(a.version, "3");
});

test("batch is atomic: a failing statement in the middle rolls back the ones before it, and nothing after it runs", async (t) => {
  const db = fileDb(t);
  db.raw.exec("CREATE TABLE kv (k TEXT PRIMARY KEY, v TEXT NOT NULL)");
  const ins = (k, v) => db.prepare("INSERT INTO kv (k, v) VALUES (?1, ?2)").bind(k, v);
  await assert.rejects(() => db.batch([ins("a", "1"), ins("b", null), ins("c", "3")]), /NOT NULL/i);
  assert.equal(db.raw.prepare("SELECT count(*) AS n FROM kv").get().n, 0, "nothing was written");
  await assert.rejects(() => db.batch([ins("a", "1"), ins("a", "2")]), /UNIQUE/i);
  assert.equal(db.raw.prepare("SELECT count(*) AS n FROM kv").get().n, 0);
  // the connection is usable afterwards and a good batch commits, with one result per statement in order
  const out = await db.batch([ins("a", "1"), ins("b", "2"), db.prepare("DELETE FROM kv WHERE k = ?1").bind("a"), db.prepare("SELECT k FROM kv")]);
  assert.deepEqual(out.slice(0, 3).map((r) => r.meta.changes), [1, 1, 1]);
  assert.deepEqual(out[3].results, [{ k: "b" }]);
  assert.deepEqual(await db.batch([]), []);
  assert.equal(db.raw.isTransaction, false, "no transaction is left open");
});

test("batch rolls back table and index creation too, and compiles lazily (a table and an index on it in one batch)", async (t) => {
  const db = fileDb(t);
  await db.batch([db.prepare("CREATE TABLE one (x INTEGER)"), db.prepare("CREATE INDEX ix_one ON one(x)"), db.prepare("INSERT INTO one VALUES (1)")]);
  assert.equal(db.raw.prepare("SELECT count(*) AS n FROM one").get().n, 1);
  await assert.rejects(() => db.batch([db.prepare("CREATE TABLE two (x INTEGER)"), db.prepare("INSERT INTO two VALUES (1)"), db.prepare("INSERT INTO no_such_table VALUES (1)")]), /no such table/);
  assert.equal(db.raw.prepare("SELECT count(*) AS n FROM sqlite_master WHERE name = 'two'").get().n, 0, "the table created in the failed batch is gone");
  await assert.rejects(() => db.batch(["INSERT INTO one VALUES (2)"]), /prepare\(\)/, "a batch takes statements of this database only");
  await assert.rejects(() => db.batch({}), /array/);
});

test("the application's batches are atomic on the file: purgeOldBookings counts and deletes together or not at all", async (t) => {
  const db = fileDb(t);
  await ensureSchema(db);
  const book = (id, date, status) => db.prepare("INSERT INTO bookings (id, token, study, date, time, name, email, email_key, status, created_at) VALUES (?1, ?2, 'study1', ?3, '10:00', 'N', ?4, ?4, ?5, 'now')").bind(id, `t-${id}`, date, `${id}@example.org`, status).run();
  await book("a", "2026-01-05", "attended");
  await book("b", "2026-01-06", "noshow");
  // make the second statement of the batch fail: the delete of bookings cannot run if the table is not writable
  db.raw.exec("CREATE TRIGGER no_delete BEFORE DELETE ON bookings BEGIN SELECT RAISE(ABORT, 'purge blocked'); END");
  await assert.rejects(() => D.purgeOldBookings(db, "2026-12-31"), /purge blocked/);
  assert.equal(db.raw.prepare("SELECT count(*) AS n FROM tallies").get().n, 0, "the counts were rolled back with the failed delete");
  db.raw.exec("DROP TRIGGER no_delete");
  assert.equal(await D.purgeOldBookings(db, "2026-12-31"), 2);
  assert.equal(db.raw.prepare("SELECT sum(n) AS n FROM tallies").get().n, 2);
});

test("requests do not interleave inside a batch: concurrent batches each commit whole", async (t) => {
  const db = fileDb(t);
  db.raw.exec("CREATE TABLE kv (k TEXT, v INTEGER)");
  const one = (i) => db.batch([1, 2, 3].map((n) => db.prepare("INSERT INTO kv VALUES (?1, ?2)").bind(`g${i}`, n)));
  await Promise.all(Array.from({ length: 20 }, (_, i) => one(i)));
  const groups = db.raw.prepare("SELECT k, count(*) AS n FROM kv GROUP BY k").all();
  assert.equal(groups.length, 20);
  assert.ok(groups.every((g) => g.n === 3));
  // and the rows of one group are next to each other: no other batch got in between
  const order = db.raw.prepare("SELECT k FROM kv ORDER BY rowid").all().map((r) => r.k);
  for (let i = 0; i < order.length; i += 3) assert.ok(order[i] === order[i + 1] && order[i] === order[i + 2]);
});

// A second process that holds the write lock for a while: the only honest way to test the busy timeout, because the first
// connection blocks its own event loop while it waits.
function holder(path, ms) {
  const code = `
    import { DatabaseSync } from "node:sqlite";
    const db = new DatabaseSync(process.argv[1]);
    db.exec("PRAGMA busy_timeout = 5000; BEGIN IMMEDIATE; INSERT INTO kv VALUES ('held', 1)");
    process.stdout.write("locked\\n");
    setTimeout(() => { db.exec("COMMIT"); db.close(); process.stdout.write("released\\n"); }, ${ms});`;
  const child = spawn(process.execPath, ["--no-warnings", "--input-type=module", "-e", code, path], { stdio: ["ignore", "pipe", "inherit"] });
  const ready = new Promise((resolve, reject) => {
    let out = "";
    child.stdout.on("data", (d) => { out += d; if (out.includes("locked")) resolve(); });
    child.on("exit", () => reject(new Error("the holder exited before it locked")));
  });
  const exited = new Promise((resolve) => child.on("exit", resolve));
  return { ready, exited, child };
}

test("two connections on one file: a short busy timeout fails while another process writes, a long one waits and succeeds", async (t) => {
  const dir = scratch(t);
  const path = join(dir, "two.sqlite");
  const a = openD1(path);
  t.after(() => a.close());
  a.raw.exec("CREATE TABLE kv (k TEXT, v INTEGER)");
  const quick = openD1(path, { busyTimeoutMs: 100 });
  const patient = openD1(path, { busyTimeoutMs: 10_000 });
  t.after(() => { quick.close(); patient.close(); });

  let h = holder(path, 1200);
  await h.ready;
  const t0 = Date.now();
  await assert.rejects(() => quick.prepare("INSERT INTO kv VALUES ('q', 1)").run(), /locked|busy/i);
  assert.ok(Date.now() - t0 >= 80, "it waited for its timeout before it gave up");
  // a read is not blocked by a writer in WAL mode
  assert.equal((await quick.prepare("SELECT count(*) AS n FROM kv").first()).n, 0);
  const t1 = Date.now();
  await patient.prepare("INSERT INTO kv VALUES ('p', 1)").run();
  assert.ok(Date.now() - t1 >= 300, "the long timeout waited for the other process to commit");
  await h.exited;

  // a batch waits the same way
  h = holder(path, 600);
  await h.ready;
  const out = await patient.batch([patient.prepare("INSERT INTO kv VALUES ('b1', 1)"), patient.prepare("INSERT INTO kv VALUES ('b2', 1)")]);
  assert.equal(out.length, 2);
  await h.exited;
  assert.deepEqual(a.raw.prepare("SELECT k FROM kv ORDER BY k").all().map((r) => r.k), ["b1", "b2", "held", "held", "p"]);
});

test("the data survives closing and reopening the file, and close() folds the WAL into the main file", async (t) => {
  const dir = scratch(t);
  const path = join(dir, "persist.sqlite");
  const first = openD1(path);
  await ensureSchema(first);
  await D.setSetting(first, "remember", "me");
  await D.openDay(first, "2026-11-18", ["10:00"]);
  first.close();
  first.close(); // twice is fine
  assert.ok(!existsSync(path + "-wal") || statSync(path + "-wal").size === 0, "the WAL was folded in");
  const second = openD1(path);
  t.after(() => second.close());
  assert.equal(await D.getSetting(second, "remember"), "me");
  assert.deepEqual(await D.openDays(second, "2026-11-01", "2026-11-30"), ["2026-11-18"]);
  assert.equal(await D.getSetting(second, "schema_version"), "3");
  assert.throws(() => first.raw.prepare("SELECT 1"), /closed|not open/i, "a closed database refuses work");
});
