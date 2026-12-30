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

describe("tracedFetch chat URL redaction", () => {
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

  test("list URL: query stripped, original URL sent", async () => {
    const url =
      "https://x.observeinc.com/v1/chats?query=secret+term&service=pay";
    await tracedFetch(url);
    const span = exporter.getFinishedSpans()[0]!;
    expect(span.name).toBe("GET /v1/chats");
    expect(span.attributes["url.full"]).toBe(
      "https://x.observeinc.com/v1/chats",
    );
    expect(seen).toEqual([url]);
  });

  test("view URL: id templated, string and Request input", async () => {
    const url = "https://x.observeinc.com/v1/chats/chat-abc?expand=true";
    await tracedFetch(url);
    await tracedFetch(new Request(url));
    expect(exporter.getFinishedSpans().length).toBe(2);
    for (const span of exporter.getFinishedSpans()) {
      expect(span.name).toBe("GET /v1/chats/:id");
      expect(span.attributes["url.full"]).toBe(
        "https://x.observeinc.com/v1/chats/{id}",
      );
    }
    expect(seen).toEqual([url, url]);
  });

  test("default span name for chat URL has no values", async () => {
    await tracedFetch("https://x.observeinc.com/v1/chats/abc?query=s");
    expect(exporter.getFinishedSpans()[0]!.name).toBe("GET /v1/chats/:id");
  });

  test("unparseable chat URL fails closed", async () => {
    const url = "/v1/chats?query=secret";
    await tracedFetch(url).catch(() => undefined);
    const span = exporter.getFinishedSpans()[0]!;
    expect(span.attributes["url.full"]).toBe("<REDACTED>");
    expect(span.name).not.toContain("secret");
    expect(seen).toEqual([url]);
  });

  test.each([
    "/v1/chats?query=secret",
    "/v1/chats/secret",
    "https://h/v1/chats/secret?expand=true",
  ])("failed chat request %s records no error text", async (url) => {
    const failure = Object.assign(new TypeError(`Failed to parse ${url}`), {
      code: "ERR_INVALID_URL",
    });
    globalThis.fetch = (() =>
      Promise.reject(failure)) as unknown as typeof fetch;
    const error = await tracedFetch(url).catch((err: unknown) => err);
    expect(error).toBe(failure);
    const { name, attributes, status, events } =
      exporter.getFinishedSpans()[0]!;
    expect(status.message).toBe("ERR_INVALID_URL");
    expect(events).toHaveLength(1);
    expect(JSON.stringify({ name, attributes, status, events })).not.toContain(
      "secret",
    );
  });

  test("failed non-chat request keeps its error text", async () => {
    globalThis.fetch = (() =>
      Promise.reject(new Error("no route"))) as unknown as typeof fetch;
    await tracedFetch("https://h/v1/dataset/1").catch(() => undefined);
    expect(exporter.getFinishedSpans()[0]!.status.message).toBe("no route");
  });

  test.each([
    "https://h/v1/chatsfoo?query=s",
    "https://h/v1/foo/chats/abc?query=s",
  ])("lookalike URL %s is not treated as chat", async (url) => {
    await tracedFetch(url);
    const span = exporter.getFinishedSpans()[0]!;
    expect(span.attributes["url.full"]).toBe(url);
    expect(span.name).toBe(defaultSpanName("GET", url));
  });

  test("chat URL built on an apiUrl with a query string is redacted", async () => {
    await tracedFetch("https://h/?a=b/v1/chats?query=secret");
    const span = exporter.getFinishedSpans()[0]!;
    expect(span.name).toBe("GET /v1/chats");
    expect(span.attributes["url.full"]).toBe("<REDACTED>");
  });

  test("chat URL under an apiUrl path prefix is redacted", async () => {
    await tracedFetch("https://h/api/v1/chats?query=s");
    await tracedFetch("https://h/api/v1/chats/abc?expand=true");
    const [list, view] = exporter.getFinishedSpans();
    expect(list!.attributes["url.full"]).toBe("https://h/api/v1/chats");
    expect(list!.name).toBe("GET /v1/chats");
    expect(view!.attributes["url.full"]).toBe("https://h/api/v1/chats/{id}");
    expect(view!.name).toBe("GET /v1/chats/:id");
  });

  test("non-chat URL span unchanged", async () => {
    const url = "https://x.observeinc.com/v1/dataset/41000001?a=b";
    await tracedFetch(url);
    const span = exporter.getFinishedSpans()[0]!;
    expect(span.attributes["url.full"]).toBe(url);
    expect(span.name).toBe("GET /v1/dataset/:id");
  });
});
