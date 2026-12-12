/**
 * Fetch Observe-curated ("bundled") skills from the public `observeinc/skills`
 * repo.
 *
 * A bundled skill is a whole directory — `skills/<name>/SKILL.md` plus any
 * `references/` files it links to. This initial implementation fetches only
 * the SKILL.md (a single raw GET) to unblock a near-term use case; it is not
 * the permanent shape and will grow to fetch the full skill directory.
 *
 * We fetch raw files directly rather than via the GitHub API to avoid its
 * 60 req/hr unauthenticated rate limit — see github-release.ts for the same
 * pattern.
 */
import { parseSkillMarkdown, type ParsedSkill } from "./parse";
import { githubSkillsRawBase, type SkillsBranch } from "../constants";

// A bundled skill's name is also its `skills/<name>/` directory name. Restrict
// the charset so a name is safe to interpolate into a fetch URL or a local
// filesystem path (no traversal). Shared with bundled-repo.ts.
export const SKILL_NAME_PATTERN = /^[a-z0-9-]+$/;

// A supporting file's relative path also maps into the fetch URL. Restrict the
// charset and reject leading `/` or `..` segments so it can only address a file
// inside the skill's own directory.
const SKILL_PATH_PATTERN = /^[A-Za-z0-9._/-]+$/;

/**
 * Fetch and parse a bundled skill's SKILL.md. Returns `null` when the skill
 * does not exist (404); throws on an invalid name, a non-ok response, or a
 * SKILL.md missing required frontmatter.
 */
export async function fetchBundledSkill(
  name: string,
  opts: { branch?: SkillsBranch; signal?: AbortSignal } = {},
): Promise<ParsedSkill | null> {
  if (!SKILL_NAME_PATTERN.test(name)) {
    throw new Error(
      `Invalid skill name: ${name} (expected lowercase letters, digits, and hyphens)`,
    );
  }

  const response = await fetch(`${rawBase(opts)}/${name}/SKILL.md`, {
    signal: opts.signal,
  });

  if (response.status === 404) {
    return null;
  }
  if (!response.ok) {
    throw new Error(
      `Failed to fetch bundled skill ${name}: HTTP ${String(response.status)}`,
    );
  }

  return parseSkillMarkdown(await response.text());
}

/**
 * Fetch one supporting file from a bundled skill's directory, addressed by its
 * relative path (e.g. `references/opal-logs.md`). Returns the raw file text, or
 * `null` when the file does not exist (404). Throws on an invalid name or
 * relative path, or on a non-ok, non-404 response.
 */
export async function fetchBundledSkillPath(
  name: string,
  relPath: string,
  opts: { branch?: SkillsBranch; signal?: AbortSignal } = {},
): Promise<string | null> {
  if (!SKILL_NAME_PATTERN.test(name)) {
    throw new Error(
      `Invalid skill name: ${name} (expected lowercase letters, digits, and hyphens)`,
    );
  }
  if (
    !SKILL_PATH_PATTERN.test(relPath) ||
    relPath.startsWith("/") ||
    relPath.split("/").includes("..")
  ) {
    throw new Error(`Invalid skill path: ${relPath}`);
  }

  const response = await fetch(`${rawBase(opts)}/${name}/${relPath}`, {
    signal: opts.signal,
  });

  if (response.status === 404) {
    return null;
  }
  if (!response.ok) {
    throw new Error(
      `Failed to fetch bundled skill file ${name}/${relPath}: HTTP ${String(response.status)}`,
    );
  }

  return await response.text();
}

function rawBase(opts: { branch?: SkillsBranch }) {
  return githubSkillsRawBase(opts.branch ?? "main");
}
