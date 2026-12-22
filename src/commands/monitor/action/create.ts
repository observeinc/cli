import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { defineCommand } from "../../../lib/stricli-wrappers";
import type { LocalContext } from "../../../context";
import { createMonitorAction } from "../../../rest/monitor-action/create-monitor-action";
import type { MonitorActionCreateRequest } from "../../../rest/generated";
import { loadConfig } from "../../../lib/config";
import { formatApiError } from "../../../lib/format-error";
import { muteStatusWriter } from "../../../lib/writer";
import { parseJsonFile } from "../../../lib/parsers";
import { REDACTED_PLACEHOLDER, findRedactedPaths } from "../monitor-utils";

interface CreateMonitorActionFlags {
  file: string;
  json?: boolean;
}

export interface CreateMonitorActionDeps {
  loadConfig?: typeof loadConfig;
  createMonitorAction?: typeof createMonitorAction;
  readFile?: (path: string) => string;
}

export async function create(
  this: LocalContext,
  flags: CreateMonitorActionFlags,
  deps: CreateMonitorActionDeps = {},
): Promise<void> {
  const {
    loadConfig: loadConfigImpl = loadConfig,
    createMonitorAction: createImpl = createMonitorAction,
    readFile: readFileImpl = (p) => readFileSync(p, "utf-8"),
  } = deps;
  const { process, writer: _writer } = this;
  const writer = muteStatusWriter(_writer, { muted: flags.json === true });

  try {
    const config = loadConfigImpl();

    const raw = readFileImpl(resolve(flags.file));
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
    if (!body.name || typeof body.name !== "string") {
      writer.error('--file must contain a "name" field (string).');
      process.exitCode = 1;
      return;
    }
    if (!body.type || typeof body.type !== "string") {
      writer.error(
        '--file must contain a "type" field (Email, Webhook, Slack, PagerDuty).',
      );
      process.exitCode = 1;
      return;
    }
    const masked = findRedactedPaths(body);
    if (masked.length > 0) {
      writer.error(
        `--file holds masked values (${REDACTED_PLACEHOLDER}) at ${masked.join(", ")}. A create cannot save a mask: replace each with the real value.`,
      );
      process.exitCode = 1;
      return;
    }

    writer.info("Creating monitor action...");

    const created = await createImpl({
      config,
      body: body as unknown as MonitorActionCreateRequest,
    });

    if (flags.json) {
      writer.write(JSON.stringify(created, null, 2));
      return;
    }
    writer.success(`Monitor action ${created.id} created.`);
  } catch (error) {
    writer.error(`Error: ${await formatApiError(error)}`);
    process.exitCode = 1;
  }
}

export const createCommand = defineCommand({
  experimental: true,
  loader: async () => create,
  parameters: {
    positional: { kind: "tuple", parameters: [] },
    flags: {
      file: {
        kind: "parsed",
        parse: String,
        brief: "Path to JSON file containing the action to create",
        optional: false,
      },
      json: {
        kind: "boolean",
        brief: "Output the created action as JSON",
        optional: true,
      },
    },
    aliases: {},
  },
  docs: {
    brief: "Create a shared monitor action",
    fullDescription: [
      "Create a shared action from a JSON file. Monitors bind it by ID in",
      "`sharedActions`.",
      "",
      "Required fields:",
      "  name  (string)  Action name, unique in the workspace",
      "  type  (Email | Webhook | Slack | PagerDuty)",
      "Email takes an `email` object; the other types take `webhook`. Webhook,",
      "Slack and PagerDuty have no default body: send the whole payload.",
      "",
      "To copy an action: `monitor action view <id> --json > a.json`, give it a",
      "new name, and create it. A masked header (***REDACTED***) is refused: a",
      "create cannot save a mask, so put the real value in.",
      "",
      "Example:",
      '  {"name":"oncall","type":"Email","email":{"addresses":["oncall@example.com"],"subject":"Alert","body":"{{.Description}}"}}',
    ].join("\n"),
  },
});
