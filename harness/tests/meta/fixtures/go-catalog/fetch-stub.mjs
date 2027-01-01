// Preload fetch stub for spawned preflight tests (test-strategy section 5).
// Loaded through NODE_OPTIONS=--import. It loads the guard preload
// (`deny-fetch.mjs`) first, then replaces `globalThis.fetch` with the stub.
// The stub is the no-network boundary of a spawned preflight child; the
// guard writes its marker and process log for that child and still wraps
// `node:http` and `node:https`. The guard covers only `globalThis.fetch` and
// those two module entry points; raw sockets and other clients are outside
// its limits. Reads GO_TEST_FETCH_MODE
// (`ok`, `status:<n>`, `network`, `hang`) and GO_TEST_FETCH_BODY, and
// appends one line per call to GO_TEST_FETCH_LOG: `<url>\tauth=<bool>`.
// A URL other than the public catalog URL throws. No real network happens.
import "./deny-fetch.mjs";
import fs from "node:fs";

const CATALOG_URL = "https://opencode.ai/inference/go/v1/models";
const mode = process.env.GO_TEST_FETCH_MODE ?? "ok";
const body = process.env.GO_TEST_FETCH_BODY ?? "";
const logPath = process.env.GO_TEST_FETCH_LOG;

globalThis.fetch = async (url, init) => {
  const urlText = String(url);
  let auth = false;
  const headers = init?.headers;
  if (headers instanceof Headers) auth = headers.has("authorization");
  else if (headers && typeof headers === "object") auth = Object.keys(headers).some((k) => k.toLowerCase() === "authorization");
  if (logPath) fs.appendFileSync(logPath, `${urlText}\tauth=${auth}\n`);
  if (urlText !== CATALOG_URL) throw new TypeError(`unexpected fetch url ${urlText}`);
  if (mode === "network") throw new TypeError("fetch failed");
  if (mode === "hang") return new Promise(() => {});
  if (mode.startsWith("status:")) {
    const status = Number(mode.slice(7));
    return { ok: status >= 200 && status < 300, status, text: async () => "", json: async () => ({}) };
  }
  return {
    ok: true,
    status: 200,
    text: async () => body,
    json: async () => {
      throw new Error("json() must not be called on the public catalog response");
    },
  };
};
