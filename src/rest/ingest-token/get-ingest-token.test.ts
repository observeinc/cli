import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  mock,
  test,
} from "bun:test";
import type { Config } from "../../lib/config";
import { createApiConfiguration } from "../api-config";
import { IngestTokensApi } from "../generated";
import { FetchError } from "../generated/runtime";

const config: Config = {
  customerId: "test-customer",
  token: "test-token",
  domain: "observeinc.com",
};

const tokenBody = {
  id: "ds1token123",
  name: "k8s-ingest",
  description: "",
  disabled: false,
  createdBy: { id: "user-1" },
  createdAt: "2026-01-01T00:00:00Z",
  updatedBy: { id: "user-1" },
  updatedAt: "2026-01-01T00:00:00Z",
  routingMode: "Routed",
};

const realFetch = globalThis.fetch;

let getIngestToken: (typeof import("./get-ingest-token"))["getIngestToken"];

const clientModulePath = new URL("../client.ts", import.meta.url).pathname;
let previousClient: Record<string, unknown>;

beforeAll(async () => {
  // Other test files replace ../client with mock.module, which leaks across
  // files, so pin it to a real IngestTokensApi here and restore it afterwards.
  previousClient = { ...(await import(clientModulePath)) };
  void mock.module(clientModulePath, () => ({
    ObserveRestSDK: class {
      ingestTokensApi = new IngestTokensApi(createApiConfiguration(config));
    },
  }));
  getIngestToken = (await import("./get-ingest-token.ts")).getIngestToken;
});

afterAll(() => {
  void mock.module(clientModulePath, () => previousClient);
});

function stubFetch(
  impl: (input: unknown, init?: RequestInit) => Promise<Response>,
) {
  const fetchMock = mock(impl);
  globalThis.fetch = fetchMock as unknown as typeof fetch;
  return fetchMock;
}

const okResponse = () =>
  Promise.resolve(
    new Response(JSON.stringify(tokenBody), {
      status: 200,
      headers: { "content-type": "application/json" },
    }),
  );

describe("getIngestToken", () => {
  afterEach(() => {
    globalThis.fetch = realFetch;
  });

  test("expands by default and sends no signal", async () => {
    const fetchMock = stubFetch(okResponse);

    await getIngestToken({ config, id: "ds1token123" });

    const [input, init] = fetchMock.mock.calls[0]!;
    expect(String(input)).toEndWith(
      "/v1/ingest/tokens/ds1token123?expand=true",
    );
    expect(init?.signal).toBeUndefined();
  });

  test("forwards expand and signal to the request", async () => {
    const controller = new AbortController();
    const fetchMock = stubFetch(okResponse);

    await getIngestToken({
      config,
      id: "ds1token123",
      expand: false,
      signal: controller.signal,
    });

    const [input, init] = fetchMock.mock.calls[0]!;
    expect(String(input)).toEndWith(
      "/v1/ingest/tokens/ds1token123?expand=false",
    );
    expect(init?.signal).toBe(controller.signal);
  });

  test("aborting the signal rejects the pending request", async () => {
    const controller = new AbortController();
    stubFetch(
      (_input, init) =>
        new Promise((_resolve, reject) => {
          const signal = init?.signal;
          if (!signal) {
            reject(new Error("fetch called without a signal"));
            return;
          }
          signal.addEventListener("abort", () =>
            reject(new Error(String(signal.reason))),
          );
          queueMicrotask(() =>
            controller.abort(new DOMException("stalled", "TimeoutError")),
          );
        }),
    );

    const error = await getIngestToken({
      config,
      id: "ds1token123",
      signal: controller.signal,
    }).catch((e: unknown) => e);

    expect(error).toBeInstanceOf(FetchError);
    expect((error as FetchError).cause.message).toContain("stalled");
  });
});
