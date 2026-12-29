import { defineCommand } from "../../lib/stricli-wrappers";
import { homedir } from "node:os";
import { existsSync } from "node:fs";
import { join } from "node:path";
import type { LocalContext } from "../../context";
import { detectAgents } from "../../lib/skills/agents";
import { SKILL_NAME_PATTERN } from "../../lib/skills/bundled";
import { MANDATORY_SKILLS } from "../../lib/constants";
import {
  uninstallSkill,
  type SkippedTarget,
} from "../../lib/skills/install-target";
import { formatApiError } from "../../lib/format-error";
import { displayPath, warnSkippedTargets, type PathContext } from "./report";

interface UninstallSkillFlags {
  project?: boolean;
}

export interface UninstallSkillDeps {
  detectAgents?: typeof detectAgents;
  uninstallSkill?: typeof uninstallSkill;
  isInstalled?: (canonicalDir: string) => boolean;
  home?: string;
  cwd?: string;
}

export async function uninstall(
  this: LocalContext,
  flags: UninstallSkillFlags,
  ...skills: string[]
): Promise<void> {
  await uninstallSkills(this, flags, skills);
}

export async function uninstallSkills(
  ctx: LocalContext,
  flags: UninstallSkillFlags,
  skills: string[],
  deps: UninstallSkillDeps = {},
): Promise<void> {
  const {
    detectAgents: detectAgentsImpl = detectAgents,
    uninstallSkill: uninstallSkillImpl = uninstallSkill,
    isInstalled = existsSync,
  } = deps;
  const { process, writer } = ctx;
  const home = deps.home ?? homedir();
  const cwd = deps.cwd ?? process.cwd();
  const project = flags.project === true;
  const paths: PathContext = { home, cwd, project };

  const fail = (detail: string) => {
    writer.error(`Error: Could not uninstall skills: ${detail}`);
    process.exitCode = 1;
  };

  // Drop duplicate names so a skill isn't removed (and printed) twice.
  const requested = [...new Set(skills)];
  if (requested.length === 0) {
    fail("no skill name given");
    return;
  }

  const invalid = requested.filter((n) => !SKILL_NAME_PATTERN.test(n));
  if (invalid.length > 0) {
    fail(`invalid skill name: ${invalid.join(", ")}`);
    return;
  }

  try {
    const canonicalRoot = join(project ? cwd : home, ".agents", "skills");

    // Fail fast on any name that isn't installed rather than a partial removal.
    const notInstalled = requested.filter(
      (n) => !isInstalled(join(canonicalRoot, n)),
    );
    if (notInstalled.length > 0) {
      const s = notInstalled.length === 1 ? "" : "s";
      fail(`Skill${s} not installed: ${notInstalled.join(", ")}`);
      return;
    }

    const agents = detectAgentsImpl(paths);
    const done: string[] = [];
    const incomplete: string[] = [];
    const failed: string[] = [];
    const kept: string[] = [];
    const skipped: SkippedTarget[] = [];
    for (const name of requested) {
      try {
        const result = uninstallSkillImpl({ name, project, agents, home, cwd });
        kept.push(...result.kept);
        skipped.push(...result.skipped);
        (result.canonicalRemoved ? done : incomplete).push(name);
      } catch (error) {
        failed.push(`${name} (${await formatApiError(error)})`);
      }
    }

    if (done.length > 0) {
      const noun = done.length === 1 ? "skill" : "skills";
      writer.write(`Uninstalled ${done.length} ${noun}: ${done.join(", ")}.`);
    }
    if (kept.length > 0) {
      writer.warn(
        `Left ${kept.length} agent ${kept.length === 1 ? "copy" : "copies"} that ` +
          `differ from the installed skill:\n` +
          kept.map((p) => `    ${displayPath(p, paths)}`).join("\n"),
      );
    }
    warnSkippedTargets(writer, skipped, paths);

    // Upgrade only reinstalls into the global store, never a --project one.
    const mandatory = project
      ? []
      : done.filter((n) => (MANDATORY_SKILLS as readonly string[]).includes(n));
    if (mandatory.length > 0) {
      writer.warn(
        `${mandatory.join(", ")} will be reinstalled by 'observe cli upgrade'.`,
      );
    }
    if (incomplete.length > 0) {
      fail(
        `${incomplete.join(", ")} not fully removed: some agent directories ` +
          `could not be cleaned, so the skill was kept. Fix permissions and re-run.`,
      );
    }
    if (failed.length > 0) fail(failed.join("; "));
  } catch (error) {
    fail(await formatApiError(error));
  }
}

export const uninstallCommand = defineCommand({
  loader: async () => uninstall,
  parameters: {
    positional: {
      kind: "array",
      parameter: {
        placeholder: "name",
        brief: "Skill name(s) to uninstall",
        parse: String,
      },
    },
    flags: {
      project: {
        kind: "boolean",
        brief:
          "Use repo-local canonical dir (./.agents/skills) instead of global",
        optional: true,
      },
    },
    aliases: {},
  },
  docs: {
    brief: "Uninstall AI agent skills from your coding agents",
  },
});
