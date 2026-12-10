import { defineCommand } from "../../../lib/stricli-wrappers";
import chalk from "chalk";
import type { LocalContext } from "../../../context";
import { createDatasetCorrelationTag } from "../../../rest/dataset/create-dataset-correlation-tag";
import { ResponseError } from "../../../rest/generated/runtime";
import { loadConfig } from "../../../lib/config";
import { errorType, formatApiError } from "../../../lib/format-error";
import { muteStatusWriter } from "../../../lib/writer";
import {
  displayPath,
  PATH_SYNTAX,
  validateDatasetId,
  validateField,
  validateTag,
} from "./parse";

interface CreateCorrelationTagFlags {
  tag: string;
  field: string;
  path?: string;
  json?: boolean;
}

export interface CreateCorrelationTagDeps {
  loadConfig?: typeof loadConfig;
  createDatasetCorrelationTag?: typeof createDatasetCorrelationTag;
}

export async function create(
  this: LocalContext,
  flags: CreateCorrelationTagFlags,
  datasetId: string,
  deps: CreateCorrelationTagDeps = {},
): Promise<void> {
  const {
    loadConfig: loadConfigImpl = loadConfig,
    createDatasetCorrelationTag: createTag = createDatasetCorrelationTag,
  } = deps;
  const { process, writer: _writer } = this;
  const writer = muteStatusWriter(_writer, { muted: flags.json === true });
  const path = flags.path ?? "";

  try {
    validateDatasetId(datasetId);
    validateTag(flags.tag);
    validateField(flags.field);
  } catch (e) {
    writer.error(e instanceof Error ? e.message : String(e));
    process.exitCode = 1;
    return;
  }

  try {
    const config = loadConfigImpl();

    writer.info("Adding correlation tag...");

    const created = await createTag({
      config,
      datasetId,
      tag: flags.tag,
      field: flags.field,
      path,
    });
    const id = created.id ?? "";
    const serverDatasetId = created.origin?.id ?? datasetId;

    if (flags.json) {
      writer.write(
        JSON.stringify(
          {
            datasetId: serverDatasetId,
            id,
            tag: created.tag,
            field: created.path.field,
            path: created.path.path,
          },
          null,
          2,
        ),
      );
      return;
    }

    writer.write(
      chalk.green(
        `Added correlation tag ${created.tag} to field ${created.path.field}, path ${displayPath(created.path.path)}, on dataset ${serverDatasetId}. Mapping id: ${id}.`,
      ),
    );
  } catch (error) {
    const status =
      error instanceof ResponseError ? error.response.status : undefined;
    if (status === 404) {
      writer.error(`Dataset not found: ${datasetId}`);
      process.exitCode = 1;
      return;
    }
    writer.error(`Error: ${await formatApiError(error)}`);
    const type = await errorType(error);
    if (status === 409 && type === "conflict") {
      writer.error(
        `Dataset ${datasetId} already has this mapping. Run 'observe dataset correlation-tag list ${datasetId}' to see it.`,
      );
    } else if (status === 403 && type === "quota_exceeded") {
      writer.error("Remove a mapping first.");
    }
    process.exitCode = 1;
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
          placeholder: "datasetId",
          brief: "Dataset ID",
          parse: String,
        },
      ],
    },
    flags: {
      tag: {
        kind: "parsed",
        parse: String,
        brief: "Correlation tag key, such as service.name (1-127 bytes)",
      },
      field: {
        kind: "parsed",
        parse: String,
        brief: "Dataset field to tag",
      },
      path: {
        kind: "parsed",
        parse: String,
        brief:
          "Path inside an object or variant field (default: the whole field)",
        optional: true,
      },
      json: {
        kind: "boolean",
        brief: "Output the created mapping as JSON",
        optional: true,
      },
    },
    aliases: {},
  },
  docs: {
    brief: "Add a correlation tag mapping to a dataset",
    fullDescription: [
      "Map a correlation tag to a field of one dataset, via",
      "POST /v1/datasets/{datasetId}/correlation-tags. Datasets downstream of",
      "this one inherit the mapping.",
      "",
      "Leave --path out to tag the whole field.",
      PATH_SYNTAX,
      "",
      "If this dataset already inherits the same tag, field and path, create",
      "does not fail. It adds a separate mapping owned by this dataset, which",
      "then shadows the inherited one. Run `observe dataset correlation-tag",
      "list` first.",
    ].join("\n"),
  },
});
