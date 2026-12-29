import chalk from "chalk";
import type { LocalContext } from "../../../context";
import { loadConfig } from "../../../lib/config";
import { defineCommand } from "../../../lib/stricli-wrappers";
import type { PipelineSpecUpdateRequest } from "../../../rest/generated";
import { updatePipelineSpec } from "../../../rest/ingest-pipeline/update-pipeline-spec";
import {
  type OutputFlags,
  outputFlags,
  parsePipelineId,
  failWithPipelineError,
  resolveOutput,
} from "../shared";

interface UpdatePipelineSpecFlags extends OutputFlags {
  name?: string;
  description?: string;
  clearDescription?: boolean;
}

function buildUpdateBody(
  flags: UpdatePipelineSpecFlags,
): PipelineSpecUpdateRequest {
  if (flags.description !== undefined && flags.clearDescription) {
    throw new Error(
      "--description and --clear-description cannot be used together",
    );
  }
  const body: PipelineSpecUpdateRequest = {};
  if (flags.name !== undefined) body.name = flags.name;
  if (flags.description !== undefined) body.description = flags.description;
  if (flags.clearDescription) body.description = null;
  if (Object.keys(body).length === 0) {
    throw new Error(
      "Nothing to update. Provide at least one of --name, --description or --clear-description.",
    );
  }
  return body;
}

export interface UpdatePipelineSpecDeps {
  loadConfig?: typeof loadConfig;
  updatePipelineSpec?: typeof updatePipelineSpec;
}

export async function update(
  this: LocalContext,
  flags: UpdatePipelineSpecFlags,
  id: string,
  deps: UpdatePipelineSpecDeps = {},
): Promise<void> {
  const {
    loadConfig: loadConfigImpl = loadConfig,
    updatePipelineSpec: updateImpl = updatePipelineSpec,
  } = deps;
  const { writer, tryPrintStructured } = resolveOutput({
    writer: this.writer,
    flags,
  });

  try {
    const body = buildUpdateBody(flags);
    const config = loadConfigImpl();

    writer.info("Updating pipeline spec...");

    const spec = await updateImpl({ config, id, body, expand: true });

    if (tryPrintStructured(spec)) return;

    writer.write(
      chalk.green("Updated pipeline spec ") +
        chalk.bold(spec.id) +
        chalk.green(` — "${spec.name}"`),
    );
  } catch (error) {
    await failWithPipelineError({
      context: this,
      error,
      notFoundResource: { kind: "Pipeline spec", id },
    });
  }
}

export const updateCommand = defineCommand({
  experimental: true,
  loader: async () => update,
  parameters: {
    positional: {
      kind: "tuple",
      parameters: [
        {
          placeholder: "specId",
          brief: "Pipeline spec ID",
          parse: parsePipelineId,
        },
      ],
    },
    flags: {
      name: {
        kind: "parsed",
        parse: String,
        brief: "New name (e.g. app/service-logs)",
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
      ...outputFlags,
    },
  },
  docs: {
    brief: "Update a pipeline spec",
    fullDescription: [
      "Change the name or description of a pipeline spec. Only the fields you",
      "pass are changed.",
      "",
      "Examples:",
      "  observe ingest-pipeline spec update 41100005 --name app/service-logs-v2",
      "  observe ingest-pipeline spec update 41100005 --clear-description",
    ].join("\n"),
  },
});
