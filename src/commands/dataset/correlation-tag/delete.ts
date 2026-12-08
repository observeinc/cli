import { defineCommand } from "../../../lib/stricli-wrappers";
import chalk from "chalk";
import type { LocalContext } from "../../../context";
import {
  type DatasetCorrelationTagsRead,
  listDatasetCorrelationTags,
} from "../../../rest/dataset/list-dataset-correlation-tags";
import { deleteDatasetCorrelationTag } from "../../../rest/dataset/delete-dataset-correlation-tag";
import { ResponseError } from "../../../rest/generated/runtime";
import { loadConfig } from "../../../lib/config";
import { makeDeleteConfirm } from "../../../lib/confirm";
import { errorType, formatApiError } from "../../../lib/format-error";
import { muteStatusWriter } from "../../../lib/writer";
import {
  checkDeleteRow,
  displayPath,
  INHERITED_REFUSAL,
  PATH_SYNTAX,
  RULE_MANAGED_REFUSAL,
  SYSTEM_MANAGED_REFUSAL,
  validateDatasetId,
  validateField,
} from "./parse";

interface DeleteCorrelationTagFlags {
  tag: string;
  field: string;
  path?: string;
  yes?: boolean;
  json?: boolean;
}

export interface DeleteCorrelationTagDeps {
  loadConfig?: typeof loadConfig;
  listDatasetCorrelationTags?: typeof listDatasetCorrelationTags;
  deleteDatasetCorrelationTag?: typeof deleteDatasetCorrelationTag;
  confirmFn?: (name: string) => Promise<boolean>;
}

async function deleteErrorMessage({
  error,
  datasetId,
  mappingId,
}: {
  error: unknown;
  datasetId: string;
  mappingId: string;
}) {
  // The read just found the dataset, so a 404 means the mapping went away.
  if (error instanceof ResponseError && error.response.status === 404) {
    return `Mapping ${mappingId} no longer exists on dataset ${datasetId}.`;
  }
  switch (await errorType(error)) {
    case "correlation_tag_inherited":
      return `Mapping ${mappingId} is inherited from an upstream dataset. ${INHERITED_REFUSAL}`;
    case "correlation_tag_rule_managed":
      return `A discovery rule ${RULE_MANAGED_REFUSAL}`;
    case "correlation_tag_system_managed":
      return SYSTEM_MANAGED_REFUSAL;
    default:
      return `Error: ${await formatApiError(error)}`;
  }
}

export async function remove(
  this: LocalContext,
  flags: DeleteCorrelationTagFlags,
  datasetId: string,
  mappingId: string,
  deps: DeleteCorrelationTagDeps = {},
): Promise<void> {
  const {
    loadConfig: loadConfigImpl = loadConfig,
    listDatasetCorrelationTags: listTags = listDatasetCorrelationTags,
    deleteDatasetCorrelationTag: deleteTag = deleteDatasetCorrelationTag,
    confirmFn,
  } = deps;
  const { process, writer: _writer } = this;
  const writer = muteStatusWriter(_writer, { muted: flags.json === true });
  const path = flags.path ?? "";

  if (flags.json && !flags.yes) {
    writer.error(
      "--json needs --yes: this command asks for confirmation, which cannot be answered with JSON output.",
    );
    process.exitCode = 1;
    return;
  }

  try {
    validateDatasetId(datasetId);
    validateField(flags.field);
  } catch (e) {
    writer.error(e instanceof Error ? e.message : String(e));
    process.exitCode = 1;
    return;
  }

  if (
    !flags.yes &&
    !confirmFn &&
    !(process.stdin as NodeJS.ReadStream | undefined)?.isTTY
  ) {
    writer.error(
      "Deleting a correlation tag mapping is irreversible. Use --yes to confirm in non-interactive mode.",
    );
    process.exitCode = 1;
    return;
  }

  let config: ReturnType<typeof loadConfig>;
  let read: DatasetCorrelationTagsRead;
  try {
    config = loadConfigImpl();
    // Read even with --yes: the checks below need the current mapping.
    read = await listTags({ config, datasetId });
  } catch (error) {
    if (error instanceof ResponseError && error.response.status === 404) {
      writer.error(`Dataset not found: ${datasetId}`);
    } else {
      writer.error(`Error: ${await formatApiError(error)}`);
    }
    process.exitCode = 1;
    return;
  }

  const refusal = checkDeleteRow({
    read,
    datasetId: read.datasetId,
    mappingId,
    tag: flags.tag,
    field: flags.field,
    path,
  });
  if (refusal !== undefined) {
    writer.error(refusal);
    process.exitCode = 1;
    return;
  }

  const description = `${flags.tag} on ${flags.field}, path ${displayPath(path)}`;
  if (!flags.yes) {
    const confirm =
      confirmFn ??
      makeDeleteConfirm({ process, resourceKind: "correlation tag mapping" });
    if (!(await confirm(description))) {
      writer.error("Deletion cancelled.");
      process.exitCode = 1;
      return;
    }
  }

  try {
    await deleteTag({ config, datasetId: read.datasetId, id: mappingId });
  } catch (error) {
    writer.error(
      await deleteErrorMessage({
        error,
        datasetId: read.datasetId,
        mappingId,
      }),
    );
    process.exitCode = 1;
    return;
  }

  if (flags.json) {
    writer.write(
      JSON.stringify(
        {
          datasetId: read.datasetId,
          id: mappingId,
          tag: flags.tag,
          field: flags.field,
          path,
          removed: true,
        },
        null,
        2,
      ),
    );
    return;
  }

  writer.write(
    chalk.green(
      `Removed correlation tag ${flags.tag} from field ${flags.field}, path ${displayPath(path)}, on dataset ${read.datasetId}.`,
    ),
  );
  writer.write(
    "If this dataset also inherits the same mapping, it now shows as inherited.",
  );
}

export const deleteCommand = defineCommand({
  experimental: true,
  loader: async () => remove,
  parameters: {
    positional: {
      kind: "tuple",
      parameters: [
        {
          placeholder: "datasetId",
          brief: "Dataset ID",
          parse: String,
        },
        {
          placeholder: "mappingId",
          brief:
            "Mapping ID, from `observe dataset correlation-tag list <datasetId>`",
          parse: String,
        },
      ],
    },
    flags: {
      tag: {
        kind: "parsed",
        parse: String,
        brief: "Tag key the mapping names, as shown by list",
      },
      field: {
        kind: "parsed",
        parse: String,
        brief: "Field the mapping names, as shown by list",
      },
      path: {
        kind: "parsed",
        parse: String,
        brief: "Path the mapping names (default: the whole field)",
        optional: true,
      },
      yes: {
        kind: "boolean",
        brief: "Skip the confirmation prompt",
        optional: true,
      },
      json: {
        kind: "boolean",
        brief: "Output the result as JSON (requires --yes)",
        optional: true,
      },
    },
    aliases: {
      y: "yes",
    },
  },
  docs: {
    brief: "Remove a correlation tag mapping from a dataset",
    fullDescription: [
      "Remove one correlation tag mapping from a dataset, via",
      "DELETE /v1/datasets/{datasetId}/correlation-tags/{id}.",
      "",
      "--tag, --field and --path must name the same mapping as the ID, so a",
      "mistyped or stale ID cannot remove the wrong one. delete reads the",
      "dataset first, even with --yes, and refuses a mapping the dataset",
      "inherits (remove it on the dataset it comes from) or one a discovery",
      "rule manages.",
      "",
      PATH_SYNTAX,
    ].join("\n"),
  },
});
