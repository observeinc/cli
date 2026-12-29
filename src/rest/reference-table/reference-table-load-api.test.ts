import { describe, expect, test } from "bun:test";
import {
  Configuration,
  OpalVersion,
  ReferenceTablesApi,
  ReferenceTablesLoadRequestMode,
} from "../generated";
import { createReferenceTableLoad } from "./create-reference-table-load";
import { getReferenceTableLoad } from "./get-reference-table-load";

const config = { customerId: "123", token: "tok", domain: "observeinc.com" };

const loadJson = {
  id: "7001",
  operation: "Append",
  status: "Pending",
  referenceTable: { id: "41000001" },
  name: "Prices",
  upsertCount: null,
  deleteCount: null,
  error: null,
  warnings: [],
  createdBy: { id: "1" },
  createdAt: "2026-12-01T00:00:00Z",
  startedAt: null,
  finishedAt: null,
};

/** A real ReferenceTablesApi whose HTTP layer answers `body` and records requests. */
function apiAnswering(status: number, body: unknown) {
  const requests: { url: URL; method?: string; body: unknown }[] = [];
  const referenceTablesApi = new ReferenceTablesApi(
    new Configuration({
      basePath: "https://123.observeinc.com",
      accessToken: () => Promise.resolve("123 tok"),
      fetchApi: (url, init) => {
        requests.push({
          url: new URL(new Request(url).url),
          method: init?.method,
          body:
            typeof init?.body === "string" ? JSON.parse(init.body) : undefined,
        });
        return Promise.resolve(
          new Response(JSON.stringify(body), {
            status,
            headers: { "content-type": "application/json" },
          }),
        );
      },
    }),
  );
  return { referenceTablesApi, requests };
}

describe("reference-table load API", () => {
  test("start posts the request as JSON, without the fields left out", async () => {
    const { referenceTablesApi, requests } = apiAnswering(202, loadJson);
    const load = await createReferenceTableLoad({
      config,
      referenceTablesApi,
      body: {
        mode: ReferenceTablesLoadRequestMode.Append,
        referenceTableId: "41000001",
        query: {
          stages: [{ id: "main", input: [{ inputName: "a" }], pipeline: "" }],
          opalVersion: OpalVersion.V20260930,
        },
        startTime: "2026-12-01T00:00:00.000Z",
        endTime: "2026-12-02T00:00:00.000Z",
        name: undefined,
        description: undefined,
      },
    });
    expect(requests).toHaveLength(1);
    expect(requests[0]!.method).toBe("POST");
    expect(requests[0]!.url.pathname).toBe("/v1/referencetable-loads");
    expect(requests[0]!.body).toEqual({
      mode: "Append",
      referenceTableId: "41000001",
      query: {
        stages: [{ id: "main", input: [{ inputName: "a" }], pipeline: "" }],
        opalVersion: "v2026_09_30",
      },
      startTime: "2026-12-01T00:00:00.000Z",
      endTime: "2026-12-02T00:00:00.000Z",
    });
    expect(Object.keys(requests[0]!.body as object)).not.toContain("name");
    expect(load).toEqual(loadJson as unknown as typeof load);
  });

  test("view asks the server to hold the request for waitSeconds", async () => {
    const { referenceTablesApi, requests } = apiAnswering(200, loadJson);
    await getReferenceTableLoad({
      config,
      referenceTablesApi,
      loadId: "7001",
      waitSeconds: 30,
    });
    expect(requests[0]!.method).toBe("GET");
    expect(requests[0]!.url.pathname).toBe("/v1/referencetable-loads/7001");
    expect(requests[0]!.url.searchParams.get("waitSeconds")).toBe("30");
  });

  test("a failed load carries its error", async () => {
    const error = { type: "query_failed", message: "bad column" };
    const { referenceTablesApi } = apiAnswering(200, {
      ...loadJson,
      status: "Failed",
      error,
    });
    const load = await getReferenceTableLoad({
      config,
      referenceTablesApi,
      loadId: "7001",
    });
    const status: string = load.status;
    expect(status).toBe("Failed");
    expect(load.error).toEqual(error);
  });

  test("a status the CLI does not know is an error, not a load to keep polling", async () => {
    const { referenceTablesApi } = apiAnswering(200, {
      ...loadJson,
      status: "Cancelled",
    });
    let thrown: unknown;
    try {
      await getReferenceTableLoad({
        config,
        referenceTablesApi,
        loadId: "7001",
      });
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toBeInstanceOf(Error);
    expect((thrown as Error).message).toContain('"Cancelled"');
  });
});
