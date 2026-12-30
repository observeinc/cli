import { expect, test } from "bun:test";
import { createMockContext } from "../../test-helpers";
import { chat, config, forbidden } from "./fixtures";
import { search } from "./search";

test("maps each search flag to the REST request and supports CSV", async () => {
  const { context, stdout } = createMockContext();
  const startTime = "2026-12-01T10:00:00+05:30";
  const endTime = "2026-12-02T10:00:00Z";
  await search.call(
    context,
    {
      startTime,
      endTime,
      alertId: "alert-1",
      monitorId: "9223372036854775807",
      service: "checkout/prod",
      limit: "0",
      offset: "0",
      format: "csv",
    },
    "checkout latency",
    {
      loadConfig: () => config,
      listChats: async (request) => {
        expect(request).toEqual({
          config,
          scope: "All",
          query: "checkout latency",
          startTime,
          endTime,
          alertId: "alert-1",
          monitorId: "9223372036854775807",
          serviceName: "checkout/prod",
          limit: "0",
          offset: "0",
        });
        return { chats: [chat], meta: { totalCount: -1 } };
      },
    },
  );
  expect(stdout.join("")).toStartWith("id,");
  expect(stdout.join("")).toContain("Checkout latency");
});

test("always searches All without adding a default query or time window", async () => {
  const { context, stdout } = createMockContext();
  await search.call(context, { format: "json" }, undefined, {
    loadConfig: () => config,
    listChats: async (request) => {
      expect(request.scope).toBe("All");
      expect(request.query).toBeUndefined();
      expect(request.startTime).toBeUndefined();
      expect(request.endTime).toBeUndefined();
      return { chats: [], meta: { totalCount: 0 } };
    },
  });
  expect(JSON.parse(stdout.join(""))).toEqual([]);
});

test("explains the backend feature gate and exits with an error", async () => {
  const { context, stdout, stderr, getExitCode } = createMockContext();
  await search.call(context, { json: true }, undefined, {
    loadConfig: () => config,
    listChats: async () => {
      throw forbidden("feature_not_enabled");
    },
  });
  expect(stdout).toEqual([]);
  expect(stderr.join("")).toContain(
    "chat search is not enabled for this tenant",
  );
  expect(getExitCode()).toBe(1);
});
