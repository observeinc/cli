import chalk from "chalk";
import type { LocalContext } from "../../../context";
import { celMatchesInsensitive, combineFilters } from "../../../lib/cel";
import { loadConfig } from "../../../lib/config";
import {
  type ColumnDef,
  createColumnHelper,
  formatTable,
} from "../../../lib/formatters/table";
import {
  makeFieldListParser,
  makeLimitParser,
  makeSortFieldParser,
  parseNonNegativeInt,
} from "../../../lib/parsers";
import { defineCommand } from "../../../lib/stricli-wrappers";
import type { PipelineSpecResource } from "../../../rest/generated";
import { listPipelineSpecs } from "../../../rest/ingest-pipeline/list-pipeline-specs";
import {
  formatUser,
  formatVersion,
  type OutputFlags,
  outputFlags,
  failWithPipelineError,
  resolveOutput,
  warnListErrors,
} from "../shared";

const SORT_FIELDS = [
  "id",
  "name",
  "inputSchemaType",
  "createdAt",
  "updatedAt",
] as const;

const AVAILABLE_FIELDS = [
  "id",
  "name",
  "inputSchemaType",
  "latestVersion",
  "versionCount",
  "description",
  "createdAt",
  "createdBy",
  "updatedAt",
  "updatedBy",
] as const;
type FieldName = (typeof AVAILABLE_FIELDS)[number];

const DEFAULT_FIELDS: FieldName[] = [
  "id",
  "name",
  "inputSchemaType",
  "latestVersion",
  "versionCount",
  "updatedAt",
];

const MAX_LIMIT = 1000;
const DEFAULT_LIMIT = 100;

interface ListPipelineSpecsFlags extends OutputFlags {
  match?: string;
  filter?: string;
  sort?: string;
  limit: number;
  offset?: number;
  fields?: FieldName[];
}

const col = createColumnHelper<PipelineSpecResource>();

const FIELD_COLUMNS = {
  id: col.accessor((row) => row.id, {
    header: "ID",
    format: (value) => chalk.cyan(value),
  }),
  name: col.accessor((row) => row.name, { header: "NAME" }),
  inputSchemaType: col.accessor((row) => row.inputSchemaType, {
    header: "INPUT TYPE",
  }),
  latestVersion: col.accessor((row) => formatVersion(row.latestVersion), {
    header: "LATEST VERSION",
  }),
  versionCount: col.accessor((row) => String(row.versionCount), {
    header: "VERSIONS",
  }),
  description: col.accessor((row) => row.description ?? "", {
    header: "DESCRIPTION",
    flex: true,
  }),
  createdAt: col.accessor((row) => row.createdAt, { header: "CREATED" }),
  createdBy: col.accessor((row) => formatUser(row.createdBy), {
    header: "CREATED BY",
  }),
  updatedAt: col.accessor((row) => row.updatedAt, { header: "UPDATED" }),
  updatedBy: col.accessor((row) => formatUser(row.updatedBy), {
    header: "UPDATED BY",
  }),
} satisfies Record<FieldName, ColumnDef<PipelineSpecResource>>;

export interface ListPipelineSpecsDeps {
  loadConfig?: typeof loadConfig;
  listPipelineSpecs?: typeof listPipelineSpecs;
}

export async function list(
  this: LocalContext,
  flags: ListPipelineSpecsFlags,
  deps: ListPipelineSpecsDeps = {},
): Promise<void> {
  const {
    loadConfig: loadConfigImpl = loadConfig,
    listPipelineSpecs: listImpl = listPipelineSpecs,
  } = deps;
  const { writer, tryPrintStructured } = resolveOutput({
    writer: this.writer,
    flags,
  });

  try {
    const config = loadConfigImpl();

    writer.info("Fetching pipeline specs...");

    const { specs, meta, errors } = await listImpl({
      config,
      filter: combineFilters([
        flags.match ? celMatchesInsensitive("name", flags.match) : undefined,
        flags.filter,
      ]),
      orderBy: flags.sort,
      limit: flags.limit,
      offset: flags.offset,
      expand: true,
    });

    warnListErrors({ context: this, kind: "pipeline spec", errors });

    if (tryPrintStructured(specs)) return;

    if (specs.length === 0) {
      if (errors.length === 0) writer.warn("No pipeline specs found.");
      return;
    }

    const { totalCount } = meta;
    const total = totalCount >= 0 ? ` (${totalCount} total)` : "";
    writer.write(
      chalk.green(`Found ${specs.length} pipeline spec(s)${total}:\n`),
    );
    writer.write(
      formatTable(
        specs,
        (flags.fields ?? DEFAULT_FIELDS).map((field) => FIELD_COLUMNS[field]),
      ),
    );

    const nextOffset = (flags.offset ?? 0) + specs.length;
    const more =
      totalCount >= 0 ? nextOffset < totalCount : specs.length === flags.limit;
    if (more) {
      writer.info(
        `\nMore results may be available. Use --offset ${nextOffset} to see the next page.`,
      );
    }
  } catch (error) {
    await failWithPipelineError({ context: this, error });
  }
}

export const listCommand = defineCommand({
  experimental: true,
  loader: async () => list,
  parameters: {
    positional: { kind: "tuple", parameters: [] },
    flags: {
      match: {
        kind: "parsed",
        parse: String,
        brief: "Filter by name substring (case-insensitive)",
        optional: true,
      },
      filter: {
        kind: "parsed",
        parse: String,
        brief:
          'Filter with a CEL expression on name and inputSchemaType (e.g. inputSchemaType == "OtelLogs")',
        optional: true,
      },
      sort: {
        kind: "parsed",
        parse: makeSortFieldParser(SORT_FIELDS),
        brief: `Sort results by field: ${SORT_FIELDS.join(", ")} (default id; prefix with - for descending, e.g. --sort=-updatedAt)`,
        optional: true,
      },
      limit: {
        kind: "parsed",
        parse: makeLimitParser(MAX_LIMIT),
        brief: `Maximum number of pipeline specs to return (1-${MAX_LIMIT})`,
        default: String(DEFAULT_LIMIT),
      },
      offset: {
        kind: "parsed",
        parse: parseNonNegativeInt,
        brief: "Offset for pagination (skip this many results)",
        optional: true,
      },
      fields: {
        kind: "parsed",
        parse: makeFieldListParser(AVAILABLE_FIELDS),
        brief: `Comma-separated list of fields to display (${AVAILABLE_FIELDS.join(", ")})`,
        optional: true,
      },
      ...outputFlags,
    },
    aliases: { m: "match", l: "limit", s: "sort" },
  },
  docs: {
    brief: "List pipeline specs",
    fullDescription: [
      "List pipeline specs with their latest version and number of versions.",
      "",
      "--match and --filter can be used together. A spec must then match both.",
      "",
      "Examples:",
      "  observe ingest-pipeline spec list --match service-logs",
      "  observe ingest-pipeline spec list --filter 'inputSchemaType == \"OtelLogs\"' --sort=-updatedAt",
    ].join("\n"),
  },
});
