import chalk from "chalk";
import { listDatasets } from "../../rest/dataset/list-datasets";
import type {
  DatasetListResponse,
  DatasetResource,
} from "../../rest/generated";
import {
  celFuzzyContains,
  celHasCorrelationTag,
  combineFilters,
} from "../../lib/cel";
import { loadConfig } from "../../lib/config";
import { formatApiError } from "../../lib/format-error";
import {
  createListRunner,
  defineListCommand,
  type ColumnSpec,
  type ListCommandSpec,
  type ListKitFlags,
  type ListPage,
} from "../../lib/list-command";

type SortField = "label" | "id" | "kind" | "updatedAt";

interface ListDatasetsFlags extends ListKitFlags {
  match?: string;
  /** Deprecated alias for `match`, kept for backwards compatibility. */
  label?: string;
  filter?: string;
  query?: string;
  correlationTagKey?: string;
  correlationTagValue?: string;
  sort?: SortField;
  fields?: FieldName[];
}

const AVAILABLE_FIELDS = ["id", "label", "kind", "description"] as const;

type FieldName = (typeof AVAILABLE_FIELDS)[number];

const DEFAULT_FIELDS: FieldName[] = ["id", "label", "kind"];

/**
 * The columns `--fields` can pick for the table. Json and csv print the
 * resources as returned; these columns also give the header of an empty csv.
 */
const COLUMNS: ColumnSpec<DatasetResource>[] = [
  {
    key: "id",
    header: "ID",
    value: (row) => row.id,
    table: { format: (value: string) => chalk.cyan(value) },
  },
  { key: "label", header: "NAME", value: (row) => row.label },
  {
    key: "kind",
    header: "KIND",
    value: (row) => row.kind,
    table: { format: (value: string) => chalk.dim(value) },
  },
  {
    key: "description",
    header: "DESCRIPTION",
    value: (row) => row.description,
    table: { flex: true },
  },
];

/**
 * Validates correlation-tag flag combinations: the two flags must be
 * supplied together (a value without a key has no meaning, and a key
 * without a value cannot build a `hasCorrelationTag()` predicate).
 */
export function validateDatasetFlags(flags: ListDatasetsFlags): void {
  if (flags.correlationTagValue != null && flags.correlationTagKey == null) {
    throw new Error("--correlation-tag-value requires --correlation-tag-key");
  }
  if (flags.correlationTagKey != null && flags.correlationTagValue == null) {
    throw new Error("--correlation-tag-key requires --correlation-tag-value");
  }
}

// The server returns at most this many datasets per request and silently
// reduces larger limits to it, so larger --limit values are fetched page by page.
const SERVER_PAGE_SIZE = 100;

// Semantic search (`query`) rejects offsets above this with a 400.
const MAX_SEMANTIC_OFFSET = 999;

/**
 * Reads `meta.hasMore` / `meta.nextOffset`. Servers that predate them return
 * neither, so `hasMore` comes back undefined and callers fall back to page
 * fullness.
 */
function readPagingMeta(meta: DatasetListResponse["meta"]) {
  const hasMore =
    "hasMore" in meta && typeof meta.hasMore === "boolean"
      ? meta.hasMore
      : undefined;
  const nextOffset =
    "nextOffset" in meta && typeof meta.nextOffset === "number"
      ? meta.nextOffset
      : null;
  return { hasMore, nextOffset };
}

/**
 * Offset of the page after this one, or undefined when no more datasets match.
 * Follows the server's `nextOffset` rather than assuming `pageOffset + pageLimit`;
 * page fullness is only a fallback for servers without `meta.hasMore`.
 */
function offsetAfterPage({
  meta,
  pageOffset,
  pageLimit,
  rowsReturned,
}: {
  meta: DatasetListResponse["meta"];
  pageOffset: number;
  pageLimit: number;
  rowsReturned: number;
}) {
  const { hasMore, nextOffset } = readPagingMeta(meta);
  if (hasMore === undefined) {
    return rowsReturned === pageLimit ? pageOffset + pageLimit : undefined;
  }
  return hasMore && nextOffset != null ? nextOffset : undefined;
}

// Backends are injected via the optional `deps` parameter so tests can swap
// in stubs without using `mock.module`, which is process-global in bun and
// leaks across test files.
const DEFAULT_DEPS = { loadConfig, listDatasets };

export type ListDatasetsDeps = Partial<typeof DEFAULT_DEPS>;

async function fetchPage(
  query: { limit: number; offset: number; announce: () => void },
  flags: ListDatasetsFlags,
  deps: typeof DEFAULT_DEPS,
): Promise<ListPage<DatasetResource>> {
  const config = deps.loadConfig();
  query.announce();
  const correlationTagKey = flags.correlationTagKey;
  const correlationTagValue = flags.correlationTagValue;

  // `--label` is the pre-GA name for `--match`; `--match` wins when both
  // are supplied.
  const match = flags.match ?? flags.label;

  const filter =
    combineFilters([
      match ? celFuzzyContains("label", match) : undefined,
      correlationTagKey != null && correlationTagValue != null
        ? celHasCorrelationTag(correlationTagKey, correlationTagValue)
        : undefined,
      flags.filter,
    ]) ?? "";

  // `query` (semantic search) and `filter` map 1:1 to the /v1/datasets
  // params and are combinable — `filter` narrows the ranked results. Note
  // the API ignores `orderBy` when `query` is set and returns
  // `meta.totalCount = -1`, which the summary treats as an unknown total.
  const datasets: DatasetResource[] = [];
  let totalCount = -1;
  let pageOffset = query.offset;
  let nextPageOffset: number | undefined;
  let lastHasMore: boolean | undefined;
  // The next offset the server itself gave, as opposed to the fullness guess.
  let serverCursor: number | undefined;
  let semanticCap = false;
  let failedPage: { offset: number; error: unknown } | undefined;
  for (let pageIndex = 0; datasets.length < query.limit; pageIndex++) {
    const pageLimit = Math.min(query.limit - datasets.length, SERVER_PAGE_SIZE);
    let response: DatasetListResponse;
    try {
      response = await deps.listDatasets({
        config,
        filter,
        query: flags.query,
        limit: pageLimit,
        offset: pageOffset,
        orderBy: flags.sort,
      });
    } catch (error) {
      if (pageIndex === 0) throw error;
      failedPage = { offset: pageOffset, error };
      nextPageOffset = undefined;
      serverCursor = undefined;
      break;
    }
    if (pageIndex === 0) totalCount = response.meta.totalCount;
    datasets.push(...response.datasets);

    const paging = readPagingMeta(response.meta);
    lastHasMore = paging.hasMore;
    serverCursor =
      paging.hasMore && paging.nextOffset != null
        ? paging.nextOffset
        : undefined;
    nextPageOffset = offsetAfterPage({
      meta: response.meta,
      pageOffset,
      pageLimit,
      rowsReturned: response.datasets.length,
    });
    if (nextPageOffset === undefined || response.datasets.length === 0) break;
    if (flags.query != null && nextPageOffset > MAX_SEMANTIC_OFFSET) {
      // No --offset hint: semantic search returns 400 past this offset.
      nextPageOffset = undefined;
      serverCursor = undefined;
      semanticCap = true;
      break;
    }
    pageOffset = nextPageOffset;
  }

  const page: ListPage<DatasetResource> = {
    rows: datasets,
    // `meta.totalCount = -1` signals "unknown" (set when `--query` is used);
    // only surface a true population total when the API reports one.
    total: totalCount >= 0 ? totalCount : undefined,
    // The table hint has always followed `nextPageOffset`, which falls back to
    // page fullness for servers without `meta.hasMore`. It was never shown
    // when no rows were listed.
    tableNextOffset: datasets.length === 0 ? null : (nextPageOffset ?? null),
    // Json and csv follow a real server cursor. Only a server without
    // `meta.hasMore` leaves the kit to work the next page out from the total
    // and the rows listed, instead of from page fullness. The semantic search
    // cap and a failed page never get a hint.
    nextOffset:
      failedPage || semanticCap
        ? null
        : (serverCursor ?? (lastHasMore === undefined ? undefined : null)),
  };
  if (failedPage) {
    const remaining = query.limit - datasets.length;
    page.failure =
      `Stopped after ${datasets.length} dataset(s): the request at --offset ${failedPage.offset} failed: ${await formatApiError(failedPage.error)}\n` +
      `Re-run with --offset ${failedPage.offset} --limit ${remaining} to fetch the rest.`;
  }
  return page;
}

const MAX_LIMIT = 1000;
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
  DatasetResource,
  ListDatasetsFlags,
  typeof DEFAULT_DEPS
> = {
  noun: "dataset",
  docs: { brief: "List datasets in Observe" },
  columns: COLUMNS,
  tableKeys: (flags: ListDatasetsFlags) => flags.fields ?? DEFAULT_FIELDS,
  flags: {
    match: {
      kind: "parsed",
      parse: String,
      brief: "Filter datasets by name substring (case-insensitive)",
      optional: true,
    },
    label: {
      kind: "parsed",
      parse: String,
      brief: "Deprecated alias for --match",
      optional: true,
      hidden: true,
    },
    filter: {
      kind: "parsed",
      parse: String,
      brief: "Filter datasets with a CEL expression",
      optional: true,
    },
    query: {
      kind: "parsed",
      parse: String,
      brief:
        "Search datasets by relevance (semantic search; ignores --sort, combinable with --filter)",
      optional: true,
    },
    correlationTagKey: {
      kind: "parsed",
      parse: String,
      brief:
        "Filter datasets by correlation tag key (must be paired with --correlation-tag-value)",
      optional: true,
    },
    correlationTagValue: {
      kind: "parsed",
      parse: String,
      brief:
        "Filter datasets by correlation tag value (requires --correlation-tag-key)",
      optional: true,
    },
    sort: {
      kind: "enum",
      values: ["label", "id", "kind", "updatedAt"],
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
    q: "query",
    s: "sort",
  },
  validate: validateDatasetFlags,
  exampleRow: {
    id: "41000001",
    label: "Logs/Application",
    description: "Application logs",
    icon: "",
    kind: "Event",
    primaryKey: [],
    correlationTags: [],
    isView: false,
    createdAt: "2026-01-01T00:00:00Z",
    updatedAt: "2026-01-02T00:00:00Z",
  } as unknown as DatasetResource,
  paginate: "offset",
  defaultLimit: DEFAULT_LIMIT,
  maxLimit: MAX_LIMIT,
  // Kept: `--limit 1.5` was never rejected locally.
  allowFractionalLimit: true,
  limitBrief: `Maximum number of datasets to return (${MIN_LIMIT}-${MAX_LIMIT}, fetched ${SERVER_PAGE_SIZE} per request)`,
  sort: { keys: ["label", "id", "kind", "updatedAt"], uniqueKey: "id" },
  deps: DEFAULT_DEPS,
  fetchPage,
};

export const list = createListRunner(spec);

export const listCommand = defineListCommand(spec);
