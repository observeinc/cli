import { defineCommand } from "../../lib/stricli-wrappers";
import type { LocalContext } from "../../context";
import { updateIngestFilter } from "../../rest/ingest-filter/update-ingest-filter";
import { loadConfig } from "../../lib/config";
import { formatApiError } from "../../lib/format-error";
import { parseDropRate, parsePipeline } from "./parsers";

interface UpdateIngestFilterFlags {
  label?: string;
  description?: string;
  pipeline?: string;
  dropRate?: number;
  enabled?: boolean;
}

export interface UpdateIngestFilterDeps {
  loadConfig?: typeof loadConfig;
  updateIngestFilter?: typeof updateIngestFilter;
}

export async function update(
  this: LocalContext,
  flags: UpdateIngestFilterFlags,
  id: string,
  deps: UpdateIngestFilterDeps = {},
): Promise<void> {
  const {
    loadConfig: loadConfigImpl = loadConfig,
    updateIngestFilter: updateIngestFilterImpl = updateIngestFilter,
  } = deps;
  const { process, writer } = this;

  try {
    const ingestFiltersUpdateRequest = {
      ...(flags.label != null && { label: flags.label }),
      ...(flags.description != null && { description: flags.description }),
      ...(flags.pipeline != null && { pipeline: flags.pipeline }),
      ...(flags.dropRate != null && { dropRate: flags.dropRate }),
      ...(flags.enabled != null && { enabled: flags.enabled }),
    };

    if (Object.keys(ingestFiltersUpdateRequest).length === 0) {
      writer.error(
        "Nothing to update: pass at least one of --label, --description, --pipeline, --drop-rate, --enabled",
      );
      process.exitCode = 1;
      return;
    }

    const config = loadConfigImpl();
    const result = await updateIngestFilterImpl({
      config,
      id,
      ingestFiltersUpdateRequest,
    });

    writer.write(JSON.stringify(result, null, 2));
  } catch (error) {
    writer.error(`Error: ${await formatApiError(error)}`);
    process.exitCode = 1;
  }
}

export const updateCommand = defineCommand({
  loader: async () => update,
  parameters: {
    positional: {
      kind: "tuple",
      parameters: [
        {
          placeholder: "filterId",
          brief: "Ingest filter ID to update",
          parse: String,
        },
      ],
    },
    flags: {
      label: {
        kind: "parsed",
        parse: String,
        brief: "New label (left unchanged if omitted)",
        optional: true,
      },
      description: {
        kind: "parsed",
        parse: String,
        brief: "New description (left unchanged if omitted)",
        optional: true,
      },
      pipeline: {
        kind: "parsed",
        parse: parsePipeline,
        brief: "New OPAL pipeline (left unchanged if omitted)",
        optional: true,
      },
      dropRate: {
        kind: "parsed",
        parse: parseDropRate,
        brief: "New fraction of matching events to drop, from 0 to 1",
        optional: true,
      },
      enabled: {
        kind: "boolean",
        brief:
          "Enable (--enabled) or disable (--no-enabled) the filter; left unchanged if omitted",
        optional: true,
      },
    },
  },
  docs: {
    brief: "Update an ingest filter",
    fullDescription:
      "Update an ingest filter. Only the fields you pass are changed.\n\n" +
      "Examples:\n" +
      "  observe ingest-filter update <filterId> --drop-rate 0.5\n" +
      "  observe ingest-filter update <filterId> --no-enabled",
  },
});
