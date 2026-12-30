import { beforeEach, describe, expect, mock, test } from "bun:test";
import { createMockContext } from "../../test-helpers";
import type { Config } from "../../lib/config";
import type { IngestFiltersResource } from "../../rest/generated";
import type { CreateIngestFilterDeps } from "./create";
import { create } from "./create";
import { parseDatasetId, parseDropRate, parsePipeline } from "./parsers";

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
        dataset: "41000001",
        pipeline: "filter true",
        description: "d",
        dropRate: 0.25,
        enabled: true,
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
        enabled: true,
      },
    });
    expect(JSON.parse(stdout.join(""))).toEqual(created);
  });

  test("defaults enabled to false when omitted", async () => {
    const { context } = createMockContext();
    await create.call(
      context,
      {
        label: "Drop noisy",
        dataset: "41000001",
        pipeline: "filter true",
      },
      deps,
    );

    expect(
      createIngestFilterFn.mock.calls[0]![0].ingestFiltersCreateRequest.enabled,
    ).toBe(false);
  });

  test("exits with code 1 on API error", async () => {
    createIngestFilterFn.mockImplementationOnce(() =>
      Promise.reject(new Error("Bad request")),
    );
    const { context, stderr, getExitCode } = createMockContext();
    await create.call(
      context,
      { label: "x", dataset: "1", pipeline: "filter true" },
      deps,
    );

    expect(getExitCode()).toBe(1);
    expect(stderr.join("")).toContain("Bad request");
  });

  test("parseDatasetId keeps exact positive integer strings and rejects the rest", () => {
    expect(parseDatasetId("41000001")).toBe("41000001");
    expect(parseDatasetId("9007199254740993")).toBe("9007199254740993");
    for (const value of [
      "0x10",
      "1e3",
      "7.0",
      "41000001.000000001",
      "0",
      "-1",
      " 42 ",
      "",
      "abc",
    ]) {
      expect(() => parseDatasetId(value)).toThrow("positive integer");
    }
  });

  test("parseDropRate accepts numbers in [0, 1]", () => {
    expect(parseDropRate("0")).toBe(0);
    expect(parseDropRate("0.5")).toBe(0.5);
    expect(parseDropRate("1")).toBe(1);
    for (const value of ["", "   ", "1.1", "-0.1", "abc"]) {
      expect(() => parseDropRate(value)).toThrow("between 0 and 1");
    }
  });

  test("parsePipeline rejects empty and whitespace-only values", () => {
    expect(parsePipeline('filter level = "debug"')).toBe(
      'filter level = "debug"',
    );
    for (const value of ["", "   ", "\n\t"]) {
      expect(() => parsePipeline(value)).toThrow("must not be empty");
    }
  });
});
