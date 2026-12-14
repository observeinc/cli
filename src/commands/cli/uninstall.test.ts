import { beforeEach, describe, expect, mock, test } from "bun:test";
import { createMockContext, suppressAnsiColor } from "../../test-helpers";
import type { ShellInfo } from "../../lib/shell";
import { uninstall, type UninstallDeps } from "./uninstall";

// The handler's filesystem/shell work is delegated to lib/shell (covered by
// shell.test.ts). Here we inject spies for detectShell/removeObserveBlocks so
// this unit test exercises only the handler's own branching — no real fs.
let shellInfo: ShellInfo;
let removedCount: number;

const detectShellFn = mock(
  (_shell?: string, _home?: string, _xdg?: string): ShellInfo => shellInfo,
);
const removeObserveBlocksFn = mock((_configFile: string) => removedCount);

const removeFileFn = mock((_path: string) => undefined);
let installPath: string | undefined;
const saveStateFn = mock((_patch: object) => undefined);

const deps: UninstallDeps = {
  detectShell: detectShellFn,
  removeObserveBlocks: removeObserveBlocksFn,
  loadState: () => ({ installPath }),
  saveState: saveStateFn,
  removeFile: removeFileFn,
  fileExists: () => true,
};

beforeEach(() => {
  detectShellFn.mockClear();
  removeObserveBlocksFn.mockClear();
  removeFileFn.mockClear();
  saveStateFn.mockClear();
  removeFileFn.mockImplementation(() => undefined);
  installPath = "/usr/local/bin/observe";
  shellInfo = {
    type: "bash",
    configFile: "/home/user/.bashrc",
  } as unknown as ShellInfo;
  removedCount = 1;
});

suppressAnsiColor();

describe("cli uninstall", () => {
  test("reports how many observe blocks were removed", async () => {
    removedCount = 2;
    const { context, stdout } = createMockContext();
    await uninstall.call(context, {}, deps);

    expect(removeObserveBlocksFn).toHaveBeenCalledWith("/home/user/.bashrc");
    const out = stdout.join("");
    expect(out).toContain("Removed 2 observe block(s) from /home/user/.bashrc");
    expect(out).toContain("Uninstall complete.");
  });

  test("reports nothing to remove when no observe blocks are present", async () => {
    removedCount = 0;
    const { context, stdout } = createMockContext();
    await uninstall.call(context, {}, deps);
    expect(stdout.join("")).toContain(
      "No observe entries found in /home/user/.bashrc",
    );
  });

  test("reports when no shell config file is detected", async () => {
    shellInfo = { type: "bash", configFile: null } as unknown as ShellInfo;
    const { context, stdout } = createMockContext();
    await uninstall.call(context, {}, deps);

    expect(removeObserveBlocksFn).not.toHaveBeenCalled();
    expect(stdout.join("")).toContain("No shell config file found");
  });

  test("suppresses output with --quiet but still removes blocks", async () => {
    const { context, stdout } = createMockContext();
    await uninstall.call(context, { quiet: true }, deps);

    expect(removeObserveBlocksFn).toHaveBeenCalledTimes(1);
    expect(stdout.join("")).toBe("");
  });

  test("deletes the installed binary", async () => {
    const { context, stdout } = createMockContext();
    await uninstall.call(context, {}, deps);

    expect(removeFileFn).toHaveBeenCalledWith("/usr/local/bin/observe");
    expect(stdout.join("")).toContain("Removed /usr/local/bin/observe");
  });

  test("never deletes a non-observe executable (running from source)", async () => {
    installPath = undefined;
    const { context } = createMockContext({ execPath: "/usr/local/bin/bun" });
    await uninstall.call(context, {}, deps);
    expect(removeFileFn).not.toHaveBeenCalled();
  });

  test("suggests sudo when the binary cannot be removed", async () => {
    removeFileFn.mockImplementation(() => {
      throw Object.assign(new Error("denied"), { code: "EACCES" });
    });
    const { context } = createMockContext();
    let message = "";
    try {
      await uninstall.call(context, {}, deps);
    } catch (err) {
      message = err instanceof Error ? err.message : String(err);
    }
    expect(message).toContain("sudo observe cli uninstall");
  });

  test("warns instead of claiming success when no binary was removed", async () => {
    installPath = "/tmp/observe-darwin-arm64";
    const { context, stdout } = createMockContext();
    await uninstall.call(context, {}, deps);

    expect(removeFileFn).not.toHaveBeenCalled();
    const out = stdout.join("");
    expect(out).toContain("No observe binary was removed");
    expect(out).toContain("/tmp/observe-darwin-arm64");
    expect(out).not.toContain("Uninstall complete.");
  });

  test("clears the removed install path from state", async () => {
    const { context } = createMockContext();
    await uninstall.call(context, {}, deps);
    expect(saveStateFn).toHaveBeenCalledWith({ installPath: undefined });
  });

  test("does not touch state when nothing was removed", async () => {
    installPath = "/tmp/observe-darwin-arm64";
    const { context } = createMockContext();
    await uninstall.call(context, {}, deps);
    expect(saveStateFn).not.toHaveBeenCalled();
  });

  test("does not suggest sudo on Windows", async () => {
    removeFileFn.mockImplementation(() => {
      throw Object.assign(new Error("denied"), { code: "EPERM" });
    });
    const { context } = createMockContext();
    let message = "";
    try {
      await uninstall.call(context, {}, { ...deps, platform: "win32" });
    } catch (err) {
      message = err instanceof Error ? err.message : String(err);
    }
    expect(message).toContain("Windows cannot delete a running executable");
    expect(message).not.toContain("sudo");
  });
});
