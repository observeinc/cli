import { defineCommand } from "../../lib/stricli-wrappers";
import chalk from "chalk";
import type { LocalContext } from "../../context";
import { updateDataset } from "../../rest/dataset/update-dataset";
import {
  DatasetExistingDataMode,
  type DatasetResource,
  type DatasetUpdateRequest,
  OpalVersion,
} from "../../rest/generated";
import { ResponseError } from "../../rest/generated/runtime";
import { loadConfig } from "../../lib/config";
import { errorType, formatApiError } from "../../lib/format-error";
import { muteStatusWriter } from "../../lib/writer";
import { parseObjectTag } from "../source-dataset/parse";
import { validateDatasetId } from "./correlation-tag/parse";
import {
  buildUpdateBody,
  DEFAULT_STAGE_ID,
  formatChangeImpact,
  labelFilter,
  parseInputBinding,
  type ReadFile,
  type UpdateBodyFlags,
} from "./parse";

interface UpdateDatasetFlags extends UpdateBodyFlags {
  existingData?: DatasetExistingDataMode;
  ifMatch?: string;
  format?: "json";
  json?: boolean;
}

export interface UpdateDatasetDeps {
  loadConfig?: typeof loadConfig;
  updateDataset?: typeof updateDataset;
  readFile?: ReadFile;
}

async function updateErrorLines({
  error,
  id,
  body,
  dryRun,
}: {
  error: unknown;
  id: string;
  body: DatasetUpdateRequest;
  dryRun: boolean;
}): Promise<string[]> {
  const status =
    error instanceof ResponseError ? error.response.status : undefined;
  // With a new definition, a 404 can also mean one of its inputs is missing.
  if (status === 404 && body.definition === undefined) {
    return [`Dataset not found: ${id}`];
  }
  const lines = [`Error: ${await formatApiError(error)}`];
  switch (await errorType(error)) {
    case "already_exists":
      if (typeof body.label === "string") {
        lines.push(
          `Another dataset already has this label. Pick another --label, or find the existing one with: ${labelFilter(body.label)}`,
        );
      }
      return lines;
    case "data_discard_conflict":
      lines.push(
        "Rerun with --dry-run --compute-discarded-data, without --existing-data KeepOrFail, to see the data the change would discard. Allow it with --existing-data KeepIfPossible or --existing-data Recompute.",
      );
      return lines;
    case "update_conflict":
      lines.push(
        "The dataset kept changing while it was being saved, and nothing was saved. It is safe to retry.",
      );
      return lines;
    case "not_a_derived_dataset":
      lines.push(
        `Dataset ${id} is a source dataset and has no definition. Change its metadata with 'observe source-dataset update ${id}'.`,
      );
      return lines;
  }
  if (status === 404) {
    lines.push(
      `Dataset ${id}, or a dataset its new definition reads, does not exist or you cannot view it.`,
    );
  } else if (status !== undefined && status >= 500 && !dryRun) {
    lines.push(
      `The update may have been saved anyway. Check with 'observe dataset view ${id}' before retrying.`,
    );
  }
  return lines;
}

export async function update(
  this: LocalContext,
  flags: UpdateDatasetFlags,
  datasetId: string,
  deps: UpdateDatasetDeps = {},
): Promise<void> {
  const {
    loadConfig: loadConfigImpl = loadConfig,
    updateDataset: updateDatasetImpl = updateDataset,
    readFile,
  } = deps;
  const format = flags.json ? ("json" as const) : flags.format;
  const { process, writer: _writer } = this;
  const writer = muteStatusWriter(_writer, { muted: format === "json" });
  const dryRun = flags.dryRun === true;

  let body: DatasetUpdateRequest;
  try {
    validateDatasetId(datasetId);
    body = buildUpdateBody({ flags, readFile });
  } catch (e) {
    writer.error(e instanceof Error ? e.message : String(e));
    process.exitCode = 1;
    return;
  }

  let dataset: DatasetResource;
  try {
    const config = loadConfigImpl();
    writer.info(dryRun ? "Checking update..." : "Updating dataset...");
    dataset = await updateDatasetImpl({
      config,
      id: datasetId,
      body,
      ifMatch: flags.ifMatch,
      dryRun: flags.dryRun,
      existingData: flags.existingData,
      computeDiscardedData: flags.computeDiscardedData,
    });
  } catch (error) {
    for (const line of await updateErrorLines({
      error,
      id: datasetId,
      body,
      dryRun,
    })) {
      writer.error(line);
    }
    process.exitCode = 1;
    return;
  }

  if (format === "json") {
    writer.write(JSON.stringify(dataset, null, 2));
    return;
  }

  if (dryRun) {
    writer.write(
      chalk.green(
        `Dry run succeeded — dataset ${dataset.id} was not modified.`,
      ),
    );
  } else {
    writer.write(
      chalk.green("Updated dataset ") +
        chalk.bold(dataset.id) +
        chalk.green(` — "${dataset.label}"`),
    );
  }
  const impact = dataset.changeImpact
    ? formatChangeImpact({
        impact: dataset.changeImpact,
        operation: "update",
      })
    : [];
  for (const line of impact) writer.write(line);
}

export const updateCommand = defineCommand({
  experimental: true,
  loader: async () => update,
  parameters: {
    positional: {
      kind: "tuple",
      parameters: [
        { placeholder: "datasetId", brief: "Dataset ID", parse: String },
      ],
    },
    flags: {
      file: {
        kind: "parsed",
        parse: String,
        brief: "JSON Merge Patch file, or - for standard input",
        optional: true,
      },
      label: {
        kind: "parsed",
        parse: String,
        brief: "New package/name path",
        optional: true,
      },
      description: {
        kind: "parsed",
        parse: String,
        brief: "New description",
        optional: true,
      },
      clearDescription: {
        kind: "boolean",
        brief: "Remove the description",
        optional: true,
      },
      icon: {
        kind: "parsed",
        parse: String,
        brief: "New icon identifier",
        optional: true,
      },
      clearIcon: {
        kind: "boolean",
        brief: "Reset the icon to the default",
        optional: true,
      },
      objectTag: {
        kind: "parsed",
        parse: parseObjectTag,
        brief:
          'Replace all object tags with these (key=value or a JSON object like \'{"key":["value"]}\'; repeat for multiple)',
        optional: true,
        variadic: true,
      },
      clearObjectTags: {
        kind: "boolean",
        brief: "Remove all object tags",
        optional: true,
      },
      input: {
        kind: "parsed",
        parse: parseInputBinding,
        brief:
          "With --opal: input dataset as name=datasetId, read in OPAL as @name (repeat; the first is the primary input)",
        optional: true,
        variadic: true,
      },
      opal: {
        kind: "parsed",
        parse: String,
        brief:
          "Replace every stage with this one OPAL stage (for multiline, --opal '...', not --opal=...)",
        optional: true,
      },
      stageId: {
        kind: "parsed",
        parse: String,
        brief: `With --opal: id of the pipeline's stage (default: ${DEFAULT_STAGE_ID})`,
        optional: true,
      },
      opalVersion: {
        kind: "enum",
        values: Object.values(OpalVersion),
        brief:
          "With --opal: OPAL language version (default: keep the stored one)",
        optional: true,
      },
      existingData: {
        kind: "enum",
        values: Object.values(DatasetExistingDataMode),
        brief:
          "What a definition change does to existing data (server default: Recompute)",
        optional: true,
      },
      dryRun: {
        kind: "boolean",
        brief: "Preview the change and its impact without saving it",
        optional: true,
      },
      computeDiscardedData: {
        kind: "boolean",
        brief: "With --dry-run, also report data that would be discarded",
        optional: true,
      },
      ifMatch: {
        kind: "parsed",
        parse: String,
        brief:
          "Send this If-Match header (accepted but not yet enforced by the API)",
        optional: true,
      },
      format: {
        kind: "enum",
        values: ["json"],
        brief: "Output format (json)",
        optional: true,
      },
      json: {
        kind: "boolean",
        brief: "Output the dataset as JSON (shorthand for --format json)",
        optional: true,
      },
    },
    aliases: {},
  },
  docs: {
    brief: "Update a derived dataset",
    fullDescription: [
      "Update a derived (OPAL) dataset via PATCH /v1/datasets/{id}.",
      "",
      "Only what you pass changes (JSON Merge Patch). --clear-description and",
      "--clear-icon remove a value; --object-tag replaces every object tag.",
      "",
      "--opal replaces every stage of the definition with one stage, together",
      "with --input, --stage-id and --opal-version. Repeat every --input the",
      "OPAL reads: without --input the stage has no bound inputs. Stage UI",
      "state is not kept; the pipeline-level ui and, without --opal-version,",
      "the OPAL version are. To keep stage UI state, or for several stages,",
      "pass the patch with --file instead. Multiline OPAL works as a separate",
      "argument (--opal '...') or with --file -, but not as --opal=....",
      "",
      "--file takes a JSON Merge Patch (- reads standard input) with any of",
      "label, description, icon, objectTags and definition. null clears",
      "description, icon and definition.opal.ui; definition.opal.stages replaces",
      "every stage. A `dataset view --json` document is not a patch: its",
      "read-only fields are refused. storage and iceberg cannot change.",
      "",
      "A definition change can permanently discard existing data of this",
      "dataset and of the datasets downstream of it. Datasets the change stops",
      "compiling are reported but do not block it. --existing-data decides what",
      "happens to data already computed: Recompute (default) discards and",
      "rebuilds it, KeepIfPossible keeps what it can, KeepOrFail refuses a change",
      "that would discard data. Before applying a definition change, preview it",
      "with --dry-run --compute-discarded-data, or guard it with",
      "--existing-data KeepOrFail.",
      "",
      "For source dataset metadata, prefer `observe source-dataset update`.",
      "",
      "Examples:",
      "  observe dataset update 41000002 --description 'Errors only'",
      "  observe dataset update 41000002 --input logs=41000001 \\",
      "    --opal 'filter severity = \"error\"' --dry-run --compute-discarded-data",
      "  observe dataset update 41000002 --file patch.json --existing-data KeepOrFail",
    ].join("\n"),
  },
});
