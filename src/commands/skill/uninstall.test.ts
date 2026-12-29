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
  isInstalled: (dir: string) => installed.some((n) => dir.endsWith(`/${n}`)),
  home: HOME,
  cwd: CWD,
});

beforeEach(() => {
  detectAgentsFn.mockClear();
  uninstallSkillFn.mockClear();
  installed = ["observe-cli", "generate-opal"];
  result = {
    removed: [`${HOME}/.agents/skills/x`],
    canonicalRemoved: true,
    kept: [],
    skipped: [],
  };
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
      canonicalRemoved: true,
      kept: [`${HOME}/.claude/skills/observe-cli`],
      skipped: [],
    };
    const { context, stdout } = createMockContext();
    await uninstallSkills(context, {}, ["observe-cli"], deps());
    expect(stdout.join("")).toContain("~/.claude/skills/observe-cli");
  });

  test("exits non-zero and does not report removal when an agent dir was skipped", async () => {
    result = {
      removed: [],
      canonicalRemoved: false,
      kept: [],
      skipped: [
        { path: `${HOME}/.claude/skills/observe-cli`, reason: "EACCES" },
      ],
    };
    const { context, stdout, stderr, getExitCode } = createMockContext();
    await uninstallSkills(context, {}, ["observe-cli"], deps());

    expect(getExitCode()).toBe(1);
    expect(stdout.join("")).not.toContain("Uninstalled");
    expect(stderr.join("")).toContain("observe-cli not fully removed");
  });

  test("keeps going when one skill throws and reports it", async () => {
    uninstallSkillFn.mockImplementationOnce(() => {
      throw new Error("boom");
    });
    const { context, stdout, stderr, getExitCode } = createMockContext();
    await uninstallSkills(
      context,
      {},
      ["observe-cli", "generate-opal"],
      deps(),
    );

    expect(uninstallSkillFn).toHaveBeenCalledTimes(2);
    expect(getExitCode()).toBe(1);
    expect(stdout.join("")).toContain("Uninstalled 1 skill: generate-opal.");
    expect(stderr.join("")).toContain("observe-cli (boom)");
  });

  test("warns that upgrade reinstalls mandatory skills", async () => {
    const { context, stdout } = createMockContext();
    await uninstallSkills(context, {}, ["observe-cli"], deps());
    expect(stdout.join("")).toContain(
      "observe-cli will be reinstalled by 'observe cli upgrade'",
    );
  });

  test("does not warn about upgrade reinstalling with --project", async () => {
    const { context, stdout } = createMockContext();
    await uninstallSkills(context, { project: true }, ["observe-cli"], deps());
    expect(stdout.join("")).not.toContain("reinstalled");
  });
});
