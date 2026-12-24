import { defineRoutes } from "../../lib/stricli-wrappers";
import { loadRoutes } from "./load";

export const referenceTableRoutes = defineRoutes({
  routes: {
    load: loadRoutes,
  },
  docs: {
    brief: "Fill reference tables from OPAL queries",
    fullDescription: [
      "Create a reference table from an OPAL query result, or Replace, Append or",
      "Upsert the rows of one, with 'observe reference-table load start'.",
    ].join("\n"),
  },
});
