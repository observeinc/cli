import type { LocalContext } from "../../context";
import { defineCommand } from "../../lib/stricli-wrappers";
import {
  paginationFlags,
  showChats,
  type CollectionDeps,
  type PaginationFlags,
} from "./collection";
import { outputFlags, type OutputFlags } from "./output";

interface ListFlags extends OutputFlags, PaginationFlags {
  all?: boolean;
}

export async function list(
  this: LocalContext,
  flags: ListFlags,
  deps: CollectionDeps = {},
) {
  const { all, limit, offset } = flags;
  await showChats({
    context: this,
    flags,
    query: { ...(all ? { scope: "All" as const } : {}), limit, offset },
    deps,
  });
}

export const listCommand = defineCommand({
  experimental: true,
  loader: async () => list,
  parameters: {
    positional: { kind: "tuple", parameters: [] },
    flags: {
      ...paginationFlags,
      all: {
        kind: "boolean",
        brief: "Include chats from every creator that you may view",
        optional: true,
      },
      ...outputFlags,
    },
  },
  docs: { brief: "List chats" },
});
