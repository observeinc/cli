import { afterEach, beforeEach, describe, expect, mock, test } from "bun:test";
import { createApiConfiguration } from "../api-config";
import { IngestPipelinesApi } from "../generated";
import { createPipelineVersion } from "./create-pipeline-version";
import { deletePipelineVersion } from "./delete-pipeline-version";
import { parseExactJson } from "./exact-json";
import { getPipelineVersion } from "./get-pipeline-version";
import { listPipelineVersions } from "./list-pipeline-versions";
import { previewPipeline } from "./preview-pipeline";

const config = { customerId: "123", token: "tok", domain: "observeinc.com" };
const BASE = "https://123.observeinc.com/v1/ingest/pipelines/specs";
const STAGES = '[{"kind":"Filter","filter":{"keepWhen":{"const":1.0}}}]';

const realFetch = globalThis.fetch;
const requests: { url: string; method?: string; body?: string }[] = [];
let responseBody = "";

beforeEach(() => {
  // Other test files replace ../client with mock.module, which leaks across
  // files, so pin it to a real IngestPipelinesApi here.
  void mock.module(new URL("../client.ts", import.meta.url).pathname, () => ({
    ObserveRestSDK: class {
      ingestPipelinesApi = new IngestPipelinesApi(
        createApiConfiguration(config),
      );
    },
  }));
  requests.length = 0;
  responseBody = `{"stages":${STAGES}}`;
  globalThis.fetch = ((url: string, init?: RequestInit) => {
    const { method, body } = init ?? {};
    requests.push({ url, method, body: body as string | undefined });
    return Promise.resolve(new Response(responseBody));
  }) as typeof fetch;
});

afterEach(() => {
  globalThis.fetch = realFetch;
});

describe("pipeline version requests", () => {
  test("create sends and returns the stages with their exact numbers", async () => {
    const stages = parseExactJson(STAGES) as [];
    const version = await createPipelineVersion({
      config,
      specId: "5",
      body: { version: "1.0.0", stages },
      expand: true,
    });
    expect(requests).toEqual([
      {
        url: `${BASE}/5/versions?expand=true`,
        method: "POST",
        body: `{"version":"1.0.0","stages":${STAGES}}`,
      },
    ]);
    expect(JSON.stringify(version.stages)).toBe(STAGES);
  });

  test("view returns the exact numbers", async () => {
    const version = await getPipelineVersion({
      config,
      specId: "5",
      versionId: "7",
      expand: true,
    });
    expect(requests[0]!.url).toBe(`${BASE}/5/versions/7?expand=true`);
    expect(JSON.stringify(version.stages)).toBe(STAGES);
  });

  test("list returns the exact numbers", async () => {
    responseBody = `{"versions":[{"stages":${STAGES}}]}`;
    const { versions } = await listPipelineVersions({
      config,
      specId: "5",
      orderBy: "-createdAt",
      limit: 2,
    });
    expect(requests[0]!.url).toBe(
      `${BASE}/5/versions?limit=2&orderBy=-createdAt`,
    );
    expect(JSON.stringify(versions[0]!.stages)).toBe(STAGES);
  });

  test("delete names the spec and the version", async () => {
    await deletePipelineVersion({ config, specId: "5", versionId: "7" });
    expect(requests).toMatchObject([
      { url: `${BASE}/5/versions/7`, method: "DELETE" },
    ]);
  });
});

test("preview sends the values as an array and returns exact numbers", async () => {
  responseBody = '{"rows":[{"input":{"id":9007199254740993}}]}';
  const { rows } = await previewPipeline({
    config,
    body: {
      specVersion: { id: "7" },
      binding: { id: "9" },
      predicate: { field: "service", values: ["api", "web"] },
    },
    startTime: "2026-10-01T00:00:00.000Z",
    endTime: "2026-10-01T01:00:00.000Z",
  });
  expect(requests[0]!.url).toBe(
    `${BASE}/preview?startTime=2026-10-01T00%3A00%3A00.000Z&endTime=2026-10-01T01%3A00%3A00.000Z`,
  );
  expect(JSON.stringify(rows[0]!.input)).toBe('{"id":9007199254740993}');
  expect(JSON.parse(requests[0]!.body!)).toEqual({
    specVersion: { id: "7" },
    binding: { id: "9" },
    predicate: { field: "service", values: ["api", "web"] },
  });
});
