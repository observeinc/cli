import { describe, expect, test } from "bun:test";
import {
  Configuration,
  UsersApi,
  UsersKind,
  UsersSignInMethod,
  UsersStatus,
} from "../generated";
import { createUser } from "./create-user";

const config = { customerId: "123", token: "tok", domain: "observeinc.com" };

const userJson = {
  id: "42",
  kind: UsersKind.User,
  email: "ada@example.com",
  label: "Ada Lovelace",
  status: UsersStatus.Created,
  expiresAt: null,
  createdAt: "2026-10-01T00:00:00Z",
  updatedAt: "2026-10-01T00:00:00Z",
};

const body = {
  email: "ada@example.com",
  label: "Ada Lovelace",
  signInMethod: UsersSignInMethod.Password,
};

/** A real UsersApi whose HTTP layer answers with `status` and records requests. */
function usersApiResponding(status: number) {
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
          new Response(JSON.stringify(userJson), {
            status,
            headers: { "content-type": "application/json" },
          }),
        );
      },
    }),
  );
  return { usersApi, requests };
}

describe("createUser", () => {
  test("posts the body to /v1/users and returns the created user", async () => {
    const { usersApi, requests } = usersApiResponding(201);
    const user = await createUser({ config, body, usersApi });
    expect(requests).toHaveLength(1);
    expect(requests[0]!.method).toBe("POST");
    expect(new URL(requests[0]!.url).pathname).toBe("/v1/users");
    expect(requests[0]!.body).toEqual(body);
    expect(user).toEqual(userJson);
  });
});
