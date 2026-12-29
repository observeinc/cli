import { defineCommand } from "../../lib/stricli-wrappers";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { LocalContext } from "../../context";
import { createMonitor } from "../../rest/monitor/create-monitor";
import { MonitorRuleKind } from "../../rest/generated";
import { loadConfig } from "../../lib/config";
import { formatApiError } from "../../lib/format-error";
import { muteStatusWriter } from "../../lib/writer";
import { isPlainObject, parseJsonFile } from "../../lib/parsers";
import { REDACTED_PLACEHOLDER, findRedactedPaths } from "./monitor-utils";

interface CreateMonitorFlags {
  file: string;
  json?: boolean;
}

export interface CreateMonitorDeps {
  loadConfig?: typeof loadConfig;
  createMonitor?: typeof createMonitor;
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
    readFile: readFileImpl = (p) => readFileSync(p, "utf-8"),
  } = deps;
  const { process, writer: _writer } = this;
  const writer = muteStatusWriter(_writer, { muted: flags.json === true });

  try {
    const config = loadConfigImpl();

    const raw = readFileImpl(resolve(flags.file));
    const parsed = parseJsonFile<unknown>(raw, "--file");
    if (!isPlainObject(parsed)) {
      writer.error("--file must contain a JSON object.");
      process.exitCode = 1;
      return;
    }

    if (!parsed.name || typeof parsed.name !== "string") {
      writer.error('--file must contain a "name" field (string).');
      process.exitCode = 1;
      return;
    }
    if (!parsed.ruleKind) {
      writer.error(
        `--file must contain a "ruleKind" field (${Object.values(MonitorRuleKind).join(", ")}).`,
      );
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

    writer.info("Creating monitor...");

    const created = await createMonitorImpl({
      config,
      // The body is sent whole; the server ignores the read-only fields of a
      // `monitor view --json` copy.
      monitor: parsed,
    });

    if (flags.json) {
      writer.write(JSON.stringify(created, null, 2));
      return;
    }

    writer.success(`Monitor ${created.id} created.`);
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
      "The file is the shape `monitor view --json` prints, the body of",
      "MonitorCreateRequest (Observe-Api-Version 2026-10-06):",
      "  name        (string)  Monitor name",
      `  ruleKind    (${Object.values(MonitorRuleKind).join(" | ")})`,
      "  inputQuery, rules, lookbackSeconds, scheduling, sharedActions,",
      "  inlineActions, and the rest of MonitorCreateRequest",
      "",
      "A tenant without the versioned monitor API gets an error saying so. A",
      "masked value (***REDACTED***, from a viewed webhook header) is refused: a",
      "create cannot save a mask, so put the real value in.",
      "",
      "Full schema reference: https://developer.observeinc.com/#model/monitorcreaterequest",
      "An invalid definition is refused with HTTP 422, naming the rule it broke.",
      "",
      "Example file:",
      '  {"name":"Checkout error count","ruleKind":"Count","lookbackSeconds":300,',
      '   "inputQuery":{"outputStage":"main","stages":[{"id":"main",',
      '     "input":[{"inputName":"events",',
      '       "datasetPath":"Default.kubernetes/Container Logs"}],',
      '     "pipeline":"filter contains(body, \\"checkout failed\\")"}]},',
      '   "rules":[{"level":"Error","triggerComparisons":[',
      '     {"compareFn":"Greater","compareValue":"10","valueType":"Int64"}]}]}',
    ].join("\n"),
  },
});
