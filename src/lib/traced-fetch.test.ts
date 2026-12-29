import { trace } from "@opentelemetry/api";
import {
  BasicTracerProvider,
  InMemorySpanExporter,
  SimpleSpanProcessor,
} from "@opentelemetry/sdk-trace-base";
import { afterEach, describe, expect, spyOn, test } from "bun:test";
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

describe("tracedFetch url.full", () => {
  const PIPELINES = "https://example.com/v1/ingest/pipelines";
  const FILTER = "filter=name%20%3D%3D%20%22SECRET%22";

  const realFetch = globalThis.fetch;
  let restoreTracer: (() => void) | undefined;

  afterEach(() => {
    globalThis.fetch = realFetch;
    restoreTracer?.();
  });

  async function record(url: string, failure?: Error) {
    const exporter = new InMemorySpanExporter();
    const provider = new BasicTracerProvider({
      spanProcessors: [new SimpleSpanProcessor(exporter)],
    });
    const tracer = provider.getTracer("test");
    const spy = spyOn(trace, "getTracer").mockReturnValue(tracer);
    restoreTracer = () => spy.mockRestore();

    const sent: string[] = [];
    globalThis.fetch = ((input: string) => {
      sent.push(input);
      return failure
        ? Promise.reject(failure)
        : Promise.resolve(new Response("{}"));
    }) as unknown as typeof fetch;

    const thrown: unknown = await tracedFetch(url).then(
      () => undefined,
      (error: unknown) => error,
    );
    const span = exporter.getFinishedSpans()[0]!;
    return {
      sent,
      thrown,
      urlFull: span.attributes["url.full"],
      status: span.status,
      events: span.events,
      everything: JSON.stringify([
        span.name,
        span.attributes,
        span.status,
        span.events,
      ]),
    };
  }

  test("redacts the filter of a pipeline list but sends it unchanged", async () => {
    const url = `${PIPELINES}/specs?${FILTER}`;
    const { sent, urlFull, everything } = await record(url);
    expect(sent).toEqual([url]);
    expect(urlFull).toBe(`${PIPELINES}/specs?filter=<REDACTED>`);
    expect(everything).not.toContain("SECRET");
  });

  test("keeps the other parameters as they were", async () => {
    const url = `${PIPELINES}/bindings?orderBy=-updatedAt&${FILTER}&limit=100&expand=true`;
    const { sent, urlFull, everything } = await record(url);
    expect(sent).toEqual([url]);
    expect(urlFull).toBe(
      `${PIPELINES}/bindings?orderBy=-updatedAt&filter=<REDACTED>&limit=100&expand=true`,
    );
    expect(everything).not.toContain("SECRET");
  });

  test.each([
    `https://example.com/v1/source-datasets?${FILTER}&limit=100`,
    `https://example.com/v1/ingest/pipelines-other?${FILTER}`,
    `https://example.com/v1/datasets?next=/v1/ingest/pipelines&${FILTER}`,
  ])("records a URL outside the pipelines API as is: %s", async (url) => {
    const { urlFull } = await record(url);
    expect(urlFull).toBe(url);
  });

  test("redacts a URL that the error message repeats", async () => {
    const url = `${PIPELINES}/specs?${FILTER}`;
    const failure = new TypeError(`Cannot fetch ${url}`);
    const { thrown, status, events, everything } = await record(url, failure);
    expect(thrown).toBe(failure);
    expect(status.message).toBe(
      `Cannot fetch ${PIPELINES}/specs?filter=<REDACTED>`,
    );
    expect(events[0]?.attributes?.["exception.type"]).toBe("TypeError");
    expect(everything).not.toContain("SECRET");
  });

  test("records no query string for a URL that does not parse", async () => {
    const url = `/v1/ingest/pipelines/specs?${FILTER}`;
    const failure = new TypeError(`Failed to parse URL from ${url}`);
    const { urlFull, status, everything } = await record(url, failure);
    expect(urlFull).toBe("/v1/ingest/pipelines/specs");
    expect(status.message).toBe(
      "Failed to parse URL from /v1/ingest/pipelines/specs",
    );
    expect(everything).not.toContain("SECRET");
  });
});
