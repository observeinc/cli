import type { LocalContext } from "../../../context";
import { loadConfig } from "../../../lib/config";
import { defineCommand } from "../../../lib/stricli-wrappers";
import { PipelineCopyKind } from "../../../rest/generated";
import { createPipelineBinding } from "../../../rest/ingest-pipeline/create-pipeline-binding";
import type { PipelineBindingCreateBody } from "../../../rest/ingest-pipeline/pipeline-binding-body";
import {
  failWithPipelineError,
  type OutputFlags,
  outputFlags,
  parsePipelineId,
  resolveOutput,
} from "../shared";
import { printBindingChange } from "./format";

interface CreatePipelineBindingFlags extends OutputFlags {
  label: string;
  versionId: string;
  field: string;
  value: readonly string[];
  datasetId: string;
  rawCopyDatasetId?: string;
  description?: string;
  enabled?: boolean;
}

function buildCreateBody(
  flags: CreatePipelineBindingFlags,
): PipelineBindingCreateBody {
  return {
    label: flags.label,
    description: flags.description,
    specVersion: { id: flags.versionId },
    predicate: { field: flags.field, values: [...flags.value] },
    pipelineDataset: { id: flags.datasetId },
    copyTo:
      flags.rawCopyDatasetId === undefined
        ? undefined
        : {
            kind: PipelineCopyKind.RawDataset,
            rawDataset: { id: flags.rawCopyDatasetId },
          },
    enabled: flags.enabled,
  };
}

export interface CreatePipelineBindingDeps {
  loadConfig?: typeof loadConfig;
  createPipelineBinding?: typeof createPipelineBinding;
}

export async function create(
  this: LocalContext,
  flags: CreatePipelineBindingFlags,
  deps: CreatePipelineBindingDeps = {},
): Promise<void> {
  const {
    loadConfig: loadConfigImpl = loadConfig,
    createPipelineBinding: createImpl = createPipelineBinding,
  } = deps;
  const { writer, tryPrintStructured } = resolveOutput({
    writer: this.writer,
    flags,
  });

  try {
    const config = loadConfigImpl();

    writer.info("Creating pipeline binding...");

    const binding = await createImpl({
      config,
      body: buildCreateBody(flags),
      expand: true,
    });

    if (tryPrintStructured(binding)) return;

    printBindingChange({ writer, action: "Created", binding });
  } catch (error) {
    await failWithPipelineError({ context: this, error });
  }
}

export const createCommand = defineCommand({
  experimental: true,
  loader: async () => create,
  parameters: {
    positional: { kind: "tuple", parameters: [] },
    flags: {
      label: {
        kind: "parsed",
        parse: String,
        brief: "Label (does not have to be unique)",
      },
      versionId: {
        kind: "parsed",
        parse: parsePipelineId,
        brief: "ID of the spec version that transforms the data",
      },
      field: {
        kind: "parsed",
        parse: String,
        brief: "String field of the spec version to match on",
      },
      value: {
        kind: "parsed",
        parse: String,
        brief:
          "Value of the field to take, matched exactly and case-sensitively. Repeat the flag for more values",
        variadic: true,
      },
      datasetId: {
        kind: "parsed",
        parse: parsePipelineId,
        brief: "ID of the pipeline dataset that stores the transformed data",
      },
      rawCopyDatasetId: {
        kind: "parsed",
        parse: parsePipelineId,
        brief:
          "ID of a source dataset that also gets the matching data, unprocessed",
        optional: true,
      },
      description: {
        kind: "parsed",
        parse: String,
        brief: "Description",
        optional: true,
      },
      enabled: {
        kind: "boolean",
        brief:
          "Take data as soon as the binding is ready (default). --no-enabled creates it without taking data",
        optional: true,
      },
      ...outputFlags,
    },
  },
  docs: {
    brief: "Create a pipeline binding",
    fullDescription: [
      "Create a pipeline binding. Data whose field has one of the values is",
      "transformed by the spec version and stored in the pipeline dataset.",
      "",
      "The dataset must exist and be a pipeline dataset. Create one with",
      "`observe source-dataset create --kind Pipeline`.",
      "",
      "The binding is not ready when this command returns. Check the state with",
      "`observe ingest-pipeline binding view <bindingId>`. Do not repeat the",
      "create: the server retries on its own.",
      "",
      "Examples:",
      "  observe ingest-pipeline binding create --label checkout --version-id 41200007 --field serviceName --value checkout --dataset-id 41100020",
      "  observe ingest-pipeline binding create --label shop --version-id 41200007 --field serviceName --value cart --value checkout --dataset-id 41100020 --raw-copy-dataset-id 41100030 --no-enabled",
    ].join("\n"),
  },
});
