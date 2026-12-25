// What a newcomer who followed only the README ran into (December 2026): each of these was a dead end or a wrong sentence.
import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import * as D from "../src/db.js";
import { T } from "../src/i18n.js";
import { loadConfig } from "../server/config.mjs";
import { C, LANGS, DAY, RELAY, setup, relay, call, req, text, book, rows, adminSession, adminDo, adminGet, code, loopbackFetch } from "./helpers.mjs";

const root = fileURLToPath(new URL("..", import.meta.url));
const manageForm = async (env, l) => /name="t" value="([^"]*)"/.exec(await text(await call(env, req(`/gestionar?lang=${l}`))))[1];

test("cancelling with the e-mails off offers no message that would be lost, and leaves the message already written", async () => {
  const { DB, env } = await setup();
  await book(env, { email: "ada@example.org", name: "Ada" }, { lang: LANGS[0] });
  const [b] = rows(DB), s = await adminSession(env);
  assert.ok(!(await adminGet(env, s, `?s=agenda&day=${DAY}`)).includes(`name="note_${b.id}"`), "no box for a message that nobody would send");
  const r = await adminDo(env, s, `cancel:${b.id}`, { s: "agenda", day: DAY });
  assert.equal(code(r), "cancel-off");
  const h = await text(await call(env, req(r.headers.get("location"), { cookie: s.cookie })));
  assert.match(h, /<details class="cancelled" open>/);
  const link = /href="(mailto:ada@example\.org\?subject=[^"]*&amp;body=[^"]*)"/.exec(h);
  assert.ok(link, "a link with the whole message");
  const body = decodeURIComponent(link[1].split("body=")[1]);
  assert.ok(body.includes("Ada") && body.includes(C.defaultTimes[0]) && body.includes(C.orgBy[LANGS[0]].signature));
});

test("a person whose booking was cancelled is told so by the manage page, with the right code only", async () => {
  const { DB, env } = await setup();
  await book(env, { email: "ada@example.org" });
  const [b] = rows(DB), k = await D.bookingCode(DB, b);
  await D.setStatus(DB, b.id, "cancelled", ["confirmed"]);
  for (const l of LANGS) {
    const post = async (c) => call(env, req(`/gestionar?lang=${l}`, { method: "POST", fields: { email: "ada@example.org", code: c, t: await manageForm(env, l) } }));
    const right = await post(k), wrong = await post(k === "123456" ? "654321" : "123456");
    assert.equal(right.status, 410);
    assert.ok((await text(right)).includes(T[l].manageCancelled));
    assert.equal(wrong.status, 400);
    assert.ok(!(await text(wrong)).includes(T[l].manageCancelled), "a wrong code learns nothing");
  }
  // with a newer booking under the same address the old code is just a wrong code: the answer must not sound as if the new one were lost
  await book(env, { email: "ada@example.org" });
  const r = await call(env, req(`/gestionar?lang=${LANGS[0]}`, { method: "POST", fields: { email: "ada@example.org", code: k, t: await manageForm(env, LANGS[0]) } }));
  assert.equal(r.status, 400);
});

test("with the e-mails off, typing the code shown on the page does not count as a confirmed e-mail address", async () => {
  const { DB, env } = await setup();
  await book(env, { email: "ada@example.org" });
  const [b] = rows(DB), l = LANGS[0];
  const r = await call(env, req(`/gestionar?lang=${l}`, { method: "POST", fields: { email: b.email, code: await D.bookingCode(DB, b), t: await manageForm(env, l) } }));
  assert.equal(r.status, 200);
  assert.ok(!(await text(r)).includes(T[l].verifiedDone));
  assert.equal(rows(DB)[0].verified_at, null);
});

test("the self-hosted site names neither Cloudflare nor Google in the built-in privacy text; the other one still does", async () => {
  const { env } = await setup(RELAY);
  for (const l of LANGS) {
    if (!T[l].privacySelfHosted.every(([a]) => T[l].privacy.includes(a))) continue; // the lab wrote its own text
    const page = async (e) => text(await call(e, req(`/privacidad?lang=${l}`)));
    const cloud = await page(env), own = await page({ ...env, SELF_HOSTED: true });
    for (const [a, b] of T[l].privacySelfHosted) { assert.ok(cloud.includes(a) && !cloud.includes(b)); assert.ok(own.includes(b) && !own.includes(a)); }
  }
  for (const l of LANGS) if (T[l].privacy.includes(T[l].privacyTurnstile)) {
    const own = async (e) => text(await call({ ...env, SELF_HOSTED: true, ...e }, req(`/privacidad?lang=${l}`)));
    assert.ok(!(await own({})).includes("Cloudflare"), `${l}: no bot check, no Cloudflare`);
    assert.ok((await own({ TURNSTILE_SITEKEY: "k", TURNSTILE_SECRET: "s" })).includes("Cloudflare Turnstile"));
  }
  assert.match(readFileSync(new URL("../server/server.mjs", import.meta.url), "utf8"), /SELF_HOSTED: true/);
});

test("the built-in privacy text decides nothing about the study data that only the lab can decide", () => {
  for (const l of ["es", "en", "it"]) assert.ok(!/cinco años|five years|cinque anni/.test(T[l].privacy) || C.texts?.[l]?.privacy, l);
});

test("a server started from the wrong folder says where it looked for its settings", () => {
  const w = loadConfig({}, { cwd: root }).warnings.join("\n");
  assert.ok(w.includes(".env.server") && w.includes(root.replace(/\/$/, "")), w);
});

test("preview.mjs --demo shows a working day: sessions done, one to mark, others to come, and takes a booking", async () => {
  const port = 20000 + Math.floor(Math.random() * 20000);
  const child = spawn(process.execPath, ["--no-warnings", "scripts/preview.mjs", String(port), "--demo"], { cwd: root, stdio: ["ignore", "pipe", "pipe"] });
  try {
    let out = "";
    await new Promise((ok, no) => { child.stderr.on("data", (d) => { out += d; }); child.stdout.on("data", (d) => { out += d; if (/runs from there/.test(out)) ok(); }); child.on("exit", () => no(new Error(out))); });
    const pw = /Admin password:\s+(\S+)/.exec(out)[1], base = `http://localhost:${port}`;
    const form = await (await loopbackFetch(`${base}/admin`)).text();
    const cookie = (await loopbackFetch(`${base}/admin/login`, { method: "POST", redirect: "manual", body: new URLSearchParams({ password: pw, t: /name="t" value="([^"]*)"/.exec(form)[1] }) })).headers.get("set-cookie").split(";")[0];
    const h = await (await loopbackFetch(`${base}/admin`, { headers: { cookie } })).text();
    assert.ok(h.includes("ada@example.org"));
    if (C.defaultTimes.length > 2) assert.ok(/value="attended:[^"]*" class="on"/.test(h) && /value="attended:[^"]*" class="plain"/.test(h), "one attended, one to mark");
    const page = await (await loopbackFetch(`${base}/`)).text();
    assert.match(page, /name="slot"/, "the booking form is there even with the example configuration");
  } finally { child.kill(); }
});

test("preview.mjs on a port that is taken says so in one line, with the command for another port", async () => {
  const { createServer } = await import("node:net");
  const taken = createServer(); await new Promise((r) => taken.listen(0, "127.0.0.1", r));
  const { port } = taken.address();
  const child = spawn(process.execPath, ["scripts/preview.mjs", String(port), "--demo"], { cwd: root, stdio: ["ignore", "ignore", "pipe"] });
  let err = ""; child.stderr.on("data", (d) => { err += d; });
  const status = await new Promise((r) => child.on("close", r));
  taken.close();
  assert.equal(status, 1);
  assert.ok(err.includes(`preview.mjs ${port + 1} --demo`) && !/\n\s+at /.test(err), err);
});
