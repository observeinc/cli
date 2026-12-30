import { describe, expect, test } from "bun:test";

describe("isTelemetryEnabled", () => {
  test("returns false when no token/url are baked in (dev build)", async () => {
    const { isTelemetryEnabled } = await import("./telemetry");
    expect(isTelemetryEnabled()).toBe(false);
  });

  test("returns true when a release build has a token and collect URL", async () => {
    const { isTelemetryEnabled } = await import("./telemetry");
    expect(
      isTelemetryEnabled({
        env: {},
        token: "token",
        collectUrl: "https://collect.example",
      }),
    ).toBe(true);
  });

  test("OBSERVE_DISABLE_TELEMETRY disables telemetry in a release build", async () => {
    const { isTelemetryEnabled } = await import("./telemetry");
    expect(
      isTelemetryEnabled({
        env: { OBSERVE_DISABLE_TELEMETRY: "1" },
        token: "token",
        collectUrl: "https://collect.example",
      }),
    ).toBe(false);
  });
});

describe("withTelemetry", () => {
  test("runs callback with undefined span when telemetry is disabled", async () => {
    const { withTelemetry } = await import("./telemetry");
    let receivedSpan: unknown = "not-called";
    await withTelemetry(["dataset", "list"], (span) => {
      receivedSpan = span;
    });
    expect(receivedSpan).toBeUndefined();
  });

  test("propagates callback return value", async () => {
    const { withTelemetry } = await import("./telemetry");
    const result = await withTelemetry(["test"], () => 42);
    expect(result).toBe(42);
  });

  test("propagates errors from callback", async () => {
    const { withTelemetry } = await import("./telemetry");
    expect(() =>
      withTelemetry(["test"], () => {
        throw new Error("test error");
      }),
    ).toThrow("test error");
  });
});

describe("identityAttributes", () => {
  test("includes cli.caller when a caller is set", async () => {
    const { identityAttributes } = await import("./telemetry");
    expect(identityAttributes("claude-code", undefined)).toEqual({
      "cli.caller": "claude-code",
    });
  });

  test("includes cli.caller_session_id when a session id is present", async () => {
    const { identityAttributes } = await import("./telemetry");
    expect(identityAttributes("cursor", "sess-1")).toEqual({
      "cli.caller": "cursor",
      "cli.caller_session_id": "sess-1",
    });
  });

  test("omits all attributes when caller and session id are absent", async () => {
    const { identityAttributes } = await import("./telemetry");
    expect(identityAttributes(undefined, undefined)).toEqual({});
  });

  test("includes only cli.caller when a session id is absent", async () => {
    const { identityAttributes } = await import("./telemetry");
    expect(identityAttributes("codex", undefined)).toEqual({
      "cli.caller": "codex",
    });
  });

  test("includes only the session id when caller is absent", async () => {
    const { identityAttributes } = await import("./telemetry");
    expect(identityAttributes(undefined, "sess-2")).toEqual({
      "cli.caller_session_id": "sess-2",
    });
  });
});

describe("commandNameFromArgv", () => {
  test("joins the resolved command path with dots", async () => {
    const { commandNameFromArgv } = await import("./telemetry");
    expect(commandNameFromArgv(["dataset", "list"])).toBe("dataset.list");
  });

  test("stops at the first flag (the --help case)", async () => {
    const { commandNameFromArgv } = await import("./telemetry");
    expect(commandNameFromArgv(["tag-value", "list", "--help"])).toBe(
      "tag-value.list",
    );
  });

  test("stops before positional values so they never enter the span name", async () => {
    const { commandNameFromArgv } = await import("./telemetry");
    expect(commandNameFromArgv(["dataset", "view", "41007655"])).toBe(
      "dataset.view",
    );
    expect(
      commandNameFromArgv(["dataset", "view", "o:41007655", "--help"]),
    ).toBe("dataset.view");
  });

  test("returns the single leading token for a top-level command", async () => {
    const { commandNameFromArgv } = await import("./telemetry");
    expect(commandNameFromArgv(["query", "--input", "x"])).toBe("query");
  });

  test("falls back to 'cli' when argv is empty or flags-first", async () => {
    const { commandNameFromArgv } = await import("./telemetry");
    expect(commandNameFromArgv([])).toBe("cli");
    expect(commandNameFromArgv(["--help"])).toBe("cli");
  });
});

describe("redactArgv", () => {
  for (const argumentsAfterCommand of [
    ["audit", "--resolve", "/home/private/project"],
    ["audit", "--app", "apps/private", "/home/private/project"],
    ["audit", "/home/private/project"],
    ["audit", "--app=apps/private", "--", "-private"],
    ["audit", "--exclude", "private/legacy", "/home/private/project"],
    ["audit", "--exclude=private/legacy", "/home/private/project"],
    [
      "audit",
      "--manifest",
      "/private/catalog.yml",
      "--format",
      "json",
      "private",
    ],
  ])
    test(`redacts instrumentation values: ${argumentsAfterCommand.join(" ")}`, async () => {
      const { redactArgv } = await import("./telemetry");
      const output = redactArgv(["instrumentation", ...argumentsAfterCommand]);
      expect(output.join(" ")).not.toContain("private");
      expect(output).toContain("<PROJECT_PATH>");
    });

  test("project basenames never become telemetry command names", async () => {
    const { commandNameFromArgv } = await import("./telemetry");
    expect(commandNameFromArgv(["instrumentation", "audit", "private"])).toBe(
      "instrumentation.audit",
    );
  });
  test("redacts --token value (space-separated)", async () => {
    const { redactArgv } = await import("./telemetry");
    expect(
      redactArgv(["auth", "configure", "--token", "sk_live_abc123"]),
    ).toEqual(["auth", "configure", "--token", "<REDACTED>"]);
  });

  test("redacts --token value (equals form)", async () => {
    const { redactArgv } = await import("./telemetry");
    expect(redactArgv(["auth", "configure", "--token=sk_live_abc123"])).toEqual(
      ["auth", "configure", "--token=<REDACTED>"],
    );
  });

  test("redacts the positional path for instrumentation audit", async () => {
    const { redactArgv } = await import("./telemetry");
    expect(
      redactArgv(["instrumentation", "audit", "/home/me/secret-repo"]),
    ).toEqual(["instrumentation", "audit", "<PROJECT_PATH>"]);
  });

  test("does not treat a flag as the instrumentation audit path", async () => {
    const { redactArgv } = await import("./telemetry");
    expect(redactArgv(["instrumentation", "audit", "--json"])).toEqual([
      "instrumentation",
      "audit",
      "--json",
    ]);
  });

  test("leaves sensitive flag at end of argv (no value) unchanged", async () => {
    const { redactArgv } = await import("./telemetry");
    expect(redactArgv(["cmd", "--token"])).toEqual(["cmd", "--token"]);
  });

  test("redacts --gql-token value (space-separated)", async () => {
    const { redactArgv } = await import("./telemetry");
    expect(
      redactArgv([
        "datasource",
        "generate-stack-url",
        "--gql-token",
        "sk_live_abc123",
      ]),
    ).toEqual([
      "datasource",
      "generate-stack-url",
      "--gql-token",
      "<REDACTED>",
    ]);
  });

  test("redacts user PII flags (space-separated and equals forms)", async () => {
    const { redactArgv } = await import("./telemetry");
    expect(
      redactArgv([
        "user",
        "create",
        "--email",
        "ada@example.com",
        "--label",
        "Ada Lovelace",
        "--sign-in-method",
        "Sso",
        "--sso-method",
        "Saml",
        "--sso-identity",
        "ada@idp",
        "--json",
      ]),
    ).toEqual([
      "user",
      "create",
      "--email",
      "<REDACTED>",
      "--label",
      "<REDACTED>",
      "--sign-in-method",
      "Sso",
      "--sso-method",
      "Saml",
      "--sso-identity",
      "<REDACTED>",
      "--json",
    ]);

    expect(
      redactArgv([
        "user",
        "create",
        "--email=ada@example.com",
        "--label=Ada Lovelace",
        "--ssoIdentity=ada@idp",
      ]),
    ).toEqual([
      "user",
      "create",
      "--email=<REDACTED>",
      "--label=<REDACTED>",
      "--ssoIdentity=<REDACTED>",
    ]);
  });

  test("does not redact --label on non-user commands", async () => {
    const { redactArgv } = await import("./telemetry");
    expect(
      redactArgv(["source-dataset", "create", "--label", "Logs/checkout"]),
    ).toEqual(["source-dataset", "create", "--label", "Logs/checkout"]);
  });
});

describe("chat argv redaction", () => {
  const R = "<REDACTED>";

  test("search redacts query and every filter flag, both forms", async () => {
    const { redactArgv } = await import("./telemetry");
    expect(
      redactArgv([
        "chat",
        "search",
        "payment timeout",
        "--start-time",
        "2026-01-01",
        "--end-time=2026-01-02",
        "--alert-id",
        "a1",
        "--monitor-id=m1",
        "--service",
        "checkout",
        "--limit",
        "5",
        "--offset=10",
        "--max-messages",
        "3",
        "--format",
        "json",
        "--all",
        "--json",
      ]),
    ).toEqual([
      "chat",
      "search",
      R,
      "--start-time",
      R,
      `--end-time=${R}`,
      "--alert-id",
      R,
      `--monitor-id=${R}`,
      "--service",
      R,
      "--limit",
      R,
      `--offset=${R}`,
      "--max-messages",
      R,
      "--format",
      R,
      "--all",
      "--json",
    ]);
  });

  test("view redacts the chat id; trailing value flag and -- handled", async () => {
    const { redactArgv } = await import("./telemetry");
    expect(redactArgv(["chat", "view", "chat-123"])).toEqual([
      "chat",
      "view",
      R,
    ]);
    expect(redactArgv(["chat", "list", "--service"])).toEqual([
      "chat",
      "list",
      "--service",
    ]);
    expect(redactArgv(["chat", "search", "--", "a", "--b"])).toEqual([
      "chat",
      "search",
      "--",
      R,
      R,
    ]);
    expect(redactArgv(["chat", "view", "--unknown", "x", "id"])).toEqual([
      "chat",
      "view",
      R,
      R,
      R,
    ]);
    expect(redactArgv(["chat", "list", "--startTime", "t"])).toEqual([
      "chat",
      "list",
      "--startTime",
      R,
    ]);
    expect(
      redactArgv(["--my secret", "--service=pay", "--json", "chat", "list"]),
    ).toEqual([R, `--service=${R}`, "--json", "chat", "list"]);
    // A quoted search text can look like a flag.
    expect(
      redactArgv(["chat", "search", "--my secret text", "--a=secret"]),
    ).toEqual(["chat", "search", R, R]);
    expect(redactArgv(["chat", "search", "--startTime=t", "x"])).toEqual([
      "chat",
      "search",
      `--startTime=${R}`,
      R,
    ]);
  });

  test.each([
    [
      ["--service", "pay", "chat", "search", "secret"],
      ["--service", R, "chat", "search", R],
    ],
    [
      ["-h", "x", "chat", "search", "secret"],
      [R, R, "chat", "search", R],
    ],
    [
      ["--service", "pay", "--limit", "5", "chat", "search", "secret"],
      ["--service", R, "--limit", R, "chat", "search", R],
    ],
    [
      ["help", "--service", "pay", "chat", "view", "secret"],
      ["help", "--service", R, "chat", "view", R],
    ],
  ])("a flag with a separate value before chat: %j", async (argv, expected) => {
    const { redactArgv, commandNameFromArgv } = await import("./telemetry");
    expect(redactArgv(argv)).toEqual(expected);
    expect(commandNameFromArgv(argv)).toBe(`chat.${expected.at(-2)}`);
  });

  test("a flag value that looks like a flag is redacted", async () => {
    const { redactArgv } = await import("./telemetry");
    expect(
      redactArgv(["chat", "search", "--service", "--internal-name", "x"]),
    ).toEqual(["chat", "search", "--service", R, R]);
    expect(redactArgv(["--token=SECRET", "chat", "list"])).toEqual([
      R,
      "chat",
      "list",
    ]);
  });

  test.each([
    [["dashboard", "list", "--limit", "5"], "dashboard.list"],
    [["dashboard", "list", "--match", "chat"], "dashboard.list"],
    [["help", "docs", "--query", "chat"], "help.docs"],
  ])("non-chat argv is unchanged: %j", async (argv, name) => {
    const { redactArgv, commandNameFromArgv } = await import("./telemetry");
    expect(redactArgv(argv)).toEqual(argv);
    expect(commandNameFromArgv(argv)).toBe(name);
  });

  test("chat command name never includes values", async () => {
    const { commandNameFromArgv, setCommandSpanName } =
      await import("./telemetry");
    expect(commandNameFromArgv(["chat", "search", "timeout"])).toBe(
      "chat.search",
    );
    expect(commandNameFromArgv(["chat", "bogus"])).toBe("chat");
    expect(commandNameFromArgv(["chat"])).toBe("chat");
    const names: string[] = [];
    setCommandSpanName(
      {
        updateName: (n: string) => names.push(n),
        setAttribute: () => undefined,
      } as never,
      "chat.search.timeout",
    );
    expect(names).toEqual(["chat.search"]);
  });

  test("chat is detected as the first non-flag token", async () => {
    const { redactArgv, commandNameFromArgv } = await import("./telemetry");
    expect(redactArgv(["--help", "chat", "search", "secret"])).toEqual([
      "--help",
      "chat",
      "search",
      "<REDACTED>",
    ]);
    expect(commandNameFromArgv(["--help", "chat", "search", "secret"])).toBe(
      "chat.search",
    );
  });

  test("chat is detected after the help command", async () => {
    const { redactArgv, commandNameFromArgv } = await import("./telemetry");
    expect(redactArgv(["help", "chat", "search", "checkout latency"])).toEqual([
      "help",
      "chat",
      "search",
      "<REDACTED>",
    ]);
    expect(commandNameFromArgv(["help", "chat", "search", "checkout"])).toBe(
      "chat.search",
    );
    expect(redactArgv(["--json", "help", "chat", "view", "abc-123"])).toEqual([
      "--json",
      "help",
      "chat",
      "view",
      "<REDACTED>",
    ]);
    expect(
      redactArgv(["help", "--json", "help", "chat", "search", "checkout"]),
    ).toEqual(["help", "--json", "help", "chat", "search", "<REDACTED>"]);
    expect(
      commandNameFromArgv(["help", "help", "chat", "search", "checkout"]),
    ).toBe("chat.search");
    expect(redactArgv(["help", "dashboard", "list"])).toEqual([
      "help",
      "dashboard",
      "list",
    ]);
    expect(commandNameFromArgv(["help", "dashboard", "list"])).toBe(
      "help.dashboard.list",
    );
  });
});
