import type { ApiResponse } from "../generated";

const { rawJSON } = JSON as unknown as { rawJSON: (text: string) => unknown };

// Keeps the source text of each number that JavaScript would write differently,
// such as 9007199254740993 or 1.0. The API tells these apart in a stage constant.
export function parseExactJson(text: string): unknown {
  return JSON.parse(
    text,
    (_key, value: unknown, context?: { source?: string }) =>
      typeof value === "number" &&
      context?.source !== undefined &&
      String(value) !== context.source
        ? rawJSON(context.source)
        : value,
  );
}

export async function readExact<T>(response: ApiResponse<T>): Promise<T> {
  return parseExactJson(await response.raw.text()) as T;
}
