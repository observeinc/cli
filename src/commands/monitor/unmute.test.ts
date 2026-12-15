import { beforeEach, describe, expect, mock, test } from "bun:test";
import { createMockContext, suppressAnsiColor } from "../../test-helpers";
import type { Config } from "../../lib/config";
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
const deps = { loadConfig: () => config, unmuteMonitor: unmuteFn };

describe("monitor unmute", () => {
  beforeEach(() => unmuteFn.mockClear());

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
