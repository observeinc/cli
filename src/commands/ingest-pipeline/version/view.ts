import chalk from "chalk";
import type { LocalContext } from "../../../context";
import { loadConfig } from "../../../lib/config";
import { renderObject } from "../../../lib/formatters/object";
import { defineCommand } from "../../../lib/stricli-wrappers";
import { getPipelineVersion } from "../../../rest/ingest-pipeline/get-pipeline-version";
import {
  formatUser,
  type OutputFlags,
  outputFlags,
  parsePipelineId,
  failWithPipelineError,
  resolveOutput,
} from "../shared";
import { formatVersionName } from "./format-version-name";

export interface ViewPipelineVersionDeps {
  loadConfig?: typeof loadConfig;
  getPipelineVersion?: typeof getPipelineVersion;
}

export async function view(
  this: LocalContext,
  flags: OutputFlags,
  specId: string,
  versionId: string,
  deps: ViewPipelineVersionDeps = {},
): Promise<void> {
  const {
    loadConfig: loadConfigImpl = loadConfig,
    getPipelineVersion: getImpl = getPipelineVersion,
  } = deps;
  const { writer, tryPrintStructured } = resolveOutput({
    writer: this.writer,
    flags,
  });

  try {
    const config = loadConfigImpl();

    writer.info("Fetching pipeline version...");

    const version = await getImpl({ config, specId, versionId, expand: true });

    if (tryPrintStructured(version)) return;

    writer.write(chalk.bold.white(formatVersionName(version)));
    if (version.description) {
      writer.write(chalk.dim(version.description));
    }
    renderObject(
      {
        id: version.id,
        specId: version.spec.id,
        createdAt: version.createdAt,
        createdBy: formatUser(version.createdBy),
        outputSchema: version.outputSchema,
      },
      (text) => writer.write(text),
    );
    writer.write(chalk.bold(`Stages (${version.stages.length})`));
    writer.write(chalk.dim("-".repeat(60)));
    writer.write(JSON.stringify(version.stages, null, 2));
  } catch (error) {
    await failWithPipelineError({
      context: this,
      error,
      notFoundResource: {
        kind: "Pipeline version",
        id: `${versionId} in spec ${specId}`,
      },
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
        {
          placeholder: "versionId",
          brief: "Pipeline version ID",
          parse: parsePipelineId,
        },
      ],
    },
    flags: outputFlags,
  },
  docs: {
    brief: "View a pipeline version with its stages",
    fullDescription: [
      "View one pipeline version with its output schema and stages.",
      "",
      "Find the ID with `observe ingest-pipeline version list <specId>`.",
      "",
      "JSON output can be edited and published as a new version with",
      "`version create --file`.",
      "",
      "Examples:",
      "  observe ingest-pipeline version view 41100005 41200007",
      "  observe ingest-pipeline version view 41100005 41200007 --format json > version.json",
    ].join("\n"),
  },
});
