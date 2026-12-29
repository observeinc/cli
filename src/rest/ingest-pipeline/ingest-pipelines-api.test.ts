import { afterAll, beforeAll, describe, expect, mock, test } from "bun:test";
import type { Config } from "../../lib/config";
import { createApiConfiguration } from "../api-config";
import { IngestPipelinesApi, PipelineInputSchemaType } from "../generated";

const config = {
  customerId: "123",
  token: "tok",
  domain: "observeinc.com",
} as Config;

interface SentRequest {
  method?: string;
  path: string;
  query: Record<string, string>;
  body: unknown;
}

const realFetch = globalThis.fetch;
let requests: SentRequest[] = [];

function stubFetch(): void {
  requests = [];
  globalThis.fetch = ((input: string, init?: RequestInit) => {
    const url = new URL(input);
    requests.push({
      method: init?.method,
      path: `${url.origin}${url.pathname}`,
      query: Object.fromEntries(url.searchParams),
      body: init?.body ? JSON.parse(init.body as string) : undefined,
    });
    return Promise.resolve(
      init?.method === "DELETE"
        ? new Response(null, { status: 204 })
        : new Response(JSON.stringify({ id: "41100005", specs: [] }), {
            headers: { "Content-Type": "application/json" },
          }),
    );
  }) as unknown as typeof fetch;
}

const SPECS_URL = "https://123.observeinc.com/v1/ingest/pipelines/specs";

let listPipelineSpecs: (typeof import("./list-pipeline-specs"))["listPipelineSpecs"];
let getPipelineSpec: (typeof import("./get-pipeline-spec"))["getPipelineSpec"];
let createPipelineSpec: (typeof import("./create-pipeline-spec"))["createPipelineSpec"];
let updatePipelineSpec: (typeof import("./update-pipeline-spec"))["updatePipelineSpec"];
let deletePipelineSpec: (typeof import("./delete-pipeline-spec"))["deletePipelineSpec"];

beforeAll(async () => {
  // Other test files replace ../client with mock.module, which leaks across
  // files, so pin it to a real IngestPipelinesApi here.
  void mock.module(new URL("../client.ts", import.meta.url).pathname, () => ({
    ObserveRestSDK: class {
      ingestPipelinesApi = new IngestPipelinesApi(
        createApiConfiguration(config),
      );
    },
  }));
  ({ listPipelineSpecs } = await import("./list-pipeline-specs.ts"));
  ({ getPipelineSpec } = await import("./get-pipeline-spec.ts"));
  ({ createPipelineSpec } = await import("./create-pipeline-spec.ts"));
  ({ updatePipelineSpec } = await import("./update-pipeline-spec.ts"));
  ({ deletePipelineSpec } = await import("./delete-pipeline-spec.ts"));
});

afterAll(() => {
  globalThis.fetch = realFetch;
});

describe("pipeline spec requests", () => {
  test("list sends every parameter on the query string", async () => {
    stubFetch();
    await listPipelineSpecs({
      config,
      filter: 'inputSchemaType == "OtelLogs"',
      orderBy: "-updatedAt",
      limit: 10,
      offset: 20,
      expand: true,
    });
    expect(requests).toEqual([
      {
        method: "GET",
        path: SPECS_URL,
        query: {
          filter: 'inputSchemaType == "OtelLogs"',
          orderBy: "-updatedAt",
          limit: "10",
          offset: "20",
          expand: "true",
        },
        body: undefined,
      },
    ]);
  });

  test("get reads one spec by id", async () => {
    stubFetch();
    await getPipelineSpec({ config, id: "41100005", expand: true });
    expect(requests).toEqual([
      {
        method: "GET",
        path: `${SPECS_URL}/41100005`,
        query: { expand: "true" },
        body: undefined,
      },
    ]);
  });

  test("create posts the body", async () => {
    stubFetch();
    await createPipelineSpec({
      config,
      body: {
        name: "app/logs",
        inputSchemaType: PipelineInputSchemaType.OtelLogs,
      },
      expand: true,
    });
    expect(requests).toEqual([
      {
        method: "POST",
        path: SPECS_URL,
        query: { expand: "true" },
        body: { name: "app/logs", inputSchemaType: "OtelLogs" },
      },
    ]);
  });

  test("update patches a null description and nothing else", async () => {
    stubFetch();
    await updatePipelineSpec({
      config,
      id: "41100005",
      body: { description: null },
      expand: true,
    });
    expect(requests).toEqual([
      {
        method: "PATCH",
        path: `${SPECS_URL}/41100005`,
        query: { expand: "true" },
        body: { description: null },
      },
    ]);
  });

  test("delete removes one spec by id", async () => {
    stubFetch();
    await deletePipelineSpec({ config, id: "41100005" });
    expect(requests).toEqual([
      {
        method: "DELETE",
        path: `${SPECS_URL}/41100005`,
        query: {},
        body: undefined,
      },
    ]);
  });
});
