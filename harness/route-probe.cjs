#!/usr/bin/env node
"use strict";

const fs = require("node:fs");
const https = require("node:https");

const MAX_PAYLOAD = 2 * 1024 * 1024;
const MAX_RESPONSE = 1024 * 1024;
const PROTOCOLS = new Set([
  "openai-completions",
  "openai-responses",
  "anthropic-messages",
  "google-generate-content",
]);
const PROMPT = "Reply with one letter.";
const UNRESOLVED_REFERENCE = /\{(?:env|file):/;

function plain(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function fail(code, reason) {
  if (reason) process.stderr.write("route-probe: " + reason + "\n");
  process.exit(code);
}

function usableText(value) {
  return typeof value === "string" && value.trim() !== "" && value !== "inert" &&
    !/[\r\n\0]/.test(value) && !UNRESOLVED_REFERENCE.test(value);
}

function isBannedMiniMaxM3(model) {
  const normalized = model.toLowerCase().replaceAll("_", "-");
  return normalized === "minimax-m3" || normalized === "minimaxm3";
}

function oauthEndpointAllowed(provider, baseUrl) {
  const normalized = baseUrl.replace(/\/+$/, "");
  if (provider === "opencode-go") {
    return normalized === "https://opencode.ai/zen/go" ||
      normalized.startsWith("https://opencode.ai/zen/go/") ||
      normalized === "https://opencode.ai/inference/go" ||
      normalized.startsWith("https://opencode.ai/inference/go/");
  }
  const expected = {
    "opencode": "https://opencode.ai/inference/openai/v1",
    "kimi-code-plan-cn": "https://api.kimi.com/coding/v1",
    "minimax-cn-coding-plan": "https://api.minimaxi.com/v1",
    "openai": "https://api.openai.com/v1",
  }[provider];
  return typeof expected === "string" && normalized === expected;
}

function parseTimeout(value) {
  if (typeof value !== "string" || !/^[1-9][0-9]*$/.test(value)) return null;
  const number = Number(value);
  if (!Number.isSafeInteger(number) || number > 600000) return null;
  return number;
}

function validateBaseUrl(raw, trustedHosts) {
  let url;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  if (url.protocol !== "https:") return null;
  if (url.username !== "" || url.password !== "" || url.search !== "" || url.hash !== "") return null;
  if (url.port !== "" && url.port !== "443") return null;
  if (!trustedHosts.includes(url.hostname)) return null;
  if (!url.pathname.startsWith("/") || url.pathname.startsWith("//")) return null;
  return url;
}

function endpointFor(protocol, baseUrl, model) {
  const base = baseUrl.toString().replace(/\/+$/, "");
  if (protocol === "openai-completions") return base + "/chat/completions";
  if (protocol === "openai-responses") return base + "/responses";
  if (protocol === "anthropic-messages") {
    const path = new URL(base).pathname.replace(/\/+$/, "");
    return base + (path.endsWith("/v1") ? "/messages" : "/v1/messages");
  }
  if (protocol === "google-generate-content") {
    return base + "/models/" + encodeURIComponent(model) + ":generateContent";
  }
  return null;
}

function parseCredential(raw, provider) {
  if (raw.length > MAX_PAYLOAD) return null;
  let doc;
  try {
    doc = JSON.parse(raw.trim());
  } catch {
    return null;
  }
  if (plain(doc) && doc.kind === "provider-config") {
    if (doc.provider !== provider || !plain(doc.settings)) return null;
    if (!usableText(doc.settings.apiKey)) return null;
    return { token: doc.settings.apiKey, type: "key" };
  }
  if (!Array.isArray(doc)) return null;
  const integration = provider === "opencode-go" || provider === "opencode" ? "opencode" : provider;
  const active = doc.filter((entry) =>
    plain(entry) && entry.integrationID === integration && entry.active === true);
  if (active.length !== 1) return null;
  const value = active[0].value;
  if (!plain(value) || typeof value.type !== "string") return null;
  if (value.type === "key") {
    const token = usableText(value.key) ? value.key : usableText(value.access) ? value.access : "";
    if (token === "") return null;
    return { token, type: "key" };
  }
  if (value.type === "oauth") {
    const token = usableText(value.access) ? value.access : usableText(value.key) ? value.key : "";
    if (token === "") return null;
    return { token, type: "oauth" };
  }
  return null;
}

function buildRequest(protocol, provider, model, credential) {
  const headers = {
    "content-type": "application/json",
    accept: "application/json",
  };
  const token = credential.token;
  let body;
  if (protocol === "openai-completions") {
    headers.authorization = "Bearer " + token;
    body = {
      model,
      messages: [{ role: "user", content: PROMPT }],
      max_tokens: 1,
      stream: false,
    };
  } else if (protocol === "openai-responses") {
    headers.authorization = "Bearer " + token;
    body = {
      model,
      input: PROMPT,
      max_output_tokens: 1,
      stream: false,
    };
  } else if (protocol === "anthropic-messages") {
    headers["anthropic-version"] = "2023-06-01";
    if (provider === "opencode-go" || provider === "opencode") {
      headers.authorization = "Bearer " + token;
    } else {
      headers["x-api-key"] = token;
    }
    body = {
      model,
      max_tokens: 1,
      messages: [{ role: "user", content: PROMPT }],
    };
  } else if (protocol === "google-generate-content") {
    if (provider === "opencode-go" || provider === "opencode") {
      headers.authorization = "Bearer " + token;
    } else {
      headers["x-goog-api-key"] = token;
    }
    body = {
      contents: [{ role: "user", parts: [{ text: PROMPT }] }],
      generationConfig: { maxOutputTokens: 1 },
    };
  } else {
    return null;
  }
  return { headers, body: JSON.stringify(body) };
}

function defaultTransport(context) {
  return new Promise((resolve, reject) => {
    const url = new URL(context.url);
    let settled = false;
    let timer = null;
    let request = null;
    const finish = (callback, value) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      callback(value);
    };
    const abort = (error) => {
      if (request) request.destroy();
      finish(reject, error);
    };
    try {
      request = https.request({
        protocol: "https:",
        hostname: url.hostname,
        port: 443,
        path: url.pathname,
        method: context.method,
        headers: context.headers,
        agent: false,
      }, (response) => {
        const chunks = [];
        let total = 0;
        response.on("data", (chunk) => {
          total += chunk.length;
          if (total > MAX_RESPONSE) {
            abort(new Error("response too large"));
            return;
          }
          chunks.push(chunk);
        });
        response.on("end", () => {
          finish(resolve, {
            status: response.statusCode,
            headers: response.headers,
            body: Buffer.concat(chunks).toString("utf8"),
          });
        });
        response.on("error", (error) => abort(error));
        response.on("aborted", () => abort(new Error("response aborted")));
      });
      request.on("error", (error) => finish(reject, error));
      timer = setTimeout(() => abort(new Error("request timeout")), context.timeoutMs);
      request.end(context.body);
    } catch (error) {
      finish(reject, error);
    }
  });
}

function withDeadline(promise, timeoutMs) {
  return new Promise((resolve, reject) => {
    let done = false;
    const timer = setTimeout(() => {
      if (done) return;
      done = true;
      reject(new Error("timeout"));
    }, timeoutMs);
    Promise.resolve(promise).then(
      (value) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        resolve(value);
      },
      (error) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        reject(error);
      },
    );
  });
}

function hasText(value) {
  if (typeof value === "string") return value.trim() !== "";
  if (Array.isArray(value)) return value.some((entry) => hasText(entry));
  if (plain(value)) {
    for (const key of [
      "text",
      "content",
      "reasoning",
      "reasoning_content",
      "thinking",
      "summary",
      "output_text",
    ]) {
      if (Object.hasOwn(value, key) && hasText(value[key])) return true;
    }
  }
  return false;
}

function hasAnswer(protocol, doc) {
  if (!plain(doc)) return false;
  if (Object.hasOwn(doc, "error") && doc.error !== null && doc.error !== undefined && doc.error !== false) {
    return false;
  }
  if (doc.type === "error" || doc.status === "failed") return false;
  if (protocol === "openai-completions") {
    if (!Array.isArray(doc.choices)) return false;
    for (const choice of doc.choices) {
      if (!plain(choice)) continue;
      const message = plain(choice.message) ? choice.message : null;
      if (message) {
        if (hasText(message.content)) return true;
        if (hasText(message.reasoning_content)) return true;
        if (hasText(message.reasoning)) return true;
        if (hasText(message.thinking)) return true;
      }
      if (hasText(choice.text)) return true;
    }
    return false;
  }
  if (protocol === "openai-responses") {
    if (hasText(doc.output_text)) return true;
    if (!Array.isArray(doc.output)) return false;
    for (const item of doc.output) {
      if (!plain(item)) continue;
      if (item.type === "message" || !Object.hasOwn(item, "type")) {
        if (hasText(item.content)) return true;
      }
      if (item.type === "reasoning") {
        if (hasText(item.summary) || hasText(item.content) || hasText(item.text)) return true;
      }
      if (item.type === "output_text" && hasText(item.text)) return true;
    }
    return false;
  }
  if (protocol === "anthropic-messages") {
    if (hasText(doc.completion)) return true;
    if (!Array.isArray(doc.content)) return false;
    for (const block of doc.content) {
      if (!plain(block)) continue;
      if (block.type === "text" && hasText(block.text)) return true;
      if (block.type === "thinking" && (hasText(block.thinking) || hasText(block.text))) return true;
      if (block.type === "reasoning" && (hasText(block.reasoning) || hasText(block.text))) return true;
    }
    return false;
  }
  if (protocol === "google-generate-content") {
    if (!Array.isArray(doc.candidates)) return false;
    for (const candidate of doc.candidates) {
      if (!plain(candidate)) continue;
      const content = plain(candidate.content) ? candidate.content : null;
      if (!content || !Array.isArray(content.parts)) continue;
      for (const part of content.parts) {
        if (plain(part) && hasText(part.text)) return true;
      }
    }
    return false;
  }
  return false;
}

function loadTransport() {
  if (!process.env.BENCH_ROUTE_PROBE_TRANSPORT) return defaultTransport;
  let loaded;
  try {
    loaded = require(process.env.BENCH_ROUTE_PROBE_TRANSPORT);
  } catch {
    fail(2, "the probe transport is unavailable");
  }
  if (typeof loaded === "function") return loaded;
  if (loaded && typeof loaded.request === "function") return loaded.request;
  fail(2, "the probe transport is invalid");
}

async function main() {
  const provider = process.env.ROUTE_PREFLIGHT_PROVIDER || "";
  const model = process.env.ROUTE_PREFLIGHT_MODEL || "";
  const protocol = process.env.ROUTE_PREFLIGHT_PROTOCOL || "";
  const baseUrlRaw = process.env.ROUTE_PREFLIGHT_BASE_URL || "";
  const trustedHosts = (process.env.ROUTE_PREFLIGHT_TRUSTED_HOSTS || "")
    .split(",")
    .map((entry) => entry.trim().toLowerCase())
    .filter(Boolean);
  const timeoutMs = parseTimeout(process.env.ROUTE_PREFLIGHT_TIMEOUT_MS || "10000");

  if (!/^[A-Za-z0-9][A-Za-z0-9.-]*$/.test(provider)) fail(2, "the provider is invalid");
  if (!/^[A-Za-z0-9][A-Za-z0-9._:+/\-]*$/.test(model)) fail(2, "the model is invalid");
  if (isBannedMiniMaxM3(model)) fail(2, "the route is banned: MiniMax M3");
  if (!PROTOCOLS.has(protocol)) fail(2, "the protocol or token cap is unsupported");
  if (timeoutMs === null) fail(2, "the timeout is invalid");
  const baseUrl = validateBaseUrl(baseUrlRaw, trustedHosts);
  if (!baseUrl) fail(2, "the destination is untrusted or invalid");
  const endpoint = endpointFor(protocol, baseUrl, model);
  if (!endpoint) fail(2, "the endpoint is invalid");
  if (!validateBaseUrl(endpoint, trustedHosts)) fail(2, "the endpoint is untrusted or invalid");

  let rawCredential = "";
  try {
    rawCredential = fs.readFileSync(0, "utf8");
  } catch {
    fail(2, "the credential payload is unreadable");
  }
  const credential = parseCredential(rawCredential, provider);
  if (!credential) fail(2, "the credential payload is invalid");
  if (credential.type === "oauth" && !oauthEndpointAllowed(provider, baseUrl.toString())) {
    fail(2, "the OAuth destination is not the subscription endpoint");
  }

  const request = buildRequest(protocol, provider, model, credential);
  if (!request) fail(2, "the request could not be built with a token cap");

  const transport = loadTransport();
  let response;
  try {
    response = await withDeadline(
      Promise.resolve().then(() => transport({
        url: endpoint,
        method: "POST",
        headers: request.headers,
        body: request.body,
        timeoutMs,
      })),
      timeoutMs,
    );
  } catch {
    fail(50, "no answer or timeout");
  }
  if (!plain(response) || typeof response.status !== "number" || !Number.isInteger(response.status)) {
    fail(2, "the transport response is invalid");
  }
  const status = response.status;
  if (status === 401) fail(41, "HTTP 401");
  if (status === 429) fail(49, "HTTP 429");
  if (status >= 300 && status <= 399) fail(2, "the destination redirected");
  if (status === 408 || status >= 500) fail(50, "no answer");
  if (status < 200 || status > 299) fail(2, "the inference request was rejected");
  if (typeof response.body !== "string" || response.body.length > MAX_RESPONSE) {
    fail(50, "no answer");
  }
  let doc;
  try {
    doc = JSON.parse(response.body);
  } catch {
    fail(50, "no answer");
  }
  if (!hasAnswer(protocol, doc)) fail(50, "no answer");
  process.exit(0);
}

main().catch(() => fail(50, "no answer"));
