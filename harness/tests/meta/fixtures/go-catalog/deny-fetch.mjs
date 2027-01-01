// The NET_GUARD preload of the public Go catalog track
// (go_catalog_20261203, test-strategy.md section 3, lines 71-73).
//
// The file is a `node --import` preload. It replaces `globalThis.fetch` with
// a guard: a fetch to a non-loopback host throws an Error whose message is
// `network access in test`. A loopback host (127.0.0.1, localhost, ::1) and a
// `file:` URL pass to the original fetch, so a local server and a local file
// still work under the guard.
//
// The fetch guard checks the destination of every hop. It forces
// `redirect: "manual"`, then resolves each `Location` against the current
// URL. A redirect to a non-loopback destination throws `network access in
// test`. A redirect to a loopback or `file:` destination continues up to 20
// hops. The guard also wraps `request` and `get` on `node:http` and
// `node:https`; a direct non-loopback request throws `network access in test`.
//
// Limits: the guard covers only `globalThis.fetch` and those `node:http` /
// `node:https` entry points. Raw `node:net` or `node:tls` sockets, other HTTP
// clients, child processes that drop `NODE_OPTIONS`, DNS lookups, and native
// addons are outside its limits. Loopback destinations are allowed by design,
// so a local test server remains reachable. The preflight test fixtures load
// this preload first and the offline fetch stub last; the stub replaces
// `globalThis.fetch` after this file runs, so the stub is the no-network
// boundary of a spawned preflight child. The marker proves that this preload
// reached that child process.
//
// The guard never opens a socket on its own. It only decides what the caller
// may reach. A test that needs the guard to prove it loaded sets
// `DENY_FETCH_MARKER_FILE`; the guard then appends one `deny-fetch: loaded`
// line to that file on every load. `DENY_FETCH_PROCESS_LOG` appends one JSON
// line with the process id and argv on every load.
//
// The preload holds no state that a test reads back, so it never prints to
// stdout and never writes to stderr.
import { appendFileSync } from "node:fs";
import module from "node:module";
import http from "node:http";
import https from "node:https";

const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "::1", "[::1]"]);
const BLOCK_MESSAGE = "network access in test";
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);
const MAX_REDIRECT_HOPS = 20;

const originalFetch = globalThis.fetch;

function requestUrl(input) {
  if (typeof input === "string") return input;
  if (input instanceof URL) return input.href;
  if (input !== null && typeof input === "object" && typeof input.url === "string") return input.url;
  return String(input);
}

function isAllowed(url) {
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }
  if (parsed.protocol === "file:") return true;
  return LOOPBACK_HOSTS.has(parsed.hostname);
}

function requestedRedirectMode(input, init) {
  if (init !== null && init !== undefined && typeof init.redirect === "string") return init.redirect;
  if (typeof Request !== "undefined" && input instanceof Request && typeof input.redirect === "string") {
    return input.redirect;
  }
  return "follow";
}

function nextRequestInit(status, init) {
  const next = { ...(init ?? {}) };
  const method = String(next.method ?? "GET").toUpperCase();
  if (status === 303 || ((status === 301 || status === 302) && method === "POST")) {
    next.method = "GET";
    delete next.body;
  }
  return next;
}

async function cancelBody(response) {
  try {
    if (response && response.body && typeof response.body.cancel === "function") {
      await response.body.cancel();
    }
  } catch {
    // A body that cannot be cancelled does not change the guard verdict.
  }
}

globalThis.fetch = async function denyFetch(input, init) {
  const initialUrl = requestUrl(input);
  if (!isAllowed(initialUrl)) throw new Error(BLOCK_MESSAGE);
  const mode = requestedRedirectMode(input, init);
  let currentInput = input;
  let currentInit = init;
  let currentUrl = initialUrl;
  for (let hop = 0; hop <= MAX_REDIRECT_HOPS; hop += 1) {
    const response = await originalFetch.call(globalThis, currentInput, {
      ...(currentInit ?? {}),
      redirect: "manual",
    });
    if (!REDIRECT_STATUSES.has(response.status)) return response;
    const location = response.headers && typeof response.headers.get === "function"
      ? response.headers.get("location")
      : null;
    if (location === null) return response;
    let nextUrl;
    try {
      nextUrl = new URL(location, currentUrl).href;
    } catch {
      await cancelBody(response);
      throw new Error(BLOCK_MESSAGE);
    }
    if (!isAllowed(nextUrl)) {
      await cancelBody(response);
      throw new Error(BLOCK_MESSAGE);
    }
    if (mode === "manual") return response;
    if (mode === "error") {
      await cancelBody(response);
      throw new TypeError("fetch failed");
    }
    if (hop === MAX_REDIRECT_HOPS) {
      await cancelBody(response);
      throw new TypeError("fetch failed");
    }
    await cancelBody(response);
    currentInit = nextRequestInit(response.status, currentInit);
    currentInput = nextUrl;
    currentUrl = nextUrl;
  }
  throw new TypeError("fetch failed");
};

function normalizeHost(host) {
  if (typeof host !== "string") return "";
  if (host.startsWith("[") || !host.includes(":")) return host;
  return `[${host}]`;
}

function directTargetUrl(args, defaultProtocol) {
  const first = args[0];
  if (typeof first === "string") return first;
  if (first instanceof URL) return first.href;
  if (first !== null && typeof first === "object") {
    if (typeof first.href === "string") return first.href;
    const protocol = typeof first.protocol === "string" ? first.protocol : defaultProtocol;
    const host = first.hostname ?? first.host ?? "localhost";
    const port = first.port !== undefined && first.port !== null && first.port !== "" ? `:${first.port}` : "";
    const path = typeof first.path === "string" ? first.path : "/";
    return `${protocol}//${normalizeHost(String(host))}${port}${path.startsWith("/") ? path : `/${path}`}`;
  }
  return String(first);
}

function assertDirectAllowed(args, defaultProtocol) {
  const first = args[0];
  if (first !== null && typeof first === "object" && !(first instanceof URL) && typeof first.socketPath === "string") {
    return;
  }
  if (typeof first === "string" || first instanceof URL) {
    if (!isAllowed(String(first))) throw new Error(BLOCK_MESSAGE);
    const second = args[1];
    if (second !== null && typeof second === "object" && typeof second !== "function") {
      if (typeof second.socketPath === "string") return;
      if (typeof second.hostname === "string" || typeof second.host === "string") {
        if (!isAllowed(directTargetUrl([second], defaultProtocol))) throw new Error(BLOCK_MESSAGE);
      }
    }
    return;
  }
  if (first !== null && typeof first === "object") {
    if (!isAllowed(directTargetUrl([first], defaultProtocol))) throw new Error(BLOCK_MESSAGE);
    return;
  }
  if (!isAllowed(String(first))) throw new Error(BLOCK_MESSAGE);
}

function wrapDirectModule(target, defaultProtocol) {
  const originalRequest = target.request;
  const originalGet = target.get;
  target.request = function guardedRequest(...args) {
    assertDirectAllowed(args, defaultProtocol);
    return originalRequest.apply(this, args);
  };
  target.get = function guardedGet(...args) {
    assertDirectAllowed(args, defaultProtocol);
    return originalGet.apply(this, args);
  };
}

wrapDirectModule(http, "http:");
wrapDirectModule(https, "https:");
module.syncBuiltinESMExports();

globalThis.__denyFetchGuard = {
  message: BLOCK_MESSAGE,
  loopback: [...LOOPBACK_HOSTS],
  redirects: true,
  directHttps: true,
  directHttp: true,
};

const marker = process.env.DENY_FETCH_MARKER_FILE;
if (marker) {
  try {
    appendFileSync(marker, "deny-fetch: loaded\n");
  } catch {
    // A marker file that cannot be written does not change the guard.
  }
}

const processLog = process.env.DENY_FETCH_PROCESS_LOG;
if (processLog) {
  try {
    appendFileSync(processLog, `${JSON.stringify({ pid: process.pid, argv: process.argv })}\n`);
  } catch {
    // A process log that cannot be written does not change the guard.
  }
}
