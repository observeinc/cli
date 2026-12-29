import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import {
  mkdirSync,
  mkdtempSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import {
  attachCoverage,
  baseCoverageIndex,
  classify,
  COVERAGE_INDEX_PATH,
  coverageIndexSource,
  coverageOf,
  detect,
  errorReason,
  dumpFailureLog,
  dumpFailureMarkdown,
  isDumpFailure,
  loadCoverageIndex,
  MARKER,
  NO_EVALS,
  RELEASED_ONLY,
  markdown,
  type Surface,
} from "./surface-detect";
import type { Dump, DumpedSurface } from "./surface-dump";

const byName = (s: Surface[]) => Object.fromEntries(s.map((x) => [x.name, x]));

const cmd = (
  file: string,
  brief: string,
  closure: string[] = [],
): DumpedSurface => ({ kind: "command", file, closure, contract: { brief } });
const group = (file: string, brief: string): DumpedSurface => ({
  kind: "group",
  file,
  closure: [],
  contract: { brief },
});

const BASE: Dump = {
  "(root)": group("src/app.ts", "Observe CLI"),
  apm: group("src/commands/apm/index.ts", "APM"),
  "apm services": cmd("src/commands/apm/services.ts", "List services", [
    "src/commands/apm/apm-utils.ts",
    "src/lib/time-window.ts",
  ]),
  query: cmd("src/commands/query.ts", "Run a query", [
    "src/lib/time-window.ts",
  ]),
};

const withSurface = (name: string, s: DumpedSurface | undefined): Dump => {
  const next = { ...BASE };
  if (s) next[name] = s;
  else Reflect.deleteProperty(next, name);
  return next;
};

describe("classify", () => {
  test("nothing changed", () => {
    expect(classify(BASE, BASE, [])).toEqual([]);
  });

  test("copies aliasOf from the dump", () => {
    const before: Dump = {
      ...BASE,
      "tag list": cmd("src/commands/tag/list.ts", "List tags"),
      "tag-key list": {
        ...cmd("src/commands/tag/list.ts", "List tags"),
        aliasOf: "tag list",
      },
    };
    const got = byName(classify(before, before, ["src/commands/tag/list.ts"]));
    expect(got["tag list"]?.aliasOf).toBeUndefined();
    expect(got["tag-key list"]?.aliasOf).toBe("tag list");
  });

  test("a contract change is contract", () => {
    const after = withSurface(
      "query",
      cmd("src/commands/query.ts", "Run an OPAL query", [
        "src/lib/time-window.ts",
      ]),
    );
    expect(classify(BASE, after, ["src/commands/query.ts"])).toEqual([
      {
        kind: "cli",
        node: "command",
        name: "query",
        change: "modified",
        tags: ["contract"],
        files: ["src/commands/query.ts"],
      },
    ]);
  });

  test("own file or a src/commands helper is impl", () => {
    const got = byName(
      classify(BASE, BASE, [
        "src/commands/query.ts",
        "src/commands/apm/apm-utils.ts",
      ]),
    );
    expect(got.query?.tags).toEqual(["impl"]);
    expect(got["apm services"]?.tags).toEqual(["impl"]);
    expect(got["apm services"]?.files).toEqual([
      "src/commands/apm/apm-utils.ts",
    ]);
  });

  test("a shared lib file is indirect on every command importing it", () => {
    const got = byName(classify(BASE, BASE, ["src/lib/time-window.ts"]));
    expect(Object.keys(got).sort()).toEqual(["apm services", "query"]);
    expect(got.query?.tags).toEqual(["indirect"]);
  });

  test("added and removed commands are contract", () => {
    const after = withSurface("query", undefined);
    after["apm envs"] = cmd("src/commands/apm/envs.ts", "List environments");
    const got = byName(
      classify(BASE, after, [
        "src/app.ts",
        "src/commands/apm/envs.ts",
        "src/commands/apm/index.ts",
        "src/commands/query.ts",
      ]),
    );
    expect(got["apm envs"]?.change).toBe("added");
    expect(got.query?.change).toBe("removed");
    // Route maps that only wire those children in or out add no row.
    expect(got.apm).toBeUndefined();
    expect(got["(root)"]).toBeUndefined();
  });

  test("only a direct child explains a group edit", () => {
    const after = { ...BASE };
    after["apm envs"] = cmd("src/commands/apm/envs.ts", "List environments");
    const got = byName(
      classify(BASE, after, [
        "src/app.ts",
        "src/commands/apm/envs.ts",
        "src/commands/apm/index.ts",
      ]),
    );
    expect(got.apm).toBeUndefined();
    expect(got["(root)"]?.tags).toEqual(["impl"]);
  });

  test("a new group explains its parent's route map edit", () => {
    const after = { ...BASE };
    after.logs = group("src/commands/logs/index.ts", "Logs");
    after["logs list"] = cmd("src/commands/logs/list.ts", "List logs");
    const got = byName(
      classify(BASE, after, [
        "src/app.ts",
        "src/commands/logs/index.ts",
        "src/commands/logs/list.ts",
      ]),
    );
    expect(got["logs list"]?.change).toBe("added");
    expect(got.logs?.change).toBe("added");
    expect(got.logs?.node).toBe("group");
    expect(got["logs list"]?.node).toBe("command");
    expect(got["(root)"]).toBeUndefined();
  });

  test("a group edit with no child change is impl, a docs change contract", () => {
    expect(
      byName(classify(BASE, BASE, ["src/commands/apm/index.ts"])).apm?.tags,
    ).toEqual(["impl"]);
    const after = withSurface(
      "apm",
      group("src/commands/apm/index.ts", "Tracing"),
    );
    expect(
      byName(classify(BASE, after, ["src/commands/apm/index.ts"])).apm?.tags,
    ).toEqual(["contract"]);
  });

  test("src files no command imports form one shared row", () => {
    expect(classify(BASE, BASE, ["src/bin.ts", "README.md"])).toEqual([
      {
        kind: "cli",
        name: "(shared src)",
        change: "modified",
        tags: ["indirect"],
        files: ["src/bin.ts"],
      },
    ]);
  });
});

// End to end: a tiny Stricli app in a temp repo, dumped at two commits.
const STRICLI = path.resolve(import.meta.dir, "../node_modules");

const APP = `import { buildApplication, buildRouteMap } from "@stricli/core";
import { apmRoutes } from "./commands/apm/index.js";
import { queryCommand } from "./commands/query.js";

export const routes = buildRouteMap({
  routes: { apm: apmRoutes, query: queryCommand },
  docs: { brief: "Observe CLI" },
});

export const app = buildApplication(routes, { name: "observe" });
`;

const APM = `import { buildRouteMap } from "@stricli/core";
import { servicesCommand } from "./services.js";

export const apmRoutes = buildRouteMap({
  routes: { services: servicesCommand },
  docs: { brief: "APM" },
});
`;

const TIME_WINDOW = `export const timeWindowFlags = {
  start: { kind: "parsed", parse: String, brief: "Window start", optional: true },
} as const;
`;

const command = (
  ident: string,
  brief: string,
  body = "return;",
) => `import { buildCommand } from "@stricli/core";
import { timeWindowFlags } from "IMPORT";

export const ${ident} = buildCommand({
  func: () => {
    ${body}
  },
  parameters: {
    flags: {
      ...timeWindowFlags,
      limit: { kind: "parsed", parse: Number, brief: "Max rows", optional: true },
    },
  },
  docs: { brief: "${brief}" },
});
`;

const SERVICES = command("servicesCommand", "List services").replace(
  "IMPORT",
  "../../lib/time-window.js",
);
const QUERY = command("queryCommand", "Run a query").replace(
  "IMPORT",
  "../lib/time-window.js",
);

let dir: string;
const git = (...args: string[]) =>
  execFileSync("git", args, { cwd: dir, encoding: "utf-8" }).trim();
const write = (file: string, text: string) => {
  mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
  writeFileSync(path.join(dir, file), text);
};
const commit = () => {
  git("add", "-A");
  git("commit", "-q", "--allow-empty", "-m", "c");
  return git("rev-parse", "HEAD");
};

describe("detect (end to end)", () => {
  beforeEach(() => {
    dir = mkdtempSync(path.join(tmpdir(), "surface-detect-"));
    git("init", "-q", "-b", "main");
    git("config", "user.email", "t@example.com");
    git("config", "user.name", "t");
    symlinkSync(STRICLI, path.join(dir, "node_modules"));
    write(".gitignore", "node_modules\n");
    write("src/app.ts", APP);
    write("src/commands/apm/index.ts", APM);
    write("src/commands/apm/services.ts", SERVICES);
    write("src/commands/query.ts", QUERY);
    write("src/lib/time-window.ts", TIME_WINDOW);
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  test("a shared flag set brief edit is contract on every user", () => {
    const base = commit();
    write(
      "src/lib/time-window.ts",
      TIME_WINDOW.replace("Window start", "Start (ISO 8601)"),
    );
    const got = byName(detect(base, commit(), dir));
    expect(got.query?.tags).toEqual(["contract"]);
    expect(got["apm services"]?.tags).toEqual(["contract"]);
    expect(got["apm services"]?.files).toEqual([
      "src/commands/apm/services.ts",
      "src/lib/time-window.ts",
    ]);
  });

  test("a body edit is impl and a lib helper edit indirect", () => {
    write("src/lib/fmt.ts", "export const fmt = (n: number) => String(n);\n");
    write(
      "src/commands/query.ts",
      `import { fmt } from "../lib/fmt.js";\n${QUERY.replace("return;", "fmt(1);")}`,
    );
    const base = commit();
    write(
      "src/commands/apm/services.ts",
      SERVICES.replace("return;", "return undefined;"),
    );
    write(
      "src/lib/fmt.ts",
      "export const fmt = (n: number) => n.toFixed(0);\n",
    );
    const got = byName(detect(base, commit(), dir));
    expect(got["apm services"]?.tags).toEqual(["impl"]);
    expect(got.query?.tags).toEqual(["indirect"]);
  });

  test("a data file import is followed but not parsed as TypeScript", () => {
    write("src/lib/catalog.yaml", "generatedAt: 2026-10-27T00:00:00.000Z\n");
    write(
      "src/commands/query.ts",
      `import catalog from "../lib/catalog.yaml";\n${QUERY.replace("return;", "void catalog;")}`,
    );
    const base = commit();
    write("src/lib/catalog.yaml", "generatedAt: 2026-10-28T00:00:00.000Z\n");
    const got = byName(detect(base, commit(), dir));
    expect(got.query?.tags).toEqual(["indirect"]);
    expect(got.query?.files).toEqual(["src/lib/catalog.yaml"]);
  });

  test("hiding a route is contract on the hidden command", () => {
    const base = commit();
    write(
      "src/commands/apm/index.ts",
      APM.replace(
        'docs: { brief: "APM" }',
        'docs: { brief: "APM", hideRoute: { services: true } }',
      ),
    );
    const got = byName(detect(base, commit(), dir));
    expect(got["apm services"]?.tags).toEqual(["contract"]);
    expect(got.apm?.tags).toEqual(["impl"]);
  });

  test("an identical move reports only the rewired group", () => {
    const base = commit();
    git("mv", "src/commands/query.ts", "src/commands/run-query.ts");
    write(
      "src/app.ts",
      APP.replace("./commands/query.js", "./commands/run-query.js"),
    );
    expect(detect(base, commit(), dir)).toEqual([
      {
        kind: "cli",
        node: "group",
        name: "(root)",
        change: "modified",
        tags: ["impl"],
        files: ["src/app.ts"],
      },
    ]);
  });

  test("a renamed route is a removed and an added command", () => {
    const base = commit();
    write(
      "src/app.ts",
      APP.replace("query: queryCommand", "run: queryCommand"),
    );
    const got = byName(detect(base, commit(), dir));
    expect(got.query?.change).toBe("removed");
    expect(got.run?.change).toBe("added");
    expect(got["(root)"]).toBeUndefined();
  });

  test("a command importing another command's file sees its changes", () => {
    write(
      "src/commands/apm/services.ts",
      `${SERVICES}\nexport const helper = () => 1;\n`,
    );
    write(
      "src/commands/query.ts",
      `import { helper } from "./apm/services.js";\n${QUERY.replace("return;", "helper();")}`,
    );
    const base = commit();
    write(
      "src/commands/apm/services.ts",
      `${SERVICES}\nexport const helper = () => 2;\n`,
    );
    const got = byName(detect(base, commit(), dir));
    expect(got["apm services"]?.tags).toEqual(["impl"]);
    expect(got.query?.tags).toEqual(["impl"]);
  });

  test("a .graphql edit is attributed through its sibling module", () => {
    write("src/gql/q.graphql", "query Q { a }\n");
    write("src/gql/q.ts", 'export const fetchQ = () => "Q";\n');
    write(
      "src/commands/query.ts",
      `import { fetchQ } from "../gql/q.js";\n${QUERY.replace("return;", "fetchQ();")}`,
    );
    const base = commit();
    write("src/gql/q.graphql", "query Q { a b }\n");
    expect(detect(base, commit(), dir)).toEqual([
      {
        kind: "cli",
        node: "command",
        name: "query",
        change: "modified",
        tags: ["indirect"],
        files: ["src/gql/q.ts"],
      },
    ]);
  });

  test("the base is loaded with its own codegen output", () => {
    // Codegen turns every line of docs.txt into an exported document.
    write(
      "package.json",
      JSON.stringify({ scripts: { codegen: "bun gen.ts" } }),
    );
    write(
      "gen.ts",
      `import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
mkdirSync("src/gql/generated", { recursive: true });
writeFileSync("src/gql/generated/index.ts", readFileSync("docs.txt", "utf-8").trim().split("\\n").map((n) => \`export const \${n} = "\${n}";\`).join("\\n") + "\\n");
`,
    );
    write(".gitignore", "node_modules\nsrc/gql/generated\n");
    write("docs.txt", "ListDoc\nDeleteDoc\n");
    write(
      "src/commands/query.ts",
      `import { DeleteDoc } from "../gql/generated/index.js";\n${QUERY.replace("return;", "void DeleteDoc;")}`,
    );
    const base = commit();
    // The head drops the document and the command that used it.
    write("docs.txt", "ListDoc\n");
    rmSync(path.join(dir, "src/commands/query.ts"));
    write(
      "src/app.ts",
      APP.replace(
        'import { queryCommand } from "./commands/query.js";\n',
        "",
      ).replace("query: queryCommand", ""),
    );
    const head = commit();
    execFileSync("bun", ["gen.ts"], { cwd: dir });
    expect(byName(detect(base, head, dir)).query?.change).toBe("removed");
  });
});

describe("errorReason", () => {
  test("skips the code frame for the error line", () => {
    const stderr = [
      "$ bun codegen:gql && bun codegen:rest",
      '12 |   throw new Error("missing spec");',
      "                ^",
      "error: missing spec",
    ].join("\n");
    expect(errorReason(stderr)).toBe("error: missing spec");
    expect(errorReason("SyntaxError: Export named 'X' not found")).toBe(
      "SyntaxError: Export named 'X' not found",
    );
    expect(errorReason("last line only\n")).toBe("last line only");
  });
});

describe("markdown", () => {
  test("empty when nothing found", () => {
    expect(markdown([])).toBe("");
  });

  test("contract rows first", () => {
    const md = markdown([
      { kind: "cli", name: "a", change: "modified", tags: ["impl"], files: [] },
      {
        kind: "cli",
        name: "b",
        change: "added",
        tags: ["contract"],
        files: [],
      },
    ]);
    const rows = md.split("\n").filter((l) => l.startsWith("| `"));
    expect(rows[0]).toContain("observe b");
    expect(md).toContain("1 with a contract change");
  });

  test("names uncovered and unmapped commands", () => {
    const surfaces: Surface[] = [
      {
        kind: "cli",
        name: "query",
        change: "modified",
        tags: ["contract"],
        files: [],
      },
      {
        kind: "cli",
        name: "brand-new",
        change: "added",
        tags: ["contract"],
        files: [],
      },
      {
        kind: "cli",
        name: "tag-key list",
        change: "modified",
        tags: ["impl"],
        files: [],
      },
      {
        kind: "cli",
        name: "(shared src)",
        change: "modified",
        tags: ["indirect"],
        files: ["src/bin.ts"],
      },
    ];
    attachCoverage(surfaces, {
      cli: {
        "observe query": 1,
        "observe tag-key list": 0,
      },
    });
    const md = markdown(surfaces);
    expect(md).toContain("| Coverage |");
    expect(md).toContain("1 eval(s)");
    expect(md).toContain("**none** (uncovered)");
    expect(md).toContain("**none** (unmapped)");
    expect(md).toContain("**Missing eval coverage:**");
    expect(md).toContain(
      "`observe brand-new`: unknown to the coverage index (unmapped)",
    );
    expect(md).toContain(
      "`observe tag-key list`: no covering stem (uncovered)",
    );
    expect(md).not.toContain("`observe (shared");
  });

  test("does not list an alias mount as missing coverage", () => {
    const surfaces: Surface[] = [
      {
        kind: "cli",
        name: "tag list",
        change: "modified",
        tags: ["impl"],
        files: [],
      },
      {
        kind: "cli",
        name: "tag-key list",
        aliasOf: "tag list",
        change: "modified",
        tags: ["impl"],
        files: [],
      },
    ];
    attachCoverage(surfaces, { cli: { "observe tag list": 1 } });
    const md = markdown(surfaces);
    expect(md).not.toContain("**Missing eval coverage:**");
    expect(md).toContain("`observe tag-key list`");
  });

  test("uses an alias index key when the primary name is absent", () => {
    const surfaces: Surface[] = [
      {
        kind: "cli",
        name: "tag list",
        change: "modified",
        tags: ["impl"],
        files: [],
      },
      {
        kind: "cli",
        name: "tag-key list",
        aliasOf: "tag list",
        change: "modified",
        tags: ["impl"],
        files: [],
      },
    ];
    attachCoverage(surfaces, { cli: { "observe tag-key list": 3 } });
    const md = markdown(surfaces);
    expect(md).not.toContain("**Missing eval coverage:**");
    expect(md).toContain("3 eval(s)");
    expect(md).not.toContain("unmapped");
  });

  test("does not list a removed command as missing coverage", () => {
    const surfaces: Surface[] = [
      {
        kind: "cli",
        name: "gone",
        change: "removed",
        tags: ["contract"],
        files: [],
      },
      {
        kind: "cli",
        name: "brand-new",
        change: "added",
        tags: ["contract"],
        files: [],
      },
    ];
    attachCoverage(surfaces, { cli: { "observe query": 1 } });
    const md = markdown(surfaces);
    const missing = md.slice(md.indexOf("**Missing eval coverage:**"));
    expect(missing).not.toContain("`observe gone`");
    expect(missing).toContain(
      "`observe brand-new`: unknown to the coverage index (unmapped)",
    );
  });

  test("notes when the missing list is truncated", () => {
    const surfaces: Surface[] = Array.from({ length: 22 }, (_, i) => ({
      kind: "cli" as const,
      name: `cmd-${String(i)}`,
      change: "added" as const,
      tags: ["contract"],
      files: [],
    }));
    attachCoverage(surfaces, { cli: {} });
    const md = markdown(surfaces);
    expect(md).toContain("- … 2 more");
  });

  test("says so when the index cannot be read and carries on", () => {
    const md = markdown(
      [
        {
          kind: "cli",
          name: "query",
          change: "modified",
          tags: ["impl"],
          files: [],
        },
      ],
      {
        indexError:
          "eval coverage index unreachable (scripts/eval-coverage.json): ENOENT",
      },
    );
    expect(md).toContain("eval coverage index unreachable");
    expect(md).toContain("Coverage was not checked; the PR is not blocked.");
    expect(md).toContain("`observe query`");
  });
});

describe("markdown eval notes", () => {
  const cmd = (
    name: string,
    tags: string[] = ["contract"],
    change: Surface["change"] = "modified",
  ): Surface => ({ kind: "cli", name, change, tags, files: [] });
  const COVERED = "These commands have eval coverage";
  // The comment is public: no run lines, flags, paths, files, URLs,
  // ticket keys or lookups.
  const FORBIDDEN = [
    /^\s*[\w-]+:\s+\S+ --/m,
    /\s--[a-z]/,
    /\/[\w.-]+\//,
    /\.(json|md)\b/,
    /https?:\/\//,
    /\b[A-Z]{2,}-\d+\b/,
    /\bjq\b/,
    /monorepo/i,
  ];
  const noInternalRefs = (md: string) => {
    for (const re of FORBIDDEN) expect(md).not.toMatch(re);
  };

  test("covered command gets the neutral maintainers note", () => {
    const surfaces = [cmd("query"), cmd("dataset list", ["impl"])];
    attachCoverage(surfaces, {
      cli: { "observe query": 2, "observe dataset list": 3 },
    });
    const md = markdown(surfaces, { indexLoaded: true });
    expect(md).toContain(NO_EVALS);
    expect(md).not.toContain("under the eval gate");
    // Running the evals before release tests the old binary, so never offer that as a check.
    expect(md).not.toMatch(/can run (those|their|the) evals before release/);
    expect(md).not.toContain("Evals were not run");
    expect(md).toContain(
      `${COVERED}: \`observe query\`, \`observe dataset list\`.`,
    );
    expect(md).toContain(RELEASED_ONLY);
    expect(md).not.toContain("**Missing eval coverage:**");
    noInternalRefs(md);
  });

  test("uncovered command gets the datapoints line, no covered note", () => {
    const surfaces = [
      cmd("tag-key list", ["impl"]),
      cmd("brand-new", ["contract"], "added"),
    ];
    attachCoverage(surfaces, { cli: { "observe tag-key list": 0 } });
    const md = markdown(surfaces, { indexLoaded: true });
    expect(md).toContain(`${NO_EVALS} No covered command`);
    expect(md).toContain(
      "**Missing eval coverage:** add eval datapoints for these commands.",
    );
    expect(md).not.toContain(COVERED);
    noInternalRefs(md);
  });

  test("mixed PR: note for the covered command, datapoints for the rest", () => {
    const surfaces = [cmd("query"), cmd("brand-new", ["contract"], "added")];
    attachCoverage(surfaces, { cli: { "observe query": 1 } });
    const md = markdown(surfaces, { indexLoaded: true });
    expect(md).toContain(`${COVERED}: \`observe query\`.`);
    expect(md).toContain("add eval datapoints");
    expect(md).toContain("- `observe brand-new`:");
    noInternalRefs(md);
  });

  test("draft gets no run text", () => {
    const surfaces = [cmd("query"), cmd("brand-new", ["contract"], "added")];
    attachCoverage(surfaces, { cli: { "observe query": 1 } });
    const md = markdown(surfaces, { indexLoaded: true, draft: true });
    expect(md).toContain(`${NO_EVALS} This PR is a draft`);
    expect(md).not.toContain(COVERED);
    expect(md).not.toContain(RELEASED_ONLY);
    expect(md).toContain("add eval datapoints");
    noInternalRefs(md);
  });

  test("indirect-only change to a covered command gets no covered note", () => {
    const surfaces = [cmd("query", ["indirect"])];
    attachCoverage(surfaces, { cli: { "observe query": 1 } });
    const md = markdown(surfaces, { indexLoaded: true });
    expect(md).toContain("No covered command has a contract or impl change");
    expect(md).not.toContain(COVERED);
  });

  test("loaded index with no coverage rows is not unknown", () => {
    // A removal-only PR: removed commands carry no coverage.
    const surfaces = [cmd("old thing", ["contract"], "removed")];
    attachCoverage(surfaces, { cli: { "observe query": 1 } });
    const md = markdown(surfaces, { indexLoaded: true });
    expect(md).not.toContain("Coverage is unknown");
    expect(md).toContain("No covered command has a contract or impl change");
  });

  test("no coverage index: coverage is unknown", () => {
    const md = markdown([cmd("query")], { indexLoaded: false });
    expect(md).toContain(`${NO_EVALS} Coverage is unknown.`);
    expect(md).not.toContain(COVERED);
    noInternalRefs(md);
  });

  test("unreadable coverage index: coverage is unknown", () => {
    const md = markdown([cmd("query")], {
      indexLoaded: false,
      indexError: "Coverage index is not valid JSON.",
    });
    expect(md).toContain("Coverage is unknown");
    noInternalRefs(md);
  });
});

describe("coverageOf", () => {
  const row = (name: string): Surface => ({
    kind: "cli",
    name,
    change: "modified",
    tags: ["contract"],
    files: [],
  });

  test("exact observe <command> key", () => {
    const index = { cli: { "observe monitor list": 2 } };
    expect(coverageOf(row("monitor list"), index)).toEqual({
      status: "covered",
      evals: 2,
    });
    expect(coverageOf(row("monitor create"), index)?.status).toBe("unmapped");
    expect(
      coverageOf(row("monitor list"), { cli: { "observe monitor list": 0 } })
        ?.status,
    ).toBe("uncovered");
    expect(coverageOf(row("(shared src)"), index)).toBeUndefined();
  });

  test("skips route groups", () => {
    const groupRow: Surface = {
      kind: "cli",
      node: "group",
      name: "logs",
      change: "added",
      tags: ["contract"],
      files: [],
    };
    expect(coverageOf(groupRow, { cli: {} })).toBeUndefined();
  });

  test("skips removed commands", () => {
    const removed: Surface = {
      kind: "cli",
      name: "monitor list",
      change: "removed",
      tags: ["contract"],
      files: [],
    };
    expect(
      coverageOf(removed, { cli: { "observe monitor list": 1 } }),
    ).toBeUndefined();
  });

  test("skips alias mounts of the same route", () => {
    const alias: Surface = {
      kind: "cli",
      name: "tag-key list",
      aliasOf: "tag list",
      change: "modified",
      tags: ["impl"],
      files: [],
    };
    expect(
      coverageOf(alias, { cli: { "observe tag-key list": 0 } }),
    ).toBeUndefined();
  });

  test("falls back to an alias key when the primary is missing", () => {
    expect(
      coverageOf(row("tag list"), { cli: { "observe tag-key list": 2 } }, [
        "tag-key list",
      ]),
    ).toEqual({ status: "covered", evals: 2 });
  });

  test("a zero primary does not hide a positive alias count", () => {
    expect(
      coverageOf(
        row("tag list"),
        { cli: { "observe tag list": 0, "observe tag-key list": 3 } },
        ["tag-key list"],
      ),
    ).toEqual({ status: "covered", evals: 3 });
  });
});

describe("loadCoverageIndex", () => {
  test("reads counts, and counts a stem id list without keeping the ids", () => {
    const file = writeIndex({
      version: 1,
      cli: { "observe query": 3, "observe monitor list": ["acme-1", "300"] },
    });
    const got = loadCoverageIndex(file);
    expect(got.ok).toBe(true);
    if (got.ok) {
      expect(got.index.cli).toEqual({
        "observe query": 3,
        "observe monitor list": 2,
      });
      expect(JSON.stringify(got.index)).not.toContain("acme-1");
    }
  });

  test("missing file is unreachable, not a throw", () => {
    const got = loadCoverageIndex("/no/such/eval-coverage.json");
    expect(got.ok).toBe(false);
    if (!got.ok) expect(got.error).toContain("unreachable");
  });

  test("rejects a missing cli map", () => {
    const file = writeIndex({ version: 1 });
    const got = loadCoverageIndex(file);
    expect(got.ok).toBe(false);
    if (!got.ok) expect(got.error).toContain("no cli map");
  });

  test("rejects an entry that is not a stem count", () => {
    for (const bad of [null, "110", -1, 1.5]) {
      const got = loadCoverageIndex(
        writeIndex({ cli: { "observe query": bad } }),
      );
      expect(got.ok).toBe(false);
      if (!got.ok) expect(got.error).toContain("not a stem count");
    }
  });

  test("invalid JSON is a parse error, not unreachable", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "cov-index-"));
    const file = path.join(dir, "eval-coverage.json");
    writeFileSync(file, "<html>not json</html>");
    const got = loadCoverageIndex(file);
    expect(got.ok).toBe(false);
    if (!got.ok) {
      expect(got.error).toBe(`${file}: not valid JSON`);
      expect(got.error).not.toContain("unreachable");
    }
  });
});

function writeIndex(body: unknown): string {
  const dir = mkdtempSync(path.join(tmpdir(), "cov-index-"));
  const file = path.join(dir, "eval-coverage.json");
  writeFileSync(file, JSON.stringify(body));
  return file;
}

describe("coverageIndexSource", () => {
  test("flag, then COVERAGE_INDEX, else none", () => {
    expect(
      coverageIndexSource(["--coverage-index", "/tmp/i.json"], {
        COVERAGE_INDEX: "env-path",
      }),
    ).toBe("/tmp/i.json");
    expect(coverageIndexSource([], { COVERAGE_INDEX: "env-path" })).toBe(
      "env-path",
    );
    expect(coverageIndexSource([], {})).toBeUndefined();
  });
});

describe("baseCoverageIndex", () => {
  const sh = (dir: string, ...args: string[]) =>
    execFileSync("git", args, { cwd: dir, encoding: "utf-8" }).trim();

  test("reads the base commit's file and ignores the PR's edit", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "cov-base-"));
    sh(dir, "init", "-q", "-b", "main");
    sh(dir, "config", "user.email", "t@example.com");
    sh(dir, "config", "user.name", "t");
    mkdirSync(path.join(dir, "scripts"));
    const file = path.join(dir, COVERAGE_INDEX_PATH);
    writeFileSync(file, JSON.stringify({ cli: { "observe query": 0 } }));
    sh(dir, "add", ".");
    sh(dir, "commit", "-q", "-m", "base");
    const base = sh(dir, "rev-parse", "HEAD");
    writeFileSync(file, JSON.stringify({ cli: { "observe query": 5 } }));
    sh(dir, "commit", "-q", "-am", "pr marks itself covered");

    const got = baseCoverageIndex(base, dir);
    expect(got?.ok).toBe(true);
    if (got?.ok) expect(got.index.cli).toEqual({ "observe query": 0 });
  });

  test("no file at the base is no index, not an error", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "cov-base-"));
    sh(dir, "init", "-q", "-b", "main");
    sh(dir, "config", "user.email", "t@example.com");
    sh(dir, "config", "user.name", "t");
    writeFileSync(path.join(dir, "README"), "x");
    sh(dir, "add", ".");
    sh(dir, "commit", "-q", "-m", "base");
    expect(baseCoverageIndex("HEAD", dir)).toBeUndefined();
  });
});

describe("dump failure", () => {
  test("only run() dump errors are treated as advisory", () => {
    expect(
      isDumpFailure(
        new Error("cannot load the command tree at HEAD^1: SyntaxError"),
      ),
    ).toBe(true);
    expect(isDumpFailure(new Error("Command failed: git worktree add"))).toBe(
      false,
    );
    expect(isDumpFailure(new TypeError("classify blew up"))).toBe(false);
  });

  test("the public comment uses MARKER and does not include the dump reason", () => {
    const md = dumpFailureMarkdown();
    expect(md.startsWith(MARKER)).toBe(true);
    expect(md).toContain("Could not dump a command tree; see the run log.");
    expect(md).not.toContain("cannot load the command tree");
    expect(md).not.toContain("observeinc.com");
  });

  test("the job log includes captured child stderr from the cause", () => {
    const err = new Error(
      "cannot load the command tree at HEAD^1: unknown error",
      {
        cause: {
          stderr: "error TS2304: Cannot find name 'MonitorV2RuleKind'.\n",
          status: 1,
        },
      },
    );
    const log = dumpFailureLog(err);
    expect(log).toContain("cannot load the command tree at HEAD^1");
    expect(log).toContain("Cannot find name 'MonitorV2RuleKind'");
  });

  test("the job log still names an empty-stderr kill", () => {
    const err = new Error(
      "cannot load the command tree at HEAD^1: unknown error",
      {
        cause: { stderr: "", signal: "SIGKILL", status: null },
      },
    );
    expect(dumpFailureLog(err)).toContain("signal SIGKILL");
  });

  test("ENOBUFS is named even when stderr was already captured", () => {
    const err = new Error(
      "cannot load the command tree at HEAD^1: unknown error",
      {
        cause: {
          stderr: "warning: dropping color\n",
          signal: "SIGTERM",
          status: null,
          code: "ENOBUFS",
        },
      },
    );
    const log = dumpFailureLog(err);
    expect(log).toContain("warning: dropping color");
    expect(log).toContain("signal SIGTERM");
    expect(log).toContain("code ENOBUFS");
  });

  test("a kill after stderr still names the signal", () => {
    const err = new Error(
      "cannot load the command tree at HEAD^1: unknown error",
      {
        cause: {
          stderr: "warning: dropping color\n",
          signal: "SIGKILL",
          status: null,
        },
      },
    );
    const log = dumpFailureLog(err);
    expect(log).toContain("warning: dropping color");
    expect(log).toContain("signal SIGKILL");
  });
});
