import { PassThrough } from "node:stream";
import { beforeEach, describe, expect, mock, test } from "bun:test";
import { createMockContext, suppressAnsiColor } from "../../test-helpers";
import type { Config } from "../../lib/config";
import {
  MonitorMuteTargetKind,
  type MonitorMuteResource,
} from "../../rest/generated";
import { ResponseError } from "../../rest/generated/runtime";
import { FEATURE_NOT_ENABLED_MESSAGE } from "../../lib/format-error";
import { unmute } from "./unmute";

suppressAnsiColor();

const config: Config = {
  customerId: "test-customer",
  token: "test-token",
  domain: "observeinc.com",
};

const unmuteFn = mock(
  (_p: { config: Config; id: number }): Promise<void> => Promise.resolve(),
);
function muteStub(id: string, ...monitorIds: string[]): MonitorMuteResource {
  return {
    id,
    label: `rule ${id}`,
    target: {
      kind: MonitorMuteTargetKind.Monitors,
      monitors: monitorIds.map((monitorId) => ({ id: monitorId })),
    },
  } as unknown as MonitorMuteResource;
}

let mutes: MonitorMuteResource[] = [];
const listFn = mock((_p: { config: Config; filter?: string }) =>
  Promise.resolve({
    monitorMutes: mutes,
    meta: { totalCount: mutes.length },
  }),
);
const confirmFn = mock((_question: string) => Promise.resolve(true));
const deps = {
  loadConfig: () => config,
  unmuteMonitor: unmuteFn,
  listMonitorMutes: listFn,
};

describe("monitor unmute", () => {
  beforeEach(() => {
    mutes = [];
    unmuteFn.mockClear();
    listFn.mockClear();
    confirmFn.mockClear();
  });

  test("asks before deleting a rule that targets only this monitor", async () => {
    mutes = [muteStub("5", "42"), muteStub("6", "42", "43")];
    const { context } = createMockContext();
    await unmute.call(context, {}, "42", { ...deps, confirmFn });
    expect(listFn.mock.calls[0]![0].filter).toBe(
      "target.monitors.exists(m, m.id == 42)",
    );
    expect(confirmFn.mock.calls[0]![0]).toContain('5 ("rule 5")');
    expect(confirmFn.mock.calls[0]![0]).not.toContain("rule 6");
    expect(unmuteFn).toHaveBeenCalledTimes(1);
  });

  test("the prompt goes to stderr, so --json output stays clean", async () => {
    mutes = [muteStub("5", "42")];
    const { context, stdout, stderr } = createMockContext();
    const stdin = Object.assign(new PassThrough(), { isTTY: true });
    stdin.write("y\n");
    Object.assign(context.process, { stdin });
    await unmute.call(context, { json: true }, "42", deps);
    expect(stderr.join("")).toContain("Continue? [y/N]");
    expect(JSON.parse(stdout.join(""))).toEqual({ success: true, id: "42" });
  });

  test("a declined prompt does not unmute", async () => {
    mutes = [muteStub("5", "42")];
    confirmFn.mockImplementationOnce(() => Promise.resolve(false));
    const { context, stderr, getExitCode } = createMockContext();
    await unmute.call(context, {}, "42", { ...deps, confirmFn });
    expect(getExitCode()).toBe(1);
    expect(stderr.join("")).toContain("cancelled");
    expect(unmuteFn).not.toHaveBeenCalled();
  });

  test("without a TTY or --yes it refuses and names --yes", async () => {
    mutes = [muteStub("5", "42")];
    const { context, stderr, getExitCode } = createMockContext();
    await unmute.call(context, {}, "42", deps);
    expect(getExitCode()).toBe(1);
    expect(stderr.join("")).toContain("Use --yes");
    expect(unmuteFn).not.toHaveBeenCalled();
  });

  test("--yes unmutes without listing the rules", async () => {
    mutes = [muteStub("5", "42")];
    const { context } = createMockContext();
    await unmute.call(context, { yes: true }, "42", deps);
    expect(listFn).not.toHaveBeenCalled();
    expect(unmuteFn).toHaveBeenCalledTimes(1);
  });

  test("does not ask when no rule would be deleted", async () => {
    mutes = [muteStub("6", "42", "43")];
    const { context } = createMockContext();
    await unmute.call(context, {}, "42", { ...deps, confirmFn });
    expect(confirmFn).not.toHaveBeenCalled();
    expect(unmuteFn).toHaveBeenCalledTimes(1);
  });

  test("unmutes by numeric ID", async () => {
    const { context, stdout } = createMockContext();
    await unmute.call(context, {}, "42", deps);
    expect(unmuteFn.mock.calls[0]![0]).toMatchObject({ id: 42 });
    expect(stdout.join("")).toContain("42 unmuted");
  });

  test("--json prints the result", async () => {
    const { context, stdout } = createMockContext();
    await unmute.call(context, { json: true }, "42", deps);
    expect(JSON.parse(stdout.join(""))).toEqual({ success: true, id: "42" });
  });

  test("an invalid ID exits 1 without calling the API", async () => {
    const { context, stderr, getExitCode } = createMockContext();
    await unmute.call(context, {}, "abc", deps);
    expect(getExitCode()).toBe(1);
    expect(stderr.join("")).toContain("Invalid monitor ID");
    expect(unmuteFn).not.toHaveBeenCalled();
  });

  test("a closed feature gate prints the not-enabled message", async () => {
    unmuteFn.mockImplementationOnce(() =>
      Promise.reject(
        new ResponseError(
          new Response(
            JSON.stringify({
              type: "feature_not_enabled",
              message: "this feature is currently not accessible",
            }),
            { status: 403 },
          ),
        ),
      ),
    );
    const { context, stderr, getExitCode } = createMockContext();
    await unmute.call(context, {}, "42", deps);
    expect(getExitCode()).toBe(1);
    expect(stderr.join("")).toContain(FEATURE_NOT_ENABLED_MESSAGE);
  });

  test("a 404 exits 1 with the status", async () => {
    unmuteFn.mockImplementationOnce(() =>
      Promise.reject(new ResponseError(new Response("", { status: 404 }))),
    );
    const { context, stderr, getExitCode } = createMockContext();
    await unmute.call(context, {}, "42", deps);
    expect(getExitCode()).toBe(1);
    expect(stderr.join("")).toContain("404");
  });
});

describe("monitor routes", () => {
  test("action and unmute are registered", async () => {
    const { monitorRoutes } = await import("./index");
    expect(monitorRoutes).toBeDefined();
  });
});
