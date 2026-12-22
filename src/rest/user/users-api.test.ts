import { describe, expect, test } from "bun:test";
import { Configuration, UsersApi } from "../generated";

describe("UsersApi", () => {
  test("update keeps a null expiresAt in the merge-patch body", async () => {
    const bodies: unknown[] = [];
    const api = new UsersApi(
      new Configuration({
        basePath: "https://123.observeinc.com",
        accessToken: () => Promise.resolve("123 tok"),
        fetchApi: (_url, init) => {
          bodies.push(JSON.parse(init?.body as string));
          return Promise.resolve(
            new Response(JSON.stringify({ id: "42" }), {
              headers: { "content-type": "application/json" },
            }),
          );
        },
      }),
    );
    await api.updateUser({ id: "42", usersUpdateRequest: { expiresAt: null } });
    expect(bodies[0]).toEqual({ expiresAt: null });
  });
});
