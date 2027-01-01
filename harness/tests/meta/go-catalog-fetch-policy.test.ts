import { describe, expect, it, vi } from "vitest";
import { GO_CATALOG_URL, fetchPublicCatalog } from "../../go-cost";

const DELAYS = [0, 0];

type CallRecord = { url: string; init?: RequestInit };

function scriptedFetch(response: Response | (() => Promise<Response>), calls: CallRecord[]): typeof fetch {
  return vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(url), init });
    return typeof response === "function" ? response() : response;
  }) as unknown as typeof fetch;
}

async function captureRejection(run: () => Promise<unknown>): Promise<Error> {
  const spy = vi.spyOn(console, "error").mockImplementation(() => {});
  try {
    await run();
  } catch (error) {
    return error as Error;
  } finally {
    spy.mockRestore();
  }
  throw new Error("the call did not reject");
}

function withUrl(response: Response, url: string, redirected = false): Response {
  Object.defineProperty(response, "url", { value: url });
  Object.defineProperty(response, "redirected", { value: redirected });
  return response;
}

function chunkedResponse(
  chunks: Uint8Array[],
  headers?: HeadersInit,
): { response: Response; state: { pulls: number; cancelled: boolean } } {
  const state = { pulls: 0, cancelled: false };
  const stream = new ReadableStream<Uint8Array>({
    pull(controller) {
      const next = chunks[state.pulls];
      state.pulls += 1;
      if (next === undefined) {
        controller.close();
        return;
      }
      controller.enqueue(next);
    },
    cancel() {
      state.cancelled = true;
    },
  });
  return { response: new Response(stream, { status: 200, headers }), state };
}

describe("public catalog fetch body cap", () => {
  it("exports a one MiB body byte cap", async () => {
    const mod = (await import("../../go-cost")) as { PUBLIC_CATALOG_MAX_BODY_BYTES?: unknown };
    expect(mod.PUBLIC_CATALOG_MAX_BODY_BYTES).toBe(1024 * 1024);
  });

  it("accepts a body of exactly the byte cap", async () => {
    const limit = 1024 * 1024;
    const calls: CallRecord[] = [];
    const body = "x".repeat(limit);
    const result = await fetchPublicCatalog(
      scriptedFetch(withUrl(new Response(body, { status: 200 }), GO_CATALOG_URL), calls),
      DELAYS,
    );
    expect(result.rawBody).toBe(body);
    expect(calls).toHaveLength(1);
  });

  it("refuses an oversized streamed body with no Content-Length and stops reading", async () => {
    const chunk = new Uint8Array(64 * 1024).fill(0x78);
    const { response, state } = chunkedResponse(Array.from({ length: 100 }, () => chunk));
    const calls: CallRecord[] = [];
    const error = await captureRejection(() =>
      fetchPublicCatalog(scriptedFetch(withUrl(response, GO_CATALOG_URL), calls), DELAYS),
    );
    expect(error.message).toMatch(/Go catalog body/);
    expect(calls).toHaveLength(1);
    expect(state.pulls, "the reader must stop near the cap").toBeLessThanOrEqual(18);
    expect(state.cancelled, "the oversized stream must be cancelled").toBe(true);
  });

  it("refuses an oversized streamed body when Content-Length understates it", async () => {
    const chunk = new Uint8Array(64 * 1024).fill(0x78);
    const { response, state } = chunkedResponse(Array.from({ length: 20 }, () => chunk), {
      "content-length": "10",
    });
    const calls: CallRecord[] = [];
    const error = await captureRejection(() =>
      fetchPublicCatalog(scriptedFetch(withUrl(response, GO_CATALOG_URL), calls), DELAYS),
    );
    expect(error.message).toMatch(/Go catalog body/);
    expect(calls).toHaveLength(1);
    expect(state.cancelled).toBe(true);
  });

  it("refuses an oversized declared Content-Length before reading the stream", async () => {
    const chunk = new Uint8Array(64 * 1024).fill(0x78);
    const { response, state } = chunkedResponse(Array.from({ length: 20 }, () => chunk), {
      "content-length": String(10 * 1024 * 1024),
    });
    const calls: CallRecord[] = [];
    const error = await captureRejection(() =>
      fetchPublicCatalog(scriptedFetch(withUrl(response, GO_CATALOG_URL), calls), DELAYS),
    );
    expect(error.message).toMatch(/Go catalog body/);
    expect(calls).toHaveLength(1);
    expect(state.pulls).toBeLessThan(2);
  });

  it("refuses an oversized text-only response from a trusted stub", async () => {
    const calls: CallRecord[] = [];
    const stub = {
      ok: true,
      status: 200,
      text: async () => "x".repeat(1024 * 1024 + 1),
      json: async () => ({}),
    };
    const error = await captureRejection(() =>
      fetchPublicCatalog(scriptedFetch(stub as unknown as Response, calls), DELAYS),
    );
    expect(error.message).toMatch(/Go catalog body/);
    expect(calls).toHaveLength(1);
  });
});

describe("public catalog fetch destination and redirect policy", () => {
  it("requests the HTTPS catalog URL with redirects refused", async () => {
    const calls: CallRecord[] = [];
    const response = withUrl(new Response("{}", { status: 200 }), GO_CATALOG_URL);
    await fetchPublicCatalog(scriptedFetch(response, calls), DELAYS);
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe(GO_CATALOG_URL);
    expect(new URL(calls[0].url).protocol).toBe("https:");
    expect(calls[0].init?.redirect).toBe("error");
  });

  it("refuses a response that reports a followed redirect without retrying", async () => {
    const calls: CallRecord[] = [];
    const response = withUrl(new Response("{}", { status: 200 }), GO_CATALOG_URL, true);
    const error = await captureRejection(() =>
      fetchPublicCatalog(scriptedFetch(response, calls), DELAYS),
    );
    expect(error.message).toMatch(/redirect/i);
    expect(calls).toHaveLength(1);
  });

  it("refuses a redirect rejection from the fetch implementation without retrying", async () => {
    const calls: CallRecord[] = [];
    const fetchImpl = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      calls.push({ url: String(url), init });
      throw new TypeError("fetch failed", { cause: new Error("unexpected redirect") });
    }) as unknown as typeof fetch;
    const error = await captureRejection(() => fetchPublicCatalog(fetchImpl, DELAYS));
    expect(error.message).toMatch(/redirect/i);
    expect(calls).toHaveLength(1);
  });

  it("refuses a redirect status response without retrying", async () => {
    const calls: CallRecord[] = [];
    const response = new Response(null, { status: 302, headers: { location: "https://example.com/" } });
    const error = await captureRejection(() =>
      fetchPublicCatalog(scriptedFetch(response, calls), DELAYS),
    );
    expect(error.message).toBe("Go catalog HTTP 302");
    expect(calls).toHaveLength(1);
  });

  it("refuses a response from another destination or scheme", async () => {
    for (const url of [
      "http://opencode.ai/inference/go/v1/models",
      "https://example.com/inference/go/v1/models",
      "http://127.0.0.1:9/inference/go/v1/models",
    ]) {
      const calls: CallRecord[] = [];
      const response = withUrl(new Response("{}", { status: 200 }), url);
      const error = await captureRejection(() =>
        fetchPublicCatalog(scriptedFetch(response, calls), DELAYS),
      );
      expect(error.message, url).toMatch(/destination|HTTPS/i);
      expect(calls, url).toHaveLength(1);
    }
  });

  it("accepts a response that reports the intended HTTPS destination", async () => {
    const calls: CallRecord[] = [];
    const response = withUrl(new Response("{}", { status: 200 }), GO_CATALOG_URL);
    const result = await fetchPublicCatalog(scriptedFetch(response, calls), DELAYS);
    expect(result.rawBody).toBe("{}");
    expect(calls).toHaveLength(1);
  });
});
