import { beforeEach, describe, expect, mock, test } from "bun:test";
import type { deletePipelineVersion } from "../../../rest/ingest-pipeline/delete-pipeline-version";
import type { getPipelineVersion } from "../../../rest/ingest-pipeline/get-pipeline-version";
import { createMockContext, suppressAnsiColor } from "../../../test-helpers";
import { apiError, loadConfigStub } from "../test-fixtures";
import { remove } from "./delete";
import { versionStub } from "./test-fixtures";

suppressAnsiColor();

const getFn = mock<typeof getPipelineVersion>();
const deleteFn = mock<typeof deletePipelineVersion>();
const confirmFn = mock<(name: string) => Promise<boolean>>();
const apiDeps = {
  loadConfig: loadConfigStub,
  getPipelineVersion: getFn,
  deletePipelineVersion: deleteFn,
};

async function runDelete(
  flags: Parameters<typeof remove>[0],
  deps: Parameters<typeof remove>[3] = { ...apiDeps, confirmFn },
) {
  const { context, stdout, stderr, getExitCode } = createMockContext();
  await remove.call(context, flags, "41100005", "41200007", deps);
  return {
    stdout: stdout.join(""),
    stderr: stderr.join(""),
    exitCode: getExitCode(),
  };
}

describe("ingest-pipeline version delete", () => {
  beforeEach(() => {
    getFn.mockReset();
    getFn.mockResolvedValue(versionStub());
    deleteFn.mockReset();
    deleteFn.mockResolvedValue();
    confirmFn.mockReset();
    confirmFn.mockResolvedValue(true);
  });

  test("--yes deletes without a lookup or a prompt", async () => {
    const { stdout, exitCode } = await runDelete({ yes: true });
    expect(deleteFn.mock.calls[0]![0]).toMatchObject({
      specId: "41100005",
      versionId: "41200007",
    });
    expect(getFn).not.toHaveBeenCalled();
    expect(confirmFn).not.toHaveBeenCalled();
    expect(stdout).toContain("Deleted pipeline version 41200007.");
    expect(exitCode).toBeUndefined();
  });

  test("asks with the name of the version, then deletes", async () => {
    await runDelete({});
    expect(confirmFn.mock.calls).toEqual([["app/service-logs@1.2.0"]]);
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
    expect(JSON.parse(stdout)).toEqual({ success: true, id: "41200007" });
  });

  test("--format csv prints the result", async () => {
    const { stdout } = await runDelete({ yes: true, format: "csv" });
    expect(stdout.trimEnd()).toBe("property,value\nsuccess,true\nid,41200007");
  });

  test("a version in use shows the server message, then the hint", async () => {
    deleteFn.mockRejectedValue(
      apiError(409, "version_in_use", "used by binding 41300001"),
    );
    const { stderr, exitCode } = await runDelete({ yes: true });
    expect(exitCode).toBe(1);
    expect(stderr).toMatch(
      /Error: HTTP 409: used by binding 41300001\n.*observe ingest-pipeline binding list/,
    );
  });

  test.each([
    ["the lookup", getFn, {}],
    ["the delete", deleteFn, { yes: true }],
  ])("an unknown ID is reported when %s answers 404", async (_, fn, flags) => {
    fn.mockRejectedValue(apiError(404, "not_found", "nope"));
    const { stdout, stderr, exitCode } = await runDelete(flags);
    expect(exitCode).toBe(1);
    expect(stderr).toContain(
      "Pipeline version not found: 41200007 in spec 41100005",
    );
    expect(confirmFn).not.toHaveBeenCalled();
    expect(stdout).not.toContain("Deleted");
  });
});
