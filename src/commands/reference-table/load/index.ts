import { defineRoutes } from "../../../lib/stricli-wrappers";
import { startCommand } from "./start";
import { viewCommand } from "./view";

export const loadRoutes = defineRoutes({
  routes: {
    start: startCommand,
    view: viewCommand,
  },
  docs: {
    brief: "Load OPAL query results into reference tables",
    fullDescription: [
      "Start a load that runs an OPAL query and saves its result in a reference",
      "table, and follow it until it succeeds or fails.",
    ].join("\n"),
  },
});
