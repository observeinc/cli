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
import type { ApmServiceAlertsListResponse } from "../../rest/generated";
import { ResponseError } from "../../rest/generated/runtime";
import { createWriter } from "../../lib/writer";

type ServiceAlert = ApmServiceAlertsListResponse["alerts"][number];

const loadConfigFn = mock(
  (): Config => ({
    customerId: "test-customer",
    token: "test-token",
    domain: "observeinc.com",
  }),
);

// The generated alert row has many unrelated fields; only the ones the command
// reads are filled in.
function alertStub(overrides: Record<string, unknown> = {}): ServiceAlert {
  return {
    id: "alert-1",
    level: "Critical",
    status: "Active",
    start: "2026-07-03T00:10:00.000Z",
    end: null,
    monitor: { id: "42" },
    resolvedServiceBinding: {
      serviceName: "checkout",
      environment: "prod",
      serviceNamespace: "shop",
      serviceType: "Service",
    },
    ...overrides,
  } as unknown as ServiceAlert;
}

function responseStub(
  alerts: ServiceAlert[] = [alertStub()],
  meta: Partial<ApmServiceAlertsListResponse["meta"]> = {},
): ApmServiceAlertsListResponse {
  return {
    interval: {
      startTime: "2026-07-03T00:00:00.000Z",
      endTime: "2026-07-03T01:00:00.000Z",
    },
    alerts,
    meta: { totalCount: alerts.length, limit: 50, offset: 0, ...meta },
  };
}

const listApmServiceAlertsFn = mock(
  (_params: object): Promise<ApmServiceAlertsListResponse> =>
    Promise.resolve(responseStub()),
);

const deps = {
  loadConfig: loadConfigFn,
  listApmServiceAlerts: listApmServiceAlertsFn,
} as Parameters<(typeof import("./service-alert"))["serviceAlert"]>[1];

const identity = {
  serviceName: "checkout",
  environment: "prod",
  serviceNamespace: "shop",
};

let serviceAlert: (typeof import("./service-alert"))["serviceAlert"];
let previousNoColor: string | undefined;
let previousForceColor: string | undefined;

beforeAll(async () => {
  previousNoColor = process.env.NO_COLOR;
  previousForceColor = process.env.FORCE_COLOR;
  process.env.NO_COLOR = "1";
  process.env.FORCE_COLOR = "0";
  serviceAlert = (await import("./service-alert.ts")).serviceAlert;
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

describe("apm service-alert list", () => {
  beforeEach(() => {
    listApmServiceAlertsFn.mockClear();
    loadConfigFn.mockClear();
  });

  test("forwards the service identity, paging, and sort", async () => {
    const { context } = createMockContext();
    await serviceAlert.call(
      context,
      {
        ...identity,
        serviceType: "Database",
        limit: 10,
        offset: 20,
        sort: "-level",
        json: true,
      },
      deps,
    );
    const arg = listApmServiceAlertsFn.mock.calls[0]![0] as Record<
      string,
      unknown
    >;
    expect(arg).toMatchObject({
      ...identity,
      serviceType: "Database",
      limit: 10,
      offset: 20,
      orderBy: "-level",
    });
  });

  test("sends no orderBy when --sort is omitted", async () => {
    const { context } = createMockContext();
    await serviceAlert.call(context, { ...identity, json: true }, deps);
    const arg = listApmServiceAlertsFn.mock.calls[0]![0] as Record<
      string,
      unknown
    >;
    expect(arg.orderBy).toBeUndefined();
  });

  test("forwards a comma-separated --sort unchanged", async () => {
    for (const sort of [
      "level,-start",
      "-start,id",
      "level,status,-start,id",
    ]) {
      listApmServiceAlertsFn.mockClear();
      const { context } = createMockContext();
      await serviceAlert.call(context, { ...identity, sort, json: true }, deps);
      expect(listApmServiceAlertsFn.mock.calls[0]![0]).toMatchObject({
        orderBy: sort,
      });
    }
  });

  test("--interval resolves to an absolute window", async () => {
    const { context } = createMockContext();
    await serviceAlert.call(
      context,
      { ...identity, interval: "24h", json: true },
      deps,
    );
    const arg = listApmServiceAlertsFn.mock.calls[0]![0] as {
      startTime: string;
      endTime: string;
    };
    expect(Date.parse(arg.endTime) - Date.parse(arg.startTime)).toBe(
      24 * 3_600_000,
    );
  });

  test("--json prints the full envelope (interval + alerts + meta)", async () => {
    const { context, stdout } = createMockContext();
    await serviceAlert.call(context, { ...identity, json: true }, deps);
    const parsed = JSON.parse(stdout.join(""));
    expect(parsed).toHaveProperty("interval");
    expect(parsed).toHaveProperty("meta");
    expect(parsed.alerts[0].id).toBe("alert-1");
  });

  test("--format json matches --json", async () => {
    const { context, stdout } = createMockContext();
    await serviceAlert.call(context, { ...identity, format: "json" }, deps);
    expect(JSON.parse(stdout.join("")).alerts).toHaveLength(1);
  });

  test("table shows the default columns and marks an open alert active", async () => {
    const { context, stdout } = createMockContext();
    await serviceAlert.call(context, identity, deps);
    const out = stdout.join("");
    for (const header of [
      "ID",
      "LEVEL",
      "STATUS",
      "START",
      "END",
      "MONITOR ID",
    ]) {
      expect(out).toContain(header);
    }
    expect(out).not.toContain("BINDING");
    expect(out).toContain("alert-1");
    expect(out).toContain("Critical");
    expect(out).toContain("active");
    expect(out).toContain("42");
  });

  test("--fields can add the binding column", async () => {
    const { context, stdout } = createMockContext();
    await serviceAlert.call(
      context,
      { ...identity, fields: ["id", "binding"] },
      deps,
    );
    const out = stdout.join("");
    expect(out).toContain("BINDING");
    expect(out).toContain("shop/checkout@prod (Service)");
    expect(out).not.toContain("MONITOR ID");
  });

  test("an ended alert shows its end time", async () => {
    listApmServiceAlertsFn.mockResolvedValueOnce(
      responseStub([
        alertStub({ status: "Ended", end: "2026-07-03T00:30:00.000Z" }),
      ]),
    );
    const { context, stdout } = createMockContext();
    await serviceAlert.call(context, identity, deps);
    expect(stdout.join("")).toContain("2026-07-03T00:30:00.000Z");
  });

  test("a missing binding renders as a dash", async () => {
    listApmServiceAlertsFn.mockResolvedValueOnce(
      responseStub([alertStub({ resolvedServiceBinding: null })]),
    );
    const { context, stdout } = createMockContext();
    await serviceAlert.call(
      context,
      { ...identity, fields: ["id", "binding"] },
      deps,
    );
    expect(stdout.join("")).toMatch(/alert-1\s+-/);
  });

  test("an unknown total (-1) omits the total and still hints at more", async () => {
    listApmServiceAlertsFn.mockResolvedValueOnce(
      responseStub([alertStub()], { totalCount: -1, limit: 1, offset: 0 }),
    );
    const { context, stdout } = createMockContext();
    await serviceAlert.call(context, identity, deps);
    const out = stdout.join("");
    expect(out).toContain("Found 1 alert(s)");
    expect(out).toContain("--offset 1");
  });

  describe("--format csv", () => {
    test("prints only the header and one line per row", async () => {
      listApmServiceAlertsFn.mockResolvedValueOnce(
        responseStub([alertStub(), alertStub({ id: "alert-2" })]),
      );
      const { context, stdout, getExitCode } = createMockContext();
      await serviceAlert.call(context, { ...identity, format: "csv" }, deps);

      const lines = stdout.join("").trimEnd().split("\n");
      expect(lines).toHaveLength(3);
      expect(lines[0]).toStartWith("id,level,status,start,end,");
      expect(lines[1]).toStartWith("alert-1,Critical,Active,");
      expect(lines[2]).toStartWith("alert-2,Critical,Active,");
      expect(getExitCode()).toBeUndefined();
    });

    test("has no status line, total header or pagination hint", async () => {
      listApmServiceAlertsFn.mockResolvedValueOnce(
        responseStub([alertStub()], { totalCount: 500, limit: 1 }),
      );
      const { context, stdout } = createMockContext();
      await serviceAlert.call(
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
      listApmServiceAlertsFn.mockResolvedValueOnce(responseStub([]));
      const { context, stdout, stderr, getExitCode } = createMockContext();
      await serviceAlert.call(context, { ...identity, format: "csv" }, deps);

      expect(stdout.join("").trim()).toBe("");
      expect(stderr.join("")).toBe("");
      expect(getExitCode()).toBeUndefined();
    });
  });

  test("empty result explains that permissions or workspace scope can hide alerts", async () => {
    listApmServiceAlertsFn.mockResolvedValueOnce(responseStub([]));
    const { context, stdout } = createMockContext();
    await serviceAlert.call(context, identity, deps);
    const out = stdout.join("");
    expect(out).toContain("No alerts visible to you");
    expect(out).toContain("permissions or workspace scope");
    expect(out).toContain("checks one workspace");
    expect(out).toContain("you have permission to view");
  });

  test("an empty page past the last alert names the offset, not hidden alerts", async () => {
    listApmServiceAlertsFn.mockResolvedValueOnce(
      responseStub([], { totalCount: 12, limit: 50, offset: 500 }),
    );
    const { context, stdout } = createMockContext();
    await serviceAlert.call(context, { ...identity, offset: 500 }, deps);
    const out = stdout.join("");
    expect(out).toContain("Offset 500 is past the end of the results");
    expect(out).toContain("12 alerts matched");
    expect(out).not.toContain("No alerts visible to you");
    expect(out).not.toContain("you have permission to view");
  });

  test("an empty result without --service-type says what was looked up and that the type defaulted", async () => {
    listApmServiceAlertsFn.mockResolvedValueOnce(responseStub([]));
    const { context, stdout } = createMockContext();
    await serviceAlert.call(context, identity, deps);
    const out = stdout.join("");
    expect(out).toContain(
      "Looked up checkout in prod, namespace shop, type Service",
    );
    expect(out).toContain("--service-type was omitted, which means Service");
    expect(out).not.toContain("You passed namespace");
    expect(out).toContain("you have permission to view");
  });

  test('a "-" namespace explains where the dash comes from and that the API matches no such namespace', async () => {
    listApmServiceAlertsFn.mockResolvedValueOnce(responseStub([]));
    const { context, stdout } = createMockContext();
    await serviceAlert.call(
      context,
      { ...identity, serviceNamespace: "-" },
      deps,
    );
    expect(stdout.join("")).toContain(
      'You passed namespace "-". apm service-health list prints "-" for a service with no namespace, but the API receives the literal string "-" and matches no such namespace. Services with an empty namespace can\'t be looked up yet.',
    );
  });

  test("an empty result with --service-type does not suggest the type was defaulted", async () => {
    listApmServiceAlertsFn.mockResolvedValueOnce(responseStub([]));
    const { context, stdout } = createMockContext();
    await serviceAlert.call(
      context,
      { ...identity, serviceType: "Database" },
      deps,
    );
    const out = stdout.join("");
    expect(out).toContain("type Database");
    expect(out).not.toContain("was omitted");
  });

  test("the APM preview 403 shows the friendly message and exits 1", async () => {
    listApmServiceAlertsFn.mockRejectedValueOnce(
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
    await serviceAlert.call(context, identity, deps);
    expect(getExitCode()).toBe(1);
    expect(stderr.join("")).toContain(FEATURE_NOT_ENABLED_MESSAGE);
  });

  test("--interval together with --end errors and exits 1", async () => {
    const { context, stderr, getExitCode } = createMockContext();
    await serviceAlert.call(
      context,
      { ...identity, interval: "1h", end: "2026-07-03T00:00:00Z" },
      deps,
    );
    expect(getExitCode()).toBe(1);
    expect(stderr.join("")).toContain("either --interval or --start/--end");
    expect(listApmServiceAlertsFn).not.toHaveBeenCalled();
  });

  test("API error exits 1", async () => {
    listApmServiceAlertsFn.mockRejectedValueOnce(new Error("nope"));
    const { context, stderr, getExitCode } = createMockContext();
    await serviceAlert.call(context, identity, deps);
    expect(getExitCode()).toBe(1);
    expect(stderr.join("")).toContain("nope");
  });
});
