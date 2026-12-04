import { beforeEach, describe, expect, mock, test } from "bun:test";
import type { Config } from "../../lib/config";
import { ResponseError } from "../generated/runtime";
import { deleteMonitor, type DeleteMonitorSdk } from "./delete-monitor";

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

const status = (code: number) => () =>
  Promise.reject(new ResponseError(new Response("", { status: code })));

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

  test("falls back to the unversioned delete on 403", async () => {
    respond = (params) =>
      params.observeApiVersion ? status(403)() : Promise.resolve();
    await deleteMonitor({ config: CONFIG, id: 5, sdk: stubSdk });
    expect(calls).toEqual([
      { id: "5", observeApiVersion: "2026-10-06" },
      { id: "5" },
    ]);
  });

  test("a 409 from a composite is reported without falling back", async () => {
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
