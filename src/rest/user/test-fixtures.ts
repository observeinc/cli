import {
  Configuration,
  ResponseError,
  type User,
  UsersApi,
  UsersKind,
  UsersStatus,
} from "../generated";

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

/** A real UsersApi whose HTTP layer answers `status` with `responseBody` and records requests. */
export function usersApiResponding(status: number, responseBody: unknown) {
  const requests: { url: string; method?: string; body: unknown }[] = [];
  const usersApi = new UsersApi(
    new Configuration({
      basePath: "https://123.observeinc.com",
      accessToken: () => Promise.resolve("123 tok"),
      fetchApi: (url, init) => {
        requests.push({
          url: new Request(url).url,
          method: init?.method,
          body: JSON.parse(init?.body as string),
        });
        return Promise.resolve(
          new Response(JSON.stringify(responseBody), {
            status,
            headers: { "content-type": "application/json" },
          }),
        );
      },
    }),
  );
  return { usersApi, requests };
}

export function apiError(status: number) {
  return new ResponseError(
    new Response(JSON.stringify({ type: "invalid", message: "bad" }), {
      status,
      headers: { "content-type": "application/json" },
    }),
  );
}
