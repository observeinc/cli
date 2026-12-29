import { describe, expect, test } from "bun:test";
import { errorType } from "../src/lib/format-error";
import { ResponseError } from "../src/rest/generated/runtime";
import { getReferenceTableLoad } from "../src/rest/reference-table/get-reference-table-load";
import { deleteReferenceTable } from "./cleanup";
import {
  type CliResult,
  INTEGRATION_TIMEOUT,
  type IntegrationFixture,
  loadTenantConfig,
  parseJsonOutput,
  testPrefix,
  withIntegrationFixture,
} from "./fixture";
import { createTestReferenceTable } from "./setup";

interface LoadJson {
  id: string;
  operation: string;
  status: string;
  referenceTable: { id: string } | null;
  name: string | null;
  upsertCount: number | null;
  deleteCount: number | null;
  error: { type: string; message: string } | null;
}

const tenant = loadTenantConfig();

// Loads are flag-gated per customer (reference_table_from_query); skip on
// tenants without them. No load has id 0, so a tenant with loads answers 404.
async function apiEnabled(): Promise<boolean> {
  try {
    await getReferenceTableLoad({ config: tenant, loadId: "0" });
    return true;
  } catch (error) {
    if (error instanceof ResponseError && error.response.status === 404) {
      return true;
    }
    if ((await errorType(error)) === "feature_not_enabled") return false;
    throw error;
  }
}

const testIfEnabled = (await apiEnabled()) ? test : test.skip;

// The seed is a CSV upload, so every load reads the same rows at once, without
// waiting for ingest or acceleration.
const SEED_CSV = "k,v\na,1\nb,2\nc,3\n";
// runCli hands the command to the shell as written: quote each pipeline.
const KV = "make_col k:string(k), v:string(v) | pick_col k, v";
const ONLY_A = `filter k = "a" | ${KV}`;
const ONLY_B = `filter k = "b" | ${KV}`;
const RENAMED = `${KV} | rename_col value:v`;
const WAIT = "2m";

function loadJson(result: CliResult): LoadJson {
  return JSON.parse(result.stdout) as LoadJson;
}

/** Deletes the table a Create load made, if it made one. */
function cleanUpCreated(fixture: IntegrationFixture, load: LoadJson) {
  const id = load.referenceTable?.id;
  if (id !== undefined) {
    fixture.registerCleanup(() => deleteReferenceTable(tenant, id));
  }
}

describe("reference-table load CLI integration", () => {
  testIfEnabled(
    "create a table from a query, then replace, append, upsert and view",
    async () => {
      const prefix = testPrefix();
      const name = `${prefix}-loaded`;

      await withIntegrationFixture(tenant, async (fixture) => {
        const seed = await createTestReferenceTable(
          fixture,
          `${prefix}-seed`,
          SEED_CSV,
        );

        const createResult = await fixture.runCli`
          observe reference-table load start \
            --mode Create --name ${name} --primary-key k \
            --input ${seed.datasetId} --pipeline '${KV}' \
            --wait --timeout ${WAIT} --json
        `;
        const created = loadJson(createResult);
        cleanUpCreated(fixture, created);
        expect(createResult.exitCode).toBe(0);
        expect(created).toMatchObject({
          operation: "Create",
          status: "Succeeded",
          name,
          upsertCount: 3,
        });
        const tableId = created.referenceTable?.id;
        if (tableId === undefined) throw new Error("Create made no table");

        const replaced = parseJsonOutput(
          await fixture.runCli`
            observe reference-table load start \
              --mode Replace --table-id ${tableId} \
              --input ${seed.datasetId} --pipeline '${ONLY_A}' \
              --wait --timeout ${WAIT} --json
          `,
        ) as LoadJson;
        expect(replaced).toMatchObject({
          operation: "Replace",
          status: "Succeeded",
          referenceTable: { id: tableId },
          upsertCount: 1,
          deleteCount: 3,
        });

        const appended = parseJsonOutput(
          await fixture.runCli`
            observe reference-table load start \
              --mode Append --name ${name} \
              --input ${seed.datasetId} --pipeline '${ONLY_B}' \
              --wait --timeout ${WAIT} --json
          `,
        ) as LoadJson;
        expect(appended).toMatchObject({
          operation: "Append",
          status: "Succeeded",
          referenceTable: { id: tableId },
          upsertCount: 1,
        });

        const upserted = parseJsonOutput(
          await fixture.runCli`
            observe reference-table load start \
              --mode Upsert --name ${name} \
              --input ${seed.datasetId} --pipeline '${KV}' \
              --wait --timeout ${WAIT} --json
          `,
        ) as LoadJson;
        expect(upserted).toMatchObject({
          operation: "Upsert",
          status: "Succeeded",
          upsertCount: 3,
        });

        const viewed = parseJsonOutput(
          await fixture.runCli`
            observe reference-table load view ${upserted.id} --json
          `,
        ) as LoadJson;
        expect(viewed).toEqual(upserted);

        // A load the server accepts and then fails: --wait exits 1.
        const failResult = await fixture.runCli`
          observe reference-table load start \
            --mode Replace --table-id ${tableId} \
            --input ${seed.datasetId} --pipeline '${RENAMED}' \
            --wait --timeout ${WAIT} --json
        `;
        expect(failResult.exitCode).toBe(1);
        expect(loadJson(failResult)).toMatchObject({
          status: "Failed",
          error: { type: "schema_mismatch" },
        });
      });
    },
    { timeout: INTEGRATION_TIMEOUT.backgroundJobs },
  );
});
