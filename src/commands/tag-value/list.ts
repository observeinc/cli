import chalk from "chalk";
import { listTagValues } from "../../rest/tag-value/list-tag-values";
import { TagKind, type TagValuePair } from "../../rest/types/tag-values";
import { TagValuesSearchMode } from "../../rest/generated";
import { loadConfig } from "../../lib/config";
import {
  createListRunner,
  defineListCommand,
  type ColumnSpec,
  type ListCommandSpec,
  type ListKitFlags,
  type ListPage,
} from "../../lib/list-command";

type SearchMode = "semantic" | "regex";

interface ListTagValuesFlags extends ListKitFlags {
  match?: string;
  mode?: SearchMode;
}

const DEFAULT_LIMIT = 25;
const MAX_LIMIT = 100;

const COLUMNS: ColumnSpec<TagValuePair>[] = [
  {
    key: "name",
    header: "TAG KEY",
    value: (row) => row.name,
    table: { format: (value: string) => chalk.yellow(value) },
  },
  {
    key: "value",
    header: "TAG VALUE",
    value: (row) => row.value,
    table: { flex: true },
  },
];

export interface ListTagValuesDeps {
  loadConfig?: typeof loadConfig;
  listTagValues?: typeof listTagValues;
}

const DEFAULT_DEPS: Required<ListTagValuesDeps> = {
  loadConfig,
  listTagValues,
};

async function fetchPage(
  query: { limit: number; announce: () => void },
  flags: ListTagValuesFlags,
  deps: Required<ListTagValuesDeps>,
): Promise<ListPage<TagValuePair>> {
  const config = deps.loadConfig();
  query.announce();

  // Search runs against the REST `/v1/tags/values` endpoint. The endpoint
  // requires a `query`, so resolve the match-all fallback and map `--mode`
  // onto the API enum here, keeping the REST helper a thin wrapper. With no
  // query the semantic backend has nothing to rank against, so fall back
  // to a match-all regex.
  const match = flags.match ?? "";
  const response = await deps.listTagValues({
    config,
    query: match !== "" ? match : ".*",
    mode:
      match !== "" && flags.mode !== "regex"
        ? TagValuesSearchMode.Semantic
        : TagValuesSearchMode.Regex,
    limit: query.limit,
  });

  return { rows: response.tagValuePairs };
}

const spec: ListCommandSpec<
  TagValuePair,
  ListTagValuesFlags,
  Required<ListTagValuesDeps>
> = {
  noun: "tag value",
  status: "Searching for tag values...",
  columns: COLUMNS,
  flags: {
    match: {
      kind: "parsed",
      parse: String,
      brief: "Search tag values by keyword or pattern",
      optional: true,
    },
    mode: {
      kind: "enum",
      values: ["semantic", "regex"],
      brief: "Search mode (default: semantic)",
      optional: true,
    },
  },
  aliases: {
    m: "match",
  },
  exampleRow: {
    name: "service.name",
    value: "checkout",
    kind: TagKind.Correlation,
  },
  paginate: "none",
  defaultLimit: DEFAULT_LIMIT,
  maxLimit: MAX_LIMIT,
  // Kept: `--limit 1.5` was never rejected locally.
  allowFractionalLimit: true,
  deps: DEFAULT_DEPS,
  fetchPage,
  docs: {
    brief: "Search for tag values",
  },
};

export const list = createListRunner(spec);

export const listCommand = defineListCommand(spec);
