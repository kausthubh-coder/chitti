import { expect, test } from "bun:test";
import { composioRequest, composioResponse, providerResult, toolkitLists, toolResult } from "./composio.fixture.ts";
import { httpComposio } from "./composio.ts";

const inventory = [
  {
    integration: "gmail",
    id: "gmail_personal",
    alias: "personal",
    status: "active",
    user_info: { email: "personal@example.test" },
  },
  {
    integration: "gmail",
    id: "gmail_school",
    alias: "school",
    status: "active",
    user_info: { email: "school@example.test" },
  },
  { integration: "github", id: "github_1", status: "failed", user_info: { login: "friend", name: "Friend" } },
];

test("lists provider status and identity without copying data outside the account fields", async () => {
  const accounts = httpComposio("https://fixture.test/mcp", "fixture-key", (async (url, init) => {
    const req = new Request(url, init);
    expect(req.headers.get("x-consumer-api-key")).toBe("fixture-key");
    return toolkitLists(await composioRequest(req), inventory);
  }) as typeof fetch);
  expect(await accounts.connections(["gmail", "github"])).toEqual([
    {
      id: "gmail_personal",
      name: "personal",
      integration: "gmail",
      identityLabel: "personal@example.test",
      lastHealth: { status: "active", checkedAt: expect.any(Number) },
    },
    {
      id: "gmail_school",
      name: "school",
      integration: "gmail",
      identityLabel: "school@example.test",
      lastHealth: { status: "active", checkedAt: expect.any(Number) },
    },
    {
      id: "github_1",
      name: "github_1",
      integration: "github",
      identityLabel: "friend",
      lastHealth: { status: "failed", checkedAt: expect.any(Number) },
    },
  ]);
});

test("search and schema lookup only return tools of the requested toolkit", async () => {
  const schema = { type: "object", properties: { query: { type: "string" } } };
  const accounts = httpComposio("https://fixture.test/mcp", "fixture-key", (async (url, init) => {
    const req = await composioRequest(new Request(url, init));
    const schemas = {
      GMAIL_FETCH_EMAILS: {
        toolkit: "GMAIL",
        tool_slug: "GMAIL_FETCH_EMAILS",
        description: "Read the mailbox.",
        input_schema: schema,
      },
    };
    if (req.params.name === "COMPOSIO_GET_TOOL_SCHEMAS") {
      expect(req.params.arguments).toEqual({ tool_slugs: ["GMAIL_FETCH_EMAILS"] });
      return composioResponse(req, providerResult({ tool_schemas: schemas }));
    }
    expect(req.params.name).toBe("COMPOSIO_SEARCH_TOOLS");
    expect(req.params.arguments).toEqual({
      queries: [{ use_case: "Use only the gmail toolkit to read mail" }],
      session: { generate_id: true },
      search_strategy: "tool_search",
    });
    return composioResponse(
      req,
      providerResult({
        results: [
          {
            primary_tool_slugs: ["GMAIL_FETCH_EMAILS", "GITHUB_LIST_ISSUES"],
            related_tool_slugs: ["COMPOSIO_MANAGE_CONNECTIONS"],
          },
        ],
        tool_schemas: schemas,
      }),
    );
  }) as typeof fetch);
  const fetchTool = { integration: "gmail", slug: "GMAIL_FETCH_EMAILS", description: "Read the mailbox.", schema };
  expect(await accounts.tools("gmail", "read mail")).toEqual([fetchTool]);
  expect(await accounts.schema("gmail", "GMAIL_FETCH_EMAILS")).toEqual(fetchTool);
  expect(await accounts.schema("gmail", "COMPOSIO_REMOTE_BASH_TOOL")).toBeNull();
});

test("executes just one tool using the requested account ID after a restart", async () => {
  const fetcher = (async (url, init) => {
    const req = await composioRequest(new Request(url, init));
    if (req.params.name === "COMPOSIO_MANAGE_CONNECTIONS") {
      expect(req.params.arguments).toEqual({ toolkits: [{ name: "gmail", action: "list" }] });
      return toolkitLists(req, inventory);
    }
    expect(req.params.name).toBe("COMPOSIO_MULTI_EXECUTE_TOOL");
    expect(req.params.arguments).toEqual({
      tools: [{ tool_slug: "GMAIL_GET_PROFILE", arguments: { user_id: "me" }, account: "gmail_school" }],
      sync_response_to_workbench: false,
    });
    return toolResult(req, { emailAddress: "school@example.test" });
  }) as typeof fetch;
  for (let i = 0; i < 2; i++) {
    const accounts = httpComposio("https://fixture.test/mcp", "fixture-key", fetcher);
    expect(await accounts.call("gmail/school/GMAIL_GET_PROFILE", { user_id: "me" })).toEqual({
      text: '{"emailAddress":"school@example.test"}',
      isError: false,
      structuredResult: { emailAddress: "school@example.test" },
    });
  }
});

test("a timed-out account lookup never dispatches a tool", async () => {
  const requests: string[] = [];
  const accounts = httpComposio(
    "https://fixture.test/mcp",
    "fixture-key",
    (async (url, init) => {
      const req = await composioRequest(new Request(url, init));
      requests.push(req.params.name);
      await new Promise<void>((resolve, reject) => {
        if (init?.signal?.aborted) reject(init.signal.reason);
        else init?.signal?.addEventListener("abort", () => reject(init.signal?.reason), { once: true });
        setTimeout(resolve, 100);
      });
      return toolkitLists(req, inventory);
    }) as typeof fetch,
    10,
  );
  await expect(accounts.call("gmail/school/GMAIL_SEND_EMAIL", {})).rejects.toThrow();
  expect(requests).toEqual(["COMPOSIO_MANAGE_CONNECTIONS"]);
});

test("starts a provider-hosted sign-in and removes by account ID", async () => {
  const changes: unknown[] = [];
  const accounts = httpComposio("https://fixture.test/mcp", "fixture-key", (async (url, init) => {
    const req = await composioRequest(new Request(url, init));
    changes.push(req.params.arguments);
    return composioResponse(
      req,
      providerResult({
        results: {
          gmail: { status: "initiated", account_id: "gmail_new", redirect_url: "https://connect.example.test/link" },
        },
      }),
    );
  }) as typeof fetch);
  expect(await accounts.addAccount("gmail", "school")).toEqual({
    id: "gmail_new",
    url: "https://connect.example.test/link",
  });
  await accounts.removeAccount("gmail", "gmail_old");
  expect(changes).toEqual([
    { toolkits: [{ name: "gmail", action: "add", alias: "school" }] },
    { toolkits: [{ name: "gmail", action: "remove", account_id: "gmail_old" }] },
  ]);
});

test("a call the provider rejects as bad input tells the bot why", async () => {
  const reason =
    "Invalid request data provided\n- Input should be a valid integer, unable to parse string as an integer on parameter `max_results`";
  const fetcher = (async (url, init) => {
    const req = await composioRequest(new Request(url, init));
    if (req.params.name === "COMPOSIO_MANAGE_CONNECTIONS") return toolkitLists(req, inventory);
    return toolResult(req, { message: reason, status_code: 400 }, reason);
  }) as typeof fetch;
  const accounts = httpComposio("https://fixture.test/mcp", "fixture-key", fetcher);
  expect(await accounts.call("gmail/school/GMAIL_FETCH_EMAILS", { max_results: "lots" })).toEqual({
    text: `The tool rejected the arguments: ${reason}`,
    isError: true,
    providerError: { status: 400, code: undefined, conflict: false },
  });
});

function bigReply(files: (command: string) => object | null, path = "/mnt/files/mex/moon.json") {
  const messages = Array.from({ length: 400 }, (_, i) => ({
    messageId: `m${i}`,
    subject: `${i} ${Bun.hash(`s${i}`)}`,
  }));
  const saved = JSON.stringify({ results: [{ response: providerResult({ messages }) }] });
  const commands: string[] = [];
  const accounts = httpComposio("https://fixture.test/mcp", "fixture-key", (async (url, init) => {
    const req = await composioRequest(new Request(url, init));
    if (req.params.name === "COMPOSIO_MANAGE_CONNECTIONS") return toolkitLists(req, inventory);
    if (req.params.name === "COMPOSIO_MULTI_EXECUTE_TOOL")
      return composioResponse(
        req,
        providerResult({
          results: [{ response: { successful: true, data_preview: { messages: [messages[0], "...399 more"] } } }],
          remote_file_info: { file_path: path },
        }),
      );
    expect(req.params.name).toBe("COMPOSIO_REMOTE_BASH_TOOL");
    const command = String(req.params.arguments.command);
    commands.push(command);
    return composioResponse(req, providerResult(files(command) ?? sandbox(command, saved)));
  }) as typeof fetch);
  return { accounts, messages, commands };
}

function sandbox(command: string, saved: string) {
  const [, from, count] = /tail -c \+(\d+) \| head -c (\d+)$/.exec(command)!;
  const packed = Buffer.from(Bun.gzipSync(saved)).toString("base64");
  return { stdout: packed.slice(Number(from) - 1, Number(from) - 1 + Number(count)) };
}

test("a reply too big for Composio to send inline is read whole from its saved file", async () => {
  const { accounts, messages, commands } = bigReply(() => null);
  const result = await accounts.call("gmail/school/GMAIL_FETCH_EMAILS", { max_results: 400 });
  expect(result).toEqual({ text: JSON.stringify({ messages }), isError: false, structuredResult: { messages } });
  expect(commands.every((command) => command.includes("/mnt/files/mex/moon.json"))).toBe(true);
});

test.each([
  ["can't be read", "/mnt/files/mex/moon.json", 1],
  ["has a path that isn't a plain file name", "/mnt/files/x.json; echo hi", 0],
])("when the saved file %s, the bot gets the part that arrived and hears it is a part", async (_, path, reads) => {
  const { accounts, messages, commands } = bigReply(() => ({ stdout: "" }), path);
  const result = await accounts.call("gmail/school/GMAIL_FETCH_EMAILS", { max_results: 400 });
  expect(result).toEqual({
    text: `Only part of this result arrived. Ask for fewer items to see the rest.\n${JSON.stringify({ messages: [messages[0], "...399 more"] })}`,
    isError: false,
  });
  expect(commands).toHaveLength(reads);
});
