import chalk from "chalk";
import { listIngestTokens } from "../../rest/ingest-token/list-ingest-tokens";
import type { IngestTokenResource } from "../../rest/generated";
import { loadConfig } from "../../lib/config";
import { celMatchesInsensitive } from "../../lib/cel";
import { formatDate } from "../../lib/formatters/date";
import {
  createListRunner,
  defineListCommand,
  type ColumnSpec,
  type ListCommandSpec,
  type ListKitFlags,
  type ListPage,
} from "../../lib/list-command";

const AVAILABLE_FIELDS = [
  "id",
  "name",
  "description",
  "status",
  "createdAt",
  "updatedAt",
  "firstUsed",
  "lastUsed",
  "lastIngest",
] as const;

type FieldName = (typeof AVAILABLE_FIELDS)[number];

const DEFAULT_FIELDS: FieldName[] = ["id", "name", "status", "updatedAt"];

interface ListIngestTokenFlags extends ListKitFlags {
  match?: string;
  expand?: boolean;
  fields?: FieldName[];
}

export interface ListIngestTokenDeps {
  loadConfig?: typeof loadConfig;
  listIngestTokens?: typeof listIngestTokens;
}

const formatUsed = (value: string | undefined) =>
  value ? formatDate(value) : "-";

/** The columns `--fields` can pick; they also give the header of an empty csv. */
const COLUMNS: ColumnSpec<IngestTokenResource>[] = [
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
    value: (row) => row.description || "-",
    table: { flex: true },
  },
  {
    key: "status",
    header: "STATUS",
    value: (row) => row.disabled,
    table: {
      format: (disabled: boolean) =>
        disabled ? chalk.yellow("disabled") : chalk.green("enabled"),
    },
  },
  {
    key: "createdAt",
    header: "CREATED",
    value: (row) => row.createdAt,
    table: { format: formatDate },
  },
  {
    key: "updatedAt",
    header: "UPDATED",
    value: (row) => row.updatedAt,
    table: { format: formatDate },
  },
  {
    key: "firstUsed",
    header: "FIRST USED",
    value: (row) => row.stats?.firstUsed,
    table: { format: formatUsed },
  },
  {
    key: "lastUsed",
    header: "LAST USED",
    value: (row) => row.stats?.lastUsed,
    table: { format: formatUsed },
  },
  {
    key: "lastIngest",
    header: "LAST INGEST",
    value: (row) => row.stats?.lastIngest,
    table: { format: formatUsed },
  },
];

const DEFAULT_DEPS: Required<ListIngestTokenDeps> = {
  loadConfig,
  listIngestTokens,
};

async function fetchPage(
  query: { limit: number; announce: () => void },
  flags: ListIngestTokenFlags,
  deps: Required<ListIngestTokenDeps>,
): Promise<ListPage<IngestTokenResource>> {
  const config = deps.loadConfig();
  query.announce();

  const response = await deps.listIngestTokens({
    config,
    filter: flags.match
      ? celMatchesInsensitive("name", flags.match)
      : undefined,
    expand: flags.expand,
    // Left out of the request when --offset is not given.
    offset: flags.offset,
    limit: query.limit,
  });

  const totalCount = response.meta.totalCount;
  return {
    rows: response.tokens,
    total: totalCount >= 0 ? totalCount : undefined,
  };
}

const MAX_LIMIT = 100;
const DEFAULT_LIMIT = 100;

function parseFields(value: string): FieldName[] {
  const fields = value.split(",").map((field) => field.trim()) as FieldName[];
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
  IngestTokenResource,
  ListIngestTokenFlags,
  Required<ListIngestTokenDeps>
> = {
  noun: "ingest token",
  experimental: true,
  columns: COLUMNS,
  tableKeys: (flags) => flags.fields ?? DEFAULT_FIELDS,
  flags: {
    match: {
      kind: "parsed",
      parse: String,
      brief: "Filter by name substring (case-insensitive)",
      optional: true,
    },
    expand: {
      kind: "boolean",
      brief:
        "Include usage stats; when expanded, missing stats means the token has never been used",
      optional: true,
    },
    fields: {
      kind: "parsed",
      parse: parseFields,
      brief: `Comma-separated list of fields: ${AVAILABLE_FIELDS.join(", ")}`,
      optional: true,
    },
  },
  exampleRow: {
    id: "ds1exampletoken",
    name: "checkout",
    description: "Checkout service",
    disabled: false,
    createdBy: { id: "1" },
    createdAt: "2026-01-01T00:00:00Z",
    updatedBy: { id: "1" },
    updatedAt: "2026-01-02T00:00:00Z",
  },
  paginate: "offset",
  defaultLimit: DEFAULT_LIMIT,
  maxLimit: MAX_LIMIT,
  deps: DEFAULT_DEPS,
  fetchPage,
  docs: {
    brief: "List ingest tokens",
    fullDescription: [
      "List one page of ingest tokens.",
      "",
      "Use --expand to include usage statistics. When --expand is set, a token",
      "without stats has never been used. Use --json to inspect the full stats",
      "time series or --fields firstUsed,lastUsed for a compact table.",
    ].join("\n"),
  },
};

export const list = createListRunner(spec);

export const listCommand = defineListCommand(spec);
