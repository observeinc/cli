import { defineCommand } from "../../lib/stricli-wrappers";
import type { LocalContext } from "../../context";
import { deleteIngestFilter as deleteIngestFilterApi } from "../../rest/ingest-filter/delete-ingest-filter";
import { loadConfig } from "../../lib/config";
import { formatApiError } from "../../lib/format-error";
import { confirm } from "../../lib/confirm";

interface DeleteIngestFilterFlags {
  yes?: boolean;
}

export interface DeleteIngestFilterDeps {
  loadConfig?: typeof loadConfig;
  deleteIngestFilter?: typeof deleteIngestFilterApi;
  confirm?: typeof confirm;
}

export async function deleteIngestFilterCommand(
  this: LocalContext,
  flags: DeleteIngestFilterFlags,
  id: string,
  deps: DeleteIngestFilterDeps = {},
): Promise<void> {
  const {
    loadConfig: loadConfigImpl = loadConfig,
    deleteIngestFilter: deleteIngestFilterImpl = deleteIngestFilterApi,
    confirm: confirmImpl = confirm,
  } = deps;
  const { process, writer } = this;

  try {
    if (!flags.yes) {
      const confirmed = await confirmImpl.call(
        this,
        `Delete ingest filter ${id}? This action is irreversible.`,
      );
      if (!confirmed) {
        writer.error(
          "Deletion cancelled. Re-run with --yes to skip the prompt.",
        );
        process.exitCode = 1;
        return;
      }
    }

    const config = loadConfigImpl();
    await deleteIngestFilterImpl({ config, id });
    writer.success(`Ingest filter ${id} deleted.`);
  } catch (error) {
    writer.error(`Error: ${await formatApiError(error)}`);
    process.exitCode = 1;
  }
}

export const deleteCommand = defineCommand({
  loader: async () => deleteIngestFilterCommand,
  parameters: {
    positional: {
      kind: "tuple",
      parameters: [
        {
          placeholder: "filterId",
          brief: "Ingest filter ID to delete",
          parse: String,
        },
      ],
    },
    flags: {
      yes: {
        kind: "boolean",
        brief: "Skip the confirmation prompt",
        optional: true,
      },
    },
    aliases: { y: "yes" },
  },
  docs: {
    brief: "Delete an ingest filter",
    fullDescription:
      "Permanently delete an ingest filter. This action cannot be undone.",
  },
});
