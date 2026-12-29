import chalk from "chalk";
import type { LocalContext } from "../../../context";
import { loadConfig } from "../../../lib/config";
import { defineCommand } from "../../../lib/stricli-wrappers";
import { PipelineInputSchemaType } from "../../../rest/generated";
import { createPipelineSpec } from "../../../rest/ingest-pipeline/create-pipeline-spec";
import {
  type OutputFlags,
  outputFlags,
  failWithPipelineError,
  resolveOutput,
} from "../shared";

interface CreatePipelineSpecFlags extends OutputFlags {
  name: string;
  inputSchemaType: PipelineInputSchemaType;
  description?: string;
}

export interface CreatePipelineSpecDeps {
  loadConfig?: typeof loadConfig;
  createPipelineSpec?: typeof createPipelineSpec;
}

export async function create(
  this: LocalContext,
  flags: CreatePipelineSpecFlags,
  deps: CreatePipelineSpecDeps = {},
): Promise<void> {
  const {
    loadConfig: loadConfigImpl = loadConfig,
    createPipelineSpec: createImpl = createPipelineSpec,
  } = deps;
  const { writer, tryPrintStructured } = resolveOutput({
    writer: this.writer,
    flags,
  });

  try {
    const config = loadConfigImpl();

    writer.info("Creating pipeline spec...");

    const { name, inputSchemaType, description } = flags;
    const spec = await createImpl({
      config,
      body: { name, inputSchemaType, description },
      expand: true,
    });

    if (tryPrintStructured(spec)) return;

    writer.write(
      chalk.green("Created pipeline spec ") +
        chalk.bold(spec.id) +
        chalk.green(` — "${spec.name}"`),
    );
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
      name: {
        kind: "parsed",
        parse: String,
        brief: "Unique name (e.g. app/service-logs)",
      },
      inputSchemaType: {
        kind: "enum",
        values: Object.values(PipelineInputSchemaType),
        brief:
          "Type of data the pipeline reads: Any (raw observations) or OtelLogs (OpenTelemetry logs)",
      },
      description: {
        kind: "parsed",
        parse: String,
        brief: "Description",
        optional: true,
      },
      ...outputFlags,
    },
  },
  docs: {
    brief: "Create a pipeline spec",
    fullDescription: [
      "Create a pipeline spec. It starts without versions.",
      "",
      "The input schema type cannot be changed later.",
      "",
      "Example:",
      "  observe ingest-pipeline spec create --name app/service-logs --input-schema-type OtelLogs",
    ].join("\n"),
  },
});
