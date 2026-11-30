// Loads the SQL dump of a Cloudflare D1 database into a NEW SQLite file, for the move from Cloudflare to your own server:
//   wrangler d1 export <name> --remote --output dump.sql
//   node server/import-d1.mjs dump.sql [new-database-file]      (default: DB_PATH, then ./data/approdo.sqlite)
// It refuses to touch a file that exists. The database is built in a temporary file next to the target and moved into place only
// when everything loaded and every table has at least as many rows as the dump has INSERT statements for it. It prints table
// names and row counts, never a row: the dump holds names and e-mail addresses, and so does any error message that quotes a
// row, so SQL errors are reported without their text unless you ask for it with --show-errors.
import { chmodSync, existsSync, linkSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { basename, dirname, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { DatabaseSync } from "node:sqlite";
import { loadConfig, ConfigError } from "./config.mjs";

// Messages that name a table, a column or a rule and cannot quote a value.
const SAFE_ERROR = /^(?:no such (?:table|column)|table \S+ already exists|index \S+ already exists|UNIQUE constraint failed|NOT NULL constraint failed|FOREIGN KEY constraint failed|CHECK constraint failed)/;

// The tables a dump inserts into, with how many INSERT statements each has. wrangler writes one row per statement.
export function insertCounts(sql) {
  const counts = new Map();
  for (const m of sql.matchAll(/^\s*INSERT\s+(?:OR\s+\w+\s+)?INTO\s+(?:"([^"]+)"|`([^`]+)`|\[([^\]]+)\]|([A-Za-z_][A-Za-z0-9_]*))/gim)) {
    const table = m[1] || m[2] || m[3] || m[4];
    counts.set(table, (counts.get(table) || 0) + 1);
  }
  return counts;
}

// Returns { tables: [[name, rows]], schemaVersion }. Throws an Error whose message is safe to print.
export function importDump(dumpFile, target, { showErrors = false } = {}) {
  const dump = resolve(dumpFile), out = resolve(target);
  if (!existsSync(dump)) throw new Error(`the dump ${dump} does not exist`);
  if (existsSync(out)) throw new Error(`${out} already exists: the import only creates a new database, it never overwrites one`);
  const sql = readFileSync(dump, "utf8");
  if (!/CREATE\s+TABLE/i.test(sql)) throw new Error("this does not look like a D1 export: it has no CREATE TABLE");
  mkdirSync(dirname(out), { recursive: true, mode: 0o700 });
  const temp = resolve(dirname(out), `.${basename(out)}.importing-${process.pid}`);
  const cleanup = () => { for (const s of ["", "-wal", "-shm", "-journal"]) { try { unlinkSync(temp + s); } catch { /* not there */ } } };
  cleanup();
  writeFileSync(temp, "", { mode: 0o600 }); // private from the first byte, whatever the umask
  const db = new DatabaseSync(temp);
  let result;
  try {
    // While loading, no protection against a crash and no foreign key check: the file is thrown away unless all of it loads.
    db.exec("PRAGMA journal_mode = OFF; PRAGMA synchronous = OFF; PRAGMA foreign_keys = OFF");
    try {
      db.exec(sql);
    } catch (e) {
      const text = String((e && e.message) || e);
      throw new Error(showErrors || SAFE_ERROR.test(text) ? `the dump did not load: ${text}` : "the dump did not load (the SQL error is not shown because it can quote a row; run again with --show-errors to see it)");
    }
    const expected = insertCounts(sql);
    const names = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all().map((r) => r.name);
    const tables = [];
    for (const name of names) {
      const rows = Number(db.prepare(`SELECT count(*) AS n FROM "${name.replace(/"/g, '""')}"`).get().n);
      const want = expected.get(name) || 0;
      if (rows < want) throw new Error(`table ${name}: the dump has ${want} INSERT statements but only ${rows} rows are there`);
      tables.push([name, rows]);
    }
    for (const name of expected.keys()) if (!names.includes(name)) throw new Error(`the dump inserts into ${name}, which it never creates`);
    const broken = db.prepare("PRAGMA foreign_key_check").all().length;
    if (broken > 0) throw new Error(`${broken} row(s) point at a row that does not exist (foreign key check)`);
    let schemaVersion = null;
    if (names.includes("settings")) {
      const r = db.prepare("SELECT value FROM settings WHERE key = 'schema_version'").get();
      schemaVersion = r ? String(r.value) : null;
    }
    db.exec("PRAGMA journal_mode = WAL");
    result = { tables, schemaVersion };
  } catch (e) {
    try { db.close(); } catch { /* already closed */ }
    cleanup();
    throw e;
  }
  db.close();
  try { chmodSync(temp, 0o600); } catch { /* not ours to change */ }
  // A hard link fails when the name is taken, so a file that appeared while the import ran is never replaced.
  try {
    linkSync(temp, out);
    unlinkSync(temp);
  } catch (e) {
    if (e && e.code === "EEXIST") { cleanup(); throw new Error(`${out} appeared while the import ran: nothing was changed`); }
    if (existsSync(out)) { cleanup(); throw new Error(`${out} appeared while the import ran: nothing was changed`); }
    renameSync(temp, out); // a file system without hard links
  }
  for (const s of ["-wal", "-shm"]) { try { unlinkSync(temp + s); } catch { /* none */ } }
  return result;
}

export function main(argv = process.argv.slice(2), env = process.env) {
  const showErrors = argv.includes("--show-errors");
  const args = argv.filter((a) => a !== "--show-errors");
  if (args.length < 1 || args.length > 2 || args.some((a) => a.startsWith("-"))) {
    console.error("usage: node server/import-d1.mjs dump.sql [new-database-file] [--show-errors]");
    return 2;
  }
  let config;
  try { config = loadConfig(env); } catch (e) {
    if (e instanceof ConfigError) { console.error(`configuration error: ${e.message}`); return 2; }
    throw e;
  }
  const target = resolve(args[1] || config.dbPath);
  try {
    const { tables, schemaVersion } = importDump(args[0], target, { showErrors });
    console.log(`imported into ${target}`);
    for (const [name, rows] of tables) console.log(`  ${name}: ${rows} row${rows === 1 ? "" : "s"}`);
    if (schemaVersion) console.log(`schema version ${schemaVersion}: a newer one is applied by the server itself at the first request`);
    return 0;
  } catch (e) {
    console.error(`import failed: ${e.message}`);
    return 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) process.exit(main());
