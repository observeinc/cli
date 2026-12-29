import { beforeEach, describe, expect, mock, test } from "bun:test";
import type { Config } from "../../lib/config";
import { ResponseError } from "../generated/runtime";
import { getMonitor, type GetMonitorSdk } from "./get-monitor";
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

const getMonitorFn = mock((params: Record<string, unknown>) => {
  calls.push(params);
  return respond(params);
});

const stubSdk: GetMonitorSdk = {
  monitorApi: {
    getMonitor:
      getMonitorFn as unknown as GetMonitorSdk["monitorApi"]["getMonitor"],
  },
};

function responseError(status: number, body = ""): ResponseError {
  return new ResponseError(new Response(body, { status }));
}

/** Await an expected rejection and hand back the thrown value. */
async function captureError(promise: Promise<unknown>): Promise<unknown> {
  try {
    await promise;
  } catch (err) {
    return err;
  }
  throw new Error("expected getMonitor to reject, but it resolved");
}

beforeEach(() => {
  calls = [];
  getMonitorFn.mockClear();
});

describe("getMonitor", () => {
  test("returns the MonitorResource and sends the version header", async () => {
    const resource = { id: "42", name: "m", inputQuery: null };
    respond = () => Promise.resolve(resource);

    const result = await getMonitor({ config: CONFIG, id: 42, sdk: stubSdk });

    expect(result).toBe(resource as unknown as typeof result);
    expect(calls).toEqual([{ id: "42", observeApiVersion: "2026-10-06" }]);
  });

  test("returns null on 404", async () => {
    respond = () => Promise.reject(responseError(404));

    expect(
      await getMonitor({ config: CONFIG, id: 9, sdk: stubSdk }),
    ).toBeNull();
  });

  test("rethrows a non-404 ResponseError", async () => {
    respond = () => Promise.reject(responseError(500));

    const err = await captureError(
      getMonitor({ config: CONFIG, id: 9, sdk: stubSdk }),
    );

    expect((err as ResponseError).response.status).toBe(500);
    expect(calls).toHaveLength(1);
  });

  test("a closed gate says the versioned API is not enabled", async () => {
    respond = () =>
      Promise.reject(
        responseError(
          403,
          '{"message":"this feature is currently not accessible and will be enabled at a later date"}',
        ),
      );

    const err = await captureError(
      getMonitor({ config: CONFIG, id: 9, sdk: stubSdk }),
    );

    expect(err).toBeInstanceOf(VersionedNotEnabledError);
    expect(calls).toHaveLength(1);
  });
});
