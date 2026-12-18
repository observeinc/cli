import { defineRoutes } from "../../lib/stricli-wrappers";
import { createCommand } from "./create";

export const userRoutes = defineRoutes({
  routes: {
    create: createCommand,
  },
  docs: {
    brief: "Manage users",
    fullDescription: [
      "Invite people to your organization, or create users that sign in",
      "through your identity provider.",
    ].join("\n"),
  },
});
