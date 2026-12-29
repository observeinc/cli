import chalk from "chalk";
import type { LocalContext } from "../../../context";
import { loadConfig } from "../../../lib/config";
import { makeDeleteConfirm } from "../../../lib/confirm";
import { defineCommand } from "../../../lib/stricli-wrappers";
import { deletePipelineVersion } from "../../../rest/ingest-pipeline/delete-pipeline-version";
import { getPipelineVersion } from "../../../rest/ingest-pipeline/get-pipeline-version";
import {
  type OutputFlags,
  outputFlags,
  parsePipelineId,
  failWithPipelineError,
  resolveOutput,
} from "../shared";
import { formatVersionName } from "./format-version-name";

interface DeletePipelineVersionFlags extends OutputFlags {
  yes?: boolean;
}

export interface DeletePipelineVersionDeps {
  loadConfig?: typeof loadConfig;
  getPipelineVersion?: typeof getPipelineVersion;
  deletePipelineVersion?: typeof deletePipelineVersion;
  confirmFn?: (name: string) => Promise<boolean>;
}

export async function remove(
  this: LocalContext,
  flags: DeletePipelineVersionFlags,
  specId: string,
  versionId: string,
  deps: DeletePipelineVersionDeps = {},
): Promise<void> {
  const {
    loadConfig: loadConfigImpl = loadConfig,
    getPipelineVersion: getImpl = getPipelineVersion,
    deletePipelineVersion: deleteImpl = deletePipelineVersion,
    confirmFn,
  } = deps;
  const { process } = this;
  const { writer, isStructured, tryPrintStructured } = resolveOutput({
    writer: this.writer,
    flags,
  });

  if (!flags.yes && isStructured) {
    writer.error(
      "JSON and CSV output need --yes: this command asks for confirmation, which would mix with the output.",
    );
    process.exitCode = 1;
    return;
  }
  if (
    !flags.yes &&
    !confirmFn &&
    !(process.stdin as NodeJS.ReadStream | undefined)?.isTTY
  ) {
    writer.error(
      "Deleting a pipeline version is irreversible. Use --yes to confirm deletion in non-interactive mode.",
    );
    process.exitCode = 1;
    return;
  }

  try {
    const config = loadConfigImpl();

    if (!flags.yes) {
      const version = await getImpl({
        config,
        specId,
        versionId,
        expand: true,
      });
      const confirm =
        confirmFn ??
        makeDeleteConfirm({ process, resourceKind: "pipeline version" });
      if (!(await confirm(formatVersionName(version)))) {
        writer.error("Deletion cancelled.");
        process.exitCode = 1;
        return;
      }
    }

    await deleteImpl({ config, specId, versionId });

    if (tryPrintStructured({ success: true, id: versionId })) return;

    writer.write(
      chalk.green(`Deleted pipeline version ${chalk.bold(versionId)}.`),
    );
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

export const deleteCommand = defineCommand({
  experimental: true,
  loader: async () => remove,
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
    flags: {
      yes: {
        kind: "boolean",
        brief:
          "Skip the confirmation prompt (required for JSON and CSV output and in non-interactive mode)",
        optional: true,
      },
      ...outputFlags,
    },
    aliases: { y: "yes" },
  },
  docs: {
    brief: "Delete a pipeline version",
    fullDescription: [
      "Delete one version of a pipeline spec. This cannot be undone.",
      "",
      "The delete is refused while a binding uses the version.",
      "",
      "Examples:",
      "  observe ingest-pipeline version delete 41100005 41200007",
      "  observe ingest-pipeline version delete 41100005 41200007 --yes --json",
    ].join("\n"),
  },
});
