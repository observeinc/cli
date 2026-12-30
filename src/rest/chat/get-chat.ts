import type { Config } from "../../lib/config";
import type { UserRef } from "../generated";
import { requestChat } from "./request";

// The internal Chat-Resource and Chat-FullMessage can be absent from codegen.
// Only declare the wire fields consumed by the CLI.
export interface ChatResource {
  id: string;
  revision: number;
  createdBy: UserRef;
  createdAt: string;
  updatedBy: UserRef;
  updatedAt: string;
  label?: string;
  summary?: string;
  activeStreamId: string | null;
  alert: { id: string } | null;
  messages?: ChatMessage[];
}

export interface ChatMessage {
  role?: string;
  /** Optional search text; most writers leave it empty and only send parts. */
  indexedText?: string;
  parts?: { type?: string; text?: unknown }[];
}

export async function getChat({ config, id }: { config: Config; id: string }) {
  // URL parsers normalize dot segments even when the dots are percent-encoded.
  if (!id || id === "." || id === "..") throw new Error("Invalid chat ID");
  return requestChat<ChatResource>({
    config,
    path: `/v1/chats/${encodeURIComponent(id)}`,
    query: new URLSearchParams({ expand: "true" }),
    spanName: "GET /v1/chats/:id",
  });
}
