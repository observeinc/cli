import { defineRoutes } from "../../lib/stricli-wrappers";
import { listCommand } from "./list";
import { searchCommand } from "./search";
import { viewCommand } from "./view";

export const chatRoutes = defineRoutes({
  routes: { list: listCommand, search: searchCommand, view: viewCommand },
  docs: { brief: "List, search and view chats" },
});
