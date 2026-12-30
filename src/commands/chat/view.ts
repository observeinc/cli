import type { LocalContext } from "../../context";
import { loadConfig } from "../../lib/config";
import { renderAsCSV } from "../../lib/formatters/csv";
import { renderObject } from "../../lib/formatters/object";
import { parseNonNegativeInt } from "../../lib/parsers";
import { defineCommand } from "../../lib/stricli-wrappers";
import { getChat, type ChatMessage } from "../../rest/chat";
import {
  chatMetadata,
  chatOutput,
  outputFlags,
  reportChatError,
  terminalMetadata,
  terminalText,
  type OutputFlags,
} from "./output";

/**
 * The text parts of a message. Tool, reasoning and file parts are left out, and
 * indexedText is not used beside them because it may repeat their content.
 */
function messageText({ indexedText, parts = [] }: ChatMessage) {
  if (indexedText?.trim() && parts.every(({ type }) => type === "text")) {
    return indexedText;
  }
  return parts
    .flatMap(({ type, text }) =>
      type === "text" && typeof text === "string" ? [text] : [],
    )
    .join("\n");
}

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
    const textMessages = (chat.messages ?? [])
      .map((message) => ({
        role: message.role ?? "unknown",
        text: messageText(message),
      }))
      .filter(({ text }) => text.trim() !== "");
    const messages = textMessages.slice(0, flags.maxMessages);

    if (format === "json") {
      writer.write(JSON.stringify({ ...metadata, messages }, null, 2));
    } else if (format === "csv") {
      writer.write(renderAsCSV({ ...metadata, messages }));
    } else {
      renderObject(terminalMetadata(metadata), (line) => writer.write(line), {
        title: "Chat",
      });
      if (!textMessages.length) writer.info("No text messages found.");
      for (const { role, text } of messages) {
        const label = terminalText({ text: role, singleLine: true });
        writer.write(`${label}: ${terminalText({ text })}`);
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
        brief: "Show only the first N messages that have text",
        optional: true,
      },
      ...outputFlags,
    },
  },
  docs: { brief: "View a chat and its messages" },
});
