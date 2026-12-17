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

function isTransientPollError(error: unknown) {
  if (error instanceof FetchError) return true;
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
  const nextWaitMs = () => Math.min(POLL_INTERVAL_MS, deadline - now());
  const nextCheckNote = () => {
    const waitMs = nextWaitMs();
    return waitMs > 0 ? ` Next check in ${Math.ceil(waitMs / 1000)}s.` : "";
  };
  let current: IngestTokenCreateResponse | IngestTokenResource = created;

  progress(
    `Upgrade in progress. Checking every ${POLL_INTERVAL_MS / 1000}s for up to ${UPGRADE_TIMEOUT_MINUTES} minutes.`,
  );

  while (current.routingMode !== IngestTokenRoutingMode.Routed) {
    const waitMs = nextWaitMs();
    if (waitMs <= 0) return undefined;

    await sleep(waitMs);
    try {
      current = await getIngestTokenImpl({ config, id: created.id });
      if (current.routingMode !== IngestTokenRoutingMode.Routed) {
        progress(
          `Routing mode is ${current.routingMode ?? "unknown"}.${nextCheckNote()}`,
        );
      }
    } catch (error) {
      if (!isTransientPollError(error)) throw error;
      const reason =
        error instanceof FetchError
          ? error.cause.message
          : await formatApiError(error);
      progress(`Check failed (${reason}).${nextCheckNote()}`);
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

  const upgradeOnlyFlag =
    flags.associateDatastream !== undefined
      ? "--associate-datastream/--no-associate-datastream"
      : flags.wait
        ? "--wait"
        : undefined;
  if (upgradeOnlyFlag && flags.fromDatastreamToken === undefined) {
    writer.error(`${upgradeOnlyFlag} requires --from-datastream-token`);
    process.exitCode = 1;
    return;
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

    if (flags.wait && created.routingMode !== IngestTokenRoutingMode.Routed) {
      const routed = await waitForRouted({
        config,
        created,
        getIngestTokenImpl,
        sleep,
        now,
        progress,
      });
      if (!routed) {
        writer.error(
          `The upgrade of ${created.id} did not finish after ${UPGRADE_TIMEOUT_MINUTES} minutes. Run the same command again to resend the upgrade request.`,
        );
        process.exitCode = 1;
        return;
      }
      writer.write(JSON.stringify(routed, null, 2));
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
      "With --from-datastream-token, the datastream token is upgraded in place: it keeps its ID and secret, and the response has no secret.\n" +
      "By default the upgrade finishes in the background in about 15 minutes; add --wait to poll until the token's routing mode is Routed.\n" +
      "Use --no-associate-datastream to send the token's data through your ingest routes instead of its datastream; the upgrade then finishes at once (needs ingest routing enabled).\n" +
      "Running the same command again is safe and resends the upgrade request.\n\n" +
      "Examples:\n" +
      '  observe ingest-token create --name "k8s-ingest"\n' +
      "  observe ingest-token create --from-datastream-token ds1Lz7bi9tKOowuoKv7o --wait\n" +
      "  observe ingest-token create --from-datastream-token ds1XPZ2TvAgaTaL3aDig --no-associate-datastream",
  },
});
