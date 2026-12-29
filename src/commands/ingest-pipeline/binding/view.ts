import chalk from "chalk";
import type { LocalContext } from "../../../context";
import { loadConfig } from "../../../lib/config";
import { renderObject } from "../../../lib/formatters/object";
import { defineCommand } from "../../../lib/stricli-wrappers";
import type { DatasetRef } from "../../../rest/generated";
import { getPipelineBinding } from "../../../rest/ingest-pipeline/get-pipeline-binding";
import {
  failWithPipelineError,
  formatUser,
  type OutputFlags,
  outputFlags,
  parsePipelineId,
  resolveOutput,
} from "../shared";
import { formatDataset, formatSpecVersion } from "./format";

function withId({ name, id }: { name: string; id: string }): string {
  return name === id ? id : `${name} (${id})`;
}

function datasetWithId(dataset: DatasetRef | null | undefined) {
  return dataset && withId({ name: formatDataset(dataset), id: dataset.id });
}

export interface ViewPipelineBindingDeps {
  loadConfig?: typeof loadConfig;
  getPipelineBinding?: typeof getPipelineBinding;
}

export async function view(
  this: LocalContext,
  flags: OutputFlags,
  id: string,
  deps: ViewPipelineBindingDeps = {},
): Promise<void> {
  const {
    loadConfig: loadConfigImpl = loadConfig,
    getPipelineBinding: getImpl = getPipelineBinding,
  } = deps;
  const { writer, tryPrintStructured } = resolveOutput({
    writer: this.writer,
    flags,
  });

  try {
    const config = loadConfigImpl();

    writer.info("Fetching pipeline binding...");

    const binding = await getImpl({ config, id, expand: true });

    if (tryPrintStructured(binding)) return;

    const { specVersion, predicate, copyTo, status } = binding;
    writer.write(chalk.bold.white(binding.label));
    if (binding.description) {
      writer.write(chalk.dim(binding.description));
    }
    renderObject(
      {
        id: binding.id,
        state: status.state,
        stateChangedAt: status.stateChangedAt,
        health: status.health,
        healthMessage: status.healthMessage,
        lastHealthCheckAt: status.lastHealthCheckAt,
        enabled: binding.enabled,
        inputSchemaType: binding.inputSchemaType,
        specVersion: withId({
          name: formatSpecVersion(specVersion),
          id: specVersion.id,
        }),
        field: predicate.field,
        routedOn: predicate.routedOn,
        dataset: datasetWithId(binding.pipelineDataset),
        rawCopy: datasetWithId(copyTo?.rawDataset),
        pipelineCopy: datasetWithId(copyTo?.pipelineDataset),
        createdAt: binding.createdAt,
        createdBy: formatUser(binding.createdBy),
        updatedAt: binding.updatedAt,
        updatedBy: formatUser(binding.updatedBy),
        lastError: status.lastError,
        values: predicate.values,
      },
      (text) => writer.write(text),
    );
  } catch (error) {
    await failWithPipelineError({
      context: this,
      error,
      notFoundResource: { kind: "Pipeline binding", id },
    });
  }
}

export const viewCommand = defineCommand({
  experimental: true,
  loader: async () => view,
  parameters: {
    positional: {
      kind: "tuple",
      parameters: [
        {
          placeholder: "bindingId",
          brief: "Pipeline binding ID",
          parse: parsePipelineId,
        },
      ],
    },
    flags: outputFlags,
  },
  docs: {
    brief: "View details and status of a pipeline binding",
    fullDescription: [
      "View one pipeline binding with its state, health and last error.",
      "",
      "The binding works as configured when there is no last error and the state",
      "is Active, or Disabled for a binding with --no-enabled. Provisioning and",
      "Updating mean that a change is still being applied, and the server retries",
      "a failed attempt. Health tells whether data arrives without errors. It is",
      "Unknown until the first check.",
      "",
      "A deleted binding stays in state Deleting until the delete is finished.",
      "After that this command answers that the binding is not found.",
      "",
      "Find the ID with `observe ingest-pipeline binding list`.",
      "",
      "Examples:",
      "  observe ingest-pipeline binding view 41300001",
      "  observe ingest-pipeline binding view 41300001 --json",
    ].join("\n"),
  },
});
