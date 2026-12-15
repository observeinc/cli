import type { LocalContext } from "../../context";
import {
  FEATURE_NOT_ENABLED_MESSAGE,
  formatApiError,
} from "../../lib/format-error";
import { muteStatusWriter } from "../../lib/writer";
import type { ChatResource } from "../../rest/chat";

export interface OutputFlags {
  format?: "json" | "csv";
  json?: boolean;
}

export const outputFlags = {
  format: {
    kind: "enum",
    values: ["json", "csv"],
    brief: "Output format (json, csv)",
    optional: true,
  },
  json: {
    kind: "boolean",
    brief: "Output as JSON (shorthand for --format=json)",
    optional: true,
  },
} as const;

export function chatOutput({
  context,
  flags,
}: {
  context: LocalContext;
  flags: OutputFlags;
}) {
  const format = flags.json ? ("json" as const) : flags.format;
  const writer = muteStatusWriter(context.writer, {
    muted: format !== undefined,
  });
  return { format, writer };
}

/** Project only chat metadata, never an expanded transcript or unknown fields. */
export function chatMetadata(chat: ChatResource) {
  return {
    id: chat.id,
    revision: chat.revision,
    label: chat.label,
    summary: chat.summary,
    createdBy: chat.createdBy,
    createdAt: chat.createdAt,
    updatedBy: chat.updatedBy,
    updatedAt: chat.updatedAt,
    activeStreamId: chat.activeStreamId,
    alert: chat.alert,
  };
}

export async function reportChatError({
  context,
  error,
}: {
  context: LocalContext;
  error: unknown;
}) {
  const message = await formatApiError(error);
  context.writer.error(
    `Error: ${message === FEATURE_NOT_ENABLED_MESSAGE ? "chat search is not enabled for this tenant" : message}`,
  );
  context.process.exitCode = 1;
}
