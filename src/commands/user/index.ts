import { defineRoutes } from "../../lib/stricli-wrappers";
import { createCommand } from "./create";
import { updateCommand } from "./update";

export const userRoutes = defineRoutes({
  routes: {
    create: createCommand,
    update: updateCommand,
  },
  docs: {
    brief: "Manage users",
    fullDescription: [
      "Invite people to your organization, create users that sign in",
      "through your identity provider, or update an existing user.",
    ].join("\n"),
  },
});
