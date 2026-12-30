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
  // The product writes text in parts and leaves indexedText empty.
  messages: [
    {
      index: 4,
      role: "assistant",
      indexedText: "PRIVATE_INDEXED_TOOL_TEXT",
      parts: [
        { type: "text", text: "Latency increased" },
        { type: "tool-result", output: "PRIVATE_TOOL_OUTPUT" },
        { type: "reasoning", text: "PRIVATE_REASONING" },
        { type: "text", text: "after the deploy" },
      ],
      metadata: { trace: "PRIVATE_MESSAGE_METADATA" },
    },
    { index: 5, role: "assistant", parts: [{ type: "tool-result" }] },
    { index: 2, parts: [{ type: "text", text: "No role here" }] },
    { index: 3, role: "user", indexedText: "A later response entry" },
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
