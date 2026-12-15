import type { Config } from "../../lib/config";
import { tracedFetch } from "../../lib/traced-fetch";
import { createApiConfiguration } from "../api-config";
import { ResponseError } from "../generated/runtime";

// Chat operations are internal. Use the shared REST configuration and
// transport without depending on their presence in the generated client.
export async function requestChat<T>({
  config,
  path,
  query,
  spanName,
}: {
  config: Config;
  path: string;
  query: URLSearchParams;
  spanName: string;
}) {
  const api = createApiConfiguration(config);
  const headers = new Headers(api.headers);
  const token = await api.accessToken?.("bearerAuth", []);
  if (token) headers.set("Authorization", `Bearer ${token}`);

  const base = api.basePath.replace(/\/+$/, "");
  const search = query.size ? `?${query}` : "";
  const response = await tracedFetch(
    `${base}${path}${search}`,
    { method: "GET", headers },
    { spanName },
  );
  if (!response.ok) throw new ResponseError(response);
  return response.json() as Promise<T>;
}
