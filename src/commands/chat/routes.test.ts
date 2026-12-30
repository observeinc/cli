import { expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { config } from "./fixtures";

function runCli({
  enabled,
  args,
  captureRequestIn,
}: {
  enabled: boolean;
  args: string[];
  captureRequestIn?: string;
}) {
  const result = Bun.spawnSync({
    cwd: new URL("../../../", import.meta.url).pathname,
    cmd: [
      process.execPath,
      "--no-env-file",
      "-e",
      `
        import { run } from "@stricli/core";
        import { app } from "./src/app.ts";
        import { buildContext } from "./src/context.ts";
        import { saveConfig } from "./src/lib/config.ts";
        if (${captureRequestIn !== undefined}) {
          saveConfig(${JSON.stringify(config)});
          globalThis.fetch = async (input) => {
            process.stderr.write(String(input) + "\\n");
            return Response.json({ chats: [], meta: { totalCount: 0 } });
          };
        } else {
          globalThis.fetch = () => { throw new Error("Unexpected network request"); };
        }
        await run(app, ${JSON.stringify(args)}, buildContext(process));
      `,
    ],
    env: {
      ...process.env,
      OBSERVE_CLI_EXPERIMENTAL: enabled ? "1" : "",
      ...(captureRequestIn
        ? {
            HOME: captureRequestIn,
            USERPROFILE: captureRequestIn,
            OBSERVE_PROFILE: "",
          }
        : {}),
    },
  });
  return {
    exitCode: result.exitCode,
    stdout: result.stdout.toString(),
    stderr: result.stderr.toString(),
  };
}

test("chat and its commands are only visible in help when opted in", () => {
  const hidden = runCli({ enabled: false, args: ["--help"] });
  expect(hidden.exitCode).toBe(0);
  expect(hidden.stdout).not.toMatch(/^\s+chat\s/m);

  const visible = runCli({ enabled: true, args: ["--help"] });
  expect(visible.exitCode).toBe(0);
  expect(visible.stdout).toMatch(/^\s+chat\s+.*\[experimental\]/m);

  const help = runCli({ enabled: true, args: ["chat", "--help"] });
  expect(help.exitCode).toBe(0);
  for (const command of ["list", "search", "view"]) {
    expect(help.stdout).toMatch(
      new RegExp(`^\\s+${command}\\s+.*\\[experimental\\]`, "m"),
    );
  }
});

for (const args of [["list"], ["search"], ["view", "chat-1"]]) {
  test(`chat ${args[0]} refuses execution without the CLI gate`, () => {
    const result = runCli({ enabled: false, args: ["chat", ...args] });
    expect(result.exitCode).toBe(1);
    expect(result.stderr).toContain("OBSERVE_CLI_EXPERIMENTAL=1");
    expect(result.stderr).not.toContain("Unexpected network request");
  });
}

for (const args of [
  ["list", "--limit=-1"],
  ["search", "--offset=1.5"],
  ["view", "chat-1", "--max-messages=no"],
]) {
  test(`chat ${args[0]} validates ${args.at(-1)}`, () => {
    const result = runCli({ enabled: true, args: ["chat", ...args] });
    expect(result.exitCode).not.toBe(0);
    expect(result.stderr).toContain("non-negative integer");
  });
}

test("CLI pagination reaches the REST URL without rounding int64 values", () => {
  const home = mkdtempSync(join(tmpdir(), "observe-chat-pagination-"));
  try {
    for (const [command, limit, offset] of [
      ["list", "0", "9223372036854775807"],
      ["search", "9223372036854775807", "9007199254740993"],
      ["list", "25", "37"],
    ] as const) {
      const { exitCode, stderr } = runCli({
        enabled: true,
        args: ["chat", command, "--limit", limit, "--offset", offset, "--json"],
        captureRequestIn: home,
      });
      expect(exitCode).toBe(0);
      const params = new URL(stderr.trim()).searchParams;
      expect(Object.fromEntries(params)).toEqual({
        ...(command === "search" ? { scope: "All" } : {}),
        limit,
        offset,
      });
    }
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});
