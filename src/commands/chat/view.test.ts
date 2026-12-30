import { expect, test } from "bun:test";
import { createMockContext } from "../../test-helpers";
import { chat, config, expandedChat } from "./fixtures";
import { view } from "./view";

test("renders metadata before role and message text, in response order", async () => {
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
  expect(output).toContain("assistant: Latency increased\nafter the deploy");
  expect(output).toContain("unknown: No role here\n");
  expect(output.indexOf("Checkout latency")).toBeLessThan(
    output.indexOf("assistant: Latency increased"),
  );
  expect(output.indexOf("assistant: Latency increased")).toBeLessThan(
    output.indexOf("unknown: "),
  );
  expect(output).not.toContain("A later response entry");
  expect(output).not.toContain("PRIVATE_");
});

test("renders only role and text in JSON and uses no cap by default", async () => {
  const { context, stdout } = createMockContext();
  await view.call(context, { format: "json" }, "chat-1", {
    loadConfig: () => config,
    getChat: async () => expandedChat,
  });
  expect(JSON.parse(stdout.join(""))).toEqual({
    ...chat,
    messages: [
      { role: "assistant", text: "Latency increased\nafter the deploy" },
      { role: "unknown", text: "No role here" },
      { role: "user", text: "A later response entry" },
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

test("prefers indexedText only beside parts that are all text", async () => {
  const { context, stdout } = createMockContext();
  await view.call(context, { format: "json" }, "chat-1", {
    loadConfig: () => config,
    getChat: async () => ({
      ...chat,
      messages: [
        { indexedText: "indexed", parts: [{ type: "text", text: "raw" }] },
        {
          indexedText: "PRIVATE",
          parts: [
            { type: "text", text: "raw" },
            { type: "text", text: 1 },
          ],
        },
        { indexedText: "PRIVATE", parts: [{ type: "file" }] },
      ],
    }),
  });
  expect(JSON.parse(stdout.join(""))).toMatchObject({
    messages: [{ text: "indexed" }, { text: "raw" }],
  });
  expect(stdout.join("")).not.toContain("PRIVATE");
});

test("renders metadata and reports when a chat has no messages", async () => {
  const { context, stdout } = createMockContext();
  await view.call(context, {}, "chat-1", {
    loadConfig: () => config,
    getChat: async () => chat,
  });
  expect(stdout.join("")).toContain("Checkout latency");
  expect(stdout.join("")).toContain("No text messages found.");
});

test("display escapes isolated controls in transcript text and nested metadata", async () => {
  const { context, stdout } = createMockContext();
  await view.call(context, {}, "chat-1", {
    loadConfig: () => config,
    getChat: async () => ({
      ...chat,
      label: "Chat\tlabel",
      createdBy: { id: "12", label: "Author\u007f" },
      messages: [
        { role: "user\u001b", indexedText: "First\r\nSecond\rThird\u0085" },
      ],
    }),
  });
  const output = stdout.join("");
  expect(output).toContain("Chat\\x09label");
  expect(output).toContain("Author\\x7f");
  expect(output).toContain("user\\x1b: First\nSecond\\x0dThird\\x85");
});

test("JSON and CSV leave the transcript data unchanged", async () => {
  const indexedText = "First\tsegment\nSecond segment";
  const deps = {
    loadConfig: () => config,
    getChat: async () => ({
      ...chat,
      messages: [{ role: "user", indexedText }],
    }),
  };
  const json = createMockContext();
  await view.call(json.context, { format: "json" }, "chat-1", deps);
  expect(JSON.parse(json.stdout.join(""))).toMatchObject({
    messages: [{ role: "user", text: indexedText }],
  });
  const csv = createMockContext();
  await view.call(csv.context, { format: "csv" }, "chat-1", deps);
  expect(csv.stdout.join("")).toContain("First\\tsegment\\nSecond segment");
});
