import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  mock,
  test,
} from "bun:test";
import { resolve } from "node:path";
import type { Config } from "../../lib/config";
import type { MonitorListItem } from "../generated";
import { ResponseError } from "../generated/runtime";
import { VersionedNotEnabledError } from "./versioned";

const repoRoot = resolve(import.meta.dir, "../../..");
const clientModulePath = resolve(repoRoot, "src/rest/client.ts");

const CONFIG: Config = {
  customerId: "test-customer",
  domain: "observeinc.com",
  token: "test-token",
};

/** Request params recorded by the stubbed generated client, in call order. */
let calls: Record<string, unknown>[] = [];

/** Set per-test to drive the stubbed generated client's response. */
let respond: (params: Record<string, unknown>) => Promise<unknown>;

const listMonitorsApiFn = mock((params: Record<string, unknown>) => {
  calls.push(params);
  return respond(params);
});

function responseError(status: number): ResponseError {
  return new ResponseError(new Response("", { status }));
}

/** Await an expected rejection and hand back the thrown value. */
async function captureError(promise: Promise<unknown>): Promise<unknown> {
  try {
    await promise;
  } catch (err) {
    return err;
  }
  throw new Error("expected listMonitors to reject, but it resolved");
}

let listMonitors: (typeof import("./list-monitors"))["listMonitors"];

beforeAll(async () => {
  void mock.module(clientModulePath, () => ({
    ObserveRestSDK: class {
      monitorApi = { listMonitors: listMonitorsApiFn };
    },
  }));

  const mod = await import("./list-monitors.ts");
  listMonitors = mod.listMonitors;
});

afterAll(() => {
  mock.restore();
});

beforeEach(() => {
  calls = [];
  listMonitorsApiFn.mockClear();
});

describe("listMonitors", () => {
  test("unwraps `monitors` from the versioned envelope", async () => {
    const monitor = {
      id: "1",
      name: "Alpha Monitor",
    } as unknown as MonitorListItem;
    respond = () =>
      Promise.resolve({ monitors: [monitor], meta: { total: 1 } });

    const result = await listMonitors({
      config: CONFIG,
      nameSubstring: "alpha",
    });

    expect(result).toEqual([monitor]);
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({
      nameSubstring: "alpha",
      observeApiVersion: "2026-08-04",
    });
  });

  test("returns an empty array when the envelope holds no monitors", async () => {
    respond = () => Promise.resolve({ monitors: [], meta: { total: 0 } });

    expect(await listMonitors({ config: CONFIG })).toEqual([]);
    expect(calls).toHaveLength(1);
  });
});

describe("listMonitors — closed feature gate", () => {
  test("says the versioned API is not enabled", async () => {
    respond = () =>
      Promise.reject(
        new ResponseError(
          new Response(
            '{"type":"forbidden","message":"this feature is currently not accessible and will be enabled at a later date"}',
            { status: 403 },
          ),
        ),
      );

    const err = await captureError(listMonitors({ config: CONFIG }));

    expect(err).toBeInstanceOf(VersionedNotEnabledError);
    expect(calls).toHaveLength(1);
  });

  test("a permission 403 is surfaced as it is", async () => {
    respond = () =>
      Promise.reject(
        new ResponseError(
          new Response('{"type":"forbidden","message":"cannot list"}', {
            status: 403,
          }),
        ),
      );

    const err = await captureError(listMonitors({ config: CONFIG }));

    expect(err).toBeInstanceOf(ResponseError);
    expect(calls).toHaveLength(1);
  });
});

describe("listMonitors — error propagation", () => {
  test("rethrows a non-403 ResponseError", async () => {
    respond = () => Promise.reject(responseError(500));

    const err = await captureError(listMonitors({ config: CONFIG }));

    expect(err).toBeInstanceOf(ResponseError);
    expect((err as ResponseError).response.status).toBe(500);
    expect(calls).toHaveLength(1);
  });

  test("rethrows a 401 ResponseError", async () => {
    respond = () => Promise.reject(responseError(401));

    const err = await captureError(listMonitors({ config: CONFIG }));

    expect(err).toBeInstanceOf(ResponseError);
    expect((err as ResponseError).response.status).toBe(401);
    expect(calls).toHaveLength(1);
  });

  test("rethrows a non-API error", async () => {
    respond = () => Promise.reject(new TypeError("network down"));

    const err = await captureError(listMonitors({ config: CONFIG }));

    expect(err).toBeInstanceOf(TypeError);
    expect((err as TypeError).message).toBe("network down");
    expect(calls).toHaveLength(1);
  });
});
