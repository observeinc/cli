import chalk from "chalk";
import { listSourceDatasets } from "../../rest/source-dataset/list-source-datasets";
import {
  DatasetAccelerationState,
  DatasetAccelerationType,
  DatasetContentType,
  DatasetStorage,
  type SourceDatasetResource,
  SourceDatasetIngestStatus,
  SourceDatasetKindRead,
  SourceDatasetSchemaTypeRead,
} from "../../rest/generated";
import { celFuzzyContains, combineFilters } from "../../lib/cel";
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

interface ListSourceDatasetsFlags extends ListKitFlags {
  match?: string;
  filter?: string;
  sort?: string;
  expand?: boolean;
  fields?: FieldName[];
}

const SORT_FIELDS = ["label", "id", "createdAt", "updatedAt"] as const;

const AVAILABLE_FIELDS = [
  "id",
  "label",
  "type",
  "storage",
  "status",
  "description",
  "createdAt",
  "updatedAt",
  "observationsLastHour",
  "bytesLastHour",
  "lastIngest",
] as const;

type FieldName = (typeof AVAILABLE_FIELDS)[number];

const DEFAULT_FIELDS: FieldName[] = [
  "id",
  "label",
  "type",
  "status",
  "description",
];

const INGEST_STATS_FIELDS: ReadonlySet<FieldName> = new Set([
  "observationsLastHour",
  "bytesLastHour",
  "lastIngest",
]);

/** The columns `--fields` can pick; they also give the header of an empty csv. */
const COLUMNS: ColumnSpec<SourceDatasetResource>[] = [
  {
    key: "id",
    header: "ID",
    value: (row) => row.id,
    table: { format: (value: string) => chalk.cyan(value) },
  },
  { key: "label", header: "NAME", value: (row) => row.label },
  {
    key: "type",
    header: "TYPE",
    value: (row) => row.dataSource.ingest?.schemaType ?? "",
    table: { format: (value: string) => chalk.dim(value) },
  },
  {
    key: "storage",
    header: "STORAGE",
    value: (row) => row.dataSource.ingest?.storage ?? "",
  },
  { key: "status", header: "STATUS", value: (row) => row.ingestStatus },
  {
    key: "description",
    header: "DESCRIPTION",
    value: (row) => row.description ?? "",
    table: { flex: true },
  },
  { key: "createdAt", header: "CREATED", value: (row) => row.createdAt },
  { key: "updatedAt", header: "UPDATED", value: (row) => row.updatedAt },
  {
    key: "observationsLastHour",
    header: "OBSERVATIONS (1H)",
    value: (row) => String(row.ingestStats?.observationsLastHour ?? "-"),
  },
  {
    key: "bytesLastHour",
    header: "BYTES (1H)",
    value: (row) => String(row.ingestStats?.bytesLastHour ?? "-"),
  },
  {
    key: "lastIngest",
    header: "LAST INGEST",
    value: (row) => row.ingestStats?.lastIngest ?? "-",
  },
];

export interface ListSourceDatasetsDeps {
  loadConfig?: typeof loadConfig;
  listSourceDatasets?: typeof listSourceDatasets;
}

const DEFAULT_DEPS: Required<ListSourceDatasetsDeps> = {
  loadConfig,
  listSourceDatasets,
};

async function fetchPage(
  query: { limit: number; announce: () => void },
  flags: ListSourceDatasetsFlags,
  deps: Required<ListSourceDatasetsDeps>,
): Promise<ListPage<SourceDatasetResource>> {
  const config = deps.loadConfig();
  query.announce();

  const filter = combineFilters([
    flags.match ? celFuzzyContains("label", flags.match) : undefined,
    flags.filter,
  ]);

  const fieldNames = flags.fields ?? DEFAULT_FIELDS;
  const wantsIngestStats = fieldNames.some((f) => INGEST_STATS_FIELDS.has(f));

  const response = await deps.listSourceDatasets({
    config,
    filter,
    orderBy: flags.sort,
    limit: query.limit,
    // Left out of the request when --offset is not given.
    offset: flags.offset,
    expand: flags.expand ?? (wantsIngestStats ? true : undefined),
  });

  const totalCount = response.meta.totalCount;
  return {
    rows: response.sourceDatasets,
    total: totalCount >= 0 ? totalCount : undefined,
  };
}

// The API caps a page at 100 without an error.
const MAX_LIMIT = 100;
const DEFAULT_LIMIT = 100;

const spec: ListCommandSpec<
  SourceDatasetResource,
  ListSourceDatasetsFlags,
  Required<ListSourceDatasetsDeps>
> = {
  noun: "source dataset",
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
      brief: 'Filter with a CEL expression (e.g. label.matches("^Logs/"))',
      optional: true,
    },
    sort: {
      kind: "parsed",
      parse: makeSortFieldParser(SORT_FIELDS),
      brief: `Sort results by field: ${SORT_FIELDS.join(", ")} (default label; prefix with - for descending, e.g. --sort=-updatedAt)`,
      optional: true,
    },
    expand: {
      kind: "boolean",
      brief:
        "Include ingest stats for the last hour (set for you when --fields asks for one)",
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
    id: "41000001",
    label: "Logs/checkout",
    isSource: true,
    description: "checkout logs",
    icon: null,
    objectTags: {},
    contentType: DatasetContentType.Log,
    correlationTags: [],
    fieldList: [],
    dataSource: {
      kind: SourceDatasetKindRead.Ingest,
      ingest: {
        storage: DatasetStorage.Native,
        schemaType: SourceDatasetSchemaTypeRead.OtelLogs,
        iceberg: null,
        metadataDataset: null,
      },
      shareIn: null,
    },
    dataRetentionDays: null,
    effectiveDataRetentionDays: 30,
    accelerationType: DatasetAccelerationType.InsertOnly,
    accelerationState: DatasetAccelerationState.Accelerated,
    ingestStatus: SourceDatasetIngestStatus.Receiving,
    sharedSourceDatasets: [],
    createdBy: { id: "1" },
    updatedBy: { id: "1" },
    createdAt: "2026-10-01T00:00:00Z",
    updatedAt: "2026-10-01T00:00:00Z",
  },
  paginate: "offset",
  defaultLimit: DEFAULT_LIMIT,
  maxLimit: MAX_LIMIT,
  deps: DEFAULT_DEPS,
  fetchPage,
  docs: {
    brief: "List source datasets",
  },
};

export const list = createListRunner(spec);

export const listCommand = defineListCommand(spec);
