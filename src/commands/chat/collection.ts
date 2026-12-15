import type { LocalContext } from "../../context";
import { loadConfig } from "../../lib/config";
import { renderAsCSV } from "../../lib/formatters/csv";
import { createColumnHelper, formatTable } from "../../lib/formatters/table";
import { parseNonNegativeInt } from "../../lib/parsers";
import { listChats, type ListChatsQuery } from "../../rest/chat";
import {
  chatMetadata,
  chatOutput,
  reportChatError,
  type OutputFlags,
} from "./output";

export type PaginationFlags = Pick<ListChatsQuery, "limit" | "offset">;

export const paginationFlags = {
  limit: {
    kind: "parsed",
    parse: parseNonNegativeInt,
    brief: "Maximum number of chats to return",
    optional: true,
  },
  offset: {
    kind: "parsed",
    parse: parseNonNegativeInt,
    brief: "Number of results to skip",
    optional: true,
  },
} as const;

const column = createColumnHelper<ReturnType<typeof chatMetadata>>();
const columns = [
  column.accessor((chat) => chat.id, { header: "ID" }),
  column.accessor((chat) => chat.label ?? "-", { header: "LABEL" }),
  column.accessor((chat) => chat.summary ?? "-", {
    header: "SUMMARY",
    flex: true,
  }),
  column.accessor((chat) => chat.updatedAt, { header: "UPDATED" }),
];

export interface CollectionDeps {
  loadConfig?: typeof loadConfig;
  listChats?: typeof listChats;
}

export async function showChats({
  context,
  flags,
  query,
  deps,
}: {
  context: LocalContext;
  flags: OutputFlags;
  query: ListChatsQuery;
  deps: CollectionDeps;
}) {
  const { loadConfig: load = loadConfig, listChats: fetchChats = listChats } =
    deps;
  const { format, writer } = chatOutput({ context, flags });
  try {
    const config = load();
    writer.info("Fetching chats...");
    const { chats, meta } = await fetchChats({ config, ...query });
    const rows = chats.map(chatMetadata);

    if (format === "json") {
      writer.write(JSON.stringify(rows, null, 2));
    } else if (format === "csv") {
      writer.write(renderAsCSV(rows));
    } else if (rows.length === 0) {
      writer.warn("No chats found.");
    } else {
      const total = meta.totalCount >= 0 ? ` (${meta.totalCount} total)` : "";
      writer.write(`Found ${rows.length} chat(s)${total}:\n`);
      writer.write(formatTable(rows, columns));
    }
  } catch (error) {
    await reportChatError({ context, error });
  }
}
