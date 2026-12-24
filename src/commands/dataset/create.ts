import { defineCommand } from "../../lib/stricli-wrappers";
import chalk from "chalk";
import type { LocalContext } from "../../context";
import { createDataset } from "../../rest/dataset/create-dataset";
import {
  type DatasetCreateRequest,
  type DatasetResource,
  OpalVersion,
} from "../../rest/generated";
import { ResponseError } from "../../rest/generated/runtime";
import { loadConfig } from "../../lib/config";
import { errorType, formatApiError } from "../../lib/format-error";
import { muteStatusWriter, type Writer } from "../../lib/writer";
import { shellQuote } from "../inbound-share/sql";
import { parseObjectTag } from "../source-dataset/parse";
import {
  buildCreateBody,
  type CreateBodyFlags,
  DEFAULT_STAGE_ID,
  formatChangeImpact,
  parseInputBinding,
  type ReadFile,
} from "./parse";

interface CreateDatasetFlags extends CreateBodyFlags {
  format?: "json";
  json?: boolean;
}

export interface CreateDatasetDeps {
  loadConfig?: typeof loadConfig;
  createDataset?: typeof createDataset;
  readFile?: ReadFile;
}

/**
 * A command that finds the dataset with this label. The server trims the
 * label it stores; the CEL literal is JSON-quoted and the whole filter is
 * shell-quoted, so any label pastes as one argument.
 */
function labelFilter(label: string): string {
  const filter = `label == ${JSON.stringify(label.trim())}`;
  return `observe dataset list --filter ${shellQuote(filter)}`;
}

/** The id in a create response's `Location: /v1/datasets/{id}`, if any. */
function createdId(error: unknown): string | undefined {
  if (!(error instanceof ResponseError)) return undefined;
  const location = error.response.headers.get("location");
  return location?.match(/\/v1\/datasets\/(\d+)$/)?.[1];
}

async function createErrorLines({
  error,
  body,
  dryRun,
}: {
  error: unknown;
  body: DatasetCreateRequest;
  dryRun: boolean;
}): Promise<string[]> {
  const lines = [`Error: ${await formatApiError(error)}`];
  const status =
    error instanceof ResponseError ? error.response.status : undefined;
  const type = await errorType(error);
  if (type === "already_exists") {
    lines.push(
      `Another dataset already has this label. Pick another --label, or change the existing one with 'observe dataset update'. Find it with: ${labelFilter(body.label)}`,
    );
  } else if (status === 404) {
    lines.push(
      "An input dataset or the storage integration does not exist, or you cannot view it.",
    );
  } else if (status !== undefined && status >= 500 && !dryRun) {
    const id = createdId(error);
    lines.push(
      id === undefined
        ? `The dataset may have been created anyway. Before retrying, check with: ${labelFilter(body.label)}`
        : `The dataset was created as ${id} before the error. Check it with 'observe dataset view ${id}' before retrying.`,
    );
  }
  return lines;
}

function writeSchema({
  writer,
  dataset,
}: {
  writer: Writer;
  dataset: DatasetResource;
}): void {
  writer.write(`Label: ${dataset.label}`);
  writer.write(`Kind: ${dataset.kind}`);
  const fields = dataset.fieldList;
  if (fields.length > 0) {
    writer.write(
      `Fields (${fields.length}): ${fields.map((f) => `${f.name} (${f.type.tag})`).join(", ")}`,
    );
  }
}

export async function create(
  this: LocalContext,
  flags: CreateDatasetFlags,
  deps: CreateDatasetDeps = {},
): Promise<void> {
  const {
    loadConfig: loadConfigImpl = loadConfig,
    createDataset: createDatasetImpl = createDataset,
    readFile,
  } = deps;
  const format = flags.json ? ("json" as const) : flags.format;
  const { process, writer: _writer } = this;
  const writer = muteStatusWriter(_writer, { muted: format === "json" });
  const dryRun = flags.dryRun === true;

  let body: DatasetCreateRequest;
  try {
    body = buildCreateBody({ flags, readFile });
  } catch (e) {
    writer.error(e instanceof Error ? e.message : String(e));
    process.exitCode = 1;
    return;
  }

  let dataset: DatasetResource;
  try {
    const config = loadConfigImpl();
    writer.info(dryRun ? "Checking dataset..." : "Creating dataset...");
    dataset = await createDatasetImpl({
      config,
      body,
      dryRun: flags.dryRun,
      computeDiscardedData: flags.computeDiscardedData,
    });
  } catch (error) {
    for (const line of await createErrorLines({ error, body, dryRun })) {
      writer.error(line);
    }
    process.exitCode = 1;
    return;
  }

  if (format === "json") {
    writer.write(JSON.stringify(dataset, null, 2));
    return;
  }

  // The only affected dataset of a create is the new one itself.
  const impact = dataset.changeImpact
    ? formatChangeImpact({
        impact: { ...dataset.changeImpact, affectedDatasets: [] },
      })
    : [];
  if (dryRun) {
    writer.write(chalk.green("Dry run succeeded — dataset was not created."));
    writeSchema({ writer, dataset });
  } else {
    writer.write(
      chalk.green("Created dataset ") +
        chalk.bold(dataset.id) +
        chalk.green(` — "${dataset.label}"`),
    );
  }
  for (const line of impact) writer.write(line);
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
        brief:
          "JSON file with the whole create request, or - for standard input",
        optional: true,
      },
      label: {
        kind: "parsed",
        parse: String,
        brief: "package/name path, unique in the workspace",
        optional: true,
      },
      description: {
        kind: "parsed",
        parse: String,
        brief: "Description",
        optional: true,
      },
      icon: {
        kind: "parsed",
        parse: String,
        brief: "Icon identifier",
        optional: true,
      },
      objectTag: {
        kind: "parsed",
        parse: parseObjectTag,
        brief:
          'Object tag (key=value or a JSON object like \'{"key":["value"]}\'; repeat for multiple)',
        optional: true,
        variadic: true,
      },
      input: {
        kind: "parsed",
        parse: parseInputBinding,
        brief:
          "Input dataset as name=datasetId, read in OPAL as @name (repeat; the first is the primary input)",
        optional: true,
        variadic: true,
      },
      opal: {
        kind: "parsed",
        parse: String,
        brief: "OPAL pipeline of the dataset (newlines allowed)",
        optional: true,
      },
      stageId: {
        kind: "parsed",
        parse: String,
        brief: `Id of the pipeline's stage (default: ${DEFAULT_STAGE_ID})`,
        optional: true,
      },
      opalVersion: {
        kind: "enum",
        values: Object.values(OpalVersion),
        brief: "OPAL language version (default: the earliest)",
        optional: true,
      },
      dryRun: {
        kind: "boolean",
        brief: "Compile and preview the dataset without creating it",
        optional: true,
      },
      computeDiscardedData: {
        kind: "boolean",
        brief: "With --dry-run, also report data that would be discarded",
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
    brief: "Create a derived dataset from an OPAL pipeline",
    fullDescription: [
      "Create a derived (OPAL) dataset via POST /v1/datasets.",
      "",
      "Flags describe a dataset with one pipeline stage: --label, --opal and",
      "one --input per dataset the OPAL reads as @name. Inputs the OPAL declares",
      "itself need not be listed.",
      "",
      "For several stages, stage or pipeline UI state, or Iceberg storage, pass",
      "the whole DatasetCreateRequest as JSON with --file (- reads standard",
      "input) instead of the flags. Its fields are label, description, icon,",
      "objectTags, definition, storage and iceberg; storage and iceberg cannot",
      "change later. A `dataset view --json` document is not a create request.",
      "",
      "--dry-run compiles the definition and shows the schema without saving",
      "anything, so a wrong definition costs no credits.",
      "",
      "Examples:",
      "  observe dataset create --label Logs/errors --input logs=41000001 \\",
      "    --opal 'filter severity = \"error\"'",
      "  observe dataset create --file dataset.json --dry-run",
      "  cat dataset.json | observe dataset create --file - --json",
    ].join("\n"),
  },
});
