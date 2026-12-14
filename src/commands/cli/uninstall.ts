import { defineCommand } from "../../lib/stricli-wrappers";
import type { LocalContext } from "../../context";
import { createWriter } from "../../lib/writer";
import { detectShell, removeObserveBlocks } from "../../lib/shell";
import { isPermissionError } from "../../lib/binary";
import { loadState, saveState } from "../../lib/state";
import { existsSync, unlinkSync } from "node:fs";
import { basename } from "node:path";

interface UninstallFlags {
  quiet?: boolean;
}

export interface UninstallDeps {
  detectShell?: typeof detectShell;
  removeObserveBlocks?: typeof removeObserveBlocks;
  loadState?: typeof loadState;
  saveState?: typeof saveState;
  platform?: NodeJS.Platform;
  removeFile?: (path: string) => void;
  fileExists?: (path: string) => boolean;
}

export async function uninstall(
  this: LocalContext,
  flags: UninstallFlags,
  deps: UninstallDeps = {},
): Promise<void> {
  const {
    detectShell: detectShellImpl = detectShell,
    removeObserveBlocks: removeObserveBlocksImpl = removeObserveBlocks,
    loadState: loadStateImpl = loadState,
    saveState: saveStateImpl = saveState,
    platform = process.platform,
    removeFile = unlinkSync,
    fileExists = existsSync,
  } = deps;
  const { process } = this;
  const writer = flags.quiet
    ? createWriter({ process, quiet: true })
    : this.writer;
  const homeDir = process.env.HOME ?? process.env.USERPROFILE ?? "";
  const shell = detectShellImpl(
    process.env.SHELL,
    homeDir,
    process.env.XDG_CONFIG_HOME,
  );

  if (shell.configFile) {
    const removed = removeObserveBlocksImpl(shell.configFile);
    if (removed > 0) {
      writer.success(
        `Removed ${removed} observe block(s) from ${shell.configFile}`,
      );
      writer.info(`  Restart your shell or run: source ${shell.configFile}`);
    } else {
      writer.info(`No observe entries found in ${shell.configFile}`);
    }
  } else {
    writer.info("No shell config file found — nothing to remove");
  }

  // Only remove files actually named `observe`, so running from source
  // (execPath is `bun`/`node`) never deletes the runtime.
  const { installPath } = loadStateImpl();
  const candidates = [
    ...new Set([installPath, process.execPath].filter((p): p is string => !!p)),
  ];
  const binaries = candidates.filter(
    (p) => /^observe(\.exe)?$/i.test(basename(p)) && fileExists(p),
  );
  for (const binary of binaries) {
    try {
      removeFile(binary);
      writer.success(`Removed ${binary}`);
    } catch (err) {
      if (isPermissionError(err)) {
        // Windows won't unlink a running executable, and sudo doesn't exist
        // there, so don't suggest it.
        const hint =
          platform === "win32"
            ? "Windows cannot delete a running executable; delete it manually."
            : "Re-run with sudo:  sudo observe cli uninstall";
        throw new Error(
          `Cannot remove ${binary}: permission denied.\n${hint}`,
          {
            cause: err,
          },
        );
      }
      throw err;
    }
  }

  // Forget the removed location so `cli upgrade` doesn't write the binary
  // back to it.
  if (installPath && binaries.includes(installPath)) {
    saveStateImpl({ installPath: undefined });
  }

  if (binaries.length === 0) {
    // Nothing was deleted, so `observe` may still be on the PATH (e.g. a
    // release asset such as `observe-darwin-arm64` run directly).
    writer.warn(
      candidates.length > 0
        ? `No observe binary was removed (not named "observe" or not found): ${candidates.join(", ")}.\n` +
            "  Delete the binary manually if `observe` still runs."
        : "No observe binary was removed (install location unknown).",
    );
    return;
  }

  writer.success("Uninstall complete.");
}

export const uninstallCommand = defineCommand({
  loader: async () => uninstall,
  parameters: {
    flags: {
      quiet: {
        kind: "boolean",
        brief: "Suppress output (for scripted usage)",
        optional: true,
      },
    },
  },
  docs: {
    brief: "Remove the Observe CLI binary and shell integration",
    fullDescription:
      "Removes what 'observe cli install' set up:\n\n" +
      "- Removes PATH entries from shell config\n" +
      "- Deletes the observe binary (may require sudo, e.g. in /usr/local/bin)\n\n" +
      "Examples:\n" +
      "  observe cli uninstall          # Remove all shell integration\n" +
      "  observe cli uninstall --quiet  # Silent mode",
  },
});
