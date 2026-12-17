import chalk from "chalk";
import { listMonitors } from "../../rest/monitor/list-monitors";
import {
  MonitorAlertState,
  MonitorHealth,
  type MonitorListItem,
  MonitorMuteState,
  MonitorRollupStatus,
  MonitorRuleKind,
} from "../../rest/generated";
import { ruleKindColor } from "./monitor-utils";
import { loadConfig } from "../../lib/config";
import {
  createListRunner,
  defineListCommand,
  type ColumnSpec,
  type ListCommandSpec,
  type ListKitFlags,
  type ListPage,
} from "../../lib/list-command";

type SortField = "id" | "name" | "kind" | "disabled";

interface ListMonitorsFlags extends ListKitFlags {
  match?: string;
  kind?: MonitorRuleKind[];
  disabled?: boolean;
  sort?: SortField;
  fields?: FieldName[];
}

const MAX_LIMIT = 1000;
const MIN_LIMIT = 1;
const DEFAULT_LIMIT = 100;

const AVAILABLE_FIELDS = [
  "id",
  "name",
  "description",
  "ruleKind",
  "disabled",
] as const;

type FieldName = (typeof AVAILABLE_FIELDS)[number];

const DEFAULT_FIELDS: FieldName[] = ["id", "name", "ruleKind", "disabled"];

const RULE_KIND_ORDER: Record<string, number> = {
  [MonitorRuleKind.Count]: 0,
  [MonitorRuleKind.Promote]: 1,
  [MonitorRuleKind.Threshold]: 2,
  [MonitorRuleKind.Anomaly]: 3,
  [MonitorRuleKind.Composite]: 4,
};

function sortMonitors(
  monitors: MonitorListItem[],
  sort: SortField,
): MonitorListItem[] {
  return [...monitors].sort((a, b) => {
    switch (sort) {
      case "id":
        return Number(a.id) - Number(b.id);
      case "name":
        return a.name.localeCompare(b.name);
      case "kind":
        return (
          (RULE_KIND_ORDER[a.ruleKind] ?? 99) -
          (RULE_KIND_ORDER[b.ruleKind] ?? 99)
        );
      case "disabled":
        return Number(a.disabled) - Number(b.disabled);
    }
  });
}

/** The columns `--fields` can pick; they also give the header of an empty csv. */
const COLUMNS: ColumnSpec<MonitorListItem>[] = [
  { key: "id", header: "ID", value: (row) => row.id },
  { key: "name", header: "NAME", value: (row) => row.name },
  {
    key: "description",
    header: "DESCRIPTION",
    value: (row) => row.description ?? "-",
  },
  {
    key: "ruleKind",
    header: "KIND",
    value: (row) => row.ruleKind,
    table: { format: (value: MonitorRuleKind) => ruleKindColor(value) },
  },
  {
    key: "disabled",
    header: "DISABLED",
    value: (row) => row.disabled,
    table: {
      format: (value: boolean) =>
        value ? chalk.yellow("Yes") : chalk.dim("No"),
    },
  },
];

/** How many monitors matched before `--offset` and `--limit` were applied. */
interface MonitorEnvelope {
  totalBeforePaging: number;
}

export interface ListMonitorsDeps {
  loadConfig?: typeof loadConfig;
  listMonitors?: typeof listMonitors;
}

const DEFAULT_DEPS: Required<ListMonitorsDeps> = { loadConfig, listMonitors };

async function fetchPage(
  query: { limit: number; offset: number; announce: () => void },
  flags: ListMonitorsFlags,
  deps: Required<ListMonitorsDeps>,
): Promise<ListPage<MonitorListItem, MonitorEnvelope>> {
  const config = deps.loadConfig();
  query.announce();

  let monitors = await deps.listMonitors({
    config,
    nameSubstring: flags.match,
  });

  if (flags.kind) {
    const filterKinds = flags.kind;
    monitors = monitors.filter((m) => filterKinds.includes(m.ruleKind));
  }

  if (flags.disabled != null) {
    monitors = monitors.filter((m) => m.disabled === flags.disabled);
  }

  if (flags.sort) {
    monitors = sortMonitors(monitors, flags.sort);
  }

  const limit = query.limit;
  const start = query.offset;
  const totalBeforePaging = monitors.length;
  monitors = monitors.slice(start, start + limit);

  return { rows: monitors, envelope: { totalBeforePaging } };
}

const VALID_KINDS = Object.values(MonitorRuleKind);

function parseKind(value: string): MonitorRuleKind[] {
  return value.split(",").map((k) => {
    const normalized = VALID_KINDS.find(
      (v) => v.toLowerCase() === k.trim().toLowerCase(),
    );
    if (!normalized) {
      throw new Error(
        `Invalid kind: "${k.trim()}". Available kinds: ${VALID_KINDS.join(", ")}`,
      );
    }
    return normalized;
  });
}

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

const spec: ListCommandSpec<
  MonitorListItem,
  ListMonitorsFlags,
  Required<ListMonitorsDeps>,
  MonitorEnvelope
> = {
  noun: "monitor",
  experimental: true,
  status: "Searching monitors...",
  columns: COLUMNS,
  tableKeys: (flags) => flags.fields ?? DEFAULT_FIELDS,
  // The count is every match, not just the page shown.
  summary: ({ rows, page }) =>
    chalk.green(
      `Found ${page.envelope?.totalBeforePaging ?? rows.length} monitor(s):\n`,
    ),
  exampleEnvelope: (rows) => ({ totalBeforePaging: rows.length }),
  flags: {
    match: {
      kind: "parsed",
      parse: String,
      brief: "Search monitors by name substring",
      optional: true,
    },
    kind: {
      kind: "parsed",
      parse: parseKind,
      brief: `Filter by rule kind(s): ${VALID_KINDS.join(", ")}`,
      optional: true,
    },
    disabled: {
      kind: "boolean",
      brief:
        "Filter by disabled status (--disabled shows only disabled, --no-disabled shows only enabled)",
      optional: true,
    },
    sort: {
      kind: "enum",
      values: ["id", "name", "kind", "disabled"],
      brief: "Sort results by field",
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
    id: "41000200",
    name: "High CPU",
    label: "High CPU",
    description: null,
    disabled: false,
    ruleKind: MonitorRuleKind.Threshold,
    monitorVersion: "1",
    createdBy: { id: "1" },
    createdAt: "2026-01-01T00:00:00Z",
    updatedBy: { id: "1" },
    updatedAt: "2026-01-02T00:00:00Z",
    disabledDetail: null,
    scheduled: false,
    rollupStatus: MonitorRollupStatus.Running,
    health: MonitorHealth.Running,
    governorState: null,
    alertState: MonitorAlertState.Never,
    aiTriagingMode: null,
    muteState: MonitorMuteState.NotMuted,
    mutedUntil: null,
    muteCount: 0,
    lastErrorTime: null,
    lastAlarmTime: null,
    lastWarnTime: null,
    managedBy: null,
    objectTags: {},
  },
  // The flag has no default, so an omitted --limit stays omitted, as before;
  // the page size is still `defaultLimit`.
  paginate: () => "offset",
  defaultLimit: DEFAULT_LIMIT,
  maxLimit: MAX_LIMIT,
  // Kept: `--limit 1.5` was never rejected locally.
  allowFractionalLimit: true,
  limitBrief: `Maximum monitors to return (${MIN_LIMIT}-${MAX_LIMIT}, default ${DEFAULT_LIMIT})`,
  deps: DEFAULT_DEPS,
  fetchPage,
  docs: {
    brief: "Search and list monitors in Observe",
  },
};

export const list = createListRunner(spec);

export const listCommand = defineListCommand(spec);
