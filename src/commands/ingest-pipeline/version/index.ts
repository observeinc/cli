import { defineRoutes } from "../../../lib/stricli-wrappers";
import { createCommand } from "./create";
import { deleteCommand } from "./delete";
import { listCommand } from "./list";
import { viewCommand } from "./view";

export const versionRoutes = defineRoutes({
  routes: {
    list: listCommand,
    view: viewCommand,
    create: createCommand,
    delete: deleteCommand,
  },
  docs: {
    brief: "Manage the versions of a pipeline spec",
    fullDescription: [
      "List, view, create and delete the versions of a pipeline spec.",
      "",
      "A version holds the processing stages. It cannot be changed: to change",
      "the stages, publish a new version.",
      "",
      "Example:",
      "  observe ingest-pipeline version create 41100005 --version 1.0.0 --file stages.json",
    ].join("\n"),
  },
});
