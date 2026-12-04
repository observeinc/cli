import { beforeEach, describe, expect, mock, test } from "bun:test";
import type { Config } from "../../lib/config";
import { MonitorHealth } from "../generated";
import {
  MonitorV2ActionType,
  MonitorV2RuleKind,
  type Monitor,
  type MonitorV2ActionRule,
  type MonitorV2Scheduling,
} from "./types";
import { type ApiResponse, ResponseError } from "../generated/runtime";
import {
  getMonitor,
  preserveMonitorGetFields,
  type GetMonitorSdk,
} from "./get-monitor";

const CONFIG: Config = {
  customerId: "test-customer",
  domain: "observeinc.com",
  token: "test-token",
};

function parsedMonitor(overrides: Partial<Monitor> = {}): Monitor {
  return {
    id: "41072994",
    name: "clone-config-parity",
    ruleKind: MonitorV2RuleKind.Threshold,
    definition: {},
    ...overrides,
  };
}

describe("preserveMonitorGetFields", () => {
  test("copies actionRules, health, and effectiveScheduling from the raw GET body", () => {
    const actionRules = [{ actionId: "41075519" }];
    const effectiveScheduling = {
      transform: { freshnessGoal: "60000000000" },
    };
    const parsed = parsedMonitor({ disabled: false });

    const result = preserveMonitorGetFields(parsed, {
      id: "41072994",
      name: "clone-config-parity",
      disabled: false,
      ruleKind: "Threshold",
      definition: {},
      actionRules,
      health: MonitorHealth.Running,
      effectiveScheduling,
    });

    expect(result.actionRules).toEqual(actionRules);
    expect(result.health).toBe(MonitorHealth.Running);
    expect(result.effectiveScheduling).toEqual(effectiveScheduling);
  });

  test("does not invent keys the API omitted", () => {
    const result = preserveMonitorGetFields(parsedMonitor(), {
      id: "42",
      name: "Test Monitor",
      ruleKind: "Count",
      definition: {},
    });

    expect(result).not.toHaveProperty("actionRules");
    expect(result).not.toHaveProperty("health");
    expect(result).not.toHaveProperty("effectiveScheduling");
  });
});

/** Request params recorded by the stubbed generated client, in call order. */
let calls: Record<string, unknown>[] = [];

/** Set per-test to drive the stubbed generated client's response. */
let respond: (params: Record<string, unknown>) => Promise<ApiResponse<Monitor>>;

const getMonitorRawFn = mock((params: Record<string, unknown>) => {
  calls.push(params);
  return respond(params);
});

/** Versioned request: answers 403 unless a test sets it otherwise. */
let versionedRespond: (
  params: Record<string, unknown>,
) => Promise<unknown> = () =>
  Promise.reject(
    new ResponseError(
      new Response(
        '{"message":"this feature is currently not accessible and will be enabled at a later date"}',
        { status: 403 },
      ),
    ),
  );

const getMonitorFn = mock((params: Record<string, unknown>) => {
  calls.push(params);
  return versionedRespond(params);
});

const stubSdk: GetMonitorSdk = {
  monitorApi: {
    getMonitor:
      getMonitorFn as unknown as GetMonitorSdk["monitorApi"]["getMonitor"],
    getMonitorRaw:
      getMonitorRawFn as unknown as GetMonitorSdk["monitorApi"]["getMonitorRaw"],
  },
};

function jsonApiResponse(status: number, body: unknown): ApiResponse<Monitor> {
  const raw = new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
  return {
    raw,
    value: async () => {
      const json = (await raw.json()) as Record<string, unknown>;
      // Mimic a stale generated FromJSON pick-list that keeps only id, name, disabled, ruleKind, and definition.
      const id = typeof json.id === "string" ? json.id : "";
      const name = typeof json.name === "string" ? json.name : "";
      return parsedMonitor({
        id,
        name,
        disabled: json.disabled as boolean | undefined,
        ruleKind: json.ruleKind as Monitor["ruleKind"],
        definition: json.definition as Monitor["definition"],
      });
    },
  };
}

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
  throw new Error("expected getMonitor to reject, but it resolved");
}

beforeEach(() => {
  calls = [];
  getMonitorRawFn.mockClear();
  getMonitorFn.mockClear();
  versionedRespond = () =>
    Promise.reject(
      new ResponseError(
        new Response(
          '{"message":"this feature is currently not accessible and will be enabled at a later date"}',
          { status: 403 },
        ),
      ),
    );
});

describe("getMonitor — versioned request", () => {
  test("returns the MonitorResource and sends the version header", async () => {
    const resource = { id: "42", name: "m", inputQuery: null };
    versionedRespond = () => Promise.resolve(resource);

    const result = await getMonitor({ config: CONFIG, id: 42, sdk: stubSdk });

    expect(result).toBe(resource as unknown as typeof result);
    expect(calls).toEqual([{ id: "42", observeApiVersion: "2026-10-06" }]);
    expect(getMonitorRawFn).not.toHaveBeenCalled();
  });

  test("falls back to the unversioned request on 403", async () => {
    respond = () =>
      Promise.resolve(
        jsonApiResponse(200, { id: "42", name: "m", ruleKind: "Count" }),
      );

    const result = await getMonitor({ config: CONFIG, id: 42, sdk: stubSdk });

    expect(calls).toEqual([
      { id: "42", observeApiVersion: "2026-10-06" },
      { id: "42" },
    ]);
    expect(result?.id).toBe("42");
  });

  test("returns null on a versioned 404 without falling back", async () => {
    versionedRespond = () => Promise.reject(responseError(404));

    expect(
      await getMonitor({ config: CONFIG, id: 9, sdk: stubSdk }),
    ).toBeNull();
    expect(getMonitorRawFn).not.toHaveBeenCalled();
  });

  test("rethrows a versioned 500 without falling back", async () => {
    versionedRespond = () => Promise.reject(responseError(500));

    const err = await captureError(
      getMonitor({ config: CONFIG, id: 9, sdk: stubSdk }),
    );

    expect((err as ResponseError).response.status).toBe(500);
    expect(getMonitorRawFn).not.toHaveBeenCalled();
  });

  test("a 403 on the fallback is reported", async () => {
    respond = () =>
      Promise.reject(
        new ResponseError(
          new Response(
            '{"message":"this feature is currently not accessible and will be enabled at a later date"}',
            {
              status: 403,
            },
          ),
        ),
      );

    const err = await captureError(
      getMonitor({ config: CONFIG, id: 9, sdk: stubSdk }),
    );

    expect((err as ResponseError).response.status).toBe(403);
    expect(calls).toHaveLength(2);
  });
});

describe("getMonitor — field preservation", () => {
  test("restores actionRules, health, and effectiveScheduling dropped by FromJSON", async () => {
    const actionRules: MonitorV2ActionRule[] = [
      {
        actionId: "41075519",
        definition: { type: MonitorV2ActionType.Slack },
      },
    ];
    const effectiveScheduling: MonitorV2Scheduling = {
      scheduled: { cronConfig: "0 * * * *", timezone: "UTC" },
    };
    const payload = {
      id: "41072994",
      name: "clone-config-parity",
      disabled: false,
      monitorVersion: "1788321475483179000",
      ruleKind: "Threshold",
      definition: { rules: [] },
      actionRules,
      health: MonitorHealth.Running,
      effectiveScheduling,
    };
    respond = () => Promise.resolve(jsonApiResponse(200, payload));

    const result = await getMonitor({
      config: CONFIG,
      id: 41072994,
      sdk: stubSdk,
    });

    expect(calls.at(-1)).toEqual({ id: "41072994" });
    expect(result).not.toBeNull();
    const legacy = result as Monitor;
    expect(legacy.actionRules).toEqual(actionRules);
    expect(legacy.health).toBe(MonitorHealth.Running);
    expect(legacy.effectiveScheduling).toEqual(effectiveScheduling);
    expect(result!.id).toBe("41072994");
  });

  test("returns null on 404", async () => {
    respond = () => Promise.reject(responseError(404));

    expect(
      await getMonitor({ config: CONFIG, id: 99999, sdk: stubSdk }),
    ).toBeNull();
  });

  test("rethrows a non-404 ResponseError", async () => {
    respond = () => Promise.reject(responseError(500));

    const err = await captureError(
      getMonitor({ config: CONFIG, id: 42, sdk: stubSdk }),
    );

    expect(err).toBeInstanceOf(ResponseError);
    expect((err as ResponseError).response.status).toBe(500);
  });
});
