import { defineCommand } from "../../lib/stricli-wrappers";
import chalk from "chalk";
import type { LocalContext } from "../../context";
import { getDataset } from "../../rest/dataset/get-dataset";
import { deleteDataset } from "../../rest/dataset/delete-dataset";
import {
  type DatasetChangeImpact,
  DatasetDefinitionType,
  type DatasetResource,
} from "../../rest/generated";
import { ResponseError } from "../../rest/generated/runtime";
import { loadConfig } from "../../lib/config";
import { makeDeleteConfirm } from "../../lib/confirm";
import { errorType, formatApiError } from "../../lib/format-error";
import { muteStatusWriter, type Writer } from "../../lib/writer";
import { validateDatasetId } from "./correlation-tag/parse";
import { formatChangeImpact } from "./parse";

interface DeleteDatasetFlags {
  yes?: boolean;
  dryRun?: boolean;
  ifMatch?: string;
  format?: "json";
  json?: boolean;
}

export interface DeleteDatasetDeps {
  loadConfig?: typeof loadConfig;
  getDataset?: typeof getDataset;
  deleteDataset?: typeof deleteDataset;
  confirmFn?: (name: string) => Promise<boolean>;
}

/** Why the dataset cannot be deleted here, or undefined when it can. */
function refusal(dataset: DatasetResource): string | undefined {
  const name = `Dataset ${dataset.id} ("${dataset.label}")`;
  if (
    dataset.isSource ||
    dataset.definitionType === DatasetDefinitionType.Source
  ) {
    return `${name} is a source dataset. Delete it with 'observe source-dataset delete ${dataset.id}'.`;
  }
  if (dataset.managedBy != null) {
    const owner = dataset.managedBy.record?.label ?? dataset.managedBy.id;
    return `${name} is managed by "${owner}" and cannot be manually deleted.`;
  }
  return undefined;
}

async function deleteErrorLines({
  error,
  id,
}: {
  error: unknown;
  id: string;
}): Promise<string[]> {
  const lines = [`Error: ${await formatApiError(error)}`];
  if ((await errorType(error)) === "not_a_derived_dataset") {
    lines.push(
      `Dataset ${id} is a source dataset. Delete it with 'observe source-dataset delete ${id}'.`,
    );
  }
  return lines;
}

/** The impact without the deleted dataset itself, which the headline names. */
function downstreamImpact({
  impact,
  id,
}: {
  impact: DatasetChangeImpact;
  id: string;
}): DatasetChangeImpact {
  return {
    ...impact,
    affectedDatasets: impact.affectedDatasets.filter((ref) => ref.id !== id),
  };
}

function writeLines({
  writer,
  lines,
}: {
  writer: Writer;
  lines: string[];
}): void {
  for (const line of lines) writer.write(line);
}

export async function remove(
  this: LocalContext,
  flags: DeleteDatasetFlags,
  datasetId: string,
  deps: DeleteDatasetDeps = {},
): Promise<void> {
  const {
    loadConfig: loadConfigImpl = loadConfig,
    getDataset: getDatasetImpl = getDataset,
    deleteDataset: deleteDatasetImpl = deleteDataset,
    confirmFn,
  } = deps;
  const format = flags.json ? ("json" as const) : flags.format;
  const { process, writer: _writer } = this;
  const writer = muteStatusWriter(_writer, { muted: format === "json" });
  const fail = (lines: string[]) => {
    for (const line of lines) writer.error(line);
    process.exitCode = 1;
  };

  try {
    validateDatasetId(datasetId);
  } catch (e) {
    fail([e instanceof Error ? e.message : String(e)]);
    return;
  }

  // A dry run deletes nothing, so it needs no confirmation.
  if (!flags.dryRun) {
    if (format === "json" && !flags.yes) {
      fail([
        "--json and --format json need --yes: this command asks for confirmation, which cannot be answered with JSON output. Use --dry-run to preview.",
      ]);
      return;
    }
    if (
      !flags.yes &&
      !confirmFn &&
      !(process.stdin as NodeJS.ReadStream | undefined)?.isTTY
    ) {
      fail([
        "Deleting a dataset is irreversible. Use --yes to confirm in non-interactive mode.",
      ]);
      return;
    }
  }

  let config: ReturnType<typeof loadConfig>;
  let dataset: DatasetResource;
  try {
    config = loadConfigImpl();
    // DELETE answers 200 for an unknown id, and the checks below need the
    // dataset, so read it first even with --yes.
    dataset = await getDatasetImpl({ config, id: datasetId });
  } catch (error) {
    if (error instanceof ResponseError && error.response.status === 404) {
      fail([`Dataset not found: ${datasetId}`]);
    } else {
      fail([`Error: ${await formatApiError(error)}`]);
    }
    return;
  }

  const refused = refusal(dataset);
  if (refused !== undefined) {
    fail([refused]);
    return;
  }
  const { id, label } = dataset;
  const name = `${chalk.bold(id)} ("${label}")`;
  const nothingDeleted = `Nothing was deleted: dataset ${name} is already gone, or you cannot view it.`;

  try {
    if (flags.dryRun || !flags.yes) {
      writer.info("Checking what the delete affects...");
      const preview = await deleteDatasetImpl({
        config,
        id,
        ifMatch: flags.ifMatch,
        dryRun: true,
      });
      const impact = formatChangeImpact({
        impact: downstreamImpact({ impact: preview, id }),
      });

      if (flags.dryRun) {
        if (format === "json") {
          writer.write(
            JSON.stringify({ id, label, dryRun: true, ...preview }, null, 2),
          );
          return;
        }
        writer.write(
          chalk.green(`Dry run succeeded — dataset ${name} was not deleted.`),
        );
        writeLines({ writer, lines: impact });
        return;
      }
      // Gone (or hidden) since the read: there is nothing to confirm.
      if (preview.affectedDatasets.length === 0) {
        writer.write(nothingDeleted);
        return;
      }

      writer.warn(
        `Deleting dataset ${name} permanently discards its data. Datasets that read it keep their data but may stop compiling. This cannot be undone.`,
      );
      writeLines({ writer, lines: impact });
      const confirm =
        confirmFn ?? makeDeleteConfirm({ process, resourceKind: "dataset" });
      if (!(await confirm(`${label} (${id})`))) {
        fail(["Deletion cancelled."]);
        return;
      }
    }

    writer.info("Deleting dataset...");
    const result = await deleteDatasetImpl({
      config,
      id,
      ifMatch: flags.ifMatch,
    });
    const deleted = result.affectedDatasets.length > 0;

    if (format === "json") {
      writer.write(JSON.stringify({ id, label, deleted, ...result }, null, 2));
      return;
    }
    if (!deleted) {
      writer.write(nothingDeleted);
      return;
    }
    writer.write(chalk.green(`Deleted dataset ${name}.`));
    writeLines({
      writer,
      lines: formatChangeImpact({
        impact: downstreamImpact({ impact: result, id }),
      }),
    });
  } catch (error) {
    fail(await deleteErrorLines({ error, id }));
  }
}

export const deleteCommand = defineCommand({
  experimental: true,
  loader: async () => remove,
  parameters: {
    positional: {
      kind: "tuple",
      parameters: [
        { placeholder: "datasetId", brief: "Dataset ID", parse: String },
      ],
    },
    flags: {
      yes: {
        kind: "boolean",
        brief: "Skip the confirmation prompt",
        optional: true,
      },
      dryRun: {
        kind: "boolean",
        brief: "Show what the delete would affect without deleting",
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
        brief: "Output format (json; requires --yes unless --dry-run)",
        optional: true,
      },
      json: {
        kind: "boolean",
        brief:
          "Output the result as JSON (shorthand for --format json; requires --yes unless --dry-run)",
        optional: true,
      },
    },
    aliases: {
      y: "yes",
    },
  },
  docs: {
    brief: "Delete a derived dataset",
    fullDescription: [
      "Delete a derived (OPAL) dataset via DELETE /v1/datasets/{id}.",
      "",
      "The dataset's own data is discarded. Datasets that read it keep their",
      "data but may stop compiling; the delete lists them and goes ahead anyway.",
      "",
      "delete reads the dataset first, even with --yes. It refuses source",
      "datasets (use `observe source-dataset delete`) and datasets managed by a",
      "datastream or app. Without --yes it previews the impact and asks for",
      "confirmation.",
      "",
      "--dry-run shows the impact and deletes nothing; it needs no --yes.",
      "See every dependent, including monitors and dashboards, with",
      "`observe dataset dependents`.",
    ].join("\n"),
  },
});
