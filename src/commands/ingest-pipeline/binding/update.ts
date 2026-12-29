import type { LocalContext } from "../../../context";
import { loadConfig } from "../../../lib/config";
import { defineCommand } from "../../../lib/stricli-wrappers";
import { PipelineCopyKind } from "../../../rest/generated";
import type { PipelineBindingUpdateBody } from "../../../rest/ingest-pipeline/pipeline-binding-body";
import { updatePipelineBinding } from "../../../rest/ingest-pipeline/update-pipeline-binding";
import {
  failWithPipelineError,
  type OutputFlags,
  outputFlags,
  parsePipelineId,
  resolveOutput,
} from "../shared";
import { printBindingChange } from "./format";

interface UpdatePipelineBindingFlags extends OutputFlags {
  label?: string;
  versionId?: string;
  field?: string;
  value?: readonly string[];
  datasetId?: string;
  rawCopyDatasetId?: string;
  clearRawCopy?: boolean;
  description?: string;
  clearDescription?: boolean;
  enabled?: boolean;
}

function buildUpdateBody(
  flags: UpdatePipelineBindingFlags,
): PipelineBindingUpdateBody {
  if (flags.description !== undefined && flags.clearDescription) {
    throw new Error(
      "--description and --clear-description cannot be used together",
    );
  }
  if (flags.rawCopyDatasetId !== undefined && flags.clearRawCopy) {
    throw new Error(
      "--raw-copy-dataset-id and --clear-raw-copy cannot be used together",
    );
  }
  const body: PipelineBindingUpdateBody = {};
  if (flags.label !== undefined) body.label = flags.label;
  if (flags.description !== undefined) body.description = flags.description;
  if (flags.clearDescription) body.description = null;
  if (flags.versionId !== undefined) body.specVersion = { id: flags.versionId };
  if (flags.field !== undefined) body.predicate = { field: flags.field };
  if (flags.value !== undefined) {
    body.predicate = { ...body.predicate, values: [...flags.value] };
  }
  if (flags.datasetId !== undefined) {
    body.pipelineDataset = { id: flags.datasetId };
  }
  if (flags.rawCopyDatasetId !== undefined) {
    body.copyTo = {
      kind: PipelineCopyKind.RawDataset,
      rawDataset: { id: flags.rawCopyDatasetId },
    };
  }
  if (flags.clearRawCopy) body.copyTo = null;
  if (flags.enabled !== undefined) body.enabled = flags.enabled;
  if (Object.keys(body).length === 0) {
    throw new Error(
      "Nothing to update. Pass at least one flag that changes the binding, such as --label or --value.",
    );
  }
  return body;
}

export interface UpdatePipelineBindingDeps {
  loadConfig?: typeof loadConfig;
  updatePipelineBinding?: typeof updatePipelineBinding;
}

export async function update(
  this: LocalContext,
  flags: UpdatePipelineBindingFlags,
  id: string,
  deps: UpdatePipelineBindingDeps = {},
): Promise<void> {
  const {
    loadConfig: loadConfigImpl = loadConfig,
    updatePipelineBinding: updateImpl = updatePipelineBinding,
  } = deps;
  const { writer, tryPrintStructured } = resolveOutput({
    writer: this.writer,
    flags,
  });

  // A 404 can also mean the version or a dataset, so only the server message
  // tells which one is missing.
  const namesOtherResource =
    flags.versionId !== undefined ||
    flags.datasetId !== undefined ||
    flags.rawCopyDatasetId !== undefined;

  try {
    const body = buildUpdateBody(flags);
    const config = loadConfigImpl();

    writer.info("Updating pipeline binding...");

    const binding = await updateImpl({ config, id, body, expand: true });

    if (tryPrintStructured(binding)) return;

    printBindingChange({ writer, action: "Updated", binding });
  } catch (error) {
    await failWithPipelineError({
      context: this,
      error,
      notFoundResource: namesOtherResource
        ? undefined
        : { kind: "Pipeline binding", id },
    });
  }
}

export const updateCommand = defineCommand({
  experimental: true,
  loader: async () => update,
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
      label: {
        kind: "parsed",
        parse: String,
        brief: "New label",
        optional: true,
      },
      versionId: {
        kind: "parsed",
        parse: parsePipelineId,
        brief: "ID of the spec version to use from now on",
        optional: true,
      },
      field: {
        kind: "parsed",
        parse: String,
        brief: "String field of the spec version to match on",
        optional: true,
      },
      value: {
        kind: "parsed",
        parse: String,
        brief:
          "Value of the field to take. Replaces all current values: repeat the flag for every value to keep",
        optional: true,
        variadic: true,
      },
      datasetId: {
        kind: "parsed",
        parse: parsePipelineId,
        brief: "ID of the pipeline dataset to store the data in from now on",
        optional: true,
      },
      rawCopyDatasetId: {
        kind: "parsed",
        parse: parsePipelineId,
        brief:
          "ID of a source dataset that also gets the matching data, unprocessed",
        optional: true,
      },
      clearRawCopy: {
        kind: "boolean",
        brief: "Stop the unprocessed copy",
        optional: true,
      },
      description: {
        kind: "parsed",
        parse: String,
        brief: "New description",
        optional: true,
      },
      clearDescription: {
        kind: "boolean",
        brief: "Remove the description",
        optional: true,
      },
      enabled: {
        kind: "boolean",
        brief:
          "Take data (--enabled) or stop taking data (--no-enabled). Unchanged if omitted",
        optional: true,
      },
      ...outputFlags,
    },
  },
  docs: {
    brief: "Update a pipeline binding",
    fullDescription: [
      "Change a pipeline binding. Only the fields you pass are changed.",
      "",
      "--value replaces all values. To add one, pass the current values too. See",
      "them with `observe ingest-pipeline binding view <bindingId>`.",
      "",
      "A new label or description applies at once. Any other change is not in",
      "place when this command returns, and the previous configuration keeps",
      "running until it is. Check the state with",
      "`observe ingest-pipeline binding view <bindingId>`.",
      "",
      "Examples:",
      "  observe ingest-pipeline binding update 41300001 --value cart --value checkout",
      "  observe ingest-pipeline binding update 41300001 --version-id 41200008",
      "  observe ingest-pipeline binding update 41300001 --clear-description --clear-raw-copy",
      "  observe ingest-pipeline binding update 41300001 --no-enabled",
    ].join("\n"),
  },
});
