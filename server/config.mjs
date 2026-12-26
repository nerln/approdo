// The configuration of the server: environment variables, read also from an optional file (ENV_FILE, or ./.env.server).
// Nothing here is ever logged except the NAMES of variables: the values are passwords and keys.
// A real environment variable wins over the same name in the file, so a container or a systemd unit can override the file.
import { existsSync, readFileSync, statSync } from "node:fs";
import { resolve } from "node:path";
import { isPlaceholder, SETTING_NAMES } from "../src/env.js";
import { randomBytes } from "node:crypto";
import { DEFAULT_DB_PATH, DEFAULT_BUSY_TIMEOUT_MS } from "./d1.mjs";
import { SMTP_RELAY_URL, isAddress, parseFrom } from "./smtp.mjs";

// The settings the application itself reads (src/env.js). They are handed to it as its env; nothing else from the environment is.
export const APP_VARIABLES = [...SETTING_NAMES];
// The settings of the server.
export const SERVER_VARIABLES = [
  "HOST", "PORT", "DB_PATH", "PUBLIC_HOST", "TRUST_PROXY", "MAX_BODY_BYTES", "HEADERS_TIMEOUT_MS", "REQUEST_TIMEOUT_MS",
  "SHUTDOWN_GRACE_MS", "BUSY_TIMEOUT_MS", "REMINDER_HOUR", "REMINDER_INTERVAL_MINUTES", "USAGE_COUNT", "BACKUP_DIR",
  "SMTP_HOST", "SMTP_PORT", "SMTP_SECURE", "SMTP_USER", "SMTP_PASS", "SMTP_FROM", "SMTP_REPLY_TO", "SMTP_ALLOW_PLAIN",
];
// ENV_FILE only means something in the real environment (it says where the file is), so it is not a name the file may carry.
export const KNOWN_VARIABLES = [...APP_VARIABLES, ...SERVER_VARIABLES];

export class ConfigError extends Error {}

// KEY=value lines. A line that starts with # is a comment, a blank line is skipped, "export " in front is allowed, and a value
// wrapped in matching quotes loses them. The value is taken literally: no escapes, no variables, and # inside a value is part
// of it (a password may contain one). Returns { values, problems }: problems are line numbers and reasons, never line text.
export function parseEnvFile(text) {
  const values = {};
  const problems = [];
  const lines = String(text).replace(/^﻿/, "").split(/\r?\n/);
  lines.forEach((raw, i) => {
    const line = raw.trim();
    if (!line || line.startsWith("#")) return;
    const m = /^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=(.*)$/.exec(line);
    if (!m) { problems.push(`line ${i + 1} is not KEY=value`); return; }
    let v = m[2].trim();
    if (v.length >= 2 && (v[0] === '"' || v[0] === "'") && v[v.length - 1] === v[0]) v = v.slice(1, -1);
    values[m[1]] = v;
  });
  return { values, problems };
}

// The variables of the file, or {} when there is none. A file named by ENV_FILE must exist; the default one may be missing.
function readEnvFile(env, cwd) {
  const named = env.ENV_FILE;
  const path = resolve(cwd, named ? named : ".env.server");
  if (!existsSync(path)) {
    if (named) throw new ConfigError(`ENV_FILE points to a file that does not exist: ${path}`);
    // Started from another folder is the usual reason: say where the file was looked for.
    return { path: null, values: {}, warnings: env.ADMIN_PASSWORD ? [] : [`no settings file at ${path}: start the server from the folder that holds .env.server, or name the file with ENV_FILE`] };
  }
  const warnings = [];
  try {
    // A file with secrets that other accounts of the machine can read is the usual mistake: say so, once, without any content.
    if (process.platform !== "win32" && (statSync(path).mode & 0o077) !== 0) warnings.push(`${path} can be read by other accounts of this machine: run chmod 600 on it`);
  } catch { /* the read below reports a real problem */ }
  let text;
  try { text = readFileSync(path, "utf8"); } catch (e) { throw new ConfigError(`cannot read ${path}: ${e.code || "error"}`); }
  const { values, problems } = parseEnvFile(text);
  for (const p of problems) warnings.push(`${path}: ${p}`);
  for (const k of Object.keys(values)) {
    if (!KNOWN_VARIABLES.includes(k)) { warnings.push(`${path}: unknown variable ${k} (ignored)`); delete values[k]; }
  }
  return { path, values, warnings };
}

function whole(name, text, fallback, min, max) {
  if (text === undefined) return fallback;
  if (!/^\d+$/.test(text)) throw new ConfigError(`${name} must be a whole number (got a different kind of value)`);
  const n = Number(text);
  if (n < min || n > max) throw new ConfigError(`${name} must be between ${min} and ${max}`);
  return n;
}

// How many proxies sit in front of the server (0 = none: nobody's headers are believed).
function hops(text) {
  if (text === undefined) return 0;
  const t = text.trim().toLowerCase();
  if (["", "0", "false", "no", "off"].includes(t)) return 0;
  if (["true", "yes", "on"].includes(t)) return 1;
  if (/^\d+$/.test(t) && Number(t) >= 1 && Number(t) <= 10) return Number(t);
  throw new ConfigError("TRUST_PROXY must be 0, 1 (a proxy on this machine) or the number of proxies in front of the server");
}

function flag(name, text, fallback) {
  if (text === undefined) return fallback;
  const t = text.trim().toLowerCase();
  if (["1", "true", "yes", "on"].includes(t)) return true;
  if (["0", "false", "no", "off", ""].includes(t)) return false;
  throw new ConfigError(`${name} must be 1 or 0`);
}

// The SMTP settings, or null when SMTP_HOST is not set. SMTP_SECURE=1 means TLS from the first byte (port 465); otherwise the
// connection starts in the clear and is upgraded with STARTTLS when the server offers it (port 587). SMTP_PASS is a secret.
function smtpSettings(m) {
  if (m.SMTP_HOST === undefined) return null;
  const host = m.SMTP_HOST.trim();
  if (!/^[A-Za-z0-9.:\[\]-]+$/.test(host)) throw new ConfigError("SMTP_HOST must be a host name or an address, nothing else");
  const secure = flag("SMTP_SECURE", m.SMTP_SECURE, false);
  const fromText = m.SMTP_FROM ?? (isAddress(m.SMTP_USER ?? "") ? m.SMTP_USER : undefined);
  if (fromText === undefined) throw new ConfigError("SMTP_FROM is required when SMTP_HOST is set (for example Study <studies@lab.example.org>)");
  try { parseFrom(fromText); } catch { throw new ConfigError("SMTP_FROM must be an address (a@b.c) or a name and an address (Name <a@b.c>)"); }
  if (m.SMTP_REPLY_TO !== undefined && !isAddress(m.SMTP_REPLY_TO)) throw new ConfigError("SMTP_REPLY_TO must be one plain address (a@b.c)");
  if (m.SMTP_PASS !== undefined && m.SMTP_USER === undefined) throw new ConfigError("SMTP_PASS is set but SMTP_USER is not");
  return { host, port: whole("SMTP_PORT", m.SMTP_PORT, secure ? 465 : 587, 1, 65535), secure, user: m.SMTP_USER, pass: m.SMTP_PASS, from: fromText, replyTo: m.SMTP_REPLY_TO, allowPlain: flag("SMTP_ALLOW_PLAIN", m.SMTP_ALLOW_PLAIN, false) };
}

// A host as it appears in a Host header: lower case, port kept when it is not the default one. null when it is not a bare host.
export function normalizeHost(text) {
  const t = String(text ?? "").trim().toLowerCase();
  if (!t || /[\s/\\?#@]/.test(t)) return null;
  try {
    const u = new URL(`http://${t}`);
    return u.host && u.username === "" && u.password === "" && u.pathname === "/" ? u.host : null;
  } catch {
    return null;
  }
}

function hostList(text) {
  if (text === undefined) return [];
  const out = [];
  for (const part of text.split(",").map((s) => s.trim()).filter(Boolean)) {
    const h = normalizeHost(part);
    if (!h) throw new ConfigError("PUBLIC_HOST must be one or more host names (for example study.lab.example), separated by commas, with no scheme and no path");
    if (!out.includes(h)) out.push(h);
  }
  return out;
}

// Builds the configuration from `env` (normally process.env). A value that is still a placeholder (src/env.js) counts as not set,
// for the server's own variables as well, so server/env.example can be copied as it is. Throws ConfigError on a bad value.
export function loadConfig(env = process.env, { cwd = process.cwd() } = {}) {
  const file = readEnvFile(env, cwd);
  const merged = {};
  for (const k of KNOWN_VARIABLES) {
    const v = env[k] !== undefined ? env[k] : file.values[k];
    if (v === undefined) continue;
    // NOLINK_DOMAINS is the one setting where the empty string is a real value (src/env.js).
    if (isPlaceholder(v) && !(k === "NOLINK_DOMAINS" && v === "")) continue;
    merged[k] = String(v);
  }
  const appEnv = {};
  for (const k of APP_VARIABLES) if (merged[k] !== undefined) appEnv[k] = merged[k];

  const smtp = smtpSettings(merged);
  const warnings = [...file.warnings];
  if (smtp) {
    // The application knows one way to send mail, the relay. With SMTP the relay is this process: it gets an address nobody can
    // reach and a key made on the spot (the daily reminders are signed with it), and the relay settings, if any, are ignored.
    if (appEnv.MAIL_RELAY_URL || appEnv.MAIL_RELAY_KEY) warnings.push("MAIL_RELAY_URL and MAIL_RELAY_KEY are ignored because SMTP_HOST is set");
    appEnv.MAIL_RELAY_URL = SMTP_RELAY_URL;
    appEnv.MAIL_RELAY_KEY = randomBytes(32).toString("hex");
  }

  const config = {
    smtp,
    host: merged.HOST ?? "127.0.0.1",
    port: whole("PORT", merged.PORT, 8080, 0, 65535),
    dbPath: merged.DB_PATH ?? DEFAULT_DB_PATH,
    publicHosts: hostList(merged.PUBLIC_HOST),
    trustProxy: hops(merged.TRUST_PROXY),
    maxBodyBytes: whole("MAX_BODY_BYTES", merged.MAX_BODY_BYTES, 65536, 1024, 10_000_000),
    headersTimeoutMs: whole("HEADERS_TIMEOUT_MS", merged.HEADERS_TIMEOUT_MS, 10_000, 100, 600_000),
    requestTimeoutMs: whole("REQUEST_TIMEOUT_MS", merged.REQUEST_TIMEOUT_MS, 30_000, 100, 600_000),
    shutdownGraceMs: whole("SHUTDOWN_GRACE_MS", merged.SHUTDOWN_GRACE_MS, 10_000, 0, 600_000),
    busyTimeoutMs: whole("BUSY_TIMEOUT_MS", merged.BUSY_TIMEOUT_MS, DEFAULT_BUSY_TIMEOUT_MS, 0, 600_000),
    reminderHour: whole("REMINDER_HOUR", merged.REMINDER_HOUR, 10, 0, 23),
    reminderIntervalMinutes: whole("REMINDER_INTERVAL_MINUTES", merged.REMINDER_INTERVAL_MINUTES, 15, 0, 1440),
    usageCount: ["1", "true", "yes", "on"].includes(String(merged.USAGE_COUNT ?? "").toLowerCase()),
    backupDir: merged.BACKUP_DIR ?? "./backups",
    appEnv,
    envFile: file.path,
    warnings,
  };
  if (config.headersTimeoutMs > config.requestTimeoutMs) throw new ConfigError("HEADERS_TIMEOUT_MS cannot be longer than REQUEST_TIMEOUT_MS");
  if (!normalizeHost(config.host.includes(":") && !config.host.startsWith("[") ? `[${config.host}]` : config.host)) throw new ConfigError("HOST is not a valid address");
  return config;
}
