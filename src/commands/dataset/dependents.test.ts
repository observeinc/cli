import { beforeEach, describe, expect, mock, test } from "bun:test";
import { createMockContext, suppressAnsiColor } from "../../test-helpers";
import { FEATURE_NOT_ENABLED_MESSAGE } from "../../lib/format-error";
import {
  type DatasetDependentCounts,
  type DatasetDependentsResponse,
  type DatasetDependentSummary,
  DatasetDependentType,
} from "../../rest/generated";
import type { getDatasetDependents } from "../../rest/dataset/get-dataset-dependents";
import {
  dependents,
  describeCounts,
  MAX_FILTER_PAGES,
  MAX_LIMIT,
  parseLimit,
} from "./dependents";
import { apiError, DATASET_ID, loadConfigStub } from "./test-fixtures";

suppressAnsiColor();

function counts(
  overrides: Partial<DatasetDependentCounts> = {},
): DatasetDependentCounts {
  return {
    datasets: 0,
    monitors: 0,
    dashboards: 0,
    worksheets: 0,
    dataExportJobs: 0,
    restrictedDatasets: 0,
    restrictedMonitors: 0,
    restrictedDashboards: 0,
    restrictedWorksheets: 0,
    ...overrides,
  };
}

const ROWS: DatasetDependentSummary[] = [
  {
    id: "41000009",
    label: "Logs/rollup",
    dependentType: DatasetDependentType.Dataset,
  },
  {
    id: "41000100",
    label: "Error rate",
    dependentType: DatasetDependentType.Monitor,
  },
];

function page({
  rows = ROWS,
  totalCount = rows.length,
  dependentCounts = counts({ datasets: 2, monitors: 1, restrictedDatasets: 1 }),
}: {
  rows?: DatasetDependentSummary[];
  totalCount?: number;
  dependentCounts?: DatasetDependentCounts;
} = {}): DatasetDependentsResponse {
  return { dependents: rows, meta: { totalCount }, dependentCounts };
}

const getFn = mock<typeof getDatasetDependents>(() => Promise.resolve(page()));
const deps = { loadConfig: loadConfigStub, getDatasetDependents: getFn };

/** Serve `all` by offset/limit, with counts of every type it holds. */
function serve(all: DatasetDependentSummary[]) {
  const of = (type: DatasetDependentType) =>
    all.filter((d) => d.dependentType === type).length;
  const dependentCounts = counts({
    datasets: of(DatasetDependentType.Dataset),
    monitors: of(DatasetDependentType.Monitor),
    dashboards: of(DatasetDependentType.Dashboard),
    worksheets: of(DatasetDependentType.Worksheet),
    dataExportJobs: of(DatasetDependentType.DataExportJob),
  });
  getFn.mockImplementation(({ offset = 0, limit = 50 }) =>
    Promise.resolve(
      page({
        rows: all.slice(offset, offset + limit),
        totalCount: all.length,
        dependentCounts,
      }),
    ),
  );
  return all;
}

/** `count` dependents of `type`, with ids from `firstId`. */
function rowsOf({
  type,
  count,
  firstId = 1000,
}: {
  type: DatasetDependentType;
  count: number;
  firstId?: number;
}): DatasetDependentSummary[] {
  return Array.from({ length: count }, (_, i) => ({
    id: String(firstId + i),
    label: `${type}${i}`,
    dependentType: type,
  }));
}

/** `total` dependents, alternating Dataset and Monitor. */
function serveAlternating(total: number) {
  return serve(
    Array.from({ length: total }, (_, i) => ({
      id: String(1000 + i),
      label: `d${i}`,
      dependentType:
        i % 2 === 0
          ? DatasetDependentType.Dataset
          : DatasetDependentType.Monitor,
    })),
  );
}

describe("dataset dependents", () => {
  beforeEach(() => {
    getFn.mockClear();
    getFn.mockImplementation(() => Promise.resolve(page()));
  });

  test("lists one page with a summary of every type", async () => {
    const { context, stdout, getExitCode } = createMockContext();
    await dependents.call(context, {}, DATASET_ID, deps);

    expect(getExitCode()).toBeUndefined();
    expect(getFn).toHaveBeenCalledTimes(1);
    expect(getFn.mock.calls[0]![0]).toMatchObject({
      id: DATASET_ID,
      offset: undefined,
      limit: undefined,
    });
    const out = stdout.join("");
    expect(out).toContain(
      "Dataset 41000002 dependents: 2 datasets, 1 monitor (1 you cannot view)",
    );
    expect(out).toMatch(/ID\s+TYPE\s+LABEL/);
    expect(out).toMatch(/41000009\s+Dataset\s+Logs\/rollup/);
    expect(out).toMatch(/41000100\s+Monitor\s+Error rate/);
    expect(out).not.toContain("--offset");
  });

  test("passes --limit and --offset, and points at the next page", async () => {
    getFn.mockImplementation(() => Promise.resolve(page({ totalCount: 12 })));
    const { context, stdout } = createMockContext();
    await dependents.call(context, { limit: 2, offset: 4 }, DATASET_ID, deps);
    expect(getFn.mock.calls[0]![0]).toMatchObject({ offset: 4, limit: 2 });
    expect(stdout.join("")).toContain(
      "Showing 5-6 of 12. Use --offset 6 to see more.",
    );
  });

  test.each([[{ format: "json" as const }], [{ json: true }]])(
    "%p prints the whole response, counts included",
    async (output) => {
      const { context, stdout } = createMockContext();
      await dependents.call(context, output, DATASET_ID, deps);
      expect(JSON.parse(stdout.join(""))).toEqual(page());
    },
  );

  test("--format csv prints one row per dependent", async () => {
    const { context, stdout } = createMockContext();
    await dependents.call(context, { format: "csv" }, DATASET_ID, deps);
    expect(stdout.join("")).toBe(
      "id,label,dependentType\n41000009,Logs/rollup,Dataset\n41000100,Error rate,Monitor\n\n",
    );
  });

  test("says when there are no dependents", async () => {
    getFn.mockImplementation(() =>
      Promise.resolve(page({ rows: [], dependentCounts: counts() })),
    );
    const { context, stdout, getExitCode } = createMockContext();
    await dependents.call(context, {}, DATASET_ID, deps);
    expect(getExitCode()).toBeUndefined();
    expect(stdout.join("")).toContain("Dataset 41000002 has no dependents.");
  });

  test("says when every dependent is hidden from the caller", async () => {
    getFn.mockImplementation(() =>
      Promise.resolve(
        page({
          rows: [],
          dependentCounts: counts({ dashboards: 2, restrictedDashboards: 2 }),
        }),
      ),
    );
    const { context, stdout } = createMockContext();
    await dependents.call(context, {}, DATASET_ID, deps);
    expect(stdout.join("")).toContain(
      "Dataset 41000002 has no dependents you can view: 2 dashboards (2 you cannot view).",
    );
  });

  test("says when --offset is past the end", async () => {
    getFn.mockImplementation(() =>
      Promise.resolve(page({ rows: [], totalCount: 2 })),
    );
    const { context, stdout } = createMockContext();
    await dependents.call(context, { offset: 50 }, DATASET_ID, deps);
    expect(stdout.join("")).toContain(
      "No dependents at --offset 50; dataset 41000002 has 2 you can view.",
    );
  });

  test("--type reads every page and keeps that type", async () => {
    const all = serveAlternating(450);
    const { context, stdout } = createMockContext();
    await dependents.call(
      context,
      { type: DatasetDependentType.Monitor, format: "json" },
      DATASET_ID,
      deps,
    );

    expect(getFn.mock.calls.map((c) => [c[0].offset, c[0].limit])).toEqual([
      [0, MAX_LIMIT],
      [200, MAX_LIMIT],
      [400, MAX_LIMIT],
    ]);
    const response = JSON.parse(stdout.join("")) as DatasetDependentsResponse;
    expect(response.dependents).toEqual(
      all.filter((d) => d.dependentType === DatasetDependentType.Monitor),
    );
    expect(response.meta.totalCount).toBe(225);
    expect(response.dependentCounts.datasets).toBe(225);
  });

  test("--type applies --offset and --limit to the matches, reading no more than needed", async () => {
    const all = serveAlternating(1000);
    const { context, stdout } = createMockContext();
    await dependents.call(
      context,
      { type: DatasetDependentType.Dataset, offset: 10, limit: 5 },
      DATASET_ID,
      deps,
    );
    expect(getFn).toHaveBeenCalledTimes(1);
    const out = stdout.join("");
    const datasets = all.filter(
      (d) => d.dependentType === DatasetDependentType.Dataset,
    );
    expect(out).toContain(datasets[10]!.label);
    expect(out).toContain(datasets[14]!.label);
    expect(out).not.toContain(` ${datasets[15]!.label}\n`);
    expect(out).toContain("Dataset 41000002 dependents: 500 datasets");
    expect(out).toContain("Showing 11-15 of 500. Use --offset 15 to see more.");
  });

  test("--type with no matches names the type", async () => {
    const { context, stdout } = createMockContext();
    await dependents.call(
      context,
      { type: DatasetDependentType.Dashboard },
      DATASET_ID,
      deps,
    );
    expect(stdout.join("")).toContain(
      "Dataset 41000002 has no Dashboard dependents.",
    );
  });

  test("--type stops after the page cap and warns", async () => {
    const total = (MAX_FILTER_PAGES + 2) * MAX_LIMIT;
    serveAlternating(total);
    const table = createMockContext();
    await dependents.call(
      table.context,
      { type: DatasetDependentType.Monitor },
      DATASET_ID,
      deps,
    );
    expect(getFn).toHaveBeenCalledTimes(MAX_FILTER_PAGES);
    const out = table.stdout.join("");
    expect(out).toContain(
      `Read the first ${MAX_FILTER_PAGES * MAX_LIMIT} dependents only`,
    );
    // The same capped read could not reach a next page.
    expect(out).toContain(
      `Showing 1-${(MAX_FILTER_PAGES * MAX_LIMIT) / 2} of ${total / 2}.`,
    );
    expect(out).not.toMatch(/Use --offset \d+/);

    const json = createMockContext();
    await dependents.call(
      json.context,
      { type: DatasetDependentType.Monitor, json: true },
      DATASET_ID,
      deps,
    );
    // The warning goes to stderr so the JSON still parses.
    expect(json.stderr.join("")).toContain("Read the first");
    const response = JSON.parse(
      json.stdout.join(""),
    ) as DatasetDependentsResponse;
    expect(response.dependents).toHaveLength(
      (MAX_FILTER_PAGES * MAX_LIMIT) / 2,
    );
  });

  test("--type with none of that type you can view reads one page", async () => {
    serveAlternating(MAX_FILTER_PAGES * MAX_LIMIT + 200);
    const { context, stdout, stderr, getExitCode } = createMockContext();
    await dependents.call(
      context,
      { type: DatasetDependentType.Worksheet, format: "csv" },
      DATASET_ID,
      deps,
    );
    expect(getExitCode()).toBeUndefined();
    expect(getFn).toHaveBeenCalledTimes(1);
    expect(stderr.join("")).toBe("");
    expect(stdout.join("")).toBe("\n");

    const table = createMockContext();
    await dependents.call(
      table.context,
      { type: DatasetDependentType.Worksheet },
      DATASET_ID,
      deps,
    );
    expect(table.stdout.join("")).toContain(
      "Dataset 41000002 has no Worksheet dependents.",
    );
    expect(table.stdout.join("")).not.toContain("Read the first");
  });

  test("--type with --offset past that type's total reads one page", async () => {
    serveAlternating(1000);
    const { context, stdout } = createMockContext();
    await dependents.call(
      context,
      { type: DatasetDependentType.Monitor, offset: 500 },
      DATASET_ID,
      deps,
    );
    expect(getFn).toHaveBeenCalledTimes(1);
    expect(stdout.join("")).toContain(
      "No Monitor dependents at --offset 500; dataset 41000002 has 500 you can view.",
    );
  });

  test("--type stops reading once it has every dependent of that type", async () => {
    serve([
      ...rowsOf({ type: DatasetDependentType.Monitor, count: 300 }),
      ...rowsOf({
        type: DatasetDependentType.Dataset,
        count: 4900,
        firstId: 5000,
      }),
    ]);
    const { context, stdout, stderr } = createMockContext();
    await dependents.call(
      context,
      { type: DatasetDependentType.Monitor, json: true },
      DATASET_ID,
      deps,
    );
    expect(getFn.mock.calls.map((c) => c[0].offset)).toEqual([0, 200]);
    expect(stderr.join("")).toBe("");
    const response = JSON.parse(stdout.join("")) as DatasetDependentsResponse;
    expect(response.dependents).toHaveLength(300);
    expect(response.meta.totalCount).toBe(300);
  });

  test("a capped --type read with no rows in range does not claim there are none", async () => {
    const half = (MAX_FILTER_PAGES * MAX_LIMIT) / 2 + 100;
    serve([
      ...rowsOf({ type: DatasetDependentType.Dashboard, count: half }),
      ...rowsOf({
        type: DatasetDependentType.Monitor,
        count: half,
        firstId: 10000,
      }),
    ]);
    const { context, stdout, getExitCode } = createMockContext();
    await dependents.call(
      context,
      { type: DatasetDependentType.Monitor, offset: 2400, limit: 10 },
      DATASET_ID,
      deps,
    );
    expect(getExitCode()).toBeUndefined();
    expect(getFn).toHaveBeenCalledTimes(MAX_FILTER_PAGES);
    const out = stdout.join("");
    expect(out).toContain(
      `Read the first ${MAX_FILTER_PAGES * MAX_LIMIT} dependents only`,
    );
    expect(out).toContain(
      `No Monitor dependents at --offset 2400 among the first ${MAX_FILTER_PAGES * MAX_LIMIT} dependents read; dataset 41000002 has ${half} monitors.`,
    );
    expect(out).not.toContain("has no Monitor dependents");
    expect(out).not.toMatch(/Use --offset \d+/);
  });

  test("a capped --type read in CSV warns on stderr and keeps stdout CSV", async () => {
    const total = (MAX_FILTER_PAGES + 2) * MAX_LIMIT;
    serveAlternating(total);
    const { context, stdout, stderr } = createMockContext();
    await dependents.call(
      context,
      { type: DatasetDependentType.Monitor, format: "csv" },
      DATASET_ID,
      deps,
    );
    expect(stderr.join("")).toContain(
      `Read the first ${MAX_FILTER_PAGES * MAX_LIMIT} dependents only`,
    );
    const lines = stdout.join("").trimEnd().split("\n");
    expect(lines[0]).toBe("id,label,dependentType");
    expect(lines).toHaveLength((MAX_FILTER_PAGES * MAX_LIMIT) / 2 + 1);
    expect(lines.slice(1).every((l) => l.endsWith(",Monitor"))).toBe(true);
  });

  test("an unknown dataset is reported", async () => {
    getFn.mockImplementation(() =>
      Promise.reject(apiError(404, "not_found", "nope")),
    );
    const { context, stderr, getExitCode } = createMockContext();
    await dependents.call(context, {}, DATASET_ID, deps);
    expect(getExitCode()).toBe(1);
    expect(stderr.join("")).toBe("✗ Dataset not found: 41000002\n");
  });

  test("feature_not_enabled shows the shared message", async () => {
    getFn.mockImplementation(() =>
      Promise.reject(apiError(403, "feature_not_enabled", "off")),
    );
    const { context, stderr } = createMockContext();
    await dependents.call(context, { json: true }, DATASET_ID, deps);
    expect(stderr.join("")).toContain(FEATURE_NOT_ENABLED_MESSAGE);
  });

  test("refuses a non-numeric id before any request", async () => {
    const { context, stderr, getExitCode } = createMockContext();
    await dependents.call(context, {}, "logs", deps);
    expect(getExitCode()).toBe(1);
    expect(stderr.join("")).toContain("Dataset IDs are numeric: logs");
    expect(getFn).not.toHaveBeenCalled();
  });
});

describe("describeCounts", () => {
  test("names each type with dependents, and the hidden total", () => {
    expect(
      describeCounts({
        counts: counts({
          datasets: 1,
          monitors: 2,
          dashboards: 1,
          worksheets: 3,
          dataExportJobs: 1,
          restrictedMonitors: 1,
          restrictedWorksheets: 2,
        }),
      }),
    ).toBe(
      "1 dataset, 2 monitors, 1 dashboard, 3 worksheets, 1 data export job (3 you cannot view)",
    );
  });

  test("restricts the summary to one type", () => {
    expect(
      describeCounts({
        counts: counts({ datasets: 4, monitors: 2, restrictedMonitors: 1 }),
        type: DatasetDependentType.Dataset,
      }),
    ).toBe("4 datasets");
    expect(describeCounts({ counts: counts() })).toBe("none");
  });
});

describe("parseLimit", () => {
  test("accepts 1 to the API maximum", () => {
    expect(parseLimit("1")).toBe(1);
    expect(parseLimit(String(MAX_LIMIT))).toBe(MAX_LIMIT);
  });

  test.each(["0", "201", "1.5", "abc", ""])("rejects %p", (value) => {
    expect(() => parseLimit(value)).toThrow(
      `Limit must be an integer between 1 and ${MAX_LIMIT}`,
    );
  });
});
