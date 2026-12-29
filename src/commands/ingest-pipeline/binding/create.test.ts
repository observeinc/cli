import { beforeEach, describe, expect, mock, test } from "bun:test";
import { FEATURE_NOT_ENABLED_MESSAGE } from "../../../lib/format-error";
import { PipelineBindingState } from "../../../rest/generated";
import type { createPipelineBinding } from "../../../rest/ingest-pipeline/create-pipeline-binding";
import { createMockContext, suppressAnsiColor } from "../../../test-helpers";
import { apiError, loadConfigStub } from "../test-fixtures";
import { create } from "./create";
import { bindingStub, statusStub } from "./test-fixtures";

suppressAnsiColor();

const createFn = mock<typeof createPipelineBinding>();
const deps = { loadConfig: loadConfigStub, createPipelineBinding: createFn };
const NEW_BINDING = bindingStub({
  status: statusStub({ state: PipelineBindingState.Provisioning }),
});
const REQUIRED = {
  label: "Shop logs",
  versionId: "41200007",
  field: "serviceName",
  value: ["cart"],
  datasetId: "41100020",
};
const REQUIRED_BODY = {
  label: "Shop logs",
  specVersion: { id: "41200007" },
  predicate: { field: "serviceName", values: ["cart"] },
  pipelineDataset: { id: "41100020" },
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

describe("ingest-pipeline binding create", () => {
  beforeEach(() => {
    createFn.mockReset();
    createFn.mockResolvedValue(NEW_BINDING);
  });

  test.each([
    [{}, REQUIRED_BODY],
    [
      { value: ["cart", "checkout"] },
      {
        ...REQUIRED_BODY,
        predicate: { field: "serviceName", values: ["cart", "checkout"] },
      },
    ],
    [
      {
        description: "cart only",
        rawCopyDatasetId: "41100030",
        enabled: false,
      },
      {
        ...REQUIRED_BODY,
        description: "cart only",
        copyTo: { kind: "RawDataset", rawDataset: { id: "41100030" } },
        enabled: false,
      },
    ],
  ])("%j sends exactly this body", async (flags, body) => {
    await runCreate(flags);
    const [request] = createFn.mock.calls[0]!;
    expect(JSON.parse(JSON.stringify(request.body))).toStrictEqual(body);
    expect(request.expand).toBe(true);
  });

  test("prints the state and the command to check it with", async () => {
    const { stdout, exitCode } = await runCreate();
    expect(exitCode).toBeUndefined();
    expect(stdout).toContain('Created pipeline binding 41300001 — "Shop logs"');
    expect(stdout).toContain("State: Provisioning\n");
    expect(stdout).toContain(
      "  observe ingest-pipeline binding view 41300001\n",
    );
  });

  test("--format json prints only the new binding", async () => {
    const { stdout } = await runCreate({ format: "json" });
    expect(JSON.parse(stdout)).toEqual(NEW_BINDING);
  });

  test("--format csv prints only the new binding", async () => {
    const { stdout } = await runCreate({ format: "csv" });
    expect(stdout).toStartWith("property,value\nid,41300001\n");
    expect(stdout).toContain("status.state,Provisioning\n");
  });

  test.each([
    [
      "a taken value",
      apiError(409, "predicate_overlap", '"cart" belongs to binding 41300009'),
      'Error: HTTP 409: "cart" belongs to binding 41300009\n',
    ],
    [
      "an unknown version",
      apiError(404, "not_found", "version not found"),
      "Error: HTTP 404: version not found\n",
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

  test.each([
    [
      "not_pipeline_dataset",
      "observe source-dataset create --kind Pipeline --label",
    ],
    ["no_catch_all_dataset", "observe source-dataset create --schema-type"],
  ])("%s shows the server message, then the hint", async (type, hint) => {
    createFn.mockRejectedValue(apiError(400, type, "server text"));
    const { stderr, exitCode } = await runCreate();
    expect(exitCode).toBe(1);
    const [first, second] = stderr.split("\n");
    expect(first).toContain("Error: HTTP 400: server text");
    expect(second).toContain(hint);
  });
});
