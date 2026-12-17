import chalk from "chalk";
import { listShares } from "../../rest/inbound-share/list-shares";
import {
  ExternalSharesHealthStatusEnum,
  ExternalSharesProviderType,
  type ExternalSharesShareListItem,
  ExternalSharesShareStateEnum,
} from "../../rest/generated";
import { loadConfig } from "../../lib/config";
import {
  createListRunner,
  defineListCommand,
  type ColumnSpec,
  type ListCommandSpec,
  type ListKitFlags,
  type ListPage,
} from "../../lib/list-command";
import { DEFAULT_LIMIT, MAX_LIMIT, MIN_LIMIT } from "./shared";
import { paginationHint } from "../apm/apm-utils";

interface ListSharesFlags extends ListKitFlags {
  state?: ExternalSharesShareStateEnum;
  health?: ExternalSharesHealthStatusEnum;
  sort?: string;
}

type Share = ExternalSharesShareListItem;

/**
 * Json and csv print the shares as returned; the columns are the table, and
 * the header of an empty csv.
 */
const COLUMNS: ColumnSpec<Share>[] = [
  {
    key: "id",
    header: "ID",
    value: (row) => row.id,
    table: { format: (value: string) => chalk.cyan(value) },
  },
  { key: "label", header: "LABEL", value: (row) => row.label },
  { key: "shareName", header: "SHARE", value: (row) => row.shareName },
  {
    key: "providerAccount",
    header: "PROVIDER",
    value: (row) => row.providerAccount,
    table: { format: (value: string) => chalk.dim(value) },
  },
  // The table splits the `status` object into two columns. Json and csv print
  // `status` as returned, so these keys name views, not fields.
  {
    key: "status.state",
    header: "STATE",
    value: (row) => row.status.state,
    in: { csv: false, json: false },
  },
  {
    key: "status.health",
    header: "HEALTH",
    value: (row) => row.status.health,
    in: { csv: false, json: false },
  },
  {
    key: "tableCount",
    header: "TABLES",
    value: (row) => row.tableCount,
    table: { value: (row) => String(row.tableCount) },
  },
];

const DEFAULT_DEPS = { loadConfig, listShares };

export type ListSharesDeps = Partial<typeof DEFAULT_DEPS>;

async function fetchPage(
  query: { limit: number; offset: number; announce: () => void },
  flags: ListSharesFlags,
  deps: typeof DEFAULT_DEPS,
): Promise<ListPage<Share>> {
  const config = deps.loadConfig();
  query.announce();
  const response = await deps.listShares({
    config,
    status: flags.state,
    healthStatus: flags.health,
    orderBy: flags.sort,
    limit: query.limit,
    offset: query.offset,
  });
  const rows = response.shares;
  const totalCount = response.meta.totalCount;
  return {
    rows,
    // Shown as returned, including -1, as the table always has.
    total: totalCount,
    // The table hint has always needed a full page, then either an unknown
    // total or rows left. Json and csv use the kit's rule, which also points
    // at the rest of a short page.
    tableNextOffset: paginationHint(
      { limit: query.limit, offset: query.offset, totalCount },
      rows.length,
    )
      ? query.offset + query.limit
      : null,
  };
}

const spec: ListCommandSpec<Share, ListSharesFlags, typeof DEFAULT_DEPS> = {
  noun: "share",
  experimental: true,
  docs: { brief: "List registered shares" },
  columns: COLUMNS,
  flags: {
    state: {
      kind: "enum",
      values: Object.values(ExternalSharesShareStateEnum),
      brief: "Only shares in this state",
      optional: true,
    },
    health: {
      kind: "enum",
      values: Object.values(ExternalSharesHealthStatusEnum),
      brief: "Only shares with this health",
      optional: true,
    },
    sort: {
      kind: "parsed",
      parse: String,
      brief: "Comma-separated fields to order by (prefix - for descending)",
      optional: true,
    },
  },
  aliases: { s: "sort" },
  exampleRow: {
    id: "41000100",
    shareName: "ORDERS_SHARE",
    label: "Orders share",
    providerType: ExternalSharesProviderType.Snowflake,
    providerAccount: "ACME.PROD",
    status: {
      state: ExternalSharesShareStateEnum.Active,
      health: ExternalSharesHealthStatusEnum.Healthy,
    },
    createdBy: { id: "1" },
    createdAt: "2026-10-01T00:00:00Z",
    updatedBy: { id: "1" },
    updatedAt: "2026-10-01T00:00:00Z",
    tableCount: 2,
  },
  paginate: "offset",
  defaultLimit: DEFAULT_LIMIT,
  maxLimit: MAX_LIMIT,
  limitBrief: `Maximum number of shares to return (${MIN_LIMIT}-${MAX_LIMIT})`,
  sort: {
    keys: ["id", "label", "shareName", "providerAccount"],
    uniqueKey: "id",
  },
  deps: DEFAULT_DEPS,
  fetchPage,
};

export const list = createListRunner(spec);

export const listCommand = defineListCommand(spec);
