import { defineRoutes } from "../../../lib/stricli-wrappers";
import { createCommand } from "./create";
import { deleteCommand } from "./delete";
import { listCommand } from "./list";

export const correlationTagRoutes = defineRoutes({
  routes: {
    list: listCommand,
    create: createCommand,
    delete: deleteCommand,
  },
  docs: {
    brief: "Manage a dataset's correlation tag mappings",
    fullDescription:
      "List, add and remove the correlation tag mappings of one dataset.",
  },
});
