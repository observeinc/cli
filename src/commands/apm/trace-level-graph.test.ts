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
  type ApmTraceLevelInvocationGraphResponse,
  ApmTraceGraphWarningType,
} from "../../rest/generated";
import { ResponseError } from "../../rest/generated/runtime";
import { createWriter } from "../../lib/writer";
import { otelDemoTrace } from "./trace-level-graph.fixture";

const TRACE_ID = "041fa893b220c67214f7f13895151da5";

const loadConfigFn = mock(
  (): Config => ({
    customerId: "test-customer",
    token: "test-token",
    domain: "observeinc.com",
  }),
);

const getApmTraceLevelGraphFn = mock(
  (_params: object): Promise<ApmTraceLevelInvocationGraphResponse> =>
    Promise.resolve(otelDemoTrace()),
);

const deps = {
  loadConfig: loadConfigFn,
  getApmTraceLevelGraph: getApmTraceLevelGraphFn,
} as Parameters<(typeof import("./trace-level-graph"))["traceLevelGraph"]>[2];

let traceLevelGraph: (typeof import("./trace-level-graph"))["traceLevelGraph"];
let previousNoColor: string | undefined;
let previousForceColor: string | undefined;

beforeAll(async () => {
  previousNoColor = process.env.NO_COLOR;
  previousForceColor = process.env.FORCE_COLOR;
  process.env.NO_COLOR = "1";
  process.env.FORCE_COLOR = "0";
  traceLevelGraph = (await import("./trace-level-graph.ts")).traceLevelGraph;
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
    stdout: { write: (message: string) => (stdout.push(message), true) },
    stderr: { write: (message: string) => (stderr.push(message), true) },
  };
  const context = {
    process: processMock,
    writer: createWriter({ process: processMock }),
  } as unknown as LocalContext;
  return { context, stdout, stderr, getExitCode: () => processMock.exitCode };
}

function firstCallArgument() {
  return getApmTraceLevelGraphFn.mock.calls[0]![0] as Record<string, unknown>;
}

describe("apm trace-level-graph", () => {
  beforeEach(() => {
    getApmTraceLevelGraphFn.mockClear();
    getApmTraceLevelGraphFn.mockImplementation(() =>
      Promise.resolve(otelDemoTrace()),
    );
  });

  test("prints the edge table with the three column rules", async () => {
    const { context, stdout, getExitCode } = createMockContext();
    await traceLevelGraph.call(context, {}, TRACE_ID, deps);

    const output = stdout.join("");
    expect(getExitCode()).toBeUndefined();
    expect(output).toContain("8 node(s), 7 edge(s)");
    for (const header of [
      "SOURCE",
      "TARGET",
      "TARGET TYPE",
      "REQUESTS",
      "ERRORS",
      "DURATION(MS)",
    ]) {
      expect(output).toContain(header);
    }
    const checkoutLine = output
      .split("\n")
      .find(
        (line) =>
          line.includes("[n6] apm-otel-demo/frontend@eng") &&
          line.includes("[n8] apm-otel-demo/checkout@eng"),
      );
    expect(checkoutLine).toBeDefined();
    expect(checkoutLine).toMatch(/Service\s+1\s+2\s+2\.153/);
    expect(output).toContain("[n5] apm-otel-demo/load-generator");
    const rootLine = output
      .split("\n")
      .find(
        (line) =>
          line.includes("[n5] apm-otel-demo/load-generator") &&
          /^-\s/.test(line),
      );
    expect(rootLine).toMatch(/Service\s+-\s+1\s+214\.486/);
  });

  test("a narrow terminal never clips a node key or label", async () => {
    const previousColumns = process.stdout.columns;
    process.stdout.columns = 54;
    try {
      const { context, stdout } = createMockContext();
      await traceLevelGraph.call(context, {}, TRACE_ID, deps);

      const output = stdout.join("");
      expect(output).not.toContain("…");
      expect(output).toContain("[n6] apm-otel-demo/frontend@eng");
      expect(output).toContain("[n8] apm-otel-demo/checkout@eng");
      expect(output).toContain("[n5] apm-otel-demo/load-generator@eng");
    } finally {
      process.stdout.columns = previousColumns;
    }
  });

  test("sends the trace id, a 24h window, and no limit or offset by default", async () => {
    const { context } = createMockContext();
    await traceLevelGraph.call(context, { datasetId: "42" }, TRACE_ID, deps);

    const argument = firstCallArgument();
    expect(argument).toMatchObject({ traceId: TRACE_ID, datasetId: "42" });
    expect(argument.limit).toBeUndefined();
    expect(argument.offset).toBeUndefined();
    const windowMs =
      Date.parse(argument.endTime as string) -
      Date.parse(argument.startTime as string);
    expect(windowMs).toBe(24 * 3_600_000);
  });

  test("--start and --end are forwarded as ISO bounds", async () => {
    const { context } = createMockContext();
    await traceLevelGraph.call(
      context,
      { start: "2026-12-15T16:00:00Z", end: "2026-12-15T17:00:00Z" },
      TRACE_ID,
      deps,
    );

    expect(firstCallArgument()).toMatchObject({
      startTime: "2026-12-15T16:00:00.000Z",
      endTime: "2026-12-15T17:00:00.000Z",
    });
  });

  test("--format json prints the rows and nothing else on stdout", async () => {
    const { context, stdout } = createMockContext();
    await traceLevelGraph.call(context, { format: "json" }, TRACE_ID, deps);

    const payload = JSON.parse(stdout.join(""));
    expect(payload).toMatchObject({
      truncated: false,
      warning: null,
      nodes: 8,
      edges: 7,
    });
    expect(payload.rows).toHaveLength(8);
    expect(payload.rows[0]).toEqual({
      source: null,
      sourceKey: null,
      target: "apm-otel-demo/load-generator@eng",
      targetKey: "n5",
      targetType: "Service",
      requests: null,
      errors: 1,
      durationMs: 214.486,
    });
    expect(stdout.join("")).not.toContain("spanIds");
  });

  test("--json matches --format json", async () => {
    const withFormat = createMockContext();
    await traceLevelGraph.call(
      withFormat.context,
      { format: "json" },
      TRACE_ID,
      deps,
    );
    const withShorthand = createMockContext();
    await traceLevelGraph.call(
      withShorthand.context,
      { json: true },
      TRACE_ID,
      deps,
    );

    expect(withShorthand.stdout.join("")).toBe(withFormat.stdout.join(""));
  });

  test("a truncated response prints the warning", async () => {
    getApmTraceLevelGraphFn.mockImplementation(() =>
      Promise.resolve({
        ...otelDemoTrace(),
        truncated: true,
        warning: {
          type: ApmTraceGraphWarningType.Truncated,
          message: "Only the first 100000 spans were rendered.",
        },
      }),
    );
    const { context, stdout } = createMockContext();
    await traceLevelGraph.call(context, {}, TRACE_ID, deps);

    expect(stdout.join("")).toContain(
      "Only the first 100000 spans were rendered.",
    );
  });

  test("an empty graph prints a message", async () => {
    getApmTraceLevelGraphFn.mockImplementation(() =>
      Promise.resolve({
        truncated: false,
        warning: null,
        services: [],
        invocations: [],
      }),
    );
    const { context, stdout } = createMockContext();
    await traceLevelGraph.call(context, {}, TRACE_ID, deps);

    expect(stdout.join("")).toContain("No services found in this trace.");
  });

  test("a 404 keeps the server's detail and adds the next-step hint", async () => {
    const detail =
      "trace abc was not found in dataset 42 for the requested window";
    getApmTraceLevelGraphFn.mockImplementation(() =>
      Promise.reject(
        new ResponseError(
          new Response(JSON.stringify({ type: "not_found", message: detail }), {
            status: 404,
          }),
        ),
      ),
    );
    const { context, stderr, getExitCode } = createMockContext();
    await traceLevelGraph.call(context, {}, TRACE_ID, deps);

    expect(getExitCode()).toBe(1);
    expect(stderr.join("")).toContain(`HTTP 404`);
    expect(stderr.join("")).toContain(detail);
    expect(stderr.join("")).toContain("widen --interval");
    expect(stderr.join("")).toContain("not enabled");
  });

  test("another API error goes through the generic formatter", async () => {
    getApmTraceLevelGraphFn.mockImplementation(() =>
      Promise.reject(new Error("boom")),
    );
    const { context, stderr, getExitCode } = createMockContext();
    await traceLevelGraph.call(context, {}, TRACE_ID, deps);

    expect(getExitCode()).toBe(1);
    expect(stderr.join("")).toContain("Error: boom");
  });

  test("--end alone means the 24h window ending at --end", async () => {
    const { context } = createMockContext();
    await traceLevelGraph.call(
      context,
      { end: "2026-12-15T17:00:00Z" },
      TRACE_ID,
      deps,
    );

    expect(firstCallArgument()).toMatchObject({
      startTime: "2026-12-14T17:00:00.000Z",
      endTime: "2026-12-15T17:00:00.000Z",
    });
  });

  test("--interval with --start is rejected before any request", async () => {
    const { context, stderr, getExitCode } = createMockContext();
    await traceLevelGraph.call(
      context,
      { interval: "1h", start: "2026-12-15T16:00:00Z" },
      TRACE_ID,
      deps,
    );

    expect(getExitCode()).toBe(1);
    expect(stderr.join("")).toContain("either --interval or --start/--end");
    expect(getApmTraceLevelGraphFn).not.toHaveBeenCalled();
  });
});
