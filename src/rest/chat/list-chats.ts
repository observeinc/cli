import type { Config } from "../../lib/config";
import type { Meta } from "../generated";
import type { ChatResource } from "./get-chat";
import { requestChat } from "./request";

export interface ListChatsQuery {
  scope?: "Own" | "All";
  query?: string;
  startTime?: string;
  endTime?: string;
  alertId?: string;
  monitorId?: string;
  serviceName?: string;
  limit?: string;
  offset?: string;
}

interface ChatListResponse {
  chats: ChatResource[];
  meta: Pick<Meta, "totalCount">;
}

export async function listChats({
  config,
  ...params
}: { config: Config } & ListChatsQuery) {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries<string | undefined>(params)) {
    if (value !== undefined) query.set(key, value);
  }
  return requestChat<ChatListResponse>({
    config,
    path: "/v1/chats",
    query,
    spanName: "GET /v1/chats",
  });
}
