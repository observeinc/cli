import { defineCommand } from "../../lib/stricli-wrappers";
import type { LocalContext } from "../../context";
import { validateIngestFilter } from "../../rest/ingest-filter/validate-ingest-filter";
import { loadConfig } from "../../lib/config";
import { formatApiError } from "../../lib/format-error";
import { muteStatusWriter } from "../../lib/writer";
import { parseDatasetId, parsePipeline } from "./parsers";

interface ValidateIngestFilterFlags {
  dataset: string;
  pipeline: string;
  format?: "json";
  json?: boolean;
}

export interface ValidateIngestFilterDeps {
  loadConfig?: typeof loadConfig;
  validateIngestFilter?: typeof validateIngestFilter;
}

export async function validate(
  this: LocalContext,
  flags: ValidateIngestFilterFlags,
  deps: ValidateIngestFilterDeps = {},
): Promise<void> {
  const {
    loadConfig: loadConfigImpl = loadConfig,
    validateIngestFilter: validateIngestFilterImpl = validateIngestFilter,
  } = deps;
  const format = flags.json ? ("json" as const) : flags.format;
  const { process, writer: _writer } = this;
  const writer = muteStatusWriter(_writer, { muted: format === "json" });

  try {
    const config = loadConfigImpl();
    const response = await validateIngestFilterImpl({
      config,
      ingestFiltersValidateRequest: {
        sourceDataset: { id: flags.dataset },
        pipeline: flags.pipeline,
      },
    });

    if (response.errors.length > 0) {
      process.exitCode = 1;
    }

    if (format === "json") {
      writer.write(JSON.stringify(response, null, 2));
      return;
    }

    if (response.errors.length === 0) {
      writer.success("Ingest filter expression is valid.");
      return;
    }

    for (const error of response.errors) {
      const { row, col } = error.span?.start ?? {};
      const position = row != null && col != null ? `${row}:${col}: ` : "";
      writer.error(`${position}${error.message}`);
    }
  } catch (error) {
    writer.error(`Error: ${await formatApiError(error)}`);
    process.exitCode = 1;
  }
}

export const validateCommand = defineCommand({
  loader: async () => validate,
  parameters: {
    positional: { kind: "tuple", parameters: [] },
    flags: {
      dataset: {
        kind: "parsed",
        parse: parseDatasetId,
        brief: "Source dataset ID the pipeline runs against",
      },
      pipeline: {
        kind: "parsed",
        parse: parsePipeline,
        brief: "OPAL pipeline to validate",
      },
      format: {
        kind: "enum",
        values: ["json"],
        brief: "Output format (json)",
        optional: true,
      },
      json: {
        kind: "boolean",
        brief: "Output as JSON (shorthand for --format=json)",
        optional: true,
      },
    },
  },
  docs: {
    brief: "Validate an ingest filter pipeline",
    fullDescription:
      "Compile an ingest filter pipeline against a source dataset. Exits 1 when the pipeline has compiler errors.\n\n" +
      "Examples:\n" +
      "  observe ingest-filter validate --dataset 41000001 --pipeline 'filter level = \"debug\"'",
  },
});
