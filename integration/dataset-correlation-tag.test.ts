import { describe, expect, test } from "bun:test";
import { errorType } from "../src/lib/format-error";
import {
  DatasetDataType,
  type SourceDatasetResource,
} from "../src/rest/generated";
import type { DatasetCorrelationTagRow } from "../src/rest/dataset/list-dataset-correlation-tags";
import { deleteDatasetCorrelationTag } from "../src/rest/dataset/delete-dataset-correlation-tag";
import { listSourceDatasets } from "../src/rest/source-dataset/list-source-datasets";
import { deleteSourceDataset } from "./cleanup";
import {
  type IntegrationFixture,
  INTEGRATION_TIMEOUT,
  loadTenantConfig,
  parseJsonOutput,
  retryUntil,
  testPrefix,
  withIntegrationFixture,
} from "./fixture";

interface ListJson {
  correlationTags: DatasetCorrelationTagRow[];
}

const tenant = loadTenantConfig();

// Both APIs are pre-GA and flag-gated per customer; skip on tenants without them.
async function apiEnabled(): Promise<boolean> {
  try {
    await listSourceDatasets({ config: tenant, limit: 1 });
  } catch (error) {
    if ((await errorType(error)) === "feature_not_enabled") return false;
    throw error;
  }
  // The server checks the flag before the dataset and the id, so this
  // undecodable id gets 403 while the flag is off and 404 otherwise, and never
  // removes anything.
  try {
    await deleteDatasetCorrelationTag({
      config: tenant,
      datasetId: "0",
      id: "x",
    });
  } catch (error) {
    if ((await errorType(error)) === "feature_not_enabled") return false;
  }
  return true;
}

const testIfEnabled = (await apiEnabled()) ? test : test.skip;

async function listTags(fixture: IntegrationFixture, datasetId: string) {
  const result = await fixture.runCli`
    observe dataset correlation-tag list ${datasetId} --json
  `;
  return (parseJsonOutput(result) as ListJson).correlationTags;
}

describe("dataset correlation-tag CLI integration", () => {
  testIfEnabled(
    "create, list, refuse a mismatched delete, delete",
    async () => {
      const prefix = testPrefix();

      await withIntegrationFixture(tenant, async (fixture) => {
        const datasetResult = await fixture.runCli`
          observe source-dataset create --label ${`${prefix}/correlation-tag`} --json
        `;
        const dataset = parseJsonOutput(datasetResult) as Pick<
          SourceDatasetResource,
          "id" | "fieldList"
        >;
        fixture.registerCleanup(() => deleteSourceDataset(tenant, dataset.id));

        const field = (
          dataset.fieldList.find(
            (f) => f.type.tag === DatasetDataType.String,
          ) ?? dataset.fieldList[0]
        )?.name;
        if (field === undefined) {
          throw new Error(`source dataset ${dataset.id} has no fields`);
        }
        const tag = `${prefix}.svc`;

        const createResult = await fixture.runCli`
          observe dataset correlation-tag create ${dataset.id} --tag ${tag} --field ${field} --json
        `;
        const created = parseJsonOutput(createResult) as { id: string };

        const rows = await retryUntil(
          () => listTags(fixture, dataset.id),
          (tags) => tags.some((r) => r.id === created.id),
        );
        expect(rows.find((r) => r.id === created.id)).toMatchObject({
          tag,
          field,
          path: "",
          inherited: false,
        });

        // A check flag that does not match the mapping stops the delete.
        const mismatch = await fixture.runCli`
          observe dataset correlation-tag delete ${dataset.id} ${created.id} --tag ${`${tag}.other`} --yes --json
        `;
        expect(mismatch.exitCode).toBe(1);
        expect(mismatch.stderr).toContain("Nothing was deleted.");

        // The id alone is enough; the result names the mapping from the read.
        const deleteResult = await fixture.runCli`
          observe dataset correlation-tag delete ${dataset.id} ${created.id} --yes --json
        `;
        expect(parseJsonOutput(deleteResult)).toMatchObject({
          id: created.id,
          tag,
          field,
          path: "",
          removed: true,
        });

        await retryUntil(
          () => listTags(fixture, dataset.id),
          (tags) => !tags.some((r) => r.id === created.id),
        );
      });
    },
    { timeout: INTEGRATION_TIMEOUT.graphRebuild },
  );
});
