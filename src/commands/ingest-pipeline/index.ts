import { defineRoutes } from "../../lib/stricli-wrappers";
import { previewCommand } from "./preview";
import { specRoutes } from "./spec";
import { versionRoutes } from "./version";

export const ingestPipelineRoutes = defineRoutes({
  routes: {
    spec: specRoutes,
    version: versionRoutes,
    preview: previewCommand,
  },
  docs: {
    brief: "Manage ingest pipelines",
    fullDescription: [
      "Manage ingest pipelines, which transform data while it is ingested.",
      "",
      "A spec is a named pipeline. Its versions hold the processing stages.",
      "A preview runs stages on a sample of real logs and saves nothing.",
      "",
      "Examples:",
      "  observe ingest-pipeline spec list",
      "  observe ingest-pipeline preview --file stages.json --source-dataset-id 41000001",
    ].join("\n"),
  },
});
