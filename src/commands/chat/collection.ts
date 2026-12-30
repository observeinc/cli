import type { LocalContext } from "../../context";
import { loadConfig } from "../../lib/config";
import { renderAsCSV } from "../../lib/formatters/csv";
import { createColumnHelper, formatTable } from "../../lib/formatters/table";
import { listChats, type ListChatsQuery } from "../../rest/chat";
import {
  chatMetadata,
  chatOutput,
  reportChatError,
  terminalText,
  type OutputFlags,
} from "./output";

export type PaginationFlags = Pick<ListChatsQuery, "limit" | "offset">;

function parsePagination(value: string) {
  if (!/^[0-9]+$/.test(value)) {
    throw new Error("Value must be a non-negative integer");
  }
  // The API accepts int64; keep the digits exact and let the API enforce its range.
  return value;
}

export const paginationFlags = {
  limit: {
    kind: "parsed",
    parse: parsePagination,
    brief:
      "Maximum number of chats to return (a search returns 100 by default)",
    optional: true,
  },
  offset: {
    kind: "parsed",
    parse: parsePagination,
    brief:
      "Number of results to skip (a search reaches the 1000 most recent matches)",
    optional: true,
  },
} as const;

const column = createColumnHelper<ReturnType<typeof chatMetadata>>();
const cell = (text: string) => terminalText({ text, singleLine: true });
const columns = [
  column.accessor((chat) => cell(chat.id), { header: "ID" }),
  column.accessor((chat) => cell(chat.label ?? "-"), { header: "LABEL" }),
  column.accessor((chat) => cell(chat.summary ?? "-"), {
    header: "SUMMARY",
    flex: true,
  }),
  column.accessor((chat) => cell(chat.updatedAt), { header: "UPDATED" }),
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
    // The API rejects a nonzero offset without a limit when nothing else is set.
    const hasOffset = /[1-9]/.test(query.offset ?? "");
    const limit = query.limit ?? (hasOffset ? "100" : undefined);
    const { chats, meta } = await fetchChats({ config, ...query, limit });
    const rows = chats.map(chatMetadata);
    // A search has a negative total only when more than 1000 chats match.
    const total =
      meta.totalCount >= 0
        ? `${meta.totalCount} total`
        : "more than 1000 total";

    if (format === "json") {
      writer.write(JSON.stringify(rows, null, 2));
    } else if (format === "csv") {
      writer.write(renderAsCSV(rows));
    } else if (rows.length === 0) {
      const hint = hasOffset ? " Use a smaller --offset." : "";
      writer.warn(
        meta.totalCount === 0
          ? "No chats found."
          : `No chats on this page (${total}).${hint}`,
      );
    } else {
      writer.write(`Found ${rows.length} chat(s) (${total}):\n`);
      writer.write(formatTable(rows, columns));
    }
  } catch (error) {
    await reportChatError({ context, error });
  }
}
