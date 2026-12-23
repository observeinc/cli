import { beforeEach, describe, expect, mock, test } from "bun:test";
import { createMockContext, suppressAnsiColor } from "../../../test-helpers";
import type { Config } from "../../../lib/config";
import { ResponseError } from "../../../rest/generated/runtime";
import {
  MonitorActionDependentType,
  MonitorActionType,
  type MonitorActionResource,
} from "../../../rest/generated";
import { FEATURE_NOT_ENABLED_MESSAGE } from "../../../lib/format-error";
import { list } from "./list";
import { view } from "./view";
import { create } from "./create";
import { update } from "./update";
import { remove } from "./delete";
import { dependents } from "./dependents";

suppressAnsiColor();

const config: Config = {
  customerId: "test-customer",
  token: "test-token",
  domain: "observeinc.com",
};
const loadConfig = () => config;

const user = { id: "1", label: "Pat" };

function action(
  overrides: Partial<MonitorActionResource> = {},
): MonitorActionResource {
  return {
    id: "77",
    name: "oncall",
    description: null,
    type: MonitorActionType.Webhook,
    email: null,
    webhook: {
      url: "https://example.com",
      headers: [{ name: "X-Key", value: "***REDACTED***", redact: true }],
    },
    createdBy: user,
    createdAt: "2026-12-01T00:00:00Z",
    updatedBy: user,
    updatedAt: "2026-12-02T00:00:00Z",
    managedBy: null,
    ...overrides,
  } as unknown as MonitorActionResource;
}

/** The 403 the gate answers while MonitorV2.restActionsApi is off. */
function gateClosed(): ResponseError {
  return new ResponseError(
    new Response(
      JSON.stringify({
        type: "forbidden",
        message:
          "this feature is currently not accessible and will be enabled at a later date",
      }),
      { status: 403, headers: { "Content-Type": "application/json" } },
    ),
  );
}

function status(code: number, body = ""): ResponseError {
  return new ResponseError(new Response(body, { status: code }));
}

describe("monitor action list", () => {
  const listFn = mock(
    (_p: Record<string, unknown>): Promise<unknown> =>
      Promise.resolve({ monitorActions: [action()], meta: { totalCount: 1 } }),
  );
  const deps = {
    loadConfig,
    listMonitorActions: listFn,
  } as unknown as Parameters<typeof list>[1];
  beforeEach(() => listFn.mockClear());

  test("builds the filter from --match and --type and passes paging", async () => {
    const { context, stdout } = createMockContext();
    await list.call(
      context,
      {
        match: "pager",
        type: MonitorActionType.Webhook,
        limit: 50,
        offset: 10,
        sort: "-updatedAt",
      },
      deps,
    );
    expect(listFn.mock.calls[0]![0]).toMatchObject({
      filter: '(name.matches("(?i)pager")) && (type == "Webhook")',
      limit: 50,
      offset: 10,
      orderBy: "-updatedAt",
    });
    expect(stdout.join("")).toContain("oncall");
  });

  test("--json prints the actions as received", async () => {
    const { context, stdout } = createMockContext();
    await list.call(context, { limit: 200, json: true }, deps);
    const parsed = JSON.parse(stdout.join("")) as { id: string }[];
    expect(parsed[0]!.id).toBe("77");
  });

  test("a closed gate prints the not-enabled message and exits 1", async () => {
    listFn.mockImplementationOnce(() => Promise.reject(gateClosed()));
    const { context, stderr, getExitCode } = createMockContext();
    await list.call(context, { limit: 200 }, deps);
    expect(getExitCode()).toBe(1);
    expect(stderr.join("")).toContain(FEATURE_NOT_ENABLED_MESSAGE);
  });

  test("an empty result warns", async () => {
    listFn.mockImplementationOnce(() =>
      Promise.resolve({ monitorActions: [], meta: { totalCount: 0 } }),
    );
    const { context, stdout, getExitCode } = createMockContext();
    await list.call(context, { limit: 200 }, deps);
    expect(getExitCode()).toBeUndefined();
    expect(stdout.join("")).toContain("No monitor actions found");
  });
});

describe("monitor action view", () => {
  const getFn = mock(
    (_p: Record<string, unknown>): Promise<MonitorActionResource> =>
      Promise.resolve(action()),
  );
  const deps = { loadConfig, getMonitorAction: getFn } as Parameters<
    typeof view
  >[2];
  beforeEach(() => getFn.mockClear());

  test("rejects a non-numeric ID without calling the API", async () => {
    const { context, stderr, getExitCode } = createMockContext();
    await view.call(context, {}, "abc", deps);
    expect(getExitCode()).toBe(1);
    expect(stderr.join("")).toContain("Invalid monitor action ID");
    expect(getFn).not.toHaveBeenCalled();
  });

  test("prints a masked header as it came", async () => {
    const { context, stdout } = createMockContext();
    await view.call(context, {}, "77", deps);
    expect(getFn.mock.calls[0]![0]).toMatchObject({ id: "77" });
    expect(stdout.join("")).toContain("***REDACTED***");
  });

  test("a closed gate prints the not-enabled message", async () => {
    getFn.mockImplementationOnce(() => Promise.reject(gateClosed()));
    const { context, stderr, getExitCode } = createMockContext();
    await view.call(context, {}, "77", deps);
    expect(getExitCode()).toBe(1);
    expect(stderr.join("")).toContain(FEATURE_NOT_ENABLED_MESSAGE);
  });
});

describe("monitor action create", () => {
  const createFn = mock(
    (_p: Record<string, unknown>): Promise<MonitorActionResource> =>
      Promise.resolve(action()),
  );
  let file = JSON.stringify({ name: "oncall", type: "Email", email: {} });
  const deps = {
    loadConfig,
    createMonitorAction: createFn,
    readFile: () => file,
  } as Parameters<typeof create>[1];
  beforeEach(() => createFn.mockClear());

  test("sends the file whole and reports the new ID", async () => {
    const { context, stdout } = createMockContext();
    await create.call(context, { file: "a.json" }, deps);
    expect(createFn.mock.calls[0]![0]).toMatchObject({
      body: { name: "oncall", type: "Email", email: {} },
    });
    expect(stdout.join("")).toContain("77");
  });

  test("requires name and type", async () => {
    file = JSON.stringify({ type: "Email" });
    const first = createMockContext();
    await create.call(first.context, { file: "a.json" }, deps);
    expect(first.getExitCode()).toBe(1);
    expect(first.stderr.join("")).toContain('"name"');

    file = JSON.stringify({ name: "x" });
    const second = createMockContext();
    await create.call(second.context, { file: "a.json" }, deps);
    expect(second.stderr.join("")).toContain('"type"');
    expect(createFn).not.toHaveBeenCalled();
  });

  test("rejects a file that is not a JSON object", async () => {
    for (const content of ["null", "[]", '"text"', "7"]) {
      file = content;
      const { context, stderr, getExitCode } = createMockContext();
      await create.call(context, { file: "a.json" }, deps);
      expect(getExitCode()).toBe(1);
      expect(stderr.join("")).toContain("--file must contain a JSON object");
    }
    expect(createFn).not.toHaveBeenCalled();
  });

  test("refuses a masked header and names its path", async () => {
    file = JSON.stringify({
      name: "x",
      type: "Webhook",
      webhook: { headers: [{ name: "K", value: "***REDACTED***" }] },
    });
    const { context, stderr, getExitCode } = createMockContext();
    await create.call(context, { file: "a.json" }, deps);
    expect(getExitCode()).toBe(1);
    expect(stderr.join("")).toContain("webhook.headers[0].value");
    expect(createFn).not.toHaveBeenCalled();
  });

  test("a 409 name clash exits 1", async () => {
    file = JSON.stringify({ name: "oncall", type: "Email" });
    createFn.mockImplementationOnce(() =>
      Promise.reject(status(409, '{"message":"name in use"}')),
    );
    const { context, stderr, getExitCode } = createMockContext();
    await create.call(context, { file: "a.json" }, deps);
    expect(getExitCode()).toBe(1);
    expect(stderr.join("")).toContain("name in use");
  });
});

describe("monitor action update", () => {
  const updateFn = mock(
    (_p: Record<string, unknown>): Promise<MonitorActionResource> =>
      Promise.resolve(action()),
  );
  const patch = {
    id: "77",
    webhook: { headers: [{ name: "X-Key", value: "***REDACTED***" }] },
  };
  const deps = {
    loadConfig,
    updateMonitorAction: updateFn,
    readFile: () => JSON.stringify(patch),
  } as Parameters<typeof update>[2];
  beforeEach(() => updateFn.mockClear());

  test("sends the patch with its masked value untouched", async () => {
    const { context, stdout } = createMockContext();
    await update.call(context, { file: "p.json" }, "77", deps);
    expect(updateFn.mock.calls[0]![0]).toMatchObject({ id: "77", body: patch });
    expect(stdout.join("")).toContain("updated");
  });

  test("rejects a file that is not a JSON object", async () => {
    for (const content of ["null", "[]", '"text"', "7"]) {
      const { context, stderr, getExitCode } = createMockContext();
      await update.call(context, { file: "p.json" }, "77", {
        ...deps,
        readFile: () => content,
      });
      expect(getExitCode()).toBe(1);
      expect(stderr.join("")).toContain("--file must contain a JSON object");
    }
    expect(updateFn).not.toHaveBeenCalled();
  });

  test("--json prints the updated action", async () => {
    const { context, stdout } = createMockContext();
    await update.call(context, { file: "p.json", json: true }, "77", deps);
    expect((JSON.parse(stdout.join("")) as { id: string }).id).toBe("77");
  });

  test("a closed gate prints the not-enabled message", async () => {
    updateFn.mockImplementationOnce(() => Promise.reject(gateClosed()));
    const { context, stderr, getExitCode } = createMockContext();
    await update.call(context, { file: "p.json" }, "77", deps);
    expect(getExitCode()).toBe(1);
    expect(stderr.join("")).toContain(FEATURE_NOT_ENABLED_MESSAGE);
  });
});

describe("monitor action delete", () => {
  const getFn = mock(
    (_p: Record<string, unknown>): Promise<MonitorActionResource> =>
      Promise.resolve(action()),
  );
  const deleteFn = mock(
    (_p: Record<string, unknown>): Promise<void> => Promise.resolve(),
  );
  const deps = {
    loadConfig,
    getMonitorAction: getFn,
    deleteMonitorAction: deleteFn,
  };
  beforeEach(() => {
    getFn.mockClear();
    deleteFn.mockClear();
  });

  test("--yes deletes without looking the action up", async () => {
    const { context, stdout } = createMockContext();
    await remove.call(context, { yes: true }, "77", deps);
    expect(deleteFn.mock.calls[0]![0]).toMatchObject({ id: "77" });
    expect(getFn).not.toHaveBeenCalled();
    expect(stdout.join("")).toContain("deleted");
  });

  test("--force is forwarded", async () => {
    const { context } = createMockContext();
    await remove.call(context, { yes: true, force: true }, "77", deps);
    expect(deleteFn.mock.calls[0]![0]).toMatchObject({ force: true });
  });

  test("without --yes and a declined prompt nothing is deleted", async () => {
    const { context, getExitCode } = createMockContext();
    await remove.call(context, {}, "77", {
      ...deps,
      confirmFn: () => Promise.resolve(false),
    });
    expect(getExitCode()).toBe(1);
    expect(deleteFn).not.toHaveBeenCalled();
  });

  test("without --yes and no terminal asks for --yes", async () => {
    const { context, stderr, getExitCode } = createMockContext();
    await remove.call(context, {}, "77", deps);
    expect(getExitCode()).toBe(1);
    expect(stderr.join("")).toContain("--yes");
    expect(deleteFn).not.toHaveBeenCalled();
  });

  test("a 409 in use points at dependents and --force", async () => {
    deleteFn.mockImplementationOnce(() =>
      Promise.reject(status(409, '{"message":"in use"}')),
    );
    const { context, stderr, getExitCode } = createMockContext();
    await remove.call(context, { yes: true }, "77", deps);
    expect(getExitCode()).toBe(1);
    expect(stderr.join("")).toContain("monitor action dependents 77");
    expect(stderr.join("")).toContain("--force");
  });
});

describe("monitor action dependents", () => {
  const getFn = mock(
    (_p: Record<string, unknown>): Promise<unknown> =>
      Promise.resolve({
        dependents: [
          {
            id: "5",
            label: "cpu high",
            dependentType: MonitorActionDependentType.Monitor,
          },
        ],
        meta: { totalCount: 1 },
        dependentCounts: {
          monitors: 1,
          datasets: 0,
          restrictedMonitors: 2,
          restrictedDatasets: 0,
        },
        datasetHealthDefault: true,
      }),
  );
  const deps = {
    loadConfig,
    getMonitorActionDependents: getFn,
  } as unknown as Parameters<typeof dependents>[2];

  test("prints counts, hidden dependents and the default notice", async () => {
    const { context, stdout } = createMockContext();
    await dependents.call(context, { limit: 10 }, "77", deps);
    expect(getFn.mock.calls[0]![0]).toMatchObject({ id: "77", limit: 10 });
    expect(stdout.join("")).toContain("1 monitor(s), 0 dataset(s)");
    expect(stdout.join("")).toContain("cpu high");
    expect(stdout.join("")).toContain("2 monitor(s)");
    expect(stdout.join("")).toContain("default unhealthy-dataset");
  });

  test("--format csv sends the partial-list notes to stderr", async () => {
    const { context, stdout, stderr } = createMockContext();
    await dependents.call(context, { format: "csv" }, "77", deps);
    expect(stdout.join("")).toContain("cpu high");
    expect(stdout.join("")).not.toContain("hidden from you");
    expect(stderr.join("")).toContain(
      "2 monitor(s) and 0 dataset(s) are hidden",
    );
    expect(stderr.join("")).toContain("default unhealthy-dataset");
  });

  test("a cut-off page is reported in every format", async () => {
    const page = {
      dependents: [{ id: "5", label: "cpu high", dependentType: "Monitor" }],
      meta: { totalCount: 40 },
      dependentCounts: {
        monitors: 40,
        datasets: 0,
        restrictedMonitors: 0,
        restrictedDatasets: 0,
      },
      datasetHealthDefault: false,
    };
    getFn.mockImplementationOnce(() => Promise.resolve(page));
    const csv = createMockContext();
    await dependents.call(
      csv.context,
      { format: "csv", limit: 1 },
      "77",
      deps,
    );
    expect(csv.stderr.join("")).toContain("Showing 1 of 40 dependents");
    expect(csv.stderr.join("")).toContain("--offset 1");
    expect(csv.stdout.join("")).not.toContain("Showing");

    getFn.mockImplementationOnce(() => Promise.resolve(page));
    const table = createMockContext();
    await dependents.call(table.context, { limit: 1 }, "77", deps);
    expect(table.stdout.join("")).toContain("Showing 1 of 40 dependents");
  });

  test("a closed gate prints the not-enabled message", async () => {
    getFn.mockImplementationOnce(() => Promise.reject(gateClosed()));
    const { context, stderr, getExitCode } = createMockContext();
    await dependents.call(context, {}, "77", deps);
    expect(getExitCode()).toBe(1);
    expect(stderr.join("")).toContain(FEATURE_NOT_ENABLED_MESSAGE);
  });
});
