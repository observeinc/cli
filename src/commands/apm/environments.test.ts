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
  type ApmEnvironmentEntry,
  type ApmEnvironmentsListResponse,
  ListApmEnvironmentsOrderByParameter,
} from "../../rest/generated";
import { createWriter } from "../../lib/writer";

const loadConfigFn = mock(
  (): Config => ({
    customerId: "test-customer",
    token: "test-token",
    domain: "observeinc.com",
  }),
);

function entryStub(
  overrides: Partial<ApmEnvironmentEntry> = {},
): ApmEnvironmentEntry {
  return {
    environment: "prod",
    serviceNamespaces: ["shop", "payments"],
    truncated: false,
    ...overrides,
  };
}

function responseStub(
  environments: ApmEnvironmentEntry[] = [entryStub()],
): ApmEnvironmentsListResponse {
  return {
    interval: {
      startTime: "2026-07-03T00:00:00.000Z",
      endTime: "2026-07-03T01:00:00.000Z",
    },
    environments,
    meta: { totalCount: environments.length, limit: 100, offset: 0 },
  };
}

const listApmEnvironmentsFn = mock(
  (_params: object): Promise<ApmEnvironmentsListResponse> =>
    Promise.resolve(responseStub()),
);

const deps = {
  loadConfig: loadConfigFn,
  listApmEnvironments: listApmEnvironmentsFn,
} as Parameters<(typeof import("./environments"))["environments"]>[1];

let environments: (typeof import("./environments"))["environments"];
let previousNoColor: string | undefined;
let previousForceColor: string | undefined;

beforeAll(async () => {
  previousNoColor = process.env.NO_COLOR;
  previousForceColor = process.env.FORCE_COLOR;
  process.env.NO_COLOR = "1";
  process.env.FORCE_COLOR = "0";
  environments = (await import("./environments.ts")).environments;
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

describe("apm environment list", () => {
  beforeEach(() => {
    listApmEnvironmentsFn.mockClear();
    loadConfigFn.mockClear();
  });

  test("forwards environment filter and sort", async () => {
    const { context } = createMockContext();
    await environments.call(
      context,
      {
        environment: "prod",
        sort: ListApmEnvironmentsOrderByParameter.Environment2,
        json: true,
      },
      deps,
    );
    const arg = listApmEnvironmentsFn.mock.calls[0]![0] as Record<
      string,
      unknown
    >;
    expect(arg).toMatchObject({ environment: "prod", orderBy: "-environment" });
  });

  test("--json prints the full envelope (interval + environments + meta)", async () => {
    const { context, stdout } = createMockContext();
    await environments.call(context, { json: true }, deps);
    const parsed = JSON.parse(stdout.join(""));
    expect(parsed).toHaveProperty("interval");
    expect(parsed).toHaveProperty("meta");
    expect(Array.isArray(parsed.environments)).toBe(true);
    expect(parsed.environments[0].environment).toBe("prod");
  });

  test("--fields selects columns, including a non-default field", async () => {
    const { context, stdout } = createMockContext();
    await environments.call(
      context,
      { fields: ["environment", "truncated"] },
      deps,
    );
    const out = stdout.join("");
    expect(out).toContain("ENVIRONMENT");
    expect(out).toContain("TRUNCATED");
    expect(out).not.toContain("SERVICE NAMESPACES");
  });

  test("table joins namespaces and marks truncation", async () => {
    listApmEnvironmentsFn.mockResolvedValueOnce(
      responseStub([
        entryStub({ serviceNamespaces: ["a", "b"], truncated: true }),
      ]),
    );
    const { context, stdout } = createMockContext();
    await environments.call(context, {}, deps);
    const out = stdout.join("");
    expect(out).toContain("a, b");
    expect(out).toContain("(truncated)");
  });

  test("empty result warns", async () => {
    listApmEnvironmentsFn.mockResolvedValueOnce(responseStub([]));
    const { context, stdout } = createMockContext();
    await environments.call(context, {}, deps);
    expect(stdout.join("")).toContain("No APM environments found.");
  });

  test("API error exits 1", async () => {
    listApmEnvironmentsFn.mockRejectedValueOnce(new Error("nope"));
    const { context, stderr, getExitCode } = createMockContext();
    await environments.call(context, {}, deps);
    expect(getExitCode()).toBe(1);
    expect(stderr.join("")).toContain("nope");
  });
});

describe("apm environment list — list kit behavior", () => {
  beforeEach(() => {
    listApmEnvironmentsFn.mockClear();
  });

  const WINDOW = "window 2026-07-03T00:00:00.000Z → 2026-07-03T01:00:00.000Z";

  async function run(
    flags: object,
    response?: ApmEnvironmentsListResponse,
  ): Promise<{ stdout: string[]; stderr: string; exitCode?: number }> {
    if (response) listApmEnvironmentsFn.mockResolvedValueOnce(response);
    const { context, stdout, stderr, getExitCode } = createMockContext();
    await environments.call(context, flags, deps);
    return { stdout, stderr: stderr.join(""), exitCode: getExitCode() };
  }

  test("the status line, the count line and the table", async () => {
    const out = await run({});
    expect(out.stdout[0]).toBe("Listing APM environments...\n");
    expect(out.stdout[1]).toBe(`Found 1 environment(s) — ${WINDOW}\n\n`);
    expect(out.stdout[2]).toContain("SERVICE NAMESPACES");
    expect(out.stderr).toBe("");
  });

  test("the count line keeps its colors", async () => {
    const previous = chalk.level;
    chalk.level = 1;
    try {
      const out = await run({});
      expect(out.stdout[1]).toBe(
        `\u001b[32mFound 1 environment(s)\u001b[39m\u001b[2m — ${WINDOW}\u001b[22m\n\n`,
      );
    } finally {
      chalk.level = previous;
    }
  });

  test("json is the whole response, with no status line, also when empty", async () => {
    const empty = responseStub([]);
    const out = await run({ json: true }, empty);
    expect(out.stdout).toEqual([JSON.stringify(empty, null, 2) + "\n"]);
    expect(out.stderr).toBe("");
  });

  test("csv is the environments as returned, and the header alone when empty", async () => {
    const full = await run({ format: "csv" });
    expect(full.stdout).toEqual([
      'environment,serviceNamespaces,truncated\nprod,"[""shop"",""payments""]",false\n',
    ]);
    const empty = await run({ format: "csv" }, responseStub([]));
    expect(empty.stdout).toEqual(["environment,serviceNamespaces,truncated\n"]);
  });

  const two = () => [entryStub(), entryStub({ environment: "staging" })];
  const HINT_CASES: {
    name: string;
    environments: ApmEnvironmentEntry[];
    meta: Partial<ApmEnvironmentsListResponse["meta"]>;
    flags?: object;
    next: number | null;
  }[] = [
    { name: "empty", environments: [], meta: { totalCount: 0 }, next: null },
    { name: "short page", environments: [entryStub()], meta: {}, next: null },
    {
      name: "full page with more",
      environments: two(),
      meta: { limit: 2, offset: 0, totalCount: 5 },
      next: 2,
    },
    {
      name: "full final page",
      environments: two(),
      meta: { limit: 2, offset: 3, totalCount: 5 },
      flags: { offset: 3 },
      next: null,
    },
    {
      name: "a limit the server clamped",
      environments: Array.from({ length: 100 }, () => entryStub()),
      meta: { limit: 100, offset: 0, totalCount: 250 },
      flags: { limit: 500 },
      next: 100,
    },
    {
      name: "an unknown total",
      environments: two(),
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
      const response = (): ApmEnvironmentsListResponse => ({
        ...responseStub(c.environments),
        meta: {
          totalCount: c.environments.length,
          limit: 100,
          offset: 0,
          ...c.meta,
        },
      });

      const table = await run({ ...c.flags }, response());
      expect(table.stdout.join("").includes(hint) && hint !== "").toBe(
        c.next !== null,
      );

      for (const format of ["json", "csv"] as const) {
        const machine = await run({ ...c.flags, format }, response());
        expect(machine.stderr).toBe(hint === "" ? "" : `${hint}\n`);
        expect(machine.stdout.join("")).not.toContain("More results");
        expect(machine.exitCode).toBeUndefined();
      }
    });
  }

  test("an offset past the end says so and exits 0", async () => {
    const past = (): ApmEnvironmentsListResponse => ({
      ...responseStub([]),
      meta: { totalCount: 3, limit: 100, offset: 5 },
    });
    const hint = "Offset 5 is past the end of the results (3 total).";
    const table = await run({ offset: 5 }, past());
    expect(table.stdout.join("")).toContain("No APM environments found.");
    expect(table.stdout.join("")).toContain(hint);
    const json = await run({ offset: 5, json: true }, past());
    expect(json.stderr).toBe(`${hint}\n`);
    expect(json.exitCode).toBeUndefined();
  });

  test("an error line uses the Error prefix", async () => {
    listApmEnvironmentsFn.mockRejectedValueOnce(new Error("boom"));
    const out = await run({ json: true });
    expect(out.stderr).toBe("✗ Error: boom\n");
    expect(out.exitCode).toBe(1);
  });
});
