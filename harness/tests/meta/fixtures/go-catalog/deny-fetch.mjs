// The NET_GUARD preload of the public Go catalog track
// (go_catalog_20261203, test-strategy.md section 3, lines 71-73).
//
// The file is a `node --import` preload. It replaces `globalThis.fetch` with
// a guard: a fetch to a non-loopback host throws an Error whose message is
// `network access in test`. A loopback host (127.0.0.1, localhost, ::1) and a
// `file:` URL pass to the original fetch, so a local server and a local file
// still work under the guard.
//
// The guard never opens a socket on its own. It only decides what the caller
// may reach. A test that needs the guard to prove it loaded sets
// `DENY_FETCH_MARKER_FILE`; the guard then appends one `deny-fetch: loaded`
// line to that file on every load.
//
// The preload holds no state that a test reads back, so it never prints to
// stdout and never writes to stderr.
import { appendFileSync } from "node:fs";

const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "::1", "[::1]"]);
const BLOCK_MESSAGE = "network access in test";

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

globalThis.fetch = function denyFetch(input, init) {
  const url = requestUrl(input);
  if (!isAllowed(url)) throw new Error(BLOCK_MESSAGE);
  return originalFetch.call(globalThis, input, init);
};

globalThis.__denyFetchGuard = { message: BLOCK_MESSAGE, loopback: [...LOOPBACK_HOSTS] };

const marker = process.env.DENY_FETCH_MARKER_FILE;
if (marker) {
  try {
    appendFileSync(marker, "deny-fetch: loaded\n");
  } catch {
    // A marker file that cannot be written does not change the guard.
  }
}
