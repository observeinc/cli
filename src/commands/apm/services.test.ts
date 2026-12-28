import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  mock,
  test,
} from "bun:test";
import chalk from "chalk";
import type { LocalContext } from "../../context";
import type { Config } from "../../lib/config";
import {
  type ApmService,
  type ApmServicesListResponse,
  ListApmServicesOrderByParameter,
} from "../../rest/generated";
import { createWriter } from "../../lib/writer";

const loadConfigFn = mock(
  (): Config => ({
    customerId: "test-customer",
    token: "test-token",
    domain: "observeinc.com",
  }),
);

function serviceStub(overrides: Partial<ApmService> = {}): ApmService {
  return {
    serviceName: "checkout",
    environment: "prod",
    serviceNamespace: null,
    type: null,
    language: null,
    redMetrics: {
      interval: {
        startTime: "2026-07-03T00:00:00.000Z",
        endTime: "2026-07-03T01:00:00.000Z",
      },
      invocationRatePerSecond: 12.5,
      errorRatePerSecond: 0.1,
      durationP95Seconds: 0.234,
    },
    related: { correlationTags: {}, metrics: [] },
    ...overrides,
  };
}

function responseStub(
  services: ApmService[] = [serviceStub()],
  meta: Partial<ApmServicesListResponse["meta"]> = {},
): ApmServicesListResponse {
  return {
    interval: {
      startTime: "2026-07-03T00:00:00.000Z",
      endTime: "2026-07-03T01:00:00.000Z",
    },
    services,
    meta: { totalCount: services.length, limit: 100, offset: 0, ...meta },
  };
}

const listApmServicesFn = mock(
  (_params: object): Promise<ApmServicesListResponse> =>
    Promise.resolve(responseStub()),
);

const deps = {
  loadConfig: loadConfigFn,
  listApmServices: listApmServicesFn,
} as Parameters<(typeof import("./services"))["services"]>[1];

let services: (typeof import("./services"))["services"];
let previousNoColor: string | undefined;
let previousForceColor: string | undefined;

beforeAll(async () => {
  previousNoColor = process.env.NO_COLOR;
  previousForceColor = process.env.FORCE_COLOR;
  process.env.NO_COLOR = "1";
  process.env.FORCE_COLOR = "0";
  services = (await import("./services.ts")).services;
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

describe("apm service list — request mapping", () => {
  beforeEach(() => {
    listApmServicesFn.mockClear();
    loadConfigFn.mockClear();
  });

  test("forwards filters, expand, pagination and sort", async () => {
    const { context } = createMockContext();
    await services.call(
      context,
      {
        serviceName: "checkout",
        environment: "prod",
        serviceNamespace: "shop",
        expand: true,
        limit: 5,
        offset: 10,
        sort: ListApmServicesOrderByParameter.DurationP95Seconds2,
        json: true,
      },
      deps,
    );

    expect(listApmServicesFn).toHaveBeenCalledTimes(1);
    const arg = listApmServicesFn.mock.calls[0]![0] as Record<string, unknown>;
    expect(arg).toMatchObject({
      serviceName: "checkout",
      environment: "prod",
      serviceNamespace: "shop",
      expand: true,
      limit: 5,
      offset: 10,
      orderBy: "-durationP95Seconds",
    });
  });

  test("--interval resolves to an ISO start/end window", async () => {
    const { context } = createMockContext();
    await services.call(context, { interval: "4h", json: true }, deps);
    const arg = listApmServicesFn.mock.calls[0]![0] as {
      startTime?: string;
      endTime?: string;
    };
    expect(typeof arg.startTime).toBe("string");
    expect(typeof arg.endTime).toBe("string");
    expect(Date.parse(arg.startTime!)).toBeLessThan(Date.parse(arg.endTime!));
    // ~4h window
    const deltaHours =
      (Date.parse(arg.endTime!) - Date.parse(arg.startTime!)) / 3_600_000;
    expect(deltaHours).toBeCloseTo(4, 1);
  });

  test("absolute --start/--end pass through (normalized to ISO)", async () => {
    const { context } = createMockContext();
    await services.call(
      context,
      {
        start: "2026-07-01T00:00:00Z",
        end: "2026-07-01T06:00:00Z",
        json: true,
      },
      deps,
    );
    const arg = listApmServicesFn.mock.calls[0]![0] as {
      startTime?: string;
      endTime?: string;
    };
    expect(arg.startTime).toBe("2026-07-01T00:00:00.000Z");
    expect(arg.endTime).toBe("2026-07-01T06:00:00.000Z");
  });

  test("--interval with absolute flags is rejected (exit 1)", async () => {
    const { context, stderr, getExitCode } = createMockContext();
    await services.call(
      context,
      { interval: "4h", start: "2026-07-01T00:00:00Z" },
      deps,
    );
    expect(getExitCode()).toBe(1);
    expect(stderr.join("")).toContain("Use either --interval or --start/--end");
    expect(listApmServicesFn).not.toHaveBeenCalled();
  });

  test("an invalid --start exits 1", async () => {
    const { context, stderr, getExitCode } = createMockContext();
    await services.call(context, { start: "garbage" }, deps);
    expect(getExitCode()).toBe(1);
    expect(stderr.join("")).toContain("--start");
    expect(listApmServicesFn).not.toHaveBeenCalled();
  });
});

describe("apm service list — output", () => {
  beforeEach(() => {
    listApmServicesFn.mockClear();
  });

  test("--json prints the full envelope (interval + services + meta)", async () => {
    const { context, stdout } = createMockContext();
    await services.call(context, { json: true }, deps);
    const parsed = JSON.parse(stdout.join(""));
    expect(parsed).toHaveProperty("interval");
    expect(parsed).toHaveProperty("meta");
    expect(Array.isArray(parsed.services)).toBe(true);
    expect(parsed.services[0].serviceName).toBe("checkout");
  });

  test("--fields selects columns, including a non-default field", async () => {
    const { context, stdout } = createMockContext();
    await services.call(context, { fields: ["serviceName", "type"] }, deps);
    const out = stdout.join("");
    expect(out).toContain("SERVICE");
    expect(out).toContain("TYPE");
    expect(out).not.toContain("INV/S");
  });

  test("table output shows the service and formats null rates as -", async () => {
    listApmServicesFn.mockResolvedValueOnce(
      responseStub([
        serviceStub({
          serviceName: "cart",
          redMetrics: {
            interval: {
              startTime: "2026-07-03T00:00:00.000Z",
              endTime: "2026-07-03T01:00:00.000Z",
            },
            invocationRatePerSecond: null,
            errorRatePerSecond: null,
            durationP95Seconds: null,
          },
        }),
      ]),
    );
    const { context, stdout } = createMockContext();
    await services.call(context, {}, deps);
    const out = stdout.join("");
    expect(out).toContain("cart");
    expect(out).toContain("-");
  });

  test("empty result warns", async () => {
    listApmServicesFn.mockResolvedValueOnce(responseStub([]));
    const { context, stdout } = createMockContext();
    await services.call(context, {}, deps);
    expect(stdout.join("")).toContain("No APM services found.");
  });

  test("full page emits a pagination hint", async () => {
    listApmServicesFn.mockResolvedValueOnce(
      responseStub([serviceStub(), serviceStub({ serviceName: "cart" })], {
        limit: 2,
        offset: 0,
        totalCount: -1,
      }),
    );
    const { context, stdout } = createMockContext();
    await services.call(context, { limit: 2 }, deps);
    expect(stdout.join("")).toContain("--offset 2");
  });

  test("API error is surfaced and exits 1", async () => {
    listApmServicesFn.mockRejectedValueOnce(new Error("boom"));
    const { context, stderr, getExitCode } = createMockContext();
    await services.call(context, {}, deps);
    expect(getExitCode()).toBe(1);
    expect(stderr.join("")).toContain("boom");
  });
});

describe("apm service list — list kit behavior", () => {
  beforeEach(() => {
    listApmServicesFn.mockClear();
  });

  const WINDOW = "window 2026-07-03T00:00:00.000Z → 2026-07-03T01:00:00.000Z";

  async function run(
    flags: object,
    response?: ApmServicesListResponse,
  ): Promise<{ stdout: string[]; stderr: string; exitCode?: number }> {
    if (response) listApmServicesFn.mockResolvedValueOnce(response);
    const { context, stdout, stderr, getExitCode } = createMockContext();
    await services.call(context, flags, deps);
    return { stdout, stderr: stderr.join(""), exitCode: getExitCode() };
  }

  test("the status line, the count line and the table", async () => {
    const out = await run({});
    expect(out.stdout[0]).toBe("Listing APM services...\n");
    expect(out.stdout[1]).toBe(`Found 1 service(s) — ${WINDOW}\n\n`);
    expect(out.stdout[2]).toContain("SERVICE");
    expect(out.stderr).toBe("");
  });

  test("the count line keeps its colors", async () => {
    const previous = chalk.level;
    chalk.level = 1;
    try {
      const out = await run({});
      expect(out.stdout[1]).toBe(
        `\u001b[32mFound 1 service(s)\u001b[39m\u001b[2m — ${WINDOW}\u001b[22m\n\n`,
      );
    } finally {
      chalk.level = previous;
    }
  });

  test("json is the whole response, with no status line, also when empty", async () => {
    const empty = responseStub([], { totalCount: 0 });
    const out = await run({ json: true }, empty);
    expect(out.stdout).toEqual([JSON.stringify(empty, null, 2) + "\n"]);
    expect(out.stderr).toBe("");
  });

  test("csv is the services as returned, and the header alone when empty", async () => {
    const full = await run({ format: "csv" });
    expect(full.stdout).toHaveLength(1);
    expect(full.stdout[0]).toStartWith(
      "serviceName,environment,serviceNamespace,type,language,redMetrics,related\ncheckout,prod,,,,",
    );
    expect(full.stdout[0]?.endsWith("\n\n")).toBe(false);
    const empty = await run({ format: "csv" }, responseStub([]));
    expect(empty.stdout).toEqual([
      "serviceName,environment,serviceNamespace,type,language,invocationRatePerSecond,errorRatePerSecond,durationP95Seconds\n",
    ]);
  });

  const two = () => [serviceStub(), serviceStub({ serviceName: "cart" })];
  const HINT_CASES: {
    name: string;
    services: ApmService[];
    meta: Partial<ApmServicesListResponse["meta"]>;
    flags?: object;
    next: number | null;
  }[] = [
    { name: "empty", services: [], meta: { totalCount: 0 }, next: null },
    { name: "short page", services: [serviceStub()], meta: {}, next: null },
    {
      name: "full page with more",
      services: two(),
      meta: { limit: 2, offset: 0, totalCount: 5 },
      next: 2,
    },
    {
      name: "full final page",
      services: two(),
      meta: { limit: 2, offset: 3, totalCount: 5 },
      flags: { offset: 3 },
      next: null,
    },
    {
      name: "a limit the server clamped",
      services: Array.from({ length: 100 }, () => serviceStub()),
      meta: { limit: 100, offset: 0, totalCount: 250 },
      flags: { limit: 500 },
      next: 100,
    },
    {
      name: "an unknown total",
      services: two(),
      meta: { limit: 2, offset: 0, totalCount: -1 },
      next: 2,
    },
  ];

  for (const c of HINT_CASES) {
    test(`hint: ${c.name}`, async () => {
      const hint =
        c.next === null
          ? ""
          : `More results may be available. Use --offset ${c.next} to see the next page.`;
      const response = () => responseStub(c.services, c.meta);

      const table = await run({ ...c.flags }, response());
      const tableText = table.stdout.join("");
      expect(tableText.includes(hint) && hint !== "").toBe(c.next !== null);
      expect(tableText).not.toContain("past the end");

      for (const format of ["json", "csv"] as const) {
        const machine = await run({ ...c.flags, format }, response());
        expect(machine.stderr).toBe(hint === "" ? "" : `${hint}\n`);
        expect(machine.stdout.join("")).not.toContain("More results");
        expect(machine.exitCode).toBeUndefined();
      }
    });
  }

  test("an offset past the end says so and exits 0", async () => {
    const past = () =>
      responseStub([], { totalCount: 3, limit: 100, offset: 5 });
    const hint = "Offset 5 is past the end of the results (3 total).";
    const table = await run({ offset: 5 }, past());
    expect(table.stdout.join("")).toContain("No APM services found.");
    expect(table.stdout.join("")).toContain(hint);
    const json = await run({ offset: 5, json: true }, past());
    expect(json.stderr).toBe(`${hint}\n`);
    expect(json.exitCode).toBeUndefined();
  });

  test("an error line uses the Error prefix", async () => {
    listApmServicesFn.mockRejectedValueOnce(new Error("boom"));
    const out = await run({ json: true });
    expect(out.stderr).toBe("✗ Error: boom\n");
    expect(out.exitCode).toBe(1);
  });
});
