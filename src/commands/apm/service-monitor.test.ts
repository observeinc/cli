import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  mock,
  test,
} from "bun:test";
import type { LocalContext } from "../../context";
import type { Config } from "../../lib/config";
import { FEATURE_NOT_ENABLED_MESSAGE } from "../../lib/format-error";
import type { ApmServiceMonitorsListResponse } from "../../rest/generated";
import { ResponseError } from "../../rest/generated/runtime";
import { createWriter } from "../../lib/writer";

type ServiceMonitor = ApmServiceMonitorsListResponse["monitors"][number];

const loadConfigFn = mock(
  (): Config => ({
    customerId: "test-customer",
    token: "test-token",
    domain: "observeinc.com",
  }),
);

// The generated monitor row has many unrelated fields; only the ones the
// command reads are filled in.
function monitorStub(overrides: Record<string, unknown> = {}): ServiceMonitor {
  return {
    id: "42",
    name: "checkout error rate",
    ruleKind: "Threshold",
    health: "Running",
    alertState: "Triggering",
    muteState: "NotMuted",
    ...overrides,
  } as unknown as ServiceMonitor;
}

function responseStub(
  monitors: ServiceMonitor[] = [monitorStub()],
  meta: Partial<ApmServiceMonitorsListResponse["meta"]> = {},
): ApmServiceMonitorsListResponse {
  return {
    monitors,
    meta: { totalCount: monitors.length, limit: 100, offset: 0, ...meta },
  };
}

const listApmServiceMonitorsFn = mock(
  (_params: object): Promise<ApmServiceMonitorsListResponse> =>
    Promise.resolve(responseStub()),
);

const deps = {
  loadConfig: loadConfigFn,
  listApmServiceMonitors: listApmServiceMonitorsFn,
} as Parameters<(typeof import("./service-monitor"))["serviceMonitor"]>[1];

const identity = {
  serviceName: "checkout",
  environment: "prod",
  serviceNamespace: "shop",
};

let serviceMonitor: (typeof import("./service-monitor"))["serviceMonitor"];
let previousNoColor: string | undefined;
let previousForceColor: string | undefined;

beforeAll(async () => {
  previousNoColor = process.env.NO_COLOR;
  previousForceColor = process.env.FORCE_COLOR;
  process.env.NO_COLOR = "1";
  process.env.FORCE_COLOR = "0";
  serviceMonitor = (await import("./service-monitor.ts")).serviceMonitor;
});

afterAll(() => {
  mock.restore();
  if (previousNoColor === undefined) delete process.env.NO_COLOR;
  else process.env.NO_COLOR = previousNoColor;
  if (previousForceColor === undefined) delete process.env.FORCE_COLOR;
  else process.env.FORCE_COLOR = previousForceColor;
});

function createMockContext() {
  const stdout: string[] = [];
  const stderr: string[] = [];
  const processMock = {
    exitCode: undefined as number | undefined,
    stdout: { write: (m: string) => (stdout.push(m), true) },
    stderr: { write: (m: string) => (stderr.push(m), true) },
  };
  const context = {
    process: processMock,
    writer: createWriter({ process: processMock }),
  } as unknown as LocalContext;
  return { context, stdout, stderr, getExitCode: () => processMock.exitCode };
}

describe("apm service-monitor list", () => {
  beforeEach(() => {
    listApmServiceMonitorsFn.mockClear();
    loadConfigFn.mockClear();
  });

  test("forwards the service identity, paging, and sort", async () => {
    const { context } = createMockContext();
    await serviceMonitor.call(
      context,
      {
        ...identity,
        serviceType: "Messaging",
        limit: 25,
        offset: 50,
        sort: "-label",
        json: true,
      },
      deps,
    );
    const arg = listApmServiceMonitorsFn.mock.calls[0]![0] as Record<
      string,
      unknown
    >;
    expect(arg).toMatchObject({
      ...identity,
      serviceType: "Messaging",
      limit: 25,
      offset: 50,
      orderBy: "-label",
    });
  });

  test("forwards a comma-separated --sort unchanged", async () => {
    for (const sort of ["label,-id", "-label", "id,label"]) {
      listApmServiceMonitorsFn.mockClear();
      const { context } = createMockContext();
      await serviceMonitor.call(
        context,
        { ...identity, sort, json: true },
        deps,
      );
      expect(listApmServiceMonitorsFn.mock.calls[0]![0]).toMatchObject({
        orderBy: sort,
      });
    }
  });

  test("sends no time window", async () => {
    const { context } = createMockContext();
    await serviceMonitor.call(context, { ...identity, json: true }, deps);
    const arg = listApmServiceMonitorsFn.mock.calls[0]![0] as Record<
      string,
      unknown
    >;
    expect(arg).not.toHaveProperty("startTime");
    expect(arg).not.toHaveProperty("endTime");
  });

  test("--json prints the full envelope (monitors + meta)", async () => {
    const { context, stdout } = createMockContext();
    await serviceMonitor.call(context, { ...identity, json: true }, deps);
    const parsed = JSON.parse(stdout.join(""));
    expect(parsed).toHaveProperty("meta");
    expect(parsed.monitors[0].id).toBe("42");
  });

  test("--format json matches --json", async () => {
    const { context, stdout } = createMockContext();
    await serviceMonitor.call(context, { ...identity, format: "json" }, deps);
    expect(JSON.parse(stdout.join("")).monitors).toHaveLength(1);
  });

  test("table shows every field by default", async () => {
    const { context, stdout } = createMockContext();
    await serviceMonitor.call(context, identity, deps);
    const out = stdout.join("");
    for (const header of [
      "ID",
      "NAME",
      "RULE KIND",
      "HEALTH",
      "ALERT STATE",
      "MUTE STATE",
    ]) {
      expect(out).toContain(header);
    }
    expect(out).toContain("checkout error rate");
    expect(out).toContain("Threshold");
    expect(out).toContain("Triggering");
    expect(out).toContain("NotMuted");
  });

  test("--fields selects columns", async () => {
    const { context, stdout } = createMockContext();
    await serviceMonitor.call(
      context,
      { ...identity, fields: ["id", "name"] },
      deps,
    );
    const out = stdout.join("");
    expect(out).toContain("NAME");
    expect(out).not.toContain("MUTE STATE");
  });

  test("a partial page reports the total and hints at the next page", async () => {
    listApmServiceMonitorsFn.mockResolvedValueOnce(
      responseStub([monitorStub()], { totalCount: 5, limit: 1, offset: 0 }),
    );
    const { context, stdout } = createMockContext();
    await serviceMonitor.call(context, identity, deps);
    const out = stdout.join("");
    expect(out).toContain("Found 1 of 5 monitor(s)");
    expect(out).toContain("--offset 1");
  });

  test("empty result does not claim the service is unmonitored", async () => {
    listApmServiceMonitorsFn.mockResolvedValueOnce(responseStub([]));
    const { context, stdout } = createMockContext();
    await serviceMonitor.call(context, identity, deps);
    const out = stdout.join("");
    expect(out).toContain("No monitors visible to you");
    expect(out).toContain("does not mean");
    expect(out).toContain("you have permission to view");
  });

  test("an empty page past the last monitor names the offset, not hidden monitors", async () => {
    listApmServiceMonitorsFn.mockResolvedValueOnce(
      responseStub([], { totalCount: 3, limit: 100, offset: 500 }),
    );
    const { context, stdout } = createMockContext();
    await serviceMonitor.call(context, { ...identity, offset: 500 }, deps);
    const out = stdout.join("");
    expect(out).toContain("Offset 500 is past the end of the results");
    expect(out).toContain("3 monitors matched");
    expect(out).not.toContain("No monitors visible to you");
    expect(out).not.toContain("you have permission to view");
  });

  test("an empty result without --service-type says what was looked up and that the type defaulted", async () => {
    listApmServiceMonitorsFn.mockResolvedValueOnce(responseStub([]));
    const { context, stdout } = createMockContext();
    await serviceMonitor.call(context, identity, deps);
    const out = stdout.join("");
    expect(out).toContain(
      "Looked up checkout in prod, namespace shop, type Service",
    );
    expect(out).toContain("--service-type was omitted, which means Service");
    expect(out).not.toContain("You passed namespace");
    expect(out).toContain("you have permission to view");
  });

  test('a "-" namespace explains where the dash comes from and that the API matches no such namespace', async () => {
    listApmServiceMonitorsFn.mockResolvedValueOnce(responseStub([]));
    const { context, stdout } = createMockContext();
    await serviceMonitor.call(
      context,
      { ...identity, serviceNamespace: "-" },
      deps,
    );
    expect(stdout.join("")).toContain(
      'You passed namespace "-". apm service-health list prints "-" for a service with no namespace, but the API receives the literal string "-" and matches no such namespace. Services with an empty namespace can\'t be looked up yet.',
    );
  });

  test("an empty result with --service-type does not suggest the type was defaulted", async () => {
    listApmServiceMonitorsFn.mockResolvedValueOnce(responseStub([]));
    const { context, stdout } = createMockContext();
    await serviceMonitor.call(
      context,
      { ...identity, serviceType: "Messaging" },
      deps,
    );
    const out = stdout.join("");
    expect(out).toContain("type Messaging");
    expect(out).not.toContain("was omitted");
  });

  test("a default-type lookup that returns monitors says the type defaulted", async () => {
    const { context, stdout } = createMockContext();
    await serviceMonitor.call(context, identity, deps);
    const out = stdout.join("");
    expect(out).toContain("Type defaulted to Service");
    expect(out).toContain("--service-type Database or Messaging");
  });

  test("an explicit --service-type prints no defaulted-type note", async () => {
    const { context, stdout } = createMockContext();
    await serviceMonitor.call(
      context,
      { ...identity, serviceType: "Database" },
      deps,
    );
    expect(stdout.join("")).not.toContain("Type defaulted");
  });

  test("json and csv output carry no defaulted-type note", async () => {
    for (const flags of [{ json: true }, { format: "csv" as const }]) {
      const { context, stdout } = createMockContext();
      await serviceMonitor.call(context, { ...identity, ...flags }, deps);
      expect(stdout.join("")).not.toContain("Type defaulted");
    }
  });

  describe("--format csv", () => {
    test("prints only the header and one line per row", async () => {
      listApmServiceMonitorsFn.mockResolvedValueOnce(
        responseStub([monitorStub(), monitorStub({ id: "43" })]),
      );
      const { context, stdout, getExitCode } = createMockContext();
      await serviceMonitor.call(context, { ...identity, format: "csv" }, deps);

      const lines = stdout.join("").trimEnd().split("\n");
      expect(lines).toHaveLength(3);
      expect(lines[0]).toStartWith("id,name,ruleKind,");
      expect(lines[1]).toStartWith("42,checkout error rate,Threshold,");
      expect(lines[2]).toStartWith("43,checkout error rate,Threshold,");
      expect(getExitCode()).toBeUndefined();
    });

    test("has no status line, total header or pagination hint", async () => {
      listApmServiceMonitorsFn.mockResolvedValueOnce(
        responseStub([monitorStub()], { totalCount: 500, limit: 1 }),
      );
      const { context, stdout } = createMockContext();
      await serviceMonitor.call(
        context,
        { ...identity, format: "csv", limit: 1 },
        deps,
      );

      const out = stdout.join("");
      expect(out).not.toContain("Listing");
      expect(out).not.toContain("Found");
      expect(out).not.toContain("--offset");
    });

    test("an empty page prints no rows and no warning", async () => {
      listApmServiceMonitorsFn.mockResolvedValueOnce(responseStub([]));
      const { context, stdout, stderr, getExitCode } = createMockContext();
      await serviceMonitor.call(context, { ...identity, format: "csv" }, deps);

      expect(stdout.join("").trim()).toBe("");
      expect(stderr.join("")).toBe("");
      expect(getExitCode()).toBeUndefined();
    });
  });

  test("an unknown total (-1) drops the total from the header", async () => {
    listApmServiceMonitorsFn.mockResolvedValueOnce(
      responseStub([monitorStub()], { totalCount: -1 }),
    );
    const { context, stdout } = createMockContext();
    await serviceMonitor.call(context, identity, deps);
    const out = stdout.join("");
    expect(out).toContain("Found 1 monitor(s)");
    expect(out).not.toContain(" of ");
  });

  test("the APM preview 403 shows the friendly message and exits 1", async () => {
    listApmServiceMonitorsFn.mockRejectedValueOnce(
      new ResponseError(
        new Response(
          JSON.stringify({
            type: "failed_authorization",
            message:
              "this feature is currently not accessible and will be enabled at a later date",
          }),
          {
            status: 403,
            statusText: "Forbidden",
            headers: { "content-type": "application/json" },
          },
        ),
      ),
    );
    const { context, stderr, getExitCode } = createMockContext();
    await serviceMonitor.call(context, identity, deps);
    expect(getExitCode()).toBe(1);
    expect(stderr.join("")).toContain(FEATURE_NOT_ENABLED_MESSAGE);
  });

  test("API error exits 1", async () => {
    listApmServiceMonitorsFn.mockRejectedValueOnce(new Error("nope"));
    const { context, stderr, getExitCode } = createMockContext();
    await serviceMonitor.call(context, identity, deps);
    expect(getExitCode()).toBe(1);
    expect(stderr.join("")).toContain("nope");
  });
});
