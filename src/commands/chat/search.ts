import type { LocalContext } from "../../context";
import { defineCommand } from "../../lib/stricli-wrappers";
import {
  paginationFlags,
  showChats,
  type CollectionDeps,
  type PaginationFlags,
} from "./collection";
import { outputFlags, type OutputFlags } from "./output";

interface SearchFlags extends OutputFlags, PaginationFlags {
  startTime?: string;
  endTime?: string;
  alertId?: string;
  monitorId?: string;
  service?: string;
}

export async function search(
  this: LocalContext,
  flags: SearchFlags,
  query?: string,
  deps: CollectionDeps = {},
) {
  const { startTime, endTime, alertId, monitorId, service, limit, offset } =
    flags;
  await showChats({
    context: this,
    flags,
    query: {
      scope: "All",
      query,
      startTime,
      endTime,
      alertId,
      monitorId,
      serviceName: service,
      limit,
      offset,
    },
    deps,
  });
}

export const searchCommand = defineCommand({
  experimental: true,
  loader: async () => search,
  parameters: {
    positional: {
      kind: "tuple",
      parameters: [
        {
          placeholder: "query",
          brief: "Search text",
          parse: String,
          optional: true,
        },
      ],
    },
    flags: {
      startTime: {
        kind: "parsed",
        parse: String,
        brief: "Filter to chats updated at or after this RFC3339 timestamp",
        optional: true,
      },
      endTime: {
        kind: "parsed",
        parse: String,
        brief: "Filter to chats created at or before this RFC3339 timestamp",
        optional: true,
      },
      alertId: {
        kind: "parsed",
        parse: String,
        brief: "Filter by alert ID",
        optional: true,
      },
      monitorId: {
        kind: "parsed",
        parse: String,
        brief: "Filter by monitor ID (decimal integer)",
        optional: true,
      },
      service: {
        kind: "parsed",
        parse: String,
        brief: "Filter by exact service name",
        optional: true,
      },
      ...paginationFlags,
      ...outputFlags,
    },
  },
  docs: { brief: "Search chats you may view" },
});
