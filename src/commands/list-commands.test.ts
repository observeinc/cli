import { describe, expect, test } from "bun:test";
import { routes } from "../app";
import {
  createListRunner,
  getListSpec,
  isListKitCommand,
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
    expect(KIT_ROUTES.map(([route]) => route).sort()).toEqual([
      "dashboard list",
      "dataset list",
      "inbound-share list",
    ]);
  });
});

/** The exact output each kit command prints for its `exampleRow`. */
const EXPECTED: Record<string, { json: string; csv: string; header: string }> =
  {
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
      header:
        "id,label,kind,description,icon,source,lastUpdateSource,fieldList,validFromField,validToField,labelField,primaryKey,candidateKeys,foreignKeys,relatedKeys,groupingKey,correlationTags,isSource,dataSourceKind,interfaces,contentType,customFieldMappings,objectTags,alignment,compilationError,managedBy,dataTableViewState,defaultDashboard,defaultInstanceDashboard,isView,isMonitor,isMetricSMA,accelerationType,accelerationInfo,createdBy,updatedBy,createdAt,updatedAt,storageIntegration,storage,iceberg,definitionType,definition,changeImpact,defaultQueryWindowSeconds,score",
      csv: "41000001,Logs/Application,Event,Application logs,,,,,,,,[],,,,,[],,,,,,,,,,,,,false,,,,,,,2026-01-01T00:00:00Z,2026-01-02T00:00:00Z,,,,,,,,",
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
      header:
        "id,name,description,visibility,createdAt,updatedAt,schemaVersion,createdBy,updatedBy,managedBy,objectTags,opalVersion,definition",
      csv: '41217002,Service overview,,Listed,2026-01-01T00:00:00Z,2026-01-02T00:00:00Z,2,"{""id"":""1"",""label"":""Ada Lovelace""}","{""id"":""1"",""label"":""Ada Lovelace""}",,{},,',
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
      header:
        "id,label,shareName,providerAccount,tableCount,providerType,status,createdBy,createdAt,updatedBy,updatedAt",
      csv: '41000100,Orders share,ORDERS_SHARE,ACME.PROD,2,Snowflake,"{""state"":""Active"",""health"":""Healthy""}","{""id"":""1""}",2026-10-01T00:00:00Z,"{""id"":""1""}",2026-10-01T00:00:00Z',
    },
  };

interface Page {
  rows: unknown[];
  total?: number;
  nextOffset?: number | null;
}

/** Run a kit command with `fetchPage` replaced by a stub returning `page`. */
async function runWithPage(
  route: string,
  page: Page,
  flags: Partial<ListKitFlags>,
) {
  const spec = getListSpec(LIST_ROUTES.get(route));
  if (!spec) throw new Error(`${route} is not a kit command`);
  const runner = createListRunner({
    ...spec,
    fetchPage: () => Promise.resolve(page),
  });
  const ctx = createMockContext();
  await runner.call(ctx.context, { limit: 2, ...flags });
  return {
    stdout: ctx.stdout.join(""),
    stderr: ctx.stderr.join(""),
    exitCode: ctx.getExitCode(),
    spec,
  };
}

for (const [route] of KIT_ROUTES) {
  const expected = EXPECTED[route];
  const example = (): unknown =>
    getListSpec(LIST_ROUTES.get(route))!.exampleRow;

  describe(route, () => {
    test("has pinned expectations", () => {
      expect(expected).toBeDefined();
    });

    test("json stdout is exact", async () => {
      const out = await runWithPage(
        route,
        { rows: [example()], total: 1 },
        {
          json: true,
        },
      );
      expect(out.stdout).toBe(expected!.json);
      expect(out.stderr).toBe("");
      expect(out.exitCode).toBeUndefined();
    });

    test("--format json matches --json", async () => {
      const out = await runWithPage(
        route,
        { rows: [example()], total: 1 },
        {
          format: "json",
        },
      );
      expect(out.stdout).toBe(expected!.json);
    });

    test("csv stdout ends with exactly one LF", async () => {
      const out = await runWithPage(
        route,
        { rows: [example()], total: 1 },
        {
          format: "csv",
        },
      );
      expect(out.stdout).toBe(`${expected!.header}\n${expected!.csv}\n`);
      expect(out.stdout.endsWith("\n\n")).toBe(false);
      expect(out.stderr).toBe("");
      expect(out.exitCode).toBeUndefined();
    });

    test("empty csv is the header row and one LF", async () => {
      const out = await runWithPage(
        route,
        { rows: [], total: 0 },
        {
          format: "csv",
        },
      );
      expect(out.stdout).toBe(`${expected!.header}\n`);
      expect(out.stderr).toBe("");
      expect(out.exitCode).toBeUndefined();
    });

    test("empty json is []", async () => {
      const out = await runWithPage(
        route,
        { rows: [], total: 0 },
        {
          json: true,
        },
      );
      expect(out.stdout).toBe("[]\n");
      expect(out.exitCode).toBeUndefined();
    });

    test("a full page hints at the next page on stderr, not stdout", async () => {
      const page = { rows: [example(), example()], total: 7 };
      const hint =
        "More results may be available. Use --offset 2 to see the next page.\n";
      const json = await runWithPage(route, page, { json: true });
      expect(json.stderr).toBe(hint);
      expect(json.stdout).toBe(
        JSON.stringify([example(), example()], null, 2) + "\n",
      );
      const csv = await runWithPage(route, page, { format: "csv" });
      expect(csv.stderr).toBe(hint);
      expect(csv.stdout).toBe(
        `${expected!.header}\n${expected!.csv}\n${expected!.csv}\n`,
      );
      expect(csv.exitCode).toBeUndefined();
    });

    test("a full page hints at the next page in the table", async () => {
      const out = await runWithPage(
        route,
        { rows: [example(), example()], total: 7 },
        {},
      );
      expect(out.stdout).toContain("Use --offset 2 to see the next page.");
      expect(out.exitCode).toBeUndefined();
    });

    test("past the end prints an empty result and exits 0", async () => {
      const hint = "Offset 50 is past the end of the results (7 total).\n";
      const json = await runWithPage(
        route,
        { rows: [], total: 7 },
        {
          json: true,
          offset: 50,
        },
      );
      expect(json.stdout).toBe("[]\n");
      expect(json.stderr).toBe(hint);
      expect(json.exitCode).toBeUndefined();
      const csv = await runWithPage(
        route,
        { rows: [], total: 7 },
        {
          format: "csv",
          offset: 50,
        },
      );
      expect(csv.stdout).toBe(`${expected!.header}\n`);
      expect(csv.stderr).toBe(hint);
      expect(csv.exitCode).toBeUndefined();
    });

    test("declares a sort tiebreaker that is one of its columns", () => {
      const spec = getListSpec(LIST_ROUTES.get(route))!;
      const sort = spec.sort!;
      expect(sort).toBeDefined();
      const columnKeys = spec.columns.map((c: { key: string }) => c.key);
      expect(columnKeys).toContain(sort.uniqueKey);
      for (const key of sort.keys) expect(columnKeys).toContain(key);
    });

    test("has the format, limit and offset flags", () => {
      const command = LIST_ROUTES.get(route) as unknown as {
        parameters: { flags: Record<string, unknown>; aliases: object };
      };
      for (const flag of ["format", "json", "limit", "offset"]) {
        expect(command.parameters.flags).toHaveProperty(flag);
      }
      expect(command.parameters.aliases).toHaveProperty("l", "limit");
    });
  });
}
