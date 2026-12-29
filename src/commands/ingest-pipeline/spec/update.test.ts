import { beforeEach, describe, expect, mock, test } from "bun:test";
import { FEATURE_NOT_ENABLED_MESSAGE } from "../../../lib/format-error";
import type { updatePipelineSpec } from "../../../rest/ingest-pipeline/update-pipeline-spec";
import { createMockContext, suppressAnsiColor } from "../../../test-helpers";
import { apiError, loadConfigStub, specStub } from "../test-fixtures";
import { update } from "./update";

suppressAnsiColor();

const updateFn = mock<typeof updatePipelineSpec>();
const deps = { loadConfig: loadConfigStub, updatePipelineSpec: updateFn };

async function runUpdate(flags: Parameters<typeof update>[0]) {
  const { context, stdout, stderr, getExitCode } = createMockContext();
  await update.call(context, flags, "41100005", deps);
  return {
    stdout: stdout.join(""),
    stderr: stderr.join(""),
    exitCode: getExitCode(),
  };
}

describe("ingest-pipeline spec update", () => {
  beforeEach(() => {
    loadConfigStub.mockClear();
    updateFn.mockReset();
    updateFn.mockResolvedValue(specStub());
  });

  test.each([
    [{ name: "app/service-logs" }, { name: "app/service-logs" }],
    [{ description: "" }, { description: "" }],
    [{ clearDescription: true }, { description: null }],
    [
      { name: "app/service-logs", description: "new" },
      { name: "app/service-logs", description: "new" },
    ],
  ])("%j sends only what was passed", async (flags, body) => {
    const { stdout } = await runUpdate(flags);
    const [request] = updateFn.mock.calls[0]!;
    expect(request).toMatchObject({ id: "41100005", expand: true });
    expect(request.body).toStrictEqual(body);
    expect(stdout).toContain(
      'Updated pipeline spec 41100005 — "app/service-logs"',
    );
  });

  test.each([
    [{}, "Nothing to update"],
    [{ json: true }, "Nothing to update"],
    [
      { description: "new", clearDescription: true },
      "--description and --clear-description cannot be used together",
    ],
  ])("%j is refused before config and API", async (flags, message) => {
    const { stderr, exitCode } = await runUpdate(flags);
    expect(exitCode).toBe(1);
    expect(stderr).toContain(message);
    expect(loadConfigStub).not.toHaveBeenCalled();
    expect(updateFn).not.toHaveBeenCalled();
  });

  test("--format json prints the updated spec", async () => {
    const { stdout } = await runUpdate({ name: "a", format: "json" });
    expect(JSON.parse(stdout)).toEqual(specStub());
  });

  test("--format csv prints the updated spec", async () => {
    const { stdout } = await runUpdate({ name: "a", format: "csv" });
    expect(stdout).toStartWith("property,value\nid,41100005\n");
  });

  test.each([
    [
      "an unknown ID",
      apiError(404, "not_found", "nope"),
      "Pipeline spec not found: 41100005",
    ],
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
    updateFn.mockRejectedValue(error);
    const { stdout, stderr, exitCode } = await runUpdate({ name: "a" });
    expect(exitCode).toBe(1);
    expect(stderr).toContain(message);
    expect(stdout).not.toContain("Updated");
  });
});
