import { defineCommand } from "../../lib/stricli-wrappers";
import type { LocalContext } from "../../context";
import { unmuteMonitor } from "../../rest/monitor/unmute-monitor";
import { loadConfig } from "../../lib/config";
import { formatApiError } from "../../lib/format-error";
import { muteStatusWriter } from "../../lib/writer";
import { parseMonitorId } from "../../lib/parsers";

interface UnmuteMonitorFlags {
  json?: boolean;
}

export interface UnmuteMonitorDeps {
  loadConfig?: typeof loadConfig;
  unmuteMonitor?: typeof unmuteMonitor;
}

export async function unmute(
  this: LocalContext,
  flags: UnmuteMonitorFlags,
  monitorId: string,
  deps: UnmuteMonitorDeps = {},
): Promise<void> {
  const {
    loadConfig: loadConfigImpl = loadConfig,
    unmuteMonitor: unmuteImpl = unmuteMonitor,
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

    writer.info("Unmuting monitor...");

    await unmuteImpl({ config, id });

    if (flags.json) {
      writer.write(JSON.stringify({ success: true, id: String(id) }, null, 2));
      return;
    }
    writer.success(`Monitor ${id} unmuted.`);
  } catch (error) {
    writer.error(`Error: ${await formatApiError(error)}`);
    process.exitCode = 1;
  }
}

export const unmuteCommand = defineCommand({
  experimental: true,
  loader: async () => unmute,
  parameters: {
    positional: {
      kind: "tuple",
      parameters: [
        { placeholder: "monitorId", brief: "Monitor ID", parse: String },
      ],
    },
    flags: {
      json: {
        kind: "boolean",
        brief: "Output the result as JSON",
        optional: true,
      },
    },
    aliases: {},
  },
  docs: {
    brief: "Unmute a monitor",
    fullDescription: [
      "Detach the monitor from every mute rule that targets it, so its alerts",
      "notify again.",
      "",
      "A rule that targeted only this monitor is deleted. A rule that also",
      "targets other monitors keeps muting them. Global rules stay in place",
      "because they match by filter, not by monitor ID; find them with",
      "`monitor mute list --kind Global`.",
      "",
      "Safe to repeat: a monitor with no mute rules succeeds too. Needs the",
      "unmute API enabled for your account.",
    ].join("\n"),
  },
});
