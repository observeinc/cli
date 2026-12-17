import { run } from "@stricli/core";
import { afterAll, describe, expect, test } from "bun:test";
import {
  cpSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import * as prettier from "prettier";
import { main, parseArgs, plan } from "./new-command";

const REPO = path.resolve(import.meta.dir, "..");
const GENERATED = ["src/gql/generated", "src/rest/generated"];

// Every case works in its own copy of the sources, under the temporary
// directory (`TMPDIR`), so nothing in the checkout changes.
const SCRATCH = mkdtempSync(path.join(tmpdir(), "new-command-"));
let copies = 0;

afterAll(() => {
  rmSync(SCRATCH, { recursive: true, force: true });
});

/** A copy of the sources that can load: generated code and packages are linked. */
function makeCopy(): string {
  const root = path.join(SCRATCH, `copy-${String(copies++)}`);
  mkdirSync(root, { recursive: true });
  cpSync(path.join(REPO, "src"), path.join(root, "src"), {
    recursive: true,
    filter: (source) => {
      const rel = path.relative(REPO, source);
      return !GENERATED.some((dir) => rel === dir || rel.startsWith(`${dir}/`));
    },
  });
  for (const file of ["package.json", "tsconfig.json"]) {
    cpSync(path.join(REPO, file), path.join(root, file));
  }
  for (const link of [...GENERATED, "node_modules"]) {
    symlinkSync(path.join(REPO, link), path.join(root, link));
  }
  return root;
}

/** Every regular file of the copy, by relative path; links are not followed. */
function snapshot(root: string): Map<string, string> {
  const files = new Map<string, string>();
  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      const full = path.join(dir, name);
      const stat = lstatSync(full);
      if (stat.isSymbolicLink()) continue;
      if (stat.isDirectory()) walk(full);
      else files.set(path.relative(root, full), readFileSync(full, "utf8"));
    }
  };
  walk(root);
  return files;
}

function scaffold(root: string, ...argv: string[]) {
  const out: string[] = [];
  const err: string[] = [];
  const code = main(argv, root, {
    out: (line) => out.push(line),
    err: (line) => err.push(line),
  });
  return { code, out, err };
}

function read(root: string, rel: string): string {
  return readFileSync(path.join(root, rel), "utf8");
}

interface Target {
  getAllEntries?: () => readonly {
    name: { original: string };
    target: Target;
  }[];
}

/** Every command path under `map`, with its target. */
function walkRoutes(map: Target): Map<string, Target> {
  const found = new Map<string, Target>();
  const walk = (node: Target, prefix: string[]) => {
    for (const entry of node.getAllEntries?.() ?? []) {
      const route = [...prefix, entry.name.original];
      if (typeof entry.target.getAllEntries === "function") {
        walk(entry.target, route);
      } else {
        found.set(route.join(" "), entry.target);
      }
    }
  };
  walk(map, []);
  return found;
}

interface CopyModules {
  app: Parameters<typeof run>[0];
  routes: Target;
  kit: {
    isListKitCommand: (command: unknown) => boolean;
    getListSpec: (command: unknown) => { experimental?: boolean } | undefined;
  };
}

/** The copy's own modules: the kit's registry is per module instance. */
async function load(root: string): Promise<CopyModules> {
  const appModule = (await import(path.join(root, "src/app.ts"))) as {
    app: CopyModules["app"];
    routes: Target;
  };
  const kit = (await import(
    path.join(root, "src/lib/list-command.ts")
  )) as CopyModules["kit"];
  return { app: appModule.app, routes: appModule.routes, kit };
}

/** Run the copy's app. The copy's own test helpers build the context. */
async function runApp(root: string, argv: string[], env?: string) {
  const { createMockContext } = (await import(
    path.join(root, "src/test-helpers.ts")
  )) as typeof import("../src/test-helpers");
  const { app } = await load(root);
  const previous = process.env.OBSERVE_CLI_EXPERIMENTAL;
  if (env === undefined) delete process.env.OBSERVE_CLI_EXPERIMENTAL;
  else process.env.OBSERVE_CLI_EXPERIMENTAL = env;
  try {
    const ctx = createMockContext();
    await run(app, argv, ctx.context);
    return {
      stdout: ctx.stdout.join(""),
      stderr: ctx.stderr.join(""),
      exitCode: ctx.getExitCode(),
    };
  } finally {
    if (previous === undefined) delete process.env.OBSERVE_CLI_EXPERIMENTAL;
    else process.env.OBSERVE_CLI_EXPERIMENTAL = previous;
  }
}

describe("the temporary copy", () => {
  test("loads its own app and list kit", async () => {
    const root = makeCopy();
    const { routes, kit } = await load(root);
    const found = walkRoutes(routes);
    expect(found.has("dataset list")).toBe(true);
    expect(kit.isListKitCommand(found.get("dataset list"))).toBe(true);
    expect(kit.isListKitCommand(found.get("alert view"))).toBe(false);
  });
});

describe("arguments", () => {
  test("names are lowercase words with dashes", () => {
    for (const bad of ["Demo", "1demo", "de_mo", "de mo", "-demo", ""]) {
      const result = parseArgs([bad, "widget"]);
      expect("error" in result && result.error).toContain("must match");
    }
    expect(parseArgs(["demo", "widget-list"])).toMatchObject({
      resource: "demo",
      command: "widget-list",
      list: false,
      experimental: false,
      dryRun: false,
    });
  });

  test("names that would clash as identifiers or directories are refused", () => {
    for (const bad of ["demo-", "a--b", "a-1", "demo-1x", "a_b", "-"]) {
      for (const argv of [
        [bad, "widget"],
        ["demo", bad],
      ]) {
        const result = parseArgs(argv);
        expect("error" in result && result.error).toContain("must match");
      }
    }
    expect(parseArgs(["a1", "b2"])).toMatchObject({ resource: "a1" });
    expect(parseArgs(["demo-thing", "x-y-z"])).toMatchObject({
      resource: "demo-thing",
    });
  });

  test("index is reserved as a resource and as a command", () => {
    for (const argv of [
      ["zzz", "index"],
      ["index", "widget"],
      ["alert", "index"],
    ]) {
      const result = parseArgs(argv);
      expect("error" in result && result.error).toContain("reserved");
    }
  });

  test("flags and the number of names are checked", () => {
    expect(parseArgs(["demo"])).toHaveProperty("error");
    expect(parseArgs(["demo", "a", "b"])).toHaveProperty("error");
    expect(parseArgs(["demo", "a", "--nope"])).toHaveProperty("error");
    expect(
      parseArgs(["demo", "a", "--list", "--experimental", "--dry-run"]),
    ).toMatchObject({ list: true, experimental: true, dryRun: true });
  });

  test("a bad name refuses without writing", () => {
    const root = makeCopy();
    const before = snapshot(root);
    const out = scaffold(root, "Demo", "widget");
    expect(out.code).toBe(1);
    expect(out.err).toHaveLength(1);
    expect(snapshot(root)).toEqual(before);
  });
});

describe("an existing resource", () => {
  test("adds the file, its test, the import and the last route", async () => {
    const root = makeCopy();
    const index = read(root, "src/commands/alert/index.ts");
    const out = scaffold(root, "alert", "export");
    expect(out.code).toBe(0);
    expect(out.err).toEqual([]);

    const after = read(root, "src/commands/alert/index.ts");
    const lines = after.split("\n");
    const importAt = lines.indexOf('import { exportCommand } from "./export";');
    expect(importAt).toBe(
      index.split("\n").lastIndexOf('import { viewCommand } from "./view";') +
        1,
    );
    const route = lines.indexOf("    export: exportCommand,");
    expect(lines[route - 1]).toBe("    view: viewCommand,");
    expect(lines[route + 1]).toBe("  },");
    expect(after.replace(/.*exportCommand.*\n/g, "")).toBe(index);

    const { routes } = await load(root);
    const found = walkRoutes(routes);
    expect(found.has("alert export")).toBe(true);
    expect([...found.keys()].filter((k) => k.startsWith("alert"))).toEqual([
      "alert list",
      "alert view",
      "alert export",
    ]);
  });

  test("app.ts is not touched, and the placeholder runs", async () => {
    const root = makeCopy();
    const app = read(root, "src/app.ts");
    scaffold(root, "alert", "export");
    expect(read(root, "src/app.ts")).toBe(app);

    const result = await runApp(root, ["alert", "export"]);
    expect(result.stderr).toBe(
      "✗ observe alert export is not implemented yet\n",
    );
    expect(result.stdout).toBe("");
    expect(result.exitCode).toBe(1);
  });

  test("a dashed command is quoted as a route key", async () => {
    const root = makeCopy();
    expect(scaffold(root, "alert", "list-all").code).toBe(0);
    const index = read(root, "src/commands/alert/index.ts");
    expect(index).toContain('import { listAllCommand } from "./list-all";');
    expect(index).toContain('    "list-all": listAllCommand,\n  },');
    const { routes } = await load(root);
    expect(walkRoutes(routes).has("alert list-all")).toBe(true);
  });

  test("a second run refuses and changes nothing", () => {
    const root = makeCopy();
    expect(scaffold(root, "alert", "export").code).toBe(0);
    const before = snapshot(root);
    const again = scaffold(root, "alert", "export");
    expect(again.code).toBe(1);
    expect(again.err).toHaveLength(1);
    expect(again.err[0]).toContain("already exists");
    expect(snapshot(root)).toEqual(before);
  });
});

describe("a new resource", () => {
  test("creates the index and registers the route before cli", async () => {
    const root = makeCopy();
    const app = read(root, "src/app.ts");
    const out = scaffold(root, "demo", "widget");
    expect(out.code).toBe(0);

    const index = read(root, "src/commands/demo/index.ts");
    expect(index).toContain("export const demoRoutes = defineRoutes({");
    expect(index).toContain("    widget: widgetCommand,");

    const after = read(root, "src/app.ts");
    const lines = after.split("\n");
    const route = lines.indexOf("    demo: demoRoutes,");
    expect(lines[route + 1]).toBe("    cli: cliRoutes,");
    const importLine = 'import { demoRoutes } from "./commands/demo/index.js";';
    expect(lines.indexOf(importLine)).toBe(
      app
        .split("\n")
        .lastIndexOf(
          'import { defineRoutes } from "./lib/stricli-wrappers.js";',
        ) + 1,
    );
    expect(
      after.replace(importLine + "\n", "").replace(/.*demoRoutes,\n/, ""),
    ).toBe(app);

    const { routes } = await load(root);
    const names = [...walkRoutes(routes).keys()];
    expect(names).toContain("demo widget");
    // `cli` stays the last top-level route.
    const top = (routes.getAllEntries?.() ?? []).map((e) => e.name.original);
    expect(top.at(-1)).toBe("cli");
    expect(top.at(-2)).toBe("demo");
  });

  test("a dashed resource is quoted and camel-cased", async () => {
    const root = makeCopy();
    expect(scaffold(root, "demo-things", "widget").code).toBe(0);
    const after = read(root, "src/app.ts");
    expect(after).toContain(
      'import { demoThingsRoutes } from "./commands/demo-things/index.js";',
    );
    expect(after).toContain(
      '    "demo-things": demoThingsRoutes,\n    cli: cliRoutes,',
    );
    const { routes } = await load(root);
    expect(walkRoutes(routes).has("demo-things widget")).toBe(true);
  });

  test("a second command goes into the new index", () => {
    const root = makeCopy();
    scaffold(root, "demo", "widget");
    expect(scaffold(root, "demo", "gadget").code).toBe(0);
    const index = read(root, "src/commands/demo/index.ts");
    expect(index).toContain(
      "    widget: widgetCommand,\n    gadget: gadgetCommand,\n  },",
    );
    expect(read(root, "src/app.ts").match(/demoRoutes/g)).toHaveLength(2);
  });
});

describe("--list", () => {
  test("generates a list kit command", async () => {
    const root = makeCopy();
    expect(scaffold(root, "demo", "list", "--list").code).toBe(0);
    const { routes, kit } = await load(root);
    const command = walkRoutes(routes).get("demo list");
    expect(kit.isListKitCommand(command)).toBe(true);
    const spec = kit.getListSpec(command) as unknown as {
      noun: string;
      paginate: string;
      defaultLimit: number;
      maxLimit: number;
      sort: { keys: string[]; uniqueKey: string };
      columns: { key: string }[];
      exampleRow: unknown;
      experimental?: boolean;
    };
    expect(spec.noun).toBe("demo");
    expect(spec.paginate).toBe("offset");
    expect(spec.defaultLimit).toBe(100);
    expect(spec.maxLimit).toBe(1000);
    expect(spec.sort).toEqual({ keys: ["id", "name"], uniqueKey: "id" });
    expect(spec.columns.map((c) => c.key)).toEqual(["id", "name"]);
    expect(spec.exampleRow).toEqual({ id: "1", name: "example" });
    expect(spec.experimental).toBeUndefined();

    const source = read(root, "src/commands/demo/list.ts");
    expect(source).toContain("listDemo");
    expect(source).toContain('throw new Error("not implemented")');
    const test = read(root, "src/commands/demo/list.test.ts");
    expect(test).toContain("createListRunner(spec)");
    expect(test).toContain(
      '\'[\\n  {\\n    "id": "1",\\n    "name": "example"\\n  }\\n]\\n\'',
    );
  });

  test("works in an existing resource", async () => {
    const root = makeCopy();
    expect(scaffold(root, "alert", "search", "--list").code).toBe(0);
    const { routes, kit } = await load(root);
    expect(kit.isListKitCommand(walkRoutes(routes).get("alert search"))).toBe(
      true,
    );
  });
});

describe("--list outside a command named list", () => {
  /** Run the copy's own route gate; the copy has the scaffolded files. */
  function gate(root: string) {
    const result = Bun.spawnSync(
      [process.execPath, "test", "src/commands/list-commands.test.ts"],
      {
        cwd: root,
        env: { ...process.env, TMPDIR: SCRATCH },
        stdout: "pipe",
        stderr: "pipe",
      },
    );
    return {
      code: result.exitCode,
      text: `${result.stdout.toString()}${result.stderr.toString()}`,
    };
  }

  test("the gate flags it until a FIXTURES entry exists", () => {
    const root = makeCopy();
    expect(scaffold(root, "alert", "widget", "--list").code).toBe(0);
    const { code, text } = gate(root);
    expect(code).not.toBe(0);
    expect(text).toContain("alert widget has no entry in FIXTURES");
  });

  test("the gate accepts the entry the next steps ask for", () => {
    const root = makeCopy();
    expect(scaffold(root, "alert", "widget", "--list").code).toBe(0);
    const file = path.join(root, "src/commands/list-commands.test.ts");
    const source = readFileSync(file, "utf8");
    const entry = `  "alert widget": {
    json: '[\\n  {\\n    "id": "1",\\n    "name": "example"\\n  }\\n]\\n',
    csv: "id,name\\n1,example\\n",
    emptyCsv: "id,name\\n",
  },
`;
    const anchor = "const FIXTURES: Record<string, Fixture> = {\n";
    expect(source).toContain(anchor);
    const limits = "const LIMITS: Record<\n";
    expect(source).toContain(limits);
    const limit =
      '  "alert widget": { max: 1000, default: 100, fractional: false },\n';
    const withFixture = source.replace(anchor, `${anchor}${entry}`);
    const withLimit = withFixture.replace(
      /(const LIMITS: Record<\n[\s\S]*?> = \{\n)/,
      `$1${limit}`,
    );
    writeFileSync(file, withLimit);
    const { code, text } = gate(root);
    expect(text).not.toContain("has no entry in FIXTURES");
    if (code !== 0) throw new Error(text);
    expect(code).toBe(0);
  });
});

describe("generated files are formatted", () => {
  async function formatted(
    root: string,
    ops: { path: string; contents: string }[],
  ) {
    const dirty: string[] = [];
    for (const op of ops) {
      const file = path.join(REPO, op.path);
      const config = (await prettier.resolveConfig(file)) ?? {};
      if (!(await prettier.check(op.contents, { ...config, filepath: file }))) {
        dirty.push(op.path);
      }
    }
    return dirty;
  }

  test("a list command, its test, the index and the edited app.ts", async () => {
    const root = makeCopy();
    const result = plan(root, {
      resource: "demo-thing",
      command: "list",
      list: true,
      experimental: true,
      dryRun: true,
    });
    if (!result.ok) throw new Error(result.error);
    expect(await formatted(root, result.ops)).toEqual([]);
  });

  test("a list command with a long name in an existing resource", async () => {
    const root = makeCopy();
    const result = plan(root, {
      resource: "alert",
      command: "widget-inventory-snapshot",
      list: true,
      experimental: false,
      dryRun: true,
    });
    if (!result.ok) throw new Error(result.error);
    expect(await formatted(root, result.ops)).toEqual([]);
  });

  test("a plain command and its test", async () => {
    const root = makeCopy();
    const result = plan(root, {
      resource: "demo",
      command: "widget",
      list: false,
      experimental: true,
      dryRun: true,
    });
    if (!result.ok) throw new Error(result.error);
    expect(await formatted(root, result.ops)).toEqual([]);
  });
});

describe("--experimental", () => {
  test("a list command is marked experimental", async () => {
    const root = makeCopy();
    expect(
      scaffold(root, "demo", "list", "--list", "--experimental").code,
    ).toBe(0);
    const { routes, kit } = await load(root);
    const command = walkRoutes(routes).get("demo list");
    expect(kit.getListSpec(command)?.experimental).toBe(true);
  });

  test("a plain command is refused without the opt-in, and runs with it", async () => {
    const root = makeCopy();
    expect(scaffold(root, "demo", "widget", "--experimental").code).toBe(0);

    const refused = await runApp(root, ["demo", "widget"]);
    expect(refused.stderr).toContain("OBSERVE_CLI_EXPERIMENTAL");
    expect(refused.stderr).not.toContain("not implemented yet");
    expect(refused.exitCode).toBe(1);

    const allowed = await runApp(root, ["demo", "widget"], "1");
    expect(allowed.stderr).toBe(
      "✗ observe demo widget is not implemented yet\n",
    );
    expect(allowed.exitCode).toBe(1);
  });

  test("without it the command is not experimental", () => {
    const root = makeCopy();
    scaffold(root, "demo", "widget");
    expect(read(root, "src/commands/demo/widget.ts")).not.toContain(
      "experimental",
    );
  });
});

describe("--dry-run", () => {
  test("prints the plan, writes nothing and exits 0", () => {
    const root = makeCopy();
    const before = snapshot(root);
    const out = scaffold(root, "demo", "list", "--list", "--dry-run");
    expect(out.code).toBe(0);
    expect(out.err).toEqual([]);
    const text = out.out.join("\n");
    expect(text).toContain("create src/commands/demo/list.ts");
    expect(text).toContain("create src/commands/demo/list.test.ts");
    expect(text).toContain("create src/commands/demo/index.ts");
    expect(text).toContain("edit src/app.ts");
    expect(snapshot(root)).toEqual(before);
  });
});

describe("next steps", () => {
  test("a list command names the fixture, the README row and the AGENTS.md line", () => {
    const root = makeCopy();
    const text = scaffold(root, "demo", "list", "--list").out.join("\n");
    expect(text).toContain("Next steps:");
    expect(text).toContain('"demo list" entry to FIXTURES, and one to LIMITS');
    expect(text).toContain("README row for `observe demo list`");
    expect(text).toContain("tree in AGENTS.md");
  });

  test("a plain command has no fixture step", () => {
    const root = makeCopy();
    const text = scaffold(root, "demo", "widget").out.join("\n");
    expect(text).not.toContain("FIXTURES");
    expect(text).toContain("README row for `observe demo widget`");
  });
});

describe("refusals leave the tree byte-identical", () => {
  function refuses(root: string, argv: string[], reason: RegExp) {
    const before = snapshot(root);
    const out = scaffold(root, ...argv);
    expect(out.code).toBe(1);
    expect(out.out).toEqual([]);
    expect(out.err).toHaveLength(1);
    expect(out.err[0]).toMatch(reason);
    expect(snapshot(root)).toEqual(before);
  }

  test("a command named index is refused for a new resource", () => {
    refuses(makeCopy(), ["zzz", "index"], /"index" is reserved/);
  });

  test("a command named index is refused in an existing resource", () => {
    refuses(makeCopy(), ["alert", "index"], /"index" is reserved/);
  });

  test("a resource named index is refused", () => {
    refuses(makeCopy(), ["index", "widget"], /"index" is reserved/);
  });

  test("a trailing or doubled dash is refused", () => {
    refuses(makeCopy(), ["demo-", "widget"], /must match/);
    refuses(makeCopy(), ["demo", "a--b"], /must match/);
  });

  test("a plan with two writes to one path is refused, whatever the names", () => {
    const root = makeCopy();
    const before = snapshot(root);
    const result = plan(root, {
      resource: "zzz",
      command: "index",
      list: false,
      experimental: false,
      dryRun: false,
    });
    expect(result.ok).toBe(false);
    expect(!result.ok && result.error).toMatch(/src\/commands\/zzz\/index\.ts/);
    expect(snapshot(root)).toEqual(before);
  });

  test("the target file exists", () => {
    refuses(makeCopy(), ["alert", "list"], /alert\/list\.ts already exists/);
  });

  test("the target test file exists", () => {
    const root = makeCopy();
    writeFileSync(path.join(root, "src/commands/alert/export.test.ts"), "");
    refuses(root, ["alert", "export"], /export\.test\.ts already exists/);
  });

  test("the route key exists in the index, though its file is gone", () => {
    const root = makeCopy();
    scaffold(root, "alert", "export");
    rmSync(path.join(root, "src/commands/alert/export.ts"));
    rmSync(path.join(root, "src/commands/alert/export.test.ts"));
    refuses(root, ["alert", "export"], /route "export" already exists/);
  });

  test("the resource directory has no index.ts", () => {
    const root = makeCopy();
    mkdirSync(path.join(root, "src/commands/ghost"));
    refuses(root, ["ghost", "widget"], /no index\.ts/);
  });

  test("the index has two defineRoutes calls", () => {
    const root = makeCopy();
    const file = path.join(root, "src/commands/alert/index.ts");
    writeFileSync(
      file,
      `${readFileSync(file, "utf8")}\nexport const other = defineRoutes({ routes: {}, docs: { brief: "x" } });\n`,
    );
    refuses(root, ["alert", "export"], /supported shape/);
  });

  test("the index spreads or nests inside routes", () => {
    for (const line of ["    ...others,", "    nested: { a: b },"]) {
      const root = makeCopy();
      const file = path.join(root, "src/commands/alert/index.ts");
      writeFileSync(
        file,
        readFileSync(file, "utf8").replace("    list: listCommand,", line),
      );
      refuses(root, ["alert", "export"], /supported shape/);
    }
  });

  test("the index has no routes block, or no import", () => {
    for (const edit of [
      (text: string) => text.replace("  routes: {", "  other: {"),
      (text: string) => text.replace(/^import .*\n/gm, ""),
    ]) {
      const root = makeCopy();
      const file = path.join(root, "src/commands/alert/index.ts");
      writeFileSync(file, edit(readFileSync(file, "utf8")));
      refuses(root, ["alert", "export"], /supported shape/);
    }
  });

  test("the command's identifier is already used in the index", () => {
    const root = makeCopy();
    const file = path.join(root, "src/commands/alert/index.ts");
    writeFileSync(
      file,
      readFileSync(file, "utf8").replace(
        "export const alertRoutes",
        "const exportCommand = 1;\nexport const alertRoutes",
      ),
    );
    refuses(root, ["alert", "export"], /exportCommand is already used/);
  });

  test("a new resource's route key exists in app.ts", () => {
    const root = makeCopy();
    const file = path.join(root, "src/app.ts");
    writeFileSync(
      file,
      readFileSync(file, "utf8").replace(
        "    cli: cliRoutes,",
        "    demo: alertRoutes,\n    cli: cliRoutes,",
      ),
    );
    refuses(
      root,
      ["demo", "widget"],
      /route "demo" already exists in src\/app\.ts/,
    );
  });

  test("a dashed route key exists in app.ts, though its directory is gone", () => {
    const root = makeCopy();
    rmSync(path.join(root, "src/commands/data-connection"), {
      recursive: true,
    });
    refuses(
      root,
      ["data-connection", "widget"],
      /route "data-connection" already exists/,
    );
  });

  test("app.ts lacks the exact cli line", () => {
    const root = makeCopy();
    const file = path.join(root, "src/app.ts");
    writeFileSync(
      file,
      readFileSync(file, "utf8").replace(
        "    cli: cliRoutes,",
        "    cli:  cliRoutes,",
      ),
    );
    refuses(root, ["demo", "widget"], /exactly one line/);
    // Even a command in an existing resource, which leaves app.ts alone.
    refuses(root, ["alert", "export"], /exactly one line/);
  });
});

describe("the command line", () => {
  test("runs from the repository root of the copy", () => {
    const root = makeCopy();
    const result = Bun.spawnSync(
      [
        process.execPath,
        path.join(import.meta.dir, "new-command.ts"),
        "demo",
        "widget",
        "--dry-run",
      ],
      { cwd: root },
    );
    expect(result.exitCode).toBe(0);
    expect(result.stdout.toString()).toContain(
      "create src/commands/demo/widget.ts",
    );
    expect(result.stderr.toString()).toBe("");

    const refused = Bun.spawnSync(
      [
        process.execPath,
        path.join(import.meta.dir, "new-command.ts"),
        "alert",
        "list",
      ],
      { cwd: root },
    );
    expect(refused.exitCode).toBe(1);
    expect(refused.stdout.toString()).toBe("");
    expect(refused.stderr.toString().trim().split("\n")).toHaveLength(1);
  });
});
