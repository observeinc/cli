import { beforeEach, describe, expect, mock, test } from "bun:test";
import { FEATURE_NOT_ENABLED_MESSAGE } from "../../../lib/format-error";
import type { PipelineSpecListResponse } from "../../../rest/generated";
import type { listPipelineSpecs } from "../../../rest/ingest-pipeline/list-pipeline-specs";
import { createMockContext, suppressAnsiColor } from "../../../test-helpers";
import { apiError, loadConfigStub, specStub } from "../test-fixtures";
import { list } from "./list";

suppressAnsiColor();

function response(
  overrides: Partial<PipelineSpecListResponse> = {},
): PipelineSpecListResponse {
  return {
    specs: [specStub()],
    meta: { totalCount: 1 },
    errors: [],
    ...overrides,
  };
}

const LIST_ERROR = {
  id: "41100009",
  type: "internal_error",
  message: "the spec could not be read",
};

const listFn = mock<typeof listPipelineSpecs>();
const deps = { loadConfig: loadConfigStub, listPipelineSpecs: listFn };

async function runList(flags: Partial<Parameters<typeof list>[0]> = {}) {
  const { context, stdout, stderr, getExitCode } = createMockContext();
  await list.call(context, { limit: 100, ...flags }, deps);
  return {
    stdout: stdout.join(""),
    stderr: stderr.join(""),
    exitCode: getExitCode(),
  };
}

describe("ingest-pipeline spec list", () => {
  beforeEach(() => {
    listFn.mockReset();
    listFn.mockResolvedValue(response());
  });

  test("shows the default columns", async () => {
    const { stdout, exitCode } = await runList();
    expect(exitCode).toBeUndefined();
    expect(stdout).toContain("Found 1 pipeline spec(s) (1 total)");
    expect(stdout).toMatch(
      /ID +NAME +INPUT TYPE +LATEST VERSION +VERSIONS +UPDATED/,
    );
    expect(stdout).toMatch(
      /41100005 +app\/service-logs +OtelLogs +1\.2\.0 +3 +2026-10-02T00:00:00Z/,
    );
    expect(stdout).not.toContain("--offset");
  });

  test("--fields picks the columns", async () => {
    const { stdout } = await runList({
      fields: ["description", "createdBy", "updatedBy"],
    });
    expect(stdout).toMatch(/DESCRIPTION +CREATED BY +UPDATED BY/);
    expect(stdout).toMatch(/service logs +Ada Lovelace +43/);
    expect(stdout).not.toContain("41100005");
  });

  test("passes paging and sort through and expands references", async () => {
    await runList({ limit: 7, offset: 14, sort: "-updatedAt" });
    expect(listFn.mock.calls[0]![0]).toMatchObject({
      limit: 7,
      offset: 14,
      orderBy: "-updatedAt",
      expand: true,
      filter: undefined,
    });
  });

  test.each([
    [{ match: "a.b" }, String.raw`name.matches("(?i)a\\.b")`],
    [{ filter: 'name == "a"' }, 'name == "a"'],
    [
      { match: "Logs", filter: 'inputSchemaType == "Any" || name == "a"' },
      '(name.matches("(?i)Logs")) && (inputSchemaType == "Any" || name == "a")',
    ],
  ])("turns %j into one filter", async (flags, expected) => {
    await runList(flags);
    expect(listFn.mock.calls[0]![0].filter).toBe(expected);
  });

  test.each([{ format: "json" }, { json: true }] as const)(
    "%j prints the specs array as JSON",
    async (flags) => {
      const { stdout } = await runList(flags);
      expect(JSON.parse(stdout)).toEqual([specStub()]);
    },
  );

  test("--format csv prints one row per spec", async () => {
    const { stdout } = await runList({ format: "csv" });
    const [header, row] = stdout.split("\n");
    expect(header).toStartWith("id,name,description,inputSchemaType");
    expect(row).toStartWith("41100005,app/service-logs,service logs,OtelLogs");
  });

  test("says when there are no specs", async () => {
    listFn.mockResolvedValue(response({ specs: [], meta: { totalCount: 0 } }));
    const { stdout, exitCode } = await runList();
    expect(stdout).toContain("No pipeline specs found.");
    expect(exitCode).toBeUndefined();
  });

  test.each([
    ["the total says so", 3, 100, "--offset 2"],
    ["a full page has no known total", -1, 1, "--offset 2"],
  ])("points at the next page when %s", async (_, totalCount, limit, hint) => {
    listFn.mockResolvedValue(response({ meta: { totalCount } }));
    const { stdout } = await runList({ limit, offset: 1 });
    expect(stdout).toContain(hint);
  });

  test("gives no total and no paging hint on a short page of an unknown total", async () => {
    listFn.mockResolvedValue(response({ meta: { totalCount: -1 } }));
    const { stdout } = await runList();
    expect(stdout).not.toContain("total");
    expect(stdout).not.toContain("--offset");
  });

  test.each([
    ["table", {}],
    ["json", { format: "json" }],
    ["csv", { format: "csv" }],
  ] as const)(
    "%s output warns on stderr about a spec the server could not return",
    async (_, flags) => {
      listFn.mockResolvedValue(response({ errors: [LIST_ERROR] }));
      const { stdout, stderr, exitCode } = await runList(flags);
      expect(stderr.trimEnd().split("\n")).toHaveLength(1);
      expect(stderr).toContain(LIST_ERROR.id);
      expect(stderr).toContain(LIST_ERROR.type);
      expect(stderr).toContain(LIST_ERROR.message);
      expect(stdout).toContain("app/service-logs");
      expect(stdout).not.toContain(LIST_ERROR.id);
      expect(exitCode).toBeUndefined();
    },
  );

  test("JSON on stdout stays valid when the list has errors", async () => {
    listFn.mockResolvedValue(response({ errors: [LIST_ERROR] }));
    const { stdout } = await runList({ json: true });
    expect(JSON.parse(stdout)).toEqual([specStub()]);
  });

  test("does not claim that none were found when only errors came back", async () => {
    listFn.mockResolvedValue(
      response({ specs: [], meta: { totalCount: 0 }, errors: [LIST_ERROR] }),
    );
    const { stdout, stderr } = await runList();
    expect(stdout).not.toContain("No pipeline specs found");
    expect(stderr).toContain(LIST_ERROR.id);
  });

  test("reports a closed feature gate", async () => {
    listFn.mockRejectedValue(apiError(403, "feature_not_enabled", "off"));
    const { stderr, exitCode } = await runList();
    expect(exitCode).toBe(1);
    expect(stderr).toContain(FEATURE_NOT_ENABLED_MESSAGE);
  });
});
