import { defineCommand } from "../../../lib/stricli-wrappers";
import type { LocalContext } from "../../../context";
import { loadConfig } from "../../../lib/config";
import { formatApiError } from "../../../lib/format-error";
import { muteStatusWriter } from "../../../lib/writer";
import { ResponseError } from "../../../rest/generated/runtime";
import { getReferenceTableLoad } from "../../../rest/reference-table/get-reference-table-load";
import {
  type FollowFlags,
  finishLoad,
  followFlags,
  parseWait,
  type Wait,
} from "./follow";

export interface ViewLoadDeps {
  loadConfig?: typeof loadConfig;
  getReferenceTableLoad?: typeof getReferenceTableLoad;
  now?: () => number;
}

export async function view(
  this: LocalContext,
  flags: FollowFlags,
  loadId: string,
  deps: ViewLoadDeps = {},
): Promise<void> {
  const {
    loadConfig: loadConfigImpl = loadConfig,
    getReferenceTableLoad: getLoad = getReferenceTableLoad,
    now,
  } = deps;
  const { process, writer: _writer } = this;
  const json = flags.json === true;
  const writer = muteStatusWriter(_writer, { muted: json });

  let wait: Wait | undefined;
  try {
    wait = parseWait(flags);
  } catch (error) {
    writer.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
    return;
  }

  try {
    const config = loadConfigImpl();
    writer.info("Fetching load...");
    const load = await getLoad({ config, loadId });
    await finishLoad({
      load,
      wait,
      getLoad: (args) => getLoad({ config, ...args }),
      now,
      json,
      writer,
      process,
    });
  } catch (error) {
    if (error instanceof ResponseError && error.response.status === 404) {
      writer.error(
        `Load not found: ${loadId}. A load is kept for 7 days after it finishes, and only the user who started it and admins can see it.`,
      );
    } else {
      writer.error(`Error: ${await formatApiError(error)}`);
    }
    process.exitCode = 1;
  }
}

export const viewCommand = defineCommand({
  experimental: true,
  loader: async () => view,
  parameters: {
    positional: {
      kind: "tuple",
      parameters: [
        {
          placeholder: "loadId",
          brief: "Load ID, as 'observe reference-table load start' prints it",
          parse: String,
        },
      ],
    },
    flags: followFlags,
  },
  docs: {
    brief: "View a reference-table load",
    fullDescription: [
      "Show the status of a load that 'observe reference-table load start' started:",
      "Pending, Running, Succeeded (with the rows written) or Failed (with why).",
      "With --wait, wait until it succeeds or fails; exit 1 if it fails or is still",
      "running when --timeout passes.",
      "",
      "Example:",
      "  observe reference-table load view 1234 --wait",
    ].join("\n"),
  },
});
