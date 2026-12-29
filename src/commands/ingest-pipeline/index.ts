import { defineRoutes } from "../../lib/stricli-wrappers";
import { specRoutes } from "./spec";

export const ingestPipelineRoutes = defineRoutes({
  routes: {
    spec: specRoutes,
  },
  docs: {
    brief: "Manage ingest pipelines",
    fullDescription: [
      "Manage ingest pipelines, which transform data while it is ingested.",
      "",
      "A spec is a named pipeline. Its versions hold the processing stages.",
      "",
      "Example:",
      "  observe ingest-pipeline spec list",
    ].join("\n"),
  },
});
