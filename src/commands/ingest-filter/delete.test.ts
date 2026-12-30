import { beforeEach, describe, expect, mock, test } from "bun:test";
import { createMockContext } from "../../test-helpers";
import type { Config } from "../../lib/config";
import type { DeleteIngestFilterDeps } from "./delete";
import { deleteIngestFilterCommand } from "./delete";

const config: Config = {
  customerId: "test-customer",
  token: "test-token",
  domain: "observeinc.com",
};

const loadConfigFn = mock(() => config);
const deleteIngestFilterFn = mock(
  (
    _params: Parameters<
      NonNullable<DeleteIngestFilterDeps["deleteIngestFilter"]>
    >[0],
  ) => Promise.resolve(),
);
const confirmFn = mock((_question: string) => Promise.resolve(true));

const deps: DeleteIngestFilterDeps = {
  loadConfig: loadConfigFn,
  deleteIngestFilter: deleteIngestFilterFn,
  confirm: confirmFn,
};

describe("ingest-filter delete", () => {
  beforeEach(() => {
    loadConfigFn.mockClear();
    deleteIngestFilterFn.mockClear();
    confirmFn.mockClear();
  });

  test("deletes the filter after confirmation", async () => {
    const { context, stdout } = createMockContext();
    await deleteIngestFilterCommand.call(context, {}, "f1", deps);

    expect(confirmFn).toHaveBeenCalledTimes(1);
    expect(deleteIngestFilterFn.mock.calls[0]![0]).toEqual({
      config,
      id: "f1",
    });
    expect(stdout.join("")).toContain("deleted");
  });

  test("--yes skips confirmation", async () => {
    const { context } = createMockContext();
    await deleteIngestFilterCommand.call(context, { yes: true }, "f1", deps);

    expect(confirmFn).not.toHaveBeenCalled();
    expect(deleteIngestFilterFn).toHaveBeenCalledTimes(1);
  });

  test("declining confirmation does not delete", async () => {
    confirmFn.mockImplementationOnce(() => Promise.resolve(false));
    const { context, stderr, getExitCode } = createMockContext();
    await deleteIngestFilterCommand.call(context, {}, "f1", deps);

    expect(getExitCode()).toBe(1);
    expect(stderr.join("")).toContain("cancelled");
    expect(deleteIngestFilterFn).not.toHaveBeenCalled();
  });

  test("exits with code 1 on API error", async () => {
    deleteIngestFilterFn.mockImplementationOnce(() =>
      Promise.reject(new Error("Forbidden")),
    );
    const { context, stderr, getExitCode } = createMockContext();
    await deleteIngestFilterCommand.call(context, { yes: true }, "f1", deps);

    expect(getExitCode()).toBe(1);
    expect(stderr.join("")).toContain("Forbidden");
  });
});
