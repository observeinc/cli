import { describe, expect, test } from "bun:test";
import { errorType } from "../src/lib/format-error";
import { deleteDataset as restDeleteDataset } from "../src/rest/dataset/delete-dataset";
import { listDatasets } from "../src/rest/dataset/list-datasets";
import {
  type DatasetChangeImpact,
  DatasetDefinitionType,
  type DatasetDependentsResponse,
  DatasetDependentType,
  type DatasetResource,
} from "../src/rest/generated";
import { deleteDataset } from "./cleanup";
import {
  INTEGRATION_TIMEOUT,
  loadTenantConfig,
  parseJsonOutput,
  retryUntil,
  testPrefix,
  withIntegrationFixture,
} from "./fixture";

type DeleteJson = DatasetChangeImpact & {
  id: string;
  label: string;
  dryRun?: boolean;
  deleted?: boolean;
};

const tenant = loadTenantConfig();

// The dataset write API is pre-GA and flag-gated per customer; skip on
// tenants without it. The server checks the flag before the id, so a dry-run
// delete of id 0 gets 403 while the flag is off and deletes nothing otherwise.
async function apiEnabled(): Promise<boolean> {
  try {
    await restDeleteDataset({ config: tenant, id: "0", dryRun: true });
    return true;
  } catch (error) {
    if ((await errorType(error)) === "feature_not_enabled") return false;
    throw error;
  }
}

const testIfEnabled = (await apiEnabled()) ? test : test.skip;

async function findByLabel(label: string) {
  const { datasets } = await listDatasets({
    config: tenant,
    filter: `label == ${JSON.stringify(label)}`,
    limit: 10,
  });
  return datasets;
}

async function systemDatasetId(): Promise<string> {
  const [system] = await findByLabel("System");
  if (!system) {
    throw new Error("expected System dataset to exist on integration tenant");
  }
  return system.id;
}

function pipelineOf(dataset: DatasetResource): string {
  return (dataset.definition?.opal?.stages ?? [])
    .flatMap((stage) => stage.pipeline)
    .join("\n");
}

describe("dataset create/update/delete CLI integration", () => {
  testIfEnabled(
    "create, view, dependents, update, dry-run and delete a derived dataset",
    async () => {
      const label = `${testPrefix()}/derived`;
      const systemId = await systemDatasetId();

      await withIntegrationFixture(tenant, async (fixture) => {
        // A failed create can still save the dataset, so clean up by label.
        fixture.registerCleanup(async () => {
          for (const dataset of await findByLabel(label)) {
            await deleteDataset(tenant, dataset.id);
          }
        });

        const dryCreate = await fixture.runCli`
          observe dataset create \
            --label ${label} \
            --input ${`in=${systemId}`} \
            --opal ${JSON.stringify("make_col test:5")} \
            --dry-run --json
        `;
        const preview = parseJsonOutput(dryCreate) as DatasetResource;
        expect(preview.fieldList.some((f) => f.name === "test")).toBe(true);
        expect(await findByLabel(label)).toHaveLength(0);

        const createResult = await fixture.runCli`
          observe dataset create \
            --label ${label} \
            --description ${JSON.stringify("integration test")} \
            --input ${`in=${systemId}`} \
            --opal ${JSON.stringify("make_col test:5")} \
            --json
        `;
        const created = parseJsonOutput(createResult) as DatasetResource;
        expect(created.label).toBe(label);
        expect(created.description).toBe("integration test");
        expect(created.changeImpact?.affectedDatasets).toEqual([
          expect.objectContaining({ id: created.id }),
        ]);

        const viewResult = await fixture.runCli`
          observe dataset view ${created.id} --json
        `;
        const viewed = parseJsonOutput(viewResult) as DatasetResource;
        expect(viewed.definition?.type).toBe(DatasetDefinitionType.Opal);
        expect(pipelineOf(viewed)).toContain("make_col test:5");

        const dependentsResult = await fixture.runCli`
          observe dataset dependents ${created.id} --json
        `;
        const deps = parseJsonOutput(
          dependentsResult,
        ) as DatasetDependentsResponse;
        expect(deps.dependents).toEqual([]);
        expect(deps.dependentCounts.datasets).toBe(0);

        // The input lists the new dataset; check membership, never a count.
        const inputDependents = await retryUntil(
          async () =>
            parseJsonOutput(
              await fixture.runCli`
                observe dataset dependents ${systemId} --type Dataset --json
              `,
            ) as DatasetDependentsResponse,
          (response) => response.dependents.some((d) => d.id === created.id),
        );
        expect(
          inputDependents.dependents.find((d) => d.id === created.id),
        ).toMatchObject({ label, dependentType: DatasetDependentType.Dataset });

        const updateResult = await fixture.runCli`
          observe dataset update ${created.id} --clear-description --json
        `;
        const updated = parseJsonOutput(updateResult) as DatasetResource;
        expect(updated.description).toBe("");
        expect(updated.changeImpact?.affectedDatasets).toEqual([]);

        const dryUpdate = await fixture.runCli`
          observe dataset update ${created.id} \
            --input ${`in=${systemId}`} \
            --opal ${JSON.stringify("make_col test:6")} \
            --dry-run --json
        `;
        const previewed = parseJsonOutput(dryUpdate) as DatasetResource;
        expect(pipelineOf(previewed)).toContain("make_col test:6");
        const afterDryRun = parseJsonOutput(
          await fixture.runCli`observe dataset view ${created.id} --json`,
        ) as DatasetResource;
        expect(pipelineOf(afterDryRun)).toContain("make_col test:5");

        const dryDelete = await fixture.runCli`
          observe dataset delete ${created.id} --dry-run --json
        `;
        const deletePreview = parseJsonOutput(dryDelete) as DeleteJson;
        expect(deletePreview).toMatchObject({ id: created.id, dryRun: true });
        expect(deletePreview.affectedDatasets.map((d) => d.id)).toContain(
          created.id,
        );

        const deleteResult = await fixture.runCli`
          observe dataset delete ${created.id} --yes --json
        `;
        const deleted = parseJsonOutput(deleteResult) as DeleteJson;
        expect(deleted).toMatchObject({ id: created.id, deleted: true });

        const gone = await retryUntil(
          () => fixture.runCli`observe dataset view ${created.id}`,
          (result) => result.exitCode === 1,
        );
        expect(gone.stderr).toContain("Dataset not found");
      });
    },
    { timeout: INTEGRATION_TIMEOUT.materialization },
  );
});
