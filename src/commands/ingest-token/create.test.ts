import { beforeEach, describe, expect, mock, test } from "bun:test";
import { createMockContext } from "../../test-helpers";
import type { Config } from "../../lib/config";
import {
  IngestTokenRoutingMode,
  type IngestTokenCreateResponse,
  type IngestTokenResource,
} from "../../rest/generated";
import { FetchError, ResponseError } from "../../rest/generated/runtime";
import type { CreateIngestTokenDeps } from "./create";
import { create } from "./create";

const config: Config = {
  customerId: "test-customer",
  token: "test-token",
  domain: "observeinc.com",
};

const token: IngestTokenCreateResponse = {
  id: "ds1-token-789",
  name: "k8s-ingest",
  description: "",
  disabled: false,
  secret: "ds1-token-789:secret-abc-xyz",
  createdBy: { id: "user-1" },
  createdAt: "2026-01-01T00:00:00Z",
  updatedBy: { id: "user-1" },
  updatedAt: "2026-01-01T00:00:00Z",
};

const upgrading: IngestTokenCreateResponse = {
  ...token,
  secret: null,
  routingMode: IngestTokenRoutingMode.LegacyDirect,
};

const routed: IngestTokenResource = {
  id: upgrading.id,
  name: upgrading.name,
  description: upgrading.description,
  disabled: false,
  createdBy: upgrading.createdBy,
  createdAt: upgrading.createdAt,
  updatedBy: upgrading.updatedBy,
  updatedAt: upgrading.updatedAt,
  routingMode: IngestTokenRoutingMode.Routed,
};

const routedOutput = { ...routed, secret: null };

const stillUpgrading: IngestTokenResource = {
  ...routed,
  routingMode: IngestTokenRoutingMode.LegacyDirect,
};

const pollIntervalMs = 60_000;
const upgradeTimeoutMs = 20 * 60_000;

function apiError(status: number, message = "boom") {
  return new ResponseError(
    new Response(JSON.stringify({ message }), { status }),
    "Response returned an error code",
  );
}

let clock = 0;

const loadConfigFn = mock(() => config);
const createIngestTokenFn = mock(
  (
    _params: Parameters<
      NonNullable<CreateIngestTokenDeps["createIngestToken"]>
    >[0],
  ) => Promise.resolve(token),
);
const getIngestTokenFn = mock(
  (
    _params: Parameters<
      NonNullable<CreateIngestTokenDeps["getIngestToken"]>
    >[0],
  ) => Promise.resolve(routed),
);
const sleepFn = mock((ms: number) => {
  clock += ms;
  return Promise.resolve();
});

const deps: CreateIngestTokenDeps = {
  loadConfig: loadConfigFn,
  createIngestToken: createIngestTokenFn,
  getIngestToken: getIngestTokenFn,
  sleep: sleepFn,
  now: () => clock,
};

function createUpgrading() {
  createIngestTokenFn.mockImplementation(() => Promise.resolve(upgrading));
}

describe("ingest-token create", () => {
  beforeEach(() => {
    clock = 0;
    loadConfigFn.mockClear();
    sleepFn.mockClear();
    createIngestTokenFn.mockReset();
    createIngestTokenFn.mockImplementation(() => Promise.resolve(token));
    getIngestTokenFn.mockReset();
    getIngestTokenFn.mockImplementation(() => Promise.resolve(routed));
  });

  test("creates a token through the REST backend", async () => {
    const { context, stdout } = createMockContext();
    await create.call(
      context,
      { name: "k8s-ingest", description: "Kubernetes ingest" },
      deps,
    );

    expect(createIngestTokenFn).toHaveBeenCalledTimes(1);
    expect(createIngestTokenFn.mock.calls[0]![0]).toEqual({
      config,
      ingestTokenCreateRequest: {
        name: "k8s-ingest",
        description: "Kubernetes ingest",
      },
    });
    expect(JSON.parse(stdout.join(""))).toEqual(token);
  });

  test("a plain create sends no upgrade properties and prints no hint", async () => {
    const { context, stderr } = createMockContext();
    await create.call(context, { name: "k8s-ingest" }, deps);

    const request =
      createIngestTokenFn.mock.calls[0]![0].ingestTokenCreateRequest;
    expect(Object.keys(request)).not.toContain("fromDatastreamTokenId");
    expect(Object.keys(request)).not.toContain("associateDatastream");
    expect(stderr).toEqual([]);
    expect(getIngestTokenFn).not.toHaveBeenCalled();
  });

  test("allows the API to generate a name", async () => {
    const { context } = createMockContext();
    await create.call(context, {}, deps);

    expect(
      createIngestTokenFn.mock.calls[0]![0].ingestTokenCreateRequest.name,
    ).toBeUndefined();
  });

  test("exits with code 1 on API error", async () => {
    createIngestTokenFn.mockImplementationOnce(() =>
      Promise.reject(new Error("Server error")),
    );
    const { context, stderr, getExitCode } = createMockContext();
    await create.call(context, { name: "fail" }, deps);

    expect(getExitCode()).toBe(1);
    expect(stderr.join("")).toContain("Server error");
  });

  describe("--from-datastream-token", () => {
    test("upgrades the datastream token and keeps the given name and description", async () => {
      createUpgrading();
      const { context } = createMockContext();
      await create.call(
        context,
        {
          fromDatastreamToken: "ds1token123",
          name: "renamed",
          description: "Upgraded",
        },
        deps,
      );

      const request =
        createIngestTokenFn.mock.calls[0]![0].ingestTokenCreateRequest;
      expect(request).toEqual({
        name: "renamed",
        description: "Upgraded",
        fromDatastreamTokenId: "ds1token123",
      });
      expect(Object.keys(request)).not.toContain("associateDatastream");
    });

    test.each([true, false])(
      "sends associateDatastream %p when asked to",
      async (associateDatastream) => {
        createUpgrading();
        const { context } = createMockContext();
        await create.call(
          context,
          { fromDatastreamToken: "ds1exampletoken", associateDatastream },
          deps,
        );

        expect(
          createIngestTokenFn.mock.calls[0]![0].ingestTokenCreateRequest,
        ).toMatchObject({
          fromDatastreamTokenId: "ds1exampletoken",
          associateDatastream,
        });
      },
    );

    test("without --wait, prints the token and hints that the upgrade finishes in the background", async () => {
      createUpgrading();
      const { context, stdout, stderr, getExitCode } = createMockContext();
      await create.call(context, { fromDatastreamToken: "ds1token123" }, deps);

      expect(JSON.parse(stdout.join(""))).toEqual(upgrading);
      expect(stderr.join("")).toContain("15 minutes");
      expect(stderr.join("")).toContain(`ingest-token view ${upgrading.id}`);
      expect(stderr.join("")).toContain("--wait");
      expect(getIngestTokenFn).not.toHaveBeenCalled();
      expect(sleepFn).not.toHaveBeenCalled();
      expect(getExitCode()).toBeUndefined();
    });

    test("without --wait, a Routed token prints no hint", async () => {
      const done = { ...upgrading, routingMode: IngestTokenRoutingMode.Routed };
      createIngestTokenFn.mockImplementationOnce(() => Promise.resolve(done));
      const { context, stdout, stderr } = createMockContext();
      await create.call(
        context,
        { fromDatastreamToken: "ds1token123", associateDatastream: false },
        deps,
      );

      expect(JSON.parse(stdout.join(""))).toEqual(done);
      expect(stderr).toEqual([]);
    });
  });

  describe("flag misuse", () => {
    test.each([
      ["--associate-datastream", { associateDatastream: true }],
      ["--no-associate-datastream", { associateDatastream: false }],
      ["--wait", { wait: true }],
    ])(
      "%s without --from-datastream-token fails without an API call",
      async (_label, flags) => {
        const { context, stdout, stderr, getExitCode } = createMockContext();
        await create.call(context, flags, deps);

        expect(getExitCode()).toBe(1);
        expect(stderr.join("")).toContain("--from-datastream-token");
        expect(stdout).toEqual([]);
        expect(loadConfigFn).not.toHaveBeenCalled();
        expect(createIngestTokenFn).not.toHaveBeenCalled();
        expect(getIngestTokenFn).not.toHaveBeenCalled();
      },
    );

    test.each(["", "   "])(
      "an empty --from-datastream-token %p fails without an API call",
      async (fromDatastreamToken) => {
        const { context, stdout, stderr, getExitCode } = createMockContext();
        await create.call(context, { fromDatastreamToken }, deps);

        expect(getExitCode()).toBe(1);
        expect(stderr.join("")).toContain("requires a non-empty token ID");
        expect(stdout).toEqual([]);
        expect(loadConfigFn).not.toHaveBeenCalled();
        expect(createIngestTokenFn).not.toHaveBeenCalled();
      },
    );
  });

  describe("--wait", () => {
    const waitFlags = { fromDatastreamToken: "ds1token123", wait: true };

    test("does not poll when the response is already Routed", async () => {
      createIngestTokenFn.mockImplementationOnce(() =>
        Promise.resolve({
          ...upgrading,
          routingMode: IngestTokenRoutingMode.Routed,
        }),
      );
      const { context, stdout, stderr, getExitCode } = createMockContext();
      await create.call(context, waitFlags, deps);

      expect(getIngestTokenFn).not.toHaveBeenCalled();
      expect(sleepFn).not.toHaveBeenCalled();
      expect(JSON.parse(stdout.join("")).routingMode).toBe(
        IngestTokenRoutingMode.Routed,
      );
      expect(stderr).toEqual([]);
      expect(getExitCode()).toBeUndefined();
    });

    test.each([
      ["omitted", undefined, "missing"],
      ["unknown", "Mystery" as unknown as IngestTokenRoutingMode, "Mystery"],
    ])(
      "fails without polling when the response has an %s routing mode",
      async (_label, routingMode, shown) => {
        createIngestTokenFn.mockImplementationOnce(() =>
          Promise.resolve({ ...upgrading, routingMode }),
        );
        const { context, stdout, stderr, getExitCode } = createMockContext();
        await create.call(context, waitFlags, deps);

        expect(getExitCode()).toBe(1);
        expect(stdout).toEqual([]);
        expect(stderr.join("")).toContain("Cannot confirm upgrade completion");
        expect(stderr.join("")).toContain(`"${shown}"`);
        expect(getIngestTokenFn).not.toHaveBeenCalled();
      },
    );

    test("polls every 60s without expanding stats until the token is Routed", async () => {
      createUpgrading();
      getIngestTokenFn
        .mockImplementationOnce(() => Promise.resolve(stillUpgrading))
        .mockImplementationOnce(() => Promise.resolve(routed));
      const { context, stdout, stderr, getExitCode } = createMockContext();
      await create.call(context, waitFlags, deps);

      expect(getIngestTokenFn).toHaveBeenCalledTimes(2);
      expect(getIngestTokenFn.mock.calls[0]![0]).toEqual({
        config,
        id: upgrading.id,
        expand: false,
        signal: expect.any(AbortSignal),
      });
      expect(sleepFn.mock.calls.map(([ms]) => ms)).toEqual([
        pollIntervalMs,
        pollIntervalMs,
      ]);
      expect(stdout).toHaveLength(1);
      expect(JSON.parse(stdout.join(""))).toEqual(routedOutput);
      expect(stderr.join("")).toContain("LegacyDirect");
      expect(getExitCode()).toBeUndefined();
    });

    test.each([
      ["omits", undefined, "missing"],
      [
        "has an unknown",
        "Mystery" as unknown as IngestTokenRoutingMode,
        "Mystery",
      ],
    ])(
      "fails without more polls when a poll response %s routing mode",
      async (_label, routingMode, shown) => {
        createUpgrading();
        getIngestTokenFn.mockImplementationOnce(() =>
          Promise.resolve({ ...routed, routingMode }),
        );
        const { context, stdout, stderr, getExitCode } = createMockContext();
        await create.call(context, waitFlags, deps);

        expect(getExitCode()).toBe(1);
        expect(stdout).toEqual([]);
        expect(stderr.join("")).toContain("Cannot confirm upgrade completion");
        expect(stderr.join("")).toContain(`"${shown}"`);
        expect(getIngestTokenFn).toHaveBeenCalledTimes(1);
      },
    );

    test.each([404, 429, 500, 503])(
      "keeps polling after HTTP %i",
      async (status) => {
        createUpgrading();
        getIngestTokenFn
          .mockImplementationOnce(() => Promise.reject(apiError(status)))
          .mockImplementationOnce(() => Promise.resolve(routed));
        const { context, stdout, stderr, getExitCode } = createMockContext();
        await create.call(context, waitFlags, deps);

        expect(getIngestTokenFn).toHaveBeenCalledTimes(2);
        expect(stderr.join("")).toContain(`HTTP ${status}`);
        expect(JSON.parse(stdout.join(""))).toEqual(routedOutput);
        expect(getExitCode()).toBeUndefined();
      },
    );

    test("keeps polling after a network error", async () => {
      createUpgrading();
      getIngestTokenFn
        .mockImplementationOnce(() =>
          Promise.reject(new FetchError(new TypeError("fetch failed"))),
        )
        .mockImplementationOnce(() => Promise.resolve(routed));
      const { context, stdout, stderr, getExitCode } = createMockContext();
      await create.call(context, waitFlags, deps);

      expect(getIngestTokenFn).toHaveBeenCalledTimes(2);
      expect(stderr.join("")).toContain("fetch failed");
      expect(JSON.parse(stdout.join(""))).toEqual(routedOutput);
      expect(getExitCode()).toBeUndefined();
    });

    test("keeps polling after a truncated response body", async () => {
      createUpgrading();
      getIngestTokenFn
        .mockImplementationOnce(() =>
          Promise.reject(new SyntaxError("Unexpected end of JSON input")),
        )
        .mockImplementationOnce(() => Promise.resolve(routed));
      const { context, stdout, stderr, getExitCode } = createMockContext();
      await create.call(context, waitFlags, deps);

      expect(getIngestTokenFn).toHaveBeenCalledTimes(2);
      expect(stderr.join("")).toContain("Unexpected end of JSON input");
      expect(JSON.parse(stdout.join(""))).toEqual(routedOutput);
      expect(getExitCode()).toBeUndefined();
    });

    test.each([
      [
        "a Bun socket reset",
        () =>
          Object.assign(new TypeError("ECONNRESET: socket closed"), {
            code: "ECONNRESET",
          }),
        "ECONNRESET: socket closed",
      ],
      [
        "a terminated response body",
        () => new TypeError("terminated"),
        "terminated",
      ],
      [
        "a TypeError with a coded socket cause",
        () =>
          new TypeError("body read failed", {
            cause: Object.assign(new Error("socket closed"), {
              code: "UND_ERR_SOCKET",
            }),
          }),
        "body read failed",
      ],
      [
        "a plain Error with a network code",
        () => Object.assign(new Error("socket reset"), { code: "ECONNRESET" }),
        "socket reset",
      ],
      [
        "a plain Error with a coded socket cause",
        () =>
          new Error("body read failed", {
            cause: Object.assign(new Error("socket closed"), {
              code: "UND_ERR_SOCKET",
            }),
          }),
        "body read failed",
      ],
      [
        "a poll request timeout",
        () => new DOMException("The operation timed out.", "TimeoutError"),
        "The operation timed out.",
      ],
      [
        "an aborted poll request",
        () => new DOMException("Aborted", "AbortError"),
        "Aborted",
      ],
    ])("keeps polling after %s", async (_name, makeError, expectedStderr) => {
      createUpgrading();
      getIngestTokenFn
        .mockImplementationOnce(() => Promise.reject(makeError()))
        .mockImplementationOnce(() => Promise.resolve(routed));
      const { context, stdout, stderr, getExitCode } = createMockContext();
      await create.call(context, waitFlags, deps);

      expect(getIngestTokenFn).toHaveBeenCalledTimes(2);
      expect(stderr.join("")).toContain(expectedStderr);
      expect(JSON.parse(stdout.join(""))).toEqual(routedOutput);
      expect(getExitCode()).toBeUndefined();
    });

    test("aborts a stalled poll after 30 seconds and retries", async () => {
      createUpgrading();
      const realSetTimeout = globalThis.setTimeout;
      const realClearTimeout = globalThis.clearTimeout;
      const timers: { handle: unknown; callback: () => void; delay: number }[] =
        [];
      const cleared: unknown[] = [];
      globalThis.setTimeout = ((callback: () => void, delay: number) => {
        const handle = { id: timers.length };
        timers.push({ handle, callback, delay });
        return handle;
      }) as unknown as typeof setTimeout;
      globalThis.clearTimeout = (handle: unknown) => {
        cleared.push(handle);
      };

      try {
        getIngestTokenFn
          .mockImplementationOnce(
            ({ signal }) =>
              new Promise((_resolve, reject) => {
                const timer = timers[0];
                if (!signal || !timer) {
                  reject(new Error("expected poll abort signal and timer"));
                  return;
                }
                expect(timer.delay).toBe(30_000);
                signal.addEventListener("abort", () =>
                  reject(signal.reason as Error),
                );
                queueMicrotask(() => {
                  timer.callback();
                  if (!signal.aborted) {
                    reject(new Error("poll timeout callback did not abort"));
                  }
                });
              }),
          )
          .mockImplementationOnce(() => Promise.resolve(routed));
        const { context, stdout, stderr, getExitCode } = createMockContext();
        await create.call(context, waitFlags, deps);

        expect(getIngestTokenFn).toHaveBeenCalledTimes(2);
        expect(stderr.join("")).toContain("The operation timed out.");
        expect(JSON.parse(stdout.join(""))).toEqual(routedOutput);
        expect(getExitCode()).toBeUndefined();
        expect(timers).toHaveLength(2);
        expect(cleared).toEqual(timers.map((timer) => timer.handle));
      } finally {
        globalThis.setTimeout = realSetTimeout;
        globalThis.clearTimeout = realClearTimeout;
      }
    });

    test("fails immediately on a TypeError with a non-network code", async () => {
      createUpgrading();
      getIngestTokenFn.mockImplementationOnce(() =>
        Promise.reject(
          Object.assign(new TypeError("bad arg"), {
            code: "ERR_INVALID_ARG_TYPE",
          }),
        ),
      );
      const { context, stdout, stderr, getExitCode } = createMockContext();
      await create.call(context, waitFlags, deps);

      expect(getExitCode()).toBe(1);
      expect(getIngestTokenFn).toHaveBeenCalledTimes(1);
      expect(stderr.join("")).toContain("Error: bad arg");
      expect(stdout).toEqual([]);
    });

    test("fails immediately on a plain Error without a network code", async () => {
      createUpgrading();
      getIngestTokenFn.mockImplementationOnce(() =>
        Promise.reject(new Error("unexpected bug")),
      );
      const { context, stdout, stderr, getExitCode } = createMockContext();
      await create.call(context, waitFlags, deps);

      expect(getExitCode()).toBe(1);
      expect(getIngestTokenFn).toHaveBeenCalledTimes(1);
      expect(stderr.join("")).toContain("Error: unexpected bug");
      expect(stdout).toEqual([]);
    });

    test("fails immediately on an error that is not a network or HTTP error", async () => {
      createUpgrading();
      getIngestTokenFn.mockImplementationOnce(() =>
        Promise.reject(new TypeError("cannot read properties of undefined")),
      );
      const { context, stdout, stderr, getExitCode } = createMockContext();
      await create.call(context, waitFlags, deps);

      expect(getExitCode()).toBe(1);
      expect(getIngestTokenFn).toHaveBeenCalledTimes(1);
      expect(stderr.join("")).toContain(
        "Error: cannot read properties of undefined",
      );
      expect(stdout).toEqual([]);
    });

    test.each([400, 401, 403])(
      "fails immediately on HTTP %i while polling",
      async (status) => {
        createUpgrading();
        getIngestTokenFn.mockImplementationOnce(() =>
          Promise.reject(apiError(status, "not allowed")),
        );
        const { context, stdout, stderr, getExitCode } = createMockContext();
        await create.call(context, waitFlags, deps);

        expect(getExitCode()).toBe(1);
        expect(getIngestTokenFn).toHaveBeenCalledTimes(1);
        expect(stderr.join("")).toContain(`Error: HTTP ${status}`);
        expect(stderr.join("")).toContain("not allowed");
        expect(stdout).toEqual([]);
      },
    );

    test("times out after 20 minutes with a message to run the command again", async () => {
      createUpgrading();
      getIngestTokenFn.mockImplementation(() =>
        Promise.resolve(stillUpgrading),
      );
      const { context, stdout, stderr, getExitCode } = createMockContext();
      await create.call(context, waitFlags, deps);

      expect(getExitCode()).toBe(1);
      expect(stdout).toEqual([]);
      expect(clock).toBe(upgradeTimeoutMs);
      expect(getIngestTokenFn).toHaveBeenCalledTimes(20);
      const errorText = stderr.join("");
      expect(errorText).toContain("did not finish after 20 minutes");
      expect(errorText).toContain("Run the same command again");
    });

    test("caps the final sleep so the last poll lands on the deadline", async () => {
      createUpgrading();
      const wakeTimes: number[] = [];
      getIngestTokenFn.mockImplementation(() => {
        wakeTimes.push(clock);
        clock += 25_000;
        return Promise.resolve(stillUpgrading);
      });
      const { context, getExitCode } = createMockContext();
      await create.call(context, waitFlags, deps);

      const lastSleep = sleepFn.mock.calls.at(-1)![0];
      expect(getExitCode()).toBe(1);
      expect(getIngestTokenFn).toHaveBeenCalledTimes(15);
      expect(lastSleep).toBe(10_000);
      expect(lastSleep).toBeLessThan(pollIntervalMs);
      expect(wakeTimes.at(-1)).toBe(upgradeTimeoutMs);
    });
  });
});
