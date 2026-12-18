import { describe, expect, test } from "bun:test";
import { run } from "@stricli/core";
import { app } from "../../app";
import { buildContext } from "../../context";

/**
 * Run the real app against a fake process so stricli's own argument errors are
 * observable. A rejected invocation never reaches a command loader, so no
 * config, network, or experimental gate is involved.
 */
async function runCli(args: string[]) {
  let stderr = "";
  const fakeProcess = {
    stdout: { write: () => true },
    stderr: {
      write: (text: string) => {
        stderr += text;
        return true;
      },
    },
    env: {},
    exitCode: undefined as number | undefined,
  } as unknown as NodeJS.Process;
  await run(app, args, buildContext(fakeProcess));
  return { stderr, exitCode: fakeProcess.exitCode };
}

const IDENTITY = [
  "--service-name",
  "checkout",
  "--environment",
  "prod",
  "--service-namespace",
  "shop",
];

function without(flag: string): string[] {
  const index = IDENTITY.indexOf(flag);
  return IDENTITY.filter((_, i) => i !== index && i !== index + 1);
}

// Every command that spreads `serviceIdentityFlags` is checked against the
// same rules.
describe.each([["service-alert"], ["service-monitor"]])(
  "apm %s list shared service-identity flags",
  (command) => {
    test.each([
      ["--service-name", "service-name"],
      ["--environment", "environment"],
      ["--service-namespace", "service-namespace"],
    ])("rejects a missing %s before any API call", async (flag, flagName) => {
      const { stderr, exitCode } = await runCli([
        "apm",
        command,
        "list",
        ...without(flag),
      ]);
      expect(exitCode).not.toBe(0);
      expect(stderr).toContain(flagName);
    });

    test("rejects an unknown --service-type", async () => {
      const { stderr, exitCode } = await runCli([
        "apm",
        command,
        "list",
        ...IDENTITY,
        "--service-type",
        "Bogus",
      ]);
      expect(exitCode).not.toBe(0);
      expect(stderr).toContain("Bogus");
    });

    test("rejects --service-type All", async () => {
      const { stderr, exitCode } = await runCli([
        "apm",
        command,
        "list",
        ...IDENTITY,
        "--service-type",
        "All",
      ]);
      expect(exitCode).not.toBe(0);
      expect(stderr).toContain("All");
    });

    test("rejects a --sort field the command does not list", async () => {
      const { stderr, exitCode } = await runCli([
        "apm",
        command,
        "list",
        ...IDENTITY,
        "--sort",
        "bogusField",
      ]);
      expect(exitCode).not.toBe(0);
      expect(stderr).toContain("bogusField");
    });

    test("rejects a --sort field named twice in a comma list", async () => {
      const { stderr, exitCode } = await runCli([
        "apm",
        command,
        "list",
        ...IDENTITY,
        "--sort",
        "id,-id",
      ]);
      expect(exitCode).not.toBe(0);
      expect(stderr).toContain("appears more than once");
    });
  },
);
