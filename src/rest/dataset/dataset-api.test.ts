import { describe, expect, test } from "bun:test";
import type { Config } from "../../lib/config";
import {
  Configuration,
  DatasetApi,
  type DatasetCreateRequest,
  DatasetDefinitionType,
  DatasetExistingDataMode,
} from "../generated";
import { createDataset } from "./create-dataset";
import { deleteDataset } from "./delete-dataset";
import { getDatasetDependents } from "./get-dataset-dependents";
import { updateDataset } from "./update-dataset";

const config: Config = {
  customerId: "123",
  token: "tok",
  domain: "observeinc.com",
};

interface SentRequest {
  method: string;
  url: URL;
  headers: Headers;
  body: unknown;
}

/**
 * A real generated client whose fetch records each request and answers
 * `payload`. Each test gets its own, so nothing global is replaced.
 */
function clientAnswering(payload: unknown) {
  const sent: SentRequest[] = [];
  const datasetApi = new DatasetApi(
    new Configuration({
      basePath: "https://123.observeinc.com",
      accessToken: () => Promise.resolve("123 tok"),
      fetchApi: (input, init) => {
        sent.push({
          method: init?.method ?? "GET",
          url: new URL(input instanceof Request ? input.url : input),
          headers: new Headers(init?.headers),
          body:
            typeof init?.body === "string" ? JSON.parse(init.body) : init?.body,
        });
        return Promise.resolve(
          new Response(JSON.stringify(payload), {
            headers: { "content-type": "application/json" },
          }),
        );
      },
    }),
  );
  return { sdk: { datasetApi }, sent };
}

const emptyImpact = {
  affectedDatasets: [],
  dependencyErrors: [],
  discardedData: null,
};

describe("dataset REST wrappers", () => {
  test("updateDataset keeps nulls in the merge-patch body", async () => {
    const { sdk, sent } = clientAnswering({ id: "42" });
    await updateDataset({
      config,
      sdk,
      id: "42",
      body: { description: null, icon: null },
    });
    expect(sent).toHaveLength(1);
    expect(sent[0]!.method).toBe("PATCH");
    expect(sent[0]!.url.pathname).toBe("/v1/datasets/42");
    expect(sent[0]!.body).toEqual({ description: null, icon: null });
    expect(sent[0]!.url.search).toBe("");
    expect(sent[0]!.headers.has("If-Match")).toBe(false);
  });

  test("updateDataset sends If-Match and the query parameters", async () => {
    const { sdk, sent } = clientAnswering({ id: "42" });
    await updateDataset({
      config,
      sdk,
      id: "42",
      body: { label: "Logs/renamed" },
      ifMatch: "etag-1",
      dryRun: true,
      existingData: DatasetExistingDataMode.KeepOrFail,
      computeDiscardedData: true,
    });
    const request = sent[0]!;
    expect(request.headers.get("If-Match")).toBe("etag-1");
    expect(request.url.searchParams.get("dryRun")).toBe("true");
    expect(request.url.searchParams.get("existingData")).toBe("KeepOrFail");
    expect(request.url.searchParams.get("computeDiscardedData")).toBe("true");
    expect(request.body).toEqual({ label: "Logs/renamed" });
  });

  test("deleteDataset sends If-Match and dryRun", async () => {
    const { sdk, sent } = clientAnswering(emptyImpact);
    const impact = await deleteDataset({
      config,
      sdk,
      id: "42",
      ifMatch: "etag-2",
      dryRun: true,
    });
    const request = sent[0]!;
    expect(request.method).toBe("DELETE");
    expect(request.url.pathname).toBe("/v1/datasets/42");
    expect(request.headers.get("If-Match")).toBe("etag-2");
    expect(request.url.searchParams.get("dryRun")).toBe("true");
    expect(impact).toEqual(emptyImpact);
  });

  test("deleteDataset sends neither header nor dryRun by default", async () => {
    const { sdk, sent } = clientAnswering(emptyImpact);
    await deleteDataset({ config, id: "42", sdk });
    expect(sent[0]!.headers.has("If-Match")).toBe(false);
    expect(sent[0]!.url.search).toBe("");
  });

  test("createDataset posts the body and the query parameters", async () => {
    const { sdk, sent } = clientAnswering({ id: "0" });
    const body: DatasetCreateRequest = {
      label: "Logs/derived",
      definition: {
        type: DatasetDefinitionType.Opal,
        opal: {
          outputStage: "stage",
          stages: [{ id: "stage", pipeline: ["filter true"], inputs: [] }],
        },
      },
    };
    await createDataset({
      config,
      sdk,
      body,
      dryRun: true,
      computeDiscardedData: true,
    });
    const request = sent[0]!;
    expect(request.method).toBe("POST");
    expect(request.url.pathname).toBe("/v1/datasets");
    expect(request.url.searchParams.get("dryRun")).toBe("true");
    expect(request.url.searchParams.get("computeDiscardedData")).toBe("true");
    expect(request.body).toEqual(body);
  });

  test("concurrent callers each see only their own request", async () => {
    const first = clientAnswering({ id: "1" });
    const second = clientAnswering({ id: "2" });
    const [a, b] = await Promise.all([
      updateDataset({ config, sdk: first.sdk, id: "1", body: { label: "A" } }),
      updateDataset({ config, sdk: second.sdk, id: "2", body: { label: "B" } }),
    ]);
    expect(a.id).toBe("1");
    expect(b.id).toBe("2");
    expect(first.sent.map((r) => r.body)).toEqual([{ label: "A" }]);
    expect(second.sent.map((r) => r.body)).toEqual([{ label: "B" }]);
  });

  test("getDatasetDependents sends offset and limit", async () => {
    const { sdk, sent } = clientAnswering({
      dependents: [],
      meta: { totalCount: 0 },
      dependentCounts: {},
    });
    await getDatasetDependents({
      config,
      id: "42",
      offset: 50,
      limit: 200,
      sdk,
    });
    const request = sent[0]!;
    expect(request.method).toBe("GET");
    expect(request.url.pathname).toBe("/v1/datasets/42/dependents");
    expect(request.url.searchParams.get("offset")).toBe("50");
    expect(request.url.searchParams.get("limit")).toBe("200");
  });
});
