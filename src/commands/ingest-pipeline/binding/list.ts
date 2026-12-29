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
import type { PipelineBindingResource } from "../../../rest/generated";
import { listPipelineBindings } from "../../../rest/ingest-pipeline/list-pipeline-bindings";
import {
  formatUser,
  type OutputFlags,
  outputFlags,
  failWithPipelineError,
  resolveOutput,
  warnListErrors,
} from "../shared";
import { formatDataset, formatSpecVersion } from "./format";

const SORT_FIELDS = [
  "id",
  "label",
  "inputSchemaType",
  "createdAt",
  "updatedAt",
] as const;

const AVAILABLE_FIELDS = [
  "id",
  "label",
  "description",
  "inputSchemaType",
  "specVersion",
  "field",
  "values",
  "dataset",
  "rawCopy",
  "enabled",
  "state",
  "health",
  "createdAt",
  "createdBy",
  "updatedAt",
  "updatedBy",
] as const;
type FieldName = (typeof AVAILABLE_FIELDS)[number];

const DEFAULT_FIELDS: FieldName[] = [
  "id",
  "label",
  "specVersion",
  "field",
  "values",
  "dataset",
  "state",
  "health",
];

const MAX_LIMIT = 1000;
const DEFAULT_LIMIT = 100;

interface ListPipelineBindingsFlags extends OutputFlags {
  match?: string;
  filter?: string;
  sort?: string;
  limit: number;
  offset?: number;
  fields?: FieldName[];
}

const col = createColumnHelper<PipelineBindingResource>();

const FIELD_COLUMNS = {
  id: col.accessor((row) => row.id, {
    header: "ID",
    format: (value) => chalk.cyan(value),
  }),
  label: col.accessor((row) => row.label, { header: "LABEL" }),
  description: col.accessor((row) => row.description ?? "", {
    header: "DESCRIPTION",
    flex: true,
  }),
  inputSchemaType: col.accessor((row) => row.inputSchemaType, {
    header: "INPUT TYPE",
  }),
  specVersion: col.accessor((row) => formatSpecVersion(row.specVersion), {
    header: "SPEC VERSION",
  }),
  field: col.accessor((row) => row.predicate.field, { header: "FIELD" }),
  values: col.accessor((row) => row.predicate.values.join(", "), {
    header: "VALUES",
  }),
  dataset: col.accessor((row) => formatDataset(row.pipelineDataset), {
    header: "DATASET",
  }),
  rawCopy: col.accessor(
    ({ copyTo }) =>
      copyTo?.rawDataset ? formatDataset(copyTo.rawDataset) : "",
    { header: "RAW COPY" },
  ),
  enabled: col.accessor((row) => (row.enabled ? "Yes" : "No"), {
    header: "ENABLED",
  }),
  state: col.accessor((row) => row.status.state, { header: "STATE" }),
  health: col.accessor((row) => row.status.health, { header: "HEALTH" }),
  createdAt: col.accessor((row) => row.createdAt, { header: "CREATED" }),
  createdBy: col.accessor((row) => formatUser(row.createdBy), {
    header: "CREATED BY",
  }),
  updatedAt: col.accessor((row) => row.updatedAt, { header: "UPDATED" }),
  updatedBy: col.accessor((row) => formatUser(row.updatedBy), {
    header: "UPDATED BY",
  }),
} satisfies Record<FieldName, ColumnDef<PipelineBindingResource>>;

export interface ListPipelineBindingsDeps {
  loadConfig?: typeof loadConfig;
  listPipelineBindings?: typeof listPipelineBindings;
}

export async function list(
  this: LocalContext,
  flags: ListPipelineBindingsFlags,
  deps: ListPipelineBindingsDeps = {},
): Promise<void> {
  const {
    loadConfig: loadConfigImpl = loadConfig,
    listPipelineBindings: listImpl = listPipelineBindings,
  } = deps;
  const { writer, tryPrintStructured } = resolveOutput({
    writer: this.writer,
    flags,
  });

  try {
    const config = loadConfigImpl();

    writer.info("Fetching pipeline bindings...");

    const { bindings, meta, errors } = await listImpl({
      config,
      filter: combineFilters([
        flags.match ? celMatchesInsensitive("label", flags.match) : undefined,
        flags.filter,
      ]),
      orderBy: flags.sort,
      limit: flags.limit,
      offset: flags.offset,
      expand: true,
    });

    warnListErrors({ context: this, kind: "pipeline binding", errors });

    if (tryPrintStructured(bindings)) return;

    if (bindings.length === 0) {
      if (errors.length === 0) writer.warn("No pipeline bindings found.");
      return;
    }

    const { totalCount } = meta;
    const total = totalCount >= 0 ? ` (${totalCount} total)` : "";
    writer.write(
      chalk.green(`Found ${bindings.length} pipeline binding(s)${total}:\n`),
    );
    writer.write(
      formatTable(
        bindings,
        (flags.fields ?? DEFAULT_FIELDS).map((field) => FIELD_COLUMNS[field]),
      ),
    );

    const nextOffset = (flags.offset ?? 0) + bindings.length;
    const more =
      totalCount >= 0
        ? nextOffset < totalCount
        : bindings.length === flags.limit;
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
        brief: "Filter by label substring (case-insensitive)",
        optional: true,
      },
      filter: {
        kind: "parsed",
        parse: String,
        brief:
          'Filter with a CEL expression on fields such as label, status.state, enabled and predicate.values (e.g. status.state == "Active")',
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
        brief: `Maximum number of pipeline bindings to return (1-${MAX_LIMIT})`,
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
    brief: "List pipeline bindings",
    fullDescription: [
      "List pipeline bindings with their spec version, values, dataset, state and",
      "health. A binding that is being deleted is listed until the delete is",
      "finished.",
      "",
      "--match and --filter can be used together. A binding must then match both.",
      "",
      "Examples:",
      "  observe ingest-pipeline binding list --match checkout",
      "  observe ingest-pipeline binding list --filter 'status.health == \"Unhealthy\"' --sort=-updatedAt",
      "  observe ingest-pipeline binding list --filter '\"cart\" in predicate.values'",
    ].join("\n"),
  },
});
