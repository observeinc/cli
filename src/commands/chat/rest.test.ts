import { trace } from "@opentelemetry/api";
import {
  BasicTracerProvider,
  InMemorySpanExporter,
  SimpleSpanProcessor,
} from "@opentelemetry/sdk-trace-base";
import { expect, test } from "bun:test";
import {
  FEATURE_NOT_ENABLED_MESSAGE,
  formatApiError,
} from "../../lib/format-error";
import { getChat, listChats } from "../../rest/chat";
import { ResponseError } from "../../rest/generated/runtime";
import { chat, config, expandedChat } from "./fixtures";

function capture(request: Request) {
  // Bun releases the backing request after the handler returns.
  return {
    url: request.url,
    method: request.method,
    headers: new Headers(request.headers),
  };
}

test("sends the collection query over GET using the configured URL and auth", async () => {
  const requests: ReturnType<typeof capture>[] = [];
  const result = { chats: [chat], meta: { totalCount: -1 } };
  using server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch(request) {
      requests.push(capture(request));
      return Response.json(result);
    },
  });
  const apiConfig = { ...config, apiUrl: `${server.url.origin}/proxy/v1/meta` };
  expect(await listChats({ config: apiConfig })).toEqual(result);
  expect(requests[0]?.url).toBe(`${server.url.origin}/proxy/v1/chats`);

  const query = {
    scope: "All",
    query: "latency + spikes & errors",
    startTime: "2026-12-01T10:00:00+05:30",
    endTime: "2026-12-02T10:00:00+05:30",
    alertId: "alert-1",
    monitorId: "9223372036854775807",
    serviceName: "checkout/prod",
    limit: "0",
    offset: "0",
  } as const;
  expect(await listChats({ config: apiConfig, ...query })).toEqual(result);
  const request = requests[1]!;
  const url = new URL(request.url);
  expect(request.method).toBe("GET");
  expect(request.headers.get("authorization")).toBe(
    "Bearer test-customer test-token",
  );
  expect(request.headers.get("user-agent")).toStartWith("observe-cli-ts/");
  expect(url.pathname).toBe("/proxy/v1/chats");
  expect(url.search).toContain("%2B05%3A30");
  expect(Object.fromEntries(url.searchParams)).toEqual(query);
});

test("sends expand=true with a chat ID encoded as one path segment", async () => {
  const requests: ReturnType<typeof capture>[] = [];
  using server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch(request) {
      requests.push(capture(request));
      return Response.json(expandedChat);
    },
  });
  const apiConfig = { ...config, apiUrl: server.url.href };
  const result = await getChat({ config: apiConfig, id: "chat/with ?#%+" });
  expect(result).toEqual(expandedChat);
  expect(requests[0]?.method).toBe("GET");
  expect(requests[0]?.url).toBe(
    `${server.url.origin}/v1/chats/chat%2Fwith%20%3F%23%25%2B?expand=true`,
  );
  const error = await getChat({ config: apiConfig, id: ".." }).catch(
    (error: unknown) => error,
  );
  expect(error).toMatchObject({ message: "Invalid chat ID" });
  expect(requests).toHaveLength(1);
});

test("makes HTTP failures available to the standard API error formatter", async () => {
  using server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch() {
      return Response.json({ type: "feature_not_enabled" }, { status: 403 });
    },
  });
  const error = await listChats({
    config: { ...config, apiUrl: server.url.href },
    scope: "All",
  }).catch((error: unknown) => error);
  expect(error).toBeInstanceOf(ResponseError);
  expect(await formatApiError(error)).toBe(FEATURE_NOT_ENABLED_MESSAGE);
});

test("chat requests record no id, search text or filter value", async () => {
  using server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch: () => Response.json({ chats: [], meta: { totalCount: 0 } }),
  });
  const exporter = new InMemorySpanExporter();
  trace.setGlobalTracerProvider(
    new BasicTracerProvider({
      spanProcessors: [new SimpleSpanProcessor(exporter)],
    }),
  );
  try {
    // A malformed API URL must not change what is recorded.
    for (const apiUrl of [
      server.url.href,
      `${server.url.href}?a=b`,
      "nohost",
    ]) {
      const apiConfig = { ...config, apiUrl };
      await listChats({
        config: apiConfig,
        query: "secret",
        serviceName: "secret",
      }).catch(() => undefined);
      await getChat({ config: apiConfig, id: "secret" }).catch(() => undefined);
    }
    const spans = exporter.getFinishedSpans();
    expect(spans.map(({ name }) => name)).toEqual(
      [0, 1, 2].flatMap(() => ["GET /v1/chats", "GET /v1/chats/:id"]),
    );
    for (const { attributes, status, events } of spans) {
      expect(JSON.stringify({ attributes, status, events })).not.toContain(
        "secret",
      );
    }
  } finally {
    trace.disable();
  }
});
