import { defineCommand } from "../../lib/stricli-wrappers";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { LocalContext } from "../../context";
import { updateMonitor } from "../../rest/monitor/update-monitor";
import { getMonitor } from "../../rest/monitor/get-monitor";
import { loadConfig } from "../../lib/config";
import { formatApiError } from "../../lib/format-error";
import { muteStatusWriter } from "../../lib/writer";
import { parseMonitorId, parseJsonFile } from "../../lib/parsers";

function isJsonObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

interface UpdateMonitorFlags {
  file: string;
  json?: boolean;
}

export interface UpdateMonitorDeps {
  loadConfig?: typeof loadConfig;
  updateMonitor?: typeof updateMonitor;
  getMonitor?: typeof getMonitor;
  readFile?: (path: string) => string;
}

export async function update(
  this: LocalContext,
  flags: UpdateMonitorFlags,
  monitorId: string,
  deps: UpdateMonitorDeps = {},
): Promise<void> {
  const {
    loadConfig: loadConfigImpl = loadConfig,
    updateMonitor: updateMonitorImpl = updateMonitor,
    getMonitor: getMonitorImpl = getMonitor,
    readFile: readFileImpl = (p) => readFileSync(p, "utf-8"),
  } = deps;
  const { process, writer: _writer } = this;
  const writer = muteStatusWriter(_writer, { muted: flags.json === true });

  let id: number;
  try {
    id = parseMonitorId(monitorId);
  } catch {
    writer.error(
      `Invalid monitor ID: "${monitorId}". Must be a positive integer.`,
    );
    process.exitCode = 1;
    return;
  }

  try {
    const config = loadConfigImpl();

    writer.info("Updating monitor...");

    const raw = readFileImpl(resolve(flags.file));
    const parsed = parseJsonFile<unknown>(raw, "--file");
    if (!isJsonObject(parsed)) {
      writer.error("--file must contain a JSON object.");
      process.exitCode = 1;
      return;
    }

    // The patch goes whole: the server ignores read-only fields, and a masked
    // value (***REDACTED***) keeps the stored value.
    await updateMonitorImpl({ config, id, patch: parsed });

    if (flags.json) {
      const result = await getMonitorImpl({ config, id });
      if (!result) {
        throw new Error(`Monitor ${monitorId} not found after update`);
      }
      writer.write(JSON.stringify(result, null, 2));
      return;
    }

    writer.success(`Monitor ${monitorId} updated.`);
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
        { placeholder: "monitorId", brief: "Monitor ID", parse: String },
      ],
    },
    flags: {
      file: {
        kind: "parsed",
        parse: String,
        brief:
          "Path to a full monitor JSON file (e.g. from `monitor view --json`)",
        optional: false,
      },
      json: {
        kind: "boolean",
        brief: "Output the updated monitor as JSON",
        optional: true,
      },
    },
    aliases: {},
  },
  docs: {
    brief: "Update a monitor",
    fullDescription: [
      "Update a monitor from a JSON file.",
      "",
      "Edit flow:",
      "  observe monitor view <id> --json > monitor.json",
      "  # edit monitor.json",
      "  observe monitor update <id> --file monitor.json",
      "",
      "The file is a JSON merge patch over the monitor as `monitor view --json`",
      "prints it: omitted fields keep their value, objects merge, arrays",
      "replace, and read-only fields are ignored.",
      "",
      "Deleting a key from the file does not remove it from the monitor. To",
      "unbind a shared action or delete an inline action, set its entry in",
      "sharedActions or inlineActions to null; null resets any other field.",
      "",
      "Masked values (***REDACTED***, from a viewed webhook header) can be sent",
      "back as they are: the server keeps the stored value. Do not replace a",
      "mask with anything unless you mean to change the secret.",
    ].join("\n"),
  },
});
