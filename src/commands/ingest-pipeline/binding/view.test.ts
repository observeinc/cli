import { beforeEach, describe, expect, mock, test } from "bun:test";
import { FEATURE_NOT_ENABLED_MESSAGE } from "../../../lib/format-error";
import { PipelineBindingState, PipelineHealth } from "../../../rest/generated";
import type { getPipelineBinding } from "../../../rest/ingest-pipeline/get-pipeline-binding";
import { createMockContext, suppressAnsiColor } from "../../../test-helpers";
import { apiError, loadConfigStub } from "../test-fixtures";
import { bindingStub, RAW_COPY, statusStub } from "./test-fixtures";
import { view } from "./view";

suppressAnsiColor();

const getFn = mock<typeof getPipelineBinding>();
const deps = { loadConfig: loadConfigStub, getPipelineBinding: getFn };

async function runView(flags: Parameters<typeof view>[0] = {}) {
  const { context, stdout, stderr, getExitCode } = createMockContext();
  await view.call(context, flags, "41300001", deps);
  return {
    stdout: stdout.join(""),
    stderr: stderr.join(""),
    exitCode: getExitCode(),
  };
}

describe("ingest-pipeline binding view", () => {
  beforeEach(() => {
    getFn.mockReset();
    getFn.mockResolvedValue(bindingStub());
  });

  test("shows the configuration and the status", async () => {
    const { stdout } = await runView();
    expect(getFn.mock.calls[0]![0]).toMatchObject({
      id: "41300001",
      expand: true,
    });
    expect(stdout).toContain("Shop logs\ncart and checkout\n");
    expect(stdout).toMatch(/State +Active\n/);
    expect(stdout).toMatch(/Health +Healthy\n/);
    expect(stdout).toMatch(/Enabled +Yes\n/);
    expect(stdout).toMatch(
      /Spec Version +app\/service-logs@1\.2\.0 \(41200007\)\n/,
    );
    expect(stdout).toMatch(/Field +serviceName\n/);
    expect(stdout).toMatch(/Dataset +app\/shaped \(41100020\)\n/);
    expect(stdout).toMatch(/Values \(2\)\n-+\n +cart\n +checkout\n/);
    expect(stdout).toMatch(/Created By +Ada Lovelace\n/);
    expect(stdout).not.toMatch(/Last Error|Health Message|Copy|null/);
  });

  test("shows the last error, the health message and the raw copy when set", async () => {
    getFn.mockResolvedValue(
      bindingStub({
        copyTo: RAW_COPY,
        enabled: false,
        status: statusStub({
          state: PipelineBindingState.Updating,
          health: PipelineHealth.Unhealthy,
          healthMessage: "12% of rows failed",
          lastError: {
            type: "timeout",
            message: "the dataset was not ready",
            at: "2026-10-02T00:03:00Z",
          },
        }),
      }),
    );
    const { stdout } = await runView();
    expect(stdout).toMatch(/State +Updating\n/);
    expect(stdout).toMatch(/Enabled +No\n/);
    expect(stdout).toMatch(/Health +Unhealthy\n/);
    expect(stdout).toMatch(/Health Message +12% of rows failed\n/);
    expect(stdout).toMatch(/Raw Copy +app\/raw \(41100030\)\n/);
    expect(stdout).toMatch(
      /Last Error\n-+\nType +timeout\nMessage +the dataset was not ready\nAt +2026-10-02T00:03:00Z\n/,
    );
  });

  test("shows bare IDs when the names are missing", async () => {
    getFn.mockResolvedValue(
      bindingStub({
        specVersion: { id: "41200007" },
        pipelineDataset: { id: "41100020" },
      }),
    );
    const { stdout } = await runView();
    expect(stdout).toMatch(/Spec Version +41200007\n/);
    expect(stdout).toMatch(/Dataset +41100020\n/);
  });

  test("--format json prints the whole binding", async () => {
    const { stdout } = await runView({ format: "json" });
    expect(JSON.parse(stdout)).toEqual(bindingStub());
  });

  test("--format csv prints one property per line", async () => {
    const { stdout } = await runView({ format: "csv" });
    expect(stdout).toStartWith("property,value\nid,41300001\n");
    expect(stdout).toContain("status.state,Active\n");
  });

  test.each([
    [
      "an unknown ID",
      apiError(404, "not_found", "nope"),
      "Pipeline binding not found: 41300001",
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
