import { defineCommand } from "../../../lib/stricli-wrappers";
import chalk from "chalk";
import type { LocalContext } from "../../../context";
import {
  type DatasetCorrelationTagRow,
  listDatasetCorrelationTags,
} from "../../../rest/dataset/list-dataset-correlation-tags";
import { ResponseError } from "../../../rest/generated/runtime";
import { loadConfig } from "../../../lib/config";
import { formatApiError } from "../../../lib/format-error";
import { muteStatusWriter } from "../../../lib/writer";
import { createColumnHelper, formatTable } from "../../../lib/formatters/table";
import { renderAsCSV } from "../../../lib/formatters/csv";
import {
  describeSource,
  displayPath,
  PATH_SYNTAX,
  validateDatasetId,
} from "./parse";

type OutputFormat = "json" | "csv";

interface ListCorrelationTagsFlags {
  format?: OutputFormat;
  json?: boolean;
}

export const IDS_MISSING_NOTE =
  "Mapping ids are missing because the correlation tag write API is off for this customer. create and delete will fail.";

const col = createColumnHelper<DatasetCorrelationTagRow>();

const COLUMNS = [
  col.accessor((row) => row.id ?? "", {
    header: "ID",
    format: (value) => chalk.cyan(value),
  }),
  col.accessor((row) => row.tag, { header: "TAG" }),
  col.accessor((row) => row.field, { header: "FIELD" }),
  col.accessor((row) => displayPath(row.path), { header: "PATH" }),
  col.accessor((row) => describeSource(row), { header: "SOURCE" }),
  col.accessor((row) => row.discoveryRuleAlias ?? "", { header: "RULE" }),
  col.accessor((row) => row.createdBy ?? "", { header: "CREATED BY" }),
];

// renderAsCSV takes its header from the first row, so every row needs every
// column, even the ones a row has no value for.
function toCsvRow(row: DatasetCorrelationTagRow) {
  return {
    id: row.id,
    tag: row.tag,
    field: row.field,
    path: row.path,
    inherited: row.inherited,
    originId: row.origin?.id,
    originLabel: row.origin?.label,
    createdBy: row.createdBy,
    discoveryRuleAlias: row.discoveryRuleAlias,
  };
}

export interface ListCorrelationTagsDeps {
  loadConfig?: typeof loadConfig;
  listDatasetCorrelationTags?: typeof listDatasetCorrelationTags;
}

export async function list(
  this: LocalContext,
  flags: ListCorrelationTagsFlags,
  datasetId: string,
  deps: ListCorrelationTagsDeps = {},
): Promise<void> {
  const {
    loadConfig: loadConfigImpl = loadConfig,
    listDatasetCorrelationTags: listTags = listDatasetCorrelationTags,
  } = deps;
  const format = flags.json ? ("json" as const) : flags.format;
  const { process, writer: _writer } = this;
  const writer = muteStatusWriter(_writer, {
    muted: format === "json" || format === "csv",
  });

  try {
    validateDatasetId(datasetId);
  } catch (e) {
    writer.error(e instanceof Error ? e.message : String(e));
    process.exitCode = 1;
    return;
  }

  try {
    const config = loadConfigImpl();

    writer.info("Fetching correlation tags...");

    const read = await listTags({ config, datasetId });
    const rows = read.correlationTags;

    if (format === "json") {
      writer.write(
        JSON.stringify(
          {
            datasetId: read.datasetId,
            label: read.label,
            correlationTags: rows,
            ...(read.idsMissing && { note: IDS_MISSING_NOTE }),
          },
          null,
          2,
        ),
      );
      return;
    }

    if (format === "csv") {
      writer.write(renderAsCSV(rows.map(toCsvRow)));
      // CSV has no field for the note, so send it to stderr and keep stdout
      // parseable.
      if (read.idsMissing) {
        process.stderr.write(`${IDS_MISSING_NOTE}\n`);
      }
      return;
    }

    if (rows.length === 0) {
      writer.write(
        `Dataset ${read.label} (${read.datasetId}) has no correlation tags.`,
      );
      return;
    }

    writer.write(chalk.bold(`${read.label} (${read.datasetId})`));
    // `delete` needs the whole mapping id, so let long rows run past the
    // terminal width instead of truncating the ID column.
    writer.write(
      formatTable(rows, COLUMNS, { maxWidth: Number.POSITIVE_INFINITY }),
    );
    if (read.idsMissing) {
      writer.warn(IDS_MISSING_NOTE);
    }
  } catch (error) {
    if (error instanceof ResponseError && error.response.status === 404) {
      writer.error(`Dataset not found: ${datasetId}`);
    } else {
      writer.error(`Error: ${await formatApiError(error)}`);
    }
    process.exitCode = 1;
  }
}

export const listCommand = defineCommand({
  experimental: true,
  loader: async () => list,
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
  docs: {
    brief: "List a dataset's correlation tag mappings",
    fullDescription: [
      "List the correlation tag mappings of one dataset, read from",
      "GET /v1/datasets/{id}. The list includes the mappings the dataset",
      "inherits from upstream datasets. Use a mapping's ID with",
      "`observe dataset correlation-tag delete`.",
      "",
      "PATH (whole field) means the mapping tags the whole field.",
      PATH_SYNTAX,
    ].join("\n"),
  },
});
