import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  mock,
  test,
} from "bun:test";
import { createMockContext, suppressAnsiColor } from "../../test-helpers";
import type { Config } from "../../lib/config";
import {
  DatasetDatasetKind,
  type DatasetListResponse,
  type DatasetResource,
} from "../../rest/generated";

const loadConfigFn = mock(() => ({
  customerId: "test-customer",
  token: "test-token",
  domain: "observeinc.com",
}));

function datasetStub(id: string, label: string): DatasetResource {
  return {
    id,
    label,
    description: "",
    kind: DatasetDatasetKind.Table,
    fieldList: [],
    correlationTags: [],
    foreignKeys: [],
  } as unknown as DatasetResource;
}

function envelope(rows: DatasetResource[], totalCount = -1) {
  return {
    datasets: rows,
    meta: { totalCount, limit: 100, hasMore: false, nextOffset: null },
  };
}

function datasetStubs(count: number, firstId = 0) {
  return Array.from({ length: count }, (_, i) =>
    datasetStub(String(firstId + i), `dataset-${firstId + i}`),
  );
}

interface ListDatasetsArgs {
  limit?: number;
  offset?: number;
  query?: string;
}

/**
 * Deps whose listDatasets returns `pages` in order and records each request.
 * A page's `meta` is passed through as is, so a page can omit `hasMore` and
 * `nextOffset` to stand in for a server that predates them.
 */
function pagedDeps(
  pages: ({ datasets: DatasetResource[]; meta: object } | Error)[],
) {
  const requests: ListDatasetsArgs[] = [];
  const listDatasetsFromPages = mock((args: ListDatasetsArgs) => {
    requests.push({
      limit: args.limit,
      offset: args.offset,
      query: args.query,
    });
    const page = pages[requests.length - 1];
    if (!page) throw new Error(`unexpected request #${requests.length}`);
    if (page instanceof Error) return Promise.reject(page);
    return Promise.resolve(page as unknown as DatasetListResponse);
  });
  return {
    requests,
    deps: {
      loadConfig: loadConfigFn,
      listDatasets: listDatasetsFromPages,
    } as unknown as Parameters<(typeof import("./list"))["list"]>[1],
  };
}

let lastListDatasetsArgs:
  | {
      config: Config;
      filter?: string;
      query?: string;
      limit?: number;
      offset?: number;
      orderBy?: string;
    }
  | undefined;

const listDatasetsFn = mock(
  (args: {
    config: Config;
    filter?: string;
    query?: string;
    limit?: number;
    offset?: number;
    orderBy?: string;
  }) => {
    lastListDatasetsArgs = args;
    return Promise.resolve(envelope([datasetStub("42", "rest-result")], 1));
  },
);

let list: (typeof import("./list"))["list"];
let validateDatasetFlags: (typeof import("./list"))["validateDatasetFlags"];

// Backends are injected via `deps` instead of `mock.module`, which is
// process-global in bun and leaks across test files.
const deps = {
  loadConfig: loadConfigFn,
  listDatasets: listDatasetsFn,
} as Parameters<(typeof import("./list"))["list"]>[1];

suppressAnsiColor();

beforeAll(async () => {
  const mod = await import("./list.ts");
  list = mod.list;
  validateDatasetFlags = mod.validateDatasetFlags;
});

afterAll(() => {
  mock.restore();
});

describe("validateDatasetFlags", () => {
  test("no-op when correlation-tag flags are not set", () => {
    expect(() =>
      validateDatasetFlags({ limit: 10, filter: "foo", sort: "label" }),
    ).not.toThrow();
  });

  test("rejects --correlation-tag-value without --correlation-tag-key", () => {
    expect(() =>
      validateDatasetFlags({
        limit: 10,
        correlationTagValue: "checkout",
      }),
    ).toThrow(/--correlation-tag-value requires --correlation-tag-key/);
  });

  test("rejects --correlation-tag-key without --correlation-tag-value", () => {
    expect(() =>
      validateDatasetFlags({
        limit: 10,
        correlationTagKey: "service.name",
      }),
    ).toThrow(/--correlation-tag-key requires --correlation-tag-value/);
  });

  test("allows --filter / --sort / --query / --match / --offset alongside correlation-tag flags", () => {
    expect(() =>
      validateDatasetFlags({
        limit: 10,
        offset: 5,
        filter: "a = 'b'",
        sort: "label",
        query: "checkout latency",
        match: "checkout",
        correlationTagKey: "k",
        correlationTagValue: "v",
      }),
    ).not.toThrow();
  });
});

describe("dataset list routing", () => {
  beforeEach(() => {
    loadConfigFn.mockClear();
    listDatasetsFn.mockClear();
    lastListDatasetsArgs = undefined;
  });

  test("calls REST listDatasets when correlation-tag flags are absent", async () => {
    const { context } = createMockContext();
    await list.call(context, { limit: 10, json: true }, deps);
    expect(listDatasetsFn).toHaveBeenCalledTimes(1);
  });

  test("forwards --query to listDatasets alongside a --filter", async () => {
    const { context } = createMockContext();
    await list.call(
      context,
      { limit: 10, json: true, query: "checkout latency", filter: "a = 'b'" },
      deps,
    );
    expect(listDatasetsFn).toHaveBeenCalledTimes(1);
    expect(lastListDatasetsArgs).toMatchObject({
      query: "checkout latency",
      filter: "a = 'b'",
    });
  });

  test("rejects --correlation-tag-value without --correlation-tag-key at runtime", async () => {
    const { context, stderr, getExitCode } = createMockContext();
    await list.call(
      context,
      {
        limit: 10,
        json: true,
        correlationTagValue: "checkout",
      },
      deps,
    );
    expect(getExitCode()).toBe(1);
    expect(stderr.join("")).toContain("--correlation-tag-value");
    expect(listDatasetsFn).not.toHaveBeenCalled();
  });

  test("routes correlation-tag flags through listDatasets with a hasCorrelationTag filter", async () => {
    const { context } = createMockContext();
    await list.call(
      context,
      {
        limit: 10,
        json: true,
        correlationTagKey: "service.name",
        correlationTagValue: "checkout",
      },
      deps,
    );
    expect(listDatasetsFn).toHaveBeenCalledTimes(1);
    expect(lastListDatasetsArgs?.filter).toContain(
      'hasCorrelationTag("service.name", "checkout")',
    );
  });

  test("combines --match and --filter with the correlation-tag predicate", async () => {
    const { context } = createMockContext();
    await list.call(
      context,
      {
        limit: 10,
        json: true,
        match: "checkout",
        filter: "kind == 'Event'",
        sort: "label",
        correlationTagKey: "k",
        correlationTagValue: "v",
      },
      deps,
    );
    const filter = lastListDatasetsArgs?.filter ?? "";
    expect(filter).toContain('hasCorrelationTag("k", "v")');
    expect(filter).toContain("kind == 'Event'");
    expect(lastListDatasetsArgs?.orderBy).toBe("label");
  });

  test("accepts the deprecated --label as an alias for --match", async () => {
    const { context } = createMockContext();
    await list.call(
      context,
      { limit: 10, json: true, label: "checkout" },
      deps,
    );
    expect(lastListDatasetsArgs?.filter).toBe(
      'label.lowerAscii().contains("checkout".lowerAscii())',
    );
  });

  test("--match wins when both --match and --label are supplied", async () => {
    const { context } = createMockContext();
    await list.call(
      context,
      { limit: 10, json: true, match: "winner", label: "loser" },
      deps,
    );
    const filter = lastListDatasetsArgs?.filter ?? "";
    expect(filter).toContain('"winner"');
    expect(filter).not.toContain("loser");
  });

  test("emits DatasetResource shape in JSON output", async () => {
    const { context, stdout } = createMockContext();
    await list.call(
      context,
      {
        limit: 10,
        json: true,
      },
      deps,
    );
    const payload: unknown = JSON.parse(stdout.join(""));
    expect(payload).toEqual([
      {
        id: "42",
        label: "rest-result",
        description: "",
        kind: DatasetDatasetKind.Table,
        fieldList: [],
        correlationTags: [],
        foreignKeys: [],
      },
    ]);
  });
});

describe("dataset list paging", () => {
  test("fetches a --limit above the server's page size 100 at a time", async () => {
    const { context, stdout } = createMockContext();
    const { deps: pageDeps, requests } = pagedDeps([
      {
        datasets: datasetStubs(100, 0),
        meta: { totalCount: 900, limit: 100, hasMore: true, nextOffset: 100 },
      },
      {
        datasets: datasetStubs(100, 100),
        meta: { totalCount: 900, limit: 100, hasMore: true, nextOffset: 200 },
      },
      {
        datasets: datasetStubs(50, 200),
        meta: { totalCount: 900, limit: 50, hasMore: true, nextOffset: 250 },
      },
    ]);

    await list.call(context, { limit: 250, json: true }, pageDeps);

    expect(requests).toEqual([
      { limit: 100, offset: 0, query: undefined },
      { limit: 100, offset: 100, query: undefined },
      { limit: 50, offset: 200, query: undefined },
    ]);
    const payload = JSON.parse(stdout.join("")) as { id: string }[];
    expect(payload).toHaveLength(250);
    expect(payload[249]?.id).toBe("249");
  });

  test("stops when the server reports no more datasets", async () => {
    const { context, stdout, stderr } = createMockContext();
    const { deps: pageDeps, requests } = pagedDeps([
      {
        datasets: datasetStubs(30),
        meta: { totalCount: 30, limit: 100, hasMore: false, nextOffset: null },
      },
    ]);

    await list.call(context, { limit: 500 }, pageDeps);

    expect(requests).toHaveLength(1);
    const output = stdout.join("") + stderr.join("");
    expect(output).toContain("Found 30 dataset(s) (30 total)");
    expect(output).not.toContain("More results may be available");
  });

  test("follows the server's nextOffset rather than offset + limit", async () => {
    const { context, stdout, stderr } = createMockContext();
    const { deps: pageDeps, requests } = pagedDeps([
      {
        datasets: datasetStubs(7, 0),
        meta: { totalCount: 40, limit: 10, hasMore: true, nextOffset: 10 },
      },
      {
        datasets: datasetStubs(3, 10),
        meta: { totalCount: 40, limit: 3, hasMore: true, nextOffset: 13 },
      },
    ]);

    await list.call(context, { limit: 10 }, pageDeps);

    expect(requests).toEqual([
      { limit: 10, offset: 0, query: undefined },
      { limit: 3, offset: 10, query: undefined },
    ]);
    expect(stdout.join("") + stderr.join("")).toContain("Use --offset 13");
  });

  test("pages by page fullness on a server without hasMore and nextOffset", async () => {
    const { context, stdout, stderr } = createMockContext();
    const { deps: pageDeps, requests } = pagedDeps([
      { datasets: datasetStubs(100, 0), meta: { totalCount: 400 } },
      { datasets: datasetStubs(50, 100), meta: { totalCount: 400 } },
    ]);

    await list.call(context, { limit: 150 }, pageDeps);

    expect(requests).toEqual([
      { limit: 100, offset: 0, query: undefined },
      { limit: 50, offset: 100, query: undefined },
    ]);
    const output = stdout.join("") + stderr.join("");
    expect(output).toContain("Found 150 dataset(s) (400 total)");
    expect(output).toContain("Use --offset 150");
  });

  test("does not page --query past the semantic search offset limit", async () => {
    const { context, stdout, stderr } = createMockContext();
    const { deps: pageDeps, requests } = pagedDeps([
      {
        datasets: datasetStubs(100, 950),
        meta: { totalCount: -1, limit: 100, hasMore: true, nextOffset: 1050 },
      },
    ]);

    await list.call(
      context,
      { limit: 200, offset: 950, query: "checkout latency" },
      pageDeps,
    );

    expect(requests).toEqual([
      { limit: 100, offset: 950, query: "checkout latency" },
    ]);
    expect(stdout.join("") + stderr.join("")).not.toContain(
      "More results may be available",
    );
  });

  test("prints the pages fetched before a later page fails, with a resume offset", async () => {
    const { context, stdout, stderr, getExitCode } = createMockContext();
    const { deps: pageDeps, requests } = pagedDeps([
      {
        datasets: datasetStubs(100, 0),
        meta: { totalCount: 900, limit: 100, hasMore: true, nextOffset: 100 },
      },
      new Error("socket hang up"),
    ]);

    await list.call(context, { limit: 250 }, pageDeps);

    expect(requests).toHaveLength(2);
    expect(stdout.join("")).toContain("Found 100 dataset(s) (900 total)");
    const errors = stderr.join("");
    expect(errors).toContain(
      "Stopped after 100 dataset(s): the request at --offset 100 failed: socket hang up",
    );
    expect(errors).toContain(
      "Re-run with --offset 100 --limit 150 to fetch the rest.",
    );
    expect(stdout.join("") + errors).not.toContain(
      "More results may be available",
    );
    expect(getExitCode()).toBe(1);
  });

  test("keeps --json output valid when a later page fails", async () => {
    const { context, stdout, stderr, getExitCode } = createMockContext();
    const { deps: pageDeps } = pagedDeps([
      {
        datasets: datasetStubs(100, 0),
        meta: { totalCount: 900, limit: 100, hasMore: true, nextOffset: 100 },
      },
      {
        datasets: datasetStubs(100, 100),
        meta: { totalCount: 900, limit: 100, hasMore: true, nextOffset: 200 },
      },
      new Error("HTTP 503"),
    ]);

    await list.call(context, { limit: 300, json: true }, pageDeps);

    const payload = JSON.parse(stdout.join("")) as { id: string }[];
    expect(payload).toHaveLength(200);
    expect(stderr.join("")).toContain(
      "Re-run with --offset 200 --limit 100 to fetch the rest.",
    );
    expect(getExitCode()).toBe(1);
  });

  test("prints nothing but the error when the first page fails", async () => {
    const { context, stdout, stderr, getExitCode } = createMockContext();
    const { deps: pageDeps } = pagedDeps([new Error("HTTP 503")]);

    await list.call(context, { limit: 250, json: true }, pageDeps);

    expect(stdout.join("")).toBe("");
    expect(stderr.join("")).toContain("Error: HTTP 503");
    expect(stderr.join("")).not.toContain("Stopped after");
    expect(getExitCode()).toBe(1);
  });
});

describe("dataset list — machine-readable output", () => {
  test("csv ends with exactly one LF", async () => {
    const { context, stdout } = createMockContext();
    const { deps: pageDeps } = pagedDeps([
      envelope([datasetStub("1", "logs")], 1),
    ]);
    await list.call(context, { limit: 10, format: "csv" }, pageDeps);
    const out = stdout.join("");
    expect(out.endsWith("\n")).toBe(true);
    expect(out.endsWith("\n\n")).toBe(false);
    expect(out.split("\n")[1]?.startsWith("1,logs,")).toBe(true);
  });

  test("an empty csv result is the header row", async () => {
    const { context, stdout, getExitCode } = createMockContext();
    const { deps: pageDeps } = pagedDeps([envelope([], 0)]);
    await list.call(context, { limit: 10, format: "csv" }, pageDeps);
    const out = stdout.join("");
    expect(out).toBe("id,label,kind,description\n");
    expect(getExitCode()).toBeUndefined();
  });

  test("the next-page hint goes to stderr in json and csv", async () => {
    for (const flags of [{ json: true }, { format: "csv" as const }]) {
      const { context, stdout, stderr } = createMockContext();
      const { deps: pageDeps } = pagedDeps([
        {
          datasets: datasetStubs(2),
          meta: { totalCount: 9, limit: 2, hasMore: true, nextOffset: 2 },
        },
      ]);
      await list.call(context, { limit: 2, ...flags }, pageDeps);
      expect(stdout.join("")).not.toContain("More results");
      expect(stderr.join("")).toBe(
        "More results may be available. Use --offset 2 to see the next page.\n",
      );
    }
  });

  test("an offset past the end prints an empty result and exits 0", async () => {
    const { context, stdout, stderr, getExitCode } = createMockContext();
    const { deps: pageDeps } = pagedDeps([
      {
        datasets: [],
        meta: { totalCount: 5, limit: 10, hasMore: false, nextOffset: null },
      },
    ]);
    await list.call(context, { limit: 10, offset: 50, json: true }, pageDeps);
    expect(stdout.join("")).toBe("[]\n");
    expect(stderr.join("")).toBe(
      "Offset 50 is past the end of the results (5 total).\n",
    );
    expect(getExitCode()).toBeUndefined();
  });
});

interface LegacyScenario {
  name: string;
  flags: Record<string, unknown>;
  response?: unknown;
  error?: string;
  configError?: string;
  expected: { stdout: string; stderr: string; exitCode?: number };
}

// Output of the command before it moved onto the list kit, for the same stubs.
// The table is unchanged apart from the past-the-end hint. Json is unchanged.
// Csv differs only by the missing trailing blank line and the header of an
// empty result. Hints in json and csv are on stderr.
const DATASET_SCENARIOS: LegacyScenario[] = [
  {
    name: "table: normal",
    flags: {},
    expected: {
      stdout:
        "Fetching datasets...\nFound 1 dataset(s) (1 total):\n\nID      NAME    KIND\n------------------------\n1       ds-1    Table\n\n",
      stderr: "",
    },
    response: {
      datasets: [
        {
          id: "1",
          label: "ds-1",
          description: "d",
          kind: "Table",
          extra: "x",
        },
      ],
      meta: {
        totalCount: 1,
        limit: 100,
        hasMore: false,
        nextOffset: null,
      },
    },
  },
  {
    name: "table: full hasMore",
    flags: {
      limit: 2,
    },
    expected: {
      stdout:
        "Fetching datasets...\nFound 2 dataset(s) (9 total):\n\nID      NAME    KIND\n------------------------\n1       ds-1    Table\n2       ds-2    Table\n\n\nMore results may be available. Use --offset 2 to see the next page.\n",
      stderr: "",
    },
    response: {
      datasets: [
        {
          id: "1",
          label: "ds-1",
          description: "d",
          kind: "Table",
        },
        {
          id: "2",
          label: "ds-2",
          description: "d",
          kind: "Table",
        },
      ],
      meta: {
        totalCount: 9,
        limit: 100,
        hasMore: true,
        nextOffset: 2,
      },
    },
  },
  {
    name: "table: short legacy offset2",
    flags: {
      offset: 2,
    },
    expected: {
      stdout:
        "Fetching datasets...\nFound 1 dataset(s) (9 total):\n\nID      NAME    KIND\n------------------------\n1       ds-1    Table\n\n",
      stderr: "",
    },
    response: {
      datasets: [
        {
          id: "1",
          label: "ds-1",
          description: "d",
          kind: "Table",
        },
      ],
      meta: {
        totalCount: 9,
        limit: 100,
      },
    },
  },
  {
    name: "table: full legacy",
    flags: {
      limit: 2,
    },
    expected: {
      stdout:
        "Fetching datasets...\nFound 2 dataset(s) (9 total):\n\nID      NAME    KIND\n------------------------\n1       ds-1    Table\n2       ds-2    Table\n\n\nMore results may be available. Use --offset 2 to see the next page.\n",
      stderr: "",
    },
    response: {
      datasets: [
        {
          id: "1",
          label: "ds-1",
          description: "d",
          kind: "Table",
        },
        {
          id: "2",
          label: "ds-2",
          description: "d",
          kind: "Table",
        },
      ],
      meta: {
        totalCount: 9,
        limit: 100,
      },
    },
  },
  {
    name: "table: unknown total",
    flags: {
      query: "q",
    },
    expected: {
      stdout:
        "Fetching datasets...\nFound 1 dataset(s):\n\nID      NAME    KIND\n------------------------\n1       ds-1    Table\n\n",
      stderr: "",
    },
    response: {
      datasets: [
        {
          id: "1",
          label: "ds-1",
          description: "d",
          kind: "Table",
        },
      ],
      meta: {
        totalCount: -1,
        limit: 100,
        hasMore: false,
        nextOffset: null,
      },
    },
  },
  {
    name: "table: hasMore false short",
    flags: {
      offset: 2,
    },
    expected: {
      stdout:
        "Fetching datasets...\nFound 1 dataset(s) (9 total):\n\nID      NAME    KIND\n------------------------\n1       ds-1    Table\n\n",
      stderr: "",
    },
    response: {
      datasets: [
        {
          id: "1",
          label: "ds-1",
          description: "d",
          kind: "Table",
        },
      ],
      meta: {
        totalCount: 9,
        limit: 100,
        hasMore: false,
        nextOffset: null,
      },
    },
  },
  {
    name: "table: empty",
    flags: {},
    expected: {
      stdout: "Fetching datasets...\n\u26a0 No datasets found.\n",
      stderr: "",
    },
    response: {
      datasets: [],
      meta: {
        totalCount: 0,
        limit: 100,
        hasMore: false,
        nextOffset: null,
      },
    },
  },
  {
    name: "table: past end",
    flags: {
      offset: 50,
    },
    expected: {
      stdout:
        "Fetching datasets...\n\u26a0 No datasets found.\n\nOffset 50 is past the end of the results (5 total).\n",
      stderr: "",
    },
    response: {
      datasets: [],
      meta: {
        totalCount: 5,
        limit: 100,
        hasMore: false,
        nextOffset: null,
      },
    },
  },
  {
    name: "table: config fail",
    flags: {},
    expected: {
      stdout: "",
      stderr: "\u2717 Error: no config\n",
      exitCode: 1,
    },
    configError: "no config",
  },
  {
    name: "table: request fail",
    flags: {},
    expected: {
      stdout: "Fetching datasets...\n",
      stderr: "\u2717 Error: boom\n",
      exitCode: 1,
    },
    error: "boom",
  },
  {
    name: "json: normal",
    flags: {
      format: "json",
    },
    expected: {
      stdout:
        '[\n  {\n    "id": "1",\n    "label": "ds-1",\n    "description": "d",\n    "kind": "Table",\n    "extra": "x"\n  }\n]\n',
      stderr: "",
    },
    response: {
      datasets: [
        {
          id: "1",
          label: "ds-1",
          description: "d",
          kind: "Table",
          extra: "x",
        },
      ],
      meta: {
        totalCount: 1,
        limit: 100,
        hasMore: false,
        nextOffset: null,
      },
    },
  },
  {
    name: "json: short legacy offset2",
    flags: {
      offset: 2,
      format: "json",
    },
    expected: {
      stdout:
        '[\n  {\n    "id": "1",\n    "label": "ds-1",\n    "description": "d",\n    "kind": "Table"\n  }\n]\n',
      stderr:
        "More results may be available. Use --offset 3 to see the next page.\n",
    },
    response: {
      datasets: [
        {
          id: "1",
          label: "ds-1",
          description: "d",
          kind: "Table",
        },
      ],
      meta: {
        totalCount: 9,
        limit: 100,
      },
    },
  },
  {
    name: "json: full legacy",
    flags: {
      limit: 2,
      format: "json",
    },
    expected: {
      stdout:
        '[\n  {\n    "id": "1",\n    "label": "ds-1",\n    "description": "d",\n    "kind": "Table"\n  },\n  {\n    "id": "2",\n    "label": "ds-2",\n    "description": "d",\n    "kind": "Table"\n  }\n]\n',
      stderr:
        "More results may be available. Use --offset 2 to see the next page.\n",
    },
    response: {
      datasets: [
        {
          id: "1",
          label: "ds-1",
          description: "d",
          kind: "Table",
        },
        {
          id: "2",
          label: "ds-2",
          description: "d",
          kind: "Table",
        },
      ],
      meta: {
        totalCount: 9,
        limit: 100,
      },
    },
  },
  {
    name: "json: hasMore false short",
    flags: {
      offset: 2,
      format: "json",
    },
    expected: {
      stdout:
        '[\n  {\n    "id": "1",\n    "label": "ds-1",\n    "description": "d",\n    "kind": "Table"\n  }\n]\n',
      stderr: "",
    },
    response: {
      datasets: [
        {
          id: "1",
          label: "ds-1",
          description: "d",
          kind: "Table",
        },
      ],
      meta: {
        totalCount: 9,
        limit: 100,
        hasMore: false,
        nextOffset: null,
      },
    },
  },
  {
    name: "json: past end",
    flags: {
      offset: 50,
      format: "json",
    },
    expected: {
      stdout: "[]\n",
      stderr: "Offset 50 is past the end of the results (5 total).\n",
    },
    response: {
      datasets: [],
      meta: {
        totalCount: 5,
        limit: 100,
        hasMore: false,
        nextOffset: null,
      },
    },
  },
  {
    name: "json: config fail",
    flags: {
      format: "json",
    },
    expected: {
      stdout: "",
      stderr: "\u2717 Error: no config\n",
      exitCode: 1,
    },
    configError: "no config",
  },
  {
    name: "csv: normal",
    flags: {
      format: "csv",
    },
    expected: {
      stdout: "id,label,description,kind,extra\n1,ds-1,d,Table,x\n",
      stderr: "",
    },
    response: {
      datasets: [
        {
          id: "1",
          label: "ds-1",
          description: "d",
          kind: "Table",
          extra: "x",
        },
      ],
      meta: {
        totalCount: 1,
        limit: 100,
        hasMore: false,
        nextOffset: null,
      },
    },
  },
  {
    name: "csv: empty",
    flags: {
      format: "csv",
    },
    expected: {
      stdout: "id,label,kind,description\n",
      stderr: "",
    },
    response: {
      datasets: [],
      meta: {
        totalCount: 0,
        limit: 100,
        hasMore: false,
        nextOffset: null,
      },
    },
  },
  {
    name: "csv: past end",
    flags: {
      offset: 50,
      format: "csv",
    },
    expected: {
      stdout: "id,label,kind,description\n",
      stderr: "Offset 50 is past the end of the results (5 total).\n",
    },
    response: {
      datasets: [],
      meta: {
        totalCount: 5,
        limit: 100,
        hasMore: false,
        nextOffset: null,
      },
    },
  },
];

describe("dataset list — output compatibility", () => {
  for (const scenario of DATASET_SCENARIOS) {
    test(scenario.name, async () => {
      const { context, stdout, stderr, getExitCode } = createMockContext();
      const scenarioDeps = {
        loadConfig: () => {
          if (scenario.configError) throw new Error(scenario.configError);
          return loadConfigFn();
        },
        listDatasets: () =>
          scenario.error
            ? Promise.reject(new Error(scenario.error))
            : Promise.resolve(scenario.response),
      } as unknown as Parameters<(typeof import("./list"))["list"]>[1];
      await list.call(context, { limit: 10, ...scenario.flags }, scenarioDeps);
      expect({
        stdout: stdout.join(""),
        stderr: stderr.join(""),
        exitCode: getExitCode(),
      }).toEqual({ exitCode: undefined, ...scenario.expected });
    });
  }
});

describe("dataset list — hints in json and csv", () => {
  test("the semantic search cap gets no hint", async () => {
    const { context, stderr } = createMockContext();
    const { deps: pageDeps } = pagedDeps([
      {
        datasets: datasetStubs(100, 0),
        meta: { totalCount: -1, limit: 100, hasMore: true, nextOffset: 1050 },
      },
    ]);
    await list.call(
      context,
      { limit: 200, offset: 950, query: "checkout", json: true },
      pageDeps,
    );
    expect(stderr.join("")).toBe("");
  });

  test("a later page that fails gets no hint, only the resume message", async () => {
    const { context, stderr } = createMockContext();
    const { deps: pageDeps } = pagedDeps([
      {
        datasets: datasetStubs(100, 0),
        meta: { totalCount: 900, limit: 100, hasMore: true, nextOffset: 100 },
      },
      new Error("HTTP 503"),
    ]);
    await list.call(context, { limit: 200, format: "csv" }, pageDeps);
    expect(stderr.join("")).not.toContain("More results");
    expect(stderr.join("")).toContain("Re-run with --offset 100 --limit 100");
  });

  test("a server that says there is no more gets no hint, even below the total", async () => {
    const { context, stderr } = createMockContext();
    const { deps: pageDeps } = pagedDeps([
      {
        datasets: datasetStubs(1, 0),
        meta: { totalCount: 9, limit: 10, hasMore: false, nextOffset: null },
      },
    ]);
    await list.call(context, { limit: 10, offset: 2, json: true }, pageDeps);
    expect(stderr.join("")).toBe("");
  });

  test("a full final page from a server without hasMore gets no hint", async () => {
    for (const flags of [{ json: true }, { format: "csv" as const }]) {
      const { context, stderr } = createMockContext();
      const { deps: pageDeps } = pagedDeps([
        { datasets: datasetStubs(2, 0), meta: { totalCount: 2, limit: 2 } },
      ]);
      await list.call(context, { limit: 2, ...flags }, pageDeps);
      expect(stderr.join("")).toBe("");
    }
  });

  test("a full page below the total from a server without hasMore still gets a hint", async () => {
    const { context, stderr } = createMockContext();
    const { deps: pageDeps } = pagedDeps([
      { datasets: datasetStubs(2, 0), meta: { totalCount: 5, limit: 2 } },
    ]);
    await list.call(context, { limit: 2, json: true }, pageDeps);
    expect(stderr.join("")).toBe(
      "More results may be available. Use --offset 2 to see the next page.\n",
    );
  });

  test("an empty page that carries a cursor keeps the cursor hint in json", async () => {
    const { context, stderr } = createMockContext();
    const { deps: pageDeps } = pagedDeps([
      {
        datasets: [],
        meta: { totalCount: 9, limit: 2, hasMore: true, nextOffset: 4 },
      },
    ]);
    await list.call(context, { limit: 2, offset: 2, json: true }, pageDeps);
    expect(stderr.join("")).toBe(
      "More results may be available. Use --offset 4 to see the next page.\n",
    );
  });

  test("a server cursor wins over the total", async () => {
    const { context, stderr } = createMockContext();
    const { deps: pageDeps } = pagedDeps([
      {
        datasets: datasetStubs(2, 0),
        meta: { totalCount: 9, limit: 2, hasMore: true, nextOffset: 7 },
      },
    ]);
    await list.call(context, { limit: 2, json: true }, pageDeps);
    expect(stderr.join("")).toBe(
      "More results may be available. Use --offset 7 to see the next page.\n",
    );
  });
});

describe("dataset list — --limit", () => {
  async function limitParser() {
    const { listCommand } = await import("./list.ts");
    const params = listCommand.parameters as unknown as {
      flags: { limit: { parse: (value: string) => number } };
    };
    return params.flags.limit.parse;
  }

  test("accepts any number in range, fractions included, as before", async () => {
    const parse = await limitParser();
    expect(parse("1")).toBe(1);
    expect(parse("1.5")).toBe(1.5);
    expect(parse("1000")).toBe(1000);
  });

  test("rejects values outside 1-1000", async () => {
    const parse = await limitParser();
    for (const bad of ["0", "0.5", "1001", "abc", ""]) {
      expect(() => parse(bad)).toThrow("Limit must be between 1 and 1000");
    }
  });
});

describe("dataset list — an empty table page", () => {
  test("prints only the empty message, even when the page carries a cursor", async () => {
    const { context, stdout, stderr } = createMockContext();
    const { deps: pageDeps } = pagedDeps([
      {
        datasets: [],
        meta: { totalCount: 9, limit: 2, hasMore: true, nextOffset: 4 },
      },
    ]);
    await list.call(context, { limit: 2, offset: 2 }, pageDeps);
    const out = stdout.join("");
    expect(out).toContain("No datasets found.");
    expect(out).not.toContain("More results");
    expect(out).not.toContain("--offset");
    expect(stderr.join("")).toBe("");
  });
});
