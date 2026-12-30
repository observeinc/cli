import { expect, test } from "bun:test";
import { ResponseError } from "../../rest/generated/runtime";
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
    { all: true, limit: "0", offset: "0", format: "json" },
    {
      loadConfig: () => config,
      listChats: async (request) => {
        expect(request).toMatchObject({
          scope: "All",
          limit: "0",
          offset: "0",
        });
        return { chats: [chat], meta: { totalCount: -1 } };
      },
    },
  );
  expect(JSON.parse(stdout.join(""))).toEqual([chat]);
});

test("sends a limit with an offset, which the API needs, and reports an open-ended total", async () => {
  const { context, stdout } = createMockContext();
  await list.call(
    context,
    { offset: "10" },
    {
      loadConfig: () => config,
      listChats: async (request) => {
        expect(request).toMatchObject({ limit: "100", offset: "10" });
        return { chats: [chat], meta: { totalCount: -1 } };
      },
    },
  );
  expect(stdout.join("")).toContain("(more than 1000 total)");
});

test("keeps a zero offset without a limit unlimited", async () => {
  const { context } = createMockContext();
  const limits: (string | undefined)[] = [];
  await list.call(
    context,
    { offset: "0" },
    {
      loadConfig: () => config,
      listChats: async (request) => {
        limits.push(request.limit);
        return { chats: [], meta: { totalCount: 0 } };
      },
    },
  );
  expect(limits).toEqual([undefined]);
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

test("keeps table cells single-line and displays controls as text", async () => {
  const { context, stdout } = createMockContext();
  await list.call(
    context,
    {},
    {
      loadConfig: () => config,
      listChats: async () => ({
        chats: [{ ...chat, label: "Multi\r\nline", summary: "A\u0007B\nC" }],
        meta: { totalCount: 1 },
      }),
    },
  );
  const row = stdout
    .join("")
    .split("\n")
    .find((line) => line.includes(chat.id));
  expect(row).toContain("Multi line");
  expect(row).toContain("A\\x07B C");
});

test("displays controls in API error messages as text", async () => {
  const { context, stderr, getExitCode } = createMockContext();
  await list.call(
    context,
    {},
    {
      loadConfig: () => config,
      listChats: async () => {
        throw new ResponseError(
          Response.json({ message: "Invalid\tvalue" }, { status: 400 }),
        );
      },
    },
  );
  expect(stderr.join("")).toContain("Invalid\\x09value");
  expect(getExitCode()).toBe(1);
});

test.each([
  [
    { offset: "500" },
    12,
    "No chats on this page (12 total). Use a smaller --offset.",
  ],
  [
    { offset: "1000" },
    -1,
    "No chats on this page (more than 1000 total). Use a smaller --offset.",
  ],
  [{ limit: "0" }, 12, "No chats on this page (12 total)."],
  [{ offset: "500" }, 0, "No chats found."],
])(
  "explains an empty page for %j with total %d",
  async (flags, totalCount, message) => {
    const { context, stdout } = createMockContext();
    await list.call(context, flags, {
      loadConfig: () => config,
      listChats: async () => ({ chats: [], meta: { totalCount } }),
    });
    expect(stdout.join("").trim()).toEndWith(message);
  },
);
