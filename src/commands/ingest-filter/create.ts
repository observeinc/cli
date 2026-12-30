import { defineCommand } from "../../lib/stricli-wrappers";
import type { LocalContext } from "../../context";
import { createIngestFilter } from "../../rest/ingest-filter/create-ingest-filter";
import { loadConfig } from "../../lib/config";
import { formatApiError } from "../../lib/format-error";
import { parseDatasetId, parseDropRate, parsePipeline } from "./parsers";

interface CreateIngestFilterFlags {
  label: string;
  dataset: string;
  pipeline: string;
  description?: string;
  dropRate?: number;
  enabled?: boolean;
}

export interface CreateIngestFilterDeps {
  loadConfig?: typeof loadConfig;
  createIngestFilter?: typeof createIngestFilter;
}

export async function create(
  this: LocalContext,
  flags: CreateIngestFilterFlags,
  deps: CreateIngestFilterDeps = {},
): Promise<void> {
  const {
    loadConfig: loadConfigImpl = loadConfig,
    createIngestFilter: createIngestFilterImpl = createIngestFilter,
  } = deps;
  const { process, writer } = this;

  try {
    const config = loadConfigImpl();

    const ingestFilter = await createIngestFilterImpl({
      config,
      ingestFiltersCreateRequest: {
        label: flags.label,
        sourceDataset: { id: flags.dataset },
        pipeline: flags.pipeline,
        description: flags.description,
        dropRate: flags.dropRate,
        enabled: flags.enabled ?? false,
      },
    });

    writer.write(JSON.stringify(ingestFilter, null, 2));
  } catch (error) {
    writer.error(`Error: ${await formatApiError(error)}`);
    process.exitCode = 1;
  }
}

export const createCommand = defineCommand({
  loader: async () => create,
  parameters: {
    positional: { kind: "tuple", parameters: [] },
    flags: {
      label: {
        kind: "parsed",
        parse: String,
        brief: "Label of the ingest filter",
      },
      dataset: {
        kind: "parsed",
        parse: parseDatasetId,
        brief: "Source dataset ID the filter applies to",
      },
      pipeline: {
        kind: "parsed",
        parse: parsePipeline,
        brief: "OPAL pipeline selecting the events to drop",
      },
      description: {
        kind: "parsed",
        parse: String,
        brief: "Description of the ingest filter",
        optional: true,
      },
      dropRate: {
        kind: "parsed",
        parse: parseDropRate,
        brief: "Fraction of matching events to drop, from 0 to 1",
        optional: true,
      },
      enabled: {
        kind: "boolean",
        brief:
          "Start the filter enabled (--enabled) or disabled (--no-enabled); defaults to disabled when omitted",
        optional: true,
      },
    },
  },
  docs: {
    brief: "Create an ingest filter",
    fullDescription:
      "Create an ingest filter that drops events matching a pipeline. New filters are created disabled by default; pass --enabled to activate immediately.\n\n" +
      "Examples:\n" +
      '  observe ingest-filter create --label "Drop debug" --dataset 41000001 --pipeline \'filter level = "debug"\'',
  },
});
