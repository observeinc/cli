import { describe, expect, test } from "bun:test";
import {
  Configuration,
  UsersApi,
  UsersKind,
  UsersStatus,
  UsersUpdateStatus,
  type UsersUpdateRequest,
} from "../generated";
import { updateUser } from "./update-user";

const config = { customerId: "123", token: "tok", domain: "observeinc.com" };

const userJson = {
  id: "42",
  kind: UsersKind.User,
  email: "ada@example.com",
  label: "Ada Lovelace",
  status: UsersStatus.Disabled,
  expiresAt: null,
  createdAt: "2026-10-01T00:00:00Z",
  updatedAt: "2026-10-02T00:00:00Z",
};

/** A real UsersApi whose HTTP layer answers 200 and records requests. */
function usersApiResponding() {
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
            status: 200,
            headers: { "content-type": "application/json" },
          }),
        );
      },
    }),
  );
  return { usersApi, requests };
}

describe("updateUser", () => {
  test("patches /v1/users/{id} with only the provided fields and returns the user", async () => {
    const { usersApi, requests } = usersApiResponding();
    const body: UsersUpdateRequest = { status: UsersUpdateStatus.Disabled };
    const user = await updateUser({ config, id: "42", body, usersApi });
    expect(requests).toHaveLength(1);
    expect(requests[0]!.method).toBe("PATCH");
    expect(new URL(requests[0]!.url).pathname).toBe("/v1/users/42");
    expect(requests[0]!.body).toStrictEqual({ status: "Disabled" });
    expect(user).toEqual(userJson);
  });

  test("preserves expiresAt: null in the JSON body when clearing expiration", async () => {
    const { usersApi, requests } = usersApiResponding();
    await updateUser({ config, id: "42", body: { expiresAt: null }, usersApi });
    expect(requests[0]!.body).toStrictEqual({ expiresAt: null });
  });

  test("url-encodes the user id in the path", async () => {
    const { usersApi, requests } = usersApiResponding();
    await updateUser({
      config,
      id: "a/b",
      body: { label: "Ada Lovelace" },
      usersApi,
    });
    expect(new URL(requests[0]!.url).pathname).toBe("/v1/users/a%2Fb");
  });
});
