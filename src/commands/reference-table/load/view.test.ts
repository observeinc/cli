import { beforeEach, describe, expect, mock, test } from "bun:test";
import { createMockContext, suppressAnsiColor } from "../../../test-helpers";
import { FEATURE_NOT_ENABLED_MESSAGE } from "../../../lib/format-error";
import { ReferenceTablesLoadOperation } from "../../../rest/generated";
import type { getReferenceTableLoad } from "../../../rest/reference-table/get-reference-table-load";
import type { ReferenceTableLoad } from "../../../rest/reference-table/load";
import { view } from "./view";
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

const { Create, Replace, Append, Upsert } = ReferenceTablesLoadOperation;
const table = { id: "41000001" };

const getFn = mock<typeof getReferenceTableLoad>();
let clock = fakeClock();

function deps() {
  return {
    loadConfig: loadConfigStub,
    getReferenceTableLoad: getFn,
    now: clock.now,
  };
}

async function viewLoad(load: ReferenceTableLoad, flags = {}) {
  getFn.mockImplementationOnce(() => Promise.resolve(load));
  const mockContext = createMockContext();
  await view.call(mockContext.context, flags, "7001", deps());
  return {
    stdout: mockContext.stdout.join(""),
    stderr: mockContext.stderr.join(""),
    exitCode: mockContext.getExitCode(),
  };
}

describe("reference-table load view", () => {
  beforeEach(() => {
    getFn.mockReset();
    loadConfigStub.mockClear();
    clock = fakeClock();
  });

  test.each([
    [
      "a pending Create",
      pendingLoad(),
      'Load 7001 is Pending: Create "Prices".',
    ],
    [
      "a running Upsert",
      runningLoad({ operation: Upsert, referenceTable: table }),
      'Load 7001 is Running: Upsert into "Prices" (41000001).',
    ],
    [
      "a running Append",
      runningLoad({ operation: Append, referenceTable: table }),
      'Load 7001 is Running: Append to "Prices" (41000001).',
    ],
    [
      "a Create that succeeded",
      succeededLoad({ operation: Create }),
      'Created reference table "Prices" (41000001) with 3 rows.',
    ],
    [
      "a Replace that succeeded",
      succeededLoad({ operation: Replace, deleteCount: 2 }),
      'Replaced the rows of "Prices" (41000001): 3 rows written, 2 rows removed.',
    ],
    [
      "a Replace that changed the schema",
      succeededLoad({ operation: Replace, deleteCount: null }),
      'Replaced the rows of "Prices" (41000001) with 3 rows.',
    ],
    [
      "an Append that succeeded",
      succeededLoad({ operation: Append, upsertCount: 1 }),
      'Appended 1 row to "Prices" (41000001).',
    ],
    [
      "an Upsert that succeeded",
      succeededLoad({ operation: Upsert }),
      'Upserted 3 rows into "Prices" (41000001).',
    ],
  ])("describes %s", async (_, load, line) => {
    const { stdout, exitCode } = await viewLoad(load);
    expect(stdout).toContain(line);
    expect(exitCode).toBeUndefined();
  });

  test("a failed load exits 1 with the error type and message", async () => {
    const { stderr, exitCode } = await viewLoad(
      failedLoad({
        type: "partial_result",
        message: "Logs is not accelerated",
      }),
    );
    expect(exitCode).toBe(1);
    expect(stderr).toContain(
      "Load 7001 failed (partial_result): Logs is not accelerated",
    );
    expect(stderr).not.toContain("retry");
  });

  test("an interrupted Append warns that a retry can add the rows twice", async () => {
    const { stderr } = await viewLoad(
      failedLoad(
        { type: "interrupted", message: "the server stopped" },
        { operation: Append, referenceTable: table },
      ),
    );
    expect(stderr).toContain("add them twice");
  });

  test("an interrupted Upsert says it is safe to retry", async () => {
    const { stderr } = await viewLoad(
      failedLoad(
        { type: "write_outcome_unknown", message: "no commit status" },
        { operation: Upsert, referenceTable: table },
      ),
    );
    expect(stderr).toContain("safe to retry");
  });

  test("prints the load's warnings", async () => {
    const { stdout } = await viewLoad(
      succeededLoad({
        operation: Upsert,
        warnings: [
          { type: "metadata_update_failed", message: "could not update" },
        ],
      }),
    );
    expect(stdout).toContain("metadata_update_failed: could not update");
  });

  test("--json prints the whole load", async () => {
    const load = failedLoad({ type: "query_failed", message: "bad column" });
    const { stdout, exitCode } = await viewLoad(load, { json: true });
    expect(JSON.parse(stdout)).toEqual(JSON.parse(JSON.stringify(load)));
    expect(exitCode).toBe(1);
  });

  test("--wait follows the load until it fails", async () => {
    getFn
      .mockImplementationOnce(() => Promise.resolve(pendingLoad()))
      .mockImplementationOnce(() => Promise.resolve(runningLoad()))
      .mockImplementationOnce(() =>
        Promise.resolve(
          failedLoad({ type: "query_timeout", message: "took too long" }),
        ),
      );
    const { context, stderr, getExitCode } = createMockContext();
    await view.call(context, { wait: true }, "7001", deps());
    expect(getFn.mock.calls.map((c) => c[0].waitSeconds)).toEqual([
      undefined,
      30,
      30,
    ]);
    expect(getExitCode()).toBe(1);
    expect(stderr.join("")).toContain("query_timeout");
  });

  test("--wait on a finished load reads it once", async () => {
    const { exitCode } = await viewLoad(succeededLoad(), { wait: true });
    expect(getFn).toHaveBeenCalledTimes(1);
    expect(exitCode).toBeUndefined();
  });

  test("an unknown load says how long loads are kept", async () => {
    getFn.mockImplementationOnce(() =>
      Promise.reject(apiError(404, "not_found", "load not found")),
    );
    const { context, stderr, getExitCode } = createMockContext();
    await view.call(context, {}, "7001", deps());
    expect(getExitCode()).toBe(1);
    expect(stderr.join("")).toContain("Load not found: 7001");
    expect(stderr.join("")).toContain("7 days");
  });

  test("when the API is off, says the feature is not enabled", async () => {
    getFn.mockImplementationOnce(() =>
      Promise.reject(
        apiError(403, "feature_not_enabled", "reference_table_from_query"),
      ),
    );
    const { context, stderr, getExitCode } = createMockContext();
    await view.call(context, {}, "7001", deps());
    expect(getExitCode()).toBe(1);
    expect(stderr.join("")).toContain(FEATURE_NOT_ENABLED_MESSAGE);
  });

  test("rejects --timeout without --wait before any request", async () => {
    const { context, stderr, getExitCode } = createMockContext();
    await view.call(context, { timeout: "5m" }, "7001", deps());
    expect(getExitCode()).toBe(1);
    expect(stderr.join("")).toContain("--timeout");
    expect(getFn).not.toHaveBeenCalled();
  });
});
