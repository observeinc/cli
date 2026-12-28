import {
  listDatastreams,
  type GqlDatastream,
} from "../../gql/datastream/list-datastreams";
import { loadConfig } from "../../lib/config";
import { filterByName } from "../../lib/filter";
import {
  createListRunner,
  defineListCommand,
  type ColumnSpec,
  type ListCommandSpec,
  type ListKitFlags,
  type ListPage,
} from "../../lib/list-command";

interface ListDatastreamsFlags extends ListKitFlags {
  match?: string;
}

const COLUMNS: ColumnSpec<GqlDatastream>[] = [
  { key: "id", header: "ID", value: (row) => row.id },
  { key: "name", header: "NAME", value: (row) => row.name },
];

// The GraphQL call is not a dep: tests replace the module, not an injected function.
const DEFAULT_DEPS = { loadConfig };

export type ListDatastreamsDeps = Partial<typeof DEFAULT_DEPS>;

async function fetchPage(
  query: { announce: () => void },
  flags: ListDatastreamsFlags,
  deps: typeof DEFAULT_DEPS,
): Promise<ListPage<GqlDatastream>> {
  const config = deps.loadConfig();
  query.announce();
  const result = await listDatastreams(config);
  return { rows: filterByName(result, flags.match) };
}

const spec: ListCommandSpec<
  GqlDatastream,
  ListDatastreamsFlags,
  typeof DEFAULT_DEPS
> = {
  noun: "datastream",
  docs: { brief: "List datastreams" },
  columns: COLUMNS,
  flags: {
    match: {
      kind: "parsed",
      parse: String,
      brief: "Filter datastreams by name substring (case-insensitive)",
      optional: true,
    },
  },
  exampleRow: {
    id: "41000700",
    name: "checkout",
    description: "Checkout service",
    disabled: false,
    directWrite: null,
  },
  // The API returns every datastream, so there is no paging.
  paginate: "none",
  defaultFormat: "json",
  status: null,
  json: ({ rows }) => rows,
  deps: DEFAULT_DEPS,
  fetchPage,
};

export const list = createListRunner(spec);

export const listCommand = defineListCommand(spec);
