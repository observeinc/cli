import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  mock,
  test,
} from "bun:test";
import type { Config } from "../../lib/config";
import { createApiConfiguration } from "../api-config";
import { IngestPipelinesApi } from "../generated";

const config: Config = {
  customerId: "123",
  token: "tok",
  domain: "observeinc.com",
};
const URL_BASE = "https://123.observeinc.com/v1/ingest/pipelines/bindings";
const realFetch = globalThis.fetch;

let requests: { method?: string; url: string; body: unknown }[];
let createPipelineBinding: (typeof import("./create-pipeline-binding"))["createPipelineBinding"];
let updatePipelineBinding: (typeof import("./update-pipeline-binding"))["updatePipelineBinding"];
let deletePipelineBinding: (typeof import("./delete-pipeline-binding"))["deletePipelineBinding"];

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
  ({ createPipelineBinding } = await import("./create-pipeline-binding.ts"));
  ({ updatePipelineBinding } = await import("./update-pipeline-binding.ts"));
  ({ deletePipelineBinding } = await import("./delete-pipeline-binding.ts"));
});

beforeEach(() => {
  requests = [];
  globalThis.fetch = ((url: string, init?: RequestInit) => {
    const body = init?.body as string | undefined;
    requests.push({
      method: init?.method,
      url,
      body: body === undefined ? undefined : JSON.parse(body),
    });
    return Promise.resolve(
      new Response(JSON.stringify({ id: "41300001" }), {
        status: 202,
        headers: { "content-type": "application/json" },
      }),
    );
  }) as unknown as typeof fetch;
});

afterEach(() => {
  globalThis.fetch = realFetch;
});

describe("pipeline binding requests", () => {
  test("a create sends the predicate values as an array", async () => {
    const body = {
      label: "Shop logs",
      specVersion: { id: "41200007" },
      predicate: { field: "serviceName", values: ["cart", "checkout"] },
      pipelineDataset: { id: "41100020" },
    };
    await createPipelineBinding({ config, body, expand: true });
    expect(requests).toEqual([
      { method: "POST", url: `${URL_BASE}?expand=true`, body },
    ]);
  });

  test("an update sends the values as an array and keeps nulls", async () => {
    const body = {
      description: null,
      copyTo: null,
      predicate: { values: ["cart"] },
    };
    await updatePipelineBinding({ config, id: "41300001", body, expand: true });
    expect(requests).toEqual([
      { method: "PATCH", url: `${URL_BASE}/41300001?expand=true`, body },
    ]);
  });

  test("a delete returns the binding of the 202 response", async () => {
    const binding = await deletePipelineBinding({ config, id: "41300001" });
    expect(binding.id).toBe("41300001");
    expect(requests).toEqual([
      { method: "DELETE", url: `${URL_BASE}/41300001`, body: undefined },
    ]);
  });
});
