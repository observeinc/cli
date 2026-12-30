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

/** An error's code or class name. Its message and stack may quote the request URL. */
function errorKind(err: unknown): string {
  if (!(err instanceof Error)) return "Error";
  return "code" in err && typeof err.code === "string" ? err.code : err.name;
}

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

/**
 * `fetch` wrapper that records a CLIENT span for the request and injects W3C
 * trace context (traceparent/tracestate) into the outgoing headers, so the
 * Observe backend continues the CLI's trace instead of starting its own.
 *
 * When telemetry is disabled the global tracer and propagator are both no-ops,
 * so this behaves exactly like a bare `fetch` (no span, no injected headers).
 *
 * Set `privateRoute` (e.g. "/v1/chats/:id") when the URL carries user content. The
 * span then records that route in place of the URL, and only the kind of an error.
 */
export async function tracedFetch(
  input: string | URL | Request,
  init?: RequestInit,
  { spanName, privateRoute }: { spanName?: string; privateRoute?: string } = {},
): Promise<Response> {
  const method = (init?.method ?? "GET").toUpperCase();
  const url =
    typeof input === "string"
      ? input
      : input instanceof URL
        ? input.toString()
        : input.url;

  const tracer = trace.getTracer(TRACER_NAME, CURRENT_CLI_VERSION);

  return tracer.startActiveSpan(
    spanName ??
      (privateRoute
        ? `${method} ${privateRoute}`
        : defaultSpanName(method, url)),
    {
      kind: SpanKind.CLIENT,
      attributes: {
        [ATTR_HTTP_REQUEST_METHOD]: method,
        [ATTR_URL_FULL]: privateRoute ?? url,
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
        const recorded = privateRoute
          ? { name: errorKind(err), message: errorKind(err) }
          : err instanceof Error
            ? err
            : new Error(String(err));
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
