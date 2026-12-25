// server/proxy.mjs and server/server.mjs: what the server hands to the application behind a reverse proxy, the limits,
// the log, the error answers, the health check and the shutdown.
import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import net from "node:net";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { acceptedHost, clientIp, normalizeIp } from "../server/proxy.mjs";
import { logPath, errorLine } from "../server/server.mjs";
import { loadConfig } from "../server/config.mjs";
import { C } from "../src/config.js";
import { scratch, configFor, start, get, raw, echoHandle, randomPort } from "./server_helpers.mjs";

const HOST = "approdo.example.org";
const seen = async (port, path, headers = {}, extra = {}) => {
  const r = await get(port, path, { headers: { host: HOST, ...headers }, ...extra });
  return { ...r, json: r.status === 200 ? JSON.parse(r.body.toString()) : null };
};

test("units: addresses are normalised, the visitor is the right-most address of a trusted proxy, hosts are matched exactly", () => {
  assert.equal(normalizeIp("::ffff:10.0.0.7"), "10.0.0.7");
  assert.equal(normalizeIp("[2001:DB8::1]"), "2001:db8::1");
  for (const bad of ["", "x", "1.2.3", "1.2.3.4:80", "1.2.3.4, 5.6.7.8", undefined, null]) assert.equal(normalizeIp(bad), null, String(bad));
  assert.equal(clientIp("::ffff:127.0.0.1", "6.6.6.6", 0), "127.0.0.1", "no trust: the socket, whatever the header says");
  assert.equal(clientIp("127.0.0.1", "6.6.6.6, 203.0.113.9", 1), "203.0.113.9", "one proxy: the last hop, not the first");
  assert.equal(clientIp("127.0.0.1", "6.6.6.6", 1), "6.6.6.6", "the proxy saw 6.6.6.6 and wrote it");
  assert.equal(clientIp("127.0.0.1", "9.9.9.9, 6.6.6.6, 203.0.113.9", 2), "6.6.6.6", "two proxies: the second from the right");
  assert.equal(clientIp("127.0.0.1", "203.0.113.9", 2), "127.0.0.1", "fewer entries than trusted proxies: not believed");
  assert.equal(clientIp("127.0.0.1", "not-an-address", 1), "127.0.0.1");
  assert.equal(clientIp("127.0.0.1", undefined, 1), "127.0.0.1");
  assert.equal(clientIp("127.0.0.1", "1.1.1.1,", 1), "1.1.1.1", "an empty trailing item is skipped");
  assert.equal(acceptedHost("Approdo.Example.ORG", [HOST]), HOST);
  assert.equal(acceptedHost("approdo.example.org:8443", [HOST]), null, "another port is another name");
  assert.equal(acceptedHost("approdo.example.org:443", ["approdo.example.org:443"]), "approdo.example.org:443");
  for (const bad of ["evil.example", "approdo.example.org.evil.example", "user@approdo.example.org", "approdo.example.org/x", "", undefined, "approdo.example.org evil"]) assert.equal(acceptedHost(bad, [HOST]), null, String(bad));
  assert.equal(acceptedHost("localhost:8080", []), "localhost:8080", "with no name configured only the loopback names pass");
  assert.equal(acceptedHost("127.0.0.1:1", []), "127.0.0.1:1");
  assert.equal(acceptedHost("[::1]:1", []), "[::1]:1");
  assert.equal(acceptedHost("approdo.example.org", []), null);
});

test("without TRUST_PROXY: every header that names a client or a hop is dropped, and the address is the socket's", async (t) => {
  const dir = scratch(t);
  const { port } = await start(t, configFor(dir, { PUBLIC_HOST: HOST }), { handle: echoHandle });
  const r = await seen(port, "/anything?x=1", {
    "cf-connecting-ip": "6.6.6.6", "CF-Ray": "abc", "cf-visitor": '{"scheme":"https"}', "x-forwarded-for": "7.7.7.7, 8.8.8.8", "x-forwarded-proto": "https",
    "x-forwarded-host": "evil.example", forwarded: "for=9.9.9.9;proto=https", "x-real-ip": "5.5.5.5", "true-client-ip": "4.4.4.4", "x-custom": "kept",
  });
  assert.equal(r.status, 200);
  assert.equal(r.json.headers["cf-connecting-ip"], "127.0.0.1");
  assert.equal(r.json.url, `http://${HOST}/anything?x=1`, "https is not believed without a trusted proxy");
  for (const h of ["cf-ray", "cf-visitor", "x-forwarded-for", "x-forwarded-proto", "x-forwarded-host", "forwarded", "x-real-ip", "true-client-ip"]) assert.equal(r.json.headers[h], undefined, `${h} is gone`);
  assert.equal(r.json.headers["x-custom"], "kept", "other headers pass");
  assert.equal(r.json.headers.host, HOST);
});

test("with TRUST_PROXY=1: the right-most hop is the visitor, X-Forwarded-Proto gives https, and a client-sent cf-connecting-ip never wins", async (t) => {
  const dir = scratch(t);
  const { port } = await start(t, configFor(dir, { PUBLIC_HOST: HOST, TRUST_PROXY: "1" }), { handle: echoHandle });
  const r = await seen(port, "/p", { "cf-connecting-ip": "6.6.6.6", "x-forwarded-for": "1.1.1.1, 203.0.113.9", "x-forwarded-proto": "https" });
  assert.equal(r.json.headers["cf-connecting-ip"], "203.0.113.9", "not the left-most address, which the client chose");
  assert.equal(r.json.url, `https://${HOST}/p`);
  assert.equal(r.json.headers["x-forwarded-for"], undefined, "the application never sees the forwarding headers");
  const two = await seen(port, "/p", { "x-forwarded-for": "1.1.1.1", "x-forwarded-proto": "http" });
  assert.equal(two.json.url, `http://${HOST}/p`);
  assert.equal(two.json.headers["cf-connecting-ip"], "1.1.1.1");
  const chain = await seen(port, "/p", { "x-forwarded-proto": "http,https" });
  assert.equal(chain.json.url, `https://${HOST}/p`, "the last value is the nearest proxy's");
  const none = await seen(port, "/p", { "cf-connecting-ip": "6.6.6.6" });
  assert.equal(none.json.headers["cf-connecting-ip"], "127.0.0.1", "no X-Forwarded-For: the socket, never the client's header");
  const junk = await seen(port, "/p", { "x-forwarded-for": "1.1.1.1, <script>" });
  assert.equal(junk.json.headers["cf-connecting-ip"], "127.0.0.1");
  // a header sent twice reaches Node joined, and the last hop is still the right-most
  const twice = await raw(port, `GET /p HTTP/1.1\r\nHost: ${HOST}\r\nX-Forwarded-For: 6.6.6.6\r\nX-Forwarded-For: 203.0.113.50\r\nConnection: close\r\n\r\n`);
  assert.match(twice.text, /"cf-connecting-ip":"203\.0\.113\.50"/);
});

test("with TRUST_PROXY=2 the second address from the right is the visitor", async (t) => {
  const { port } = await start(t, configFor(scratch(t), { PUBLIC_HOST: HOST, TRUST_PROXY: "2" }), { handle: echoHandle });
  const r = await seen(port, "/p", { "x-forwarded-for": "9.9.9.9, 6.6.6.6, 10.0.0.1" });
  assert.equal(r.json.headers["cf-connecting-ip"], "6.6.6.6");
});

test("a forged Host is refused with 421 and never reaches the application; the allowed names come from PUBLIC_HOST, BASE_URL and baseUrl", async (t) => {
  let calls = 0;
  const counting = async (...a) => { calls++; return echoHandle(...a); };
  const { port, app } = await start(t, configFor(scratch(t), { PUBLIC_HOST: `${HOST}, second.example.org`, BASE_URL: "https://third.example.org:8443/study" }), { handle: counting });
  for (const h of [HOST, "second.example.org", "THIRD.example.org:8443"]) assert.equal((await get(port, "/", { headers: { host: h } })).status, 200, h);
  const before = calls;
  for (const h of ["evil.example", `${HOST}.evil.example`, "third.example.org", "x@approdo.example.org", "localhost"]) {
    const r = await get(port, "/", { headers: { host: h } });
    assert.equal(r.status, 421, h);
    assert.ok(!r.body.toString().includes("evil"), "the refusal does not echo the name");
  }
  assert.equal(calls, before);
  assert.deepEqual(app.allowedHosts.slice(0, 3), [HOST, "second.example.org", "third.example.org:8443"]);
  const noHost = await raw(port, "GET / HTTP/1.0\r\n\r\n");
  assert.match(noHost.text, /^HTTP\/1\.[01] 421/);
  // with no name configured at all only the loopback names are accepted, so a proxy gets a clear 421 until PUBLIC_HOST is set
  const bare = await start(t, configFor(scratch(t)), { handle: echoHandle });
  // (a site.config.js that sets baseUrl, as some test variants do, always allows the host of that address and then not the loopback ones)
  const own = C.baseUrl ? new URL(C.baseUrl).host : "";
  assert.equal((await get(bare.port, "/", { headers: { host: own || `127.0.0.1:${bare.port}` } })).status, 200);
  assert.equal((await get(bare.port, "/", { headers: { host: HOST } })).status, 421);
});

test("other request shapes: absolute-form and asterisk targets, unknown methods", async (t) => {
  const { port } = await start(t, configFor(scratch(t), { PUBLIC_HOST: HOST }), { handle: echoHandle });
  assert.match((await raw(port, `GET http://evil.example/ HTTP/1.1\r\nHost: ${HOST}\r\nConnection: close\r\n\r\n`)).text, /^HTTP\/1\.1 400/);
  assert.match((await raw(port, `GET * HTTP/1.1\r\nHost: ${HOST}\r\nConnection: close\r\n\r\n`)).text, /^HTTP\/1\.1 400/);
  for (const m of ["PUT", "DELETE", "PATCH", "OPTIONS", "TRACE"]) assert.equal((await get(port, "/", { method: m, headers: { host: HOST } })).status, 405, m);
  const r = await seen(port, "//double/slash?q=%41");
  assert.equal(r.json.url, `http://${HOST}//double/slash?q=%41`, "the path and the query reach the application as sent");
  const post = await seen(port, "/reservar", { "content-type": "application/x-www-form-urlencoded" }, { method: "POST", body: "a=1&b=2" });
  assert.equal(post.json.body, "a=1&b=2");
  assert.equal(post.json.headers["content-length"], "7");
});

test("limits: a body over MAX_BODY_BYTES is refused with 413, announced or not, and the next request on a new connection works", async (t) => {
  let calls = 0;
  const { port } = await start(t, configFor(scratch(t), { PUBLIC_HOST: HOST, MAX_BODY_BYTES: "2048" }), { handle: async (...a) => { calls++; return echoHandle(...a); } });
  const big = "x".repeat(5000);
  const announced = await get(port, "/reservar", { method: "POST", headers: { host: HOST, "content-type": "text/plain" }, body: big });
  assert.equal(announced.status, 413);
  const chunked = await raw(port, `POST /reservar HTTP/1.1\r\nHost: ${HOST}\r\nTransfer-Encoding: chunked\r\nConnection: close\r\n\r\n${(3000).toString(16)}\r\n${"y".repeat(3000)}\r\n0\r\n\r\n`);
  assert.match(chunked.text, /^HTTP\/1\.1 413/);
  assert.match((await raw(port, `POST /reservar HTTP/1.1\r\nHost: ${HOST}\r\nContent-Length: abc\r\nConnection: close\r\n\r\n`)).text, /^HTTP\/1\.1 400/);
  assert.equal(calls, 0, "the application never saw an oversized body");
  const fine = await get(port, "/reservar", { method: "POST", headers: { host: HOST }, body: "z".repeat(2048) });
  assert.equal(fine.status, 200);
  assert.equal(calls, 1);
});

test("limits: a slow request is cut off (headers that never end, a body that never arrives)", async (t) => {
  const { port } = await start(t, configFor(scratch(t), { PUBLIC_HOST: HOST, HEADERS_TIMEOUT_MS: "300", REQUEST_TIMEOUT_MS: "600" }), { handle: echoHandle });
  const t0 = Date.now();
  const slowHeaders = await raw(port, `GET / HTTP/1.1\r\nHost: ${HOST}\r\nX-Slow: `, { waitMs: 8000 });
  assert.equal(slowHeaders.closed, true, "the connection was closed by the server");
  assert.ok(Date.now() - t0 < 6000, "and long before the test gave up waiting");
  const t1 = Date.now();
  const slowBody = await raw(port, `POST /reservar HTTP/1.1\r\nHost: ${HOST}\r\nContent-Length: 100\r\n\r\nabc`, { waitMs: 8000 });
  assert.equal(slowBody.closed, true);
  assert.ok(Date.now() - t1 < 6000);
  assert.ok(!slowBody.text.includes("200 OK"), "nothing was handed to the application for a half-sent body");
});

test("errors: an application that throws gets a plain 500 with no details, and the log has no body, query, token or address", async (t) => {
  const boom = async (request) => { await request.text(); throw new Error("database exploded for ada@example.org"); };
  const { port, lines } = await start(t, configFor(scratch(t), { PUBLIC_HOST: HOST }), { handle: boom });
  const r = await get(port, "/c/SECRETTOKEN0123456789abcdef?code=123456&email=ada%40example.org", { method: "POST", headers: { host: HOST }, body: "name=Ada+Lovelace&email=ada%40example.org" });
  assert.equal(r.status, 500);
  assert.equal(r.body.toString().trim(), "Internal Server Error");
  assert.equal(r.headers["content-type"], "text/plain; charset=utf-8");
  await get(port, "/reservar?x=secretquery", { headers: { host: HOST } });
  await get(port, "/ics/ANOTHERSECRETTOKEN00000000", { headers: { host: HOST } });
  const log = lines.join("\n");
  assert.match(log, /POST \/c\/:token 500 \d+ms/);
  assert.match(log, /GET \/reservar 500 \d+ms/);
  assert.match(log, /GET \/ics\/:token 500/);
  assert.match(log, /error handling POST \/c\/:token: Error: database exploded for \[address\]/);
  for (const secret of ["SECRETTOKEN", "ANOTHERSECRET", "123456", "secretquery", "Lovelace", "ada@", "ada%40", "127.0.0.1"]) assert.ok(!log.includes(secret), `the log does not contain ${secret}`);
  assert.equal(logPath("/a\u0000b\n?x"), "/a?b?");
  assert.equal(logPath("/c/" + "t".repeat(40) + "/more"), "/c/:token/more");
  assert.equal(logPath("/" + "a".repeat(500)).length, 120);
  assert.equal(errorLine(new TypeError("x@y.org broke")), "TypeError: [address] broke");
});

test("a request that the application answers with a body of any size, cookies and a HEAD are written correctly", async (t) => {
  const handle = async (request) => {
    const h = new Headers({ "content-type": "text/plain" });
    h.append("set-cookie", "a=1; Path=/; HttpOnly");
    h.append("set-cookie", "b=2; Path=/");
    return new Response(request.method === "HEAD" ? null : "hello", { status: 200, headers: h });
  };
  const { port } = await start(t, configFor(scratch(t), { PUBLIC_HOST: HOST }), { handle });
  const r = await get(port, "/", { headers: { host: HOST } });
  assert.deepEqual(r.headers["set-cookie"], ["a=1; Path=/; HttpOnly", "b=2; Path=/"], "two cookies stay two headers");
  assert.equal(r.body.toString(), "hello");
  assert.equal(r.headers["content-length"], "5");
  const head = await get(port, "/", { method: "HEAD", headers: { host: HOST } });
  assert.equal(head.status, 200);
  assert.equal(head.body.length, 0);
});

test("/healthz answers without a Host name and without the application, and says 503 when the database is gone", async (t) => {
  const { port, app } = await start(t, configFor(scratch(t), { PUBLIC_HOST: HOST }), { handle: async () => { throw new Error("must not be called"); } });
  const ok = await get(port, "/healthz", { headers: { host: "anything.example" } });
  assert.equal(ok.status, 200);
  assert.equal(ok.body.toString(), "ok\n");
  app.db.close();
  assert.equal((await get(port, "/healthz", { headers: { host: HOST } })).status, 503);
});

test("shutdown (in process): the request in progress finishes, new connections are refused, the database is closed", async (t) => {
  let release;
  const gate = new Promise((r) => { release = r; });
  let arrived;
  const here = new Promise((r) => { arrived = r; }); // the request is in the server: a fixed wait is not enough on a busy computer
  const slow = async () => { arrived(); await gate; return new Response("finished", { headers: { "content-type": "text/plain" } }); };
  const { port, app, lines } = await start(t, configFor(scratch(t), { PUBLIC_HOST: HOST, SHUTDOWN_GRACE_MS: "5000" }), { handle: slow });
  const inflight = get(port, "/slow", { headers: { host: HOST } });
  await here;
  const stopping = app.shutdown("test");
  await new Promise((r) => setTimeout(r, 100));
  await assert.rejects(() => get(port, "/", { headers: { host: HOST } }), /ECONNREFUSED|ECONNRESET/, "no new connection while stopping");
  assert.equal(app.db.closed, false, "the database stays open while a request is in progress");
  release();
  const res = await inflight;
  assert.equal(res.status, 200);
  assert.equal(res.body.toString(), "finished");
  assert.equal(res.headers.connection, "close", "the connection is not kept alive");
  await stopping;
  assert.equal(app.db.closed, true);
  assert.ok(lines.some((l) => /stopped$/.test(l)));
  await app.shutdown("again"); // twice is fine
});

test("shutdown: a request that outlives the grace time is cut, and idle keep-alive connections do not hold it up", async (t) => {
  let arrived;
  const here = new Promise((r) => { arrived = r; });
  const never = () => { arrived(); return new Promise(() => {}); };
  const { port, app } = await start(t, configFor(scratch(t), { PUBLIC_HOST: HOST, SHUTDOWN_GRACE_MS: "300" }), { handle: never });
  const stuck = get(port, "/stuck", { headers: { host: HOST } }).catch((e) => e.code);
  const idle = net.connect(port, "127.0.0.1");
  await new Promise((r) => idle.once("connect", r));
  await here;
  const t0 = Date.now();
  await app.shutdown("test");
  assert.ok(Date.now() - t0 < 3000);
  assert.equal(await stuck, "ECONNRESET", "the request that never finished was cut when the grace time was over");
  idle.destroy();
});

test("shutdown (real process): SIGTERM lets a half-sent request finish, then exits 0 with the database closed", { skip: process.platform === "win32" }, async (t) => {
  const dir = scratch(t);
  let port, child, out = "";
  for (let i = 0; i < 40 && !child; i++) {
    port = randomPort();
    const c = spawn(process.execPath, ["--no-warnings", join(import.meta.dirname, "..", "server", "server.mjs")], {
      cwd: dir, env: { PATH: process.env.PATH, HOST: "127.0.0.1", PORT: String(port), DB_PATH: join(dir, "data", "p.sqlite"), PUBLIC_HOST: HOST, REMINDER_INTERVAL_MINUTES: "0", SHUTDOWN_GRACE_MS: "5000" },
      stdio: ["ignore", "pipe", "pipe"],
    });
    let log = "";
    c.stdout.on("data", (d) => { log += d; });
    c.stderr.on("data", (d) => { log += d; });
    const state = await new Promise((resolve) => {
      const iv = setInterval(() => { if (/listening on/.test(log)) { clearInterval(iv); resolve("up"); } }, 25);
      c.once("exit", () => { clearInterval(iv); resolve(/EADDRINUSE|cannot listen/.test(log) ? "busy" : "dead"); });
    });
    if (state === "up") { child = c; c.stdout.on("data", (d) => { out += d; }); out = log; } else if (state === "dead") throw new Error(`the server did not start: ${log}`);
  }
  assert.ok(child, "a free port was found");
  t.after(() => { try { child.kill("SIGKILL"); } catch { /* gone */ } });
  const exit = new Promise((resolve) => child.once("exit", (code, signal) => resolve({ code, signal })));
  // a POST whose body is sent in two halves; SIGTERM arrives in between
  const sock = net.connect(port, "127.0.0.1");
  let answer = "";
  sock.on("data", (d) => { answer += d.toString("latin1"); });
  await new Promise((r) => sock.once("connect", r));
  sock.write(`POST /reservar HTTP/1.1\r\nHost: ${HOST}\r\nContent-Type: application/x-www-form-urlencoded\r\nContent-Length: 10\r\nConnection: close\r\n\r\nabcde`);
  await new Promise((r) => setTimeout(r, 200));
  child.kill("SIGTERM");
  await new Promise((r) => setTimeout(r, 300));
  sock.write("fghij");
  const result = await Promise.race([exit, new Promise((r) => setTimeout(() => r("timeout"), 15000))]);
  assert.notEqual(result, "timeout", "the process exited");
  assert.deepEqual(result, { code: 0, signal: null });
  assert.match(answer, /^HTTP\/1\.1 \d{3}/, "the request in progress was answered before the process left");
  assert.match(out, /SIGTERM: stopping/);
  assert.ok(existsSync(join(dir, "data", "p.sqlite")));
  assert.ok(!existsSync(join(dir, "data", "p.sqlite-wal")), "the database was closed cleanly: no WAL file is left");
  // and the server really is gone
  await assert.rejects(() => get(port, "/healthz"), /ECONNREFUSED/);
});

test("start-up: a bad value is a clear message and exit 2; a missing admin password is one clear line and the server starts anyway", async (t) => {
  const dir = scratch(t);
  const run = (vars) => new Promise((resolve) => {
    const c = spawn(process.execPath, ["--no-warnings", join(import.meta.dirname, "..", "server", "server.mjs")], { cwd: dir, env: { PATH: process.env.PATH, ...vars }, stdio: ["ignore", "pipe", "pipe"] });
    let log = "";
    let asked = false; // the signal goes out a moment after the line, so the handlers are surely installed (else the process dies by the signal, code null)
    c.stdout.on("data", (d) => { log += d; if (!asked && /listening on/.test(log)) { asked = true; setTimeout(() => c.kill("SIGTERM"), 300); } });
    c.stderr.on("data", (d) => { log += d; });
    c.on("exit", (code) => resolve({ code, log }));
  });
  const bad = await run({ PORT: "eighty", DB_PATH: join(dir, "a.sqlite") });
  assert.equal(bad.code, 2);
  assert.match(bad.log, /configuration error: PORT must be a whole number/);
  assert.ok(!existsSync(join(dir, "a.sqlite")), "nothing was created");
  const noPw = await run({ PORT: String(randomPort()), DB_PATH: join(dir, "b.sqlite"), PUBLIC_HOST: HOST, ADMIN_PASSWORD: "change-me-use-16-or-more-characters" });
  assert.equal(noPw.code, 0);
  assert.match(noPw.log, /ADMIN_PASSWORD is not set .*admin panel stays closed/);
  assert.ok(!noPw.log.includes("change-me-use-16"), "the value is never printed");
  const hidden = await run({ PORT: String(randomPort()), DB_PATH: join(dir, "c.sqlite"), PUBLIC_HOST: HOST, ADMIN_PASSWORD: "a-very-long-secret-password-123", MAIL_RELAY_KEY: "k".repeat(40) });
  assert.ok(!hidden.log.includes("a-very-long-secret") && !hidden.log.includes("kkkkkkkk"), "no secret reaches the log");
  const loaded = loadConfig({ DB_PATH: "x" });
  assert.equal(loaded.host, "127.0.0.1", "listens on the loopback address by default");
});
