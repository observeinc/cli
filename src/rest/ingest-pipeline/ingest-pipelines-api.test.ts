import { describe, expect, test } from "bun:test";
import { Configuration, IngestPipelinesApi } from "../generated";

describe("IngestPipelinesApi", () => {
  test("a spec update sends a null description and nothing else", async () => {
    const requests: { url: string; method?: string; body: unknown }[] = [];
    const api = new IngestPipelinesApi(
      new Configuration({
        basePath: "https://123.observeinc.com",
        accessToken: () => Promise.resolve("123 tok"),
        fetchApi: (url, init) => {
          requests.push({
            url: url as string,
            method: init?.method,
            body: JSON.parse(init?.body as string),
          });
          return Promise.resolve(
            new Response(JSON.stringify({ id: "41100005" }), {
              headers: { "content-type": "application/json" },
            }),
          );
        },
      }),
    );
    await api.updatePipelineSpec({
      specId: "41100005",
      pipelineSpecUpdateRequest: { description: null },
      expand: true,
    });
    expect(requests).toEqual([
      {
        url: "https://123.observeinc.com/v1/ingest/pipelines/specs/41100005?expand=true",
        method: "PATCH",
        body: { description: null },
      },
    ]);
  });
});
