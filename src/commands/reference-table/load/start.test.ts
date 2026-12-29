import { beforeEach, describe, expect, mock, test } from "bun:test";
import { createMockContext, suppressAnsiColor } from "../../../test-helpers";
import { FEATURE_NOT_ENABLED_MESSAGE } from "../../../lib/format-error";
import {
  type DatasetResource,
  ReferenceTablesLoadOperation,
  ReferenceTablesLoadRequestMode,
} from "../../../rest/generated";
import type { createReferenceTableLoad } from "../../../rest/reference-table/create-reference-table-load";
import type { getReferenceTableLoad } from "../../../rest/reference-table/get-reference-table-load";
import type { listReferenceTables } from "../../../rest/reference-table/list-reference-tables";
import type { DatasetQueryOutputQueryVariables } from "../../../gql/generated/graphql";
import { query } from "../../query";
import { start } from "./start";
import {
  apiError,
  failedLoad,
  fakeClock,
  loadConfigStub,
  pendingLoad,
  runningLoad,
  succeededLoad,
} from "./test-fixtures";

suppressAnsiColor();

const { Create, Replace, Append, Upsert } = ReferenceTablesLoadRequestMode;

const createFn = mock<typeof createReferenceTableLoad>();
const getFn = mock<typeof getReferenceTableLoad>();
const listFn = mock<typeof listReferenceTables>();
let clock = fakeClock();

function deps() {
  return {
    loadConfig: loadConfigStub,
    createReferenceTableLoad: createFn,
    getReferenceTableLoad: getFn,
    listReferenceTables: listFn,
    now: clock.now,
  };
}

const opal = {
  input: ["41000123"],
  pipeline: "pick_col sku, price",
  start: "2026-12-01T00:00:00Z",
  end: "2026-12-02T00:00:00Z",
};

function sentBody() {
  const call = createFn.mock.calls[0];
  if (!call) throw new Error("expected a load to be started");
  return call[0].body;
}

describe("reference-table load start", () => {
  beforeEach(() => {
    createFn.mockReset();
    createFn.mockImplementation(() => Promise.resolve(pendingLoad()));
    getFn.mockReset();
    getFn.mockImplementation(() => Promise.resolve(succeededLoad()));
    listFn.mockReset();
    listFn.mockImplementation(() =>
      Promise.resolve({ totalCount: 0, referenceTables: [] }),
    );
    loadConfigStub.mockClear();
    clock = fakeClock();
  });

  test("starts a Create load of the query result", async () => {
    const { context, getExitCode } = createMockContext();
    await start.call(
      context,
      {
        mode: Create,
        name: "Prices",
        primaryKey: ["sku"],
        description: "list prices",
        ...opal,
        input: ["41000123", "41000124", "41000123"],
      },
      deps(),
    );

    expect(getExitCode()).toBeUndefined();
    const body: unknown = sentBody();
    expect(body).toEqual({
      mode: "Create",
      name: "Prices",
      primaryKey: ["sku"],
      description: "list prices",
      startTime: "2026-12-01T00:00:00.000Z",
      endTime: "2026-12-02T00:00:00.000Z",
      query: {
        stages: [
          {
            id: "main",
            input: [
              { inputName: "41000123", dataset: { id: "41000123" } },
              { inputName: "41000124", dataset: { id: "41000124" } },
            ],
            pipeline: "pick_col sku, price",
          },
        ],
        opalVersion: "v2026_09_30",
      },
    });
    expect(listFn).not.toHaveBeenCalled();
  });

  test("runs the query over the last hour by default, as observe query does", async () => {
    const { context } = createMockContext();
    await start.call(
      context,
      { mode: Create, name: "Prices", input: ["41000123"] },
      deps(),
    );
    const { startTime, endTime } = sentBody();
    expect(Date.parse(endTime) - Date.parse(startTime)).toBe(60 * 60 * 1000);
  });

  test("sends the OPAL version observe query runs", async () => {
    let queryVariables: DatasetQueryOutputQueryVariables | undefined;
    await query.call(
      createMockContext().context,
      { input: ["41000123"], limit: 1 },
      {
        loadConfig: loadConfigStub,
        getDataset: ({ id }) => Promise.resolve({ id } as DatasetResource),
        datasetQueryOutput: ({ variables }) => {
          queryVariables = variables;
          return Promise.resolve([]);
        },
      },
    );
    await start.call(
      createMockContext().context,
      { mode: Create, name: "Prices", input: ["41000123"] },
      deps(),
    );
    expect(queryVariables).toBeDefined();
    expect(String(sentBody().query.opalVersion)).toBe(
      String(queryVariables?.opalVersion),
    );
  });

  test("writes into --table-id without looking the table up", async () => {
    const { context } = createMockContext();
    await start.call(
      context,
      { mode: Replace, tableId: "41000001", allowSchemaChange: true, ...opal },
      deps(),
    );
    const body = sentBody();
    expect(body.referenceTableId).toBe("41000001");
    expect(body.allowSchemaChange).toBe(true);
    expect(body.name).toBeUndefined();
    expect(listFn).not.toHaveBeenCalled();
  });

  test("writes into the table whose name is exactly --name", async () => {
    listFn.mockImplementationOnce(() =>
      Promise.resolve({
        totalCount: 2,
        referenceTables: [
          { id: "41000009", name: "Prices 2025" },
          { id: "41000001", name: "Prices" },
        ],
      }),
    );
    const { context } = createMockContext();
    await start.call(
      context,
      { mode: Upsert, name: "Prices", ...opal },
      deps(),
    );
    expect(listFn.mock.calls[0]![0].name).toBe("Prices");
    const body = sentBody();
    expect(body.referenceTableId).toBe("41000001");
    expect(body.name).toBeUndefined();
  });

  test("reads every page of name matches", async () => {
    listFn
      .mockImplementationOnce(() =>
        Promise.resolve({
          totalCount: 2,
          referenceTables: [{ id: "41000009", name: "Prices 2025" }],
        }),
      )
      .mockImplementationOnce(() =>
        Promise.resolve({
          totalCount: 2,
          referenceTables: [{ id: "41000001", name: "Prices" }],
        }),
      );
    const { context } = createMockContext();
    await start.call(
      context,
      { mode: Append, name: "Prices", ...opal },
      deps(),
    );
    expect(listFn.mock.calls.map((c) => c[0].offset)).toEqual([0, 1]);
    expect(sentBody().referenceTableId).toBe("41000001");
  });

  test("starts no load when no table has the name", async () => {
    listFn.mockImplementationOnce(() =>
      Promise.resolve({
        totalCount: 1,
        referenceTables: [{ id: "41000009", name: "Prices 2025" }],
      }),
    );
    const { context, stderr, getExitCode } = createMockContext();
    await start.call(
      context,
      { mode: Upsert, name: "Prices", ...opal },
      deps(),
    );
    expect(getExitCode()).toBe(1);
    expect(stderr.join("")).toContain('No reference table is named "Prices"');
    expect(createFn).not.toHaveBeenCalled();
  });

  test.each([
    ["Create without --name", { mode: Create }, "--name"],
    [
      "Create with --table-id",
      { mode: Create, name: "Prices", tableId: "41000001" },
      "--table-id",
    ],
    [
      "Create with --allow-schema-change",
      { mode: Create, name: "Prices", allowSchemaChange: true },
      "--allow-schema-change",
    ],
    [
      "Append with --allow-schema-change",
      { mode: Append, tableId: "41000001", allowSchemaChange: true },
      "--allow-schema-change",
    ],
    [
      "Replace with --primary-key",
      { mode: Replace, tableId: "41000001", primaryKey: ["sku"] },
      "--primary-key",
    ],
    [
      "Upsert with --description",
      { mode: Upsert, name: "Prices", description: "d" },
      "--description",
    ],
    [
      "both --name and --table-id",
      { mode: Upsert, name: "Prices", tableId: "41000001" },
      "--table-id",
    ],
    ["neither --name nor --table-id", { mode: Append }, "--table-id"],
    [
      "--timeout without --wait",
      { mode: Create, name: "Prices", timeout: "5m" },
      "--timeout",
    ],
    [
      "a --timeout that is not a duration",
      { mode: Create, name: "Prices", wait: true, timeout: "soon" },
      "--timeout",
    ],
    [
      "--interval with --start",
      { mode: Create, name: "Prices", interval: "1h" },
      "--interval",
    ],
    ["no --input", { mode: Create, name: "Prices", input: [] }, "--input"],
  ])("rejects %s before any request", async (_, flags, flag) => {
    const { context, stderr, getExitCode } = createMockContext();
    await start.call(context, { ...opal, ...flags }, deps());
    expect(getExitCode()).toBe(1);
    expect(stderr.join("")).toContain(flag);
    expect(loadConfigStub).not.toHaveBeenCalled();
    expect(listFn).not.toHaveBeenCalled();
    expect(createFn).not.toHaveBeenCalled();
  });

  test("without --wait, prints the pending load and how to follow it", async () => {
    const { context, stdout, getExitCode } = createMockContext();
    await start.call(
      context,
      { mode: Create, name: "Prices", ...opal },
      deps(),
    );
    expect(getExitCode()).toBeUndefined();
    const out = stdout.join("");
    expect(out).toContain('Load 7001 is Pending: Create "Prices".');
    expect(out).toContain("observe reference-table load view 7001 --wait");
    expect(getFn).not.toHaveBeenCalled();
  });

  test("--wait follows the load until it succeeds", async () => {
    getFn
      .mockImplementationOnce(() => Promise.resolve(runningLoad()))
      .mockImplementationOnce(() => Promise.resolve(succeededLoad()));
    const { context, stdout, getExitCode } = createMockContext();
    await start.call(
      context,
      { mode: Create, name: "Prices", ...opal, wait: true },
      deps(),
    );
    expect(getExitCode()).toBeUndefined();
    expect(
      getFn.mock.calls.map((c) => [c[0].loadId, c[0].waitSeconds]),
    ).toEqual([
      ["7001", 30],
      ["7001", 30],
    ]);
    expect(stdout.join("")).toContain(
      'Created reference table "Prices" (41000001) with 3 rows.',
    );
  });

  test("--wait exits 1 when the load fails", async () => {
    getFn.mockImplementationOnce(() =>
      Promise.resolve(
        failedLoad({ type: "query_failed", message: "column sku not found" }),
      ),
    );
    const { context, stderr, getExitCode } = createMockContext();
    await start.call(
      context,
      { mode: Create, name: "Prices", ...opal, wait: true },
      deps(),
    );
    expect(getExitCode()).toBe(1);
    expect(stderr.join("")).toContain(
      "Load 7001 failed (query_failed): column sku not found",
    );
  });

  test("--wait stops at --timeout, exits 1 and says the load goes on", async () => {
    getFn.mockImplementation(({ waitSeconds }) => {
      clock.advance((waitSeconds ?? 0) * 1000);
      return Promise.resolve(runningLoad());
    });
    const { context, stderr, getExitCode } = createMockContext();
    await start.call(
      context,
      { mode: Create, name: "Prices", ...opal, wait: true, timeout: "45s" },
      deps(),
    );
    expect(getExitCode()).toBe(1);
    const err = stderr.join("");
    expect(err).toContain("still Running after 45s");
    expect(err).toContain("observe reference-table load view 7001 --wait");
  });

  test("--wait asks the server to hold each request for what is left of --timeout", async () => {
    const waits: (number | undefined)[] = [];
    getFn.mockImplementation(({ waitSeconds }) => {
      waits.push(waitSeconds);
      clock.advance((waitSeconds ?? 0) * 1000);
      return Promise.resolve(runningLoad());
    });
    const { context } = createMockContext();
    await start.call(
      context,
      { mode: Create, name: "Prices", ...opal, wait: true, timeout: "45s" },
      deps(),
    );
    expect(waits).toEqual([30, 15]);
  });

  test("a failure while waiting still names the load to follow", async () => {
    getFn.mockImplementationOnce(() =>
      Promise.reject(new Error("socket hang up")),
    );
    const { context, stderr, getExitCode } = createMockContext();
    await start.call(
      context,
      { mode: Append, tableId: "41000001", ...opal, wait: true },
      deps(),
    );
    expect(getExitCode()).toBe(1);
    const err = stderr.join("");
    expect(err).toContain("socket hang up");
    expect(err).toContain("observe reference-table load view 7001 --wait");
  });

  test("--json prints the whole final load and nothing else", async () => {
    const final = succeededLoad({
      operation: ReferenceTablesLoadOperation.Upsert,
      warnings: [{ type: "metadata_update_failed", message: "retry later" }],
    });
    getFn.mockImplementationOnce(() => Promise.resolve(final));
    const { context, stdout, stderr, getExitCode } = createMockContext();
    await start.call(
      context,
      { mode: Upsert, tableId: "41000001", ...opal, wait: true, json: true },
      deps(),
    );
    expect(getExitCode()).toBeUndefined();
    expect(JSON.parse(stdout.join(""))).toEqual(
      JSON.parse(JSON.stringify(final)),
    );
    expect(stderr.join("")).toContain("Waiting for load 7001");
  });

  test("when the API is off, says the feature is not enabled", async () => {
    createFn.mockImplementationOnce(() =>
      Promise.reject(
        apiError(403, "feature_not_enabled", "reference_table_from_query"),
      ),
    );
    const { context, stderr, getExitCode } = createMockContext();
    await start.call(
      context,
      { mode: Create, name: "Prices", ...opal },
      deps(),
    );
    expect(getExitCode()).toBe(1);
    expect(stderr.join("")).toContain(FEATURE_NOT_ENABLED_MESSAGE);
  });

  test("shows the server's reason when it refuses the load", async () => {
    createFn.mockImplementationOnce(() =>
      Promise.reject(
        apiError(409, "load_in_progress", "the table already has a load"),
      ),
    );
    const { context, stderr, getExitCode } = createMockContext();
    await start.call(
      context,
      { mode: Replace, tableId: "41000001", ...opal },
      deps(),
    );
    expect(getExitCode()).toBe(1);
    expect(stderr.join("")).toContain("the table already has a load");
  });
});
