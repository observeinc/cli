import { defineRoutes } from "../../../lib/stricli-wrappers";
import { createCommand } from "./create";
import { deleteCommand } from "./delete";
import { listCommand } from "./list";
import { updateCommand } from "./update";
import { viewCommand } from "./view";

export const bindingRoutes = defineRoutes({
  routes: {
    list: listCommand,
    view: viewCommand,
    create: createCommand,
    update: updateCommand,
    delete: deleteCommand,
  },
  docs: {
    brief: "Manage pipeline bindings",
    fullDescription: [
      "List, view, create, update and delete pipeline bindings.",
      "",
      "A binding puts a spec version to work. Data whose field has one of the",
      "binding's values is transformed by that version and stored in the",
      "binding's dataset.",
      "",
      "Create, update and delete finish later on the server. Check the state with",
      "`observe ingest-pipeline binding view <bindingId>`.",
      "",
      "Example:",
      "  observe ingest-pipeline binding list",
    ].join("\n"),
  },
});
