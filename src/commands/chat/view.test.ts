import { expect, test } from "bun:test";
import { createMockContext } from "../../test-helpers";
import { chat, config, expandedChat } from "./fixtures";
import { view } from "./view";

test("renders metadata before role and indexed text, in response order", async () => {
  const { context, stdout } = createMockContext();
  await view.call(context, { maxMessages: 2 }, "chat-1", {
    loadConfig: () => config,
    getChat: async (request) => {
      expect(request).toEqual({ config, id: "chat-1" });
      return expandedChat;
    },
  });
  const output = stdout.join("");
  expect(output).toContain("Checkout latency");
  expect(output).toContain("assistant: Latency increased");
  expect(output).toContain("unknown: \n");
  expect(output.indexOf("Checkout latency")).toBeLessThan(
    output.indexOf("assistant: Latency increased"),
  );
  expect(output.indexOf("assistant: Latency increased")).toBeLessThan(
    output.indexOf("unknown: "),
  );
  expect(output).not.toContain("A later response entry");
  expect(output).not.toContain("PRIVATE_");
});

test("renders only role and indexedText in JSON and uses no cap by default", async () => {
  const { context, stdout } = createMockContext();
  await view.call(context, { format: "json" }, "chat-1", {
    loadConfig: () => config,
    getChat: async () => expandedChat,
  });
  expect(JSON.parse(stdout.join(""))).toEqual({
    ...chat,
    messages: [
      { role: "assistant", indexedText: "Latency increased" },
      { role: "unknown", indexedText: "" },
      { role: "user", indexedText: "A later response entry" },
    ],
  });
});

test("keeps CSV text-only as well", async () => {
  const { context, stdout } = createMockContext();
  await view.call(context, { format: "csv" }, "chat-1", {
    loadConfig: () => config,
    getChat: async () => expandedChat,
  });
  const output = stdout.join("");
  expect(output).toStartWith("property,value\n");
  expect(output).toContain("Latency increased");
  expect(output).not.toContain("PRIVATE_");
});

test("--json takes precedence over --format and --max-messages 0 keeps metadata only", async () => {
  const { context, stdout } = createMockContext();
  await view.call(
    context,
    { json: true, format: "csv", maxMessages: 0 },
    "chat-1",
    {
      loadConfig: () => config,
      getChat: async () => expandedChat,
    },
  );
  expect(JSON.parse(stdout.join(""))).toEqual({ ...chat, messages: [] });
});

test("renders metadata and reports when a chat has no messages", async () => {
  const { context, stdout } = createMockContext();
  await view.call(context, {}, "chat-1", {
    loadConfig: () => config,
    getChat: async () => chat,
  });
  expect(stdout.join("")).toContain("Checkout latency");
  expect(stdout.join("")).toContain("No messages found.");
});
