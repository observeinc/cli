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
import { VersionedNotEnabledError } from "../../rest/monitor/versioned";
import { MonitorRuleKind, type MonitorResource } from "../../rest/generated";

const loadConfigFn = mock(
  (): Config => ({
    customerId: "test-customer",
    token: "test-token",
    domain: "observeinc.com",
  }),
);

const STUB_BODY = {
  name: "My Monitor",
  ruleKind: MonitorRuleKind.Count,
  lookbackSeconds: 300,
  inputQuery: { outputStage: "main", stages: [] },
  rules: [],
};

const STUB_CREATE_FILE = JSON.stringify(STUB_BODY);

function monitorStub(overrides: Record<string, unknown> = {}): MonitorResource {
  return {
    id: "99001",
    ...STUB_BODY,
    ...overrides,
  } as unknown as MonitorResource;
}

const createMonitorFn = mock(
  (_params: { config: Config; monitor: object }): Promise<MonitorResource> =>
    Promise.resolve(monitorStub()),
);

const getMonitorFn = mock(
  (_params: { config: Config; id: number }): Promise<MonitorResource | null> =>
    Promise.resolve(monitorStub()),
);

const readFileFn = mock((_path: string): string => STUB_CREATE_FILE);

let create: (typeof import("./create"))["create"];

const deps = {
  loadConfig: loadConfigFn,
  createMonitor: createMonitorFn,
  getMonitor: getMonitorFn,
  readFile: readFileFn,
} as Parameters<(typeof import("./create"))["create"]>[1];

suppressAnsiColor();

beforeAll(async () => {
  const mod = await import("./create.ts");
  create = mod.create;
});

afterAll(() => {
  mock.restore();
});

describe("monitor create — API forwarding", () => {
  beforeEach(() => {
    createMonitorFn.mockClear();
    getMonitorFn.mockClear();
    readFileFn.mockClear();
    loadConfigFn.mockClear();
  });

  test("sends the --file body whole to createMonitor", async () => {
    const body = { ...STUB_BODY, id: "1" };
    readFileFn.mockImplementationOnce(() => JSON.stringify(body));
    const { context, getExitCode } = createMockContext();
    await create.call(context, { file: "/fake/monitor.json" }, deps);
    expect(getExitCode()).toBeUndefined();
    expect(createMonitorFn).toHaveBeenCalledTimes(1);
    expect(createMonitorFn.mock.calls[0]![0].monitor).toEqual(body);
  });

  test("reads file from the provided path", async () => {
    const { context } = createMockContext();
    await create.call(context, { file: "/path/to/monitor.json" }, deps);
    expect(readFileFn).toHaveBeenCalledWith("/path/to/monitor.json");
  });
});

describe("monitor create — output", () => {
  beforeEach(() => {
    createMonitorFn.mockClear();
    getMonitorFn.mockClear();
    readFileFn.mockClear();
  });

  test("prints success message with monitor ID", async () => {
    createMonitorFn.mockImplementationOnce(() =>
      Promise.resolve(monitorStub({ id: "99001" })),
    );
    const { context, stdout } = createMockContext();
    await create.call(context, { file: "/monitor.json" }, deps);
    expect(stdout.join("")).toContain("99001");
    expect(stdout.join("")).toContain("created");
  });

  test("--json fetches and writes the full created monitor", async () => {
    createMonitorFn.mockImplementationOnce(() =>
      Promise.resolve(monitorStub({ id: "99001" })),
    );
    getMonitorFn.mockImplementationOnce(() =>
      Promise.resolve(monitorStub({ id: "99001", name: "My Monitor" })),
    );
    const { context, stdout } = createMockContext();
    await create.call(context, { file: "/monitor.json", json: true }, deps);
    expect(getMonitorFn).toHaveBeenCalledTimes(1);
    expect(getMonitorFn.mock.calls[0]![0]).toMatchObject({ id: 99001 });
    const result = JSON.parse(stdout.join("")) as MonitorResource;
    expect(result).toMatchObject({ id: "99001", name: "My Monitor" });
  });
});

describe("monitor create — file validation", () => {
  beforeEach(() => {
    createMonitorFn.mockClear();
    readFileFn.mockClear();
  });

  test("missing name field exits with code 1", async () => {
    readFileFn.mockImplementationOnce(() =>
      JSON.stringify({ ruleKind: MonitorRuleKind.Count }),
    );
    const { context, stderr, getExitCode } = createMockContext();
    await create.call(context, { file: "/monitor.json" }, deps);
    expect(getExitCode()).toBe(1);
    expect(stderr.join("")).toContain("name");
    expect(createMonitorFn).not.toHaveBeenCalled();
  });

  test("missing ruleKind field exits with code 1", async () => {
    readFileFn.mockImplementationOnce(() =>
      JSON.stringify({ name: "My Monitor" }),
    );
    const { context, stderr, getExitCode } = createMockContext();
    await create.call(context, { file: "/monitor.json" }, deps);
    expect(getExitCode()).toBe(1);
    expect(stderr.join("")).toContain("ruleKind");
    expect(createMonitorFn).not.toHaveBeenCalled();
  });

  test("a masked value exits with code 1 and names its path", async () => {
    readFileFn.mockImplementationOnce(() =>
      JSON.stringify({
        name: "My Monitor",
        ruleKind: "Count",
        inlineActions: {
          hook: { headers: [{ name: "X-Key", value: "***REDACTED***" }] },
        },
      }),
    );
    createMonitorFn.mockClear();
    const { context, stderr, getExitCode } = createMockContext();
    await create.call(context, { file: "/monitor.json" }, deps);
    expect(getExitCode()).toBe(1);
    expect(stderr.join("")).toContain("inlineActions.hook.headers[0].value");
    expect(createMonitorFn).not.toHaveBeenCalled();
  });

  test("invalid JSON in --file exits with code 1 and mentions the flag", async () => {
    readFileFn.mockImplementationOnce(() => "{ invalid json {{");
    const { context, stderr, getExitCode } = createMockContext();
    await create.call(context, { file: "/monitor.json" }, deps);
    expect(getExitCode()).toBe(1);
    expect(stderr.join("")).toContain("--file");
  });
});

describe("monitor create — error handling", () => {
  beforeEach(() => {
    createMonitorFn.mockClear();
    getMonitorFn.mockClear();
    readFileFn.mockClear();
    loadConfigFn.mockClear();
  });

  test("createMonitor rejection exits with code 1 and prints to stderr", async () => {
    createMonitorFn.mockImplementationOnce(() =>
      Promise.reject(new Error("network failure")),
    );
    const { context, stderr, getExitCode } = createMockContext();
    await create.call(context, { file: "/monitor.json" }, deps);
    expect(getExitCode()).toBe(1);
    expect(stderr.join("")).toContain("Error");
  });

  test("a closed gate prints that the versioned API is not enabled", async () => {
    createMonitorFn.mockImplementationOnce(() =>
      Promise.reject(new VersionedNotEnabledError()),
    );
    const { context, stderr, getExitCode } = createMockContext();
    await create.call(context, { file: "/monitor.json" }, deps);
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
    await create.call(context, { file: "/monitor.json" }, deps);
    expect(getExitCode()).toBe(1);
    expect(stderr.join("")).toContain("Error");
  });

  test("readFile throwing exits with code 1", async () => {
    readFileFn.mockImplementationOnce((): never => {
      throw new Error(
        "ENOENT: no such file or directory, open '/monitor.json'",
      );
    });
    const { context, stderr, getExitCode } = createMockContext();
    await create.call(context, { file: "/monitor.json" }, deps);
    expect(getExitCode()).toBe(1);
    expect(stderr.join("")).toContain("Error");
  });

  test("createMonitor returning invalid id exits with code 1", async () => {
    createMonitorFn.mockImplementationOnce(() =>
      Promise.resolve({ id: undefined } as unknown as MonitorResource),
    );
    const { context, stderr, getExitCode } = createMockContext();
    await create.call(context, { file: "/monitor.json" }, deps);
    expect(getExitCode()).toBe(1);
    expect(stderr.join("")).toContain("Error");
  });

  test("getMonitor returning null after create exits with code 1", async () => {
    createMonitorFn.mockImplementationOnce(() =>
      Promise.resolve(monitorStub({ id: "99001" })),
    );
    getMonitorFn.mockImplementationOnce(() => Promise.resolve(null));
    const { context, stderr, getExitCode } = createMockContext();
    await create.call(context, { file: "/monitor.json", json: true }, deps);
    expect(getExitCode()).toBe(1);
    expect(stderr.join("")).toContain("Error");
  });
});
