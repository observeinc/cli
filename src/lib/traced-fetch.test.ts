import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { trace } from "@opentelemetry/api";
import {
  BasicTracerProvider,
  InMemorySpanExporter,
  SimpleSpanProcessor,
} from "@opentelemetry/sdk-trace-base";
import { defaultSpanName, tracedFetch } from "./traced-fetch";

describe("defaultSpanName", () => {
  test("normalizes opaque ingest-token IDs", () => {
    expect(
      defaultSpanName(
        "GET",
        "https://example.observeinc.com/v1/ingest/tokens/ds1Op8G9WnYlHr5pYaiK",
      ),
    ).toBe("GET /v1/ingest/tokens/:id");
  });

  test("normalizes correlation tag mapping IDs", () => {
    expect(
      defaultSpanName(
        "DELETE",
        "https://example.observeinc.com/v1/datasets/41000001/correlation-tags/AXsidCI6InNlcnZpY2UubmFtZSIsImMiOiJhdHRycyIsInAiOiIiLCJpIjpmYWxzZX0",
      ),
    ).toBe("DELETE /v1/datasets/:id/correlation-tags/:id");
  });

  test("normalizes correlation tag mapping IDs by position, not format", () => {
    expect(
      defaultSpanName(
        "DELETE",
        "https://example.observeinc.com/v1/datasets/41000001/correlation-tags/Zm9ybWF0LXYy",
      ),
    ).toBe("DELETE /v1/datasets/:id/correlation-tags/:id");
    expect(
      defaultSpanName(
        "POST",
        "https://example.observeinc.com/v1/datasets/41000001/correlation-tags",
      ),
    ).toBe("POST /v1/datasets/:id/correlation-tags");
    expect(
      defaultSpanName(
        "POST",
        "https://example.observeinc.com/v1/datasets/41000001/correlation-tags/",
      ),
    ).toBe("POST /v1/datasets/:id/correlation-tags/");
  });

  test("preserves ordinary path segments", () => {
    expect(
      defaultSpanName("GET", "https://example.com/v1/datasets/search"),
    ).toBe("GET /v1/datasets/search");
  });
});

describe("tracedFetch private requests", () => {
  const exporter = new InMemorySpanExporter();
  const realFetch = globalThis.fetch;
  let seen: string[] = [];

  beforeEach(() => {
    exporter.reset();
    seen = [];
    trace.setGlobalTracerProvider(
      new BasicTracerProvider({
        spanProcessors: [new SimpleSpanProcessor(exporter)],
      }),
    );
    globalThis.fetch = (async (input: string | URL | Request) => {
      seen.push(input instanceof Request ? input.url : String(input));
      return new Response("{}", { status: 200 });
    }) as typeof fetch;
  });

  afterEach(() => {
    globalThis.fetch = realFetch;
    trace.disable();
  });

  const privateRoute = "/v1/chats/:id";

  test("records the route in place of the URL, and sends the URL unchanged", async () => {
    const url = "https://x.observeinc.com/v1/chats/secret?query=secret";
    await tracedFetch(url, { method: "GET" }, { privateRoute });
    await tracedFetch(new Request(url), undefined, { privateRoute });
    expect(exporter.getFinishedSpans()).toHaveLength(2);
    for (const { name, attributes } of exporter.getFinishedSpans()) {
      expect(name).toBe("GET /v1/chats/:id");
      expect(attributes["url.full"]).toBe("/v1/chats/:id");
      expect(attributes["server.address"]).toBe("x.observeinc.com");
      expect(JSON.stringify(attributes)).not.toContain("secret");
    }
    expect(seen).toEqual([url, url]);
  });

  test.each([
    [
      "a code",
      Object.assign(new TypeError("bad secret"), { code: "ERR_INVALID_URL" }),
      "ERR_INVALID_URL",
    ],
    ["no code", new TypeError("bad secret"), "TypeError"],
  ])("a failure with %s records no error text", async (_, failure, kind) => {
    globalThis.fetch = (() =>
      Promise.reject(failure)) as unknown as typeof fetch;
    const error = await tracedFetch(
      "/v1/chats/secret?query=secret",
      undefined,
      {
        privateRoute,
      },
    ).catch((err: unknown) => err);
    expect(error).toBe(failure);
    const { name, attributes, status, events } =
      exporter.getFinishedSpans()[0]!;
    expect(status.message).toBe(kind);
    expect(events).toHaveLength(1);
    expect(JSON.stringify({ name, attributes, status, events })).not.toContain(
      "secret",
    );
  });

  test("other requests keep their URL and error text", async () => {
    const url = "https://x.observeinc.com/v1/dataset/41000001?a=b";
    await tracedFetch(url);
    globalThis.fetch = (() =>
      Promise.reject(new Error("no route"))) as unknown as typeof fetch;
    await tracedFetch(url).catch(() => undefined);
    const [ok, failed] = exporter.getFinishedSpans();
    expect(ok!.attributes["url.full"]).toBe(url);
    expect(ok!.name).toBe("GET /v1/dataset/:id");
    expect(failed!.status.message).toBe("no route");
  });
});
