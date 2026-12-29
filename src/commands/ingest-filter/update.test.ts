import { beforeEach, describe, expect, mock, test } from "bun:test";
import { createMockContext } from "../../test-helpers";
import type { Config } from "../../lib/config";
import type { IngestFiltersResource } from "../../rest/generated";
import type { UpdateIngestFilterDeps } from "./update";
import { update } from "./update";

const config: Config = {
  customerId: "test-customer",
  token: "test-token",
  domain: "observeinc.com",
};

const updated = { id: "f1", label: "New" } as IngestFiltersResource;

const loadConfigFn = mock(() => config);
const updateIngestFilterFn = mock(
  (
    _params: Parameters<
      NonNullable<UpdateIngestFilterDeps["updateIngestFilter"]>
    >[0],
  ) => Promise.resolve(updated),
);

const deps: UpdateIngestFilterDeps = {
  loadConfig: loadConfigFn,
  updateIngestFilter: updateIngestFilterFn,
};

describe("ingest-filter update", () => {
  beforeEach(() => {
    loadConfigFn.mockClear();
    updateIngestFilterFn.mockClear();
  });

  test("patches only the provided fields", async () => {
    const { context, stdout } = createMockContext();
    await update.call(context, { label: "New", enabled: false }, "f1", deps);

    expect(updateIngestFilterFn.mock.calls[0]![0]).toEqual({
      config,
      id: "f1",
      ingestFiltersUpdateRequest: { label: "New", enabled: false },
    });
    expect(JSON.parse(stdout.join(""))).toEqual(updated);
  });

  test("a drop rate of 0 is still sent", async () => {
    const { context } = createMockContext();
    await update.call(context, { dropRate: 0 }, "f1", deps);

    expect(
      updateIngestFilterFn.mock.calls[0]![0].ingestFiltersUpdateRequest,
    ).toEqual({ dropRate: 0 });
  });

  test("fails when no update flags are provided", async () => {
    const { context, stderr, getExitCode } = createMockContext();
    await update.call(context, {}, "f1", deps);

    expect(getExitCode()).toBe(1);
    expect(stderr.join("")).toContain("Nothing to update");
    expect(updateIngestFilterFn).not.toHaveBeenCalled();
  });

  test("exits with code 1 on API error", async () => {
    updateIngestFilterFn.mockImplementationOnce(() =>
      Promise.reject(new Error("Forbidden")),
    );
    const { context, stderr, getExitCode } = createMockContext();
    await update.call(context, { label: "New" }, "f1", deps);

    expect(getExitCode()).toBe(1);
    expect(stderr.join("")).toContain("Forbidden");
  });
});
