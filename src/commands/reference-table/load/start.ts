import { defineCommand } from "../../../lib/stricli-wrappers";
import type { LocalContext } from "../../../context";
import { type Config, loadConfig } from "../../../lib/config";
import { formatApiError } from "../../../lib/format-error";
import { muteStatusWriter } from "../../../lib/writer";
import {
  OpalVersion,
  type ReferenceTablesLoadRequest,
  ReferenceTablesLoadRequestMode,
} from "../../../rest/generated";
import { createReferenceTableLoad } from "../../../rest/reference-table/create-reference-table-load";
import { getReferenceTableLoad } from "../../../rest/reference-table/get-reference-table-load";
import { listReferenceTables } from "../../../rest/reference-table/list-reference-tables";
import {
  type OpalQueryFlags,
  opalQueryAliases,
  opalQueryFlags,
  parseOpalQueryFlags,
} from "../../query";
import {
  type FollowFlags,
  finishLoad,
  followFlags,
  parseWait,
  type Wait,
} from "./follow";

type Mode = ReferenceTablesLoadRequestMode;
const { Create, Replace, Append, Upsert } = ReferenceTablesLoadRequestMode;

interface StartLoadFlags extends OpalQueryFlags, FollowFlags {
  mode: Mode;
  name?: string;
  tableId?: string;
  primaryKey?: readonly string[];
  description?: string;
  allowSchemaChange?: boolean;
}

// The flags that go with only some modes. The API rejects them with the others.
const MODE_ONLY_FLAGS: readonly {
  flag: string;
  isSet: (flags: StartLoadFlags) => boolean;
  modes: readonly Mode[];
}[] = [
  {
    flag: "--table-id",
    isSet: (f) => f.tableId !== undefined,
    modes: [Replace, Append, Upsert],
  },
  {
    flag: "--primary-key",
    isSet: (f) => f.primaryKey !== undefined,
    modes: [Create],
  },
  {
    flag: "--description",
    isSet: (f) => f.description !== undefined,
    modes: [Create],
  },
  {
    flag: "--allow-schema-change",
    isSet: (f) => f.allowSchemaChange === true,
    modes: [Replace],
  },
];

/**
 * Checks the flags against `--mode` and builds the request. A write that names
 * its table with `--name` returns that name as `tableName`, and the request
 * gets its `referenceTableId` once the name is looked up.
 */
export function buildLoadRequest(flags: StartLoadFlags): {
  body: ReferenceTablesLoadRequest;
  tableName?: string;
} {
  for (const { flag, isSet, modes } of MODE_ONLY_FLAGS) {
    if (isSet(flags) && !modes.includes(flags.mode)) {
      throw new Error(`${flag} goes only with --mode ${modes.join(", ")}`);
    }
  }
  const isCreate = flags.mode === Create;
  if (isCreate && flags.name === undefined) {
    throw new Error("--mode Create needs --name, the new table's name");
  }
  if (
    !isCreate &&
    (flags.name === undefined) === (flags.tableId === undefined)
  ) {
    throw new Error(
      `--mode ${flags.mode} needs one of --name and --table-id: the table to write into`,
    );
  }

  const { datasetIds, pipeline, window } = parseOpalQueryFlags(flags);
  const body: ReferenceTablesLoadRequest = {
    mode: flags.mode,
    query: {
      stages: [
        {
          id: "main",
          input: datasetIds.map((id) => ({ inputName: id, dataset: { id } })),
          pipeline,
        },
      ],
      opalVersion: OpalVersion.V20260930,
    },
    ...window,
    name: isCreate ? flags.name : undefined,
    referenceTableId: flags.tableId,
    primaryKey: flags.primaryKey && [...flags.primaryKey],
    description: flags.description,
    allowSchemaChange: flags.allowSchemaChange,
  };
  return { body, tableName: isCreate ? undefined : flags.name };
}

// The most reference tables `GET /v1/referencetables` returns at once.
const LIST_PAGE_SIZE = 1000;

/**
 * The id of the reference table named `name`. The API matches the name as a
 * substring, so this reads the matches until one has exactly that name.
 */
export async function findReferenceTableId({
  config,
  name,
  list,
}: {
  config: Config;
  name: string;
  list: typeof listReferenceTables;
}) {
  for (let offset = 0; ; ) {
    const { referenceTables, totalCount } = await list({
      config,
      name,
      limit: LIST_PAGE_SIZE,
      offset,
    });
    const id = referenceTables.find((table) => table.name === name)?.id;
    if (id !== undefined) return id;
    offset += referenceTables.length;
    if (referenceTables.length === 0 || offset >= totalCount) {
      throw new Error(
        `No reference table is named "${name}". Check the name, or create the table with --mode Create.`,
      );
    }
  }
}

export interface StartLoadDeps {
  loadConfig?: typeof loadConfig;
  createReferenceTableLoad?: typeof createReferenceTableLoad;
  getReferenceTableLoad?: typeof getReferenceTableLoad;
  listReferenceTables?: typeof listReferenceTables;
  now?: () => number;
}

export async function start(
  this: LocalContext,
  flags: StartLoadFlags,
  deps: StartLoadDeps = {},
): Promise<void> {
  const {
    loadConfig: loadConfigImpl = loadConfig,
    createReferenceTableLoad: createLoad = createReferenceTableLoad,
    getReferenceTableLoad: getLoad = getReferenceTableLoad,
    listReferenceTables: list = listReferenceTables,
    now,
  } = deps;
  const { process, writer: _writer } = this;
  const json = flags.json === true;
  const writer = muteStatusWriter(_writer, { muted: json });

  let request: ReturnType<typeof buildLoadRequest>;
  let wait: Wait | undefined;
  try {
    request = buildLoadRequest(flags);
    wait = parseWait(flags);
  } catch (error) {
    writer.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
    return;
  }

  try {
    const config = loadConfigImpl();
    const { body, tableName } = request;
    if (tableName !== undefined) {
      writer.info(`Finding reference table "${tableName}"...`);
      body.referenceTableId = await findReferenceTableId({
        config,
        name: tableName,
        list,
      });
    }

    writer.info(`Starting a ${body.mode} load...`);
    const load = await createLoad({ config, body });

    await finishLoad({
      load,
      wait,
      getLoad: (args) => getLoad({ config, ...args }),
      now,
      json,
      writer,
      process,
    });
  } catch (error) {
    writer.error(`Error: ${await formatApiError(error)}`);
    process.exitCode = 1;
  }
}

export const startCommand = defineCommand({
  experimental: true,
  loader: async () => start,
  parameters: {
    flags: {
      mode: {
        kind: "enum",
        values: Object.values(ReferenceTablesLoadRequestMode),
        brief:
          "Create a table from the result, or Replace, Append or Upsert the rows of one",
      },
      name: {
        kind: "parsed",
        parse: String,
        brief:
          "The table's name: the new table's with --mode Create, else the table to write into",
        optional: true,
      },
      tableId: {
        kind: "parsed",
        parse: String,
        brief: "ID of the table to write into, instead of --name",
        optional: true,
      },
      ...opalQueryFlags,
      primaryKey: {
        kind: "parsed",
        parse: String,
        brief:
          "Result column that identifies a row (repeat for a composite key; --mode Create only)",
        optional: true,
        variadic: true,
      },
      description: {
        kind: "parsed",
        parse: String,
        brief: "Description of the new table (--mode Create only)",
        optional: true,
      },
      allowSchemaChange: {
        kind: "boolean",
        brief:
          "Let the table's columns change to the result's (--mode Replace only)",
        optional: true,
      },
      ...followFlags,
    },
    aliases: opalQueryAliases,
  },
  docs: {
    brief: "Load an OPAL query result into a reference table",
    fullDescription: [
      "Run an OPAL query once and save its result in a reference table. The query",
      "takes the same --input, --pipeline and time window flags as 'observe query',",
      "and runs over the last hour unless you set the window.",
      "",
      "Modes:",
      "  Create   make a new table named --name, with an optional --primary-key",
      "  Replace  make the table exactly the result; --allow-schema-change lets",
      "           its columns change",
      "  Append   add the result's rows",
      "  Upsert   merge the rows by the table's primary key",
      "Replace, Append and Upsert write into the table --name or --table-id names.",
      "",
      "The load runs in the background. Without --wait the command prints the load",
      "and its id; follow it with 'observe reference-table load view <loadId> --wait'.",
      "With --wait it exits 0 once the load succeeds, and 1 if it fails or is still",
      "running when --timeout passes.",
      "",
      "Replace and Upsert are safe to retry. An Append is not: after a load that",
      "failed with interrupted or write_outcome_unknown, check the table's rows first.",
      "",
      "Examples:",
      "  observe reference-table load start --mode Create --name Prices \\",
      "    --primary-key sku --input 41000123 --pipeline 'pick_col sku, price' \\",
      "    --interval 24h --wait",
      "  observe reference-table load start --mode Upsert --name Prices \\",
      "    --input 41000123 --pipeline 'pick_col sku, price' --wait --json",
    ].join("\n"),
  },
});
