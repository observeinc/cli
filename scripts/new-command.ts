/**
 * Scaffold a new command.
 *
 *   bun run new-command <resource> <command> [--list] [--experimental] [--dry-run]
 *
 * Writes `src/commands/<resource>/<command>.ts` and its test, and registers the
 * route: in the resource's `index.ts`, and for a new resource also in
 * `src/app.ts`. With `--list` the command is a list-kit command
 * (`defineListCommand`); without it, a placeholder that reports it is not
 * implemented yet.
 *
 * The script plans every write in memory and checks the whole plan before it
 * writes anything, so a refusal leaves the tree untouched.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

export interface NewCommandArgs {
  resource: string;
  command: string;
  list: boolean;
  experimental: boolean;
  dryRun: boolean;
}

export interface FileOp {
  /** Path relative to the repository root. */
  path: string;
  kind: "create" | "edit";
  contents: string;
  /** What an edit adds, for the printed plan. */
  added?: string[];
}

export type Plan =
  | { ok: true; ops: FileOp[]; steps: string[] }
  | { ok: false; error: string };

// Lowercase words, each starting with a letter, joined by single dashes. Every
// word becomes a part of an identifier and of a directory or file name, so a
// trailing or doubled dash, or a word that starts with a digit, would make two
// different names clash.
const NAME = /^[a-z][a-z0-9]*(-[a-z][a-z0-9]*)*$/;
// `index` is the resource's route file, so it is not a name for either.
const RESERVED = new Set(["index"]);
const APP_CLI_LINE = "    cli: cliRoutes,";
const ROUTE_ENTRY =
  /^\s*(?:"([a-z0-9-]+)"|([A-Za-z_$][\w$]*)): [A-Za-z_$][\w$]*,$/;

const USAGE =
  "usage: bun run new-command <resource> <command> [--list] [--experimental] [--dry-run]";

export function parseArgs(argv: string[]): NewCommandArgs | { error: string } {
  const flags = new Set<string>();
  const names: string[] = [];
  for (const arg of argv) {
    if (arg.startsWith("--")) {
      if (!["--list", "--experimental", "--dry-run"].includes(arg)) {
        return { error: `unknown flag ${arg}; ${USAGE}` };
      }
      flags.add(arg);
    } else {
      names.push(arg);
    }
  }
  const [resource, command, ...extra] = names;
  if (resource === undefined || command === undefined || extra.length > 0) {
    return { error: USAGE };
  }
  for (const [label, value] of [
    ["resource", resource],
    ["command", command],
  ] as const) {
    if (!NAME.test(value)) {
      return {
        error: `${label} name "${value}" must match ${NAME.source}`,
      };
    }
    if (RESERVED.has(value)) {
      return { error: `${label} name "${value}" is reserved` };
    }
  }
  return {
    resource,
    command,
    list: flags.has("--list"),
    experimental: flags.has("--experimental"),
    dryRun: flags.has("--dry-run"),
  };
}

function pascal(name: string): string {
  return name
    .split("-")
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join("");
}

function camel(name: string): string {
  const p = pascal(name);
  return p.charAt(0).toLowerCase() + p.slice(1);
}

/** An object key: quoted when it is not a plain identifier. */
function keyOf(name: string): string {
  return name.includes("-") ? `"${name}"` : name;
}

function lastImportLine(lines: string[]): number {
  return lines.findLastIndex(
    (line) => /^import\b.*;$/.test(line) || /^\} from .*;$/.test(line),
  );
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

// ---------------------------------------------------------------- templates

function listSource(args: NewCommandArgs): string {
  const { resource, command, experimental } = args;
  const Name = pascal(resource);
  return `import { loadConfig, type Config } from "../../lib/config";
import {
  defineListCommand,
  type ColumnSpec,
  type ListCommandSpec,
  type ListKitFlags,
  type ListPage,
} from "../../lib/list-command";

interface Row {
  id: string;
  name: string;
}

type SortField = "id" | "name";

const SORT_FIELDS: SortField[] = ["id", "name"];

interface Flags extends ListKitFlags {
  sort?: SortField;
}

const COLUMNS: ColumnSpec<Row>[] = [
  { key: "id", header: "ID", value: (row) => row.id },
  { key: "name", header: "NAME", value: (row) => row.name },
];

const DEFAULT_DEPS = {
  loadConfig,
  // Replace with the real request, usually a wrapper in src/rest or src/gql.
  list${Name}: (
    _config: Config,
    _query: { limit: number; offset: number; sort?: string[] },
  ): Promise<Row[]> => {
    throw new Error("not implemented");
  },
};

type Deps = typeof DEFAULT_DEPS;

export type List${Name}Deps = Partial<Deps>;

async function fetchPage(
  query: {
    limit: number;
    offset: number;
    sort?: string[];
    announce: () => void;
  },
  _flags: Flags,
  deps: Deps,
): Promise<ListPage<Row>> {
  const config = deps.loadConfig();
  query.announce();
  const rows = await deps.list${Name}(config, {
    limit: query.limit,
    offset: query.offset,
    sort: query.sort,
  });
  return { rows };
}

const spec: ListCommandSpec<Row, Flags, Deps> = {
  noun: "${resource}",
  docs: { brief: "List ${resource}s" },${experimental ? "\n  experimental: true," : ""}
  columns: COLUMNS,
  flags: {
    sort: {
      kind: "enum",
      values: SORT_FIELDS,
      brief: "Sort results by field",
      optional: true,
    },
  },
  aliases: { s: "sort" },
  exampleRow: { id: "1", name: "example" },
  paginate: "offset",
  defaultLimit: 100,
  maxLimit: 1000,
  sort: { keys: SORT_FIELDS, uniqueKey: "id" },
  deps: DEFAULT_DEPS,
  fetchPage,
};

export const ${camel(command)}Command = defineListCommand(spec);
`;
}

function listTest(args: NewCommandArgs): string {
  const { resource, command } = args;
  const Name = pascal(resource);
  return `import { describe, expect, test } from "bun:test";
import type { Config } from "../../lib/config";
import { createListRunner, getListSpec } from "../../lib/list-command";
import { createMockContext, suppressAnsiColor } from "../../test-helpers";
import { ${camel(command)}Command } from "./${command}";

suppressAnsiColor();

// The placeholder request never reads the config, so a partial one is enough.
// Fill in the rest when the real request needs it.
const TEST_CONFIG = { token: "token", domain: "example.com" } as Config;

const spec = getListSpec(${camel(command)}Command);
if (!spec) throw new Error("not a list kit command");
const run = createListRunner(spec);

describe("${resource} ${command}", () => {
  test("--json prints the rows", async () => {
    const { context, stdout, stderr, getExitCode } = createMockContext();
    await run.call(
      context,
      { json: true },
      {
        loadConfig: () => TEST_CONFIG,
        list${Name}: () => Promise.resolve([{ id: "1", name: "example" }]),
      },
    );
    expect(stdout.join("")).toBe(
      '[\\n  {\\n    "id": "1",\\n    "name": "example"\\n  }\\n]\\n',
    );
    expect(stderr.join("")).toBe("");
    expect(getExitCode()).toBeUndefined();
  });

  test("reports a request that is not implemented yet", async () => {
    const { context, stderr, getExitCode } = createMockContext();
    await run.call(
      context,
      { json: true },
      {
        loadConfig: () => TEST_CONFIG,
      },
    );
    expect(stderr.join("")).toBe("✗ Error: not implemented\\n");
    expect(getExitCode()).toBe(1);
  });
});
`;
}

function plainSource(args: NewCommandArgs): string {
  const { resource, command, experimental } = args;
  const handler = `${camel(command)}Handler`;
  const Name = `${pascal(resource)}${pascal(command)}`;
  return `import type { LocalContext } from "../../context";
import type { loadConfig } from "../../lib/config";
import { formatApiError } from "../../lib/format-error";
import { muteStatusWriter } from "../../lib/writer";
import { defineCommand } from "../../lib/stricli-wrappers";

interface ${Name}Flags {
  json?: boolean;
}

/** Backends, injectable so tests can stub them. */
export interface ${Name}Deps {
  loadConfig?: typeof loadConfig;
}

export async function ${handler}(
  this: LocalContext,
  flags: ${Name}Flags,
  _deps: ${Name}Deps = {},
): Promise<void> {
  const { process, writer: _writer } = this;
  // Status chatter would corrupt machine-readable output.
  const writer = muteStatusWriter(_writer, { muted: flags.json === true });

  try {
    // Replace this with the real request: read the backends from \`deps\`, as
    // other commands do, e.g. \`const { loadConfig: loadConfigImpl = loadConfig } = deps;\`.
    writer.error("observe ${resource} ${command} is not implemented yet");
    process.exitCode = 1;
  } catch (error) {
    writer.error(\`Error: \${await formatApiError(error)}\`);
    process.exitCode = 1;
  }
}

export const ${camel(command)}Command = defineCommand({${experimental ? "\n  experimental: true," : ""}
  loader: async () => ${handler},
  parameters: {
    positional: { kind: "tuple", parameters: [] },
    flags: {
      json: {
        kind: "boolean",
        brief: "Output as JSON",
        optional: true,
      },
    },
  },
  docs: { brief: "${pascal(command)} ${resource}" },
});
`;
}

function plainTest(args: NewCommandArgs): string {
  const { resource, command } = args;
  const handler = `${camel(command)}Handler`;
  return `import { describe, expect, test } from "bun:test";
import { createMockContext, suppressAnsiColor } from "../../test-helpers";
import { ${handler} } from "./${command}";

suppressAnsiColor();

describe("${resource} ${command}", () => {
  test("reports that it is not implemented yet", async () => {
    const { context, stdout, stderr, getExitCode } = createMockContext();
    await ${handler}.call(context, {});
    expect(stderr.join("")).toBe(
      "✗ observe ${resource} ${command} is not implemented yet\\n",
    );
    expect(stdout.join("")).toBe("");
    expect(getExitCode()).toBe(1);
  });
});
`;
}

function indexSource(args: NewCommandArgs): string {
  const { resource, command } = args;
  return `import { defineRoutes } from "../../lib/stricli-wrappers";
import { ${camel(command)}Command } from "./${command}";

export const ${camel(resource)}Routes = defineRoutes({
  routes: {
    ${keyOf(command)}: ${camel(command)}Command,
  },
  docs: {
    brief: "Work with ${resource}",
  },
});
`;
}

// -------------------------------------------------------------------- edits

function editIndex(
  text: string,
  args: NewCommandArgs,
): { text: string; added: string[] } | { error: string } {
  const unsupported = (why: string) => ({
    error: `src/commands/${args.resource}/index.ts is not in the supported shape (${why})`,
  });
  if (text.split("defineRoutes({").length !== 2) {
    return unsupported("expected exactly one defineRoutes({");
  }
  const lines = text.split("\n");
  const starts = lines.flatMap((line, i) =>
    /^\s*routes: \{$/.test(line) ? [i] : [],
  );
  const start = starts[0];
  if (starts.length !== 1 || start === undefined) {
    return unsupported("expected exactly one routes: { block");
  }
  const end = lines.findIndex((line, i) => i > start && /^\s*\},?$/.test(line));
  if (end < 0) return unsupported("the routes block is not closed");
  const keys = new Set<string>();
  for (const line of lines.slice(start + 1, end)) {
    const match = ROUTE_ENTRY.exec(line);
    if (!match) return unsupported(`unexpected line in routes: ${line.trim()}`);
    keys.add(match[1] ?? match[2] ?? "");
  }
  if (keys.has(args.command)) {
    return {
      error: `route "${args.command}" already exists in src/commands/${args.resource}/index.ts`,
    };
  }
  const ident = `${camel(args.command)}Command`;
  if (new RegExp(`\\b${escapeRegExp(ident)}\\b`).test(text)) {
    return {
      error: `${ident} is already used in src/commands/${args.resource}/index.ts`,
    };
  }
  const importAt = lastImportLine(lines);
  if (importAt < 0) return unsupported("no import to add after");

  const indent = /^\s*/.exec(lines[start] ?? "")?.[0] ?? "";
  const route = `${indent}  ${keyOf(args.command)}: ${ident},`;
  const importLine = `import { ${ident} } from "./${args.command}";`;
  // The later line first, so the earlier index stays valid.
  lines.splice(end, 0, route);
  lines.splice(importAt + 1, 0, importLine);
  return { text: lines.join("\n"), added: [importLine, route.trim()] };
}

function editApp(
  text: string,
  args: NewCommandArgs,
): { text: string; added: string[] } | { error: string } {
  const lines = text.split("\n");
  const cliAt = lines.flatMap((line, i) => (line === APP_CLI_LINE ? [i] : []));
  const at = cliAt[0];
  if (cliAt.length !== 1 || at === undefined) {
    return {
      error: `src/app.ts needs exactly one line "${APP_CLI_LINE}" to add the route before`,
    };
  }
  const importAt = lastImportLine(lines);
  if (importAt < 0) return { error: "src/app.ts has no import to add after" };
  const ident = `${camel(args.resource)}Routes`;
  const importLine = `import { ${ident} } from "./commands/${args.resource}/index.js";`;
  const route = `    ${keyOf(args.resource)}: ${ident},`;
  lines.splice(at, 0, route);
  lines.splice(importAt + 1, 0, importLine);
  return { text: lines.join("\n"), added: [importLine, route.trim()] };
}

// --------------------------------------------------------------------- plan

/** Work out every write, and refuse before any of them happens. */
export function plan(root: string, args: NewCommandArgs): Plan {
  const read = (rel: string) => readFileSync(path.join(root, rel), "utf8");
  const exists = (rel: string) => existsSync(path.join(root, rel));
  const dir = `src/commands/${args.resource}`;
  const target = `${dir}/${args.command}.ts`;
  const testTarget = `${dir}/${args.command}.test.ts`;
  const indexPath = `${dir}/index.ts`;

  if (!exists("src/app.ts")) {
    return {
      ok: false,
      error: "src/app.ts not found: run from the repository root",
    };
  }
  const app = read("src/app.ts");
  if (app.split("\n").filter((line) => line === APP_CLI_LINE).length !== 1) {
    return {
      ok: false,
      error: `src/app.ts needs exactly one line "${APP_CLI_LINE}" to add the route before`,
    };
  }

  const ops: FileOp[] = [];
  const newResource = !exists(dir);

  if (exists(target) || exists(testTarget)) {
    return {
      ok: false,
      error: `${exists(target) ? target : testTarget} already exists`,
    };
  }

  if (newResource) {
    const key = new RegExp(
      `^    (?:"${escapeRegExp(args.resource)}"|${escapeRegExp(args.resource)}):`,
      "m",
    );
    if (key.test(app)) {
      return {
        ok: false,
        error: `route "${args.resource}" already exists in src/app.ts`,
      };
    }
    const ident = `${camel(args.resource)}Routes`;
    if (new RegExp(`\\b${escapeRegExp(ident)}\\b`).test(app)) {
      return { ok: false, error: `${ident} is already used in src/app.ts` };
    }
    const edited = editApp(app, args);
    if ("error" in edited) return { ok: false, error: edited.error };
    ops.push({
      path: indexPath,
      kind: "create",
      contents: indexSource(args),
    });
    ops.push({
      path: "src/app.ts",
      kind: "edit",
      contents: edited.text,
      added: edited.added,
    });
  } else {
    if (!exists(indexPath)) {
      return {
        ok: false,
        error: `${dir} exists but has no index.ts`,
      };
    }
    const edited = editIndex(read(indexPath), args);
    if ("error" in edited) return { ok: false, error: edited.error };
    ops.push({
      path: indexPath,
      kind: "edit",
      contents: edited.text,
      added: edited.added,
    });
  }

  ops.unshift(
    {
      path: target,
      kind: "create",
      contents: args.list ? listSource(args) : plainSource(args),
    },
    {
      path: testTarget,
      kind: "create",
      contents: args.list ? listTest(args) : plainTest(args),
    },
  );

  const seen = new Set<string>();
  for (const op of ops) {
    if (seen.has(op.path)) {
      return { ok: false, error: `the plan writes ${op.path} twice` };
    }
    seen.add(op.path);
  }

  const route = `observe ${args.resource} ${args.command}`;
  const steps = [
    ...(args.list
      ? [
          `Add a "${args.resource} ${args.command}" entry to FIXTURES, and one to LIMITS ({ max: 1000, default: 100, fractional: false } for this command), in src/commands/list-commands.test.ts. Run \`bun test src/commands/list-commands.test.ts\`: the shared checks print the expected FIXTURES strings.`,
        ]
      : []),
    `Add a README row for \`${route}\`, in the same order as the routes in src/app.ts.`,
    ...(newResource
      ? [
          `Add the resource to the tree in AGENTS.md: \`${args.resource}/  # ${pascal(args.resource)} commands (${args.command})\`.`,
        ]
      : [
          `Update the \`${args.resource}/\` line in the AGENTS.md tree to list ${args.command}.`,
        ]),
    "Replace the placeholder request, then run `bun run format:fix`, `bun test src scripts`, `bun run typecheck`, `bun run lint` and `bun run format`.",
  ];
  return { ok: true, ops, steps };
}

/** Write a checked plan. */
export function apply(root: string, ops: FileOp[]): void {
  for (const op of ops) {
    const file = path.join(root, op.path);
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, op.contents);
  }
}

export interface Io {
  out: (line: string) => void;
  err: (line: string) => void;
}

/** Run the script. Returns the exit code. */
export function main(
  argv: string[],
  root: string,
  io: Io = {
    out: (line) => process.stdout.write(`${line}\n`),
    err: (line) => process.stderr.write(`${line}\n`),
  },
): number {
  const args = parseArgs(argv);
  if ("error" in args) {
    io.err(`new-command: ${args.error}`);
    return 1;
  }
  const result = plan(root, args);
  if (!result.ok) {
    io.err(`new-command: ${result.error}`);
    return 1;
  }
  io.out(args.dryRun ? "Plan (dry run, nothing written):" : "Wrote:");
  for (const op of result.ops) {
    io.out(`  ${op.kind} ${op.path}`);
    for (const line of op.added ?? []) io.out(`    + ${line}`);
  }
  if (!args.dryRun) apply(root, result.ops);
  io.out("");
  io.out("Next steps:");
  for (const [i, step] of result.steps.entries()) {
    io.out(`  ${String(i + 1)}. ${step}`);
  }
  return 0;
}

if (import.meta.main) {
  process.exitCode = main(process.argv.slice(2), process.cwd());
}
