// A D1-compatible database over node:sqlite on one file. The application (src/db.js, src/migrate.js) only knows the D1 API:
// prepare(sql).bind(...).first() / all() / run(), and db.batch([...]). This adapter gives it exactly that, on a plain SQLite file.
//
// Two differences from the adapter of the tests (test-generic/helpers.mjs, an in-memory database) matter on a real server:
//   - batch() is atomic, like D1's: all the statements run in one transaction, and a failing one rolls back every earlier one.
//   - the file is opened in WAL mode with a busy timeout, so that a backup or a second process can read and write next to the server.
//
// node:sqlite is synchronous. Every method below does its work before it returns its promise, so two requests that are in the
// middle of an await can never interleave inside one batch: the transaction starts and ends in the same turn of the event loop.
import { DatabaseSync } from "node:sqlite";
import { chmodSync, existsSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";

export const DEFAULT_DB_PATH = "./data/approdo.sqlite";
export const DEFAULT_BUSY_TIMEOUT_MS = 5000;

// What batch() needs from a statement: a synchronous way to run it. A Symbol, so that nothing outside this file can fake it.
const EXEC = Symbol("approdo.exec");
// A statement that gives rows back is read with all(); every other one is run, so that meta.changes is real.
const RETURNS_ROWS = /^\s*(?:select|with|pragma|values|explain)\b|\breturning\b/i;

const meta = (changes = 0, lastRowId = 0) => ({ changes, last_row_id: lastRowId });
const plain = (row) => ({ ...row }); // node:sqlite rows have a null prototype; the application and the tests expect plain objects

// Opens (and creates, with its directory) the database file. `path` may be ":memory:" for tests.
// The pragmas are set one by one, busy_timeout first, because switching to WAL can already meet another process.
export function openD1(path = DEFAULT_DB_PATH, { busyTimeoutMs = DEFAULT_BUSY_TIMEOUT_MS } = {}) {
  if (!Number.isInteger(busyTimeoutMs) || busyTimeoutMs < 0) throw new TypeError("busyTimeoutMs must be a whole number of milliseconds");
  const memory = path === ":memory:";
  const file = memory ? path : resolve(path);
  if (!memory) {
    // The data directory holds names and e-mail addresses: only the account that runs the server may enter it.
    const dir = dirname(file);
    const fresh = !existsSync(dir);
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    if (fresh) { try { chmodSync(dir, 0o700); } catch { /* a read-only parent; the open below reports the real problem */ } }
  }
  // Born private: an empty file with mode 600 first, so the database never exists with the permissions of the umask, not even for a
  // moment (SQLite gives the -wal and -shm files the mode of the main file).
  if (!memory && !existsSync(file)) writeFileSync(file, "", { mode: 0o600 });
  const raw = new DatabaseSync(file);
  try {
    raw.exec(`PRAGMA busy_timeout = ${busyTimeoutMs}`);
    raw.exec("PRAGMA journal_mode = WAL");
    raw.exec("PRAGMA foreign_keys = ON");
    if (!memory) { try { chmodSync(file, 0o600); } catch { /* not ours to change */ } }
  } catch (e) {
    try { raw.close(); } catch { /* already closed */ }
    throw e;
  }

  // The work of one statement, in the three shapes the API has. They are synchronous; the public methods wrap them in promises.
  const runSync = (st, args) => { const r = st.run(...args); return { success: true, results: [], meta: meta(Number(r.changes), Number(r.lastInsertRowid)) }; };
  const allSync = (st, args) => ({ success: true, results: st.all(...args).map(plain), meta: meta() });
  const firstSync = (st, args, column) => {
    const row = st.get(...args);
    if (!row) return null;
    if (column === undefined) return plain(row);
    if (!(column in row)) throw new Error(`D1_ERROR: no such column: ${column}`);
    return row[column];
  };

  function prepare(sql) {
    // Compiled on first use, not here: a batch may create a table and then an index on it, and the second statement could not
    // be compiled before the first has run.
    let compiled;
    const st = () => (compiled ??= raw.prepare(sql));
    const bound = (args) => ({
      async run() { return runSync(st(), args); },
      async all() { return allSync(st(), args); },
      async first(column) { return firstSync(st(), args, column); },
      [EXEC]: () => (RETURNS_ROWS.test(sql) ? allSync(st(), args) : runSync(st(), args)),
    });
    return { sql, bind: (...args) => bound(args), ...bound([]) };
  }

  let closed = false;
  return {
    raw, // the DatabaseSync itself: for the tests and the tools of this folder, never for the application
    path: file,
    prepare,
    // All or nothing. The statements come from prepare() of this same database; they run in order inside one transaction and
    // the results come back in the same order, like D1's.
    async batch(statements) {
      if (!Array.isArray(statements)) throw new TypeError("batch() takes an array of prepared statements");
      for (const s of statements) {
        if (!s || typeof s[EXEC] !== "function") throw new TypeError("batch() takes statements made by prepare() of this database");
      }
      if (statements.length === 0) return [];
      raw.exec("BEGIN IMMEDIATE");
      try {
        const out = statements.map((s) => s[EXEC]());
        raw.exec("COMMIT");
        return out;
      } catch (e) {
        try { raw.exec("ROLLBACK"); } catch { /* the transaction is already gone (for example after a failed COMMIT) */ }
        throw e;
      }
    },
    // Folds the WAL back into the main file and closes. Safe to call twice.
    close() {
      if (closed) return;
      closed = true;
      try { raw.exec("PRAGMA wal_checkpoint(TRUNCATE)"); } catch { /* another process is reading: the checkpoint happens later */ }
      raw.close();
    },
    get closed() { return closed; },
  };
}
