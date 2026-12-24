import { mock } from "bun:test";
import { ResponseError } from "../../../rest/generated/runtime";
import {
  type ReferenceTablesLoadError,
  ReferenceTablesLoadOperation,
  ReferenceTablesLoadStatus,
} from "../../../rest/generated";
import type { ReferenceTableLoad } from "../../../rest/reference-table/load";

export const loadConfigStub = mock(() => ({
  customerId: "123",
  token: "tok",
  domain: "observeinc.com",
}));

type LoadOverrides = Partial<Omit<ReferenceTableLoad, "status" | "error">>;

const fields = {
  id: "7001",
  operation: ReferenceTablesLoadOperation.Create,
  referenceTable: null,
  name: "Prices",
  upsertCount: null,
  deleteCount: null,
  warnings: [],
  createdBy: { id: "1" },
  createdAt: "2026-12-01T00:00:00Z",
  startedAt: null,
  finishedAt: null,
};

export function pendingLoad(overrides: LoadOverrides = {}): ReferenceTableLoad {
  return {
    ...fields,
    status: ReferenceTablesLoadStatus.Pending,
    error: null,
    ...overrides,
  };
}

export function runningLoad(overrides: LoadOverrides = {}): ReferenceTableLoad {
  return {
    ...fields,
    startedAt: "2026-12-01T00:00:01Z",
    status: ReferenceTablesLoadStatus.Running,
    error: null,
    ...overrides,
  };
}

export function succeededLoad(
  overrides: LoadOverrides = {},
): ReferenceTableLoad {
  return {
    ...fields,
    referenceTable: { id: "41000001" },
    upsertCount: 3,
    startedAt: "2026-12-01T00:00:01Z",
    finishedAt: "2026-12-01T00:00:09Z",
    status: ReferenceTablesLoadStatus.Succeeded,
    error: null,
    ...overrides,
  };
}

export function failedLoad(
  error: ReferenceTablesLoadError,
  overrides: LoadOverrides = {},
): ReferenceTableLoad {
  return {
    ...fields,
    startedAt: "2026-12-01T00:00:01Z",
    finishedAt: "2026-12-01T00:00:09Z",
    status: ReferenceTablesLoadStatus.Failed,
    error,
    ...overrides,
  };
}

/** A clock that only moves when a stubbed server holds a request. */
export function fakeClock() {
  let nowMs = 0;
  return {
    now: () => nowMs,
    advance: (ms: number) => {
      nowMs += ms;
    },
  };
}

export function apiError(status: number, type: string, message: string) {
  return new ResponseError(
    new Response(JSON.stringify({ type, message }), {
      status,
      statusText: "",
      headers: { "content-type": "application/json" },
    }),
  );
}
