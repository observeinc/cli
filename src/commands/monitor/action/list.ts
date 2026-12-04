import chalk from "chalk";
import { defineCommand } from "../../../lib/stricli-wrappers";
import type { LocalContext } from "../../../context";
import { listMonitorActions } from "../../../rest/monitor-action/list-monitor-actions";
import {
  MonitorActionType,
  type MonitorActionResource,
} from "../../../rest/generated";
import { celMatchesInsensitive, combineFilters } from "../../../lib/cel";
import { loadConfig } from "../../../lib/config";
import { formatApiError } from "../../../lib/format-error";
import { muteStatusWriter } from "../../../lib/writer";
import {
  makeFieldListParser,
  makeSortFieldParser,
  parseNonNegativeInt,
} from "../../../lib/parsers";
import {
  formatTable,
  createColumnHelper,
  type ColumnDef,
} from "../../../lib/formatters/table";
import { renderAsCSV } from "../../../lib/formatters/csv";

type OutputFormat = "json" | "csv";

const SORT_FIELDS = ["id", "name", "type", "createdAt", "updatedAt"] as const;

const AVAILABLE_FIELDS = [
  "id",
  "name",
  "type",
  "description",
  "managed",
  "updatedAt",
] as const;
type FieldName = (typeof AVAILABLE_FIELDS)[number];

const DEFAULT_FIELDS: FieldName[] = ["id", "name", "type", "updatedAt"];

interface ListMonitorActionsFlags {
  match?: string;
  type?: MonitorActionType;
  limit: number;
  offset?: number;
  sort?: string;
  format?: OutputFormat;
  json?: boolean;
  fields?: FieldName[];
}

const col = createColumnHelper<MonitorActionResource>();

const FIELD_COLUMNS = {
  id: col.accessor((row) => row.id, { header: "ID" }),
  name: col.accessor((row) => row.name, { header: "NAME" }),
  type: col.accessor((row) => row.type, { header: "TYPE" }),
  description: col.accessor((row) => row.description ?? "-", {
    header: "DESCRIPTION",
  }),
  managed: col.accessor((row) => (row.managedBy ? "yes" : "no"), {
    header: "MANAGED",
  }),
  updatedAt: col.accessor((row) => row.updatedAt, { header: "UPDATED" }),
} satisfies Record<FieldName, ColumnDef<MonitorActionResource>>;

export interface ListMonitorActionsDeps {
  loadConfig?: typeof loadConfig;
  listMonitorActions?: typeof listMonitorActions;
}

export async function list(
  this: LocalContext,
  flags: ListMonitorActionsFlags,
  deps: ListMonitorActionsDeps = {},
): Promise<void> {
  const {
    loadConfig: loadConfigImpl = loadConfig,
    listMonitorActions: listImpl = listMonitorActions,
  } = deps;
  const { process, writer: _writer } = this;
  const format = flags.json ? ("json" as const) : flags.format;
  const writer = muteStatusWriter(_writer, {
    muted: format === "json" || format === "csv",
  });

  try {
    const config = loadConfigImpl();

    writer.info("Searching monitor actions...");

    const filter = combineFilters([
      flags.match ? celMatchesInsensitive("name", flags.match) : undefined,
      flags.type ? `type == "${flags.type}"` : undefined,
    ]);

    const result = await listImpl({
      config,
      filter,
      limit: flags.limit,
      offset: flags.offset,
      orderBy: flags.sort,
    });
    const actions = result.monitorActions;

    if (format === "json") {
      writer.write(JSON.stringify(actions, null, 2));
      return;
    }
    if (format === "csv") {
      writer.write(renderAsCSV(actions));
      return;
    }
    if (actions.length === 0) {
      writer.warn("No monitor actions found.");
      return;
    }

    writer.write(chalk.green(`Found ${actions.length} monitor action(s):\n`));
    const columns = (flags.fields ?? DEFAULT_FIELDS).map(
      (field) => FIELD_COLUMNS[field],
    );
    writer.write(formatTable(actions, columns));

    if (actions.length === flags.limit) {
      const nextOffset = (flags.offset ?? 0) + flags.limit;
      writer.info(
        `\nMore results may be available. Use --offset ${nextOffset} to see the next page.`,
      );
    }
  } catch (error) {
    writer.error(`Error: ${await formatApiError(error)}`);
    process.exitCode = 1;
  }
}

const MAX_LIMIT = 1000;
const DEFAULT_LIMIT = 200;

function parseLimit(value: string): number {
  const num = Number(value);
  if (isNaN(num) || num < 1 || num > MAX_LIMIT) {
    throw new Error(`Limit must be between 1 and ${MAX_LIMIT}`);
  }
  return num;
}

const VALID_TYPES = Object.values(MonitorActionType);

function parseType(value: string): MonitorActionType {
  if (!VALID_TYPES.includes(value as MonitorActionType)) {
    throw new Error(
      `Invalid type: "${value}". Available types: ${VALID_TYPES.join(", ")}`,
    );
  }
  return value as MonitorActionType;
}

export const listCommand = defineCommand({
  experimental: true,
  loader: async () => list,
  parameters: {
    positional: { kind: "tuple", parameters: [] },
    flags: {
      match: {
        kind: "parsed",
        parse: String,
        brief: "Search actions by name substring",
        optional: true,
      },
      type: {
        kind: "parsed",
        parse: parseType,
        brief: `Filter by type: ${VALID_TYPES.join(", ")}`,
        optional: true,
      },
      limit: {
        kind: "parsed",
        parse: parseLimit,
        brief: `Maximum number of actions to return (1-${MAX_LIMIT})`,
        default: String(DEFAULT_LIMIT),
      },
      offset: {
        kind: "parsed",
        parse: parseNonNegativeInt,
        brief: "Offset for pagination (skip this many results)",
        optional: true,
      },
      sort: {
        kind: "parsed",
        parse: makeSortFieldParser(SORT_FIELDS),
        brief: `Sort by ${SORT_FIELDS.join(", ")} (prefix with - for descending)`,
        optional: true,
      },
      format: {
        kind: "enum",
        values: ["json", "csv"],
        brief: "Output format (json, csv)",
        optional: true,
      },
      json: {
        kind: "boolean",
        brief: "Output as JSON (shorthand for --format=json)",
        optional: true,
      },
      fields: {
        kind: "parsed",
        parse: makeFieldListParser(AVAILABLE_FIELDS),
        brief: `Comma-separated list of fields: ${AVAILABLE_FIELDS.join(", ")}`,
        optional: true,
      },
    },
    aliases: { m: "match", l: "limit", s: "sort" },
  },
  docs: {
    brief: "List shared monitor actions",
    fullDescription: [
      "List the shared actions (email, webhook, Slack, PagerDuty) that monitors",
      "bind by ID. An action that belongs to one monitor alone is shown by",
      "`monitor view`, not here.",
      "",
      "Needs the monitor actions API on your account; without it the command",
      "says so.",
    ].join("\n"),
  },
});
