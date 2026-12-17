/**
 * Shared kit for `list` commands.
 *
 * A list command declares its columns, flags and a `fetchPage` function; the
 * kit owns everything else that has to behave the same across commands:
 *
 * - the format flags (`--format table|json|csv`, `--json`) and `--limit` /
 *   `--offset`;
 * - exact machine-readable stdout: JSON is `JSON.stringify(rows, null, 2)` plus
 *   one LF, CSV ends in exactly one LF and an empty result still prints the
 *   header row, and status chatter is muted so stdout carries data only;
 * - the pagination hints (next page, past the end), which go to the
 *   info/status channel for tables and to stderr for json and csv;
 * - the declared sort tiebreaker.
 */
import type { Command } from "@stricli/core";
import chalk from "chalk";
import type { LocalContext } from "../context";
import { renderAsCSV } from "./formatters/csv";
import {
  formatTable,
  type ColumnDef,
  type ColumnDefBase,
} from "./formatters/table";
import { formatApiError } from "./format-error";
import { parseNonNegativeInt } from "./parsers";
import { defineCommand } from "./stricli-wrappers";
import { muteStatusWriter } from "./writer";

export type ListFormat = "table" | "json" | "csv";

/** Flags the kit adds to every list command. */
export interface ListKitFlags {
  format?: ListFormat;
  json?: boolean;
  limit: number;
  offset?: number;
}

/**
 * One column of a list command's output. Every format is on by default, so
 * `in` only needs to switch a format off (for example a display-only table
 * column, or a raw field that only json and csv carry).
 */
export interface ColumnSpec<Row> {
  /** Field name in json and csv output. */
  key: string;
  /** Column title in table output. */
  header: string;
  /** Raw (lossless) value, used for csv. */
  value: (row: Row) => unknown;
  in?: { table?: boolean; csv?: boolean; json?: boolean };
  /** Table-only presentation, layered over `value` and `header`. */
  table?: Omit<ColumnDefBase, "header"> & {
    /** Display value, when it differs from the raw `value`. */
    value?: (row: Row) => unknown;
    format?: (value: never, row: Row) => string;
  };
}

type Paginate = "offset" | "none";

export interface ListPage<Row> {
  rows: Row[];
  /** Total number of matching rows; omit when the server cannot say. */
  total?: number;
  /**
   * Offset of the next page. A number says there is one, `null` says there is
   * not, and leaving it out lets the kit infer it from `total` and the page
   * size.
   */
  nextOffset?: number | null;
  /** Problems with individual items; printed to stderr, exit code unchanged. */
  diagnostics?: string[];
  /** The listing stopped early. Rows are still printed, then this is reported and the exit code is 1. */
  failure?: string;
}

export interface ListCommandSpec<
  Row,
  Flags extends ListKitFlags,
  Deps extends object = object,
> {
  /** Singular noun, for messages (`dataset` gives "No datasets found."). */
  noun: string;
  docs: { brief: string; fullDescription?: string };
  experimental?: boolean;
  columns: ColumnSpec<Row>[];
  /** Keys of the columns to show in the table; defaults to every table column. */
  tableKeys?: (flags: Flags) => readonly string[] | undefined;
  /** The command's own flags. The kit adds format, json, limit and offset. */
  flags?: Readonly<Record<string, unknown>>;
  aliases?: Readonly<Record<string, string>>;
  /** Rejects an invalid flag combination before anything is fetched. */
  validate?: (flags: Flags) => void;
  /** A representative row, for tests and docs. */
  exampleRow: Row;
  paginate: Paginate | ((flags: Flags) => Paginate);
  defaultLimit: number;
  maxLimit?: number;
  limitBrief?: string;
  /**
   * `keys` are the row fields a user can sort by. `uniqueKey` documents a field
   * that is unique per row and is appended as the last sort key, so rows that
   * tie on the user's key keep a fixed order. The kit does not check that the
   * key is unique across server pages.
   */
  sort?: { keys: (keyof Row & string)[]; uniqueKey: keyof Row & string };
  /** Backends, injectable so tests can stub them. */
  deps?: Deps;
  fetchPage: (
    query: { limit: number; offset: number; sort?: string[] },
    flags: Flags,
    ctx: Deps,
  ) => Promise<ListPage<Row>>;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyListSpec = ListCommandSpec<any, any, any>;

const specs = new WeakMap<object, AnyListSpec>();

export function isListKitCommand(command: unknown): boolean {
  return typeof command === "object" && command !== null && specs.has(command);
}

export function getListSpec(command: unknown): AnyListSpec | undefined {
  return typeof command === "object" && command !== null
    ? specs.get(command)
    : undefined;
}

/**
 * Columns for fields a command only carries in json and csv output. `keys`
 * must name real row fields; `satisfies readonly (keyof Row)[]` on the key
 * list makes the compiler reject a misspelled one.
 */
export function rawColumns<Row>(
  keys: readonly (keyof Row & string)[],
): ColumnSpec<Row>[] {
  return keys.map((key) => ({
    key,
    header: key.toUpperCase(),
    value: (row: Row) => row[key],
    in: { table: false },
  }));
}

function enabled<Row>(
  columns: ColumnSpec<Row>[],
  format: "table" | "csv" | "json",
) {
  return columns.filter((column) => column.in?.[format] !== false);
}

function toTableColumn<Row>(column: ColumnSpec<Row>): ColumnDef<Row> {
  const { value, format, ...layout } = column.table ?? {};
  const accessor = value ?? column.value;
  return {
    ...layout,
    header: column.header,
    accessorFn: accessor,
    format: format as ColumnDef<Row>["format"],
  };
}

/** Header line for an empty csv result, escaped the way `renderAsCSV` does. */
function csvHeader(keys: string[]): string {
  const blank = Object.fromEntries(keys.map((key) => [key, ""]));
  return renderAsCSV([blank]).split("\n")[0] ?? "";
}

function renderCsv<Row>(rows: Row[], columns: ColumnSpec<Row>[]): string {
  const csvColumns = enabled(columns, "csv");
  if (rows.length === 0) return csvHeader(csvColumns.map((c) => c.key));
  const records = rows.map((row) =>
    Object.fromEntries(csvColumns.map((c) => [c.key, c.value(row)])),
  );
  // `renderAsCSV` ends in a newline and `writer.write` adds another.
  return renderAsCSV(records).replace(/\n$/, "");
}

function renderJson<Row>(rows: Row[], columns: ColumnSpec<Row>[]): string {
  const hidden = columns.filter((c) => c.in?.json === false).map((c) => c.key);
  const visible =
    hidden.length === 0
      ? rows
      : rows.map((row) =>
          Object.fromEntries(
            Object.entries(row as Record<string, unknown>).filter(
              ([key]) => !hidden.includes(key),
            ),
          ),
        );
  return JSON.stringify(visible, null, 2);
}

/** The user's `--sort` keys with the declared unique key as the last one. */
function resolveSort(spec: AnyListSpec, flags: unknown): string[] | undefined {
  if (!spec.sort) return undefined;
  const raw = (flags as { sort?: unknown }).sort;
  if (typeof raw !== "string") return undefined;
  const keys = raw
    .split(",")
    .map((key) => key.trim())
    .filter((key) => key !== "");
  if (keys.length === 0) return undefined;
  const unique: string = spec.sort.uniqueKey;
  return keys.some((key) => key.replace(/^-/, "") === unique)
    ? keys
    : [...keys, unique];
}

function nextPageOffset({
  offset,
  limit,
  page,
}: {
  offset: number;
  limit: number;
  page: ListPage<unknown>;
}): number | undefined {
  const { rows, total, nextOffset } = page;
  if (typeof nextOffset === "number") return nextOffset;
  if (nextOffset === null) return undefined;
  if (total !== undefined && total >= 0) {
    return rows.length > 0 && offset + rows.length < total
      ? offset + rows.length
      : undefined;
  }
  return rows.length === limit ? offset + rows.length : undefined;
}

function pastTheEnd({
  offset,
  page,
}: {
  offset: number;
  page: ListPage<unknown>;
}): boolean {
  const { total } = page;
  return (
    offset > 0 &&
    page.rows.length === 0 &&
    total !== undefined &&
    total >= 0 &&
    offset >= total
  );
}

/** Build the function that runs a list command, with injectable backends. */
export function createListRunner<
  Row,
  Flags extends ListKitFlags,
  Deps extends object = object,
>(spec: ListCommandSpec<Row, Flags, Deps>) {
  return async function list(
    this: LocalContext,
    flags: Flags,
    deps: Partial<Deps> = {},
  ): Promise<void> {
    const format: ListFormat = flags.json ? "json" : (flags.format ?? "table");
    const machine = format !== "table";
    const { process, writer: rawWriter } = this;
    const writer = muteStatusWriter(rawWriter, { muted: machine });
    const plural = `${spec.noun}s`;

    try {
      spec.validate?.(flags);
      const paginate =
        typeof spec.paginate === "function"
          ? spec.paginate(flags)
          : spec.paginate;
      if (paginate === "none" && flags.offset !== undefined) {
        throw new Error("--offset is not supported by this command");
      }
      const offset = flags.offset ?? 0;

      writer.info(`Fetching ${plural}...`);

      const page = await spec.fetchPage(
        { limit: flags.limit, offset, sort: resolveSort(spec, flags) },
        flags,
        { ...spec.deps, ...deps } as Deps,
      );
      const { rows } = page;

      for (const diagnostic of page.diagnostics ?? []) {
        writer.error(diagnostic);
      }

      if (format === "json") {
        writer.write(renderJson(rows, spec.columns));
      } else if (format === "csv") {
        writer.write(renderCsv(rows, spec.columns));
      } else if (rows.length === 0) {
        writer.warn(`No ${plural} found.`);
      } else {
        const keys = spec.tableKeys?.(flags);
        const tableColumns = keys
          ? keys.flatMap((key) =>
              enabled(spec.columns, "table").filter((c) => c.key === key),
            )
          : enabled(spec.columns, "table");
        const known = page.total !== undefined && page.total >= 0;
        const summary = known
          ? `Found ${rows.length} ${spec.noun}(s) (${page.total} total):\n`
          : `Found ${rows.length} ${spec.noun}(s):\n`;
        writer.write(chalk.green(summary));
        writer.write(formatTable(rows, tableColumns.map(toTableColumn)));
      }

      if (page.failure !== undefined) {
        writer.error(page.failure);
        process.exitCode = 1;
        return;
      }

      const hints: string[] = [];
      if (paginate === "offset") {
        const next = nextPageOffset({ offset, limit: flags.limit, page });
        if (next !== undefined) {
          hints.push(
            `More results may be available. Use --offset ${next} to see the next page.`,
          );
        } else if (pastTheEnd({ offset, page })) {
          hints.push(
            `Offset ${offset} is past the end of the results (${page.total} total).`,
          );
        }
      }
      for (const hint of hints) {
        if (machine) process.stderr.write(`${hint}\n`);
        else writer.info(`\n${hint}`);
      }
    } catch (error) {
      writer.error(`Error: ${await formatApiError(error)}`);
      process.exitCode = 1;
    }
  };
}

function limitParser({ max }: { max?: number }) {
  return (value: string): number => {
    const num = Number(value);
    if (!Number.isInteger(num) || num < 1 || (max !== undefined && num > max)) {
      throw new Error(
        max === undefined
          ? "Limit must be at least 1"
          : `Limit must be between 1 and ${max}`,
      );
    }
    return num;
  };
}

/** Define a list command from its spec. See {@link ListCommandSpec}. */
export function defineListCommand<
  Row,
  Flags extends ListKitFlags,
  Deps extends object = object,
>(spec: ListCommandSpec<Row, Flags, Deps>): Command<LocalContext> {
  const runner = createListRunner(spec);
  const plural = `${spec.noun}s`;
  const paginated = spec.paginate !== "none";

  const kitFlags = {
    limit: {
      kind: "parsed",
      parse: limitParser({ max: spec.maxLimit }),
      brief:
        spec.limitBrief ??
        `Maximum number of ${plural} to return${
          spec.maxLimit === undefined ? "" : ` (1-${spec.maxLimit})`
        }`,
      default: String(spec.defaultLimit),
    },
    ...(paginated
      ? {
          offset: {
            kind: "parsed",
            parse: parseNonNegativeInt,
            brief: "Offset for pagination (skip this many results)",
            optional: true,
          },
        }
      : {}),
    format: {
      kind: "enum",
      values: ["table", "json", "csv"],
      brief: "Output format (table, json, csv)",
      optional: true,
    },
    json: {
      kind: "boolean",
      brief: "Output as JSON (shorthand for --format=json)",
      optional: true,
    },
  };

  const command = defineCommand({
    experimental: spec.experimental,
    loader: async () => runner,
    parameters: {
      positional: { kind: "tuple", parameters: [] },
      flags: { ...spec.flags, ...kitFlags },
      aliases: { ...spec.aliases, l: "limit" },
    },
    docs: spec.docs,
  } as never);

  specs.set(command, spec);
  return command;
}
