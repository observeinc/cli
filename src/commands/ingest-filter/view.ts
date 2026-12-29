import { defineCommand } from "../../lib/stricli-wrappers";
import chalk from "chalk";
import type { LocalContext } from "../../context";
import { getIngestFilter } from "../../rest/ingest-filter/get-ingest-filter";
import { loadConfig } from "../../lib/config";
import { formatApiError } from "../../lib/format-error";
import { muteStatusWriter } from "../../lib/writer";
import { renderObject } from "../../lib/formatters/object";
import { renderAsCSV } from "../../lib/formatters/csv";

interface ViewIngestFilterFlags {
  expand?: boolean;
  format?: "json" | "csv";
  json?: boolean;
}

export interface ViewIngestFilterDeps {
  loadConfig?: typeof loadConfig;
  getIngestFilter?: typeof getIngestFilter;
}

export async function view(
  this: LocalContext,
  flags: ViewIngestFilterFlags,
  id: string,
  deps: ViewIngestFilterDeps = {},
): Promise<void> {
  const {
    loadConfig: loadConfigImpl = loadConfig,
    getIngestFilter: getIngestFilterImpl = getIngestFilter,
  } = deps;
  const format = flags.json ? ("json" as const) : flags.format;
  const { process, writer: _writer } = this;
  const writer = muteStatusWriter(_writer, {
    muted: format === "json" || format === "csv",
  });

  try {
    const config = loadConfigImpl();
    writer.info("Fetching ingest filter...");
    const ingestFilter = await getIngestFilterImpl({
      config,
      id,
      expand: flags.expand,
    });

    if (format === "json") {
      writer.write(JSON.stringify(ingestFilter, null, 2));
      return;
    }

    if (format === "csv") {
      writer.write(renderAsCSV(ingestFilter));
      return;
    }

    writer.write(chalk.bold.white(ingestFilter.label));
    renderObject(ingestFilter, (text) => writer.write(text), {
      title: "Ingest Filter",
    });
  } catch (error) {
    writer.error(`Error: ${await formatApiError(error)}`);
    process.exitCode = 1;
  }
}

export const viewCommand = defineCommand({
  loader: async () => view,
  parameters: {
    positional: {
      kind: "tuple",
      parameters: [
        {
          placeholder: "filterId",
          brief: "Ingest filter ID",
          parse: String,
        },
      ],
    },
    flags: {
      expand: {
        kind: "boolean",
        brief: "Include the source dataset name",
        optional: true,
      },
      format: {
        kind: "enum",
        values: ["json", "csv"],
        brief: "Output format (json, csv)",
        optional: true,
      },
      json: {
        kind: "boolean",
        brief: "Output as JSON (shorthand for --format=json)",
        optional: true,
      },
    },
    aliases: {},
  },
  docs: { brief: "View an ingest filter by ID" },
});
