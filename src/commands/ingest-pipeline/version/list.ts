import chalk from "chalk";
import type { LocalContext } from "../../../context";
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
import type { PipelineSpecVersionResource } from "../../../rest/generated";
import { listPipelineVersions } from "../../../rest/ingest-pipeline/list-pipeline-versions";
import {
  formatUser,
  type OutputFlags,
  outputFlags,
  parsePipelineId,
  failWithPipelineError,
  resolveOutput,
  warnListErrors,
} from "../shared";

const SORT_FIELDS = ["id", "version", "createdAt"] as const;

const AVAILABLE_FIELDS = [
  "id",
  "version",
  "description",
  "createdAt",
  "createdBy",
] as const;
type FieldName = (typeof AVAILABLE_FIELDS)[number];

const MAX_LIMIT = 1000;
const DEFAULT_LIMIT = 100;

interface ListPipelineVersionsFlags extends OutputFlags {
  filter?: string;
  sort?: string;
  limit: number;
  offset?: number;
  fields?: FieldName[];
}

const col = createColumnHelper<PipelineSpecVersionResource>();

const FIELD_COLUMNS = {
  id: col.accessor((row) => row.id, {
    header: "ID",
    format: (value) => chalk.cyan(value),
  }),
  version: col.accessor((row) => row.version, { header: "VERSION" }),
  description: col.accessor((row) => row.description ?? "", {
    header: "DESCRIPTION",
    flex: true,
  }),
  createdAt: col.accessor((row) => row.createdAt, { header: "CREATED" }),
  createdBy: col.accessor((row) => formatUser(row.createdBy), {
    header: "CREATED BY",
  }),
} satisfies Record<FieldName, ColumnDef<PipelineSpecVersionResource>>;

export interface ListPipelineVersionsDeps {
  loadConfig?: typeof loadConfig;
  listPipelineVersions?: typeof listPipelineVersions;
}

export async function list(
  this: LocalContext,
  flags: ListPipelineVersionsFlags,
  specId: string,
  deps: ListPipelineVersionsDeps = {},
): Promise<void> {
  const {
    loadConfig: loadConfigImpl = loadConfig,
    listPipelineVersions: listImpl = listPipelineVersions,
  } = deps;
  const { writer, tryPrintStructured } = resolveOutput({
    writer: this.writer,
    flags,
  });

  try {
    const config = loadConfigImpl();

    writer.info("Fetching pipeline versions...");

    const { versions, meta, errors } = await listImpl({
      config,
      specId,
      filter: flags.filter,
      orderBy: flags.sort,
      limit: flags.limit,
      offset: flags.offset,
      expand: true,
    });

    warnListErrors({ context: this, kind: "pipeline version", errors });

    if (tryPrintStructured(versions)) return;

    if (versions.length === 0) {
      if (errors.length === 0) writer.warn("No pipeline versions found.");
      return;
    }

    const { totalCount } = meta;
    const total = totalCount >= 0 ? ` (${totalCount} total)` : "";
    writer.write(
      chalk.green(`Found ${versions.length} pipeline version(s)${total}:\n`),
    );
    writer.write(
      formatTable(
        versions,
        (flags.fields ?? AVAILABLE_FIELDS).map((field) => FIELD_COLUMNS[field]),
      ),
    );

    const nextOffset = (flags.offset ?? 0) + versions.length;
    const more =
      totalCount >= 0
        ? nextOffset < totalCount
        : versions.length === flags.limit;
    if (more) {
      writer.info(
        `\nMore results may be available. Use --offset ${nextOffset} to see the next page.`,
      );
    }
  } catch (error) {
    await failWithPipelineError({
      context: this,
      error,
      notFoundResource: { kind: "Pipeline spec", id: specId },
    });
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
          placeholder: "specId",
          brief: "Pipeline spec ID",
          parse: parsePipelineId,
        },
      ],
    },
    flags: {
      filter: {
        kind: "parsed",
        parse: String,
        brief:
          'Filter with a CEL expression on version (e.g. version == "1.0.0")',
        optional: true,
      },
      sort: {
        kind: "parsed",
        parse: makeSortFieldParser(SORT_FIELDS),
        brief: `Sort results by field: ${SORT_FIELDS.join(", ")} (default id; prefix with - for descending, e.g. --sort=-createdAt)`,
        optional: true,
      },
      limit: {
        kind: "parsed",
        parse: makeLimitParser(MAX_LIMIT),
        brief: `Maximum number of versions to return (1-${MAX_LIMIT})`,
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
    aliases: { l: "limit", s: "sort" },
  },
  docs: {
    brief: "List the versions of a pipeline spec",
    fullDescription: [
      "List the versions of one pipeline spec.",
      "",
      "JSON and CSV output hold each version in full, with its stages and output",
      "schema.",
      "",
      "Examples:",
      "  observe ingest-pipeline version list 41100005 --sort=-createdAt",
      "  observe ingest-pipeline version list 41100005 --filter 'version.matches(\"1[.].*\")'",
    ].join("\n"),
  },
});
