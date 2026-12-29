import type { LocalContext } from "../../../context";
import { loadConfig } from "../../../lib/config";
import { makeDeleteConfirm } from "../../../lib/confirm";
import { defineCommand } from "../../../lib/stricli-wrappers";
import { deletePipelineBinding } from "../../../rest/ingest-pipeline/delete-pipeline-binding";
import { getPipelineBinding } from "../../../rest/ingest-pipeline/get-pipeline-binding";
import {
  failWithPipelineError,
  type OutputFlags,
  outputFlags,
  parsePipelineId,
  resolveOutput,
} from "../shared";
import { formatDataset, printBindingChange } from "./format";

interface DeletePipelineBindingFlags extends OutputFlags {
  yes?: boolean;
}

export interface DeletePipelineBindingDeps {
  loadConfig?: typeof loadConfig;
  getPipelineBinding?: typeof getPipelineBinding;
  deletePipelineBinding?: typeof deletePipelineBinding;
  confirmFn?: (name: string) => Promise<boolean>;
}

export async function remove(
  this: LocalContext,
  flags: DeletePipelineBindingFlags,
  id: string,
  deps: DeletePipelineBindingDeps = {},
): Promise<void> {
  const {
    loadConfig: loadConfigImpl = loadConfig,
    getPipelineBinding: getImpl = getPipelineBinding,
    deletePipelineBinding: deleteImpl = deletePipelineBinding,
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
      "Deleting a pipeline binding is irreversible. Use --yes to confirm deletion in non-interactive mode.",
    );
    process.exitCode = 1;
    return;
  }

  try {
    const config = loadConfigImpl();

    if (!flags.yes) {
      const { label, pipelineDataset } = await getImpl({
        config,
        id,
        expand: true,
      });
      writer.warn(
        `After the delete, this binding adds no more data to dataset "${formatDataset(pipelineDataset)}". The dataset and its data are kept.`,
      );
      const confirm =
        confirmFn ??
        makeDeleteConfirm({ process, resourceKind: "pipeline binding" });
      if (!(await confirm(label))) {
        writer.error("Deletion cancelled.");
        process.exitCode = 1;
        return;
      }
    }

    const binding = await deleteImpl({ config, id });

    if (tryPrintStructured(binding)) return;

    printBindingChange({ writer, action: "Deleting", binding });
  } catch (error) {
    await failWithPipelineError({
      context: this,
      error,
      notFoundResource: { kind: "Pipeline binding", id },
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
          placeholder: "bindingId",
          brief: "Pipeline binding ID",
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
    brief: "Delete a pipeline binding",
    fullDescription: [
      "Delete a pipeline binding. This cannot be undone. The dataset and the data",
      "already in it are kept.",
      "",
      "The delete is not finished when this command returns. The binding stays in",
      "state Deleting until then. After that",
      "`observe ingest-pipeline binding view <bindingId>` answers that it is not",
      "found. Its spec version and dataset cannot be deleted before that.",
      "",
      "Examples:",
      "  observe ingest-pipeline binding delete 41300001",
      "  observe ingest-pipeline binding delete 41300001 --yes --json",
    ].join("\n"),
  },
});
