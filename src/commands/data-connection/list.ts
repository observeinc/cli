import {
  searchConnections,
  type GqlDataConnection,
} from "../../gql/connection/search-connections";
import { loadConfig } from "../../lib/config";
import {
  createListRunner,
  defineListCommand,
  type ColumnSpec,
  type ListCommandSpec,
  type ListKitFlags,
  type ListPage,
} from "../../lib/list-command";

interface ListConnectionsFlags extends ListKitFlags {
  match?: string;
  moduleId?: string;
}

const COLUMNS: ColumnSpec<GqlDataConnection>[] = [
  { key: "id", header: "ID", value: (row) => row.id },
  { key: "name", header: "NAME", value: (row) => row.name },
];

// The GraphQL call is not a dep: tests replace the module, not an injected function.
const DEFAULT_DEPS = { loadConfig };

export type ListConnectionsDeps = Partial<typeof DEFAULT_DEPS>;

async function fetchPage(
  query: { announce: () => void },
  flags: ListConnectionsFlags,
  deps: typeof DEFAULT_DEPS,
): Promise<ListPage<GqlDataConnection>> {
  const config = deps.loadConfig();
  query.announce();
  const rows = await searchConnections(config, {
    nameSubstring: flags.match,
    moduleId: flags.moduleId,
  });
  return { rows };
}

const spec: ListCommandSpec<
  GqlDataConnection,
  ListConnectionsFlags,
  typeof DEFAULT_DEPS
> = {
  noun: "data connection",
  docs: { brief: "List data connections" },
  experimental: true,
  columns: COLUMNS,
  flags: {
    match: {
      kind: "parsed",
      parse: String,
      brief: "Filter connections by name substring",
      optional: true,
    },
    moduleId: {
      kind: "parsed",
      parse: String,
      brief: "Filter connections by module ID",
      optional: true,
    },
  },
  aliases: { m: "match" },
  exampleRow: {
    id: "41000800",
    name: "aws-prod",
    workspaceId: "41000001",
    moduleID: "observeinc/connection/aws",
    version: "1.0.0",
    datasources: [],
  },
  // The API returns every matching connection, so there is no paging.
  paginate: "none",
  defaultFormat: "json",
  status: null,
  json: ({ rows }) => rows,
  deps: DEFAULT_DEPS,
  fetchPage,
};

export const list = createListRunner(spec);

export const listCommand = defineListCommand(spec);
