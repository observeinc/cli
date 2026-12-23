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
import { VersionedNotEnabledError } from "../../rest/monitor/versioned";

const loadConfigFn = mock(
  (): Config => ({
    customerId: "test-customer",
    token: "test-token",
    domain: "observeinc.com",
  }),
);

const TEST_MONITOR_ID = "41076897";

function monitorStub(overrides: Record<string, unknown> = {}): MonitorResource {
  return {
    id: TEST_MONITOR_ID,
    name: "Joe - Test Monitor",
    ruleKind: MonitorRuleKind.Count,
    lookbackSeconds: 300,
    ...overrides,
  } as unknown as MonitorResource;
}

const STUB_FILE = JSON.stringify(monitorStub());

const updateMonitorFn = mock(
  (_params: { config: Config; id: number }): Promise<void> => Promise.resolve(),
);

const getMonitorFn = mock(
  (_params: { config: Config; id: number }): Promise<MonitorResource | null> =>
    Promise.resolve(monitorStub()),
);

const readFileFn = mock((_path: string): string => STUB_FILE);

let update: (typeof import("./update"))["update"];

const deps = {
  loadConfig: loadConfigFn,
  updateMonitor: updateMonitorFn,
  getMonitor: getMonitorFn,
  readFile: readFileFn,
} as Parameters<(typeof import("./update"))["update"]>[2];

suppressAnsiColor();

beforeAll(async () => {
  const mod = await import("./update.ts");
  update = mod.update;
});

afterAll(() => {
  mock.restore();
});

describe("monitor update — ID validation", () => {
  beforeEach(() => {
    updateMonitorFn.mockClear();
    getMonitorFn.mockClear();
  });

  test("non-integer ID exits with code 1 and does not call updateMonitor", async () => {
    const { context, stderr, getExitCode } = createMockContext();
    await update.call(context, { file: "/monitor.json" }, "abc", deps);
    expect(getExitCode()).toBe(1);
    expect(stderr.join("")).toContain("Invalid monitor ID");
    expect(updateMonitorFn).not.toHaveBeenCalled();
  });

  test("float ID exits with code 1", async () => {
    const { context, stderr, getExitCode } = createMockContext();
    await update.call(context, { file: "/monitor.json" }, "1.5", deps);
    expect(getExitCode()).toBe(1);
    expect(stderr.join("")).toContain("Invalid monitor ID");
  });

  test("ID exceeding MAX_SAFE_INTEGER exits with code 1", async () => {
    const { context, stderr, getExitCode } = createMockContext();
    await update.call(
      context,
      { file: "/monitor.json" },
      String(Number.MAX_SAFE_INTEGER + 1),
      deps,
    );
    expect(getExitCode()).toBe(1);
    expect(stderr.join("")).toContain("Invalid monitor ID");
    expect(updateMonitorFn).not.toHaveBeenCalled();
  });
});

describe("monitor update — API forwarding", () => {
  beforeEach(() => {
    updateMonitorFn.mockClear();
    getMonitorFn.mockClear();
    readFileFn.mockClear();
  });

  test("passes numeric ID and the --file body whole to updateMonitor", async () => {
    const { context } = createMockContext();
    await update.call(
      context,
      { file: "/monitor.json" },
      TEST_MONITOR_ID,
      deps,
    );
    expect(updateMonitorFn).toHaveBeenCalledTimes(1);
    expect(updateMonitorFn.mock.calls[0]![0]).toMatchObject({
      id: Number(TEST_MONITOR_ID),
      patch: monitorStub(),
    });
  });

  test("does not call getMonitor when --json is not set", async () => {
    const { context } = createMockContext();
    await update.call(
      context,
      { file: "/monitor.json" },
      TEST_MONITOR_ID,
      deps,
    );
    expect(getMonitorFn).not.toHaveBeenCalled();
  });

  test("calls getMonitor with numeric ID when --json is set", async () => {
    const { context } = createMockContext();
    await update.call(
      context,
      { file: "/monitor.json", json: true },
      TEST_MONITOR_ID,
      deps,
    );
    expect(getMonitorFn).toHaveBeenCalledTimes(1);
    expect(getMonitorFn.mock.calls[0]![0]).toMatchObject({
      id: Number(TEST_MONITOR_ID),
    });
  });
});

describe("monitor update — masked values", () => {
  beforeEach(() => updateMonitorFn.mockClear());

  test("a masked value is sent back as it is", async () => {
    const file = {
      id: "42",
      name: "n",
      lookbackSeconds: 600,
      inlineActions: { hook: { headers: [{ value: "***REDACTED***" }] } },
    };
    readFileFn.mockImplementationOnce(() => JSON.stringify(file));
    const { context, getExitCode } = createMockContext();
    await update.call(context, { file: "/m.json" }, "42", deps);
    expect(getExitCode()).toBeUndefined();
    expect(updateMonitorFn.mock.calls[0]![0]).toMatchObject({
      id: 42,
      patch: file,
    });
  });
});

describe("monitor update — output", () => {
  beforeEach(() => {
    updateMonitorFn.mockClear();
    getMonitorFn.mockClear();
  });

  test("prints success message with monitor ID", async () => {
    const { context, stdout } = createMockContext();
    await update.call(
      context,
      { file: "/monitor.json" },
      TEST_MONITOR_ID,
      deps,
    );
    expect(stdout.join("")).toContain(TEST_MONITOR_ID);
    expect(stdout.join("")).toContain("updated");
  });

  test("--json writes the updated monitor", async () => {
    getMonitorFn.mockImplementationOnce(() =>
      Promise.resolve(monitorStub({ name: "Updated Name" })),
    );
    const { context, stdout } = createMockContext();
    await update.call(
      context,
      { file: "/monitor.json", json: true },
      TEST_MONITOR_ID,
      deps,
    );
    const result = JSON.parse(stdout.join("")) as MonitorResource;
    expect(result).toMatchObject({ id: TEST_MONITOR_ID, name: "Updated Name" });
  });
});

describe("monitor update — error handling", () => {
  beforeEach(() => {
    updateMonitorFn.mockClear();
    loadConfigFn.mockClear();
    readFileFn.mockClear();
  });

  test("updateMonitor rejection exits with code 1 and prints to stderr", async () => {
    updateMonitorFn.mockImplementationOnce(() =>
      Promise.reject(new Error("network failure")),
    );
    const { context, stderr, getExitCode } = createMockContext();
    await update.call(
      context,
      { file: "/monitor.json" },
      TEST_MONITOR_ID,
      deps,
    );
    expect(getExitCode()).toBe(1);
    expect(stderr.join("")).toContain("Error");
  });

  test("a closed gate prints that the versioned API is not enabled", async () => {
    updateMonitorFn.mockImplementationOnce(() =>
      Promise.reject(new VersionedNotEnabledError()),
    );
    const { context, stderr, getExitCode } = createMockContext();
    await update.call(
      context,
      { file: "/monitor.json" },
      TEST_MONITOR_ID,
      deps,
    );
    expect(getExitCode()).toBe(1);
    expect(stderr.join("")).toContain(
      "The versioned monitor API is not enabled for this tenant.",
    );
  });

  test("loadConfig error exits with code 1 and prints to stderr", async () => {
    loadConfigFn.mockImplementationOnce((): never => {
      throw new Error("no config file found");
    });
    const { context, stderr, getExitCode } = createMockContext();
    await update.call(
      context,
      { file: "/monitor.json" },
      TEST_MONITOR_ID,
      deps,
    );
    expect(getExitCode()).toBe(1);
    expect(stderr.join("")).toContain("Error");
  });

  test("readFile throwing exits with code 1", async () => {
    readFileFn.mockImplementationOnce((): never => {
      throw new Error("ENOENT: no such file or directory");
    });
    const { context, stderr, getExitCode } = createMockContext();
    await update.call(
      context,
      { file: "/monitor.json" },
      TEST_MONITOR_ID,
      deps,
    );
    expect(getExitCode()).toBe(1);
    expect(stderr.join("")).toContain("Error");
  });

  test("invalid JSON in --file exits with code 1 and mentions the flag", async () => {
    readFileFn.mockImplementationOnce(() => "{ bad json }");
    const { context, stderr, getExitCode } = createMockContext();
    await update.call(
      context,
      { file: "/monitor.json" },
      TEST_MONITOR_ID,
      deps,
    );
    expect(getExitCode()).toBe(1);
    expect(stderr.join("")).toContain("--file");
  });

  test("getMonitor returning null after update exits with code 1", async () => {
    getMonitorFn.mockImplementationOnce(() => Promise.resolve(null));
    const { context, stderr, getExitCode } = createMockContext();
    await update.call(
      context,
      { file: "/monitor.json", json: true },
      TEST_MONITOR_ID,
      deps,
    );
    expect(getExitCode()).toBe(1);
    expect(stderr.join("")).toContain("Error");
  });
});

describe("monitor update — --file shape", () => {
  beforeEach(() => {
    updateMonitorFn.mockClear();
    getMonitorFn.mockClear();
  });

  for (const [label, content] of [
    ["an array", "[]"],
    ["an array of objects", '[{"name":"x"}]'],
    ["null", "null"],
    ["a string", '"abc"'],
    ["a number", "5"],
    ["a boolean", "true"],
  ] as const) {
    test(`${label} exits with code 1 and does not call updateMonitor`, async () => {
      readFileFn.mockImplementationOnce(() => content);
      const { context, stderr, getExitCode } = createMockContext();
      await update.call(
        context,
        { file: "/monitor.json" },
        TEST_MONITOR_ID,
        deps,
      );
      expect(getExitCode()).toBe(1);
      expect(stderr.join("")).toContain("--file must contain a JSON object");
      expect(updateMonitorFn).not.toHaveBeenCalled();
    });
  }
});
