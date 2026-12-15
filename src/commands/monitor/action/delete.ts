import { ResponseError } from "../../../rest/generated/runtime";
import { defineCommand } from "../../../lib/stricli-wrappers";
import type { LocalContext } from "../../../context";
import { getMonitorAction } from "../../../rest/monitor-action/get-monitor-action";
import { deleteMonitorAction } from "../../../rest/monitor-action/delete-monitor-action";
import { loadConfig } from "../../../lib/config";
import { makeDeleteConfirm } from "../../../lib/confirm";
import { formatApiError } from "../../../lib/format-error";
import { muteStatusWriter } from "../../../lib/writer";
import { parseActionId } from "./action-utils";

interface DeleteMonitorActionFlags {
  yes?: boolean;
  force?: boolean;
  json?: boolean;
}

export interface DeleteMonitorActionDeps {
  loadConfig?: typeof loadConfig;
  getMonitorAction?: typeof getMonitorAction;
  deleteMonitorAction?: typeof deleteMonitorAction;
  confirmFn?: (actionName: string) => Promise<boolean>;
}

export async function remove(
  this: LocalContext,
  flags: DeleteMonitorActionFlags,
  actionId: string,
  deps: DeleteMonitorActionDeps = {},
): Promise<void> {
  const {
    loadConfig: loadConfigImpl = loadConfig,
    getMonitorAction: getImpl = getMonitorAction,
    deleteMonitorAction: deleteImpl = deleteMonitorAction,
    confirmFn,
  } = deps;
  const { process, writer: _writer } = this;
  const writer = muteStatusWriter(_writer, { muted: flags.json === true });

  try {
    const id = parseActionId(actionId);
    const config = loadConfigImpl();

    if (!flags.yes) {
      if (
        !confirmFn &&
        !(process.stdin as NodeJS.ReadStream | undefined)?.isTTY
      ) {
        writer.error(
          "Deleting a monitor action is irreversible. Use --yes to confirm deletion in non-interactive mode.",
        );
        process.exitCode = 1;
        return;
      }
      const action = await getImpl({ config, id });
      const confirm =
        confirmFn ??
        makeDeleteConfirm({ process, resourceKind: "monitor action" });
      if (!(await confirm(action.name))) {
        writer.error("Deletion cancelled.");
        process.exitCode = 1;
        return;
      }
    }

    writer.info("Deleting monitor action...");

    await deleteImpl({ config, id, force: flags.force });

    if (flags.json) {
      writer.write(JSON.stringify({ success: true, id }, null, 2));
      return;
    }
    writer.success(`Monitor action ${id} deleted.`);
  } catch (error) {
    writer.error(`Error: ${await formatApiError(error)}`);
    if (error instanceof ResponseError && error.response.status === 409) {
      writer.error(
        `See what uses it with 'observe monitor action dependents ${actionId}'. --force unbinds it from every monitor and dataset first.`,
      );
    }
    process.exitCode = 1;
  }
}

export const deleteCommand = defineCommand({
  experimental: true,
  loader: async () => remove,
  parameters: {
    positional: {
      kind: "tuple",
      parameters: [
        { placeholder: "actionId", brief: "Monitor action ID", parse: String },
      ],
    },
    flags: {
      yes: {
        kind: "boolean",
        brief: "Skip confirmation prompt (required in non-interactive mode)",
        optional: true,
      },
      force: {
        kind: "boolean",
        brief:
          "Unbind the action from every monitor and dataset that uses it, then delete it",
        optional: true,
      },
      json: {
        kind: "boolean",
        brief: "Output the result as JSON",
        optional: true,
      },
    },
    aliases: { y: "yes" },
  },
  docs: {
    brief: "Delete a shared monitor action",
    fullDescription: [
      "Delete a shared action. While a monitor binds it, a dataset sends its",
      "unhealthy notification through it, or it is the account default, the",
      "delete is refused with 409. List what uses it with",
      "`monitor action dependents <id>`.",
      "",
      "--force unbinds the action everywhere and deletes it in one step. A",
      "monitor left with no actions keeps alerting but notifies no one.",
    ].join("\n"),
  },
});
