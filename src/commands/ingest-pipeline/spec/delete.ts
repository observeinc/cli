import chalk from "chalk";
import type { LocalContext } from "../../../context";
import { loadConfig } from "../../../lib/config";
import { makeDeleteConfirm } from "../../../lib/confirm";
import { defineCommand } from "../../../lib/stricli-wrappers";
import { deletePipelineSpec } from "../../../rest/ingest-pipeline/delete-pipeline-spec";
import { getPipelineSpec } from "../../../rest/ingest-pipeline/get-pipeline-spec";
import {
  type OutputFlags,
  outputFlags,
  parsePipelineId,
  failWithPipelineError,
  resolveOutput,
} from "../shared";

interface DeletePipelineSpecFlags extends OutputFlags {
  yes?: boolean;
}

export interface DeletePipelineSpecDeps {
  loadConfig?: typeof loadConfig;
  getPipelineSpec?: typeof getPipelineSpec;
  deletePipelineSpec?: typeof deletePipelineSpec;
  confirmFn?: (name: string) => Promise<boolean>;
}

export async function remove(
  this: LocalContext,
  flags: DeletePipelineSpecFlags,
  id: string,
  deps: DeletePipelineSpecDeps = {},
): Promise<void> {
  const {
    loadConfig: loadConfigImpl = loadConfig,
    getPipelineSpec: getImpl = getPipelineSpec,
    deletePipelineSpec: deleteImpl = deletePipelineSpec,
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
      "Deleting a pipeline spec is irreversible. Use --yes to confirm deletion in non-interactive mode.",
    );
    process.exitCode = 1;
    return;
  }

  try {
    const config = loadConfigImpl();

    if (!flags.yes) {
      const { name, versionCount } = await getImpl({ config, id });
      writer.warn(
        `Deleting pipeline spec ${chalk.bold(id)} also deletes its versions (${versionCount}).`,
      );
      const confirm =
        confirmFn ??
        makeDeleteConfirm({ process, resourceKind: "pipeline spec" });
      if (!(await confirm(name))) {
        writer.error("Deletion cancelled.");
        process.exitCode = 1;
        return;
      }
    }

    await deleteImpl({ config, id });

    if (tryPrintStructured({ success: true, id })) return;

    writer.write(chalk.green(`Deleted pipeline spec ${chalk.bold(id)}.`));
  } catch (error) {
    await failWithPipelineError({
      context: this,
      error,
      notFoundResource: { kind: "Pipeline spec", id },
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
    brief: "Delete a pipeline spec and its versions",
    fullDescription: [
      "Delete a pipeline spec and all of its versions. This cannot be undone.",
      "",
      "The delete is refused while a binding uses one of the versions.",
      "",
      "Examples:",
      "  observe ingest-pipeline spec delete 41100005",
      "  observe ingest-pipeline spec delete 41100005 --yes --json",
    ].join("\n"),
  },
});
