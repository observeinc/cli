import { defineRoutes } from "../../../lib/stricli-wrappers";
import { listCommand } from "./list";
import { viewCommand } from "./view";
import { createCommand } from "./create";
import { updateCommand } from "./update";
import { deleteCommand } from "./delete";
import { dependentsCommand } from "./dependents";

export const monitorActionRoutes = defineRoutes({
  routes: {
    list: listCommand,
    view: viewCommand,
    create: createCommand,
    update: updateCommand,
    delete: deleteCommand,
    dependents: dependentsCommand,
  },
  docs: {
    brief: "Manage shared monitor actions",
    fullDescription: [
      "View and manage shared monitor actions (email, webhook, Slack,",
      "PagerDuty) that monitors bind by ID.",
      "",
      "Needs the monitor actions API enabled for your account.",
    ].join("\n"),
  },
});
