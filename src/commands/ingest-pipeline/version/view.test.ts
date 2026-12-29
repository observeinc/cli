import { beforeEach, describe, expect, mock, test } from "bun:test";
import type { getPipelineVersion } from "../../../rest/ingest-pipeline/get-pipeline-version";
import { createMockContext, suppressAnsiColor } from "../../../test-helpers";
import { apiError, loadConfigStub } from "../test-fixtures";
import { versionStub } from "./test-fixtures";
import { view } from "./view";

suppressAnsiColor();

const getFn = mock<typeof getPipelineVersion>();
const deps = { loadConfig: loadConfigStub, getPipelineVersion: getFn };

async function runView(flags: Parameters<typeof view>[0] = {}) {
  const { context, stdout, stderr, getExitCode } = createMockContext();
  await view.call(context, flags, "41100005", "41200007", deps);
  return {
    stdout: stdout.join(""),
    stderr: stderr.join(""),
    exitCode: getExitCode(),
  };
}

describe("ingest-pipeline version view", () => {
  beforeEach(() => {
    getFn.mockReset();
    getFn.mockResolvedValue(versionStub());
  });

  test("shows the details, the output schema and the stages", async () => {
    const { stdout } = await runView();
    expect(getFn.mock.calls[0]![0]).toMatchObject({
      specId: "41100005",
      versionId: "41200007",
      expand: true,
    });
    expect(stdout).toContain("app/service-logs@1.2.0\nadd severity\n");
    expect(stdout).toMatch(/Spec Id +41100005/);
    expect(stdout).toMatch(/Created By +Ada Lovelace/);
    expect(stdout).toContain("Output Schema (2)");
    expect(stdout).toMatch(/attributes +service +String/);
    const [, stages] = stdout.split(/Stages \(1\)\n-+\n/);
    expect(JSON.parse(stages!)).toEqual(versionStub().stages);
  });

  test("--format json prints the whole version", async () => {
    const { stdout } = await runView({ format: "json" });
    expect(JSON.parse(stdout)).toEqual(versionStub());
  });

  test("--format csv prints one property per line", async () => {
    const { stdout } = await runView({ format: "csv" });
    expect(stdout).toStartWith("property,value\nid,41200007\n");
    expect(stdout).toContain("spec.record.name,app/service-logs\n");
  });

  test("reports an unknown spec or version", async () => {
    getFn.mockRejectedValue(apiError(404, "not_found", "nope"));
    const { stderr, exitCode } = await runView();
    expect(exitCode).toBe(1);
    expect(stderr).toContain(
      "Pipeline version not found: 41200007 in spec 41100005",
    );
  });
});
