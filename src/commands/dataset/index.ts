import { defineRoutes } from "../../lib/stricli-wrappers";
import { correlationTagRoutes } from "./correlation-tag";
import { createCommand } from "./create";
import { deleteCommand } from "./delete";
import { dependentsCommand } from "./dependents";
import { listCommand } from "./list";
import { updateCommand } from "./update";
import { viewCommand } from "./view";

export const datasetRoutes = defineRoutes({
  routes: {
    list: listCommand,
    view: viewCommand,
    "correlation-tag": correlationTagRoutes,
    create: createCommand,
    update: updateCommand,
    delete: deleteCommand,
    dependents: dependentsCommand,
  },
  docs: {
    brief: "View observe datasets",
    fullDescription: "View and manage datasets in Observe.",
  },
});
