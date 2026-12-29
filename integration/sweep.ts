#!/usr/bin/env bun
/**
 * Deletes orphaned integration-test resources left on the tenant by crashed or
 * interrupted runs. Resources are matched by name/label prefix (default
 * `^cli-`, the prefix `testPrefix()` applies) — modeled on the
 * terraform-provider-observe acceptance-test sweepers.
 *
 * Usage:
 *   bun run test:integration:sweep            # delete everything matching ^cli-
 *   bun run test:integration:sweep -- --dry-run
 *   bun run test:integration:sweep -- --pattern '^cli-a1b2'
 *
 * See integration/README.md.
 */
import { parseArgs } from "node:util";
import { listAllTrackedTables } from "../src/rest/inbound-share/list-all-tracked-tables";
import { listPipelineSpecs } from "../src/rest/ingest-pipeline/list-pipeline-specs";
import { listIngestTokens } from "../src/rest/ingest-token/list-ingest-tokens";
import { listDatastreams } from "../src/gql/datastream/list-datastreams";
import { listDatasets } from "../src/rest/dataset/list-datasets";
import { listSkills } from "../src/rest/skill/list-skills";
import { listSourceDatasets } from "../src/rest/source-dataset/list-source-datasets";
import { errorType } from "../src/lib/format-error";
import type { Config } from "../src/lib/config";
import {
  cleanupIngestToken,
  deleteDataset,
  deleteDatastream,
  deletePipelineSpec,
  deleteSkill,
  deleteSourceDataset,
  untrackTrackedShareTable,
} from "./cleanup";
import { TEST_RESOURCE_PREFIX, loadTenantConfig } from "./fixture";

// Requested page size for paginated REST lists. Kept at the dataset endpoint's
// documented maximum (100); `paginate` advances by the actual page length, so a
// smaller server-honored cap only costs extra round trips, never correctness.
const PAGE_SIZE = 100;

// Longer than the inbound-share CI job's 15-minute timeout, so the sweep leaves
// the table of a test that is still running alone.
const TRACKED_TABLE_MIN_AGE_MS = 60 * 60 * 1000;

interface ResourceRef {
  id: string;
  name: string;
  /** Set for tracked share tables, which are addressed by share and table id. */
  shareId?: string;
}

interface Sweeper {
  /** Resource type, for logging. */
  type: string;
  /** `reportError` records something that could not be listed, as a failure. */
  list: (
    config: Config,
    reportError: (message: string) => void,
  ) => Promise<ResourceRef[]>;
  remove: (config: Config, resource: ResourceRef) => Promise<void>;
}

/**
 * Sweepers run in dependency order: tracked share tables first (untracking
 * deletes their dataset, and the dataset itself cannot be deleted while the
 * table is tracked), then source datasets (deleted with their backing), then
 * datastreams before datasets (a datastream's direct-write targets are
 * datasets), mirroring the terraform-provider ordering.
 */
const SWEEPERS: readonly Sweeper[] = [
  {
    // Matched by the label of the dataset the table is tracked as.
    type: "tracked-share-table",
    list: (config) =>
      paginate(async (offset) => {
        try {
          const { tables } = await listAllTrackedTables({
            config,
            limit: PAGE_SIZE,
            offset,
            expand: true,
          });
          const trackedBefore = Date.now() - TRACKED_TABLE_MIN_AGE_MS;
          return tables
            .filter((table) => Date.parse(table.createdAt) < trackedBefore)
            .map((table) => ({
              id: table.id,
              name: table.sourceDataset?.record?.label ?? "",
              shareId: table.share.id,
            }));
        } catch (error) {
          if ((await errorType(error)) === "feature_not_enabled") {
            return [];
          }
          throw error;
        }
      }),
    remove: (config, table) => {
      if (table.shareId === undefined) {
        throw new Error(`tracked table ${table.id} has no share id`);
      }
      return untrackTrackedShareTable(config, table.shareId, table.id);
    },
  },
  {
    type: "source-dataset",
    list: (config) =>
      paginate(async (offset) => {
        try {
          const { sourceDatasets } = await listSourceDatasets({
            config,
            limit: PAGE_SIZE,
            offset,
          });
          return sourceDatasets.map((d) => ({ id: d.id, name: d.label }));
        } catch (error) {
          // Pre-GA: tenants without the API flag answer 403 feature_not_enabled.
          if ((await errorType(error)) === "feature_not_enabled") {
            return [];
          }
          throw error;
        }
      }),
    remove: (config, sourceDataset) =>
      deleteSourceDataset(config, sourceDataset.id),
  },
  {
    type: "datastream",
    list: async (config) =>
      (await listDatastreams(config)).map((d) => ({ id: d.id, name: d.name })),
    remove: (config, datastream) => deleteDatastream(config, datastream.id),
  },
  {
    type: "dataset",
    list: (config) =>
      paginate(async (offset) => {
        const { datasets } = await listDatasets({
          config,
          limit: PAGE_SIZE,
          offset,
        });
        return datasets.map((d) => ({ id: d.id, name: d.label }));
      }),
    remove: (config, dataset) => deleteDataset(config, dataset.id),
  },
  {
    type: "ingest-token",
    list: (config) =>
      paginate(async (offset) => {
        const { tokens } = await listIngestTokens({
          config,
          limit: PAGE_SIZE,
          offset,
        });
        return tokens.map((token) => ({ id: token.id, name: token.name }));
      }),
    remove: (config, token) => cleanupIngestToken(config, token.id),
  },
  {
    type: "pipeline-spec",
    list: async (config, reportError) => {
      // The pipelines API repeats these on every page, outside the paging.
      const unlisted = new Map<string, string>();
      const specs = await paginate(async (offset) => {
        try {
          const { specs, errors } = await listPipelineSpecs({
            config,
            limit: PAGE_SIZE,
            offset,
          });
          for (const { id, message } of errors) unlisted.set(id, message);
          return specs.map((spec) => ({ id: spec.id, name: spec.name }));
        } catch (error) {
          if ((await errorType(error)) === "feature_not_enabled") {
            return [];
          }
          throw error;
        }
      });
      for (const [id, message] of unlisted) {
        reportError(`could not list pipeline-spec [id=${id}]: ${message}`);
      }
      return specs;
    },
    remove: (config, spec) => deletePipelineSpec(config, spec.id),
  },
  {
    type: "skill",
    list: (config) =>
      paginate(async (offset) => {
        const { skills } = await listSkills({
          config,
          limit: PAGE_SIZE,
          offset,
        });
        return skills.map((s) => ({ id: s.id, name: s.label }));
      }),
    remove: (config, skill) => deleteSkill(config, skill.id),
  },
];

interface SweepOptions {
  pattern: RegExp;
  dryRun: boolean;
}

async function main(): Promise<void> {
  const options = parseOptions();
  const config = loadTenantConfig();

  console.log(
    `[sweep] matching /${options.pattern.source}/${options.dryRun ? " (dry run)" : ""}`,
  );

  let deleted = 0;
  let failed = 0;

  for (const sweeper of SWEEPERS) {
    let resources: ResourceRef[];
    try {
      const listed = await sweeper.list(config, (message) => {
        console.error(`[sweep] ${message}`);
        failed += 1;
      });
      resources = listed.filter((r) => options.pattern.test(r.name));
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      console.error(`[sweep] failed to list ${sweeper.type}s: ${message}`);
      failed += 1;
      continue;
    }

    for (const resource of resources) {
      const label = `${sweeper.type} ${resource.name} [id=${resource.id}]`;
      if (options.dryRun) {
        console.log(`[sweep] would delete ${label}`);
        continue;
      }
      try {
        await sweeper.remove(config, resource);
        console.log(`[sweep] deleted ${label}`);
        deleted += 1;
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        console.error(`[sweep] failed to delete ${label}: ${message}`);
        failed += 1;
      }
    }
  }

  console.log(
    `[sweep] done: ${String(deleted)} deleted, ${String(failed)} failed`,
  );
  if (failed > 0) {
    process.exitCode = 1;
  }
}

function parseOptions(): SweepOptions {
  const { values } = parseArgs({
    options: {
      pattern: { type: "string" },
      "dry-run": { type: "boolean", default: false },
    },
  });

  // Fall back to the default for an empty/whitespace-only --pattern; parseArgs
  // yields "" (not undefined) there, and `new RegExp("")` would match every
  // resource, defeating the prefix safeguard.
  const source = values.pattern?.trim()
    ? values.pattern
    : `^${TEST_RESOURCE_PREFIX}-`;
  let pattern: RegExp;
  try {
    pattern = new RegExp(source);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new Error(`invalid --pattern ${JSON.stringify(source)}: ${message}`, {
      cause: error,
    });
  }

  return { pattern, dryRun: values["dry-run"] };
}

/**
 * Collect all pages by advancing offset until an empty page is returned.
 * Advances by the actual page length (not the requested size) so a server that
 * caps the page below `PAGE_SIZE` still paginates correctly instead of stopping
 * early or skipping records.
 */
async function paginate(
  fetchPage: (offset: number) => Promise<ResourceRef[]>,
): Promise<ResourceRef[]> {
  const all: ResourceRef[] = [];
  let offset = 0;
  for (;;) {
    const page = await fetchPage(offset);
    if (page.length === 0) {
      return all;
    }
    all.push(...page);
    offset += page.length;
  }
}

await main();
