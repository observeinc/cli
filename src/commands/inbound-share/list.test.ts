import { beforeEach, describe, expect, mock, test } from "bun:test";
import { createMockContext, suppressAnsiColor } from "../../test-helpers";
import type { listShares } from "../../rest/inbound-share/list-shares";
import { list } from "./list";
import { loadConfigStub, shareStub } from "./test-fixtures";
import {
  ExternalSharesHealthStatusEnum,
  ExternalSharesShareStateEnum,
} from "../../rest/generated";

suppressAnsiColor();

const listFn = mock<typeof listShares>(() =>
  Promise.resolve({ shares: [shareStub()], meta: { totalCount: 1 } }),
);
const deps = { loadConfig: loadConfigStub, listShares: listFn };

describe("inbound-share list", () => {
  beforeEach(() => {
    listFn.mockClear();
  });

  test("maps --state and --health to the API's query params", async () => {
    const { context } = createMockContext();
    await list.call(
      context,
      {
        state: ExternalSharesShareStateEnum.Active,
        health: ExternalSharesHealthStatusEnum.Unhealthy,
        limit: 50,
      },
      deps,
    );
    expect(listFn.mock.calls[0]![0]).toMatchObject({
      status: "Active",
      healthStatus: "Unhealthy",
      limit: 50,
    });
  });

  test("renders a table by default", async () => {
    const { context, stdout } = createMockContext();
    await list.call(context, { limit: 100 }, deps);
    const out = stdout.join("");
    expect(out).toContain("Orders share");
    expect(out).toContain("ACME.PROD");
    expect(out).toContain("Healthy");
  });

  test("emits JSON with --json", async () => {
    const { context, stdout } = createMockContext();
    await list.call(context, { json: true, limit: 100 }, deps);
    const payload = JSON.parse(stdout.join("")) as { id: string }[];
    expect(payload[0]!.id).toBe("41000100");
  });

  test("csv ends with exactly one LF", async () => {
    const { context, stdout } = createMockContext();
    await list.call(context, { format: "csv", limit: 100 }, deps);
    const out = stdout.join("");
    expect(out.endsWith("\n")).toBe(true);
    expect(out.endsWith("\n\n")).toBe(false);
    expect(out.split("\n")).toHaveLength(3);
  });

  test("an empty csv result is the header row", async () => {
    listFn.mockImplementationOnce(() =>
      Promise.resolve({ shares: [], meta: { totalCount: 0 } }),
    );
    const { context, stdout } = createMockContext();
    await list.call(context, { format: "csv", limit: 100 }, deps);
    expect(stdout.join("")).toBe(
      "id,label,shareName,providerAccount,tableCount,providerType,status,createdBy,createdAt,updatedBy,updatedAt\n",
    );
  });

  test("the next-page hint goes to stderr in json", async () => {
    listFn.mockImplementationOnce(() =>
      Promise.resolve({
        shares: [shareStub(), shareStub({ id: "41000101" })],
        meta: { totalCount: 9 },
      }),
    );
    const { context, stdout, stderr } = createMockContext();
    await list.call(context, { json: true, limit: 2 }, deps);
    expect(stdout.join("")).not.toContain("More results");
    expect(stderr.join("")).toBe(
      "More results may be available. Use --offset 2 to see the next page.\n",
    );
  });

  test("an offset past the end prints an empty result and exits 0", async () => {
    listFn.mockImplementationOnce(() =>
      Promise.resolve({ shares: [], meta: { totalCount: 3 } }),
    );
    const { context, stdout, stderr, getExitCode } = createMockContext();
    await list.call(context, { json: true, limit: 10, offset: 50 }, deps);
    expect(stdout.join("")).toBe("[]\n");
    expect(stderr.join("")).toBe(
      "Offset 50 is past the end of the results (3 total).\n",
    );
    expect(getExitCode()).toBeUndefined();
  });
});
