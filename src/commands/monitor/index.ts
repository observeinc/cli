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
    fullDescription: "View and manage monitors in Observe",
  },
});
