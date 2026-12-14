import { beforeEach, describe, expect, mock, test } from "bun:test";
import { createMockContext, suppressAnsiColor } from "../../test-helpers";
import type { Agent } from "../../lib/skills/agents";
import type { UninstallResult } from "../../lib/skills/install-target";
import { uninstallSkills } from "./uninstall";

const HOME = "/fake/home";
const CWD = "/fake/repo";

const agents: Agent[] = [
  {
    name: "Claude Code",
    globalSkillsDir: `${HOME}/.claude/skills`,
    projectSkillsDir: ".claude/skills",
  },
];

let installed: string[];
let result: UninstallResult;
const detectAgentsFn = mock(() => agents);
const uninstallSkillFn = mock(
  (_args: { name: string; project?: boolean }): UninstallResult => result,
);

const deps = () => ({
  detectAgents: detectAgentsFn,
  uninstallSkill: uninstallSkillFn,
  listInstalledSkillNames: () => installed,
  home: HOME,
  cwd: CWD,
});

beforeEach(() => {
  detectAgentsFn.mockClear();
  uninstallSkillFn.mockClear();
  installed = ["observe-cli", "generate-opal"];
  result = { removed: [`${HOME}/.agents/skills/x`], kept: [], skipped: [] };
});

suppressAnsiColor();

describe("skill uninstall", () => {
  test("uninstalls each named skill once", async () => {
    const { context, stdout } = createMockContext();
    await uninstallSkills(
      context,
      {},
      ["observe-cli", "generate-opal", "observe-cli"],
      deps(),
    );

    expect(uninstallSkillFn).toHaveBeenCalledTimes(2);
    expect(stdout.join("")).toContain(
      "Uninstalled 2 skills: observe-cli, generate-opal.",
    );
  });

  test("passes --project through", async () => {
    const { context } = createMockContext();
    await uninstallSkills(context, { project: true }, ["observe-cli"], deps());
    expect(uninstallSkillFn.mock.calls[0]?.[0].project).toBe(true);
  });

  test("errors without a skill name", async () => {
    const { context, stderr, getExitCode } = createMockContext();
    await uninstallSkills(context, {}, [], deps());
    expect(getExitCode()).toBe(1);
    expect(stderr.join("")).toContain("no skill name given");
    expect(uninstallSkillFn).not.toHaveBeenCalled();
  });

  test("errors on an invalid name before touching anything", async () => {
    const { context, getExitCode } = createMockContext();
    await uninstallSkills(context, {}, ["../etc"], deps());
    expect(getExitCode()).toBe(1);
    expect(uninstallSkillFn).not.toHaveBeenCalled();
  });

  test("fails fast when a skill is not installed", async () => {
    const { context, stderr, getExitCode } = createMockContext();
    await uninstallSkills(context, {}, ["observe-cli", "nope"], deps());
    expect(getExitCode()).toBe(1);
    expect(stderr.join("")).toContain("Skill not installed: nope");
    expect(uninstallSkillFn).not.toHaveBeenCalled();
  });

  test("warns about agent copies it left alone", async () => {
    result = {
      removed: [],
      kept: [`${HOME}/.claude/skills/observe-cli`],
      skipped: [],
    };
    const { context, stdout } = createMockContext();
    await uninstallSkills(context, {}, ["observe-cli"], deps());
    expect(stdout.join("")).toContain("~/.claude/skills/observe-cli");
  });
});
