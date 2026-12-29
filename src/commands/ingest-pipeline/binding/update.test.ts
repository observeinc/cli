import { beforeEach, describe, expect, mock, test } from "bun:test";
import { FEATURE_NOT_ENABLED_MESSAGE } from "../../../lib/format-error";
import {
  PipelineBindingState,
  PipelineCopyKind,
} from "../../../rest/generated";
import type { updatePipelineBinding } from "../../../rest/ingest-pipeline/update-pipeline-binding";
import { createMockContext, suppressAnsiColor } from "../../../test-helpers";
import { apiError, loadConfigStub } from "../test-fixtures";
import { bindingStub, statusStub } from "./test-fixtures";
import { update } from "./update";

suppressAnsiColor();

const updateFn = mock<typeof updatePipelineBinding>();
const deps = { loadConfig: loadConfigStub, updatePipelineBinding: updateFn };
const UPDATED = bindingStub({
  status: statusStub({ state: PipelineBindingState.Updating }),
});

async function runUpdate(flags: Parameters<typeof update>[0]) {
  const { context, stdout, stderr, getExitCode } = createMockContext();
  await update.call(context, flags, "41300001", deps);
  return {
    stdout: stdout.join(""),
    stderr: stderr.join(""),
    exitCode: getExitCode(),
  };
}

describe("ingest-pipeline binding update", () => {
  beforeEach(() => {
    loadConfigStub.mockClear();
    updateFn.mockReset();
    updateFn.mockResolvedValue(UPDATED);
  });

  test.each([
    [{ label: "Shop" }, { label: "Shop" }],
    [{ description: "" }, { description: "" }],
    [{ clearDescription: true }, { description: null }],
    [{ versionId: "41200008" }, { specVersion: { id: "41200008" } }],
    [{ field: "team" }, { predicate: { field: "team" } }],
    [{ value: ["a", "b"] }, { predicate: { values: ["a", "b"] } }],
    [
      { field: "team", value: ["a"] },
      { predicate: { field: "team", values: ["a"] } },
    ],
    [{ datasetId: "41100021" }, { pipelineDataset: { id: "41100021" } }],
    [
      { rawCopyDatasetId: "41100030" },
      {
        copyTo: {
          kind: PipelineCopyKind.RawDataset,
          rawDataset: { id: "41100030" },
        },
      },
    ],
    [{ clearRawCopy: true }, { copyTo: null }],
    [{ enabled: true }, { enabled: true }],
    [{ enabled: false }, { enabled: false }],
  ])("%j sends only what was passed", async (flags, body) => {
    await runUpdate(flags);
    const [request] = updateFn.mock.calls[0]!;
    expect(request).toMatchObject({ id: "41300001", expand: true });
    expect(request.body).toStrictEqual(body);
  });

  test("prints the state and the command to check it with", async () => {
    const { stdout } = await runUpdate({ value: ["a"] });
    expect(stdout).toContain('Updated pipeline binding 41300001 — "Shop logs"');
    expect(stdout).toContain("State: Updating\n");
    expect(stdout).toContain(
      "  observe ingest-pipeline binding view 41300001\n",
    );
  });

  test.each([
    [{}, "Nothing to update"],
    [{ json: true }, "Nothing to update"],
    [{ clearDescription: false, clearRawCopy: false }, "Nothing to update"],
    [
      { description: "new", clearDescription: true },
      "--description and --clear-description cannot be used together",
    ],
    [
      { rawCopyDatasetId: "41100030", clearRawCopy: true },
      "--raw-copy-dataset-id and --clear-raw-copy cannot be used together",
    ],
  ])("%j is refused before config and API", async (flags, message) => {
    const { stderr, exitCode } = await runUpdate(flags);
    expect(exitCode).toBe(1);
    expect(stderr).toContain(message);
    expect(loadConfigStub).not.toHaveBeenCalled();
    expect(updateFn).not.toHaveBeenCalled();
  });

  test("--format json prints only the updated binding", async () => {
    const { stdout } = await runUpdate({ label: "a", format: "json" });
    expect(JSON.parse(stdout)).toEqual(UPDATED);
  });

  test("--format csv prints only the updated binding", async () => {
    const { stdout } = await runUpdate({ label: "a", format: "csv" });
    expect(stdout).toStartWith("property,value\nid,41300001\n");
  });

  test("an unknown binding is named", async () => {
    updateFn.mockRejectedValue(apiError(404, "not_found", "nope"));
    const { stderr, exitCode } = await runUpdate({ label: "a" });
    expect(exitCode).toBe(1);
    expect(stderr).toContain("Pipeline binding not found: 41300001");
  });

  test.each([
    { versionId: "1" },
    { datasetId: "1" },
    { rawCopyDatasetId: "1" },
  ])(
    "%j keeps the server message of a 404, which can be about that ID",
    async (flags) => {
      updateFn.mockRejectedValue(
        apiError(404, "not_found", "version not found"),
      );
      const { stderr, exitCode } = await runUpdate(flags);
      expect(exitCode).toBe(1);
      expect(stderr).toContain("Error: HTTP 404: version not found");
      expect(stderr).not.toContain("41300001");
    },
  );

  test("a busy binding shows the server message, then the hint", async () => {
    updateFn.mockRejectedValue(apiError(409, "binding_busy", "is Updating"));
    const { stdout, stderr, exitCode } = await runUpdate({ value: ["a"] });
    expect(exitCode).toBe(1);
    expect(stderr).toMatch(
      /Error: HTTP 409: is Updating\n.*observe ingest-pipeline binding view/,
    );
    expect(stdout).not.toContain("Updated");
  });

  test("reports a closed feature gate", async () => {
    updateFn.mockRejectedValue(apiError(403, "feature_not_enabled", "off"));
    const { stderr, exitCode } = await runUpdate({ label: "a" });
    expect(exitCode).toBe(1);
    expect(stderr).toContain(FEATURE_NOT_ENABLED_MESSAGE);
  });
});
