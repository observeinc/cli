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
          fromDatastreamToken: "ds1Lz7bi9tKOowuoKv7o",
          name: "renamed",
          description: "Upgraded",
        },
        deps,
      );

      expect(createIngestTokenFn.mock.calls[0]![0]).toEqual({
        config,
        ingestTokenCreateRequest: {
          name: "renamed",
          description: "Upgraded",
          fromDatastreamTokenId: "ds1Lz7bi9tKOowuoKv7o",
        },
      });
    });

    test("does not send associateDatastream unless asked to", async () => {
      createUpgrading();
      const { context } = createMockContext();
      await create.call(
        context,
        { fromDatastreamToken: "ds1Lz7bi9tKOowuoKv7o" },
        deps,
      );

      const request =
        createIngestTokenFn.mock.calls[0]![0].ingestTokenCreateRequest;
      expect(request.fromDatastreamTokenId).toBe("ds1Lz7bi9tKOowuoKv7o");
      expect(Object.keys(request)).not.toContain("associateDatastream");
    });

    test("--no-associate-datastream sends associateDatastream false", async () => {
      createIngestTokenFn.mockImplementationOnce(() =>
        Promise.resolve({
          ...upgrading,
          routingMode: IngestTokenRoutingMode.Routed,
        }),
      );
      const { context } = createMockContext();
      await create.call(
        context,
        {
          fromDatastreamToken: "ds1XPZ2TvAgaTaL3aDig",
          associateDatastream: false,
        },
        deps,
      );

      expect(
        createIngestTokenFn.mock.calls[0]![0].ingestTokenCreateRequest,
      ).toMatchObject({
        fromDatastreamTokenId: "ds1XPZ2TvAgaTaL3aDig",
        associateDatastream: false,
      });
    });

    test("--associate-datastream sends associateDatastream true", async () => {
      createUpgrading();
      const { context } = createMockContext();
      await create.call(
        context,
        {
          fromDatastreamToken: "ds1XPZ2TvAgaTaL3aDig",
          associateDatastream: true,
        },
        deps,
      );

      expect(
        createIngestTokenFn.mock.calls[0]![0].ingestTokenCreateRequest,
      ).toMatchObject({ associateDatastream: true });
    });

    test("without --wait, prints the token and hints that the upgrade finishes in the background", async () => {
      createUpgrading();
      const { context, stdout, stderr, getExitCode } = createMockContext();
      await create.call(
        context,
        { fromDatastreamToken: "ds1Lz7bi9tKOowuoKv7o" },
        deps,
      );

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
        {
          fromDatastreamToken: "ds1XPZ2TvAgaTaL3aDig",
          associateDatastream: false,
        },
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
  });

  describe("--wait", () => {
    test("does not poll when the upgrade is already Routed", async () => {
      createIngestTokenFn.mockImplementationOnce(() =>
        Promise.resolve({
          ...upgrading,
          routingMode: IngestTokenRoutingMode.Routed,
        }),
      );
      const { context, stdout, stderr, getExitCode } = createMockContext();
      await create.call(
        context,
        {
          fromDatastreamToken: "ds1XPZ2TvAgaTaL3aDig",
          associateDatastream: false,
          wait: true,
        },
        deps,
      );

      expect(getIngestTokenFn).not.toHaveBeenCalled();
      expect(sleepFn).not.toHaveBeenCalled();
      expect(JSON.parse(stdout.join("")).routingMode).toBe("Routed");
      expect(stderr).toEqual([]);
      expect(getExitCode()).toBeUndefined();
    });

    test("polls every 60s through transient errors until the token is Routed", async () => {
      createUpgrading();
      getIngestTokenFn
        .mockImplementationOnce(() => Promise.resolve(stillUpgrading))
        .mockImplementationOnce(() => Promise.reject(apiError(404)))
        .mockImplementationOnce(() => Promise.reject(apiError(503)))
        .mockImplementationOnce(() => Promise.resolve(routed));
      const { context, stdout, stderr, getExitCode } = createMockContext();
      await create.call(
        context,
        { fromDatastreamToken: "ds1Lz7bi9tKOowuoKv7o", wait: true },
        deps,
      );

      expect(getIngestTokenFn).toHaveBeenCalledTimes(4);
      expect(getIngestTokenFn.mock.calls[0]![0]).toEqual({
        config,
        id: upgrading.id,
      });
      expect(sleepFn.mock.calls.map(([ms]) => ms)).toEqual([
        pollIntervalMs,
        pollIntervalMs,
        pollIntervalMs,
        pollIntervalMs,
      ]);
      expect(stdout).toHaveLength(1);
      expect(JSON.parse(stdout.join(""))).toEqual(routed);
      const progress = stderr.join("");
      expect(progress).toContain("LegacyDirect");
      expect(progress).toContain("404");
      expect(progress).toContain("503");
      expect(progress).toContain("60s");
      expect(getExitCode()).toBeUndefined();
    });

    test.each([429, 500, 502])(
      "keeps polling after HTTP %i",
      async (status) => {
        createUpgrading();
        getIngestTokenFn
          .mockImplementationOnce(() => Promise.reject(apiError(status)))
          .mockImplementationOnce(() => Promise.resolve(routed));
        const { context, stdout, getExitCode } = createMockContext();
        await create.call(
          context,
          { fromDatastreamToken: "ds1Lz7bi9tKOowuoKv7o", wait: true },
          deps,
        );

        expect(getIngestTokenFn).toHaveBeenCalledTimes(2);
        expect(JSON.parse(stdout.join(""))).toEqual(routed);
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
      await create.call(
        context,
        { fromDatastreamToken: "ds1Lz7bi9tKOowuoKv7o", wait: true },
        deps,
      );

      expect(getIngestTokenFn).toHaveBeenCalledTimes(2);
      expect(stderr.join("")).toContain("fetch failed");
      expect(JSON.parse(stdout.join(""))).toEqual(routed);
      expect(getExitCode()).toBeUndefined();
    });

    test("fails immediately on an error that is not a network or HTTP error", async () => {
      createUpgrading();
      getIngestTokenFn.mockImplementationOnce(() =>
        Promise.reject(new TypeError("cannot read properties of undefined")),
      );
      const { context, stdout, stderr, getExitCode } = createMockContext();
      await create.call(
        context,
        { fromDatastreamToken: "ds1Lz7bi9tKOowuoKv7o", wait: true },
        deps,
      );

      expect(getExitCode()).toBe(1);
      expect(getIngestTokenFn).toHaveBeenCalledTimes(1);
      expect(sleepFn).toHaveBeenCalledTimes(1);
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
        await create.call(
          context,
          { fromDatastreamToken: "ds1Lz7bi9tKOowuoKv7o", wait: true },
          deps,
        );

        expect(getExitCode()).toBe(1);
        expect(getIngestTokenFn).toHaveBeenCalledTimes(1);
        expect(stderr.join("")).toContain(`Error: HTTP ${status}`);
        expect(stderr.join("")).toContain("not allowed");
        expect(stdout).toEqual([]);
      },
    );

    test("times out after 20 minutes with a message to send the request again", async () => {
      createUpgrading();
      getIngestTokenFn.mockImplementation(() =>
        Promise.resolve(stillUpgrading),
      );
      const { context, stdout, stderr, getExitCode } = createMockContext();
      await create.call(
        context,
        { fromDatastreamToken: "ds1Lz7bi9tKOowuoKv7o", wait: true },
        deps,
      );

      expect(getExitCode()).toBe(1);
      expect(stdout).toEqual([]);
      expect(clock).toBe(upgradeTimeoutMs);
      expect(getIngestTokenFn).toHaveBeenCalledTimes(20);
      const errorText = stderr.join("");
      expect(errorText).toContain("did not finish after 20 minutes");
      expect(errorText).toContain("Run the same command again");
      const checks = stderr.filter((line) => line.includes("Routing mode is"));
      expect(checks).toHaveLength(20);
      for (const line of checks.slice(0, -1)) {
        expect(line).toContain("Next check in 60s.");
      }
      expect(checks.at(-1)).not.toContain("Next check");
    });

    test("shortens the last sleep to land on the deadline and announces that wait", async () => {
      createUpgrading();
      getIngestTokenFn.mockImplementation(() => {
        clock += 25_400;
        return Promise.resolve(stillUpgrading);
      });
      const wakeTimes: number[] = [];
      const { context, stderr, getExitCode } = createMockContext();
      await create.call(
        context,
        { fromDatastreamToken: "ds1Lz7bi9tKOowuoKv7o", wait: true },
        {
          ...deps,
          sleep: (ms) => {
            clock += ms;
            wakeTimes.push(clock);
            return Promise.resolve();
          },
        },
      );

      expect(getExitCode()).toBe(1);
      expect(wakeTimes.at(-1)).toBe(upgradeTimeoutMs);
      const checks = stderr.filter((line) => line.includes("Routing mode is"));
      expect(checks.at(-2)).toContain("Next check in 5s.");
      expect(checks.at(-1)).not.toContain("Next check");
    });
  });
});
