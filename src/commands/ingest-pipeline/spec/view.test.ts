import { beforeEach, describe, expect, mock, test } from "bun:test";
import { FEATURE_NOT_ENABLED_MESSAGE } from "../../../lib/format-error";
import type { getPipelineSpec } from "../../../rest/ingest-pipeline/get-pipeline-spec";
import { createMockContext, suppressAnsiColor } from "../../../test-helpers";
import { apiError, loadConfigStub, specStub } from "../test-fixtures";
import { view } from "./view";

suppressAnsiColor();

const getFn = mock<typeof getPipelineSpec>();
const deps = { loadConfig: loadConfigStub, getPipelineSpec: getFn };

async function runView(flags: Parameters<typeof view>[0] = {}) {
  const { context, stdout, stderr, getExitCode } = createMockContext();
  await view.call(context, flags, "41100005", deps);
  return {
    stdout: stdout.join(""),
    stderr: stderr.join(""),
    exitCode: getExitCode(),
  };
}

describe("ingest-pipeline spec view", () => {
  beforeEach(() => {
    getFn.mockReset();
    getFn.mockResolvedValue(specStub());
  });

  test("shows the spec with its latest version and users as text", async () => {
    const { stdout } = await runView();
    expect(getFn.mock.calls[0]![0]).toMatchObject({
      id: "41100005",
      expand: true,
    });
    expect(stdout).toContain("app/service-logs\nservice logs\n");
    expect(stdout).toMatch(/Input Schema Type +OtelLogs/);
    expect(stdout).toMatch(/Latest Version +1\.2\.0/);
    expect(stdout).toMatch(/Version Count +3/);
    expect(stdout).toMatch(/Created By +Ada Lovelace/);
    expect(stdout).toMatch(/Updated By +43/);
  });

  test("shows a spec without a description or a version", async () => {
    getFn.mockResolvedValue(
      specStub({ description: null, latestVersion: null, versionCount: 0 }),
    );
    const { stdout } = await runView();
    expect(stdout).toMatch(/Latest Version +-\n/);
    expect(stdout).toMatch(/Version Count +0\n/);
    expect(stdout).not.toContain("null");
  });

  test("--format json prints the whole spec", async () => {
    const { stdout } = await runView({ format: "json" });
    expect(JSON.parse(stdout)).toEqual(specStub());
  });

  test("--format csv prints one property per line", async () => {
    const { stdout } = await runView({ format: "csv" });
    expect(stdout).toStartWith("property,value\nid,41100005\n");
    expect(stdout).toContain("latestVersion.record.version,1.2.0\n");
  });

  test.each([
    [
      "an unknown ID",
      apiError(404, "not_found", "nope"),
      "Pipeline spec not found: 41100005",
    ],
    [
      "a closed feature gate",
      apiError(403, "feature_not_enabled", "off"),
      FEATURE_NOT_ENABLED_MESSAGE,
    ],
  ])("reports %s", async (_, error, message) => {
    getFn.mockRejectedValue(error);
    const { stderr, exitCode } = await runView();
    expect(exitCode).toBe(1);
    expect(stderr).toContain(message);
  });
});
