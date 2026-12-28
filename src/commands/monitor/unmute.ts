import { defineCommand } from "../../lib/stricli-wrappers";
import type { LocalContext } from "../../context";
import { unmuteMonitor } from "../../rest/monitor/unmute-monitor";
import { listMonitorMutes } from "../../rest/monitor-mute/list-monitor-mutes";
import {
  MonitorMuteTargetKind,
  type MonitorMuteResource,
} from "../../rest/generated";
import { confirm } from "../../lib/confirm";
import { loadConfig, type Config } from "../../lib/config";
import { formatApiError } from "../../lib/format-error";
import { muteStatusWriter } from "../../lib/writer";
import { parseMonitorId } from "../../lib/parsers";

interface UnmuteMonitorFlags {
  yes?: boolean;
  json?: boolean;
}

export interface UnmuteMonitorDeps {
  loadConfig?: typeof loadConfig;
  unmuteMonitor?: typeof unmuteMonitor;
  listMonitorMutes?: typeof listMonitorMutes;
  confirmFn?: (question: string) => Promise<boolean>;
}

const MUTE_PAGE_SIZE = 1000;

/** The mute rules that unmuting `id` deletes: those targeting only it. */
async function findSoleTargetMutes(
  list: typeof listMonitorMutes,
  config: Config,
  id: number,
): Promise<MonitorMuteResource[]> {
  const found: MonitorMuteResource[] = [];
  let offset = 0;
  for (;;) {
    const page = await list({
      config,
      filter: `target.monitors.exists(m, m.id == ${id})`,
      limit: MUTE_PAGE_SIZE,
      offset,
    });
    found.push(
      ...page.monitorMutes.filter(
        (mute) =>
          mute.target.kind === MonitorMuteTargetKind.Monitors &&
          mute.target.monitors.every((m) => m.id === String(id)),
      ),
    );
    offset += page.monitorMutes.length;
    if (page.monitorMutes.length === 0 || offset >= page.meta.totalCount) {
      return found;
    }
  }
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
    listMonitorMutes: listMutesImpl = listMonitorMutes,
    confirmFn,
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

    if (!flags.yes) {
      const doomed = await findSoleTargetMutes(listMutesImpl, config, id);
      if (doomed.length > 0) {
        const rules = doomed.map((m) => `${m.id} ("${m.label}")`).join(", ");
        // When no confirmFn is injected (real usage), require a TTY.
        if (
          !confirmFn &&
          !(process.stdin as NodeJS.ReadStream | undefined)?.isTTY
        ) {
          writer.error(
            `Unmuting monitor ${id} deletes mute rule(s) ${rules}. Use --yes to confirm in non-interactive mode.`,
          );
          process.exitCode = 1;
          return;
        }
        const ask = confirmFn ?? confirm.bind(this);
        const confirmed = await ask(
          `Unmuting monitor ${id} deletes mute rule(s) ${rules}, which target only this monitor. Continue?`,
        );
        if (!confirmed) {
          writer.error("Unmute cancelled.");
          process.exitCode = 1;
          return;
        }
      }
    }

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
      yes: {
        kind: "boolean",
        brief:
          "Skip the confirmation prompt (required in non-interactive mode when a mute rule would be deleted)",
        optional: true,
      },
      json: {
        kind: "boolean",
        brief: "Output the result as JSON",
        optional: true,
      },
    },
    aliases: { y: "yes" },
  },
  docs: {
    brief: "Unmute a monitor",
    fullDescription: [
      "Detach the monitor from every mute rule that targets it, so its alerts",
      "notify again.",
      "",
      "A rule that targeted only this monitor is deleted, after a confirmation",
      "prompt (--yes skips it and is required when stdin is not a terminal). A",
      "rule that also targets other monitors keeps muting them. Global rules stay",
      "in place because they match by filter, not by monitor ID; find them with",
      "`monitor mute list --kind Global`.",
      "",
      "Safe to repeat: a monitor with no mute rules succeeds too. Needs the",
      "unmute API enabled for your account.",
    ].join("\n"),
  },
});
