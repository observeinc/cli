import { defineCommand } from "../../lib/stricli-wrappers";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { LocalContext } from "../../context";
import { updateMonitor } from "../../rest/monitor/update-monitor";
import { getMonitor } from "../../rest/monitor/get-monitor";
import type { MonitorV2PatchRequest } from "../../rest/monitor/types";
import { loadConfig } from "../../lib/config";
import { formatApiError } from "../../lib/format-error";
import { muteStatusWriter } from "../../lib/writer";
import { parseMonitorId, parseJsonFile } from "../../lib/parsers";
import { isLegacyBody } from "../../rest/monitor/versioned";

const LEGACY_PATCH_KEYS = [
  "name",
  "description",
  "ruleKind",
  "definition",
  "actionRules",
  "disabled",
] as const;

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
    const parsed = parseJsonFile<Record<string, unknown>>(raw, "--file");

    // A legacy file is cut down to the fields the unversioned PATCH reads. A
    // versioned file is a merge patch and goes whole: the server ignores its
    // read-only fields, and a masked value (***REDACTED***) in an inline
    // action keeps the stored value.
    const patch = isLegacyBody(parsed)
      ? (Object.fromEntries(
          LEGACY_PATCH_KEYS.filter((k) => parsed[k] !== undefined).map((k) => [
            k,
            parsed[k],
          ]),
        ) as MonitorV2PatchRequest)
      : parsed;

    // Spread first: a viewed file carries its own `id`, which must not win.
    await updateMonitorImpl({ ...patch, config, id });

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
      "On an account with the versioned monitor API the file is a JSON merge",
      "patch over the monitor as `monitor view --json` prints it: omitted fields",
      "keep their value, objects merge, arrays replace, and read-only fields",
      "are ignored. A file with a `definition` or `actionRules` key is the",
      "legacy shape, which patches name, description, ruleKind, definition,",
      "actionRules and disabled and works on every account.",
      "",
      "Masked values (***REDACTED***, from a viewed webhook header) can be sent",
      "back as they are: the server keeps the stored value. Do not replace a",
      "mask with anything unless you mean to change the secret.",
    ].join("\n"),
  },
});
