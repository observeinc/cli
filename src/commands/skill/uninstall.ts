import { defineCommand } from "../../lib/stricli-wrappers";
import { homedir } from "node:os";
import { join } from "node:path";
import type { LocalContext } from "../../context";
import { detectAgents } from "../../lib/skills/agents";
import { SKILL_NAME_PATTERN } from "../../lib/skills/bundled";
import { listInstalledSkillNames } from "../../lib/skills/installed-files";
import { uninstallSkill } from "../../lib/skills/install-target";
import { formatApiError } from "../../lib/format-error";
import { displayPath, warnSkippedTargets, type PathContext } from "./report";

interface UninstallSkillFlags {
  project?: boolean;
}

export interface UninstallSkillDeps {
  detectAgents?: typeof detectAgents;
  uninstallSkill?: typeof uninstallSkill;
  listInstalledSkillNames?: (canonicalRoot: string) => string[];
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
    listInstalledSkillNames: listInstalledNamesImpl = listInstalledSkillNames,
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
    const installed = new Set(listInstalledNamesImpl(canonicalRoot));

    // Fail fast on any name that isn't installed rather than a partial removal.
    const notInstalled = requested.filter((n) => !installed.has(n));
    if (notInstalled.length > 0) {
      const s = notInstalled.length === 1 ? "" : "s";
      fail(`Skill${s} not installed: ${notInstalled.join(", ")}`);
      return;
    }

    const agents = detectAgentsImpl(paths);
    const kept: string[] = [];
    const skipped = [];
    for (const name of requested) {
      const result = uninstallSkillImpl({ name, project, agents, home, cwd });
      kept.push(...result.kept);
      skipped.push(...result.skipped);
    }

    const noun = requested.length === 1 ? "skill" : "skills";
    writer.write(
      `Uninstalled ${requested.length} ${noun}: ${requested.join(", ")}.`,
    );
    if (kept.length > 0) {
      writer.warn(
        `Left ${kept.length} agent ${kept.length === 1 ? "copy" : "copies"} that ` +
          `differ from the installed skill:\n` +
          kept.map((p) => `    ${displayPath(p, paths)}`).join("\n"),
      );
    }
    warnSkippedTargets(writer, skipped, paths);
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
