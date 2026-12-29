/**
 * Test fixture: a local stand-in for the `main` and `beta` branches of the
 * skills repo. Each branch is a real `skills/` directory on disk, so commands
 * read it through the real catalog and file readers; only `getBundledRepo` is
 * replaced, and it records which branch each call asked for.
 *
 * Not a test file (no `*.test.ts` suffix) and not imported by the CLI.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { SkillsBranch } from "../../lib/constants";
import type { getBundledRepo } from "../../lib/skills/bundled-repo";

export const GA_SKILL = "ga-skill";
export const BETA_SKILL = "beta-skill";

/** A SKILL.md, with the Beta marker when `beta` is set. */
export function skillMd(
  name: string,
  { beta = false, body = "" }: { beta?: boolean; body?: string } = {},
): string {
  const marker = beta ? "metadata:\n  observe-status: beta\n" : "";
  return `---\nname: ${name}\ndescription: ${name} description\n${marker}---\n# ${name}\n${body}`;
}

/**
 * `main` holds the GA skill; `beta` holds the GA skill plus a Beta skill, as
 * the publishing side guarantees. `writeSkill` replaces one skill's SKILL.md on
 * a branch; `cleanup` removes the directories.
 */
export function createSkillBranches() {
  const root = mkdtempSync(join(tmpdir(), "skill-branches-"));

  const writeSkill = (branch: SkillsBranch, name: string, text: string) => {
    const dir = join(root, branch, "skills", name);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "SKILL.md"), text);
  };
  writeSkill("main", GA_SKILL, skillMd(GA_SKILL));
  writeSkill("beta", GA_SKILL, skillMd(GA_SKILL));
  writeSkill("beta", BETA_SKILL, skillMd(BETA_SKILL, { beta: true }));

  const branchesRead: SkillsBranch[] = [];
  const getBundledRepoFake: typeof getBundledRepo = (opts) => {
    const branch = opts?.branch ?? "main";
    branchesRead.push(branch);
    return Promise.resolve({
      skillsDir: join(root, branch, "skills"),
      etag: `"${branch}"`,
    });
  };

  return {
    getBundledRepo: getBundledRepoFake,
    branchesRead,
    writeSkill,
    cleanup: () => rmSync(root, { recursive: true, force: true }),
  };
}
