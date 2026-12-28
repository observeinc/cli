import { beforeEach, describe, expect, mock, test } from "bun:test";
import { createMockContext, suppressAnsiColor } from "../../test-helpers";
import type { listShares } from "../../rest/inbound-share/list-shares";
import { list } from "./list";
import { loadConfigStub, shareStub } from "./test-fixtures";
import {
  ExternalSharesHealthStatusEnum,
  ExternalSharesShareStateEnum,
} from "../../rest/generated";

suppressAnsiColor();

const listFn = mock<typeof listShares>(() =>
  Promise.resolve({ shares: [shareStub()], meta: { totalCount: 1 } }),
);
const deps = { loadConfig: loadConfigStub, listShares: listFn };

describe("inbound-share list", () => {
  beforeEach(() => {
    listFn.mockClear();
  });

  test("maps --state and --health to the API's query params", async () => {
    const { context } = createMockContext();
    await list.call(
      context,
      {
        state: ExternalSharesShareStateEnum.Active,
        health: ExternalSharesHealthStatusEnum.Unhealthy,
        limit: 50,
      },
      deps,
    );
    expect(listFn.mock.calls[0]![0]).toMatchObject({
      status: "Active",
      healthStatus: "Unhealthy",
      limit: 50,
    });
  });

  test("renders a table by default", async () => {
    const { context, stdout } = createMockContext();
    await list.call(context, { limit: 100 }, deps);
    const out = stdout.join("");
    expect(out).toContain("Orders share");
    expect(out).toContain("ACME.PROD");
    expect(out).toContain("Healthy");
  });

  test("emits JSON with --json", async () => {
    const { context, stdout } = createMockContext();
    await list.call(context, { json: true, limit: 100 }, deps);
    const payload = JSON.parse(stdout.join("")) as { id: string }[];
    expect(payload[0]!.id).toBe("41000100");
  });

  test("csv ends with exactly one LF", async () => {
    const { context, stdout } = createMockContext();
    await list.call(context, { format: "csv", limit: 100 }, deps);
    const out = stdout.join("");
    expect(out.endsWith("\n")).toBe(true);
    expect(out.endsWith("\n\n")).toBe(false);
    expect(out.split("\n")).toHaveLength(3);
  });

  test("an empty csv result is the header row", async () => {
    listFn.mockImplementationOnce(() =>
      Promise.resolve({ shares: [], meta: { totalCount: 0 } }),
    );
    const { context, stdout } = createMockContext();
    await list.call(context, { format: "csv", limit: 100 }, deps);
    expect(stdout.join("")).toBe(
      "id,label,shareName,providerAccount,tableCount\n",
    );
  });

  test("the next-page hint goes to stderr in json", async () => {
    listFn.mockImplementationOnce(() =>
      Promise.resolve({
        shares: [shareStub(), shareStub({ id: "41000101" })],
        meta: { totalCount: 9 },
      }),
    );
    const { context, stdout, stderr } = createMockContext();
    await list.call(context, { json: true, limit: 2 }, deps);
    expect(stdout.join("")).not.toContain("More results");
    expect(stderr.join("")).toBe(
      "More results may be available. Use --offset 2 to see the next page.\n",
    );
  });

  test("an offset past the end prints an empty result and exits 0", async () => {
    listFn.mockImplementationOnce(() =>
      Promise.resolve({ shares: [], meta: { totalCount: 3 } }),
    );
    const { context, stdout, stderr, getExitCode } = createMockContext();
    await list.call(context, { json: true, limit: 10, offset: 50 }, deps);
    expect(stdout.join("")).toBe("[]\n");
    expect(stderr.join("")).toBe(
      "Offset 50 is past the end of the results (3 total).\n",
    );
    expect(getExitCode()).toBeUndefined();
  });
});

interface LegacyScenario {
  name: string;
  flags: Record<string, unknown>;
  response?: unknown;
  error?: string;
  configError?: string;
  expected: { stdout: string; stderr: string; exitCode?: number };
}

// Output of the command before it moved onto the list kit, for the same stubs.
// The table is unchanged apart from the past-the-end hint. Json is unchanged.
// Csv differs only by the missing trailing blank line and the header of an
// empty result. Hints in json and csv are on stderr.
const SHARE_SCENARIOS: LegacyScenario[] = [
  {
    name: "table: normal",
    flags: {},
    expected: {
      stdout:
        "Fetching shares...\nFound 1 share(s) (1 total):\n\nID      LABEL    SHARE   PROVIDER   STATE   HEALTH   TABLES\n-------------------------------------------------------------\n1       share-1  S_1     ACME.PROD  Active  Healthy  2\n\n",
      stderr: "",
    },
    response: {
      shares: [
        {
          id: "1",
          shareName: "S_1",
          label: "share-1",
          providerType: "Snowflake",
          providerAccount: "ACME.PROD",
          status: {
            state: "Active",
            health: "Healthy",
          },
          createdBy: {
            id: "1",
          },
          createdAt: "2026-10-01T00:00:00Z",
          updatedBy: {
            id: "1",
          },
          updatedAt: "2026-10-01T00:00:00Z",
          tableCount: 2,
          extra: "x",
          state: "top",
        },
      ],
      meta: {
        totalCount: 1,
      },
    },
  },
  {
    name: "table: full",
    flags: {
      limit: 2,
    },
    expected: {
      stdout:
        "Fetching shares...\nFound 2 share(s) (9 total):\n\nID      LABEL    SHARE   PROVIDER   STATE   HEALTH   TABLES\n-------------------------------------------------------------\n1       share-1  S_1     ACME.PROD  Active  Healthy  2\n2       share-2  S_2     ACME.PROD  Active  Healthy  2\n\n\nMore results may be available. Use --offset 2 to see the next page.\n",
      stderr: "",
    },
    response: {
      shares: [
        {
          id: "1",
          shareName: "S_1",
          label: "share-1",
          providerType: "Snowflake",
          providerAccount: "ACME.PROD",
          status: {
            state: "Active",
            health: "Healthy",
          },
          createdBy: {
            id: "1",
          },
          createdAt: "2026-10-01T00:00:00Z",
          updatedBy: {
            id: "1",
          },
          updatedAt: "2026-10-01T00:00:00Z",
          tableCount: 2,
        },
        {
          id: "2",
          shareName: "S_2",
          label: "share-2",
          providerType: "Snowflake",
          providerAccount: "ACME.PROD",
          status: {
            state: "Active",
            health: "Healthy",
          },
          createdBy: {
            id: "1",
          },
          createdAt: "2026-10-01T00:00:00Z",
          updatedBy: {
            id: "1",
          },
          updatedAt: "2026-10-01T00:00:00Z",
          tableCount: 2,
        },
      ],
      meta: {
        totalCount: 9,
      },
    },
  },
  {
    name: "table: full exact",
    flags: {
      limit: 2,
    },
    expected: {
      stdout:
        "Fetching shares...\nFound 2 share(s) (2 total):\n\nID      LABEL    SHARE   PROVIDER   STATE   HEALTH   TABLES\n-------------------------------------------------------------\n1       share-1  S_1     ACME.PROD  Active  Healthy  2\n2       share-2  S_2     ACME.PROD  Active  Healthy  2\n\n",
      stderr: "",
    },
    response: {
      shares: [
        {
          id: "1",
          shareName: "S_1",
          label: "share-1",
          providerType: "Snowflake",
          providerAccount: "ACME.PROD",
          status: {
            state: "Active",
            health: "Healthy",
          },
          createdBy: {
            id: "1",
          },
          createdAt: "2026-10-01T00:00:00Z",
          updatedBy: {
            id: "1",
          },
          updatedAt: "2026-10-01T00:00:00Z",
          tableCount: 2,
        },
        {
          id: "2",
          shareName: "S_2",
          label: "share-2",
          providerType: "Snowflake",
          providerAccount: "ACME.PROD",
          status: {
            state: "Active",
            health: "Healthy",
          },
          createdBy: {
            id: "1",
          },
          createdAt: "2026-10-01T00:00:00Z",
          updatedBy: {
            id: "1",
          },
          updatedAt: "2026-10-01T00:00:00Z",
          tableCount: 2,
        },
      ],
      meta: {
        totalCount: 2,
      },
    },
  },
  {
    name: "table: short known offset2",
    flags: {
      offset: 2,
    },
    expected: {
      stdout:
        "Fetching shares...\nFound 1 share(s) (9 total):\n\nID      LABEL    SHARE   PROVIDER   STATE   HEALTH   TABLES\n-------------------------------------------------------------\n1       share-1  S_1     ACME.PROD  Active  Healthy  2\n\n",
      stderr: "",
    },
    response: {
      shares: [
        {
          id: "1",
          shareName: "S_1",
          label: "share-1",
          providerType: "Snowflake",
          providerAccount: "ACME.PROD",
          status: {
            state: "Active",
            health: "Healthy",
          },
          createdBy: {
            id: "1",
          },
          createdAt: "2026-10-01T00:00:00Z",
          updatedBy: {
            id: "1",
          },
          updatedAt: "2026-10-01T00:00:00Z",
          tableCount: 2,
        },
      ],
      meta: {
        totalCount: 9,
      },
    },
  },
  {
    name: "table: unknown total",
    flags: {},
    expected: {
      stdout:
        "Fetching shares...\nFound 1 share(s) (-1 total):\n\nID      LABEL    SHARE   PROVIDER   STATE   HEALTH   TABLES\n-------------------------------------------------------------\n1       share-1  S_1     ACME.PROD  Active  Healthy  2\n\n",
      stderr: "",
    },
    response: {
      shares: [
        {
          id: "1",
          shareName: "S_1",
          label: "share-1",
          providerType: "Snowflake",
          providerAccount: "ACME.PROD",
          status: {
            state: "Active",
            health: "Healthy",
          },
          createdBy: {
            id: "1",
          },
          createdAt: "2026-10-01T00:00:00Z",
          updatedBy: {
            id: "1",
          },
          updatedAt: "2026-10-01T00:00:00Z",
          tableCount: 2,
        },
      ],
      meta: {
        totalCount: -1,
      },
    },
  },
  {
    name: "table: unknown total full",
    flags: {
      limit: 2,
    },
    expected: {
      stdout:
        "Fetching shares...\nFound 2 share(s) (-1 total):\n\nID      LABEL    SHARE   PROVIDER   STATE   HEALTH   TABLES\n-------------------------------------------------------------\n1       share-1  S_1     ACME.PROD  Active  Healthy  2\n2       share-2  S_2     ACME.PROD  Active  Healthy  2\n\n\nMore results may be available. Use --offset 2 to see the next page.\n",
      stderr: "",
    },
    response: {
      shares: [
        {
          id: "1",
          shareName: "S_1",
          label: "share-1",
          providerType: "Snowflake",
          providerAccount: "ACME.PROD",
          status: {
            state: "Active",
            health: "Healthy",
          },
          createdBy: {
            id: "1",
          },
          createdAt: "2026-10-01T00:00:00Z",
          updatedBy: {
            id: "1",
          },
          updatedAt: "2026-10-01T00:00:00Z",
          tableCount: 2,
        },
        {
          id: "2",
          shareName: "S_2",
          label: "share-2",
          providerType: "Snowflake",
          providerAccount: "ACME.PROD",
          status: {
            state: "Active",
            health: "Healthy",
          },
          createdBy: {
            id: "1",
          },
          createdAt: "2026-10-01T00:00:00Z",
          updatedBy: {
            id: "1",
          },
          updatedAt: "2026-10-01T00:00:00Z",
          tableCount: 2,
        },
      ],
      meta: {
        totalCount: -1,
      },
    },
  },
  {
    name: "table: empty",
    flags: {},
    expected: {
      stdout: "Fetching shares...\n\u26a0 No shares found.\n",
      stderr: "",
    },
    response: {
      shares: [],
      meta: {
        totalCount: 0,
      },
    },
  },
  {
    name: "table: past end",
    flags: {
      offset: 50,
    },
    expected: {
      stdout:
        "Fetching shares...\n\u26a0 No shares found.\n\nOffset 50 is past the end of the results (3 total).\n",
      stderr: "",
    },
    response: {
      shares: [],
      meta: {
        totalCount: 3,
      },
    },
  },
  {
    name: "table: config fail",
    flags: {},
    expected: {
      stdout: "",
      stderr: "\u2717 Error: no config\n",
      exitCode: 1,
    },
    configError: "no config",
  },
  {
    name: "table: request fail",
    flags: {},
    expected: {
      stdout: "Fetching shares...\n",
      stderr: "\u2717 Error: boom\n",
      exitCode: 1,
    },
    error: "boom",
  },
  {
    name: "json: normal",
    flags: {
      format: "json",
    },
    expected: {
      stdout:
        '[\n  {\n    "id": "1",\n    "shareName": "S_1",\n    "label": "share-1",\n    "providerType": "Snowflake",\n    "providerAccount": "ACME.PROD",\n    "status": {\n      "state": "Active",\n      "health": "Healthy"\n    },\n    "createdBy": {\n      "id": "1"\n    },\n    "createdAt": "2026-10-01T00:00:00Z",\n    "updatedBy": {\n      "id": "1"\n    },\n    "updatedAt": "2026-10-01T00:00:00Z",\n    "tableCount": 2,\n    "extra": "x",\n    "state": "top"\n  }\n]\n',
      stderr: "",
    },
    response: {
      shares: [
        {
          id: "1",
          shareName: "S_1",
          label: "share-1",
          providerType: "Snowflake",
          providerAccount: "ACME.PROD",
          status: {
            state: "Active",
            health: "Healthy",
          },
          createdBy: {
            id: "1",
          },
          createdAt: "2026-10-01T00:00:00Z",
          updatedBy: {
            id: "1",
          },
          updatedAt: "2026-10-01T00:00:00Z",
          tableCount: 2,
          extra: "x",
          state: "top",
        },
      ],
      meta: {
        totalCount: 1,
      },
    },
  },
  {
    name: "json: short known offset2",
    flags: {
      offset: 2,
      format: "json",
    },
    expected: {
      stdout:
        '[\n  {\n    "id": "1",\n    "shareName": "S_1",\n    "label": "share-1",\n    "providerType": "Snowflake",\n    "providerAccount": "ACME.PROD",\n    "status": {\n      "state": "Active",\n      "health": "Healthy"\n    },\n    "createdBy": {\n      "id": "1"\n    },\n    "createdAt": "2026-10-01T00:00:00Z",\n    "updatedBy": {\n      "id": "1"\n    },\n    "updatedAt": "2026-10-01T00:00:00Z",\n    "tableCount": 2\n  }\n]\n',
      stderr:
        "More results may be available. Use --offset 3 to see the next page.\n",
    },
    response: {
      shares: [
        {
          id: "1",
          shareName: "S_1",
          label: "share-1",
          providerType: "Snowflake",
          providerAccount: "ACME.PROD",
          status: {
            state: "Active",
            health: "Healthy",
          },
          createdBy: {
            id: "1",
          },
          createdAt: "2026-10-01T00:00:00Z",
          updatedBy: {
            id: "1",
          },
          updatedAt: "2026-10-01T00:00:00Z",
          tableCount: 2,
        },
      ],
      meta: {
        totalCount: 9,
      },
    },
  },
  {
    name: "json: unknown total full",
    flags: {
      limit: 2,
      format: "json",
    },
    expected: {
      stdout:
        '[\n  {\n    "id": "1",\n    "shareName": "S_1",\n    "label": "share-1",\n    "providerType": "Snowflake",\n    "providerAccount": "ACME.PROD",\n    "status": {\n      "state": "Active",\n      "health": "Healthy"\n    },\n    "createdBy": {\n      "id": "1"\n    },\n    "createdAt": "2026-10-01T00:00:00Z",\n    "updatedBy": {\n      "id": "1"\n    },\n    "updatedAt": "2026-10-01T00:00:00Z",\n    "tableCount": 2\n  },\n  {\n    "id": "2",\n    "shareName": "S_2",\n    "label": "share-2",\n    "providerType": "Snowflake",\n    "providerAccount": "ACME.PROD",\n    "status": {\n      "state": "Active",\n      "health": "Healthy"\n    },\n    "createdBy": {\n      "id": "1"\n    },\n    "createdAt": "2026-10-01T00:00:00Z",\n    "updatedBy": {\n      "id": "1"\n    },\n    "updatedAt": "2026-10-01T00:00:00Z",\n    "tableCount": 2\n  }\n]\n',
      stderr:
        "More results may be available. Use --offset 2 to see the next page.\n",
    },
    response: {
      shares: [
        {
          id: "1",
          shareName: "S_1",
          label: "share-1",
          providerType: "Snowflake",
          providerAccount: "ACME.PROD",
          status: {
            state: "Active",
            health: "Healthy",
          },
          createdBy: {
            id: "1",
          },
          createdAt: "2026-10-01T00:00:00Z",
          updatedBy: {
            id: "1",
          },
          updatedAt: "2026-10-01T00:00:00Z",
          tableCount: 2,
        },
        {
          id: "2",
          shareName: "S_2",
          label: "share-2",
          providerType: "Snowflake",
          providerAccount: "ACME.PROD",
          status: {
            state: "Active",
            health: "Healthy",
          },
          createdBy: {
            id: "1",
          },
          createdAt: "2026-10-01T00:00:00Z",
          updatedBy: {
            id: "1",
          },
          updatedAt: "2026-10-01T00:00:00Z",
          tableCount: 2,
        },
      ],
      meta: {
        totalCount: -1,
      },
    },
  },
  {
    name: "json: past end",
    flags: {
      offset: 50,
      format: "json",
    },
    expected: {
      stdout: "[]\n",
      stderr: "Offset 50 is past the end of the results (3 total).\n",
    },
    response: {
      shares: [],
      meta: {
        totalCount: 3,
      },
    },
  },
  {
    name: "json: config fail",
    flags: {
      format: "json",
    },
    expected: {
      stdout: "",
      stderr: "\u2717 Error: no config\n",
      exitCode: 1,
    },
    configError: "no config",
  },
  {
    name: "csv: normal",
    flags: {
      format: "csv",
    },
    expected: {
      stdout:
        'id,shareName,label,providerType,providerAccount,status,createdBy,createdAt,updatedBy,updatedAt,tableCount,extra,state\n1,S_1,share-1,Snowflake,ACME.PROD,"{""state"":""Active"",""health"":""Healthy""}","{""id"":""1""}",2026-10-01T00:00:00Z,"{""id"":""1""}",2026-10-01T00:00:00Z,2,x,top\n',
      stderr: "",
    },
    response: {
      shares: [
        {
          id: "1",
          shareName: "S_1",
          label: "share-1",
          providerType: "Snowflake",
          providerAccount: "ACME.PROD",
          status: {
            state: "Active",
            health: "Healthy",
          },
          createdBy: {
            id: "1",
          },
          createdAt: "2026-10-01T00:00:00Z",
          updatedBy: {
            id: "1",
          },
          updatedAt: "2026-10-01T00:00:00Z",
          tableCount: 2,
          extra: "x",
          state: "top",
        },
      ],
      meta: {
        totalCount: 1,
      },
    },
  },
  {
    name: "csv: empty",
    flags: {
      format: "csv",
    },
    expected: {
      stdout: "id,label,shareName,providerAccount,tableCount\n",
      stderr: "",
    },
    response: {
      shares: [],
      meta: {
        totalCount: 0,
      },
    },
  },
  {
    name: "csv: past end",
    flags: {
      offset: 50,
      format: "csv",
    },
    expected: {
      stdout: "id,label,shareName,providerAccount,tableCount\n",
      stderr: "Offset 50 is past the end of the results (3 total).\n",
    },
    response: {
      shares: [],
      meta: {
        totalCount: 3,
      },
    },
  },
];

describe("inbound-share list — output compatibility", () => {
  for (const scenario of SHARE_SCENARIOS) {
    test(scenario.name, async () => {
      const { context, stdout, stderr, getExitCode } = createMockContext();
      const scenarioDeps = {
        loadConfig: () => {
          if (scenario.configError) throw new Error(scenario.configError);
          return loadConfigStub();
        },
        listShares: () =>
          scenario.error
            ? Promise.reject(new Error(scenario.error))
            : Promise.resolve(scenario.response),
      } as unknown as Parameters<typeof list>[1];
      await list.call(context, { limit: 10, ...scenario.flags }, scenarioDeps);
      expect({
        stdout: stdout.join(""),
        stderr: stderr.join(""),
        exitCode: getExitCode(),
      }).toEqual({ exitCode: undefined, ...scenario.expected });
    });
  }
});

describe("inbound-share list — --limit", () => {
  async function limitParser() {
    const { listCommand } = await import("./list.ts");
    const params = listCommand.parameters as unknown as {
      flags: { limit: { parse: (value: string) => number } };
    };
    return params.flags.limit.parse;
  }

  test("still takes whole numbers only, from 1 to 100", async () => {
    const parse = await limitParser();
    expect(parse("1")).toBe(1);
    expect(parse("100")).toBe(100);
    for (const bad of ["1.5", "0", "101", "abc", ""]) {
      expect(() => parse(bad)).toThrow("Limit must be between 1 and 100");
    }
  });
});

describe("inbound-share list — json keeps what the server returned", () => {
  test("a top-level `state` key is not mistaken for the table's state column", async () => {
    listFn.mockImplementationOnce(() =>
      Promise.resolve({
        shares: [{ ...shareStub(), state: "top", health: "top" }],
        meta: { totalCount: 1 },
      } as unknown as Awaited<ReturnType<typeof listShares>>),
    );
    const { context, stdout } = createMockContext();
    await list.call(context, { json: true, limit: 100 }, deps);
    const [row] = JSON.parse(stdout.join("")) as Record<string, unknown>[];
    expect(row).toMatchObject({ state: "top", health: "top" });
    expect(row).toHaveProperty("status");
  });
});
