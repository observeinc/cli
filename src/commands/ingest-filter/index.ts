import { defineRoutes } from "../../lib/stricli-wrappers";
import { listCommand } from "./list";
import { viewCommand } from "./view";
import { createCommand } from "./create";
import { updateCommand } from "./update";
import { deleteCommand } from "./delete";
import { validateCommand } from "./validate";

export const ingestFilterRoutes = defineRoutes({
  routes: {
    list: listCommand,
    view: viewCommand,
    create: createCommand,
    update: updateCommand,
    delete: deleteCommand,
    validate: validateCommand,
  },
  docs: {
    brief: "Manage ingest filters",
    fullDescription:
      "List, view, create, update, delete, and validate ingest filters, which drop matching events before they are stored in a dataset.",
  },
});
