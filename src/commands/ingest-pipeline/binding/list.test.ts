import { beforeEach, describe, expect, mock, test } from "bun:test";
import { FEATURE_NOT_ENABLED_MESSAGE } from "../../../lib/format-error";
import type { PipelineBindingListResponse } from "../../../rest/generated";
import type { listPipelineBindings } from "../../../rest/ingest-pipeline/list-pipeline-bindings";
import { createMockContext, suppressAnsiColor } from "../../../test-helpers";
import { apiError, loadConfigStub } from "../test-fixtures";
import { list } from "./list";
import { bindingStub, RAW_COPY } from "./test-fixtures";

suppressAnsiColor();

function response(
  overrides: Partial<PipelineBindingListResponse> = {},
): PipelineBindingListResponse {
  return {
    bindings: [bindingStub()],
    meta: { totalCount: 1 },
    errors: [],
    ...overrides,
  };
}

const LIST_ERROR = {
  id: "41300009",
  type: "internal_error",
  message: "the binding could not be read",
};

const listFn = mock<typeof listPipelineBindings>();
const deps = { loadConfig: loadConfigStub, listPipelineBindings: listFn };

async function runList(flags: Partial<Parameters<typeof list>[0]> = {}) {
  const { context, stdout, stderr, getExitCode } = createMockContext();
  await list.call(context, { limit: 100, ...flags }, deps);
  return {
    stdout: stdout.join(""),
    stderr: stderr.join(""),
    exitCode: getExitCode(),
  };
}

describe("ingest-pipeline binding list", () => {
  beforeEach(() => {
    listFn.mockReset();
    listFn.mockResolvedValue(response());
  });

  test("shows the default columns", async () => {
    const { stdout, exitCode } = await runList();
    expect(exitCode).toBeUndefined();
    expect(stdout).toContain("Found 1 pipeline binding(s) (1 total)");
    expect(stdout).toMatch(
      /ID +LABEL +SPEC VERSION +FIELD +VALUES +DATASET +STATE +HEALTH/,
    );
    expect(stdout).toMatch(
      /41300001 +Shop logs +app\/service-logs@1\.2\.0 +serviceName +cart, check.* +app\/shaped +Active +Healthy/,
    );
    expect(stdout).not.toContain("--offset");
  });

  test("--fields picks the columns", async () => {
    listFn.mockResolvedValue(
      response({ bindings: [bindingStub({ copyTo: RAW_COPY })] }),
    );
    const { stdout } = await runList({
      fields: ["values", "rawCopy", "enabled", "createdBy"],
    });
    expect(stdout).toMatch(/VALUES +RAW COPY +ENABLED +CREATED BY/);
    expect(stdout).toMatch(/cart, checkout +app\/raw +Yes +Ada Lovelace/);
    expect(stdout).not.toContain("41300001");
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
    [{ match: "a.b" }, String.raw`label.matches("(?i)a\\.b")`],
    [{ filter: "enabled" }, "enabled"],
    [
      { match: "Shop", filter: 'enabled || label == "a"' },
      '(label.matches("(?i)Shop")) && (enabled || label == "a")',
    ],
  ])("turns %j into one filter", async (flags, expected) => {
    await runList(flags);
    expect(listFn.mock.calls[0]![0].filter).toBe(expected);
  });

  test.each([{ format: "json" }, { json: true }] as const)(
    "%j prints the bindings array as JSON",
    async (flags) => {
      const { stdout } = await runList(flags);
      expect(JSON.parse(stdout)).toEqual([bindingStub()]);
    },
  );

  test("--format csv prints one row per binding", async () => {
    const { stdout } = await runList({ format: "csv" });
    const [header, row] = stdout.split("\n");
    expect(header).toStartWith("id,label,description,inputSchemaType");
    expect(row).toStartWith("41300001,Shop logs,cart and checkout,OtelLogs");
  });

  test("says when there are no bindings", async () => {
    listFn.mockResolvedValue(
      response({ bindings: [], meta: { totalCount: 0 } }),
    );
    const { stdout, exitCode } = await runList();
    expect(stdout).toContain("No pipeline bindings found.");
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

  test("gives no paging hint on a short page of an unknown total", async () => {
    listFn.mockResolvedValue(response({ meta: { totalCount: -1 } }));
    const { stdout } = await runList();
    expect(stdout).not.toContain("total");
    expect(stdout).not.toContain("--offset");
  });

  test("warns on stderr about a binding the server could not return", async () => {
    listFn.mockResolvedValue(response({ errors: [LIST_ERROR] }));
    const { stdout, stderr, exitCode } = await runList({ json: true });
    expect(stderr).toContain(LIST_ERROR.id);
    expect(stderr).toContain(LIST_ERROR.message);
    expect(JSON.parse(stdout)).toEqual([bindingStub()]);
    expect(exitCode).toBeUndefined();
  });

  test("does not claim that none were found when only errors came back", async () => {
    listFn.mockResolvedValue(
      response({ bindings: [], meta: { totalCount: 0 }, errors: [LIST_ERROR] }),
    );
    const { stdout, stderr } = await runList();
    expect(stdout).not.toContain("No pipeline bindings found");
    expect(stderr).toContain(LIST_ERROR.id);
  });

  test("reports a closed feature gate", async () => {
    listFn.mockRejectedValue(apiError(403, "feature_not_enabled", "off"));
    const { stderr, exitCode } = await runList();
    expect(exitCode).toBe(1);
    expect(stderr).toContain(FEATURE_NOT_ENABLED_MESSAGE);
  });
});
