import { beforeEach, describe, expect, mock, test } from "bun:test";
import { FEATURE_NOT_ENABLED_MESSAGE } from "../../../lib/format-error";
import { PipelineBindingState } from "../../../rest/generated";
import type { deletePipelineBinding } from "../../../rest/ingest-pipeline/delete-pipeline-binding";
import type { getPipelineBinding } from "../../../rest/ingest-pipeline/get-pipeline-binding";
import { createMockContext, suppressAnsiColor } from "../../../test-helpers";
import { apiError, loadConfigStub } from "../test-fixtures";
import { remove } from "./delete";
import { bindingStub, statusStub } from "./test-fixtures";

suppressAnsiColor();

const getFn = mock<typeof getPipelineBinding>();
const deleteFn = mock<typeof deletePipelineBinding>();
const confirmFn = mock<(name: string) => Promise<boolean>>();
const apiDeps = {
  loadConfig: loadConfigStub,
  getPipelineBinding: getFn,
  deletePipelineBinding: deleteFn,
};
const DELETING = bindingStub({
  status: statusStub({ state: PipelineBindingState.Deleting }),
});

async function runDelete(
  flags: Parameters<typeof remove>[0],
  deps: Parameters<typeof remove>[2] = { ...apiDeps, confirmFn },
) {
  const { context, stdout, stderr, getExitCode } = createMockContext();
  await remove.call(context, flags, "41300001", deps);
  return {
    stdout: stdout.join(""),
    stderr: stderr.join(""),
    exitCode: getExitCode(),
  };
}

describe("ingest-pipeline binding delete", () => {
  beforeEach(() => {
    getFn.mockReset();
    getFn.mockResolvedValue(bindingStub());
    deleteFn.mockReset();
    deleteFn.mockResolvedValue(DELETING);
    confirmFn.mockReset();
    confirmFn.mockResolvedValue(true);
  });

  test("--yes deletes without a lookup or a prompt and shows the state", async () => {
    const { stdout, exitCode } = await runDelete({ yes: true });
    expect(deleteFn.mock.calls[0]![0].id).toBe("41300001");
    expect(getFn).not.toHaveBeenCalled();
    expect(confirmFn).not.toHaveBeenCalled();
    expect(stdout).toContain(
      'Deleting pipeline binding 41300001 — "Shop logs"',
    );
    expect(stdout).toContain("State: Deleting\n");
    expect(stdout).toContain(
      "  observe ingest-pipeline binding view 41300001\n",
    );
    expect(exitCode).toBeUndefined();
  });

  test("asks with the label, says what stops, then deletes", async () => {
    const { stdout } = await runDelete({});
    expect(getFn.mock.calls[0]![0]).toMatchObject({
      id: "41300001",
      expand: true,
    });
    expect(confirmFn.mock.calls).toEqual([["Shop logs"]]);
    expect(stdout).toContain('no more data to dataset "app/shaped"');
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

  test("--format json prints only the binding", async () => {
    const { stdout } = await runDelete({ yes: true, format: "json" });
    expect(JSON.parse(stdout)).toEqual(DELETING);
  });

  test("--format csv prints only the binding", async () => {
    const { stdout } = await runDelete({ yes: true, format: "csv" });
    expect(stdout).toStartWith("property,value\nid,41300001\n");
    expect(stdout).toContain("status.state,Deleting\n");
  });

  test("a busy binding shows the server message, then the hint", async () => {
    deleteFn.mockRejectedValue(
      apiError(409, "binding_busy", "is Provisioning"),
    );
    const { stdout, stderr, exitCode } = await runDelete({ yes: true });
    expect(exitCode).toBe(1);
    expect(stderr).toMatch(
      /Error: HTTP 409: is Provisioning\n.*observe ingest-pipeline binding view/,
    );
    expect(stdout).not.toContain("Deleting pipeline binding");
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
    const { stderr, exitCode } = await runDelete(flags);
    expect(exitCode).toBe(1);
    expect(stderr).toContain("Pipeline binding not found: 41300001");
    expect(confirmFn).not.toHaveBeenCalled();
  });
});
