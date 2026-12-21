import { buildApplication, run as runApp } from "@stricli/core";
import { describe, expect, mock, test } from "bun:test";
import chalk from "chalk";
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

async function run<Envelope>(
  spec: ListCommandSpec<Item, Flags, object, Envelope>,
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

describe("status hook", () => {
  test("defaults to Fetching <noun>s...", async () => {
    const { spec } = makeSpec({ rows: [], total: 0 });
    const ctx = createMockContext();
    await createListRunner(spec).call(ctx.context, { limit: 2 });
    expect(ctx.stdout[0]).toBe("Fetching items...\n");
  });

  test("a string replaces the default", async () => {
    const { spec } = makeSpec(
      { rows: [], total: 0 },
      { status: "Searching items..." },
    );
    const out = await run(spec);
    expect(out.stdout).toBe("Searching items...\n⚠ No items found.\n");
  });

  test("null prints no status line", async () => {
    const { spec } = makeSpec({ rows: [], total: 0 }, { status: null });
    const out = await run(spec);
    expect(out.stdout).toBe("⚠ No items found.\n");
  });

  test("a function is resolved from the flags", async () => {
    const { spec } = makeSpec(
      { rows: [], total: 0 },
      {
        status: (flags) =>
          flags.fields ? `Picking ${flags.fields.join(",")}...` : null,
      },
    );
    expect((await run(spec, { fields: ["id"] })).stdout).toBe(
      "Picking id...\n⚠ No items found.\n",
    );
    expect((await run(spec)).stdout).toBe("⚠ No items found.\n");
  });

  test("is printed once, when the command announces it", async () => {
    const { spec } = makeSpec(
      { rows: [], total: 0 },
      { status: "Searching..." },
    );
    const ctx = createMockContext();
    const seen: string[] = [];
    spec.fetchPage = (query) => {
      seen.push(ctx.stdout.join(""));
      query.announce();
      query.announce();
      seen.push(ctx.stdout.join(""));
      return Promise.resolve({ rows: [], total: 0 });
    };
    await createListRunner(spec).call(ctx.context, { limit: 2 });
    expect(seen).toEqual(["", "Searching...\n"]);
    expect(ctx.stdout.join("").match(/Searching/g)).toHaveLength(1);
  });

  test("is not printed when setup fails before the request", async () => {
    const { spec } = makeSpec({ rows: [] }, { status: "Searching items..." });
    spec.fetchPage = () => Promise.reject(new Error("no config"));
    const out = await run(spec);
    expect(out.stdout).toBe("");
    expect(out.stderr).toBe("✗ Error: no config\n");
  });

  test("stays out of json and csv", async () => {
    const { spec } = makeSpec(
      { rows: ITEMS, total: 2 },
      { status: "Searching..." },
    );
    expect((await run(spec, { json: true })).stdout).not.toContain("Searching");
    expect((await run(spec, { format: "csv" })).stdout).not.toContain(
      "Searching",
    );
  });

  test("is written unstyled, through the writer's info line", async () => {
    const previous = chalk.level;
    chalk.level = 1;
    try {
      const { spec } = makeSpec(
        { rows: [], total: 0 },
        { status: "Searching..." },
      );
      const ctx = createMockContext();
      await createListRunner(spec).call(ctx.context, { limit: 2 });
      expect(ctx.stdout[0]).toBe("\u001b[2mSearching...\u001b[22m\n");
    } finally {
      chalk.level = previous;
    }
  });
});

interface Searched {
  numSearched: number;
}

function searchedSpec(page: ListPage<Item, Searched>) {
  const spec: ListCommandSpec<Item, Flags, object, Searched> = {
    ...makeSpec({ rows: [] }).spec,
    fetchPage: () => Promise.resolve(page),
    summary: ({ rows, page: p }) => {
      const searched = p.envelope?.numSearched ?? -1;
      return chalk.green(
        searched >= 0
          ? `Found ${rows.length} item(s) (${searched} searched):\n`
          : `Found ${rows.length} item(s):\n`,
      );
    },
    exampleEnvelope: () => ({ numSearched: 5 }),
    json: undefined,
  };
  return spec;
}

async function tableChunks(
  spec: ListCommandSpec<Item, Flags, object, Searched>,
  flags: Partial<Flags> = {},
) {
  const ctx = createMockContext();
  await createListRunner(spec).call(ctx.context, { limit: 2, ...flags });
  return ctx.stdout;
}

describe("summary hook", () => {
  test("its string is what the table count line writes, in plain text", async () => {
    const spec = searchedSpec({
      rows: [ITEMS[0]!],
      envelope: { numSearched: 5 },
    });
    const chunks = await tableChunks(spec);
    expect(chunks[1]).toBe("Found 1 item(s) (5 searched):\n\n");
  });

  test("keeps its styling byte for byte", async () => {
    const previous = chalk.level;
    chalk.level = 1;
    try {
      const spec = searchedSpec({
        rows: [ITEMS[0]!],
        envelope: { numSearched: 5 },
      });
      const chunks = await tableChunks(spec);
      expect(chunks[1]).toBe(
        "\u001b[32mFound 1 item(s) (5 searched):\u001b[39m\n\u001b[32m\u001b[39m\n",
      );
    } finally {
      chalk.level = previous;
    }
  });

  test("the default count line keeps its bytes", async () => {
    const previous = chalk.level;
    chalk.level = 1;
    try {
      const { spec } = makeSpec({ rows: ITEMS, total: 2 });
      const ctx = createMockContext();
      await createListRunner(spec).call(ctx.context, { limit: 2 });
      expect(ctx.stdout[1]).toBe(
        "\u001b[32mFound 2 item(s) (2 total):\u001b[39m\n\u001b[32m\u001b[39m\n",
      );
    } finally {
      chalk.level = previous;
    }
  });

  test("gets the flags", async () => {
    const seen: unknown[] = [];
    const { spec } = makeSpec(
      { rows: ITEMS },
      {
        summary: ({ flags }) => {
          seen.push(flags.fields);
          return "count\n";
        },
      },
    );
    const out = await run(spec, { fields: ["id"] });
    expect(seen).toEqual([["id"]]);
    expect(out.stdout).toContain("count\n\n");
  });

  test("is not used for json, csv or an empty table", async () => {
    const summary = mock(() => "count\n");
    const { spec } = makeSpec({ rows: ITEMS, total: 2 }, { summary });
    await run(spec, { json: true });
    await run(spec, { format: "csv" });
    const empty = makeSpec({ rows: [], total: 0 }, { summary }).spec;
    expect((await run(empty)).stdout).toContain("No items found.");
    expect(summary).not.toHaveBeenCalled();
  });
});

describe("envelope", () => {
  test("reaches the summary", async () => {
    const spec = searchedSpec({ rows: ITEMS, envelope: { numSearched: 40 } });
    expect((await tableChunks(spec))[1]).toBe(
      "Found 2 item(s) (40 searched):\n\n",
    );
    const unknown = searchedSpec({
      rows: ITEMS,
      envelope: { numSearched: -1 },
    });
    expect((await tableChunks(unknown))[1]).toBe("Found 2 item(s):\n\n");
  });

  test("never changes a hint", async () => {
    const cases: { rows: Item[]; total?: number; offset?: number }[] = [
      { rows: ITEMS },
      { rows: [ITEMS[0]!] },
      { rows: ITEMS, total: 9 },
      { rows: ITEMS, total: 2 },
      { rows: [], total: 3, offset: 3 },
      { rows: [], offset: 4 },
    ];
    for (const { offset, ...page } of cases) {
      for (const flags of [{}, { json: true }, { format: "csv" as const }]) {
        const plain = makeSpec(page).spec;
        const withEnvelope = searchedSpec({
          ...page,
          envelope: { numSearched: 1000 },
        });
        const a = await run(plain, { ...flags, offset });
        const b = await run(withEnvelope, { ...flags, offset });
        expect(b.stderr).toBe(a.stderr);
        const hint = (s: string) =>
          s.split("\n").filter((l) => /More results|past the end/.test(l));
        expect(hint(b.stdout)).toEqual(hint(a.stdout));
      }
    }
  });

  test("exampleEnvelope builds one for a set of rows", () => {
    const spec = searchedSpec({ rows: [] });
    expect(spec.exampleEnvelope?.(ITEMS)).toEqual({ numSearched: 5 });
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

describe("defaultFormat", () => {
  test("is table when the spec does not set it", async () => {
    const { spec } = makeSpec({ rows: ITEMS, total: 2 });
    expect((await run(spec)).stdout).toContain("Found 2 item(s)");
  });

  test("a json default prints json with no format flag, like --json", async () => {
    const { spec } = makeSpec(
      { rows: ITEMS, total: 2 },
      { defaultFormat: "json" },
    );
    const plain = await run(spec);
    const json = await run(spec, { json: true });
    expect(plain.stdout).toBe(JSON.stringify(ITEMS, null, 2) + "\n");
    expect(plain).toEqual(json);
  });

  test("a json default mutes status lines and the empty-result warning", async () => {
    const { spec } = makeSpec(
      { rows: [], total: 0 },
      { defaultFormat: "json" },
    );
    const out = await run(spec);
    expect(out.stdout).toBe("[]\n");
    expect(out.stderr).toBe("");
  });

  test("--format table and --format csv override it", async () => {
    const { spec } = makeSpec(
      { rows: ITEMS, total: 2 },
      { defaultFormat: "json" },
    );
    expect((await run(spec, { format: "table" })).stdout).toContain(
      "Found 2 item(s)",
    );
    expect((await run(spec, { format: "csv" })).stdout).toStartWith(
      "id,name,tags,note\n",
    );
  });

  test("--json still wins over --format table", async () => {
    const { spec } = makeSpec(
      { rows: ITEMS, total: 2 },
      { defaultFormat: "json" },
    );
    const out = await run(spec, { json: true, format: "table" });
    expect(out.stdout).toBe(JSON.stringify(ITEMS, null, 2) + "\n");
  });
});

describe("json hook", () => {
  interface Wrapped {
    items: Item[];
    note: string;
  }

  function wrappedSpec(page: ListPage<Item, Wrapped>) {
    const seen: {
      rows: Item[];
      page: ListPage<Item, Wrapped>;
      flags: object;
    }[] = [];
    const spec: ListCommandSpec<Item, Flags, object, Wrapped> = {
      ...makeSpec({ rows: [] }).spec,
      summary: undefined,
      exampleEnvelope: undefined,
      json: (args) => {
        seen.push(args);
        return args.page.envelope;
      },
      fetchPage: () => Promise.resolve(page),
    };
    return { spec, seen };
  }

  test("replaces the projection: the output is the hook's value, indented", async () => {
    const envelope = { items: ITEMS, note: "all of it" };
    const { spec, seen } = wrappedSpec({ rows: ITEMS, total: 2, envelope });
    const out = await run(spec, { json: true, offset: 0 });
    expect(out.stdout).toBe(JSON.stringify(envelope, null, 2) + "\n");
    expect(seen).toHaveLength(1);
    expect(seen[0]?.rows).toBe(ITEMS);
    expect(seen[0]?.page.envelope).toBe(envelope);
    expect(seen[0]?.flags).toMatchObject({ json: true, offset: 0 });
  });

  test("also runs for an empty page, and for --format json", async () => {
    const envelope = { items: [], note: "none" };
    const { spec } = wrappedSpec({ rows: [], total: 0, envelope });
    const expected = JSON.stringify(envelope, null, 2) + "\n";
    expect((await run(spec, { json: true })).stdout).toBe(expected);
    expect((await run(spec, { format: "json" })).stdout).toBe(expected);
  });

  test("does not touch csv or table output", async () => {
    const page = {
      rows: ITEMS,
      total: 2,
      envelope: { items: ITEMS, note: "" },
    };
    const { spec, seen } = wrappedSpec(page);
    const plain = makeSpec({ rows: ITEMS, total: 2 }).spec;
    expect((await run(spec, { format: "csv" })).stdout).toBe(
      (await run(plain, { format: "csv" })).stdout,
    );
    expect((await run(spec)).stdout).toBe((await run(plain)).stdout);
    expect(seen).toHaveLength(0);
  });

  test("hints still follow the rows, on stderr", async () => {
    const envelope = { items: ITEMS, note: "" };
    const { spec } = wrappedSpec({ rows: ITEMS, total: 9, envelope });
    const out = await run(spec, { json: true });
    expect(out.stderr).toBe(`${MORE} 2 to see the next page.\n`);
  });
});

describe("parseLimit", () => {
  const apmLike: Partial<ListCommandSpec<Item, Flags>> = {
    paginate: () => "offset",
    defaultLimit: 100000,
    maxLimit: undefined,
    parseLimit: (value) => {
      const num = Number(value);
      if (!Number.isInteger(num) || num < 1 || num > 50) {
        throw new Error("--limit must be an integer between 1 and 50.");
      }
      return num;
    },
    limitBrief: "Maximum number of items to return (1-50)",
  };

  async function parse(args: string[], overrides = apmLike) {
    const { spec, fetchPage } = makeSpec({ rows: [], total: 0 }, overrides);
    const ctx = createMockContext();
    const app = buildApplication(defineListCommand(spec), { name: "t" });
    await runApp(app, args, ctx.context);
    return {
      queries: fetchPage.mock.calls.map((call) => call[0].limit),
      stderr: ctx.stderr.join(""),
      exitCode: ctx.getExitCode(),
    };
  }

  test("replaces the kit's parser and its message", async () => {
    for (const bad of ["0", "2.5", "51", "abc", ""]) {
      const out = await parse(["--limit", bad]);
      expect(out.queries).toEqual([]);
      expect(out.exitCode).not.toBe(0);
      expect(out.stderr).toContain(
        "--limit must be an integer between 1 and 50.",
      );
      expect(out.stderr).not.toContain("Limit must be");
    }
    expect((await parse(["-l", "7"])).queries).toEqual([7]);
  });

  test("uses limitBrief as given", () => {
    const { spec } = makeSpec({ rows: [] }, apmLike);
    const flags = (
      defineListCommand(spec) as unknown as {
        parameters: { flags: { limit: { brief: string } } };
      }
    ).parameters.flags;
    expect(flags.limit.brief).toBe("Maximum number of items to return (1-50)");
  });

  test("throws at definition time with maxLimit or allowFractionalLimit", () => {
    for (const extra of [{ maxLimit: 10 }, { allowFractionalLimit: true }]) {
      const { spec } = makeSpec({ rows: [] }, { ...apmLike, ...extra });
      expect(() => defineListCommand(spec)).toThrow(/parseLimit/);
    }
  });

  test("throws at definition time without limitBrief", () => {
    const { spec } = makeSpec(
      { rows: [] },
      { ...apmLike, limitBrief: undefined },
    );
    expect(() => defineListCommand(spec)).toThrow(/limitBrief/);
  });
});

describe("a command with no defaultLimit", () => {
  const noLimit: Partial<ListCommandSpec<Item, Flags>> = {
    paginate: "none",
    defaultLimit: undefined,
    maxLimit: undefined,
  };

  function flagsOf(spec: ListCommandSpec<Item, Flags>) {
    const command = defineListCommand(spec) as unknown as {
      parameters: { flags: object; aliases: object };
    };
    return command.parameters;
  }

  test("registers no limit flag, no -l alias and no offset", () => {
    const { spec } = makeSpec({ rows: [] }, noLimit);
    const { flags, aliases } = flagsOf(spec);
    expect(flags).not.toHaveProperty("limit");
    expect(flags).not.toHaveProperty("offset");
    expect(aliases).not.toHaveProperty("l");
    expect(flags).toHaveProperty("format");
    expect(flags).toHaveProperty("json");
  });

  test("keeps a command's own -l alias for another flag", () => {
    const { spec } = makeSpec({ rows: [] }, {
      ...noLimit,
      flags: { label: { kind: "parsed", parse: String, brief: "Label" } },
      aliases: { l: "label" },
    } as unknown as Partial<ListCommandSpec<Item, Flags>>);
    expect(flagsOf(spec).aliases).toHaveProperty("l", "label");
  });

  test("the query carries an infinite limit", async () => {
    const { spec, fetchPage } = makeSpec({ rows: ITEMS }, noLimit);
    const ctx = createMockContext();
    await createListRunner(spec).call(ctx.context, {});
    expect(fetchPage.mock.calls[0]?.[0].limit).toBe(Number.POSITIVE_INFINITY);
  });

  test("a full page prints no hint", async () => {
    const { spec } = makeSpec({ rows: ITEMS, total: 9 }, noLimit);
    const out = await runWithoutLimit(spec);
    expect(out.stdout).not.toContain("More results");
    expect(out.stderr).toBe("");
  });

  test("--limit is an unknown flag at the Stricli boundary", async () => {
    const { spec, fetchPage } = makeSpec({ rows: [] }, noLimit);
    const ctx = createMockContext();
    const app = buildApplication(defineListCommand(spec), { name: "t" });
    for (const args of [
      ["--limit", "2"],
      ["-l", "2"],
    ]) {
      await runApp(app, args, ctx.context);
    }
    expect(fetchPage).not.toHaveBeenCalled();
    expect(ctx.stderr.join("")).toContain("No flag registered for --limit");
  });

  test("throws at definition time with a paginating spec", () => {
    for (const paginate of ["offset", () => "none" as const] as const) {
      const { spec } = makeSpec(
        { rows: [] },
        { paginate, defaultLimit: undefined },
      );
      expect(() => defineListCommand(spec)).toThrow(/defaultLimit/);
    }
  });
});

async function runWithoutLimit(spec: ListCommandSpec<Item, Flags>) {
  const ctx = createMockContext();
  await createListRunner(spec).call(ctx.context, {});
  return { stdout: ctx.stdout.join(""), stderr: ctx.stderr.join("") };
}
