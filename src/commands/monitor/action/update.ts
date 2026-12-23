import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { defineCommand } from "../../../lib/stricli-wrappers";
import type { LocalContext } from "../../../context";
import { updateMonitorAction } from "../../../rest/monitor-action/update-monitor-action";
import { loadConfig } from "../../../lib/config";
import { formatApiError } from "../../../lib/format-error";
import { muteStatusWriter } from "../../../lib/writer";
import { parseJsonFile } from "../../../lib/parsers";
import { parseActionId } from "./action-utils";

interface UpdateMonitorActionFlags {
  file: string;
  json?: boolean;
}

export interface UpdateMonitorActionDeps {
  loadConfig?: typeof loadConfig;
  updateMonitorAction?: typeof updateMonitorAction;
  readFile?: (path: string) => string;
}

export async function update(
  this: LocalContext,
  flags: UpdateMonitorActionFlags,
  actionId: string,
  deps: UpdateMonitorActionDeps = {},
): Promise<void> {
  const {
    loadConfig: loadConfigImpl = loadConfig,
    updateMonitorAction: updateImpl = updateMonitorAction,
    readFile: readFileImpl = (p) => readFileSync(p, "utf-8"),
  } = deps;
  const { process, writer: _writer } = this;
  const writer = muteStatusWriter(_writer, { muted: flags.json === true });

  try {
    const id = parseActionId(actionId);
    const config = loadConfigImpl();

    const raw = readFileImpl(resolve(flags.file));
    // The file goes whole: the server ignores read-only fields, and a masked
    // header value keeps the value stored for that header.
    const parsed = parseJsonFile<unknown>(raw, "--file");
    if (
      typeof parsed !== "object" ||
      parsed === null ||
      Array.isArray(parsed)
    ) {
      writer.error("--file must contain a JSON object describing an action.");
      process.exitCode = 1;
      return;
    }
    const body = parsed as Record<string, unknown>;

    writer.info("Updating monitor action...");

    const updated = await updateImpl({
      config,
      id,
      body: body,
    });

    if (flags.json) {
      writer.write(JSON.stringify(updated, null, 2));
      return;
    }
    writer.success(`Monitor action ${updated.id} updated.`);
  } catch (error) {
    writer.error(`Error: ${await formatApiError(error)}`);
    process.exitCode = 1;
  }
}

export const updateCommand = defineCommand({
  experimental: true,
  loader: async () => update,
  parameters: {
    positional: {
      kind: "tuple",
      parameters: [
        { placeholder: "actionId", brief: "Monitor action ID", parse: String },
      ],
    },
    flags: {
      file: {
        kind: "parsed",
        parse: String,
        brief: "Path to a JSON merge patch (e.g. an edited `view --json`)",
        optional: false,
      },
      json: {
        kind: "boolean",
        brief: "Output the updated action as JSON",
        optional: true,
      },
    },
    aliases: {},
  },
  docs: {
    brief: "Update a shared monitor action",
    fullDescription: [
      "Update a shared action with a JSON merge patch. The change reaches every",
      "monitor that binds the action from its next notification on.",
      "",
      "Omitted fields keep their value, objects merge, arrays replace, and null",
      "resets a field. Read-only fields are ignored, so an edited",
      "`monitor action view <id> --json` works as the file.",
      "",
      "A webhook header sent back as ***REDACTED*** keeps its stored value. If",
      "the patch also changes webhook.url, enter the header's value again.",
    ].join("\n"),
  },
});
