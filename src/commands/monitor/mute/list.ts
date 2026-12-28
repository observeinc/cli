import chalk from "chalk";
import { listMonitorMutes } from "../../../rest/monitor-mute/list-monitor-mutes";
import {
  type MonitorMuteResource,
  MonitorMuteScheduleKind,
  MonitorMuteTargetKind,
} from "../../../rest/generated";
import { celMatchesInsensitive } from "../../../lib/cel";
import { loadConfig } from "../../../lib/config";
import {
  createListRunner,
  defineListCommand,
  type ColumnSpec,
  type ListCommandSpec,
  type ListKitFlags,
  type ListPage,
} from "../../../lib/list-command";

type SortField = "id" | "label" | "createdAt" | "updatedAt";

interface ListMonitorMutesFlags extends ListKitFlags {
  match?: string;
  kind?: MonitorMuteTargetKind;
  sort?: SortField;
  fields?: FieldName[];
}

const AVAILABLE_FIELDS = [
  "id",
  "label",
  "target",
  "monitors",
  "schedule",
  "start",
  "end",
] as const;

type FieldName = (typeof AVAILABLE_FIELDS)[number];

const DEFAULT_FIELDS: FieldName[] = [
  "id",
  "label",
  "target",
  "schedule",
  "end",
];

function describeTarget(mute: MonitorMuteResource): string {
  return mute.target.kind === MonitorMuteTargetKind.Monitors
    ? `Monitors (${mute.target.monitors.length})`
    : "Global";
}

/** The columns `--fields` can pick; they also give the header of an empty csv. */
const COLUMNS: ColumnSpec<MonitorMuteResource>[] = [
  { key: "id", header: "ID", value: (row) => row.id },
  { key: "label", header: "LABEL", value: (row) => row.label },
  {
    key: "target",
    header: "TARGET",
    value: describeTarget,
    table: {
      format: (value: string) =>
        value === "Global" ? chalk.yellow(value) : chalk.cyan(value),
    },
  },
  {
    key: "monitors",
    header: "MONITORS",
    value: (row) =>
      row.target.kind === MonitorMuteTargetKind.Monitors
        ? row.target.monitors.map((m) => m.id).join(", ") || "-"
        : "-",
  },
  { key: "schedule", header: "SCHEDULE", value: (row) => row.schedule.kind },
  { key: "start", header: "START", value: (row) => row.startTime ?? "-" },
  {
    key: "end",
    header: "END",
    value: (row) => row.endTime ?? chalk.dim("open-ended"),
  },
];

export interface ListMonitorMutesDeps {
  loadConfig?: typeof loadConfig;
}

const DEFAULT_DEPS: Required<ListMonitorMutesDeps> = { loadConfig };

async function fetchPage(
  query: { limit: number; announce: () => void },
  flags: ListMonitorMutesFlags,
  deps: Required<ListMonitorMutesDeps>,
): Promise<ListPage<MonitorMuteResource>> {
  const config = deps.loadConfig();
  query.announce();

  const filters: string[] = [];
  if (flags.match) {
    filters.push(celMatchesInsensitive("label", flags.match));
  }
  if (flags.kind) {
    filters.push(`target.kind == "${flags.kind}"`);
  }
  const filter = filters.length > 0 ? filters.join(" && ") : undefined;

  const result = await listMonitorMutes({
    config,
    filter,
    limit: query.limit,
    // Left out of the request when --offset is not given.
    offset: flags.offset,
    orderBy: flags.sort,
  });

  return { rows: result.monitorMutes };
}

const MAX_LIMIT = 1000;
const MIN_LIMIT = 1;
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

const VALID_KINDS = Object.values(MonitorMuteTargetKind);

function parseKind(value: string): MonitorMuteTargetKind {
  if (!VALID_KINDS.includes(value as MonitorMuteTargetKind)) {
    throw new Error(
      `Invalid kind: "${value}". Available kinds: ${VALID_KINDS.join(", ")}`,
    );
  }
  return value as MonitorMuteTargetKind;
}

const spec: ListCommandSpec<
  MonitorMuteResource,
  ListMonitorMutesFlags,
  Required<ListMonitorMutesDeps>
> = {
  noun: "monitor mute",
  status: "Searching monitor mutes...",
  columns: COLUMNS,
  tableKeys: (flags) => flags.fields ?? DEFAULT_FIELDS,
  flags: {
    match: {
      kind: "parsed",
      parse: String,
      brief: "Search mute rules by label substring",
      optional: true,
    },
    kind: {
      kind: "parsed",
      parse: parseKind,
      brief: `Filter by target kind: ${VALID_KINDS.join(", ")}`,
      optional: true,
    },
    sort: {
      kind: "enum",
      values: ["id", "label", "createdAt", "updatedAt"],
      brief:
        "Sort results by field (prefix with - for descending, e.g. -createdAt)",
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
    id: "41000500",
    label: "Snooze checkout",
    description: null,
    target: { kind: MonitorMuteTargetKind.Monitors, monitors: [{ id: "42" }] },
    schedule: {
      kind: MonitorMuteScheduleKind.OneTime,
      oneTime: {
        startTime: "2026-07-01T00:00:00Z",
        endTime: "2026-07-02T00:00:00Z",
      },
      recurring: null,
    },
    filter: null,
    startTime: "2026-07-01T00:00:00Z",
    endTime: "2026-07-02T00:00:00Z",
    createdBy: { id: "1" },
    createdAt: "2026-06-30T00:00:00Z",
    updatedBy: { id: "1" },
    updatedAt: "2026-06-30T00:00:00Z",
  },
  paginate: "offset",
  defaultLimit: DEFAULT_LIMIT,
  maxLimit: MAX_LIMIT,
  // Kept: `--limit 1.5` was never rejected locally.
  allowFractionalLimit: true,
  limitBrief: `Maximum number of mute rules to return (${MIN_LIMIT}-${MAX_LIMIT})`,
  deps: DEFAULT_DEPS,
  fetchPage,
  docs: {
    brief: "Search and list monitor mute rules in Observe",
  },
};

export const list = createListRunner(spec);

export const listCommand = defineListCommand(spec);
