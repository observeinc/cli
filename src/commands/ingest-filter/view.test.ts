import { beforeEach, describe, expect, mock, test } from "bun:test";
import { createMockContext, suppressAnsiColor } from "../../test-helpers";
import type { Config } from "../../lib/config";
import type { IngestFiltersResource } from "../../rest/generated";
import type { ViewIngestFilterDeps } from "./view";
import { view } from "./view";

const config: Config = {
  customerId: "test-customer",
  token: "test-token",
  domain: "observeinc.com",
};

const ingestFilter: IngestFiltersResource = {
  id: "f1",
  label: "Drop noisy",
  description: "drops noise",
  iconUrl: null,
  sourceDataset: { id: "41000001" },
  pipeline: "filter true",
  layout: null,
  dropRate: 1,
  enabled: true,
  managedBy: null,
  createdBy: { id: "1" },
  createdAt: "2026-01-01T00:00:00Z",
  updatedBy: { id: "1" },
  updatedAt: "2026-01-02T00:00:00Z",
};

const loadConfigFn = mock(() => config);
const getIngestFilterFn = mock(
  (
    _params: Parameters<
      NonNullable<ViewIngestFilterDeps["getIngestFilter"]>
    >[0],
  ) => Promise.resolve(ingestFilter),
);

const deps: ViewIngestFilterDeps = {
  loadConfig: loadConfigFn,
  getIngestFilter: getIngestFilterFn,
};

suppressAnsiColor();

describe("ingest-filter view", () => {
  beforeEach(() => {
    loadConfigFn.mockClear();
    getIngestFilterFn.mockClear();
  });

  test("gets the filter by ID and renders it", async () => {
    const { context, stdout } = createMockContext();
    await view.call(context, { expand: true }, "f1", deps);

    expect(getIngestFilterFn.mock.calls[0]![0]).toEqual({
      config,
      id: "f1",
      expand: true,
    });
    expect(stdout.join("")).toContain("Drop noisy");
    expect(stdout.join("")).toContain("filter true");
  });

  test("--json emits the raw filter without status chatter", async () => {
    const { context, stdout } = createMockContext();
    await view.call(context, { json: true }, "f1", deps);

    expect(JSON.parse(stdout.join(""))).toEqual(ingestFilter);
    expect(stdout.join("")).not.toContain("Fetching");
  });

  test("--format csv emits the raw fields", async () => {
    const { context, stdout } = createMockContext();
    await view.call(context, { format: "csv" }, "f1", deps);

    expect(stdout.join("")).toContain("label,Drop noisy");
  });

  test("exits with code 1 on API error", async () => {
    getIngestFilterFn.mockImplementationOnce(() =>
      Promise.reject(new Error("Not found")),
    );
    const { context, stderr, getExitCode } = createMockContext();
    await view.call(context, {}, "f1", deps);

    expect(getExitCode()).toBe(1);
    expect(stderr.join("")).toContain("Not found");
  });
});
