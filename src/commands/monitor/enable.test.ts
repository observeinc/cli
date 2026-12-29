import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  mock,
  test,
} from "bun:test";
import { createMockContext, suppressAnsiColor } from "../../test-helpers";
import type { Config } from "../../lib/config";
import { MonitorRuleKind, type MonitorResource } from "../../rest/generated";

const TEST_MONITOR_ID = "41076897";

const loadConfigFn = mock(
  (): Config => ({
    customerId: "test-customer",
    token: "test-token",
    domain: "observeinc.com",
  }),
);

function monitorStub(overrides: Record<string, unknown> = {}): MonitorResource {
  return {
    id: TEST_MONITOR_ID,
    name: "Joe - Test Monitor",
    ruleKind: MonitorRuleKind.Count,
    disabled: false,
    ...overrides,
  } as unknown as MonitorResource;
}

const updateMonitorFn = mock(
  (_params: {
    config: Config;
    id: number;
    patch: Record<string, unknown>;
  }): Promise<MonitorResource> =>
    Promise.resolve(monitorStub({ disabled: false })),
);

let enable: (typeof import("./enable"))["enable"];

const deps = {
  loadConfig: loadConfigFn,
  updateMonitor: updateMonitorFn,
} as Parameters<(typeof import("./enable"))["enable"]>[2];

suppressAnsiColor();

beforeAll(async () => {
  const mod = await import("./enable.ts");
  enable = mod.enable;
});

afterAll(() => {
  mock.restore();
});

describe("monitor enable — ID validation", () => {
  beforeEach(() => {
    updateMonitorFn.mockClear();
  });

  test("ID exceeding MAX_SAFE_INTEGER exits with code 1", async () => {
    const { context, stderr, getExitCode } = createMockContext();
    await enable.call(context, {}, String(Number.MAX_SAFE_INTEGER + 1), deps);
    expect(getExitCode()).toBe(1);
    expect(stderr.join("")).toContain("Invalid monitor ID");
    expect(updateMonitorFn).not.toHaveBeenCalled();
  });

  test("non-integer ID exits with code 1 and does not call updateMonitor", async () => {
    const { context, stderr, getExitCode } = createMockContext();
    await enable.call(context, {}, "abc", deps);
    expect(getExitCode()).toBe(1);
    expect(stderr.join("")).toContain("Invalid monitor ID");
    expect(updateMonitorFn).not.toHaveBeenCalled();
  });

  test("float ID exits with code 1", async () => {
    const { context, stderr, getExitCode } = createMockContext();
    await enable.call(context, {}, "1.5", deps);
    expect(getExitCode()).toBe(1);
    expect(stderr.join("")).toContain("Invalid monitor ID");
  });
});

describe("monitor enable — API forwarding", () => {
  beforeEach(() => {
    updateMonitorFn.mockClear();
  });

  test("calls updateMonitor with disabled: false and the correct numeric ID", async () => {
    const { context } = createMockContext();
    await enable.call(context, {}, TEST_MONITOR_ID, deps);
    expect(updateMonitorFn).toHaveBeenCalledTimes(1);
    expect(updateMonitorFn.mock.calls[0]![0]).toMatchObject({
      id: Number(TEST_MONITOR_ID),
      patch: { disabled: false },
    });
  });
});

describe("monitor enable — output", () => {
  beforeEach(() => {
    updateMonitorFn.mockClear();
  });

  test("prints success message with monitor ID", async () => {
    const { context, stdout } = createMockContext();
    await enable.call(context, {}, TEST_MONITOR_ID, deps);
    expect(stdout.join("")).toContain(TEST_MONITOR_ID);
    expect(stdout.join("")).toContain("enabled");
  });

  test("--json prints the monitor the write returned, disabled: false", async () => {
    const { context, stdout } = createMockContext();
    await enable.call(context, { json: true }, TEST_MONITOR_ID, deps);
    const result = JSON.parse(stdout.join("")) as MonitorResource;
    expect(result).toMatchObject({
      id: TEST_MONITOR_ID,
      name: "Joe - Test Monitor",
      disabled: false,
    });
  });
});

describe("monitor enable — error handling", () => {
  beforeEach(() => {
    updateMonitorFn.mockClear();
    loadConfigFn.mockClear();
  });

  test("loadConfig error exits with code 1 and prints to stderr", async () => {
    loadConfigFn.mockImplementationOnce((): never => {
      throw new Error("no config file found");
    });
    const { context, stderr, getExitCode } = createMockContext();
    await enable.call(context, {}, TEST_MONITOR_ID, deps);
    expect(getExitCode()).toBe(1);
    expect(stderr.join("")).toContain("Error");
  });

  test("updateMonitor error exits with code 1 and prints to stderr", async () => {
    updateMonitorFn.mockImplementationOnce(() =>
      Promise.reject(new Error("network failure")),
    );
    const { context, stderr, getExitCode } = createMockContext();
    await enable.call(context, {}, TEST_MONITOR_ID, deps);
    expect(getExitCode()).toBe(1);
    expect(stderr.join("")).toContain("Error");
  });
});
