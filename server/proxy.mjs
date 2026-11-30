// From a Node request to a Fetch Request, with the rules that make the application safe behind a reverse proxy.
//
// The application reads the visitor's address from the header cf-connecting-ip (rate limits, login attempts) and builds the links
// of its e-mails from the request URL. On Cloudflare those two are set by Cloudflare. Here nobody sets them, so this file does:
//   - every header that names a client address or a forwarding hop is removed from what the client sent, always;
//   - cf-connecting-ip is then written by this server: the address of the socket or, when a proxy is trusted (TRUST_PROXY),
//     the last address that the proxy itself appended to X-Forwarded-For (the right-most one: the left-most is typed by the client);
//   - the URL is https only when a trusted proxy says so, and the Host header must be one of the allowed names.
import { isIP } from "node:net";
import { normalizeHost } from "./config.mjs";

export class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

export const METHODS = ["GET", "HEAD", "POST"];
const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

// Headers that would let a client pretend to be somebody else, or that only make sense between two hops.
const FORGEABLE = /^(?:cf-.*|x-forwarded-.*|forwarded|x-real-ip|true-client-ip|x-client-ip|x-original-.*|x-envoy-.*)$/;
const HOP_BY_HOP = new Set(["connection", "keep-alive", "proxy-connection", "transfer-encoding", "te", "trailer", "upgrade", "expect"]);

// "::ffff:1.2.3.4" is the address 1.2.3.4 seen through an IPv6 socket. Returns null when the text is not an address.
export function normalizeIp(text) {
  let t = String(text ?? "").trim().toLowerCase();
  if (t.startsWith("[") && t.endsWith("]")) t = t.slice(1, -1);
  if (t.startsWith("::ffff:") && isIP(t.slice(7)) === 4) t = t.slice(7);
  return isIP(t) ? t : null;
}

// The address of the visitor. hops = 0: the socket. hops = N: the N-th address from the right of X-Forwarded-For (each trusted
// proxy appends the address it saw, so the right-most N were all written by proxies we trust). If the header is missing or its
// entry is not an address, the socket address is used: every visitor then shares one bucket, which is the safe direction.
export function clientIp(socketAddress, forwardedFor, hops) {
  const socket = normalizeIp(socketAddress) || "unknown";
  if (!hops || typeof forwardedFor !== "string") return socket;
  const list = forwardedFor.split(",").map((s) => s.trim()).filter((s) => s !== "");
  const entry = list.length >= hops ? list[list.length - hops] : undefined;
  return (entry && normalizeIp(entry)) || socket;
}

// The Host header, when it names one of the allowed hosts; null otherwise. With an empty list only the loopback names pass:
// a server that was never told its public name must not invent links for whatever name a visitor writes.
export function acceptedHost(header, allowed) {
  const host = normalizeHost(header);
  if (!host) return null;
  if (allowed.length === 0) return LOOPBACK_HOSTS.has(host.replace(/:\d+$/, "")) ? host : null;
  return allowed.includes(host) ? host : null;
}

// The whole body of the request, or an HttpError: 413 past `max` bytes (announced or counted), 400 for a bad length or an abort.
// The stream is never iterated with for-await: leaving such a loop early destroys the socket before the answer can be written.
export function readBody(req, max) {
  const announced = req.headers["content-length"];
  if (announced !== undefined) {
    if (!/^\d{1,12}$/.test(announced)) return Promise.reject(new HttpError(400, "bad content-length"));
    if (Number(announced) > max) return Promise.reject(new HttpError(413, "payload too large"));
  }
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0, settled = false;
    const finish = (fn, value) => {
      if (settled) return;
      settled = true;
      req.off("data", onData); req.off("end", onEnd); req.off("error", onError); req.off("close", onClose);
      fn(value);
    };
    const onData = (chunk) => {
      size += chunk.length;
      if (size > max) { finish(reject, new HttpError(413, "payload too large")); req.resume(); return; } // the rest is thrown away
      chunks.push(chunk);
    };
    const onEnd = () => finish(resolve, Buffer.concat(chunks));
    const onError = () => finish(reject, new HttpError(400, "bad request"));
    const onClose = () => { if (!req.complete) finish(reject, new HttpError(400, "request aborted")); };
    req.on("data", onData); req.on("end", onEnd); req.on("error", onError); req.on("close", onClose);
  });
}

// Builds the Fetch Request. Throws HttpError (405 method, 400 target, 421 host, 413 body). `options`:
//   trustProxy  number of trusted proxies (0 = none), allowedHosts  list of normalised hosts, maxBodyBytes.
export async function toRequest(req, { trustProxy = 0, allowedHosts = [], maxBodyBytes = 65536 } = {}) {
  const method = String(req.method || "").toUpperCase();
  if (!METHODS.includes(method)) throw new HttpError(405, "method not allowed");
  const target = req.url || "";
  // origin-form only ("/path?query"); "//x" is fine as a path. Absolute-form and "*" are what proxies and scanners send to be funny.
  if (!target.startsWith("/")) throw new HttpError(400, "bad request target");
  const host = acceptedHost(req.headers.host, allowedHosts);
  if (!host) throw new HttpError(421, "misdirected request");

  const forwardedFor = req.headers["x-forwarded-for"];
  const forwardedProto = req.headers["x-forwarded-proto"];
  const ip = clientIp(req.socket && req.socket.remoteAddress, forwardedFor, trustProxy);
  // The last value: with several proxies in a row each one appends its own, and the nearest one is ours.
  const proto = trustProxy && typeof forwardedProto === "string" && forwardedProto.split(",").pop().trim().toLowerCase() === "https" ? "https" : "http";

  const headers = new Headers();
  for (const [name, value] of Object.entries(req.headers)) {
    if (FORGEABLE.test(name) || HOP_BY_HOP.has(name)) continue;
    try { headers.set(name, Array.isArray(value) ? value.join(", ") : value); } catch { throw new HttpError(400, "bad header"); }
  }
  headers.set("host", host);
  headers.set("cf-connecting-ip", ip);

  let url;
  try { url = new URL(`${proto}://${host}${target}`); } catch { throw new HttpError(400, "bad request target"); }
  if (url.host !== host) throw new HttpError(400, "bad request target");

  const body = await readBody(req, maxBodyBytes);
  const init = { method, headers };
  if (method !== "GET" && method !== "HEAD") {
    // The application checks content-length against its own limit, so the header must describe the body it is given.
    headers.set("content-length", String(body.length));
    init.body = body;
  } else {
    headers.delete("content-length");
  }
  return new Request(url, init);
}
