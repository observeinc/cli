/**
 * Shared kit for `list` commands.
 *
 * A list command declares its columns, flags and a `fetchPage` function; the
 * kit owns everything else that has to behave the same across commands:
 *
 * - the format flags (`--format table|json|csv`, `--json`) and `--limit` /
 *   `--offset`;
 * - exact machine-readable stdout: JSON is `JSON.stringify(rows, null, 2)` plus
 *   one LF; CSV is the rows' own keys (the first row decides the header) and
 *   ends in exactly one LF, with the declared columns supplying the header of
 *   an empty result; status chatter is muted so stdout carries data only;
 * - the pagination hints (next page, past the end), which go to the
 *   info/status channel for tables and to stderr for json and csv;
 * - the declared sort tiebreaker.
 */
import type { Aliases, Command, FlagParametersForType } from "@stricli/core";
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
  /**
   * Only absent when the command's pagination depends on its flags: the flag
   * then has no default, so an omitted `--limit` stays distinguishable from an
   * explicit one, and the query gets `defaultLimit`.
   */
  limit?: number;
  offset?: number;
}

/** The flags a command's own `Flags` and the kit's flags make together. */
type AllFlags<Flags> = Flags & ListKitFlags;

/**
 * One column of a list command's output. Every format is on by default, so
 * `in` only needs to switch a format off (for example a display-only table
 * column).
 *
 * Json and csv print the rows as the API returned them, so the columns do not
 * decide which fields appear there. They decide the table, and the header of an
 * empty csv result. `in.json` / `in.csv` set to false also drop the property
 * with that `key` from that format.
 */
export interface ColumnSpec<Row> {
  /** Field name in json and csv output; also picks the column with `tableKeys`. */
  key: string;
  /** Column title in table output. */
  header: string;
  /** The row's value for this column; the table shows it unless `table.value` overrides it. */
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

export interface ListPage<Row, Envelope = undefined> {
  rows: Row[];
  /**
   * Total number of matching rows; omit when the server cannot say. A negative
   * number counts as unknown for hints, but the table still prints it.
   */
  total?: number;
  /**
   * Offset of the next page. A number says there is one, `null` says there is
   * not, and leaving it out lets the kit infer it from `total` and the page
   * size.
   */
  nextOffset?: number | null;
  /**
   * Compatibility override for table output only: the offset a command's
   * existing table hint pointed at (`null` for none). Json and csv ignore it
   * and use `nextOffset`.
   */
  tableNextOffset?: number | null;
  /** Problems with individual items; printed to stderr, exit code unchanged. */
  diagnostics?: string[];
  /** The listing stopped early. Rows are still printed, then this is reported and the exit code is 1. */
  failure?: string;
  /** Display-only data for `summary` (and, later, `json`). Never read by hint inference. */
  envelope?: Envelope;
}

export interface ListCommandSpec<
  Row,
  Flags = object,
  Deps extends object = object,
  Envelope = undefined,
> {
  /** Singular noun for messages (`dataset` gives "No datasets found."); defaults to `result`. */
  noun?: string;
  docs: { brief: string; fullDescription?: string };
  experimental?: boolean;
  columns: ColumnSpec<Row>[];
  /** Keys of the columns to show in the table; defaults to every table column. */
  tableKeys?: (flags: AllFlags<Flags>) => readonly string[] | undefined;
  /** The command's own flags. The kit adds format, json, limit and offset. */
  flags?: FlagParametersForType<Omit<Flags, keyof ListKitFlags>>;
  aliases?: Aliases<keyof Omit<Flags, keyof ListKitFlags> & string>;
  /** Rejects an invalid flag combination before anything is fetched. */
  validate?: (flags: AllFlags<Flags>) => void;
  /** A representative row, for tests and docs. */
  exampleRow: Row;
  paginate: Paginate | ((flags: AllFlags<Flags>) => Paginate);
  /**
   * The page size when `--limit` is omitted. Leave it out only when `paginate`
   * is `"none"` and the command fetches everything: the kit then registers no
   * `--limit` flag and the query's `limit` is `Infinity`.
   */
  defaultLimit?: number;
  maxLimit?: number;
  /**
   * `--limit` is a whole number unless this is set. Set it only to keep
   * accepting values a command already accepted.
   */
  allowFractionalLimit?: boolean;
  limitBrief?: string;
  /**
   * Replaces the kit's `--limit` parser and its message, for a command that
   * has to keep its own. Needs `limitBrief`; `maxLimit` and
   * `allowFractionalLimit` must be unset, since the parser owns the bounds.
   */
  parseLimit?: (value: string) => number;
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
    query: {
      limit: number;
      offset: number;
      sort?: string[];
      /**
       * Prints the status line. Call it once local setup that can fail (such
       * as loading the config) is done and the request is about to go out.
       * The kit prints it after `fetchPage` returns if the command never did.
       */
      announce: () => void;
    },
    flags: AllFlags<Flags>,
    ctx: Deps,
  ) => Promise<ListPage<Row, Envelope>>;
  /** Status line text. Default `Fetching ${noun}s...`; `null` prints none. */
  status?: string | null | ((flags: AllFlags<Flags>) => string | null);
  /** The exact string passed to writer.write for the table count line, including styling and the trailing "\n". */
  summary?: (args: {
    rows: Row[];
    page: ListPage<Row, Envelope>;
    flags: AllFlags<Flags>;
  }) => string;
  /** Builds a representative envelope for the gate's shared checks. */
  exampleEnvelope?: (rows: Row[]) => Envelope;
  /** Format when neither `--json` nor `--format` is given. Default `"table"`. */
  defaultFormat?: ListFormat;
  /**
   * Replaces the column projection for json: the kit writes
   * `JSON.stringify(result, null, 2)` of what this returns, for any page.
   */
  json?: (args: {
    rows: Row[];
    page: ListPage<Row, Envelope>;
    flags: AllFlags<Flags>;
  }) => unknown;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyListSpec = ListCommandSpec<any, any, any, any>;

const specs = new WeakMap<object, AnyListSpec>();

export function isListKitCommand(command: unknown): boolean {
  return typeof command === "object" && command !== null && specs.has(command);
}

export function getListSpec(command: unknown): AnyListSpec | undefined {
  return typeof command === "object" && command !== null
    ? specs.get(command)
    : undefined;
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

/** The rows as returned, minus properties whose column switches `format` off. */
function visibleRows<Row>(
  rows: Row[],
  columns: ColumnSpec<Row>[],
  format: "csv" | "json",
): unknown[] {
  const hidden = columns.filter((c) => c.in?.[format] === false);
  if (hidden.length === 0) return rows;
  const keys = new Set(hidden.map((c) => c.key));
  return rows.map((row) =>
    Object.fromEntries(
      Object.entries(row as Record<string, unknown>).filter(
        ([key]) => !keys.has(key),
      ),
    ),
  );
}

/**
 * Header line (no trailing LF) for an empty csv result. `renderAsCSV` supplies
 * the escaping: it prints the header, then a row of empty cells, so the
 * header is everything before that row.
 */
function csvHeader(keys: string[]): string {
  const unique = [...new Set(keys)];
  if (unique.length === 0) return "";
  const blank = Object.fromEntries(unique.map((key) => [key, ""]));
  // After the header come "\n", `unique.length - 1` commas and "\n".
  return renderAsCSV([blank]).slice(0, -(unique.length + 1));
}

/** Csv with no trailing LF: `writer.write` adds the one the output ends in. */
function renderCsv<Row>(rows: Row[], columns: ColumnSpec<Row>[]): string {
  if (rows.length === 0) {
    return csvHeader(enabled(columns, "csv").map((c) => c.key));
  }
  // Rows are rendered as returned, so the first row's keys are the header.
  return renderAsCSV(visibleRows(rows, columns, "csv")).replace(/\n$/, "");
}

function renderJson<Row>(rows: Row[], columns: ColumnSpec<Row>[]): string {
  return JSON.stringify(visibleRows(rows, columns, "json"), null, 2);
}

/**
 * The user's `--sort` keys with the declared unique key last, once, keeping
 * the form (for example a descending `-` prefix) the user gave it.
 */
function resolveSort(
  sort: { uniqueKey: string } | undefined,
  flags: unknown,
): string[] | undefined {
  if (!sort) return undefined;
  const raw = (flags as { sort?: unknown }).sort;
  if (typeof raw !== "string") return undefined;
  const keys = raw
    .split(",")
    .map((key) => key.trim())
    .filter((key) => key !== "");
  if (keys.length === 0) return undefined;
  const unique = sort.uniqueKey;
  const isUnique = (key: string) => key.replace(/^-/, "") === unique;
  return [
    ...keys.filter((key) => !isUnique(key)),
    keys.find(isUnique) ?? unique,
  ];
}

function nextPageOffset({
  offset,
  limit,
  page,
  nextOffset,
}: {
  offset: number;
  limit: number;
  page: ListPage<unknown, unknown>;
  nextOffset: number | null | undefined;
}): number | undefined {
  const { rows, total } = page;
  if (typeof nextOffset === "number") return nextOffset;
  if (nextOffset === null) return undefined;
  // Without a server cursor the hint comes from the total, or from a full
  // page. Either way it moves past the rows just shown.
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
  page: ListPage<unknown, unknown>;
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
  Flags = object,
  Deps extends object = object,
  Envelope = undefined,
>(spec: ListCommandSpec<Row, Flags, Deps, Envelope>) {
  return async function list(
    this: LocalContext,
    flags: AllFlags<Flags>,
    deps: Partial<Deps> = {},
  ): Promise<void> {
    const format: ListFormat = flags.json
      ? "json"
      : (flags.format ?? spec.defaultFormat ?? "table");
    const machine = format !== "table";
    const { process, writer: rawWriter } = this;
    const writer = muteStatusWriter(rawWriter, { muted: machine });
    const noun = spec.noun ?? "result";
    const plural = `${noun}s`;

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
      const limit =
        flags.limit ?? spec.defaultLimit ?? Number.POSITIVE_INFINITY;

      let announced = false;
      const announce = () => {
        if (announced) return;
        announced = true;
        const status =
          typeof spec.status === "function"
            ? spec.status(flags)
            : spec.status === undefined
              ? `Fetching ${plural}...`
              : spec.status;
        if (status !== null) writer.info(status);
      };

      const page = await spec.fetchPage(
        { limit, offset, sort: resolveSort(spec.sort, flags), announce },
        flags,
        { ...spec.deps, ...deps } as Deps,
      );
      announce();
      const { rows } = page;

      for (const diagnostic of page.diagnostics ?? []) {
        writer.error(diagnostic);
      }

      if (format === "json") {
        writer.write(
          spec.json
            ? JSON.stringify(spec.json({ rows, page, flags }), null, 2)
            : renderJson(rows, spec.columns),
        );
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
        writer.write(
          spec.summary
            ? spec.summary({ rows, page, flags })
            : chalk.green(
                page.total !== undefined
                  ? `Found ${rows.length} ${noun}(s) (${page.total} total):\n`
                  : `Found ${rows.length} ${noun}(s):\n`,
              ),
        );
        writer.write(formatTable(rows, tableColumns.map(toTableColumn)));
      }

      if (page.failure !== undefined) {
        writer.error(page.failure);
        process.exitCode = 1;
        return;
      }

      if (paginate === "offset") {
        const next = nextPageOffset({
          offset,
          limit,
          page,
          nextOffset:
            !machine && page.tableNextOffset !== undefined
              ? page.tableNextOffset
              : page.nextOffset,
        });
        let hint: string | undefined;
        if (next !== undefined) {
          hint = `More results may be available. Use --offset ${next} to see the next page.`;
        } else if (pastTheEnd({ offset, page })) {
          hint = `Offset ${offset} is past the end of the results (${page.total} total).`;
        }
        if (hint !== undefined) {
          if (machine) process.stderr.write(`${hint}\n`);
          else writer.info(`\n${hint}`);
        }
      }
    } catch (error) {
      writer.error(`Error: ${await formatApiError(error)}`);
      process.exitCode = 1;
    }
  };
}

function limitParser({ max, fractions }: { max?: number; fractions: boolean }) {
  return (value: string): number => {
    const num = Number(value);
    const valid =
      Number.isFinite(num) &&
      num >= 1 &&
      (max === undefined || num <= max) &&
      (fractions || Number.isInteger(num));
    if (!valid) {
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
  Flags = object,
  Deps extends object = object,
  Envelope = undefined,
>(spec: ListCommandSpec<Row, Flags, Deps, Envelope>): Command<LocalContext> {
  if (spec.defaultLimit === undefined && spec.paginate !== "none") {
    throw new Error("defaultLimit can only be omitted when paginate is none");
  }
  if (spec.parseLimit) {
    if (
      spec.maxLimit !== undefined ||
      spec.allowFractionalLimit !== undefined
    ) {
      throw new Error(
        "parseLimit replaces the limit parser, so maxLimit and allowFractionalLimit must be unset",
      );
    }
    if (spec.limitBrief === undefined) {
      throw new Error("parseLimit needs limitBrief");
    }
  }
  const runner = createListRunner(spec);
  const plural = `${spec.noun ?? "result"}s`;
  const paginated = spec.paginate !== "none";
  // When pagination depends on the flags, a flag default would put a limit on
  // modes that do not take one, so the default is applied at run time.
  const flagDefault = typeof spec.paginate !== "function";

  const limitBrief =
    spec.limitBrief ??
    `Maximum number of ${plural} to return${
      spec.maxLimit === undefined ? "" : ` (1-${spec.maxLimit})`
    }${flagDefault ? "" : ` (default ${spec.defaultLimit})`}`;

  const hasLimit = spec.defaultLimit !== undefined;

  const kitFlags = {
    ...(hasLimit
      ? {
          limit: {
            kind: "parsed",
            parse:
              spec.parseLimit ??
              limitParser({
                max: spec.maxLimit,
                fractions: spec.allowFractionalLimit === true,
              }),
            brief: limitBrief,
            ...(flagDefault
              ? { default: String(spec.defaultLimit) }
              : { optional: true }),
          },
        }
      : {}),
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
      brief: `Output format (table, json, csv${
        spec.defaultFormat === undefined
          ? ""
          : `; default ${spec.defaultFormat}`
      })`,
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
      aliases: { ...spec.aliases, ...(hasLimit ? { l: "limit" } : {}) },
    },
    docs: spec.docs,
  } as never);

  specs.set(command, spec as unknown as AnyListSpec);
  return command;
}
