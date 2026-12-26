// A consistent copy of the database, safe while the server runs: node server/backup.mjs [folder]
// It uses VACUUM INTO, which reads a snapshot of the file (the server keeps writing) and writes a new, compact SQLite file.
// The copy goes to <folder>/approdo-YYYYMMDD-HHMMSS.sqlite (UTC), folder = BACKUP_DIR or ./backups. It never overwrites a file,
// and it checks the copy before it says it is done. The copy holds names and e-mail addresses: it is private to the account (0600).
// Same variables as the server: DB_PATH, ENV_FILE. Prints only the file name and its size.
import { chmodSync, existsSync, mkdirSync, readdirSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { DatabaseSync } from "node:sqlite";
import { loadConfig, ConfigError } from "./config.mjs";

export const stamp = (d = new Date()) => d.toISOString().replace(/[-:]/g, "").replace(/\.\d+Z$/, "").replace("T", "-");

// Copies `source` to `target` (a new file). Throws if the source is missing, the target exists, or the copy does not check out.
export function backupTo(source, target, { busyTimeoutMs = 5000 } = {}) {
  const from = resolve(source), to = resolve(target);
  if (!existsSync(from)) throw new Error(`there is no database at ${from}`);
  if (existsSync(to)) throw new Error(`${to} already exists: a backup never overwrites a file`);
  mkdirSync(dirname(to), { recursive: true, mode: 0o700 });
  // VACUUM INTO accepts an empty file: the copy is private from its first byte. "wx" fails if the name was taken in the meantime,
  // and then the file that is there is not ours to remove (this line is outside the try on purpose).
  writeFileSync(to, "", { mode: 0o600, flag: "wx" });
  const db = new DatabaseSync(from);
  try {
    db.exec(`PRAGMA busy_timeout = ${Number(busyTimeoutMs) | 0}`);
    db.prepare("VACUUM INTO ?").run(to);
  } catch (e) {
    try { unlinkSync(to); } catch { /* nothing was written */ }
    throw e;
  } finally {
    db.close();
  }
  try { chmodSync(to, 0o600); } catch { /* not ours to change */ }
  // The check opens the copy as a file of its own: if it is not a database, or its pages do not add up, the backup is not one.
  const copy = new DatabaseSync(to);
  try {
    const verdict = copy.prepare("PRAGMA integrity_check").get();
    if (!verdict || verdict.integrity_check !== "ok") throw new Error("the copy failed the integrity check");
  } catch (e) {
    copy.close();
    try { unlinkSync(to); } catch { /* already gone */ }
    throw e;
  }
  copy.close();
  return { file: to, bytes: statSync(to).size };
}

// Deletes only our own copies older than `days`, by the date in their name. 0 keeps everything.
export function pruneBackups(folder, days, nowMs = Date.now()) {
  if (!(days > 0)) return 0;
  const limit = stamp(new Date(nowMs - days * 86400_000));
  let n = 0;
  for (const name of readdirSync(folder)) {
    const m = /^approdo-(\d{8}-\d{6})\.sqlite$/.exec(name);
    if (m && m[1] < limit) { unlinkSync(join(folder, name)); n++; }
  }
  return n;
}

export function main(argv = process.argv.slice(2), env = process.env) {
  let config;
  try { config = loadConfig(env); } catch (e) {
    if (e instanceof ConfigError) { console.error(`configuration error: ${e.message}`); return 2; }
    throw e;
  }
  if (argv.length > 1 || (argv[0] || "").startsWith("-")) { console.error("usage: node server/backup.mjs [folder]"); return 2; }
  const folder = resolve(argv[0] || config.backupDir);
  try {
    const { file, bytes } = backupTo(config.dbPath, join(folder, `approdo-${stamp()}.sqlite`), { busyTimeoutMs: config.busyTimeoutMs });
    // Which database it was, and how much it holds: a copy of the wrong, empty file must be noticed today and not on the day it is needed.
    const copy = new DatabaseSync(file, { readOnly: true });
    let n;
    try { n = copy.prepare("SELECT COUNT(*) AS n FROM bookings").get().n; } finally { copy.close(); }
    console.log(`database copied: ${resolve(config.dbPath)} (${n} bookings)`);
    console.log(`backup written: ${file} (${bytes} bytes)`);
    const days = Number(env.BACKUP_KEEP_DAYS || 0);
    if (!Number.isInteger(days) || days < 0) throw new Error("BACKUP_KEEP_DAYS must be a whole number of days");
    const removed = pruneBackups(folder, days);
    if (removed) console.log(`old backups deleted: ${removed}`);
    return 0;
  } catch (e) {
    console.error(`backup failed: ${e.message}`);
    return 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) process.exit(main());
