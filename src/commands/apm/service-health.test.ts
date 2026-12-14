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
import {
  type ApmServiceHealthEntry,
  type ApmServicesHealthListResponse,
  ApmHealthState,
  ListApmServicesHealthOrderByParameter,
} from "../../rest/generated";
import { FEATURE_NOT_ENABLED_MESSAGE } from "../../lib/format-error";
import { ResponseError } from "../../rest/generated/runtime";
import { createWriter } from "../../lib/writer";

const loadConfigFn = mock(
  (): Config => ({
    customerId: "test-customer",
    token: "test-token",
    domain: "observeinc.com",
  }),
);

function entryStub(
  overrides: Partial<ApmServiceHealthEntry> = {},
): ApmServiceHealthEntry {
  return {
    serviceName: "checkout",
    environment: "prod",
    serviceNamespace: "shop",
    serviceType: "Service" as ApmServiceHealthEntry["serviceType"],
    health: {
      monitorCount: 3,
      activeAlertCount: 1,
      healthState: ApmHealthState.Critical,
    },
    ...overrides,
  };
}

function responseStub(
  servicesHealth: ApmServiceHealthEntry[] = [entryStub()],
  meta: Partial<ApmServicesHealthListResponse["meta"]> = {},
): ApmServicesHealthListResponse {
  return {
    interval: {
      startTime: "2026-07-03T00:00:00.000Z",
      endTime: "2026-07-03T01:00:00.000Z",
    },
    servicesHealth,
    meta: { totalCount: servicesHealth.length, limit: 100, offset: 0, ...meta },
  };
}

const listApmServicesHealthFn = mock(
  (_params: object): Promise<ApmServicesHealthListResponse> =>
    Promise.resolve(responseStub()),
);

const deps = {
  loadConfig: loadConfigFn,
  listApmServicesHealth: listApmServicesHealthFn,
} as Parameters<(typeof import("./service-health"))["serviceHealth"]>[1];

let serviceHealth: (typeof import("./service-health"))["serviceHealth"];
let previousNoColor: string | undefined;
let previousForceColor: string | undefined;

beforeAll(async () => {
  previousNoColor = process.env.NO_COLOR;
  previousForceColor = process.env.FORCE_COLOR;
  process.env.NO_COLOR = "1";
  process.env.FORCE_COLOR = "0";
  serviceHealth = (await import("./service-health.ts")).serviceHealth;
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

describe("apm service-health list", () => {
  beforeEach(() => {
    listApmServicesHealthFn.mockClear();
    loadConfigFn.mockClear();
  });

  test("forwards filters, paging, and sort", async () => {
    const { context } = createMockContext();
    await serviceHealth.call(
      context,
      {
        serviceName: "checkout",
        environment: "prod",
        serviceNamespace: "shop",
        serviceType: "Database",
        limit: 20,
        offset: 40,
        sort: ListApmServicesHealthOrderByParameter.HealthState2,
        json: true,
      },
      deps,
    );
    const arg = listApmServicesHealthFn.mock.calls[0]![0] as Record<
      string,
      unknown
    >;
    expect(arg).toMatchObject({
      serviceName: "checkout",
      environment: "prod",
      serviceNamespace: "shop",
      serviceType: "Database",
      limit: 20,
      offset: 40,
      orderBy: "-healthState",
    });
  });

  test("--interval resolves to an absolute window", async () => {
    const { context } = createMockContext();
    await serviceHealth.call(context, { interval: "4h", json: true }, deps);
    const arg = listApmServicesHealthFn.mock.calls[0]![0] as {
      startTime: string;
      endTime: string;
    };
    expect(Date.parse(arg.endTime) - Date.parse(arg.startTime)).toBe(
      4 * 3_600_000,
    );
  });

  test("--json prints the full envelope (interval + servicesHealth + meta)", async () => {
    const { context, stdout } = createMockContext();
    await serviceHealth.call(context, { json: true }, deps);
    const parsed = JSON.parse(stdout.join(""));
    expect(parsed).toHaveProperty("interval");
    expect(parsed).toHaveProperty("meta");
    expect(parsed.servicesHealth[0].serviceName).toBe("checkout");
    expect(parsed.servicesHealth[0].health.healthState).toBe("Critical");
  });

  test("--format json matches --json", async () => {
    const { context, stdout } = createMockContext();
    await serviceHealth.call(context, { format: "json" }, deps);
    expect(JSON.parse(stdout.join("")).servicesHealth).toHaveLength(1);
  });

  describe("--format csv", () => {
    test("prints only the header and one line per row", async () => {
      listApmServicesHealthFn.mockResolvedValueOnce(
        responseStub([
          entryStub(),
          entryStub({ serviceName: "cart", serviceNamespace: "" }),
        ]),
      );
      const { context, stdout, getExitCode } = createMockContext();
      await serviceHealth.call(context, { format: "csv" }, deps);

      const lines = stdout.join("").trimEnd().split("\n");
      expect(lines).toHaveLength(3);
      expect(lines[0]).toBe(
        "serviceName,environment,serviceNamespace,serviceType,health",
      );
      expect(lines[1]).toStartWith("checkout,prod,shop,Service,");
      expect(lines[1]).toContain("Critical");
      // The raw namespace stays empty; only the table prints "-".
      expect(lines[2]).toStartWith("cart,prod,,Service,");
      expect(getExitCode()).toBeUndefined();
    });

    test("has no status line, total header or pagination hint", async () => {
      listApmServicesHealthFn.mockResolvedValueOnce(
        responseStub([entryStub()], { totalCount: 500, limit: 1 }),
      );
      const { context, stdout } = createMockContext();
      await serviceHealth.call(context, { format: "csv", limit: 1 }, deps);

      const out = stdout.join("");
      expect(out).not.toContain("Listing");
      expect(out).not.toContain("Found");
      expect(out).not.toContain("--offset");
    });

    test("an empty page prints no rows and no warning", async () => {
      listApmServicesHealthFn.mockResolvedValueOnce(responseStub([]));
      const { context, stdout, stderr, getExitCode } = createMockContext();
      await serviceHealth.call(context, { format: "csv" }, deps);

      expect(stdout.join("").trim()).toBe("");
      expect(stderr.join("")).toBe("");
      expect(getExitCode()).toBeUndefined();
    });
  });

  test("table shows every field by default", async () => {
    const { context, stdout } = createMockContext();
    await serviceHealth.call(context, {}, deps);
    const out = stdout.join("");
    for (const header of [
      "SERVICE",
      "ENVIRONMENT",
      "NAMESPACE",
      "TYPE",
      "HEALTH",
      "MONITORS",
      "ACTIVE ALERTS",
    ]) {
      expect(out).toContain(header);
    }
    expect(out).toContain("checkout");
    expect(out).toContain("Critical");
  });

  test("--fields selects columns", async () => {
    const { context, stdout } = createMockContext();
    await serviceHealth.call(
      context,
      { fields: ["serviceName", "healthState"] },
      deps,
    );
    const out = stdout.join("");
    expect(out).toContain("SERVICE");
    expect(out).toContain("HEALTH");
    expect(out).not.toContain("ACTIVE ALERTS");
  });

  test.each([
    ["null", null],
    ["an empty string (what the API sends today)", ""],
  ])("%s namespace renders as a dash", async (_name, serviceNamespace) => {
    listApmServicesHealthFn.mockResolvedValueOnce(
      responseStub([entryStub({ serviceNamespace })]),
    );
    const { context, stdout } = createMockContext();
    await serviceHealth.call(
      context,
      { fields: ["serviceName", "serviceNamespace"] },
      deps,
    );
    expect(stdout.join("")).toMatch(/checkout\s+-\s*\n/);
  });

  test("a service with no namespace keeps its Unmonitored state visible", async () => {
    listApmServicesHealthFn.mockResolvedValueOnce(
      responseStub([
        entryStub({
          serviceNamespace: null,
          health: {
            monitorCount: 0,
            activeAlertCount: 0,
            healthState: ApmHealthState.Unmonitored,
          },
        }),
      ]),
    );
    const { context, stdout } = createMockContext();
    await serviceHealth.call(context, {}, deps);
    const out = stdout.join("");
    expect(out).toContain("Unmonitored");
  });

  test("a full page prints a pagination hint", async () => {
    listApmServicesHealthFn.mockResolvedValueOnce(
      responseStub([entryStub()], { totalCount: 5, limit: 1, offset: 0 }),
    );
    const { context, stdout } = createMockContext();
    await serviceHealth.call(context, {}, deps);
    expect(stdout.join("")).toContain("--offset 1");
  });

  test("empty result warns", async () => {
    listApmServicesHealthFn.mockResolvedValueOnce(responseStub([]));
    const { context, stdout } = createMockContext();
    await serviceHealth.call(context, {}, deps);
    expect(stdout.join("")).toContain("No APM services matched the filters.");
  });

  test("an empty page past the last row names the offset and the total", async () => {
    listApmServicesHealthFn.mockResolvedValueOnce(
      responseStub([], { totalCount: 1150, limit: 100, offset: 9999 }),
    );
    const { context, stdout } = createMockContext();
    await serviceHealth.call(context, { offset: 9999 }, deps);
    const out = stdout.join("");
    expect(out).toContain("Offset 9999 is past the end of the results");
    expect(out).toContain("1150 services matched");
    expect(out).not.toContain("No APM services matched the filters.");
  });

  test("an empty page at a positive offset with an unknown total still names the offset", async () => {
    listApmServicesHealthFn.mockResolvedValueOnce(
      responseStub([], { totalCount: -1, limit: 100, offset: 200 }),
    );
    const { context, stdout } = createMockContext();
    await serviceHealth.call(context, { offset: 200 }, deps);
    const out = stdout.join("");
    expect(out).toContain("Offset 200 is past the end of the results.");
    expect(out).not.toContain("matched)");
  });

  test("filters that match nothing keep the filter message even with an offset", async () => {
    listApmServicesHealthFn.mockResolvedValueOnce(
      responseStub([], { totalCount: 0, limit: 100, offset: 5 }),
    );
    const { context, stdout } = createMockContext();
    await serviceHealth.call(context, { offset: 5 }, deps);
    expect(stdout.join("")).toContain("No APM services matched the filters.");
  });

  test("the header shows the total so a full page does not read as everything", async () => {
    listApmServicesHealthFn.mockResolvedValueOnce(
      responseStub([entryStub()], { totalCount: 1150, limit: 1, offset: 0 }),
    );
    const { context, stdout } = createMockContext();
    await serviceHealth.call(context, {}, deps);
    expect(stdout.join("")).toContain("Found 1 of 1150 service(s)");
  });

  test("the header drops the total when the server reports it unknown", async () => {
    listApmServicesHealthFn.mockResolvedValueOnce(
      responseStub([entryStub()], { totalCount: -1 }),
    );
    const { context, stdout } = createMockContext();
    await serviceHealth.call(context, {}, deps);
    const out = stdout.join("");
    expect(out).toContain("Found 1 service(s)");
    expect(out).not.toContain(" of ");
  });

  test.each([
    [
      "the APM preview 403 (failed_authorization with the preview message)",
      "failed_authorization",
      "this feature is currently not accessible and will be enabled at a later date",
    ],
    [
      "a 403 feature_not_enabled",
      "feature_not_enabled",
      "not enabled for customer 123",
    ],
  ])(
    "%s shows the friendly message and exits 1",
    async (_name, type, message) => {
      listApmServicesHealthFn.mockRejectedValueOnce(
        new ResponseError(
          new Response(JSON.stringify({ type, message }), {
            status: 403,
            statusText: "Forbidden",
            headers: { "content-type": "application/json" },
          }),
        ),
      );
      const { context, stderr, getExitCode } = createMockContext();
      await serviceHealth.call(context, {}, deps);
      expect(getExitCode()).toBe(1);
      expect(stderr.join("")).toContain(FEATURE_NOT_ENABLED_MESSAGE);
      expect(stderr.join("")).not.toContain("customer 123");
    },
  );

  test("--interval together with --start errors and exits 1", async () => {
    const { context, stderr, getExitCode } = createMockContext();
    await serviceHealth.call(
      context,
      { interval: "1h", start: "2026-07-03T00:00:00Z" },
      deps,
    );
    expect(getExitCode()).toBe(1);
    expect(stderr.join("")).toContain("either --interval or --start/--end");
    expect(listApmServicesHealthFn).not.toHaveBeenCalled();
  });

  test("API error exits 1", async () => {
    listApmServicesHealthFn.mockRejectedValueOnce(new Error("nope"));
    const { context, stderr, getExitCode } = createMockContext();
    await serviceHealth.call(context, {}, deps);
    expect(getExitCode()).toBe(1);
    expect(stderr.join("")).toContain("nope");
  });
});
