// Helpers of the tests of server/ (the self-hosted server). Not a test file itself: the runner only picks up *.test.mjs.
// Nothing here leaves this computer: servers listen on 127.0.0.1 in the range 18000-18999 and the clients below only reach them.
import http from "node:http";
import net from "node:net";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadConfig } from "../server/config.mjs";
import { createApp } from "../server/server.mjs";

// A scratch folder that disappears when the test ends.
export function scratch(t) {
  const dir = mkdtempSync(join(tmpdir(), "approdo-server-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

// A configuration as the server would build it from these variables, with the database inside `dir`.
export function configFor(dir, vars = {}) {
  return loadConfig({ DB_PATH: join(dir, "data", "approdo.sqlite"), PORT: "0", REMINDER_INTERVAL_MINUTES: "0", ...vars }, { cwd: dir });
}

export const randomPort = () => 18000 + Math.floor(Math.random() * 1000);

// Starts an app on a free port of 18000-18999 (another test file may hold the one that was drawn: draw again).
export async function start(t, config, deps = {}) {
  const lines = [];
  const app = createApp(config, { log: (l) => lines.push(l), ...deps });
  let port;
  for (let i = 0; i < 60 && !port; i++) {
    const p = randomPort();
    try { await app.listen(p, "127.0.0.1"); port = p; } catch (e) { if (e.code !== "EADDRINUSE") throw e; }
  }
  if (!port) throw new Error("no free port in 18000-18999");
  t.after(async () => { await app.shutdown("test over"); });
  return { app, port, lines };
}

// One request, as a client that sets whatever headers it likes (Host included). Returns { status, headers, body }.
export function get(port, path, { method = "GET", headers = {}, body } = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: "127.0.0.1", port, path, method, headers, agent: false }, (res) => {
      const chunks = [];
      res.on("data", (c) => chunks.push(c));
      res.on("end", () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) }));
    });
    req.on("error", reject);
    req.end(body);
  });
}

// Raw bytes on a socket, for the requests that an HTTP client would refuse to send. Resolves with everything received when the
// server closes the connection or after `waitMs`.
export function raw(port, text, { waitMs = 1500, then } = {}) {
  return new Promise((resolve) => {
    const s = net.connect(port, "127.0.0.1");
    let out = "", done = false;
    const finish = (closed) => { if (done) return; done = true; clearTimeout(timer); s.destroy(); resolve({ text: out, closed }); };
    const timer = setTimeout(() => finish(false), waitMs);
    s.on("data", (d) => { out += d.toString("latin1"); });
    s.on("close", () => finish(true));
    s.on("error", () => finish(true));
    s.write(text, () => { if (then) then(s); });
  });
}

// A handle() that answers with what it was given, to see what the server hands to the application.
export const echoHandle = async (request) => new Response(JSON.stringify({
  method: request.method, url: request.url, headers: Object.fromEntries(request.headers), body: await request.text(),
}), { headers: { "content-type": "application/json" } });
