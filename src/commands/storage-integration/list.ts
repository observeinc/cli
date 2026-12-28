import chalk from "chalk";
import { listStorageIntegrations } from "../../rest/storage-integration/list-storage-integrations";
import {
  type StorageIntegrationResource,
  StorageIntegrationStorageProvider,
  StorageIntegrationType,
} from "../../rest/generated";
import { celMatchesInsensitive, combineFilters } from "../../lib/cel";
import { loadConfig } from "../../lib/config";
import { makeFieldListParser, makeSortFieldParser } from "../../lib/parsers";
import {
  createListRunner,
  defineListCommand,
  type ColumnSpec,
  type ListCommandSpec,
  type ListKitFlags,
  type ListPage,
} from "../../lib/list-command";

interface ListStorageIntegrationsFlags extends ListKitFlags {
  match?: string;
  filter?: string;
  sort?: string;
  expand?: boolean;
  fields?: FieldName[];
}

const SORT_FIELDS = ["id", "name", "createdAt", "updatedAt"] as const;

const AVAILABLE_FIELDS = [
  "id",
  "name",
  "type",
  "provider",
  "createdAt",
  "updatedAt",
] as const;

type FieldName = (typeof AVAILABLE_FIELDS)[number];

const DEFAULT_FIELDS: FieldName[] = ["id", "name", "type", "provider"];

/** The columns `--fields` can pick; they also give the header of an empty csv. */
const COLUMNS: ColumnSpec<StorageIntegrationResource>[] = [
  {
    key: "id",
    header: "ID",
    value: (row) => row.id,
    table: { format: (value: string) => chalk.cyan(value) },
  },
  { key: "name", header: "NAME", value: (row) => row.name },
  {
    key: "type",
    header: "TYPE",
    value: (row) => row.type,
    table: { format: (value: string) => chalk.dim(value) },
  },
  { key: "provider", header: "PROVIDER", value: (row) => row.storageProvider },
  { key: "createdAt", header: "CREATED", value: (row) => row.createdAt },
  { key: "updatedAt", header: "UPDATED", value: (row) => row.updatedAt },
];

export interface ListStorageIntegrationsDeps {
  loadConfig?: typeof loadConfig;
  listStorageIntegrations?: typeof listStorageIntegrations;
}

const DEFAULT_DEPS: Required<ListStorageIntegrationsDeps> = {
  loadConfig,
  listStorageIntegrations,
};

async function fetchPage(
  query: { limit: number; announce: () => void },
  flags: ListStorageIntegrationsFlags,
  deps: Required<ListStorageIntegrationsDeps>,
): Promise<ListPage<StorageIntegrationResource>> {
  const config = deps.loadConfig();
  query.announce();

  // name.matches is a documented filter; lowerAscii() is not, so use the
  // (?i) matches helper rather than celFuzzyContains.
  const filter = combineFilters([
    flags.match ? celMatchesInsensitive("name", flags.match) : undefined,
    flags.filter,
  ]);

  const response = await deps.listStorageIntegrations({
    config,
    filter,
    orderBy: flags.sort,
    limit: query.limit,
    // Left out of the request when --offset is not given.
    offset: flags.offset,
    expand: flags.expand,
  });

  const totalCount = response.meta.totalCount;
  return {
    rows: response.storageIntegrations,
    total: totalCount >= 0 ? totalCount : undefined,
  };
}

// The API caps a page at 100 without an error.
const MAX_LIMIT = 100;
const DEFAULT_LIMIT = 100;

const spec: ListCommandSpec<
  StorageIntegrationResource,
  ListStorageIntegrationsFlags,
  Required<ListStorageIntegrationsDeps>
> = {
  noun: "storage integration",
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
    filter: {
      kind: "parsed",
      parse: String,
      brief: 'Filter with a CEL expression (e.g. type == "Iceberg")',
      optional: true,
    },
    sort: {
      kind: "parsed",
      parse: makeSortFieldParser(SORT_FIELDS),
      brief: `Sort results by field: ${SORT_FIELDS.join(", ")} (default id; prefix with - for descending, e.g. --sort=-createdAt)`,
      optional: true,
    },
    expand: {
      kind: "boolean",
      brief: "Include user details on createdBy and updatedBy",
      optional: true,
    },
    fields: {
      kind: "parsed",
      parse: makeFieldListParser(AVAILABLE_FIELDS),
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
    id: "41000600",
    createdBy: { id: "1" },
    createdAt: "2026-10-01T00:00:00Z",
    updatedBy: { id: "1" },
    updatedAt: "2026-10-01T00:00:00Z",
    name: "lake",
    type: StorageIntegrationType.Iceberg,
    storageProvider: StorageIntegrationStorageProvider.S3,
    awsConfig: null,
  },
  paginate: "offset",
  defaultLimit: DEFAULT_LIMIT,
  maxLimit: MAX_LIMIT,
  deps: DEFAULT_DEPS,
  fetchPage,
  docs: {
    brief: "List storage integrations",
  },
};

export const list = createListRunner(spec);

export const listCommand = defineListCommand(spec);
