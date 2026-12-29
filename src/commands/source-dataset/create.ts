import { defineCommand } from "../../lib/stricli-wrappers";
import chalk from "chalk";
import type { LocalContext } from "../../context";
import { createSourceDataset } from "../../rest/source-dataset/create-source-dataset";
import {
  type SourceDatasetCreateRequest,
  SourceDatasetKind,
  SourceDatasetSchemaType,
  DatasetStorage,
} from "../../rest/generated";
import { loadConfig } from "../../lib/config";
import { errorType, formatApiError } from "../../lib/format-error";
import { muteStatusWriter } from "../../lib/writer";
import {
  buildObjectTags,
  type ObjectTags,
  parseObjectTag,
  parseRetentionDays,
} from "./parse";

// The kinds --kind accepts. buildCreateBody must handle each one.
const CREATE_KINDS = [
  SourceDatasetKind.Ingest,
  SourceDatasetKind.Pipeline,
] as const;

interface CreateSourceDatasetFlags {
  label: string;
  description?: string;
  icon?: string;
  objectTag?: ObjectTags[];
  retentionDays?: number;
  kind?: (typeof CREATE_KINDS)[number];
  schemaType?: SourceDatasetSchemaType;
  storage?: DatasetStorage;
  storageIntegrationId?: string;
  json?: boolean;
}

export function buildCreateBody(
  flags: CreateSourceDatasetFlags,
): SourceDatasetCreateRequest {
  const isPipeline = flags.kind === SourceDatasetKind.Pipeline;
  if (isPipeline) {
    const ingestOnlyFlags = [
      flags.schemaType !== undefined && "--schema-type",
      flags.storage !== undefined && "--storage",
      flags.storageIntegrationId !== undefined && "--storage-integration-id",
    ].filter((name) => name !== false);
    if (ingestOnlyFlags.length > 0) {
      throw new Error(
        `--kind Pipeline cannot be used with ${ingestOnlyFlags.join(", ")}`,
      );
    }
  }
  if (
    flags.storageIntegrationId !== undefined &&
    flags.storage !== DatasetStorage.Iceberg
  ) {
    throw new Error("--storage-integration-id requires --storage Iceberg");
  }
  if (
    flags.storage === DatasetStorage.Iceberg &&
    flags.storageIntegrationId === undefined
  ) {
    throw new Error("--storage Iceberg requires --storage-integration-id");
  }

  const body: SourceDatasetCreateRequest = { label: flags.label };
  if (flags.description !== undefined) body.description = flags.description;
  if (flags.icon !== undefined) body.icon = flags.icon;
  if (flags.objectTag !== undefined) {
    body.objectTags = buildObjectTags(flags.objectTag);
  }
  if (flags.retentionDays !== undefined) {
    body.dataRetentionDays = flags.retentionDays;
  }
  const kind = flags.kind ?? SourceDatasetKind.Ingest;
  switch (kind) {
    case SourceDatasetKind.Pipeline:
      body.dataSource = { kind, pipeline: {} };
      break;
    case SourceDatasetKind.Ingest:
      if (flags.schemaType !== undefined || flags.storage !== undefined) {
        body.dataSource = {
          kind,
          ingest: {
            storage: flags.storage,
            schemaType: flags.schemaType,
            iceberg:
              flags.storageIntegrationId !== undefined
                ? { storageIntegrationId: flags.storageIntegrationId }
                : undefined,
          },
        };
      }
      break;
    default:
      kind satisfies never;
  }
  return body;
}

export interface CreateSourceDatasetDeps {
  loadConfig?: typeof loadConfig;
  createSourceDataset?: typeof createSourceDataset;
}

export async function create(
  this: LocalContext,
  flags: CreateSourceDatasetFlags,
  deps: CreateSourceDatasetDeps = {},
): Promise<void> {
  const {
    loadConfig: loadConfigImpl = loadConfig,
    createSourceDataset: createSD = createSourceDataset,
  } = deps;
  const { process, writer: _writer } = this;
  const writer = muteStatusWriter(_writer, { muted: flags.json === true });

  let body: SourceDatasetCreateRequest;
  try {
    body = buildCreateBody(flags);
  } catch (e) {
    writer.error(e instanceof Error ? e.message : String(e));
    process.exitCode = 1;
    return;
  }

  try {
    const config = loadConfigImpl();

    writer.info("Creating source dataset...");

    const dataset = await createSD({ config, body });

    if (flags.json) {
      writer.write(JSON.stringify(dataset, null, 2));
      return;
    }

    writer.write(
      chalk.green("Created source dataset ") +
        chalk.bold(dataset.id) +
        chalk.green(` — "${dataset.label}"`),
    );
  } catch (error) {
    writer.error(`Error: ${await formatApiError(error)}`);
    if ((await errorType(error)) === "already_exists") {
      writer.error(
        "Pick another name, or change the existing dataset with `observe source-dataset update`.",
      );
    }
    process.exitCode = 1;
  }
}

export const createCommand = defineCommand({
  experimental: true,
  loader: async () => create,
  parameters: {
    positional: {
      kind: "tuple",
      parameters: [],
    },
    flags: {
      label: {
        kind: "parsed",
        parse: String,
        brief: "Name as a package/name path (e.g. Logs/checkout)",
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
          'Object tag as key=value or a JSON object like \'{"key":["value"]}\' (repeat for multiple)',
        optional: true,
        variadic: true,
      },
      retentionDays: {
        kind: "parsed",
        parse: parseRetentionDays,
        brief: "Retention override in days (requires a workspace admin)",
        optional: true,
      },
      kind: {
        kind: "enum",
        values: CREATE_KINDS,
        brief: "How the dataset gets its data (default Ingest)",
        optional: true,
      },
      schemaType: {
        kind: "enum",
        values: Object.values(SourceDatasetSchemaType),
        brief: "Signal type to create (default Any, inferred from the data)",
        optional: true,
      },
      storage: {
        kind: "enum",
        values: Object.values(DatasetStorage),
        brief: "Where the data is stored (default Native)",
        optional: true,
      },
      storageIntegrationId: {
        kind: "parsed",
        parse: String,
        brief:
          "Storage integration ID (required with --storage Iceberg; see `observe storage-integration list`)",
        optional: true,
      },
      json: {
        kind: "boolean",
        brief: "Output the created source dataset as JSON",
        optional: true,
      },
    },
    aliases: {},
  },
  docs: {
    brief: "Create a source dataset",
    fullDescription: [
      "Create a source dataset via the /v1/source-datasets REST API.",
      "",
      "Kind, signal type, storage and storage integration cannot be changed later.",
      "Find the storage integration id with `observe storage-integration list`.",
      "",
      "A Pipeline dataset is the destination of an ingest pipeline binding.",
      "It has no signal type or storage choice.",
      "",
      "Examples:",
      "  observe source-dataset create --label Logs/checkout --schema-type OtelLogs",
      "  observe source-dataset create --label Logs/checkout-parsed --kind Pipeline",
    ].join("\n"),
  },
});
