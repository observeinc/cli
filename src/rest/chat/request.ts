import type { Config } from "../../lib/config";
import { tracedFetch } from "../../lib/traced-fetch";
import { createApiConfiguration } from "../api-config";
import { ResponseError } from "../generated/runtime";

// Chat operations are internal. Use the shared REST configuration and
// transport without depending on their presence in the generated client.
export async function requestChat<T>({
  config,
  id,
  query,
}: {
  config: Config;
  id?: string;
  query: URLSearchParams;
}) {
  const api = createApiConfiguration(config);
  const headers = new Headers(api.headers);
  const token = await api.accessToken?.("bearerAuth", []);
  if (token) headers.set("Authorization", `Bearer ${token}`);

  const base = api.basePath.replace(/\/+$/, "");
  const path = id === undefined ? "" : `/${encodeURIComponent(id)}`;
  const search = query.size ? `?${query}` : "";
  // Chat ids, search text and filter values must not reach shared telemetry.
  const response = await tracedFetch(
    `${base}/v1/chats${path}${search}`,
    { method: "GET", headers },
    { privateRoute: id === undefined ? "/v1/chats" : "/v1/chats/:id" },
  );
  if (!response.ok) throw new ResponseError(response);
  return response.json() as Promise<T>;
}
