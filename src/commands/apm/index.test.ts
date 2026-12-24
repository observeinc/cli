import { describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { EXPERIMENTAL_ENV_VAR, isExperimental } from "../../lib/experimental";
import { apmRoutes } from "./index";
import { environmentsCommand } from "./environments";
import { invocationGraphCommand } from "./invocation-graph";
import { serviceAlertCommand } from "./service-alert";
import { serviceHealthCommand } from "./service-health";
import { serviceMonitorCommand } from "./service-monitor";
import { servicesCommand } from "./services";
import { traceLevelGraphCommand } from "./trace-level-graph";

const BIN = join(import.meta.dir, "../../bin.ts");

const experimentalNames = apmRoutes
  .getAllEntries()
  .filter((entry) => isExperimental(entry.target))
  .map((entry) => entry.name.original);

/**
 * Run `observe apm --help` in a fresh process. The route list is built at
 * import time from the environment, so only a new process can show what a user
 * without the env var sees. An empty HOME keeps the run independent of any
 * local config.
 */
async function runApmHelp({ experimental }: { experimental: boolean }) {
  const home = mkdtempSync(join(tmpdir(), "observe-apm-help-"));
  try {
    const inherited = Object.entries(process.env).filter(
      ([key]) => key !== EXPERIMENTAL_ENV_VAR,
    );
    const env = {
      ...Object.fromEntries(inherited),
      HOME: home,
      NO_COLOR: "1",
      ...(experimental ? { [EXPERIMENTAL_ENV_VAR]: "1" } : {}),
    };
    const child = Bun.spawn([process.execPath, BIN, "apm", "--help"], {
      env,
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, exitCode] = await Promise.all([
      new Response(child.stdout).text(),
      child.exited,
    ]);
    return { stdout, exitCode };
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
}

describe("apm routes", () => {
  test("the whole group is not experimental", () => {
    expect(isExperimental(apmRoutes)).toBe(false);
  });

  test("each command is not experimental", () => {
    expect(isExperimental(servicesCommand)).toBe(false);
    expect(isExperimental(environmentsCommand)).toBe(false);
    expect(isExperimental(invocationGraphCommand)).toBe(false);
  });

  test("the service-monitoring commands are experimental inside a visible group", () => {
    expect(isExperimental(serviceHealthCommand)).toBe(true);
    expect(isExperimental(serviceAlertCommand)).toBe(true);
    expect(isExperimental(serviceMonitorCommand)).toBe(true);
    expect(isExperimental(apmRoutes)).toBe(false);
  });

  test("trace-level-graph is experimental inside a visible group", () => {
    expect(isExperimental(traceLevelGraphCommand)).toBe(true);
    expect(experimentalNames).toContain("trace-level-graph");
  });
});

describe("apm --help", () => {
  test("lists every experimental route under the group", () => {
    expect(experimentalNames).toContain("service-health");
  });

  test("does not mention an experimental command without the env var", async () => {
    const { stdout, exitCode } = await runApmHelp({ experimental: false });
    expect(exitCode).toBe(0);
    expect(stdout).toContain("Read-only access to Application Performance");
    for (const name of experimentalNames) {
      expect(stdout).not.toContain(name);
    }
  });

  test("shows an experimental command once the env var is set", async () => {
    const { stdout, exitCode } = await runApmHelp({ experimental: true });
    expect(exitCode).toBe(0);
    for (const name of experimentalNames) {
      expect(stdout).toContain(name);
    }
  });
});
