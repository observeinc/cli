import type { Config } from "../../lib/config";
import type { Meta } from "../generated";
import type { ChatResource } from "./get-chat";
import { requestChat } from "./request";

export interface ListChatsQuery {
  scope?: "Own" | "All";
  q?: string;
  startTime?: string;
  endTime?: string;
  alertId?: string;
  monitorId?: string;
  serviceName?: string;
  limit?: number;
  offset?: number;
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
  for (const [key, value] of Object.entries<string | number | undefined>(
    params,
  )) {
    if (value !== undefined) query.set(key, String(value));
  }
  return requestChat<ChatListResponse>({
    config,
    path: "/v1/chats",
    query,
    spanName: "GET /v1/chats",
  });
}
