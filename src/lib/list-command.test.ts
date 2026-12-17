import { describe, expect, mock, test } from "bun:test";
import { createMockContext, suppressAnsiColor } from "../test-helpers";
import {
  createListRunner,
  defineListCommand,
  getListSpec,
  isListKitCommand,
  rawColumns,
  type ListCommandSpec,
  type ListKitFlags,
  type ListPage,
} from "./list-command";

suppressAnsiColor();

interface Item {
  id: string;
  name: string;
  tags: string[];
  note: string | null;
}

interface Flags extends ListKitFlags {
  sort?: string;
  fields?: string[];
}

const ITEMS: Item[] = [
  { id: "1", name: 'a "quoted", name', tags: ["x"], note: null },
  { id: "2", name: "plain", tags: [], note: "n" },
];

function makeSpec(
  page:
    | ListPage<Item>
    | ((q: { limit: number; offset: number }) => ListPage<Item>),
  overrides: Partial<ListCommandSpec<Item, Flags>> = {},
) {
  const fetchPage = mock(
    (q: { limit: number; offset: number; sort?: string[] }) =>
      Promise.resolve(typeof page === "function" ? page(q) : page),
  );
  const spec: ListCommandSpec<Item, Flags> = {
    noun: "item",
    docs: { brief: "List items" },
    columns: [
      { key: "id", header: "ID", value: (r) => r.id },
      { key: "name", header: "NAME", value: (r) => r.name },
      {
        key: "tags",
        header: "TAGS",
        value: (r) => r.tags,
        in: { table: false },
      },
      {
        key: "note",
        header: "NOTE",
        value: (r) => r.note,
        table: { value: (r) => r.note ?? "-" },
      },
    ],
    exampleRow: ITEMS[0]!,
    paginate: "offset",
    defaultLimit: 2,
    maxLimit: 10,
    fetchPage,
    ...overrides,
  };
  return { spec, fetchPage };
}

async function run(
  spec: ListCommandSpec<Item, Flags>,
  flags: Partial<Flags> = {},
) {
  const ctx = createMockContext();
  await createListRunner(spec).call(ctx.context, { limit: 2, ...flags });
  return {
    stdout: ctx.stdout.join(""),
    stderr: ctx.stderr.join(""),
    exitCode: ctx.getExitCode(),
  };
}

const MORE = "More results may be available. Use --offset";

describe("json output", () => {
  test("is JSON.stringify(rows, null, 2) plus one LF", async () => {
    const { spec } = makeSpec({ rows: ITEMS, total: 2 });
    const out = await run(spec, { json: true });
    expect(out.stdout).toBe(JSON.stringify(ITEMS, null, 2) + "\n");
    expect(out.stderr).toBe("");
    expect(out.exitCode).toBeUndefined();
  });

  test("--format json is the same as --json", async () => {
    const { spec } = makeSpec({ rows: ITEMS, total: 2 });
    const viaJson = await run(spec, { json: true });
    const viaFormat = await run(spec, { format: "json" });
    expect(viaFormat.stdout).toBe(viaJson.stdout);
  });

  test("an empty result is [] and a newline", async () => {
    const { spec } = makeSpec({ rows: [], total: 0 });
    expect((await run(spec, { json: true })).stdout).toBe("[]\n");
  });

  test("drops properties whose column has json switched off", async () => {
    const { spec } = makeSpec(
      { rows: ITEMS, total: 2 },
      {
        columns: [
          { key: "id", header: "ID", value: (r) => r.id },
          {
            key: "tags",
            header: "TAGS",
            value: (r) => r.tags,
            in: { json: false },
          },
        ],
      },
    );
    const parsed = JSON.parse((await run(spec, { json: true })).stdout) as {
      tags?: unknown;
      name?: unknown;
    }[];
    expect(parsed[0]).not.toHaveProperty("tags");
    expect(parsed[0]).toHaveProperty("name");
  });
});

describe("csv output", () => {
  test("ends in exactly one LF and escapes per RFC 4180", async () => {
    const { spec } = makeSpec({ rows: ITEMS, total: 2 });
    const out = await run(spec, { format: "csv" });
    expect(out.stdout).toBe(
      [
        "id,name,tags,note",
        '1,"a ""quoted"", name","[""x""]",',
        "2,plain,[],n",
        "",
      ].join("\n"),
    );
    expect(out.stderr).toBe("");
  });

  test("an empty result prints the header row and one LF", async () => {
    const { spec } = makeSpec({ rows: [], total: 0 });
    const out = await run(spec, { format: "csv" });
    expect(out.stdout).toBe("id,name,tags,note\n");
    expect(out.exitCode).toBeUndefined();
  });

  test("leaves out columns with csv switched off", async () => {
    const { spec } = makeSpec(
      { rows: [], total: 0 },
      {
        columns: [
          { key: "id", header: "ID", value: (r) => r.id },
          {
            key: "name",
            header: "NAME",
            value: (r) => r.name,
            in: { csv: false },
          },
        ],
      },
    );
    expect((await run(spec, { format: "csv" })).stdout).toBe("id\n");
  });
});

describe("table output", () => {
  test("shows table columns, with the display value, and a summary", async () => {
    const { spec } = makeSpec({ rows: ITEMS, total: 2 });
    const { stdout } = await run(spec);
    expect(stdout).toContain("Found 2 item(s) (2 total):");
    expect(stdout).toContain("NAME");
    expect(stdout).not.toContain("TAGS");
    expect(stdout).toMatch(/plain\s+n/);
    expect(stdout).toMatch(/quoted.*-/);
  });

  test("omits the total when it is unknown", async () => {
    const { spec } = makeSpec({ rows: ITEMS });
    expect((await run(spec)).stdout).toContain("Found 2 item(s):");
  });

  test("tableKeys picks and orders the columns", async () => {
    const { spec } = makeSpec(
      { rows: ITEMS, total: 2 },
      { tableKeys: () => ["name", "id"] },
    );
    const header = (await run(spec)).stdout
      .split("\n")
      .find((l) => l.includes("NAME"));
    expect(header?.indexOf("NAME")).toBeLessThan(header?.indexOf("ID") ?? -1);
    expect(header).not.toContain("NOTE");
  });

  test("an empty result warns", async () => {
    const { spec } = makeSpec({ rows: [], total: 0 });
    expect((await run(spec)).stdout).toContain("No items found.");
  });
});

describe("pagination hints", () => {
  test("a full page with a larger total hints at the next offset", async () => {
    const { spec } = makeSpec({ rows: ITEMS, total: 9 });
    const out = await run(spec, { offset: 4 });
    expect(out.stdout).toContain(`${MORE} 6 to see the next page.`);
  });

  test("in json and csv the hint goes to stderr and stdout stays exact", async () => {
    const { spec } = makeSpec({ rows: ITEMS, total: 5 });
    const json = await run(spec, { json: true });
    expect(json.stdout).toBe(JSON.stringify(ITEMS, null, 2) + "\n");
    expect(json.stderr).toBe(`${MORE} 2 to see the next page.\n`);
    const csv = await run(spec, { format: "csv" });
    expect(csv.stdout.endsWith("\n")).toBe(true);
    expect(csv.stdout).not.toContain("More results");
    expect(csv.stderr).toBe(`${MORE} 2 to see the next page.\n`);
  });

  test("an unknown total with a full page hints", async () => {
    const { spec } = makeSpec({ rows: ITEMS });
    expect((await run(spec)).stdout).toContain(`${MORE} 2 `);
  });

  test("an unknown total with a short page does not hint", async () => {
    const { spec } = makeSpec({ rows: [ITEMS[0]!] });
    const out = await run(spec);
    expect(out.stdout).not.toContain("More results");
  });

  test("the last page does not hint", async () => {
    const { spec } = makeSpec({ rows: ITEMS, total: 4 });
    expect((await run(spec, { offset: 2 })).stdout).not.toContain(
      "More results",
    );
  });

  test("a numeric nextOffset wins over the inferred one", async () => {
    const { spec } = makeSpec({ rows: ITEMS, total: 100, nextOffset: 7 });
    expect((await run(spec)).stdout).toContain(`${MORE} 7 `);
  });

  test("a null nextOffset suppresses the hint", async () => {
    const { spec } = makeSpec({ rows: ITEMS, total: 100, nextOffset: null });
    expect((await run(spec)).stdout).not.toContain("More results");
  });

  test("past the end prints an empty result, a hint and exits 0", async () => {
    const { spec } = makeSpec({ rows: [], total: 3 });
    const json = await run(spec, { json: true, offset: 3 });
    expect(json.stdout).toBe("[]\n");
    expect(json.stderr).toBe(
      "Offset 3 is past the end of the results (3 total).\n",
    );
    expect(json.exitCode).toBeUndefined();
    const csv = await run(spec, { format: "csv", offset: 10 });
    expect(csv.stdout).toBe("id,name,tags,note\n");
    expect(csv.stderr).toBe(
      "Offset 10 is past the end of the results (3 total).\n",
    );
    const table = await run(spec, { offset: 3 });
    expect(table.stdout).toContain("No items found.");
    expect(table.stdout).toContain("past the end");
    expect(table.exitCode).toBeUndefined();
  });

  test("an empty first page is not past the end", async () => {
    const { spec } = makeSpec({ rows: [], total: 0 });
    const out = await run(spec, { json: true });
    expect(out.stderr).toBe("");
  });

  test("an unknown total is never past the end", async () => {
    const { spec } = makeSpec({ rows: [] });
    expect((await run(spec, { json: true, offset: 50 })).stderr).toBe("");
  });

  test("paginate none never hints and rejects --offset", async () => {
    const { spec } = makeSpec({ rows: ITEMS, total: 9 }, { paginate: "none" });
    expect((await run(spec)).stdout).not.toContain("More results");
    const out = await run(spec, { offset: 2 });
    expect(out.exitCode).toBe(1);
    expect(out.stderr).toContain("--offset is not supported");
  });

  test("paginate can depend on the flags", async () => {
    const { spec } = makeSpec(
      { rows: ITEMS, total: 9 },
      { paginate: (flags) => (flags.fields ? "none" : "offset") },
    );
    expect((await run(spec)).stdout).toContain(MORE);
    expect((await run(spec, { fields: ["id"] })).stdout).not.toContain(MORE);
  });
});

describe("fetchPage", () => {
  test("gets the limit, the offset and the flags", async () => {
    const { spec, fetchPage } = makeSpec({ rows: [], total: 0 });
    await run(spec, { limit: 7, offset: 3 });
    expect(fetchPage.mock.calls[0]![0]).toEqual({
      limit: 7,
      offset: 3,
      sort: undefined,
    });
  });

  test("offset defaults to 0", async () => {
    const { spec, fetchPage } = makeSpec({ rows: [], total: 0 });
    await run(spec);
    expect(fetchPage.mock.calls[0]![0].offset).toBe(0);
  });

  test("gets the injected deps merged over the defaults", async () => {
    interface Deps {
      a: string;
      b: string;
    }
    const seen: Deps[] = [];
    const spec: ListCommandSpec<Item, Flags, Deps> = {
      ...makeSpec({ rows: [] }).spec,
      deps: { a: "default-a", b: "default-b" },
      fetchPage: (_q, _flags, ctx) => {
        seen.push(ctx);
        return Promise.resolve({ rows: [], total: 0 });
      },
    };
    const ctx = createMockContext();
    await createListRunner(spec).call(ctx.context, { limit: 1 }, { b: "stub" });
    expect(seen).toEqual([{ a: "default-a", b: "stub" }]);
  });

  test("a thrown error is reported and exits 1", async () => {
    const { spec } = makeSpec({ rows: [] });
    spec.fetchPage = () => Promise.reject(new Error("boom"));
    const out = await run(spec, { json: true });
    expect(out.stdout).toBe("");
    expect(out.stderr).toContain("boom");
    expect(out.exitCode).toBe(1);
  });

  test("validate runs before fetching", async () => {
    const { spec, fetchPage } = makeSpec(
      { rows: [] },
      {
        validate: () => {
          throw new Error("bad flags");
        },
      },
    );
    const out = await run(spec);
    expect(fetchPage).not.toHaveBeenCalled();
    expect(out.stderr).toContain("bad flags");
    expect(out.exitCode).toBe(1);
  });

  test("diagnostics go to stderr and keep the exit code", async () => {
    const { spec } = makeSpec({
      rows: ITEMS,
      total: 2,
      diagnostics: ["item 9 omitted"],
    });
    const out = await run(spec, { json: true });
    expect(out.stderr).toContain("item 9 omitted");
    expect(out.stdout).toBe(JSON.stringify(ITEMS, null, 2) + "\n");
    expect(out.exitCode).toBeUndefined();
  });

  test("a failure prints the rows, reports it, exits 1 and does not hint", async () => {
    const { spec } = makeSpec({
      rows: ITEMS,
      total: 50,
      failure: "stopped early",
    });
    const out = await run(spec, { json: true });
    expect(out.stdout).toBe(JSON.stringify(ITEMS, null, 2) + "\n");
    expect(out.stderr).toContain("stopped early");
    expect(out.stderr).not.toContain("More results");
    expect(out.exitCode).toBe(1);
  });

  test("status chatter stays out of json and csv stdout", async () => {
    const { spec } = makeSpec({ rows: ITEMS, total: 2 });
    expect((await run(spec, { json: true })).stdout).not.toContain("Fetching");
    expect((await run(spec, { format: "csv" })).stdout).not.toContain(
      "Fetching",
    );
    expect((await run(spec)).stdout).toContain("Fetching items...");
  });
});

describe("sort tiebreaker", () => {
  const sort: NonNullable<ListCommandSpec<Item, Flags>["sort"]> = {
    keys: ["id", "name"],
    uniqueKey: "id",
  };

  test("appends the unique key to the user's sort", async () => {
    const { spec, fetchPage } = makeSpec({ rows: [] }, { sort });
    await run(spec, { sort: "name" });
    expect(fetchPage.mock.calls[0]![0].sort).toEqual(["name", "id"]);
  });

  test("keeps a descending prefix and does not repeat the unique key", async () => {
    const { spec, fetchPage } = makeSpec({ rows: [] }, { sort });
    await run(spec, { sort: "-name,id" });
    expect(fetchPage.mock.calls[0]![0].sort).toEqual(["-name", "id"]);
  });

  test("passes no sort when the user gave none, or the command declares none", async () => {
    const withSort = makeSpec({ rows: [] }, { sort });
    await run(withSort.spec);
    expect(withSort.fetchPage.mock.calls[0]![0].sort).toBeUndefined();
    const without = makeSpec({ rows: [] });
    await run(without.spec, { sort: "name" });
    expect(without.fetchPage.mock.calls[0]![0].sort).toBeUndefined();
  });
});

describe("defineListCommand", () => {
  test("is recognised and exposes its spec", () => {
    const { spec } = makeSpec({ rows: [] });
    const command = defineListCommand(spec);
    expect(isListKitCommand(command)).toBe(true);
    expect(getListSpec(command)).toBe(spec);
    expect(isListKitCommand({})).toBe(false);
    expect(getListSpec(undefined)).toBeUndefined();
  });

  test("adds the kit flags next to the command's own", () => {
    const { spec } = makeSpec(
      { rows: [] },
      {
        flags: {
          sort: {
            kind: "parsed",
            parse: String,
            brief: "Sort",
            optional: true,
          },
        },
      },
    );
    const params = defineListCommand(spec).parameters as {
      flags: Record<string, { default?: string; kind: string }>;
      aliases: Record<string, string>;
    };
    expect(Object.keys(params.flags).sort()).toEqual([
      "format",
      "json",
      "limit",
      "offset",
      "sort",
    ]);
    expect(params.flags.limit?.default).toBe("2");
    expect(params.aliases.l).toBe("limit");
  });

  test("leaves out --offset when pagination is off", () => {
    const { spec } = makeSpec({ rows: [] }, { paginate: "none" });
    const params = defineListCommand(spec).parameters as {
      flags: Record<string, unknown>;
    };
    expect(params.flags).not.toHaveProperty("offset");
  });

  test("keeps --offset when pagination depends on the flags", () => {
    const { spec } = makeSpec({ rows: [] }, { paginate: () => "none" });
    const params = defineListCommand(spec).parameters as {
      flags: Record<string, unknown>;
    };
    expect(params.flags).toHaveProperty("offset");
  });

  test("--limit is validated against the declared range", () => {
    const { spec } = makeSpec({ rows: [] });
    const params = defineListCommand(spec).parameters as unknown as {
      flags: { limit: { parse: (v: string) => number } };
    };
    const parse = params.flags.limit.parse;
    expect(parse("10")).toBe(10);
    expect(() => parse("0")).toThrow("Limit must be between 1 and 10");
    expect(() => parse("11")).toThrow("Limit must be between 1 and 10");
    expect(() => parse("1.5")).toThrow();
    expect(() => parse("abc")).toThrow();
  });
});

describe("rawColumns", () => {
  test("builds json and csv only columns", () => {
    const columns = rawColumns<Item>(["id", "tags"]);
    expect(columns.map((c) => [c.key, c.header, c.in])).toEqual([
      ["id", "ID", { table: false }],
      ["tags", "TAGS", { table: false }],
    ]);
    expect(columns[1]!.value(ITEMS[0]!)).toEqual(["x"]);
  });
});
