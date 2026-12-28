import chalk from "chalk";
import { listAlerts } from "../../rest/alert/list-alerts";
import {
  type AlertResource,
  type AlertLevel,
  AlertLevel as AlertLevelEnum,
  AlertStatus,
} from "../../rest/generated";
import { celMatchesInsensitive } from "../../lib/cel";
import { loadConfig } from "../../lib/config";
import {
  createListRunner,
  defineListCommand,
  type ColumnSpec,
  type ListCommandSpec,
  type ListKitFlags,
  type ListPage,
} from "../../lib/list-command";

type SortField =
  | "id"
  | "level"
  | "status"
  | "start"
  | "monitor.id"
  | "monitor.label";

interface ListAlertsFlags extends ListKitFlags {
  match?: string;
  level?: AlertLevel[];
  active?: boolean;
  sort?: SortField;
  fields?: FieldName[];
}

const AVAILABLE_FIELDS = [
  "id",
  "level",
  "status",
  "monitorName",
  "start",
  "end",
  "muted",
] as const;

type FieldName = (typeof AVAILABLE_FIELDS)[number];

const DEFAULT_FIELDS: FieldName[] = [
  "id",
  "level",
  "status",
  "monitorName",
  "start",
];

function levelColor(level: AlertLevel): string {
  switch (level) {
    case AlertLevelEnum.Critical:
      return chalk.red(level);
    case AlertLevelEnum.Error:
      return chalk.redBright(level);
    case AlertLevelEnum.Warning:
      return chalk.yellow(level);
    case AlertLevelEnum.Informational:
      return chalk.blue(level);
    default:
      return chalk.dim(level);
  }
}

/** The columns `--fields` can pick; they also give the header of an empty csv. */
const COLUMNS: ColumnSpec<AlertResource>[] = [
  { key: "id", header: "ID", value: (row) => row.id },
  {
    key: "level",
    header: "LEVEL",
    value: (row) => row.level,
    table: { format: levelColor },
  },
  {
    key: "status",
    header: "STATUS",
    value: (row) => row.status,
    table: {
      format: (value: AlertStatus) =>
        value === AlertStatus.Active ? chalk.green(value) : chalk.dim(value),
    },
  },
  {
    key: "monitorName",
    header: "MONITOR",
    value: (row) => row.monitor.record?.name ?? row.monitor.id,
  },
  { key: "start", header: "START", value: (row) => row.start },
  { key: "end", header: "END", value: (row) => row.end ?? "-" },
  {
    key: "muted",
    header: "MUTED",
    value: (row) => row.muted,
    table: {
      format: (value: boolean) =>
        value ? chalk.yellow("Yes") : chalk.dim("No"),
    },
  },
];

export interface ListAlertsDeps {
  loadConfig?: typeof loadConfig;
}

const DEFAULT_DEPS: Required<ListAlertsDeps> = { loadConfig };

async function fetchPage(
  query: { limit: number; announce: () => void },
  flags: ListAlertsFlags,
  deps: Required<ListAlertsDeps>,
): Promise<ListPage<AlertResource>> {
  const config = deps.loadConfig();
  query.announce();

  const filters: string[] = [];
  if (flags.match) {
    filters.push(celMatchesInsensitive("monitor.label", flags.match));
  }
  if (flags.level) {
    const levelExprs = flags.level.map((l) => `level == "${l}"`);
    filters.push(`(${levelExprs.join(" || ")})`);
  }
  if (flags.active != null) {
    filters.push(`status == "${flags.active ? "Active" : "Ended"}"`);
  }
  const filter = filters.length > 0 ? filters.join(" && ") : undefined;

  const result = await listAlerts({
    config,
    filter,
    limit: query.limit,
    // Left out of the request when --offset is not given.
    offset: flags.offset,
    orderBy: flags.sort,
  });

  return { rows: result.alerts };
}

const MAX_LIMIT = 1000;
const DEFAULT_LIMIT = 100;

function parseFields(value: string): FieldName[] {
  const fields = value.split(",").map((f) => f.trim()) as FieldName[];
  for (const field of fields) {
    if (!AVAILABLE_FIELDS.includes(field)) {
      throw new Error(
        `Invalid field: "${field}". Available fields: ${AVAILABLE_FIELDS.join(", ")}`,
      );
    }
  }
  return fields;
}

const VALID_LEVELS = Object.values(AlertLevelEnum);

function parseLevels(value: string): AlertLevel[] {
  const levels = value.split(",").map((l) => l.trim()) as AlertLevel[];
  for (const level of levels) {
    if (!VALID_LEVELS.includes(level)) {
      throw new Error(
        `Invalid level: "${level}". Available levels: ${VALID_LEVELS.join(", ")}`,
      );
    }
  }
  return levels;
}

const spec: ListCommandSpec<
  AlertResource,
  ListAlertsFlags,
  Required<ListAlertsDeps>
> = {
  noun: "alert",
  status: "Searching alerts...",
  columns: COLUMNS,
  tableKeys: (flags) => flags.fields ?? DEFAULT_FIELDS,
  flags: {
    match: {
      kind: "parsed",
      parse: String,
      brief: "Search alerts by monitor name substring",
      optional: true,
    },
    level: {
      kind: "parsed",
      parse: parseLevels,
      brief: `Filter by level(s): ${VALID_LEVELS.join(", ")}`,
      optional: true,
    },
    active: {
      kind: "boolean",
      brief: "Filter by active status (true/false)",
      optional: true,
    },
    sort: {
      kind: "enum",
      values: ["id", "level", "status", "start", "monitor.id", "monitor.label"],
      brief:
        "Sort results by field (prefix with - for descending, e.g. -start)",
      optional: true,
    },
    fields: {
      kind: "parsed",
      parse: parseFields,
      brief: `Comma-separated list of fields: ${AVAILABLE_FIELDS.join(", ")}`,
      optional: true,
    },
  },
  aliases: {
    m: "match",
    s: "sort",
  },
  exampleRow: {
    id: "41000301",
    start: "2026-07-01T00:00:00Z",
    end: null,
    detectedStart: null,
    detectedEnd: null,
    status: AlertStatus.Active,
    level: AlertLevelEnum.Critical,
    groupingHash: "h1",
    capturedValues: [],
    context: [],
    monitorVersion: "1",
    monitor: {
      id: "41000200",
      record: { name: "High CPU", label: "High CPU", description: null },
    },
    muted: false,
  },
  paginate: "offset",
  defaultLimit: DEFAULT_LIMIT,
  maxLimit: MAX_LIMIT,
  // Kept: `--limit 1.5` was never rejected locally.
  allowFractionalLimit: true,
  deps: DEFAULT_DEPS,
  fetchPage,
  docs: {
    brief: "Search and list alerts in Observe",
  },
};

export const list = createListRunner(spec);

export const listCommand = defineListCommand(spec);
