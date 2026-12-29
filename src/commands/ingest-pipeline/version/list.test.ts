import { beforeEach, describe, expect, mock, test } from "bun:test";
import type { PipelineSpecVersionListResponse } from "../../../rest/generated";
import type { listPipelineVersions } from "../../../rest/ingest-pipeline/list-pipeline-versions";
import { createMockContext, suppressAnsiColor } from "../../../test-helpers";
import { apiError, loadConfigStub } from "../test-fixtures";
import { list } from "./list";
import { versionStub } from "./test-fixtures";

suppressAnsiColor();

function response(
  overrides: Partial<PipelineSpecVersionListResponse> = {},
): PipelineSpecVersionListResponse {
  return {
    versions: [versionStub()],
    meta: { totalCount: 1 },
    errors: [],
    ...overrides,
  };
}

const LIST_ERROR = {
  id: "41200009",
  type: "internal_error",
  message: "the version could not be read",
};

const listFn = mock<typeof listPipelineVersions>();
const deps = { loadConfig: loadConfigStub, listPipelineVersions: listFn };

async function runList(flags: Partial<Parameters<typeof list>[0]> = {}) {
  const { context, stdout, stderr, getExitCode } = createMockContext();
  await list.call(context, { limit: 100, ...flags }, "41100005", deps);
  return {
    stdout: stdout.join(""),
    stderr: stderr.join(""),
    exitCode: getExitCode(),
  };
}

describe("ingest-pipeline version list", () => {
  beforeEach(() => {
    listFn.mockReset();
    listFn.mockResolvedValue(response());
  });

  test("shows the default columns", async () => {
    const { stdout, exitCode } = await runList();
    expect(exitCode).toBeUndefined();
    expect(stdout).toContain("Found 1 pipeline version(s) (1 total)");
    expect(stdout).toMatch(/ID +VERSION +DESCRIPTION +CREATED +CREATED BY/);
    expect(stdout).toMatch(
      /41200007 +1\.2\.0 +add severity +2026-10-01T00:00:00Z +Ada Lovelace/,
    );
    expect(stdout).not.toContain("--offset");
  });

  test("--fields picks the columns", async () => {
    const { stdout } = await runList({ fields: ["version"] });
    expect(stdout).toContain("1.2.0");
    expect(stdout).not.toContain("41200007");
  });

  test("passes the spec, filter, sort and paging through", async () => {
    await runList({
      filter: 'version == "1.2.0"',
      sort: "-createdAt",
      limit: 7,
      offset: 14,
    });
    expect(listFn.mock.calls[0]![0]).toMatchObject({
      specId: "41100005",
      filter: 'version == "1.2.0"',
      orderBy: "-createdAt",
      limit: 7,
      offset: 14,
      expand: true,
    });
  });

  test.each([{ format: "json" }, { json: true }] as const)(
    "%j prints the versions array as JSON",
    async (flags) => {
      const { stdout } = await runList(flags);
      expect(JSON.parse(stdout)).toEqual([versionStub()]);
    },
  );

  test("--format csv prints one row per version", async () => {
    const { stdout } = await runList({ format: "csv" });
    const [header, row] = stdout.split("\n");
    expect(header).toStartWith("id,spec,version,description,stages");
    expect(row).toStartWith("41200007,");
  });

  test("says when there are no versions", async () => {
    listFn.mockResolvedValue(
      response({ versions: [], meta: { totalCount: 0 } }),
    );
    const { stdout, exitCode } = await runList();
    expect(stdout).toContain("No pipeline versions found.");
    expect(exitCode).toBeUndefined();
  });

  test.each([
    ["the total says so", 3, 100],
    ["a full page has no known total", -1, 1],
  ])("points at the next page when %s", async (_, totalCount, limit) => {
    listFn.mockResolvedValue(response({ meta: { totalCount } }));
    const { stdout } = await runList({ limit, offset: 1 });
    expect(stdout).toContain("--offset 2");
  });

  test("warns on stderr about a version the server could not return", async () => {
    listFn.mockResolvedValue(
      response({ versions: [], meta: { totalCount: 0 }, errors: [LIST_ERROR] }),
    );
    const { stdout, stderr } = await runList();
    expect(stderr).toContain("Could not return pipeline version 41200009");
    expect(stdout).not.toContain("No pipeline versions found");
  });

  test("reports an unknown spec", async () => {
    listFn.mockRejectedValue(apiError(404, "not_found", "nope"));
    const { stderr, exitCode } = await runList();
    expect(exitCode).toBe(1);
    expect(stderr).toContain("Pipeline spec not found: 41100005");
  });
});
