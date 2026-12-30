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

export function terminalText({
  text,
  singleLine = false,
}: {
  text: string;
  singleLine?: boolean;
}) {
  return text.replaceAll("\r\n", "\n").replace(
    // eslint-disable-next-line no-control-regex -- Escape terminal control characters.
    /[\x00-\x1f\x7f-\x9f\u2028\u2029]/g,
    (character) => {
      if (character === "\n") return singleLine ? " " : "\n";
      const code = character.charCodeAt(0).toString(16);
      return code.length <= 2 ? `\\x${code.padStart(2, "0")}` : `\\u${code}`;
    },
  );
}

/** Sanitize metadata before the object renderer adds its own terminal styling. */
export function terminalMetadata(metadata: object): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries<unknown>({ ...metadata }).map(([key, value]) => [
      terminalText({ text: key, singleLine: true }),
      terminalValue(value),
    ]),
  );
}

function terminalValue(value: unknown): unknown {
  if (typeof value === "string") return terminalText({ text: value });
  if (Array.isArray(value)) return value.map(terminalValue);
  if (value !== null && typeof value === "object")
    return terminalMetadata(value);
  return value;
}

export async function reportChatError({
  context,
  error,
}: {
  context: LocalContext;
  error: unknown;
}) {
  const message = await formatApiError(error);
  const detail =
    message === FEATURE_NOT_ENABLED_MESSAGE
      ? "chat search is not enabled for this tenant"
      : terminalText({ text: message });
  context.writer.error(`Error: ${detail}`);
  context.process.exitCode = 1;
}
