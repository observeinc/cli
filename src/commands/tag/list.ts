import chalk from "chalk";
import { listTags } from "../../rest/tag/list-tags";
import type { TagEntry } from "../../rest/types/tags";
import { celFuzzyContains, combineFilters } from "../../lib/cel";
import { loadConfig } from "../../lib/config";
import {
  createListRunner,
  defineListCommand,
  type ColumnSpec,
  type ListCommandSpec,
  type ListKitFlags,
  type ListPage,
} from "../../lib/list-command";

interface ListTagsFlags extends ListKitFlags {
  match?: string;
  "value-limit"?: number;
}

const DEFAULT_LIMIT = 10;
const MAX_LIMIT = 100;
const MIN_LIMIT = 1;

/** Base scope predicate: tag search only surfaces correlation tags. */
const CORRELATION_KIND_FILTER = 'kind == "Correlation"';

const COLUMNS: ColumnSpec<TagEntry>[] = [
  {
    key: "name",
    header: "TAG KEY",
    value: (row) => row.name,
    table: { format: (value: string) => chalk.yellow(value) },
  },
  {
    key: "values",
    header: "TAG VALUES",
    value: (row) => row.values.join(", "),
    table: { flex: true },
  },
];

export interface ListTagsDeps {
  loadConfig?: typeof loadConfig;
  listTags?: typeof listTags;
}

const DEFAULT_DEPS: Required<ListTagsDeps> = { loadConfig, listTags };

async function fetchPage(
  query: { limit: number; announce: () => void },
  flags: ListTagsFlags,
  deps: Required<ListTagsDeps>,
): Promise<ListPage<TagEntry>> {
  const config = deps.loadConfig();
  query.announce();

  // Search runs against the REST `/v1/tags` endpoint. Build the CEL filter
  // here (correlation-kind scope AND'd with an optional case-insensitive
  // fuzzy match on the tag name) so the REST helper stays a thin wrapper.
  const response = await deps.listTags({
    config,
    filter: combineFilters([
      CORRELATION_KIND_FILTER,
      flags.match ? celFuzzyContains("name", flags.match) : undefined,
    ]),
    limit: query.limit,
    valueLimit: flags["value-limit"],
  });

  return { rows: response.tags };
}

function parseValueLimit(value: string): number {
  const num = Number(value);
  if (isNaN(num) || num < MIN_LIMIT || num > MAX_LIMIT) {
    throw new Error(`Limit must be between ${MIN_LIMIT} and ${MAX_LIMIT}`);
  }
  return num;
}

const spec: ListCommandSpec<TagEntry, ListTagsFlags, Required<ListTagsDeps>> = {
  noun: "tag",
  status: "Searching for tags...",
  columns: COLUMNS,
  flags: {
    match: {
      kind: "parsed",
      parse: String,
      brief: "Search tags by keyword (case-insensitive substring)",
      optional: true,
    },
    "value-limit": {
      kind: "parsed",
      parse: parseValueLimit,
      brief: `Maximum number of tag values to show per tag (${MIN_LIMIT}-${MAX_LIMIT})`,
      optional: true,
    },
  },
  aliases: {
    m: "match",
  },
  exampleRow: { name: "service.name", values: ["checkout", "cart"] },
  paginate: "none",
  defaultLimit: DEFAULT_LIMIT,
  maxLimit: MAX_LIMIT,
  // Kept: `--limit 1.5` was never rejected locally.
  allowFractionalLimit: true,
  deps: DEFAULT_DEPS,
  fetchPage,
  docs: {
    brief: "Search for tags",
  },
};

export const list = createListRunner(spec);

export const listCommand = defineListCommand(spec);
