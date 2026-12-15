import { beforeEach, describe, expect, mock, test } from "bun:test";
import type { Config } from "../../lib/config";
import { ResponseError } from "../generated/runtime";
import { createMonitor, type CreateMonitorSdk } from "./create-monitor";
import { VersionedNotEnabledError } from "./versioned";

const CONFIG: Config = {
  customerId: "test-customer",
  domain: "observeinc.com",
  token: "test-token",
};

let calls: Record<string, unknown>[] = [];
let respond: (params: Record<string, unknown>) => Promise<unknown>;

const createMonitorFn = mock((params: Record<string, unknown>) => {
  calls.push(params);
  return respond(params);
});

const stubSdk: CreateMonitorSdk = {
  monitorApi: {
    createMonitor:
      createMonitorFn as unknown as CreateMonitorSdk["monitorApi"]["createMonitor"],
  },
};

describe("createMonitor", () => {
  beforeEach(() => {
    calls = [];
    createMonitorFn.mockClear();
    respond = () => Promise.resolve({ id: "7" });
  });

  test("a versioned body is sent whole with the version header", async () => {
    const monitor = { name: "m", ruleKind: "Count", lookbackSeconds: 60 };
    const created = await createMonitor({
      config: CONFIG,
      monitor,
      sdk: stubSdk,
    });
    expect(created.id).toBe("7");
    expect(calls).toEqual([
      { monitorCreateRequest: monitor, observeApiVersion: "2026-10-06" },
    ]);
  });

  test("a legacy body is sent without a version header", async () => {
    const monitor = { name: "m", ruleKind: "Count", definition: {} };
    await createMonitor({ config: CONFIG, monitor, sdk: stubSdk });
    expect(calls).toEqual([{ monitorCreateRequest: monitor }]);
  });

  test("a 403 on a versioned body says the versioned API is not enabled", async () => {
    respond = () =>
      Promise.reject(
        new ResponseError(
          new Response(
            '{"type":"forbidden","message":"this feature is currently not accessible and will be enabled at a later date"}',
            { status: 403 },
          ),
        ),
      );
    const err = await createMonitor({
      config: CONFIG,
      monitor: { name: "m", ruleKind: "Count" },
      sdk: stubSdk,
    }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(VersionedNotEnabledError);
    expect(calls).toHaveLength(1);
  });

  test("rethrows other errors", async () => {
    respond = () =>
      Promise.reject(new ResponseError(new Response("", { status: 422 })));
    const err = await createMonitor({
      config: CONFIG,
      monitor: { name: "m", ruleKind: "Count" },
      sdk: stubSdk,
    }).catch((e: unknown) => e);
    expect((err as ResponseError).response.status).toBe(422);
  });
});
