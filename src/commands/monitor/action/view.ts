import chalk from "chalk";
import { defineCommand } from "../../../lib/stricli-wrappers";
import type { LocalContext } from "../../../context";
import { getMonitorAction } from "../../../rest/monitor-action/get-monitor-action";
import { loadConfig } from "../../../lib/config";
import { formatApiError } from "../../../lib/format-error";
import { muteStatusWriter } from "../../../lib/writer";
import { renderObject } from "../../../lib/formatters/object";
import { renderAsCSV } from "../../../lib/formatters/csv";
import { parseActionId } from "./action-utils";

type OutputFormat = "json" | "csv";

interface ViewMonitorActionFlags {
  format?: OutputFormat;
  json?: boolean;
}

export interface ViewMonitorActionDeps {
  loadConfig?: typeof loadConfig;
  getMonitorAction?: typeof getMonitorAction;
}

export async function view(
  this: LocalContext,
  flags: ViewMonitorActionFlags,
  actionId: string,
  deps: ViewMonitorActionDeps = {},
): Promise<void> {
  const {
    loadConfig: loadConfigImpl = loadConfig,
    getMonitorAction: getImpl = getMonitorAction,
  } = deps;
  const format = flags.json ? ("json" as const) : flags.format;
  const { process, writer: _writer } = this;
  const writer = muteStatusWriter(_writer, {
    muted: format === "json" || format === "csv",
  });

  try {
    const id = parseActionId(actionId);
    const config = loadConfigImpl();

    writer.info("Fetching monitor action...");

    const action = await getImpl({ config, id });

    if (format === "json") {
      writer.write(JSON.stringify(action, null, 2));
      return;
    }
    if (format === "csv") {
      writer.write(renderAsCSV(action));
      return;
    }

    writer.write("");
    writer.write(chalk.bold.white(`Monitor action ${action.id}`));
    writer.write(chalk.cyan(action.type));
    renderObject(
      {
        id: action.id,
        name: action.name,
        description: action.description ?? "-",
        managed: action.managedBy ? "yes" : "no",
        createdBy: action.createdBy.label ?? action.createdBy.id,
        createdAt: action.createdAt,
        updatedBy: action.updatedBy.label ?? action.updatedBy.id,
        updatedAt: action.updatedAt,
      },
      (text) => writer.write(text),
    );

    const payload = action.email ?? action.webhook;
    if (payload) {
      writer.write(chalk.bold(action.email ? "Email:" : "Webhook:"));
      writer.write(JSON.stringify(payload, null, 2));
    }
  } catch (error) {
    writer.error(`Error: ${await formatApiError(error)}`);
    process.exitCode = 1;
  }
}

export const viewCommand = defineCommand({
  experimental: true,
  loader: async () => view,
  parameters: {
    positional: {
      kind: "tuple",
      parameters: [
        { placeholder: "actionId", brief: "Monitor action ID", parse: String },
      ],
    },
    flags: {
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
    },
    aliases: {},
  },
  docs: {
    brief: "View a shared monitor action",
    fullDescription: [
      "View a shared action. Webhook header values the server masks print as",
      "***REDACTED***: those stored with redact set, and those where redact was",
      "omitted, unless the header name is safe-listed. Send them back unchanged",
      "on `monitor action update` to keep the stored value.",
    ].join("\n"),
  },
});
