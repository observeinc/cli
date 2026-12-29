import { beforeEach, describe, expect, mock, test } from "bun:test";
import { createMockContext, suppressAnsiColor } from "../../test-helpers";
import type { Config } from "../../lib/config";
import {
  DatasetContentType,
  type IngestFiltersResource,
} from "../../rest/generated";
import type { ListIngestFilterDeps } from "./list";
import { list, parseLimit } from "./list";

const config: Config = {
  customerId: "test-customer",
  token: "test-token",
  domain: "observeinc.com",
};

function filter(id: string, label: string): IngestFiltersResource {
  return {
    id,
    label,
    description: null,
    iconUrl: null,
    sourceDataset: { id: "41000001" },
    pipeline: "filter true",
    layout: null,
    dropRate: 0.5,
    enabled: true,
    managedBy: null,
    createdBy: { id: "1" },
    createdAt: "2026-01-01T00:00:00Z",
    updatedBy: { id: "1" },
    updatedAt: "2026-01-02T00:00:00Z",
  };
}

const ingestFilters = [filter("f1", "Drop noisy"), filter("f2", "Drop debug")];

const loadConfigFn = mock(() => config);
const listIngestFiltersFn = mock(
  (
    _params: Parameters<
      NonNullable<ListIngestFilterDeps["listIngestFilters"]>
    >[0],
  ) => Promise.resolve({ ingestFilters, meta: { totalCount: 12 } }),
);

const deps: ListIngestFilterDeps = {
  loadConfig: loadConfigFn,
  listIngestFilters: listIngestFiltersFn,
};

suppressAnsiColor();

describe("ingest-filter list", () => {
  beforeEach(() => {
    loadConfigFn.mockClear();
    listIngestFiltersFn.mockClear();
  });

  test("forwards pagination and expansion", async () => {
    const { context } = createMockContext();
    await list.call(
      context,
      { limit: 25, offset: 50, expand: true, json: true },
      deps,
    );

    expect(listIngestFiltersFn.mock.calls[0]![0]).toMatchObject({
      config,
      offset: 50,
      limit: 25,
      expand: true,
    });
  });

  test("combines match, dataset and enabled into one CEL filter", async () => {
    const { context } = createMockContext();
    await list.call(
      context,
      { limit: 100, match: "noisy", dataset: "41000001", enabled: false },
      deps,
    );

    expect(listIngestFiltersFn.mock.calls[0]![0].filter).toBe(
      String.raw`(label.matches("(?i)noisy")) && (sourceDataset.id == 41000001) && (enabled == false)`,
    );
  });

  test("sends no filter by default", async () => {
    const { context } = createMockContext();
    await list.call(context, { limit: 100 }, deps);

    expect(listIngestFiltersFn.mock.calls[0]![0].filter).toBeUndefined();
  });

  test("renders a table with dataset, drop rate and status", async () => {
    listIngestFiltersFn.mockImplementationOnce(() =>
      Promise.resolve({
        ingestFilters: [
          {
            ...filter("f1", "Drop noisy"),
            enabled: false,
            sourceDataset: {
              id: "41000001",
              record: {
                label: "Logs",
                description: "",
                iconUrl: "",
                contentType: DatasetContentType.Log,
              },
            },
          },
        ],
        meta: { totalCount: 1 },
      }),
    );
    const { context, stdout } = createMockContext();
    await list.call(context, { limit: 100 }, deps);

    const output = stdout.join("");
    expect(output).toContain("Drop noisy");
    expect(output).toContain("Logs");
    expect(output).toContain("50%");
    expect(output).toContain("disabled");
    expect(output).toContain("PIPELINE");
  });

  test("--json emits the raw array without status chatter", async () => {
    const { context, stdout } = createMockContext();
    await list.call(context, { limit: 100, json: true }, deps);

    expect(JSON.parse(stdout.join(""))).toEqual(ingestFilters);
    expect(stdout.join("")).not.toContain("Fetching");
  });

  test("--format csv emits the raw fields", async () => {
    const { context, stdout } = createMockContext();
    await list.call(context, { limit: 100, format: "csv" }, deps);

    expect(stdout.join("")).toContain("id,label");
  });

  test("formats partial drop rates without rounding to 0% or 100%", async () => {
    listIngestFiltersFn.mockImplementationOnce(() =>
      Promise.resolve({
        ingestFilters: [
          { ...filter("f1", "Zero"), dropRate: 0 },
          { ...filter("f2", "Full"), dropRate: 1 },
          { ...filter("f3", "Tiny"), dropRate: 1e-9 },
          { ...filter("f4", "Near zero"), dropRate: 0.001 },
          { ...filter("f5", "Eighth"), dropRate: 0.125 },
          { ...filter("f6", "Fourteen"), dropRate: 0.14 },
          { ...filter("f7", "Near full"), dropRate: 0.999 },
          { ...filter("f8", "Ultra near full"), dropRate: 0.99995 },
        ],
        meta: { totalCount: 8 },
      }),
    );
    const { context, stdout } = createMockContext();
    await list.call(context, { limit: 100 }, deps);

    const lines = stdout.join("").split("\n");
    const rowFor = (label: string) =>
      lines.find((line) => line.includes(label)) ?? "";
    expect(rowFor("Zero")).toMatch(/\b0%/);
    expect(rowFor("Zero")).not.toContain("100%");
    expect(rowFor("Full")).toContain("100%");
    expect(rowFor("Tiny")).toContain("<0.01%");
    expect(rowFor("Near zero")).toContain("0.1%");
    expect(rowFor("Eighth")).toContain("12.5%");
    expect(rowFor("Fourteen")).toContain("14%");
    expect(rowFor("Near full")).toContain("99.9%");
    expect(rowFor("Ultra near full")).toContain(">99.99%");
  });

  test("flattens multi-line pipelines onto a single table row", async () => {
    listIngestFiltersFn.mockImplementationOnce(() =>
      Promise.resolve({
        ingestFilters: [
          {
            ...filter("f1", "ML"),
            sourceDataset: { id: "1" },
            pipeline: "a\nb",
          },
        ],
        meta: { totalCount: 1 },
      }),
    );
    const { context, stdout } = createMockContext();
    await list.call(context, { limit: 100 }, deps);

    const dataLines = stdout
      .join("")
      .split("\n")
      .filter((line) => line.includes("ML") || line.trim() === "b");
    expect(dataLines).toHaveLength(1);
    expect(dataLines[0]).toContain("a b");
  });

  test("prints a pagination hint when more results exist", async () => {
    const { context, stdout } = createMockContext();
    await list.call(context, { limit: 10, offset: 4 }, deps);

    expect(stdout.join("")).toContain("--offset 6");
  });

  test("omits the pagination hint on an exact fit", async () => {
    listIngestFiltersFn.mockImplementationOnce(() =>
      Promise.resolve({ ingestFilters, meta: { totalCount: 2 } }),
    );
    const { context, stdout } = createMockContext();
    await list.call(context, { limit: 2 }, deps);

    expect(stdout.join("")).not.toContain("--offset");
  });

  test("handles unknown totalCount with a full page and a partial page", async () => {
    listIngestFiltersFn.mockImplementationOnce(() =>
      Promise.resolve({ ingestFilters, meta: { totalCount: -1 } }),
    );
    const full = createMockContext();
    await list.call(full.context, { limit: 2 }, deps);

    const fullOut = full.stdout.join("");
    expect(fullOut).toContain("Found 2 ingest filter(s):");
    expect(fullOut).not.toContain("-1 total");
    expect(fullOut).toContain("--offset 2");

    listIngestFiltersFn.mockImplementationOnce(() =>
      Promise.resolve({ ingestFilters, meta: { totalCount: -1 } }),
    );
    const partial = createMockContext();
    await list.call(partial.context, { limit: 10 }, deps);

    const partialOut = partial.stdout.join("");
    expect(partialOut).toContain("Found 2 ingest filter(s):");
    expect(partialOut).not.toContain("-1 total");
    expect(partialOut).not.toContain("--offset");
  });

  test("warns on empty results", async () => {
    listIngestFiltersFn.mockImplementationOnce(() =>
      Promise.resolve({ ingestFilters: [], meta: { totalCount: 0 } }),
    );
    const { context, stdout } = createMockContext();
    await list.call(context, { limit: 100 }, deps);

    expect(stdout.join("")).toContain("No ingest filters found.");
  });

  test("exits with code 1 on API error", async () => {
    listIngestFiltersFn.mockImplementationOnce(() =>
      Promise.reject(new Error("Forbidden")),
    );
    const { context, stderr, getExitCode } = createMockContext();
    await list.call(context, { limit: 100 }, deps);

    expect(getExitCode()).toBe(1);
    expect(stderr.join("")).toContain("Forbidden");
  });

  test("parseLimit rejects values outside 1-1000", () => {
    expect(parseLimit("1000")).toBe(1000);
    expect(() => parseLimit("0")).toThrow("between 1 and 1000");
    expect(() => parseLimit("1001")).toThrow("between 1 and 1000");
    expect(() => parseLimit("1.5")).toThrow("between 1 and 1000");
  });
});
