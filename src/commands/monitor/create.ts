import { defineCommand } from "../../lib/stricli-wrappers";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { LocalContext } from "../../context";
import { createMonitor } from "../../rest/monitor/create-monitor";
import { getMonitor } from "../../rest/monitor/get-monitor";
import { MonitorV2RuleKind } from "../../rest/monitor/types";
import { loadConfig } from "../../lib/config";
import { formatApiError } from "../../lib/format-error";
import { muteStatusWriter } from "../../lib/writer";
import { parseMonitorId, parseJsonFile } from "../../lib/parsers";
import { isLegacyBody } from "../../rest/monitor/versioned";
import { REDACTED_PLACEHOLDER, findRedactedPaths } from "./monitor-utils";

interface CreateMonitorFlags {
  file: string;
  json?: boolean;
}

export interface CreateMonitorDeps {
  loadConfig?: typeof loadConfig;
  createMonitor?: typeof createMonitor;
  getMonitor?: typeof getMonitor;
  readFile?: (path: string) => string;
}

export async function create(
  this: LocalContext,
  flags: CreateMonitorFlags,
  deps: CreateMonitorDeps = {},
): Promise<void> {
  const {
    loadConfig: loadConfigImpl = loadConfig,
    createMonitor: createMonitorImpl = createMonitor,
    getMonitor: getMonitorImpl = getMonitor,
    readFile: readFileImpl = (p) => readFileSync(p, "utf-8"),
  } = deps;
  const { process, writer: _writer } = this;
  const writer = muteStatusWriter(_writer, { muted: flags.json === true });

  try {
    const config = loadConfigImpl();

    writer.info("Creating monitor...");

    const raw = readFileImpl(resolve(flags.file));
    const parsed = parseJsonFile<Record<string, unknown>>(raw, "--file");

    if (!parsed.name || typeof parsed.name !== "string") {
      writer.error('--file must contain a "name" field (string).');
      process.exitCode = 1;
      return;
    }
    if (!parsed.ruleKind) {
      writer.error(
        `--file must contain a "ruleKind" field (${Object.values(MonitorV2RuleKind).join(", ")}).`,
      );
      process.exitCode = 1;
      return;
    }
    const legacy = isLegacyBody(parsed);
    if (legacy && !parsed.definition) {
      writer.error('--file must contain a "definition" field.');
      process.exitCode = 1;
      return;
    }
    const masked = findRedactedPaths(parsed);
    if (masked.length > 0) {
      writer.error(
        `--file holds masked values (${REDACTED_PLACEHOLDER}) at ${masked.join(", ")}. A create cannot save a mask: replace each with the real value.`,
      );
      process.exitCode = 1;
      return;
    }

    const created = await createMonitorImpl({
      config,
      // The versioned body is sent whole; the server ignores the read-only
      // fields of a `monitor view --json` copy.
      monitor: legacy
        ? {
            name: parsed.name,
            ruleKind: parsed.ruleKind,
            definition: parsed.definition,
            ...(parsed.actionRules != null && {
              actionRules: parsed.actionRules,
            }),
          }
        : parsed,
    });

    let createdId: number;
    try {
      createdId = parseMonitorId(created.id);
    } catch {
      throw new Error(
        `Create API returned unexpected monitor ID: "${created.id}"`,
      );
    }

    if (flags.json) {
      const result = await getMonitorImpl({ config, id: createdId });
      if (!result) {
        throw new Error(`Monitor ${created.id} not found after creation`);
      }
      writer.write(JSON.stringify(result, null, 2));
      return;
    }

    writer.success(`Monitor ${created.id} created.`);
  } catch (error) {
    writer.error(`Error: ${await formatApiError(error)}`);
    process.exitCode = 1;
  }
}

export const createCommand = defineCommand({
  loader: async () => create,
  parameters: {
    positional: { kind: "tuple", parameters: [] },
    flags: {
      file: {
        kind: "parsed",
        parse: String,
        brief: "Path to JSON file containing the monitor to create",
        optional: false,
      },
      json: {
        kind: "boolean",
        brief: "Output the created monitor as JSON",
        optional: true,
      },
    },
    aliases: {},
  },
  docs: {
    brief: "Create a new monitor",
    fullDescription: [
      "Create a new monitor from a JSON file.",
      "",
      "The file is either shape. Accounts with the versioned monitor API take",
      "the shape `monitor view --json` prints (Observe-Api-Version 2026-10-06):",
      "  name        (string)  Monitor name",
      "  ruleKind    (Count | Threshold | Anomaly | Promote)",
      "  inputQuery, rules, lookbackSeconds, scheduling, sharedActions,",
      "  inlineActions, and the rest of MonitorCreateRequest",
      "A file with a `definition` or `actionRules` key is the legacy shape, which",
      "every account takes:",
      "  name       (string)  Monitor name",
      `  ruleKind   (${Object.values(MonitorV2RuleKind).join(" | ")})`,
      "  definition (object)  MonitorV2Definition",
      "  actionRules (array)  Array<MonitorV2ActionRule>, optional",
      "",
      "A versioned file on an account without the versioned API fails with a",
      "message saying so. A masked value (***REDACTED***, from a viewed webhook",
      "header) is refused: a create cannot save a mask, so put the real value in.",
      "",
      "Full schema reference: https://developer.observeinc.com/#model/monitorv2definition",
      "",
      "Minimal legacy definition example:",
      '  {"inputQuery":{"outputStage":"main","stages":[{"stageID":"main","pipeline":"filter true"}]},"rules":[]}',
    ].join("\n"),
  },
});
