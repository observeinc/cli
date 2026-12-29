import { describe, expect, test } from "bun:test";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { errorType } from "../src/lib/format-error";
import { listPipelineSpecs } from "../src/rest/ingest-pipeline/list-pipeline-specs";
import { listSourceDatasets } from "../src/rest/source-dataset/list-source-datasets";
import { deletePipelineSpec, deleteSourceDataset } from "./cleanup";
import {
  INTEGRATION_TIMEOUT,
  type IntegrationFixture,
  loadTenantConfig,
  parseJsonOutput,
  testPrefix,
  withIntegrationFixture,
} from "./fixture";

interface SpecJson {
  id: string;
  name: string;
  description: string | null;
}

interface VersionJson {
  id: string;
  version: string;
  stages: unknown[];
}

interface SourceDatasetJson {
  id: string;
  label: string;
  dataSource: { kind: string };
}

const STAGES = [
  {
    kind: "Map",
    map: {
      fields: [
        {
          name: "timestamp",
          type: "Timestamp",
          value: { inputPath: "timestamp" },
          validFrom: true,
        },
        {
          name: "service",
          type: "String",
          value: {
            op: "cast",
            to: "String",
            input: { inputPath: 'resource_attributes["service.name"]' },
          },
        },
      ],
    },
  },
];

// The second stage has the error, so its index in the output is not a default.
const BROKEN_STAGES = [
  ...STAGES,
  {
    kind: "Map",
    map: {
      fields: [
        {
          name: "broken",
          type: "String",
          value: { op: "lower", input: { field: "missing" } },
        },
      ],
    },
  },
];

const tenant = loadTenantConfig();

// Both APIs are pre-GA and flag-gated per customer; skip on tenants without
// them (403 feature_not_enabled). Any other error fails, permission 403 included.
async function isApiEnabled(call: () => Promise<unknown>): Promise<boolean> {
  try {
    await call();
    return true;
  } catch (error) {
    if ((await errorType(error)) === "feature_not_enabled") {
      return false;
    }
    throw error;
  }
}

const pipelinesEnabled = await isApiEnabled(() =>
  listPipelineSpecs({ config: tenant, limit: 1 }),
);
const sourceDatasetsEnabled = await isApiEnabled(() =>
  listSourceDatasets({ config: tenant, limit: 1 }),
);

const testIfPipelines = test.skipIf(!pipelinesEnabled);
const testIfPipelinesAndSourceDatasets = test.skipIf(
  !pipelinesEnabled || !sourceDatasetsEnabled,
);

function writeStagesFile(
  fixture: IntegrationFixture,
  name: string,
  content: unknown,
): string {
  const path = join(fixture.tempHome, name);
  writeFileSync(path, JSON.stringify(content));
  return path;
}

async function createSpec(
  fixture: IntegrationFixture,
  name: string,
): Promise<{ spec: SpecJson; markDeleted: () => void }> {
  const result = await fixture.runCli`
    observe ingest-pipeline spec create \
      --name ${name} \
      --input-schema-type OtelLogs \
      --description ${JSON.stringify("integration test")} \
      --json
  `;
  const spec = parseJsonOutput(result) as SpecJson;
  let deleted = false;
  fixture.registerCleanup(async () => {
    if (!deleted) await deletePipelineSpec(tenant, spec.id);
  });
  return {
    spec,
    markDeleted: () => {
      deleted = true;
    },
  };
}

async function createSourceDataset(
  fixture: IntegrationFixture,
  label: string,
  kind: "Ingest" | "Pipeline",
): Promise<{ dataset: SourceDatasetJson; markDeleted: () => void }> {
  const result = await fixture.runCli`
    observe source-dataset create --label ${label} --kind ${kind} --json
  `;
  const dataset = parseJsonOutput(result) as SourceDatasetJson;
  let deleted = false;
  fixture.registerCleanup(async () => {
    if (!deleted) await deleteSourceDataset(tenant, dataset.id);
  });
  return {
    dataset,
    markDeleted: () => {
      deleted = true;
    },
  };
}

// No bindings here: after a binding is deleted, its spec version and datasets
// stay undeletable for about an hour, so every run would leave them behind.
describe("ingest-pipeline CLI integration", () => {
  testIfPipelines(
    "spec: create, view, list, update, and delete",
    async () => {
      const prefix = testPrefix();
      const name = `${prefix}/Pipeline-Spec`;

      await withIntegrationFixture(tenant, async (fixture) => {
        const { spec, markDeleted } = await createSpec(fixture, name);
        expect(spec.name).toBe(name);

        const viewed = parseJsonOutput(
          await fixture.runCli`
            observe ingest-pipeline spec view ${spec.id} --json
          `,
        ) as SpecJson;
        expect(viewed.name).toBe(name);
        expect(viewed.description).toBe("integration test");

        const listed = parseJsonOutput(
          await fixture.runCli`
            observe ingest-pipeline spec list --match ${name.toUpperCase()} --json
          `,
        ) as SpecJson[];
        expect(listed.map(({ id }) => id)).toEqual([spec.id]);

        const updated = parseJsonOutput(
          await fixture.runCli`
            observe ingest-pipeline spec update ${spec.id} \
              --name ${`${name}-renamed`} \
              --clear-description \
              --json
          `,
        ) as SpecJson;
        expect(updated.name).toBe(`${name}-renamed`);
        expect(updated.description).toBeNull();

        const deleteResult = await fixture.runCli`
          observe ingest-pipeline spec delete ${spec.id} --yes --json
        `;
        expect(deleteResult.exitCode).toBe(0);
        markDeleted();

        const viewDeleted = await fixture.runCli`
          observe ingest-pipeline spec view ${spec.id}
        `;
        expect(viewDeleted.exitCode).toBe(1);
        expect(viewDeleted.stderr).toContain("Pipeline spec not found");
      });
    },
    { timeout: INTEGRATION_TIMEOUT.graphRebuild },
  );

  testIfPipelines(
    "version: publish from a file, republish the viewed JSON, list, and delete",
    async () => {
      const prefix = testPrefix();

      await withIntegrationFixture(tenant, async (fixture) => {
        const { spec } = await createSpec(fixture, `${prefix}-versions`);
        const stagesFile = writeStagesFile(fixture, "stages.json", STAGES);

        const first = parseJsonOutput(
          await fixture.runCli`
            observe ingest-pipeline version create ${spec.id} \
              --version 1.0.0 \
              --file ${stagesFile} \
              --json
          `,
        ) as VersionJson;
        expect(first.version).toBe("1.0.0");

        const viewResult = await fixture.runCli`
          observe ingest-pipeline version view ${spec.id} ${first.id} --format json
        `;
        const viewed = parseJsonOutput(viewResult) as VersionJson;
        expect(viewed.stages).toHaveLength(STAGES.length);

        const viewedFile = join(fixture.tempHome, "viewed.json");
        writeFileSync(viewedFile, viewResult.stdout);
        const second = parseJsonOutput(
          await fixture.runCli`
            observe ingest-pipeline version create ${spec.id} \
              --version 1.0.1 \
              --file ${viewedFile} \
              --json
          `,
        ) as VersionJson;
        expect(second.stages).toEqual(viewed.stages);

        const listed = parseJsonOutput(
          await fixture.runCli`
            observe ingest-pipeline version list ${spec.id} --json
          `,
        ) as VersionJson[];
        expect(listed.map(({ version }) => version).sort()).toEqual([
          "1.0.0",
          "1.0.1",
        ]);

        const deleteResult = await fixture.runCli`
          observe ingest-pipeline version delete ${spec.id} ${first.id} --yes --json
        `;
        expect(deleteResult.exitCode).toBe(0);

        const viewDeleted = await fixture.runCli`
          observe ingest-pipeline version view ${spec.id} ${first.id}
        `;
        expect(viewDeleted.exitCode).toBe(1);
        expect(viewDeleted.stderr).toContain("Pipeline version not found");
      });
    },
    { timeout: INTEGRATION_TIMEOUT.graphRebuild },
  );

  testIfPipelines(
    "version create refuses a broken stage file and names the stage",
    async () => {
      const prefix = testPrefix();

      await withIntegrationFixture(tenant, async (fixture) => {
        const { spec } = await createSpec(fixture, `${prefix}-broken`);
        const brokenFile = writeStagesFile(
          fixture,
          "broken.json",
          BROKEN_STAGES,
        );

        const result = await fixture.runCli`
          observe ingest-pipeline version create ${spec.id} \
            --version 1.0.0 \
            --file ${brokenFile}
        `;
        expect(result.exitCode).toBe(1);
        expect(result.stderr).toContain("stage 1, field broken");
      });
    },
    { timeout: INTEGRATION_TIMEOUT.graphRebuild },
  );

  testIfPipelinesAndSourceDatasets(
    "preview refuses a broken stage file and names the stage",
    async () => {
      const prefix = testPrefix();

      await withIntegrationFixture(tenant, async (fixture) => {
        const { dataset } = await createSourceDataset(
          fixture,
          `${prefix}/preview-source`,
          "Ingest",
        );
        const brokenFile = writeStagesFile(
          fixture,
          "broken.json",
          BROKEN_STAGES,
        );

        const result = await fixture.runCli`
          observe ingest-pipeline preview \
            --file ${brokenFile} \
            --source-dataset-id ${dataset.id}
        `;
        expect(result.exitCode).toBe(1);
        expect(result.stderr).toContain("stage 1, field broken");
      });
    },
    { timeout: INTEGRATION_TIMEOUT.graphRebuild },
  );

  testIfPipelinesAndSourceDatasets(
    "pipeline source dataset: create, view, and delete",
    async () => {
      const prefix = testPrefix();
      const label = `${prefix}/pipeline-dataset`;

      await withIntegrationFixture(tenant, async (fixture) => {
        const { dataset, markDeleted } = await createSourceDataset(
          fixture,
          label,
          "Pipeline",
        );
        expect(dataset.label).toBe(label);

        const viewed = parseJsonOutput(
          await fixture.runCli`
            observe source-dataset view ${dataset.id} --json
          `,
        ) as SourceDatasetJson;
        expect(viewed.dataSource.kind).toBe("Pipeline");

        const deleteResult = await fixture.runCli`
          observe source-dataset delete ${dataset.id} --yes --json
        `;
        expect(deleteResult.exitCode).toBe(0);
        markDeleted();

        const viewDeleted = await fixture.runCli`
          observe source-dataset view ${dataset.id}
        `;
        expect(viewDeleted.exitCode).toBe(1);
        expect(viewDeleted.stderr).toContain("Source dataset not found");
      });
    },
    { timeout: INTEGRATION_TIMEOUT.graphRebuild },
  );
});
