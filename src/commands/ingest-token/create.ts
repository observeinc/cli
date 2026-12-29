import { defineCommand } from "../../lib/stricli-wrappers";
import type { LocalContext } from "../../context";
import { createIngestToken } from "../../rest/ingest-token/create-ingest-token";
import { getIngestToken } from "../../rest/ingest-token/get-ingest-token";
import { loadConfig, type Config } from "../../lib/config";
import { formatApiError } from "../../lib/format-error";
import {
  IngestTokenRoutingMode,
  type IngestTokenCreateResponse,
  type IngestTokenResource,
} from "../../rest/generated";
import { FetchError, ResponseError } from "../../rest/generated/runtime";

const POLL_INTERVAL_MS = 60_000;
const UPGRADE_TIMEOUT_MINUTES = 20;
const UPGRADE_TIMEOUT_MS = UPGRADE_TIMEOUT_MINUTES * 60_000;
const POLL_REQUEST_TIMEOUT_MS = 30_000;

interface CreateIngestTokenFlags {
  name?: string;
  description?: string;
  fromDatastreamToken?: string;
  associateDatastream?: boolean;
  wait?: boolean;
}

export interface CreateIngestTokenDeps {
  loadConfig?: typeof loadConfig;
  createIngestToken?: typeof createIngestToken;
  getIngestToken?: typeof getIngestToken;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
}

const TRANSIENT_NETWORK_ERROR_CODES = new Set([
  "ECONNRESET",
  "ECONNABORTED",
  "EPIPE",
  "ETIMEDOUT",
  "UND_ERR_SOCKET",
  "UND_ERR_BODY_TIMEOUT",
]);

function hasTransientNetworkCode(error: unknown) {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    typeof error.code === "string" &&
    TRANSIENT_NETWORK_ERROR_CODES.has(error.code)
  );
}

function isTransientPollError(error: unknown) {
  if (error instanceof FetchError || error instanceof SyntaxError) return true;
  if (
    error instanceof Error &&
    (error.name === "AbortError" || error.name === "TimeoutError")
  ) {
    return true;
  }
  if (error instanceof TypeError && error.message === "terminated") return true;
  if (
    hasTransientNetworkCode(error) ||
    (error instanceof Error && hasTransientNetworkCode(error.cause))
  ) {
    return true;
  }
  if (!(error instanceof ResponseError)) return false;
  const { status } = error.response;
  return status === 404 || status === 429 || status >= 500;
}

async function waitForRouted({
  config,
  created,
  getIngestTokenImpl,
  sleep,
  now,
  progress,
}: {
  config: Config;
  created: IngestTokenCreateResponse;
  getIngestTokenImpl: typeof getIngestToken;
  sleep: (ms: number) => Promise<void>;
  now: () => number;
  progress: (message: string) => void;
}) {
  const deadline = now() + UPGRADE_TIMEOUT_MS;
  let current: IngestTokenCreateResponse | IngestTokenResource = created;

  progress(
    `Upgrade in progress. Checking every ${POLL_INTERVAL_MS / 1000}s for up to ${UPGRADE_TIMEOUT_MINUTES} minutes.`,
  );

  while (current.routingMode === IngestTokenRoutingMode.LegacyDirect) {
    const remaining = deadline - now();
    if (remaining <= 0) return undefined;

    await sleep(Math.min(POLL_INTERVAL_MS, remaining));
    const controller = new AbortController();
    const timer = setTimeout(
      () =>
        controller.abort(
          new DOMException("The operation timed out.", "TimeoutError"),
        ),
      POLL_REQUEST_TIMEOUT_MS,
    );
    try {
      current = await getIngestTokenImpl({
        config,
        id: created.id,
        expand: false,
        signal: controller.signal,
      });
      if (current.routingMode === IngestTokenRoutingMode.LegacyDirect) {
        progress(`Routing mode is ${current.routingMode}.`);
      }
    } catch (error) {
      if (!isTransientPollError(error)) throw error;
      const reason =
        error instanceof FetchError
          ? error.cause.message || error.message
          : await formatApiError(error);
      progress(`Check failed (${reason}).`);
    } finally {
      clearTimeout(timer);
    }
  }

  return current;
}

export async function create(
  this: LocalContext,
  flags: CreateIngestTokenFlags,
  deps: CreateIngestTokenDeps = {},
): Promise<void> {
  const {
    loadConfig: loadConfigImpl = loadConfig,
    createIngestToken: createIngestTokenImpl = createIngestToken,
    getIngestToken: getIngestTokenImpl = getIngestToken,
    sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    now = Date.now,
  } = deps;
  const { process, writer } = this;
  const progress = (message: string) => {
    process.stderr.write(`${message}\n`);
  };

  if (
    flags.fromDatastreamToken !== undefined &&
    !flags.fromDatastreamToken.trim()
  ) {
    writer.error("--from-datastream-token requires a non-empty token ID");
    process.exitCode = 1;
    return;
  }
  if (flags.fromDatastreamToken === undefined) {
    if (flags.associateDatastream !== undefined) {
      writer.error(
        "--associate-datastream/--no-associate-datastream requires --from-datastream-token",
      );
      process.exitCode = 1;
      return;
    }
    if (flags.wait) {
      writer.error("--wait requires --from-datastream-token");
      process.exitCode = 1;
      return;
    }
  }

  try {
    const config = loadConfigImpl();

    const created = await createIngestTokenImpl({
      config,
      ingestTokenCreateRequest: {
        name: flags.name,
        description: flags.description,
        ...(flags.fromDatastreamToken !== undefined && {
          fromDatastreamTokenId: flags.fromDatastreamToken,
        }),
        ...(flags.associateDatastream !== undefined && {
          associateDatastream: flags.associateDatastream,
        }),
      },
    });

    if (flags.wait) {
      const result =
        created.routingMode === IngestTokenRoutingMode.LegacyDirect
          ? await waitForRouted({
              config,
              created,
              getIngestTokenImpl,
              sleep,
              now,
              progress,
            })
          : created;
      if (!result) {
        writer.error(
          `The upgrade of ${created.id} did not finish after ${UPGRADE_TIMEOUT_MINUTES} minutes. Run the same command again to resend the upgrade request.`,
        );
        process.exitCode = 1;
        return;
      }
      if (result.routingMode !== IngestTokenRoutingMode.Routed) {
        writer.error(
          `Cannot confirm upgrade completion for ${created.id}: unexpected routing mode "${result.routingMode ?? "missing"}".`,
        );
        process.exitCode = 1;
        return;
      }
      writer.write(
        JSON.stringify({ ...result, secret: created.secret }, null, 2),
      );
      return;
    }

    writer.write(JSON.stringify(created, null, 2));
    if (created.routingMode === IngestTokenRoutingMode.LegacyDirect) {
      progress(
        `The upgrade finishes in the background in about 15 minutes. Check it with \`observe ingest-token view ${created.id}\`, or run this command again with --wait.`,
      );
    }
  } catch (error) {
    writer.error(`Error: ${await formatApiError(error)}`);
    process.exitCode = 1;
  }
}

export const createCommand = defineCommand({
  experimental: true,
  loader: async () => create,
  parameters: {
    positional: {
      kind: "tuple",
      parameters: [],
    },
    flags: {
      name: {
        kind: "parsed",
        parse: String,
        brief: "Name of the ingest token (generated if omitted)",
        optional: true,
      },
      description: {
        kind: "parsed",
        parse: String,
        brief: "Description of the ingest token",
        optional: true,
      },
      fromDatastreamToken: {
        kind: "parsed",
        parse: String,
        brief: "Upgrade this datastream token ID instead of creating a token",
        optional: true,
      },
      associateDatastream: {
        kind: "boolean",
        brief: "Keep the upgraded token tied to its datastream (default: on)",
        optional: true,
      },
      wait: {
        kind: "boolean",
        brief: "Wait until the upgrade has finished (up to 20 minutes)",
        optional: true,
      },
    },
  },
  docs: {
    brief: "Create an ingest token, or upgrade a datastream token",
    fullDescription:
      "Create a new ingest token. The secret is shown exactly once and cannot be retrieved again.\n\n" +
      "With --from-datastream-token, the datastream token is upgraded in place: it keeps its ID and secret (the response has secret: null). " +
      "The upgrade finishes in the background in about 15 minutes; add --wait to poll until it is done. " +
      "Add --no-associate-datastream to route through your ingest routes instead (finishes at once; requires ingest routing enabled). " +
      "Running the command again is safe.\n\n" +
      "Examples:\n" +
      '  observe ingest-token create --name "k8s-ingest"\n' +
      "  observe ingest-token create --from-datastream-token ds1token123 --wait\n" +
      "  observe ingest-token create --from-datastream-token ds1exampletoken --no-associate-datastream",
  },
});
