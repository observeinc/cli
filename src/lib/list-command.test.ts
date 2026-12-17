import { buildApplication, run as runApp } from "@stricli/core";
import { describe, expect, mock, test } from "bun:test";
import { createMockContext, suppressAnsiColor } from "../test-helpers";
import {
  createListRunner,
  defineListCommand,
  getListSpec,
  isListKitCommand,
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
    (q: {
      limit: number;
      offset: number;
      sort?: string[];
      announce: () => void;
    }) => Promise.resolve(typeof page === "function" ? page(q) : page),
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
    expect(fetchPage.mock.calls[0]![0]).toMatchObject({
      limit: 7,
      offset: 3,
      sort: undefined,
    });
    expect(typeof fetchPage.mock.calls[0]![0].announce).toBe("function");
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
    await run(spec, { sort: "-name,-id" });
    expect(fetchPage.mock.calls[0]![0].sort).toEqual(["-name", "-id"]);
  });

  test("moves a unique key the user gave earlier to the end", async () => {
    const { spec, fetchPage } = makeSpec({ rows: [] }, { sort });
    await run(spec, { sort: "id,name" });
    expect(fetchPage.mock.calls[0]![0].sort).toEqual(["name", "id"]);
    await run(spec, { sort: "-id,name" });
    expect(fetchPage.mock.calls[1]![0].sort).toEqual(["name", "-id"]);
    await run(spec, { sort: "id,name,id" });
    expect(fetchPage.mock.calls[2]![0].sort).toEqual(["name", "id"]);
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
    expect(getListSpec(command) as unknown).toBe(spec);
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
          fields: {
            kind: "parsed",
            parse: (value: string) => value.split(","),
            brief: "Fields",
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
      "fields",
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

describe("csv follows the rows' own keys", () => {
  const csv = (rows: unknown[], overrides = {}) => {
    const { spec } = makeSpec(
      { rows: rows as Item[], total: rows.length },
      overrides,
    );
    return run(spec, { format: "csv" });
  };

  test("keeps keys the columns do not declare, in the row's order", async () => {
    const out = await csv([{ id: "1", extra: "e", name: "n" }]);
    expect(out.stdout).toBe("id,extra,name\n1,e,n\n");
  });

  test("leaves out declared columns the row does not have", async () => {
    const out = await csv([{ id: "1" }]);
    expect(out.stdout).toBe("id\n1\n");
  });

  test("the first row decides the header", async () => {
    const out = await csv([{ id: "1" }, { id: "2", name: "late" }]);
    expect(out.stdout).toBe("id\n1\n2\n");
  });

  test("drops the key of a column with csv switched off", async () => {
    const out = await csv([{ id: "1", name: "n" }], {
      columns: [
        { key: "id", header: "ID", value: (r: Item) => r.id },
        {
          key: "name",
          header: "NAME",
          value: (r: Item) => r.name,
          in: { csv: false },
        },
      ],
    });
    expect(out.stdout).toBe("id\n1\n");
  });

  test("keeps the whole header when a declared key contains a newline", async () => {
    const { spec } = makeSpec(
      { rows: [], total: 0 },
      {
        columns: [
          { key: "a\nb", header: "AB", value: (r: Item) => r.id },
          { key: "c", header: "C", value: (r: Item) => r.id },
        ],
      },
    );
    expect((await run(spec, { format: "csv" })).stdout).toBe('"a\nb",c\n');
  });

  test("a single declared column still gives header and one LF", async () => {
    const { spec } = makeSpec(
      { rows: [], total: 0 },
      { columns: [{ key: "id", header: "ID", value: (r: Item) => r.id }] },
    );
    expect((await run(spec, { format: "csv" })).stdout).toBe("id\n");
  });
});

describe("--limit at the Stricli boundary", () => {
  async function parse(
    args: string[],
    overrides: Partial<ListCommandSpec<Item, Flags>> = {},
  ) {
    const { spec, fetchPage } = makeSpec({ rows: [], total: 0 }, overrides);
    const ctx = createMockContext();
    const app = buildApplication(defineListCommand(spec), { name: "t" });
    await runApp(app, args, ctx.context);
    return {
      limits: fetchPage.mock.calls.map((call) => call[0].limit),
      stderr: ctx.stderr.join(""),
      exitCode: ctx.getExitCode(),
    };
  }

  test("rejects a fraction by default, as well as the bounds", async () => {
    for (const bad of ["1.5", "0", "11", "abc", ""]) {
      const out = await parse(["--limit", bad]);
      expect(out.limits).toEqual([]);
      expect(out.exitCode).not.toBe(0);
      expect(out.stderr).toContain("Limit must be between 1 and 10");
    }
  });

  test("allowFractionalLimit keeps a range-only check", async () => {
    const overrides = { allowFractionalLimit: true };
    expect((await parse(["--limit", "1.5"], overrides)).limits).toEqual([1.5]);
    expect((await parse(["--limit", "10"], overrides)).limits).toEqual([10]);
    for (const bad of ["0", "0.5", "10.5", "abc", ""]) {
      const out = await parse(["--limit", bad], overrides);
      expect(out.limits).toEqual([]);
      expect(out.stderr).toContain("Limit must be between 1 and 10");
    }
  });

  test("the default applies when --limit is omitted", async () => {
    expect((await parse([])).limits).toEqual([2]);
    expect((await parse(["-l", "5"])).limits).toEqual([5]);
  });
});

describe("a spec with only the documented fields", () => {
  // Two type parameters, no `noun`, flags that do not mention the kit's own.
  interface Own {
    userDefined?: boolean;
  }
  const spec: ListCommandSpec<Item, Own> = {
    docs: { brief: "List things" },
    columns: [{ key: "id", header: "ID", value: (r) => r.id }],
    flags: {
      userDefined: { kind: "boolean", brief: "Remote only", optional: true },
    },
    exampleRow: ITEMS[0]!,
    paginate: (flags) => (flags.userDefined ? "offset" : "none"),
    defaultLimit: 25,
    fetchPage: () => Promise.resolve({ rows: ITEMS, total: 2 }),
  };

  test("compiles and defines a command", () => {
    expect(isListKitCommand(defineListCommand(spec))).toBe(true);
  });

  test("an omitted --limit has no flag default, so it stays distinguishable", async () => {
    const seen: { limit: number; flagLimit: number | undefined }[] = [];
    const probe: ListCommandSpec<Item, Own> = {
      ...spec,
      fetchPage: (query, flags) => {
        seen.push({ limit: query.limit, flagLimit: flags.limit });
        return Promise.resolve({ rows: [], total: 0 });
      },
    };
    const params = defineListCommand(probe).parameters as unknown as {
      flags: { limit: { default?: string } };
    };
    expect(params.flags.limit.default).toBeUndefined();

    const app = buildApplication(defineListCommand(probe), { name: "t" });
    await runApp(app, [], createMockContext().context);
    await runApp(
      app,
      ["--limit", "7", "--userDefined"],
      createMockContext().context,
    );
    expect(seen).toEqual([
      { limit: 25, flagLimit: undefined },
      { limit: 7, flagLimit: 7 },
    ]);
  });

  test("a mode that does not paginate gets no hint and rejects --offset", async () => {
    const ctx = createMockContext();
    await createListRunner(spec).call(ctx.context, { limit: 1 });
    expect(ctx.stdout.join("")).not.toContain("More results");
    const bad = createMockContext();
    await createListRunner(spec).call(bad.context, { offset: 1 });
    expect(bad.getExitCode()).toBe(1);
  });
});

describe("status line", () => {
  test("is not printed when setup fails before the request", async () => {
    const { spec } = makeSpec({ rows: [] });
    spec.fetchPage = () => Promise.reject(new Error("no config"));
    const out = await run(spec);
    expect(out.stdout).toBe("");
    expect(out.stderr).toBe("✗ Error: no config\n");
  });

  test("comes before the request when the command announces it", async () => {
    const order: string[] = [];
    const { spec } = makeSpec({ rows: [] });
    const ctx = createMockContext();
    spec.fetchPage = (query) => {
      order.push(`before:${ctx.stdout.join("")}`);
      query.announce();
      query.announce();
      order.push(`after:${ctx.stdout.join("")}`);
      return Promise.resolve({ rows: [], total: 0 });
    };
    await createListRunner(spec).call(ctx.context, { limit: 2 });
    expect(order[0]).toBe("before:");
    expect(order[1]).toBe("after:Fetching items...\n");
    expect(ctx.stdout.join("").match(/Fetching/g)).toHaveLength(1);
  });

  test("is still printed once when the command never announces it", async () => {
    const { spec } = makeSpec({ rows: [], total: 0 });
    expect((await run(spec)).stdout.match(/Fetching items/g)).toHaveLength(1);
  });
});

describe("table hint compatibility", () => {
  test("tableNextOffset replaces the inferred hint in the table only", async () => {
    const page = { rows: ITEMS, total: 9, tableNextOffset: null };
    const { spec } = makeSpec(page);
    expect((await run(spec)).stdout).not.toContain("More results");
    expect((await run(spec, { json: true })).stderr).toContain(`${MORE} 2 `);
    const forced = makeSpec({ rows: [ITEMS[0]!], tableNextOffset: 5 }).spec;
    expect((await run(forced)).stdout).toContain(`${MORE} 5 `);
    expect((await run(forced, { json: true })).stderr).toBe("");
  });

  test("a total the command passes on is shown as is, even when it is -1", async () => {
    const { spec } = makeSpec({ rows: ITEMS, total: -1 });
    const out = await run(spec);
    expect(out.stdout).toContain("Found 2 item(s) (-1 total):");
    // -1 is still an unknown total for hints: a full page hints.
    expect(out.stdout).toContain(`${MORE} 2 `);
  });

  test("an inferred hint always advances the offset", async () => {
    const { spec } = makeSpec({ rows: [ITEMS[0]!], total: 9 });
    const out = await run(spec, { offset: 2, limit: 10, json: true });
    expect(out.stderr).toBe(`${MORE} 3 to see the next page.\n`);
  });
});
