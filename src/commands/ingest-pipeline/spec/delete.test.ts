import { beforeEach, describe, expect, mock, test } from "bun:test";
import { FEATURE_NOT_ENABLED_MESSAGE } from "../../../lib/format-error";
import type { deletePipelineSpec } from "../../../rest/ingest-pipeline/delete-pipeline-spec";
import type { getPipelineSpec } from "../../../rest/ingest-pipeline/get-pipeline-spec";
import { createMockContext, suppressAnsiColor } from "../../../test-helpers";
import { apiError, loadConfigStub, specStub } from "../test-fixtures";
import { remove } from "./delete";

suppressAnsiColor();

const getFn = mock<typeof getPipelineSpec>();
const deleteFn = mock<typeof deletePipelineSpec>();
const confirmFn = mock<(name: string) => Promise<boolean>>();
const apiDeps = {
  loadConfig: loadConfigStub,
  getPipelineSpec: getFn,
  deletePipelineSpec: deleteFn,
};

async function runDelete(
  flags: Parameters<typeof remove>[0],
  deps: Parameters<typeof remove>[2] = { ...apiDeps, confirmFn },
) {
  const { context, stdout, stderr, getExitCode } = createMockContext();
  await remove.call(context, flags, "41100005", deps);
  return {
    stdout: stdout.join(""),
    stderr: stderr.join(""),
    exitCode: getExitCode(),
  };
}

describe("ingest-pipeline spec delete", () => {
  beforeEach(() => {
    getFn.mockReset();
    getFn.mockResolvedValue(specStub());
    deleteFn.mockReset();
    deleteFn.mockResolvedValue();
    confirmFn.mockReset();
    confirmFn.mockResolvedValue(true);
  });

  test("--yes deletes without a lookup or a prompt", async () => {
    const { stdout, exitCode } = await runDelete({ yes: true });
    expect(deleteFn.mock.calls[0]![0].id).toBe("41100005");
    expect(getFn).not.toHaveBeenCalled();
    expect(confirmFn).not.toHaveBeenCalled();
    expect(stdout).toContain("Deleted pipeline spec 41100005.");
    expect(exitCode).toBeUndefined();
  });

  test("asks with the spec name, says that versions go too, then deletes", async () => {
    const { stdout } = await runDelete({});
    expect(confirmFn.mock.calls).toEqual([["app/service-logs"]]);
    expect(stdout).toContain("also deletes its versions (3)");
    expect(deleteFn).toHaveBeenCalledTimes(1);
  });

  test("a declined prompt deletes nothing", async () => {
    confirmFn.mockResolvedValue(false);
    const { stderr, exitCode } = await runDelete({});
    expect(deleteFn).not.toHaveBeenCalled();
    expect(stderr).toContain("Deletion cancelled.");
    expect(exitCode).toBe(1);
  });

  test("without a terminal and --yes, stops before any request", async () => {
    const { stderr, exitCode } = await runDelete({}, apiDeps);
    expect(getFn).not.toHaveBeenCalled();
    expect(deleteFn).not.toHaveBeenCalled();
    expect(stderr).toContain("Use --yes");
    expect(exitCode).toBe(1);
  });

  test.each([{ json: true }, { format: "json" }, { format: "csv" }] as const)(
    "%j without --yes is refused before any request",
    async (flags) => {
      const { stdout, stderr, exitCode } = await runDelete(flags);
      expect(getFn).not.toHaveBeenCalled();
      expect(deleteFn).not.toHaveBeenCalled();
      expect(stdout).toBe("");
      expect(stderr).toContain("need --yes");
      expect(exitCode).toBe(1);
    },
  );

  test("--format json prints the result", async () => {
    const { stdout } = await runDelete({ yes: true, format: "json" });
    expect(JSON.parse(stdout)).toEqual({ success: true, id: "41100005" });
  });

  test("--format csv prints the result", async () => {
    const { stdout } = await runDelete({ yes: true, format: "csv" });
    expect(stdout.trimEnd()).toBe("property,value\nsuccess,true\nid,41100005");
  });

  test("a spec in use shows the server message, then the hint", async () => {
    deleteFn.mockRejectedValue(
      apiError(409, "spec_in_use", "used by binding 41300001"),
    );
    const { stderr, exitCode } = await runDelete({ yes: true });
    expect(exitCode).toBe(1);
    expect(stderr).toMatch(
      /Error: HTTP 409: used by binding 41300001\n.*observe ingest-pipeline binding list/,
    );
  });

  test("a closed feature gate is reported", async () => {
    deleteFn.mockRejectedValue(apiError(403, "feature_not_enabled", "off"));
    const { stderr, exitCode } = await runDelete({ yes: true });
    expect(exitCode).toBe(1);
    expect(stderr).toContain(FEATURE_NOT_ENABLED_MESSAGE);
  });

  test.each([
    ["the lookup", getFn, {}],
    ["the delete", deleteFn, { yes: true }],
  ])("an unknown ID is reported when %s answers 404", async (_, fn, flags) => {
    fn.mockRejectedValue(apiError(404, "not_found", "nope"));
    const { stdout, stderr, exitCode } = await runDelete(flags);
    expect(exitCode).toBe(1);
    expect(stderr).toContain("Pipeline spec not found: 41100005");
    expect(confirmFn).not.toHaveBeenCalled();
    expect(stdout).not.toContain("Deleted");
  });
});
