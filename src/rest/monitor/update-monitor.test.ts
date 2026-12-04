import { beforeEach, describe, expect, mock, test } from "bun:test";
import type { Config } from "../../lib/config";
import { ResponseError } from "../generated/runtime";
import { updateMonitor, type UpdateMonitorSdk } from "./update-monitor";
import { VersionedNotEnabledError } from "./versioned";

const CONFIG: Config = {
  customerId: "test-customer",
  domain: "observeinc.com",
  token: "test-token",
};

/** Request params recorded by the stubbed generated client, in call order. */
let calls: Record<string, unknown>[] = [];

/** Set per-test to drive the stubbed generated client's response. */
let respond: (params: Record<string, unknown>) => Promise<unknown>;

const updateMonitorFn = mock((params: Record<string, unknown>) => {
  calls.push(params);
  return respond(params);
});

const stubSdk: UpdateMonitorSdk = {
  monitorApi: {
    updateMonitor:
      updateMonitorFn as unknown as UpdateMonitorSdk["monitorApi"]["updateMonitor"],
  },
};

const forbidden = () =>
  Promise.reject(new ResponseError(new Response("", { status: 403 })));

describe("updateMonitor", () => {
  beforeEach(() => {
    calls = [];
    updateMonitorFn.mockClear();
    respond = () => Promise.resolve();
  });

  test("sends the id as a string and does not leak config or sdk", async () => {
    await updateMonitor({ config: CONFIG, id: 42, sdk: stubSdk, name: "n" });
    expect(calls[0]!.id).toBe("42");
    const body = calls[0]!.monitorUpdateRequest as Record<string, unknown>;
    expect(body).toEqual({ name: "n" });
  });

  test("a versioned patch is sent with the version header", async () => {
    await updateMonitor({
      config: CONFIG,
      id: 42,
      sdk: stubSdk,
      lookbackSeconds: 600,
    });
    expect(calls).toHaveLength(1);
    expect(calls[0]!.observeApiVersion).toBe("2026-10-06");
  });

  test("a legacy patch is sent without a version header and is not probed", async () => {
    await updateMonitor({
      config: CONFIG,
      id: 42,
      sdk: stubSdk,
      definition: { rules: [] },
    });
    expect(calls).toHaveLength(1);
    expect(calls[0]!.observeApiVersion).toBeUndefined();
  });

  test("a shared-key patch falls back to the legacy request on 403", async () => {
    respond = (params) =>
      params.observeApiVersion ? forbidden() : Promise.resolve();
    await updateMonitor({
      config: CONFIG,
      id: 42,
      sdk: stubSdk,
      disabled: true,
    });
    expect(calls.map((c) => c.observeApiVersion)).toEqual([
      "2026-10-06",
      undefined,
    ]);
    expect(calls[1]!.monitorUpdateRequest).toEqual({ disabled: true });
  });

  test("a versioned-only patch is not retried on 403", async () => {
    respond = forbidden;
    const err = await updateMonitor({
      config: CONFIG,
      id: 42,
      sdk: stubSdk,
      scheduling: {},
    }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(VersionedNotEnabledError);
    expect(calls).toHaveLength(1);
  });

  test("rethrows a non-403 error without falling back", async () => {
    respond = () =>
      Promise.reject(new ResponseError(new Response("", { status: 409 })));
    const err = await updateMonitor({
      config: CONFIG,
      id: 42,
      sdk: stubSdk,
      disabled: true,
    }).catch((e: unknown) => e);
    expect((err as ResponseError).response.status).toBe(409);
    expect(calls).toHaveLength(1);
  });

  test("sends a masked value as it is", async () => {
    const inlineActions = { hook: { headers: [{ value: "***REDACTED***" }] } };
    await updateMonitor({
      config: CONFIG,
      id: 42,
      sdk: stubSdk,
      inlineActions,
    });
    expect(calls[0]!.monitorUpdateRequest).toEqual({ inlineActions });
  });
});
