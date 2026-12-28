import { monitorMuteRoutes } from "./mute/index";
import { monitorActionRoutes } from "./action/index";
import { defineRoutes } from "../../lib/stricli-wrappers";
import { listCommand } from "./list";
import { viewCommand } from "./view";
import { createCommand } from "./create";
import { updateCommand } from "./update";
import { deleteCommand } from "./delete";
import { enableCommand } from "./enable";
import { disableCommand } from "./disable";
import { unmuteCommand } from "./unmute";
import { previewCommand } from "./preview";

export const monitorRoutes = defineRoutes({
  routes: {
    list: listCommand,
    view: viewCommand,
    create: createCommand,
    update: updateCommand,
    delete: deleteCommand,
    enable: enableCommand,
    disable: disableCommand,
    unmute: unmuteCommand,
    preview: previewCommand,
    mute: monitorMuteRoutes,
    action: monitorActionRoutes,
  },
  docs: {
    brief: "Manage observe monitors",
    fullDescription: [
      "View and manage monitors in Observe.",
      "",
      "The commands other than `mute` are experimental. list, view, create,",
      "update, delete, enable and disable use only the versioned monitor API",
      "(Observe-Api-Version 2026-10-06; list sends 2026-08-04), with no legacy",
      "shape or fallback: a file with `definition` or `actionRules` is sent as it",
      "is and the server rejects it. On a tenant without that API they say it is",
      "not enabled. preview, unmute and action sit behind their own gates.",
      "",
      "A failure prints a line starting with a cross mark to stderr and exits",
      "non-zero; check the exit code rather than the text. Common API errors:",
      "  403  feature not enabled for your account, or missing permission",
      "  404  the ID does not exist or you cannot see it",
      "  409  name already in use, or the action is still in use",
      "  422  invalid definition; the message names the rule that failed",
      "",
      "--json (or --format json|csv where offered) suppresses progress lines, so",
      "the output can be piped.",
    ].join("\n"),
  },
});
