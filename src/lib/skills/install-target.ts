/**
 * Write a skill into local agent skills directories.
 *
 * The install model is one canonical copy plus symlinks. The whole skill
 * directory is written once to a canonical location — global
 * `~/.agents/skills/<name>/` (also the shared store some agents read directly)
 * or repo-local `./.agents/skills/<name>/` with `--project` — and then symlinked
 * into every detected agent's skills dir for that mode. Where an agent's dir
 * already *is* the canonical path (e.g. agents whose project dir is
 * `.agents/skills`), no symlink is needed; where the OS rejects symlinks
 * (notably Windows without privilege), the directory is copied instead.
 *
 * Per-agent targets are best-effort: an agent whose directory cannot be written
 * is reported as skipped and the rest still install. Only the canonical write is
 * fatal.
 *
 * Re-installing rewrites the target directories, so install doubles as update.
 * Filesystem access uses `node:fs` directly; only the symlink call is injectable
 * so tests can exercise the copy fallback.
 */
import {
  existsSync,
  lstatSync,
  mkdirSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import matter from "gray-matter";
import type { SkillResource } from "../../rest/generated";
import type { Agent } from "./agents";
import { SKILL_NAME_PATTERN } from "./bundled";
import { skillManifestHash } from "./hash";
import { readInstalledSkillFiles } from "./installed-files";

export interface InstalledPath {
  /** Absolute path written. */
  path: string;
  /** `canonical` = the source copy; `symlink`/`copy` = a per-agent target. */
  kind: "canonical" | "symlink" | "copy";
}

/** An agent target that could not be written, and why. */
export interface SkippedTarget {
  path: string;
  /** The filesystem error's message. */
  reason: string;
}

export interface InstallResult {
  /** Every path written, canonical first. */
  installed: InstalledPath[];
  skipped: SkippedTarget[];
}

/**
 * Write the skill's files to the canonical location and link it into each
 * detected agent's skills dir.
 */
export function installSkill({
  name,
  files,
  project = false,
  agents,
  home = homedir(),
  cwd = process.cwd(),
  symlink = defaultSymlink,
}: {
  /** Directory name under `skills/` (bundled skill name or slugified label). */
  name: string;
  /** The skill's whole file set, keyed by POSIX relative path. */
  files: Map<string, Uint8Array>;
  project?: boolean;
  agents: Agent[];
  home?: string;
  cwd?: string;
  /** Symlink implementation; overridden in tests to force the copy fallback. */
  symlink?: (target: string, path: string) => void;
}): InstallResult {
  // Guard the directory name before it reaches the destructive writeSkillDir
  // below: an empty or unsafe name would make `join(root, name)` collapse to
  // the skills root (path.join drops "") and rmSync would wipe the whole store,
  // and an unchecked name could traverse outside it.
  if (!SKILL_NAME_PATTERN.test(name)) {
    throw new Error(
      `Invalid skill name: ${name} (expected lowercase letters, digits, and hyphens)`,
    );
  }

  const canonicalDir = project
    ? join(cwd, ".agents", "skills", name)
    : join(home, ".agents", "skills", name);

  writeSkillDir(canonicalDir, files);
  const installed: InstalledPath[] = [
    { path: canonicalDir, kind: "canonical" },
  ];
  const skipped: SkippedTarget[] = [];

  // Skip any target that resolves to a path already written — the canonical dir
  // itself, or a dir several agents share (e.g. `.agents/skills` in project
  // mode).
  const seen = new Set([resolve(canonicalDir)]);

  for (const agent of agents) {
    const baseDir = project
      ? join(cwd, agent.projectSkillsDir)
      : agent.globalSkillsDir;
    const targetDir = join(baseDir, name);

    const key = resolve(targetDir);
    if (seen.has(key)) continue;
    seen.add(key);

    try {
      // No mkdir: an agent is only detected once its skills dir exists.
      rmSync(targetDir, { recursive: true, force: true });
      try {
        symlink(canonicalDir, targetDir);
        installed.push({ path: targetDir, kind: "symlink" });
      } catch (symlinkError) {
        // Any other failure — an unwritable dir, a read-only mount — would
        // defeat the copy too, so rethrow and report the symlink's own error.
        if (!symlinksUnsupported(symlinkError)) throw symlinkError;
        writeSkillDir(targetDir, files);
        installed.push({ path: targetDir, kind: "copy" });
      }
    } catch (error) {
      // A failed copy can leave part of a skill behind, which an agent would
      // still read. Leave the agent without it instead.
      try {
        rmSync(targetDir, { recursive: true, force: true });
      } catch {
        // best-effort
      }
      skipped.push({
        path: targetDir,
        reason: error instanceof Error ? error.message : String(error),
      });
    }
  }

  return { installed, skipped };
}

export interface UninstallResult {
  /** Every path removed, canonical first. */
  removed: string[];
  /**
   * Whether the canonical copy was removed. It is kept when an agent target
   * failed to be removed, so a re-run can still find and finish the skill.
   */
  canonicalRemoved: boolean;
  /** Agent targets left alone because they are not this skill's install. */
  kept: string[];
  /** Agent targets that could not be removed, and why. */
  skipped: SkippedTarget[];
}

/**
 * Remove an installed skill: the canonical copy and each agent's link to it.
 *
 * An agent target is removed only when it is a symlink to the canonical copy or
 * a copy with identical contents. Anything else (a skill the user put there
 * under the same name) is kept. Like install, per-agent failures are reported
 * as skipped, and the canonical copy is then kept so the skill stays
 * discoverable for a retry.
 */
export function uninstallSkill({
  name,
  project = false,
  agents,
  home = homedir(),
  cwd = process.cwd(),
}: {
  name: string;
  project?: boolean;
  agents: Agent[];
  home?: string;
  cwd?: string;
}): UninstallResult {
  // Same guard as installSkill: an unsafe name must never reach rmSync.
  if (!SKILL_NAME_PATTERN.test(name)) {
    throw new Error(
      `Invalid skill name: ${name} (expected lowercase letters, digits, and hyphens)`,
    );
  }

  const canonicalDir = project
    ? join(cwd, ".agents", "skills", name)
    : join(home, ".agents", "skills", name);
  const canonicalFiles = existsSync(canonicalDir)
    ? readInstalledSkillFiles(canonicalDir)
    : undefined;

  const removed: string[] = [];
  const kept: string[] = [];
  const skipped: SkippedTarget[] = [];
  const seen = new Set([resolve(canonicalDir)]);

  for (const agent of agents) {
    const baseDir = project
      ? join(cwd, agent.projectSkillsDir)
      : agent.globalSkillsDir;
    const targetDir = join(baseDir, name);

    const key = resolve(targetDir);
    if (seen.has(key)) continue;
    seen.add(key);

    try {
      const stat = lstatSync(targetDir, { throwIfNoEntry: false });
      if (!stat) continue;
      if (
        isOurInstall({
          targetDir,
          isLink: stat.isSymbolicLink(),
          canonicalDir,
          canonicalFiles,
        })
      ) {
        rmSync(targetDir, { recursive: true, force: true });
        removed.push(targetDir);
      } else {
        kept.push(targetDir);
      }
    } catch (error) {
      skipped.push({
        path: targetDir,
        reason: error instanceof Error ? error.message : String(error),
      });
    }
  }

  let canonicalRemoved = false;
  if (canonicalFiles && skipped.length === 0) {
    rmSync(canonicalDir, { recursive: true, force: true });
    removed.unshift(canonicalDir);
    canonicalRemoved = true;
  }

  return { removed, canonicalRemoved, kept, skipped };
}

function isOurInstall({
  targetDir,
  isLink,
  canonicalDir,
  canonicalFiles,
}: {
  targetDir: string;
  isLink: boolean;
  canonicalDir: string;
  canonicalFiles: Map<string, Uint8Array> | undefined;
}): boolean {
  if (isLink) {
    // A link that can't be resolved (dangling, or no canonical copy) is kept.
    try {
      return realpathSync(targetDir) === realpathSync(canonicalDir);
    } catch {
      return false;
    }
  }
  if (!canonicalFiles) return false;
  // A plain file or unreadable directory is not our install: keep it.
  try {
    if (!lstatSync(targetDir).isDirectory()) return false;
    return (
      skillManifestHash(readInstalledSkillFiles(targetDir)) ===
      skillManifestHash(canonicalFiles)
    );
  } catch {
    return false;
  }
}

/**
 * Whether the OS refuses symlinks outright: Windows without developer mode or
 * admin rights reports `EPERM`, filesystems without them `ENOSYS`.
 */
function symlinksUnsupported(error: unknown): boolean {
  const code = (error as { code?: unknown } | null)?.code;
  return code === "EPERM" || code === "ENOSYS";
}

function defaultSymlink(target: string, path: string): void {
  symlinkSync(target, path, "dir");
}

/**
 * (Over)write `files` into `dir`, clearing it first so a re-install drops files
 * removed upstream rather than leaving them behind.
 */
function writeSkillDir(dir: string, files: Map<string, Uint8Array>): void {
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  for (const [relPath, bytes] of files) {
    const dest = join(dir, ...relPath.split("/"));
    mkdirSync(dirname(dest), { recursive: true });
    writeFileSync(dest, bytes);
  }
}

/**
 * A directory name from a user-defined skill's label: lowercased, every run of
 * non-alphanumerics collapsed to a single `-`, and leading/trailing `-` trimmed.
 */
export function slugifyLabel(label: string): string {
  return label
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

/**
 * Turn a user-defined (platform) skill into an installable directory: a single
 * `SKILL.md` whose frontmatter carries the slug and description and whose body
 * is the skill's content. `matter.stringify` handles YAML-escaping the values.
 */
export function synthesizeUserSkill(skill: SkillResource): {
  name: string;
  files: Map<string, Uint8Array>;
} {
  const name = slugifyLabel(skill.label);
  if (!name) {
    // A label with no [a-z0-9] characters (e.g. emoji-only, or a script the
    // slug regex strips entirely) leaves nothing to name the directory after.
    throw new Error(
      `Cannot derive a skill directory name from label "${skill.label}"`,
    );
  }
  const markdown = matter.stringify(skill.content ?? "", {
    name,
    description: skill.description,
  });
  return {
    name,
    files: new Map([["SKILL.md", new TextEncoder().encode(markdown)]]),
  };
}
