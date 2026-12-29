import { beforeEach, describe, expect, mock, test } from "bun:test";
import { createMockContext } from "../../test-helpers";
import type { Config } from "../../lib/config";
import type { IngestFiltersResource } from "../../rest/generated";
import type { CreateIngestFilterDeps } from "./create";
import { create } from "./create";
import { parseDatasetId, parseDropRate } from "./parsers";

const config: Config = {
  customerId: "test-customer",
  token: "test-token",
  domain: "observeinc.com",
};

const created = { id: "f1", label: "Drop noisy" } as IngestFiltersResource;

const loadConfigFn = mock(() => config);
const createIngestFilterFn = mock(
  (
    _params: Parameters<
      NonNullable<CreateIngestFilterDeps["createIngestFilter"]>
    >[0],
  ) => Promise.resolve(created),
);

const deps: CreateIngestFilterDeps = {
  loadConfig: loadConfigFn,
  createIngestFilter: createIngestFilterFn,
};

describe("ingest-filter create", () => {
  beforeEach(() => {
    loadConfigFn.mockClear();
    createIngestFilterFn.mockClear();
  });

  test("creates a filter and prints it as JSON", async () => {
    const { context, stdout } = createMockContext();
    await create.call(
      context,
      {
        label: "Drop noisy",
        dataset: 41000001,
        pipeline: "filter true",
        description: "d",
        dropRate: 0.25,
        enabled: false,
      },
      deps,
    );

    expect(createIngestFilterFn.mock.calls[0]![0]).toEqual({
      config,
      ingestFiltersCreateRequest: {
        label: "Drop noisy",
        sourceDataset: { id: "41000001" },
        pipeline: "filter true",
        description: "d",
        dropRate: 0.25,
        enabled: false,
      },
    });
    expect(JSON.parse(stdout.join(""))).toEqual(created);
  });

  test("exits with code 1 on API error", async () => {
    createIngestFilterFn.mockImplementationOnce(() =>
      Promise.reject(new Error("Bad request")),
    );
    const { context, stderr, getExitCode } = createMockContext();
    await create.call(
      context,
      { label: "x", dataset: 1, pipeline: "filter true" },
      deps,
    );

    expect(getExitCode()).toBe(1);
    expect(stderr.join("")).toContain("Bad request");
  });

  test("parseDatasetId accepts only positive integers", () => {
    expect(parseDatasetId("41000001")).toBe(41000001);
    expect(() => parseDatasetId("0")).toThrow("positive integer");
    expect(() => parseDatasetId("-3")).toThrow("positive integer");
    expect(() => parseDatasetId("abc")).toThrow("positive integer");
    expect(() => parseDatasetId("1.5")).toThrow("positive integer");
  });

  test("parseDropRate accepts numbers in [0, 1]", () => {
    expect(parseDropRate("0")).toBe(0);
    expect(parseDropRate("0.5")).toBe(0.5);
    expect(parseDropRate("1")).toBe(1);
    expect(() => parseDropRate("1.1")).toThrow("between 0 and 1");
    expect(() => parseDropRate("-0.1")).toThrow("between 0 and 1");
    expect(() => parseDropRate("abc")).toThrow("between 0 and 1");
  });
});
