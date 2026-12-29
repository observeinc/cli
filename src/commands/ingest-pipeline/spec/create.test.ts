import { beforeEach, describe, expect, mock, test } from "bun:test";
import { FEATURE_NOT_ENABLED_MESSAGE } from "../../../lib/format-error";
import { PipelineInputSchemaType } from "../../../rest/generated";
import type { createPipelineSpec } from "../../../rest/ingest-pipeline/create-pipeline-spec";
import { createMockContext, suppressAnsiColor } from "../../../test-helpers";
import { apiError, loadConfigStub, specStub } from "../test-fixtures";
import { create } from "./create";

suppressAnsiColor();

const createFn = mock<typeof createPipelineSpec>();
const deps = { loadConfig: loadConfigStub, createPipelineSpec: createFn };
const REQUIRED = {
  name: "app/service-logs",
  inputSchemaType: PipelineInputSchemaType.OtelLogs,
};

async function runCreate(flags: Partial<Parameters<typeof create>[0]> = {}) {
  const { context, stdout, stderr, getExitCode } = createMockContext();
  await create.call(context, { ...REQUIRED, ...flags }, deps);
  return {
    stdout: stdout.join(""),
    stderr: stderr.join(""),
    exitCode: getExitCode(),
  };
}

describe("ingest-pipeline spec create", () => {
  beforeEach(() => {
    createFn.mockReset();
    createFn.mockResolvedValue(specStub());
  });

  test.each([
    [{}, REQUIRED],
    [
      { description: "service logs" },
      { ...REQUIRED, description: "service logs" },
    ],
  ])("%j is sent and the new spec is named", async (flags, body) => {
    const { stdout } = await runCreate(flags);
    const [request] = createFn.mock.calls[0]!;
    expect(request.body).toEqual(body);
    expect(request.expand).toBe(true);
    expect(stdout).toContain(
      'Created pipeline spec 41100005 — "app/service-logs"',
    );
  });

  test("--format json prints the new spec", async () => {
    const { stdout } = await runCreate({ format: "json" });
    expect(JSON.parse(stdout)).toEqual(specStub());
  });

  test("--format csv prints the new spec", async () => {
    const { stdout } = await runCreate({ format: "csv" });
    expect(stdout).toStartWith("property,value\nid,41100005\n");
  });

  test.each([
    [
      "a taken name",
      apiError(409, "already_exists", "name is taken"),
      "Error: HTTP 409: name is taken",
    ],
    [
      "a closed feature gate",
      apiError(403, "feature_not_enabled", "off"),
      FEATURE_NOT_ENABLED_MESSAGE,
    ],
  ])("reports %s", async (_, error, message) => {
    createFn.mockRejectedValue(error);
    const { stdout, stderr, exitCode } = await runCreate();
    expect(exitCode).toBe(1);
    expect(stderr).toContain(message);
    expect(stdout).not.toContain("Created");
  });
});
