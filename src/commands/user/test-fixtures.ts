import { ResponseError } from "../../rest/generated/runtime";
import { type User, UsersKind, UsersStatus } from "../../rest/generated";

export const configStub = {
  customerId: "123",
  token: "tok",
  domain: "observeinc.com",
};

export function userStub(overrides: Partial<User> = {}): User {
  return {
    id: "42",
    kind: UsersKind.User,
    email: "ada@example.com",
    label: "Ada Lovelace",
    status: UsersStatus.Active,
    expiresAt: null,
    createdAt: "2026-10-01T00:00:00Z",
    updatedAt: "2026-10-01T00:00:00Z",
    ...overrides,
  };
}

export function apiError(status: number, type = "invalid", message = "bad") {
  return new ResponseError(
    new Response(JSON.stringify({ type, message }), {
      status,
      headers: { "content-type": "application/json" },
    }),
  );
}
