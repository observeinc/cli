import {
  trace,
  context,
  propagation,
  SpanKind,
  SpanStatusCode,
} from "@opentelemetry/api";
import {
  ATTR_HTTP_REQUEST_METHOD,
  ATTR_HTTP_RESPONSE_STATUS_CODE,
  ATTR_SERVER_ADDRESS,
  ATTR_URL_FULL,
} from "@opentelemetry/semantic-conventions";
import { CURRENT_CLI_VERSION } from "./constants";

const TRACER_NAME = "observe-cli";

function serverAddress(url: string): string {
  try {
    return new URL(url).hostname;
  } catch {
    return "";
  }
}

function looksLikeId(segment: string): boolean {
  return (
    /^\d+$/.test(segment) || // numeric id (dataset, monitor, ...)
    segment.includes(":") || // oid form, e.g. o:41007655
    /^[0-9a-f]{8}-[0-9a-f]{4}-/i.test(segment) || // uuid
    /^ds1[0-9a-z]+$/i.test(segment) // opaque ingest-token id
  );
}

/**
 * Path segments whose next segment is always an id, whatever it looks like.
 * For ids the server may reformat at any time, such as correlation tag
 * mapping ids, the position is the only stable signal.
 */
const ID_PARENT_SEGMENTS = new Set(["correlation-tags"]);

/**
 * Low-cardinality span name for a request, e.g. "POST /v1/dataset/:id".
 *
 * Id-like path segments are collapsed to `:id` so per-id URLs don't explode the
 * set of span names, while still distinguishing one endpoint from another.
 */
export function defaultSpanName(method: string, url: string): string {
  try {
    const segments = new URL(url).pathname.split("/");
    const route = segments
      .map((segment, i) =>
        segment !== "" &&
        (looksLikeId(segment) || ID_PARENT_SEGMENTS.has(segments[i - 1] ?? ""))
          ? ":id"
          : segment,
      )
      .join("/");
    return `${method} ${route}`;
  } catch {
    return method;
  }
}

const PIPELINES_PATH = "/v1/ingest/pipelines/";

/**
 * The URL as telemetry may see it. A pipelines `filter` can quote the
 * customer's log data, so its value is redacted.
 */
function recordedUrl(url: string): string {
  let pathname: string;
  try {
    pathname = new URL(url).pathname;
  } catch {
    const unparsed = `${url.split("?")[0]}/`;
    return unparsed.includes(PIPELINES_PATH) ? unparsed.slice(0, -1) : url;
  }
  const queryStart = url.indexOf("?");
  if (queryStart === -1 || !`${pathname}/`.includes(PIPELINES_PATH)) return url;
  const query = url
    .slice(queryStart + 1)
    .split("&")
    .map((pair) =>
      new URLSearchParams(pair).has("filter") ? "filter=<REDACTED>" : pair,
    )
    .join("&");
  return `${url.slice(0, queryStart)}?${query}`;
}

/** Some runtimes repeat the request URL in the message of a fetch error. */
function recordedError(error: Error, url: string, urlFull: string): Error {
  if (url === urlFull || !error.message.includes(url)) return error;
  const copy = new Error(error.message.replaceAll(url, () => urlFull));
  copy.name = error.name;
  copy.stack = error.stack?.replaceAll(url, () => urlFull);
  return copy;
}

/**
 * `fetch` wrapper that records a CLIENT span for the request and injects W3C
 * trace context (traceparent/tracestate) into the outgoing headers, so the
 * Observe backend continues the CLI's trace instead of starting its own.
 *
 * When telemetry is disabled the global tracer and propagator are both no-ops,
 * so this behaves exactly like a bare `fetch` (no span, no injected headers).
 */
export async function tracedFetch(
  input: string | URL | Request,
  init?: RequestInit,
  { spanName }: { spanName?: string } = {},
): Promise<Response> {
  const method = (init?.method ?? "GET").toUpperCase();
  const url =
    typeof input === "string"
      ? input
      : input instanceof URL
        ? input.toString()
        : input.url;

  const urlFull = recordedUrl(url);
  const tracer = trace.getTracer(TRACER_NAME, CURRENT_CLI_VERSION);

  return tracer.startActiveSpan(
    spanName ?? defaultSpanName(method, url),
    {
      kind: SpanKind.CLIENT,
      attributes: {
        [ATTR_HTTP_REQUEST_METHOD]: method,
        [ATTR_URL_FULL]: urlFull,
        [ATTR_SERVER_ADDRESS]: serverAddress(url),
      },
    },
    async (span) => {
      // Inject from inside the CLIENT span so the backend links under it.
      const headers = new Headers(init?.headers);
      propagation.inject(context.active(), headers, {
        set: (carrier, key, value) => carrier.set(key, value),
      });

      try {
        const response = await fetch(input, { ...init, headers });
        span.setAttribute(ATTR_HTTP_RESPONSE_STATUS_CODE, response.status);
        span.setStatus({
          code: response.ok ? SpanStatusCode.OK : SpanStatusCode.ERROR,
        });
        return response;
      } catch (err) {
        const recorded = recordedError(
          err instanceof Error ? err : new Error(String(err)),
          url,
          urlFull,
        );
        span.setStatus({
          code: SpanStatusCode.ERROR,
          message: recorded.message,
        });
        span.recordException(recorded);
        throw err;
      } finally {
        span.end();
      }
    },
  );
}
