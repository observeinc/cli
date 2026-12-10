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
  describeMapping,
  displayPath,
  INHERITED_REFUSAL,
  PATH_SYNTAX,
  RULE_MANAGED_REFUSAL,
  SYSTEM_MANAGED_REFUSAL,
  validateDatasetId,
} from "./parse";

interface DeleteCorrelationTagFlags {
  tag?: string;
  field?: string;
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

  if (flags.json && !flags.yes) {
    writer.error(
      "--json needs --yes: this command asks for confirmation, which cannot be answered with JSON output.",
    );
    process.exitCode = 1;
    return;
  }

  try {
    validateDatasetId(datasetId);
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

  const check = checkDeleteRow({
    read,
    datasetId: read.datasetId,
    mappingId,
    tag: flags.tag,
    field: flags.field,
    path: flags.path,
  });
  if ("refusal" in check) {
    writer.error(check.refusal);
    process.exitCode = 1;
    return;
  }
  // Describe what the server says the id names, not what the flags say.
  const { row } = check;
  const dataset = `${read.label} (${read.datasetId})`;

  const description = `${describeMapping(row)}, on dataset ${dataset}`;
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
          tag: row.tag,
          field: row.field,
          path: row.path,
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
      `Removed correlation tag ${row.tag} from field ${row.field}, path ${displayPath(row.path)}, on dataset ${dataset}.`,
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
        brief: "Refuse unless the mapping has this tag key",
        optional: true,
      },
      field: {
        kind: "parsed",
        parse: String,
        brief: "Refuse unless the mapping is on this field",
        optional: true,
      },
      path: {
        kind: "parsed",
        parse: String,
        brief:
          'Refuse unless the mapping has this path ("" for the whole field)',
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
      "delete reads the dataset first, even with --yes, and asks for",
      "confirmation naming the mapping the ID belongs to. It refuses a mapping",
      "the dataset inherits (remove it on the dataset it comes from) or one a",
      "discovery rule manages.",
      "",
      "--tag, --field and --path are optional checks: each one given must match",
      "the mapping, or nothing is deleted. Scripts and agents that pass --yes",
      "should give them, because no prompt shows what the ID names. Leaving",
      '--path out skips the path check; --path "" requires the whole field.',
      "",
      PATH_SYNTAX,
    ].join("\n"),
  },
});
