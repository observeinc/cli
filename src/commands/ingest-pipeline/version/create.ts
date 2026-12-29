import chalk from "chalk";
import type { LocalContext } from "../../../context";
import { loadConfig } from "../../../lib/config";
import { defineCommand } from "../../../lib/stricli-wrappers";
import { createPipelineVersion } from "../../../rest/ingest-pipeline/create-pipeline-version";
import {
  type OutputFlags,
  outputFlags,
  parsePipelineId,
  failWithPipelineError,
  resolveOutput,
} from "../shared";
import { readStagesFile } from "../stages-file";
import { formatVersionName } from "./format-version-name";

interface CreatePipelineVersionFlags extends OutputFlags {
  version: string;
  file: string;
  description?: string;
}

export interface CreatePipelineVersionDeps {
  loadConfig?: typeof loadConfig;
  createPipelineVersion?: typeof createPipelineVersion;
  readFile?: (path: string) => string;
}

export async function create(
  this: LocalContext,
  flags: CreatePipelineVersionFlags,
  specId: string,
  deps: CreatePipelineVersionDeps = {},
): Promise<void> {
  const {
    loadConfig: loadConfigImpl = loadConfig,
    createPipelineVersion: createImpl = createPipelineVersion,
    readFile,
  } = deps;
  const { writer, tryPrintStructured } = resolveOutput({
    writer: this.writer,
    flags,
  });

  try {
    const stages = readStagesFile({ path: flags.file, readFile });
    const config = loadConfigImpl();

    writer.info("Publishing pipeline version...");

    const { version: versionNumber, description } = flags;
    const version = await createImpl({
      config,
      specId,
      body: { version: versionNumber, description, stages },
      expand: true,
    });

    if (tryPrintStructured(version)) return;

    writer.write(
      chalk.green("Published pipeline version ") +
        chalk.bold(version.id) +
        chalk.green(` — "${formatVersionName(version)}"`),
    );
  } catch (error) {
    await failWithPipelineError({
      context: this,
      error,
      notFoundResource: { kind: "Pipeline spec", id: specId },
    });
  }
}

export const createCommand = defineCommand({
  experimental: true,
  loader: async () => create,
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
      version: {
        kind: "parsed",
        parse: String,
        brief: "Semantic version, unique within the spec (e.g. 1.0.0)",
      },
      file: {
        kind: "parsed",
        parse: String,
        brief:
          'Path to a JSON file with an array of stages, or an object with a "stages" array',
      },
      description: {
        kind: "parsed",
        parse: String,
        brief: "What changed in this version",
        optional: true,
      },
      ...outputFlags,
    },
  },
  docs: {
    brief: "Publish a new version of a pipeline spec",
    fullDescription: [
      "Publish a new version of a pipeline spec. A version cannot be changed later.",
      "",
      "The file holds a JSON array of stages, or an object with a `stages` array.",
      "So the output of `version view --format json` can be edited and published",
      "again. Only its stages are read: the version number and the description",
      "come from the flags.",
      "",
      "All stages are checked before anything is published, and every problem is",
      "listed. Try the stages on real logs first with",
      "`observe ingest-pipeline preview`.",
      "",
      "Examples:",
      "  observe ingest-pipeline version create 41100005 --version 1.0.0 --file stages.json",
      '  observe ingest-pipeline version create 41100005 --version 1.1.0 --file version.json --description "Add severity"',
    ].join("\n"),
  },
});
