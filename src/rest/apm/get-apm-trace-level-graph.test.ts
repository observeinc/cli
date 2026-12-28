import { afterEach, beforeAll, describe, expect, mock, test } from "bun:test";
import type { Config } from "../../lib/config";
import { createApiConfiguration } from "../api-config";
import { APMApi } from "../generated";

const config = {
  customerId: "123",
  token: "tok",
  domain: "observeinc.com",
} as Config;

const realFetch = globalThis.fetch;
let urls: string[] = [];

function stubFetch(): void {
  urls = [];
  globalThis.fetch = ((input: string | URL | Request) => {
    urls.push(input instanceof Request ? input.url : String(input));
    return Promise.resolve(
      new Response(
        JSON.stringify({
          truncated: false,
          warning: null,
          services: [],
          invocations: [],
        }),
        { headers: { "Content-Type": "application/json" } },
      ),
    );
  }) as unknown as typeof fetch;
}

let getApmTraceLevelGraph: (typeof import("./get-apm-trace-level-graph"))["getApmTraceLevelGraph"];

beforeAll(async () => {
  // Other test files replace ../client with mock.module, which leaks across
  // files, so pin it to a real APMApi here.
  void mock.module(new URL("../client.ts", import.meta.url).pathname, () => ({
    ObserveRestSDK: class {
      apmApi = new APMApi(createApiConfiguration(config));
    },
  }));
  getApmTraceLevelGraph = (await import("./get-apm-trace-level-graph.ts"))
    .getApmTraceLevelGraph;
});

afterEach(() => {
  globalThis.fetch = realFetch;
});

describe("getApmTraceLevelGraph", () => {
  test("requests the trace path with the window and never sends limit or offset", async () => {
    stubFetch();
    await getApmTraceLevelGraph({
      config,
      traceId: "abc123",
      startTime: "2026-12-15T16:00:00.000Z",
      endTime: "2026-12-15T17:00:00.000Z",
      datasetId: "42",
    });

    expect(urls).toHaveLength(1);
    const url = new URL(urls[0]!);
    expect(url.pathname).toBe("/v1/apm/trace-level-invocation-graph/abc123");
    expect(url.searchParams.get("startTime")).toBe("2026-12-15T16:00:00.000Z");
    expect(url.searchParams.get("endTime")).toBe("2026-12-15T17:00:00.000Z");
    expect(url.searchParams.get("datasetId")).toBe("42");
    expect(url.searchParams.has("limit")).toBe(false);
    expect(url.searchParams.has("offset")).toBe(false);
  });
});
