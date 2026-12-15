import { expect, test } from "bun:test";
import { createMockContext } from "../../test-helpers";
import { chat, config, forbidden } from "./fixtures";
import { list } from "./list";

test("lists the caller's chats by default without setting scope or pagination", async () => {
  const { context, stdout } = createMockContext();
  await list.call(
    context,
    {},
    {
      loadConfig: () => config,
      listChats: async (request) => {
        expect(request).toMatchObject({ config });
        expect(request.scope).toBeUndefined();
        expect(request.offset).toBeUndefined();
        expect(request.limit).toBeUndefined();
        return { chats: [chat], meta: { totalCount: 1 } };
      },
    },
  );
  expect(stdout.join("")).toContain("Checkout latency");
  expect(stdout.join("")).toContain("(1 total)");
});

test("maps --all and explicit zero pagination and writes clean JSON", async () => {
  const { context, stdout } = createMockContext();
  await list.call(
    context,
    { all: true, limit: 0, offset: 0, format: "json" },
    {
      loadConfig: () => config,
      listChats: async (request) => {
        expect(request).toMatchObject({ scope: "All", limit: 0, offset: 0 });
        return { chats: [chat], meta: { totalCount: -1 } };
      },
    },
  );
  expect(JSON.parse(stdout.join(""))).toEqual([chat]);
});

test("reports an empty result in the default format", async () => {
  const { context, stdout } = createMockContext();
  await list.call(
    context,
    {},
    {
      loadConfig: () => config,
      listChats: async () => ({ chats: [], meta: { totalCount: 0 } }),
    },
  );
  expect(stdout.join("")).toContain("No chats found.");
});

test("preserves formatter output for real authorization errors", async () => {
  const { context, stderr, getExitCode } = createMockContext();
  await list.call(
    context,
    {},
    {
      loadConfig: () => config,
      listChats: async () => {
        throw forbidden("failed_authorization");
      },
    },
  );
  expect(stderr.join("")).toContain("HTTP 403 Forbidden: Access denied");
  expect(getExitCode()).toBe(1);
});
