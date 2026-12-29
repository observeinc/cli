import chalk from "chalk";
import type { LocalContext } from "../../../context";
import { loadConfig } from "../../../lib/config";
import { renderObject } from "../../../lib/formatters/object";
import { defineCommand } from "../../../lib/stricli-wrappers";
import { getPipelineSpec } from "../../../rest/ingest-pipeline/get-pipeline-spec";
import {
  formatUser,
  formatVersion,
  type OutputFlags,
  outputFlags,
  parsePipelineId,
  failWithPipelineError,
  resolveOutput,
} from "../shared";

export interface ViewPipelineSpecDeps {
  loadConfig?: typeof loadConfig;
  getPipelineSpec?: typeof getPipelineSpec;
}

export async function view(
  this: LocalContext,
  flags: OutputFlags,
  id: string,
  deps: ViewPipelineSpecDeps = {},
): Promise<void> {
  const {
    loadConfig: loadConfigImpl = loadConfig,
    getPipelineSpec: getImpl = getPipelineSpec,
  } = deps;
  const { writer, tryPrintStructured } = resolveOutput({
    writer: this.writer,
    flags,
  });

  try {
    const config = loadConfigImpl();

    writer.info("Fetching pipeline spec...");

    const spec = await getImpl({ config, id, expand: true });

    if (tryPrintStructured(spec)) return;

    writer.write(chalk.bold.white(spec.name));
    if (spec.description) {
      writer.write(chalk.dim(spec.description));
    }
    renderObject(
      {
        id: spec.id,
        inputSchemaType: spec.inputSchemaType,
        latestVersion: formatVersion(spec.latestVersion),
        versionCount: spec.versionCount,
        createdAt: spec.createdAt,
        createdBy: formatUser(spec.createdBy),
        updatedAt: spec.updatedAt,
        updatedBy: formatUser(spec.updatedBy),
      },
      (text) => writer.write(text),
    );
  } catch (error) {
    await failWithPipelineError({
      context: this,
      error,
      notFoundResource: { kind: "Pipeline spec", id },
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
          placeholder: "specId",
          brief: "Pipeline spec ID",
          parse: parsePipelineId,
        },
      ],
    },
    flags: outputFlags,
  },
  docs: {
    brief: "View details of a pipeline spec",
    fullDescription: [
      "View one pipeline spec with its latest version and number of versions.",
      "",
      "Find the ID with `observe ingest-pipeline spec list`.",
      "",
      "Example:",
      "  observe ingest-pipeline spec view 41100005",
    ].join("\n"),
  },
});
