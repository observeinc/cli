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
import { resolve } from "node:path";
import { GqlApiError } from "../../gql/gql-request";

const repoRoot = resolve(import.meta.dir, "../../..");
const gqlModulePath = resolve(
  repoRoot,
  "src/gql/datastream/list-datastreams.ts",
);

const loadConfigFn = mock(() => ({
  customerId: "test-customer",
  token: "test-token",
  domain: "observeinc.com",
}));

const listDatastreamsFn = mock((_config: unknown, _variables: unknown) =>
  Promise.resolve([
    {
      id: "ds-1",
      name: "Stream A",
      description: "",
      disabled: false,
      directWrite: null,
    },
    {
      id: "ds-2",
      name: "Stream B",
      description: "",
      disabled: false,
      directWrite: { otelLogs: { datasetId: "d-1" } },
    },
  ]),
);

let list: (typeof import("./list"))["list"];

const deps = {
  loadConfig: loadConfigFn,
} as Parameters<(typeof import("./list"))["list"]>[1];

suppressAnsiColor();

beforeAll(async () => {
  void mock.module(gqlModulePath, () => ({
    listDatastreams: listDatastreamsFn,
  }));

  const mod = await import("./list.ts");
  list = mod.list;
});

afterAll(() => {
  mock.restore();
});

describe("datastream list", () => {
  beforeEach(() => {
    loadConfigFn.mockClear();
    listDatastreamsFn.mockClear();
  });

  test("calls listDatastreams and outputs array", async () => {
    const { context, stdout } = createMockContext();
    await list.call(context, {}, deps);

    expect(listDatastreamsFn).toHaveBeenCalledTimes(1);
    const output = JSON.parse(stdout.join(""));
    expect(output).toHaveLength(2);
    expect(output[0].name).toBe("Stream A");
  });

  test("filters by name substring (case-insensitive) client-side", async () => {
    const { context, stdout } = createMockContext();
    await list.call(context, { match: "stream a" }, deps);

    const [, variables] = listDatastreamsFn.mock.calls[0]!;
    expect(variables).toBeUndefined();
    const output = JSON.parse(stdout.join(""));
    expect(output).toHaveLength(1);
    expect(output[0].name).toBe("Stream A");
  });

  test("returns empty array when name matches nothing", async () => {
    const { context, stdout } = createMockContext();
    await list.call(context, { match: "nonexistent" }, deps);

    const output = JSON.parse(stdout.join(""));
    expect(output).toEqual([]);
  });

  test("exits with code 1 on API error", async () => {
    listDatastreamsFn.mockImplementationOnce(() => {
      const err = new Error("Server error");
      err.name = "GqlApiError";
      (err as unknown as { statusCode: number }).statusCode = 500;
      throw err;
    });

    const { context, stderr, getExitCode } = createMockContext();
    await list.call(context, {}, deps);
    expect(getExitCode()).toBe(1);
    expect(stderr.join("")).toContain("Error");
  });

  test("prints the kit's Error line on a GqlApiError", async () => {
    listDatastreamsFn.mockImplementationOnce(() => {
      throw new GqlApiError("Unauthorized", 401);
    });

    const { context, stdout, stderr, getExitCode } = createMockContext();
    await list.call(context, {}, deps);
    expect(getExitCode()).toBe(1);
    expect(stderr.join("")).toBe("✗ Error: Unauthorized\n");
    expect(stdout.join("")).toBe("");
  });

  test("prints json by default and for --json, with no other output", async () => {
    const plain = createMockContext();
    await list.call(plain.context, {}, deps);
    const json = createMockContext();
    await list.call(json.context, { json: true }, deps);
    expect(plain.stdout.join("")).toBe(json.stdout.join(""));
    expect(plain.stderr.join("")).toBe("");
    expect(JSON.parse(plain.stdout.join(""))).toHaveLength(2);
  });

  test("prints a table with --format table and csv with --format csv", async () => {
    const table = createMockContext();
    await list.call(table.context, { format: "table" }, deps);
    expect(table.stdout.join("")).toContain("Found 2 datastream(s):");
    expect(table.stdout.join("")).toContain("Stream A");

    const csv = createMockContext();
    await list.call(csv.context, { format: "csv" }, deps);
    expect(csv.stdout.join("").split("\n")[0]).toBe(
      "id,name,description,disabled,directWrite",
    );
  });

  test("an empty table says so, and an empty csv prints the header", async () => {
    const table = createMockContext();
    await list.call(table.context, { format: "table", match: "none" }, deps);
    expect(table.stdout.join("")).toContain("No datastreams found.");

    const csv = createMockContext();
    await list.call(csv.context, { format: "csv", match: "none" }, deps);
    expect(csv.stdout.join("")).toBe("id,name\n");
  });
});
