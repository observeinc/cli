import { ResponseError } from "../../rest/generated/runtime";

export const config = {
  customerId: "test-customer",
  token: "test-token",
  domain: "example.invalid",
};

export const chat = {
  id: "chat-1",
  revision: 3,
  label: "Checkout latency",
  summary: "Past investigation",
  createdBy: { id: "12" },
  createdAt: "2026-12-01T10:00:00Z",
  updatedBy: { id: "12" },
  updatedAt: "2026-12-02T10:00:00Z",
  activeStreamId: null,
  alert: { id: "alert-1" },
};

export const expandedChat = {
  ...chat,
  messages: [
    {
      index: 4,
      role: "assistant",
      indexedText: "Latency increased",
      parts: [{ type: "tool-result", output: "PRIVATE_TOOL_OUTPUT" }],
      metadata: { trace: "PRIVATE_MESSAGE_METADATA" },
    },
    {
      index: 2,
      parts: [{ type: "text", text: "PRIVATE_RAW_TEXT" }],
    },
    {
      index: 3,
      role: "user",
      indexedText: "A later response entry",
      parts: [{ type: "file", url: "PRIVATE_ATTACHMENT" }],
    },
  ],
};

export function forbidden(type: string) {
  return new ResponseError(
    Response.json(
      { type, message: "Access denied" },
      { status: 403, statusText: "Forbidden" },
    ),
  );
}
