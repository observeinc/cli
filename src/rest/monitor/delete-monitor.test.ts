import { beforeEach, describe, expect, mock, test } from "bun:test";
import type { Config } from "../../lib/config";
import { ResponseError } from "../generated/runtime";
import { deleteMonitor, type DeleteMonitorSdk } from "./delete-monitor";
import { VersionedNotEnabledError } from "./versioned";

const CONFIG: Config = {
  customerId: "test-customer",
  domain: "observeinc.com",
  token: "test-token",
};

let calls: Record<string, unknown>[] = [];
let respond: (params: Record<string, unknown>) => Promise<void>;

const deleteMonitorFn = mock((params: Record<string, unknown>) => {
  calls.push(params);
  return respond(params);
});

const stubSdk: DeleteMonitorSdk = {
  monitorApi: {
    deleteMonitor:
      deleteMonitorFn as unknown as DeleteMonitorSdk["monitorApi"]["deleteMonitor"],
  },
};

const status =
  (code: number, body = "") =>
  () =>
    Promise.reject(new ResponseError(new Response(body, { status: code })));

const gateClosed = status(
  403,
  '{"type":"forbidden","message":"this feature is currently not accessible and will be enabled at a later date"}',
);

describe("deleteMonitor", () => {
  beforeEach(() => {
    calls = [];
    deleteMonitorFn.mockClear();
    respond = () => Promise.resolve();
  });

  test("sends the version header", async () => {
    await deleteMonitor({ config: CONFIG, id: 5, sdk: stubSdk });
    expect(calls).toEqual([{ id: "5", observeApiVersion: "2026-10-06" }]);
  });

  test("a closed gate says the versioned API is not enabled", async () => {
    respond = gateClosed;
    const err = await deleteMonitor({
      config: CONFIG,
      id: 5,
      sdk: stubSdk,
    }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(VersionedNotEnabledError);
    expect(calls).toHaveLength(1);
  });

  test("a permission 403 is surfaced, not mistaken for the gate", async () => {
    respond = status(403, '{"type":"forbidden","message":"cannot edit"}');
    const err = await deleteMonitor({
      config: CONFIG,
      id: 5,
      sdk: stubSdk,
    }).catch((e: unknown) => e);
    expect((err as ResponseError).response.status).toBe(403);
    expect(calls).toHaveLength(1);
  });

  test("a 409 from a composite is reported as it is", async () => {
    respond = status(409);
    const err = await deleteMonitor({
      config: CONFIG,
      id: 5,
      sdk: stubSdk,
    }).catch((e: unknown) => e);
    expect((err as ResponseError).response.status).toBe(409);
    expect(calls).toHaveLength(1);
  });
});
