import { defineRoutes } from "../../lib/stricli-wrappers";
import { createCommand } from "./create";
import { resendInvitationCommand } from "./resend-invitation";
import { updateCommand } from "./update";

export const userRoutes = defineRoutes({
  routes: {
    create: createCommand,
    update: updateCommand,
    "resend-invitation": resendInvitationCommand,
  },
  docs: {
    brief: "Manage users",
    fullDescription: [
      "Invite people to your organization, create users that sign in",
      "through your identity provider, update an existing user, or resend a",
      "pending invitation.",
    ].join("\n"),
  },
});
