import type { LocalContext } from "../../context";
import { loadConfig } from "../../lib/config";
import { renderAsCSV } from "../../lib/formatters/csv";
import { renderObject } from "../../lib/formatters/object";
import { parseNonNegativeInt } from "../../lib/parsers";
import { defineCommand } from "../../lib/stricli-wrappers";
import { getChat } from "../../rest/chat";
import {
  chatMetadata,
  chatOutput,
  outputFlags,
  reportChatError,
  terminalMetadata,
  terminalText,
  type OutputFlags,
} from "./output";

interface ViewFlags extends OutputFlags {
  maxMessages?: number;
}

export async function view(
  this: LocalContext,
  flags: ViewFlags,
  chatId: string,
  deps: {
    loadConfig?: typeof loadConfig;
    getChat?: typeof getChat;
  } = {},
) {
  const { loadConfig: load = loadConfig, getChat: fetchChat = getChat } = deps;
  const { format, writer } = chatOutput({ context: this, flags });
  try {
    const config = load();
    writer.info("Fetching chat...");
    const chat = await fetchChat({ config, id: chatId });
    const metadata = chatMetadata(chat);
    const messages = (chat.messages ?? [])
      .slice(0, flags.maxMessages)
      .map(({ role, indexedText }) => ({
        role: role ?? "unknown",
        indexedText: indexedText ?? "",
      }));

    if (format === "json") {
      writer.write(JSON.stringify({ ...metadata, messages }, null, 2));
    } else if (format === "csv") {
      writer.write(renderAsCSV({ ...metadata, messages }));
    } else {
      renderObject(terminalMetadata(metadata), (line) => writer.write(line), {
        title: "Chat",
      });
      if (!chat.messages?.length) writer.info("No messages found.");
      for (const { role, indexedText } of messages) {
        const label = terminalText({ text: role, singleLine: true });
        writer.write(`${label}: ${terminalText({ text: indexedText })}`);
      }
    }
  } catch (error) {
    await reportChatError({ context: this, error });
  }
}

export const viewCommand = defineCommand({
  experimental: true,
  loader: async () => view,
  parameters: {
    positional: {
      kind: "tuple",
      parameters: [{ placeholder: "chatId", brief: "Chat ID", parse: String }],
    },
    flags: {
      maxMessages: {
        kind: "parsed",
        parse: parseNonNegativeInt,
        brief: "Show only the first N messages",
        optional: true,
      },
      ...outputFlags,
    },
  },
  docs: { brief: "View a chat and its messages" },
});
