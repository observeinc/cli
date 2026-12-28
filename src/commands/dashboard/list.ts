import chalk from "chalk";
import { listDashboards } from "../../rest/dashboard/list-dashboards";
import {
  type DashboardResource,
  DashboardResourceSchemaVersion,
  DashboardResourceVisibility,
} from "../../rest/generated";
import { celMatchesInsensitive, combineFilters } from "../../lib/cel";
import { loadConfig } from "../../lib/config";
import {
  createListRunner,
  defineListCommand,
  type ColumnSpec,
  type ListCommandSpec,
  type ListKitFlags,
  type ListPage,
} from "../../lib/list-command";

/** Flag-friendly spelling of the generated enum, so the two cannot drift. */
type Visibility = `${DashboardResourceVisibility}`;

const VISIBILITY_VALUES = Object.values(DashboardResourceVisibility);

type SortField =
  | "id"
  | "name"
  | "description"
  | "visibility"
  | "createdAt"
  | "updatedAt";

const SORT_FIELDS: SortField[] = [
  "id",
  "name",
  "description",
  "visibility",
  "createdAt",
  "updatedAt",
];

interface ListDashboardsFlags extends ListKitFlags {
  match?: string;
  filter?: string;
  visibility?: Visibility;
  sort?: SortField;
  fields?: FieldName[];
}

const AVAILABLE_FIELDS = [
  "id",
  "name",
  "description",
  "visibility",
  "createdAt",
  "updatedAt",
] as const;

type FieldName = (typeof AVAILABLE_FIELDS)[number];

const DEFAULT_FIELDS: FieldName[] = ["id", "name", "visibility", "updatedAt"];

/**
 * The columns `--fields` can pick for the table. Json and csv print the
 * dashboards as returned; these columns also give the header of an empty csv.
 */
const COLUMNS: ColumnSpec<DashboardResource>[] = [
  {
    key: "id",
    header: "ID",
    value: (row) => row.id,
    table: { format: (value: string) => chalk.cyan(value) },
  },
  { key: "name", header: "NAME", value: (row) => row.name },
  {
    key: "description",
    header: "DESCRIPTION",
    value: (row) => row.description,
    table: { value: (row) => row.description ?? "-", flex: true },
  },
  {
    key: "visibility",
    header: "VISIBILITY",
    value: (row) => row.visibility,
    table: {
      format: (value: DashboardResourceVisibility) =>
        value === DashboardResourceVisibility.Hidden
          ? chalk.yellow(value)
          : chalk.dim(value),
    },
  },
  { key: "createdAt", header: "CREATED", value: (row) => row.createdAt },
  { key: "updatedAt", header: "UPDATED", value: (row) => row.updatedAt },
];

const DEFAULT_DEPS = { loadConfig, listDashboards };

export type ListDashboardsDeps = Partial<typeof DEFAULT_DEPS>;

async function fetchPage(
  query: { limit: number; offset: number; announce: () => void },
  flags: ListDashboardsFlags,
  deps: typeof DEFAULT_DEPS,
): Promise<ListPage<DashboardResource>> {
  const config = deps.loadConfig();
  query.announce();

  // The dashboard filter grammar documents `matches()` but not
  // `.lowerAscii()`, so `--match` uses the case-insensitive regex helper
  // rather than the fuzzy-contains builder used by `dataset list`.
  const filter = combineFilters([
    flags.match ? celMatchesInsensitive("name", flags.match) : undefined,
    flags.visibility ? `visibility == "${flags.visibility}"` : undefined,
    flags.filter,
  ]);

  const response = await deps.listDashboards({
    config,
    filter,
    orderBy: flags.sort,
    limit: query.limit,
    offset: query.offset,
  });

  const dashboards = response.dashboards;
  const totalCount = response.meta.totalCount;
  const total = totalCount >= 0 ? totalCount : undefined;

  // Omitted items still consume slots in the page, so count them here;
  // otherwise a page filled with unreadable dashboards looks empty and the
  // user is told there is nothing left to fetch.
  const consumed = dashboards.length + response.errors.length;
  const full = consumed === query.limit;

  return {
    rows: dashboards,
    // `meta.totalCount` is -1 when the API cannot compute a population total.
    total,
    // The table hint has always been shown for a full page, whatever the total.
    tableNextOffset: full ? query.offset + query.limit : null,
    // Json and csv follow the total when there is one, so a full last page
    // gets no hint and a short page with more behind it does. The omitted
    // items count as consumed slots either way.
    nextOffset:
      total !== undefined
        ? consumed > 0 && query.offset + consumed < total
          ? query.offset + consumed
          : null
        : full
          ? query.offset + query.limit
          : null,
    // Items the API could not return. Always report them, including in
    // json/csv mode, so a short page isn't mistaken for a complete one.
    diagnostics: response.errors.map(
      (item) => `Dashboard ${item.id} omitted (${item.type}): ${item.message}`,
    ),
  };
}

// The dashboards endpoint caps a page at 100 items.
const MAX_LIMIT = 100;
const MIN_LIMIT = 1;
const DEFAULT_LIMIT = 100;

const availableFieldsSet: ReadonlySet<string> = new Set(AVAILABLE_FIELDS);

function isFieldName(value: string): value is FieldName {
  return availableFieldsSet.has(value);
}

function parseFields(value: string) {
  return value.split(",").map((f) => {
    const field = f.trim();
    if (!isFieldName(field)) {
      throw new Error(
        `Invalid field: "${field}". Available fields: ${AVAILABLE_FIELDS.join(", ")}`,
      );
    }
    return field;
  });
}

const spec: ListCommandSpec<
  DashboardResource,
  ListDashboardsFlags,
  typeof DEFAULT_DEPS
> = {
  noun: "dashboard",
  experimental: true,
  columns: COLUMNS,
  tableKeys: (flags) => flags.fields ?? DEFAULT_FIELDS,
  flags: {
    match: {
      kind: "parsed",
      parse: String,
      brief: "Filter dashboards by name substring (case-insensitive)",
      optional: true,
    },
    filter: {
      kind: "parsed",
      parse: String,
      brief: "Filter dashboards with a CEL expression",
      optional: true,
    },
    visibility: {
      kind: "enum",
      values: VISIBILITY_VALUES,
      brief: "Filter dashboards by visibility",
      optional: true,
    },
    sort: {
      kind: "enum",
      values: SORT_FIELDS,
      brief: "Sort results by field",
      optional: true,
    },
    fields: {
      kind: "parsed",
      parse: parseFields,
      brief: `Comma-separated list of fields to display (${AVAILABLE_FIELDS.join(", ")})`,
      optional: true,
    },
  },
  aliases: {
    m: "match",
    f: "filter",
    s: "sort",
  },
  exampleRow: {
    id: "41217002",
    schemaVersion: DashboardResourceSchemaVersion.NUMBER_2,
    name: "Service overview",
    description: null,
    createdAt: "2026-01-01T00:00:00Z",
    updatedAt: "2026-01-02T00:00:00Z",
    createdBy: { id: "1", label: "Ada Lovelace" },
    updatedBy: { id: "1", label: "Ada Lovelace" },
    managedBy: null,
    visibility: DashboardResourceVisibility.Listed,
    objectTags: {},
    definition: null,
  },
  paginate: "offset",
  defaultLimit: DEFAULT_LIMIT,
  maxLimit: MAX_LIMIT,
  // Kept: `--limit 1.5` was never rejected locally.
  allowFractionalLimit: true,
  limitBrief: `Maximum number of dashboards to return (${MIN_LIMIT}-${MAX_LIMIT})`,
  sort: { keys: SORT_FIELDS, uniqueKey: "id" },
  deps: DEFAULT_DEPS,
  fetchPage,
  docs: {
    brief: "List dashboards",
    fullDescription: [
      "List dashboards in Observe.",
      "",
      "List items carry envelope metadata only; `definition` is null.",
      "Use 'observe dashboard view <id>' for the full document.",
      "",
      "-m/--match matches a name substring, case-insensitively. -f/--filter",
      "takes a raw CEL expression for anything --match cannot express, and the",
      "two are AND-ed when both are given.",
      "",
      "Filterable with --filter: id, name, description, visibility, createdAt,",
      "updatedAt, createdBy.id, updatedBy.id, managedBy.id, objectTags,",
      "parameters.correlationTags, parameters.resources.ids/names,",
      "queries.inputs.ids/names, datasetFilter.id/name.",
      "",
      "Examples:",
      "  observe dashboard list -m kubernetes",
      "    # names containing 'kubernetes'",
      "  observe dashboard list -f 'name.matches(\"(?i)^prod\")'",
      "    # names starting with 'prod'",
      "  observe dashboard list -f 'createdBy.id == 2386'",
      "    # dashboards created by one user (id is an int in CEL)",
      '  observe dashboard list -f \'"Team" in objectTags && "Frontend" in objectTags["Team"]\'',
      "    # tagged Team=Frontend; guard the key, as a missing one errors",
      "  observe dashboard list -f '42908111 in queries.inputs.ids'",
      "    # dashboards querying a given dataset (ids are ints in CEL)",
      "  observe dashboard list -m checkout -f 'visibility == \"Hidden\"'",
      "    # both, AND-ed together",
    ].join("\n"),
  },
};

export const list = createListRunner(spec);

export const listCommand = defineListCommand(spec);
