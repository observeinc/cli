import { describe, expect, test } from "bun:test";
import { routes } from "../app";
import {
  createListRunner,
  defineListCommand,
  getListSpec,
  isListKitCommand,
  type ListCommandSpec,
  type ListKitFlags,
} from "../lib/list-command";
import { createMockContext, suppressAnsiColor } from "../test-helpers";

suppressAnsiColor();

/**
 * `list` routes that do not use the list kit yet. A route that migrates must be
 * removed from this list, and a route must not be added to it.
 */
export const UNMIGRATED_LIST_ROUTES: string[] = [
  "alert list",
  "apm environment list",
  "apm service list",
  "auth profile list",
  "data-connection list",
  "dataset correlation-tag list",
  "datastream list",
  "ingest-token list",
  "metric list",
  "monitor list",
  "monitor mute list",
  "skill list",
  "source-dataset list",
  "storage-integration list",
  "tag list",
  "tag-key list",
  "tag-value list",
  "inbound-share table list",
];

interface Entry {
  name: { original: string };
  target: Target;
}

interface Target {
  getAllEntries?: () => readonly Entry[];
}

function listRoutes(): Map<string, Target> {
  const found = new Map<string, Target>();
  const walk = (map: Target, prefix: string[]) => {
    for (const entry of map.getAllEntries?.() ?? []) {
      const path = [...prefix, entry.name.original];
      if (typeof entry.target.getAllEntries === "function") {
        walk(entry.target, path);
      } else if (entry.name.original === "list") {
        found.set(path.join(" "), entry.target);
      }
    }
  };
  walk(routes as unknown as Target, []);
  return found;
}

const LIST_ROUTES = listRoutes();

const KIT_ROUTES = [...LIST_ROUTES].filter(([, target]) =>
  isListKitCommand(target),
);

/**
 * What a kit route needs for the shared checks below: the exact json and csv
 * for its `exampleRow`, and the header of an empty csv result. A route whose
 * pagination depends on its flags also lists `modes`, each a flag set and what
 * it resolves to.
 */
interface Fixture {
  json: string;
  csv: string;
  emptyCsv: string;
  modes?: { name: string; flags: Partial<ListKitFlags>; paginates: boolean }[];
}

const FIXTURES: Record<string, Fixture> = {
  "dataset list": {
    json: [
      "[",
      "  {",
      '    "id": "41000001",',
      '    "label": "Logs/Application",',
      '    "description": "Application logs",',
      '    "icon": "",',
      '    "kind": "Event",',
      '    "primaryKey": [],',
      '    "correlationTags": [],',
      '    "isView": false,',
      '    "createdAt": "2026-01-01T00:00:00Z",',
      '    "updatedAt": "2026-01-02T00:00:00Z"',
      "  }",
      "]",
      "",
    ].join("\n"),
    csv: [
      "id,label,description,icon,kind,primaryKey,correlationTags,isView,createdAt,updatedAt",
      "41000001,Logs/Application,Application logs,,Event,[],[],false,2026-01-01T00:00:00Z,2026-01-02T00:00:00Z",
      "",
    ].join("\n"),
    emptyCsv: "id,label,kind,description\n",
  },
  "dashboard list": {
    json: [
      "[",
      "  {",
      '    "id": "41217002",',
      '    "schemaVersion": 2,',
      '    "name": "Service overview",',
      '    "description": null,',
      '    "createdAt": "2026-01-01T00:00:00Z",',
      '    "updatedAt": "2026-01-02T00:00:00Z",',
      '    "createdBy": {',
      '      "id": "1",',
      '      "label": "Ada Lovelace"',
      "    },",
      '    "updatedBy": {',
      '      "id": "1",',
      '      "label": "Ada Lovelace"',
      "    },",
      '    "managedBy": null,',
      '    "visibility": "Listed",',
      '    "objectTags": {},',
      '    "definition": null',
      "  }",
      "]",
      "",
    ].join("\n"),
    csv: [
      "id,schemaVersion,name,description,createdAt,updatedAt,createdBy,updatedBy,managedBy,visibility,objectTags,definition",
      '41217002,2,Service overview,,2026-01-01T00:00:00Z,2026-01-02T00:00:00Z,"{""id"":""1"",""label"":""Ada Lovelace""}","{""id"":""1"",""label"":""Ada Lovelace""}",,Listed,{},',
      "",
    ].join("\n"),
    emptyCsv: "id,name,description,visibility,createdAt,updatedAt\n",
  },
  "inbound-share list": {
    json: [
      "[",
      "  {",
      '    "id": "41000100",',
      '    "shareName": "ORDERS_SHARE",',
      '    "label": "Orders share",',
      '    "providerType": "Snowflake",',
      '    "providerAccount": "ACME.PROD",',
      '    "status": {',
      '      "state": "Active",',
      '      "health": "Healthy"',
      "    },",
      '    "createdBy": {',
      '      "id": "1"',
      "    },",
      '    "createdAt": "2026-10-01T00:00:00Z",',
      '    "updatedBy": {',
      '      "id": "1"',
      "    },",
      '    "updatedAt": "2026-10-01T00:00:00Z",',
      '    "tableCount": 2',
      "  }",
      "]",
      "",
    ].join("\n"),
    csv: [
      "id,shareName,label,providerType,providerAccount,status,createdBy,createdAt,updatedBy,updatedAt,tableCount",
      '41000100,ORDERS_SHARE,Orders share,Snowflake,ACME.PROD,"{""state"":""Active"",""health"":""Healthy""}","{""id"":""1""}",2026-10-01T00:00:00Z,"{""id"":""1""}",2026-10-01T00:00:00Z,2',
      "",
    ].join("\n"),
    emptyCsv: "id,label,shareName,providerAccount,tableCount\n",
  },
};

describe("list route enumeration", () => {
  test("finds the list routes", () => {
    expect(LIST_ROUTES.has("dataset list")).toBe(true);
    expect(LIST_ROUTES.size).toBeGreaterThan(10);
  });

  test("every list route uses the list kit or is listed as unmigrated", () => {
    const missing = [...LIST_ROUTES.keys()].filter(
      (route) =>
        !isListKitCommand(LIST_ROUTES.get(route)) &&
        !UNMIGRATED_LIST_ROUTES.includes(route),
    );
    expect(missing).toEqual([]);
  });

  test("UNMIGRATED_LIST_ROUTES holds only real routes that are not on the kit", () => {
    const stale = UNMIGRATED_LIST_ROUTES.filter(
      (route) =>
        !LIST_ROUTES.has(route) || isListKitCommand(LIST_ROUTES.get(route)),
    );
    expect(stale).toEqual([]);
  });

  test("the dataset, dashboard and inbound-share lists are on the kit", () => {
    const routes = KIT_ROUTES.map(([route]) => route);
    const missing = [
      "dashboard list",
      "dataset list",
      "inbound-share list",
    ].filter((route) => !routes.includes(route));
    expect(missing).toEqual([]);
  });

  test("every kit route has a fixture, and every fixture a kit route", () => {
    const kit = KIT_ROUTES.map(([route]) => route).sort();
    expect(kit.filter((route) => !(route in FIXTURES))).toEqual([]);
    expect(Object.keys(FIXTURES).filter((r) => !kit.includes(r))).toEqual([]);
  });
});

interface Page {
  rows: unknown[];
  total?: number;
  nextOffset?: number | null;
}

/**
 * Run a kit command with `fetchPage` replaced by a stub returning `page`. The
 * page size is 2 through the spec's default, so `flags.limit` stays unset
 * unless the caller passes one.
 */
async function runWithPage(
  command: unknown,
  page: Page,
  flags: Partial<ListKitFlags>,
) {
  const spec = getListSpec(command);
  if (!spec) throw new Error("not a kit command");
  const runner = createListRunner({
    ...spec,
    defaultLimit: 2,
    fetchPage: () => Promise.resolve(page),
  });
  const ctx = createMockContext();
  await runner.call(ctx.context, flags);
  return {
    stdout: ctx.stdout.join(""),
    stderr: ctx.stderr.join(""),
    exitCode: ctx.getExitCode(),
  };
}

const NEXT_HINT =
  "More results may be available. Use --offset 2 to see the next page.\n";

/**
 * The checks every kit route has to pass. Hints and `--offset` are only
 * checked in the modes that paginate; the others must print no hint.
 */
function describeKitRoute(route: string, command: unknown, fixture: Fixture) {
  const spec = getListSpec(command)!;
  const example = spec.exampleRow as unknown;
  const modes =
    typeof spec.paginate === "function"
      ? fixture.modes
      : [
          {
            name: "default",
            flags: {},
            paginates: spec.paginate === "offset",
          },
        ];
  const anyMode = modes?.[0]?.flags ?? {};

  describe(route, () => {
    test("function-form pagination lists its modes in the fixture", () => {
      expect(modes).toBeDefined();
    });

    test("json stdout is exact", async () => {
      const out = await runWithPage(
        command,
        { rows: [example], total: 1 },
        { ...anyMode, json: true },
      );
      expect(out.stdout).toBe(fixture.json);
      expect(out.stderr).toBe("");
      expect(out.exitCode).toBeUndefined();
    });

    test("--format json matches --json", async () => {
      const out = await runWithPage(
        command,
        { rows: [example], total: 1 },
        { ...anyMode, format: "json" },
      );
      expect(out.stdout).toBe(fixture.json);
    });

    test("csv stdout ends with exactly one LF", async () => {
      const out = await runWithPage(
        command,
        { rows: [example], total: 1 },
        { ...anyMode, format: "csv" },
      );
      expect(out.stdout).toBe(fixture.csv);
      expect(out.stdout.endsWith("\n\n")).toBe(false);
      expect(out.stderr).toBe("");
      expect(out.exitCode).toBeUndefined();
    });

    test("empty csv is the header row and one LF", async () => {
      const out = await runWithPage(
        command,
        { rows: [], total: 0 },
        { ...anyMode, format: "csv" },
      );
      expect(out.stdout).toBe(fixture.emptyCsv);
      expect(out.stderr).toBe("");
      expect(out.exitCode).toBeUndefined();
    });

    test("empty json is []", async () => {
      const out = await runWithPage(
        command,
        { rows: [], total: 0 },
        { ...anyMode, json: true },
      );
      expect(out.stdout).toBe("[]\n");
      expect(out.exitCode).toBeUndefined();
    });

    for (const mode of modes ?? []) {
      describe(`${mode.name} mode`, () => {
        const full = { rows: [example, example], total: 7 };

        if (mode.paginates) {
          test("a full page hints at the next page on stderr, not stdout", async () => {
            const json = await runWithPage(command, full, {
              ...mode.flags,
              json: true,
            });
            expect(json.stderr).toBe(NEXT_HINT);
            expect(json.stdout).toBe(
              JSON.stringify([example, example], null, 2) + "\n",
            );
            const csv = await runWithPage(command, full, {
              ...mode.flags,
              format: "csv",
            });
            expect(csv.stderr).toBe(NEXT_HINT);
            expect(csv.stdout.endsWith("\n\n")).toBe(false);
            expect(csv.stdout).not.toContain("More results");
            expect(csv.exitCode).toBeUndefined();
          });

          test("a full page hints at the next page in the table", async () => {
            const out = await runWithPage(command, full, mode.flags);
            expect(out.stdout).toContain(
              "Use --offset 2 to see the next page.",
            );
            expect(out.exitCode).toBeUndefined();
          });

          test("past the end prints an empty result and exits 0", async () => {
            const hint =
              "Offset 50 is past the end of the results (7 total).\n";
            const json = await runWithPage(
              command,
              { rows: [], total: 7 },
              { ...mode.flags, json: true, offset: 50 },
            );
            expect(json.stdout).toBe("[]\n");
            expect(json.stderr).toBe(hint);
            expect(json.exitCode).toBeUndefined();
            const csv = await runWithPage(
              command,
              { rows: [], total: 7 },
              { ...mode.flags, format: "csv", offset: 50 },
            );
            expect(csv.stdout).toBe(fixture.emptyCsv);
            expect(csv.stderr).toBe(hint);
            expect(csv.exitCode).toBeUndefined();
          });

          test("takes --offset", () => {
            expect(flagsOf(command)).toHaveProperty("offset");
          });
        } else {
          test("a full page prints no hint", async () => {
            for (const flags of [
              { ...mode.flags },
              { ...mode.flags, json: true },
              { ...mode.flags, format: "csv" as const },
            ]) {
              const out = await runWithPage(command, full, flags);
              expect(out.stdout).not.toContain("More results");
              expect(out.stderr).not.toContain("More results");
              expect(out.exitCode).toBeUndefined();
            }
          });

          test("an empty page prints no hint", async () => {
            const out = await runWithPage(
              command,
              { rows: [], total: 7 },
              { ...mode.flags, json: true },
            );
            expect(out.stderr).toBe("");
          });

          test("an explicit local --offset is rejected", async () => {
            const out = await runWithPage(
              command,
              { rows: [example], total: 1 },
              { ...mode.flags, json: true, offset: 5 },
            );
            expect(out.exitCode).toBe(1);
            expect(out.stderr).toContain("--offset is not supported");
            expect(out.stdout).toBe("");
          });
        }
      });
    }

    test("declares a sort tiebreaker among its sortable keys", () => {
      const sort = spec.sort;
      if (!sort) return;
      expect(typeof sort.uniqueKey).toBe("string");
      expect(sort.keys).toContain(sort.uniqueKey);
    });

    test("has the format and limit flags, and --offset only when it paginates", () => {
      const flags = flagsOf(command);
      for (const flag of ["format", "json", "limit"]) {
        expect(flags).toHaveProperty(flag);
      }
      expect(Object.keys(flags).includes("offset")).toBe(
        spec.paginate !== "none",
      );
      expect(
        (command as { parameters: { aliases: object } }).parameters.aliases,
      ).toHaveProperty("l", "limit");
    });
  });
}

function flagsOf(command: unknown): Record<string, unknown> {
  return (command as { parameters: { flags: Record<string, unknown> } })
    .parameters.flags;
}

for (const [route, command] of KIT_ROUTES) {
  const fixture = FIXTURES[route];
  if (fixture) describeKitRoute(route, command, fixture);
}

// The shared checks also have to cope with commands that do not always
// paginate, which no route needs yet.
interface Row {
  id: string;
  name: string;
}

const SYNTHETIC_ROW: Row = { id: "1", name: "one" };

const SYNTHETIC_FIXTURE_BASE = {
  json: JSON.stringify([SYNTHETIC_ROW], null, 2) + "\n",
  csv: "id,name\n1,one\n",
  emptyCsv: "id,name\n",
};

const syntheticSpec: ListCommandSpec<Row, { remote?: boolean }> = {
  docs: { brief: "Synthetic" },
  columns: [
    { key: "id", header: "ID", value: (r) => r.id },
    { key: "name", header: "NAME", value: (r) => r.name },
  ],
  flags: {
    remote: { kind: "boolean", brief: "Remote", optional: true },
  },
  exampleRow: SYNTHETIC_ROW,
  paginate: "offset",
  defaultLimit: 2,
  fetchPage: () => Promise.resolve({ rows: [] }),
};

describeKitRoute(
  "synthetic never paginates",
  defineListCommand({ ...syntheticSpec, paginate: "none" }),
  SYNTHETIC_FIXTURE_BASE,
);

describeKitRoute(
  "synthetic paginates in one mode",
  defineListCommand({
    ...syntheticSpec,
    paginate: (flags) => (flags.remote ? "offset" : "none"),
  }),
  {
    ...SYNTHETIC_FIXTURE_BASE,
    modes: [
      { name: "local", flags: {}, paginates: false },
      {
        name: "remote",
        flags: { remote: true } as Partial<ListKitFlags>,
        paginates: true,
      },
    ],
  },
);

// A route can refuse an explicit --limit in a mode that ignores it. The shared
// checks must not add one of their own to such a mode.
describeKitRoute(
  "synthetic rejects an explicit local --limit",
  defineListCommand({
    ...syntheticSpec,
    paginate: (flags) => (flags.remote ? "offset" : "none"),
    validate: (flags) => {
      if (!flags.remote && flags.limit !== undefined) {
        throw new Error("--limit needs --remote");
      }
    },
  }),
  {
    ...SYNTHETIC_FIXTURE_BASE,
    modes: [
      { name: "local", flags: {}, paginates: false },
      {
        name: "remote",
        flags: { remote: true } as Partial<ListKitFlags>,
        paginates: true,
      },
    ],
  },
);
