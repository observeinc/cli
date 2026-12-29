import { defineRoutes } from "../../../lib/stricli-wrappers";
import { createCommand } from "./create";
import { deleteCommand } from "./delete";
import { listCommand } from "./list";
import { updateCommand } from "./update";
import { viewCommand } from "./view";

export const specRoutes = defineRoutes({
  routes: {
    list: listCommand,
    view: viewCommand,
    create: createCommand,
    update: updateCommand,
    delete: deleteCommand,
  },
  docs: {
    brief: "Manage pipeline specs",
    fullDescription: [
      "List, view, create, update and delete pipeline specs.",
      "",
      "A spec has a name, a description and the type of data it reads. Its",
      "versions hold the processing stages.",
      "",
      "Example:",
      "  observe ingest-pipeline spec create --name app/service-logs --input-schema-type OtelLogs",
    ].join("\n"),
  },
});
