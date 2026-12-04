/**
 * Generates the MCP reference docs from the code that serves them:
 *   - docs/mcp/reference/tools.mdx   ← src/server/mcp/tools (zod schemas) and
 *     docs/mcp/examples/*.json (executed example responses)
 *   - docs/mcp/reference/scopes.mdx  ← src/lib/oauth/scopes.ts
 *   - docs/mcp/reference/prompts.mdx ← src/server/mcp/prompts.ts
 *   - docs/mcp/reference/resources.mdx ← src/server/mcp/resources.ts
 *
 *   pnpm docs:generate   write the files
 *   pnpm docs:check      fail if the committed files are out of date
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import { OAUTH_SCOPES } from "../../src/lib/oauth/scopes";
import { PROMPTS } from "../../src/server/mcp/prompts";
import { RESOURCES } from "../../src/server/mcp/resources";
import { TOOLS } from "../../src/server/mcp/tools";
import { fieldTable } from "./zod-to-markdown";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "../..");
const HEADER =
  "{/* GENERATED FILE — do not edit. Run `pnpm docs:generate`. Source: src/server/mcp/tools, src/lib/oauth/scopes.ts */}\n\n";

/** Executed example output, written by doc-examples.int.test.ts. */
function exampleResponse(tool: string, n: number): string | null {
  const path = join(ROOT, "docs/mcp/examples", `${tool}.${n}.json`);
  // Canonical form, so a formatter reflowing the snapshot changes nothing.
  return existsSync(path)
    ? JSON.stringify(JSON.parse(readFileSync(path, "utf8")), null, 2)
    : null;
}

export function renderTools(): string {
  const out: string[] = [
    "---\ntitle: Tools reference\ndescription: Every MCP tool, its required scope, side effects, input and output schema.\n---\n",
    HEADER,
    "# Tools reference\n",
    "Each tool requires **one OAuth scope** on the token *and* the matching permission in the user's **current role** in the connected company. See [Security & permission model](../explanation/security-model.mdx).\n",
    "| Tool | Scope | Role permission | Read-only | Destructive | Idempotent |",
    "| --- | --- | --- | --- | --- | --- |",
    ...TOOLS.map(
      (t) =>
        `| [\`${t.name}\`](#${t.name.replace(/_/g, "_")}) | \`${
          t.scope
        }\` | \`${t.permission.subject}:${t.permission.action}\` | ${
          t.annotations.readOnlyHint ? "yes" : "no"
        } | ${t.annotations.destructiveHint ? "yes" : "no"} | ${
          t.annotations.idempotentHint ? "yes" : "no"
        } |`,
    ),
    "",
  ];
  for (const t of TOOLS) {
    out.push(
      `## ${t.name}\n`,
      `**${t.title}.** ${t.description}\n`,
      `- **Required scope:** \`${t.scope}\``,
      `- **Role permission:** \`${t.permission.subject}:${t.permission.action}\``,
      `- **Side effects:** ${t.sideEffects}`,
      `- **Annotations:** \`readOnlyHint=${t.annotations.readOnlyHint}\`, \`destructiveHint=${t.annotations.destructiveHint}\`, \`idempotentHint=${t.annotations.idempotentHint}\`, \`openWorldHint=${t.annotations.openWorldHint}\`\n`,
      "### Input\n",
      fieldTable(t.input),
      "### Output (`structuredContent`)\n",
      fieldTable(t.output),
    );
    if (t.examples.length) {
      out.push(
        "### Examples\n",
        "Responses are **executed**: each example runs against the fictional demo company *Example Robotics, Inc.* in CI (`src/server/mcp/__tests__/doc-examples.int.test.ts`), so they always match the current code. Ids are shown as readable placeholders.\n",
      );
      for (const [i, ex] of t.examples.entries()) {
        out.push(
          `**${ex.title}**\n`,
          "```json",
          JSON.stringify({ name: t.name, arguments: ex.input }, null, 2),
          "```\n",
        );
        const response = exampleResponse(t.name, i + 1);
        if (response) {
          out.push(
            "<details>\n<summary>Response (<code>structuredContent</code>)</summary>\n",
            "```json",
            response.trimEnd(),
            "```\n",
            "</details>\n",
          );
        }
      }
    }
    out.push(
      "### Errors\n",
      "| Result | When |",
      "| --- | --- |",
      "| HTTP 401 `invalid_token` | Token missing, expired, revoked, issued for another resource, or the user left the company. |",
      `| HTTP 403 \`insufficient_scope\` | The token lacks \`${t.scope}\`; reconnect and grant it. |`,
      `| \`isError\` \`forbidden: …\` | The user's role does not grant \`${t.permission.subject}:${t.permission.action}\`. |`,
      ...(Object.keys(t.input.shape).length
        ? ["| JSON-RPC `-32602` | Arguments do not match the input schema. |"]
        : []),
      ...(t.name.startsWith("get_")
        ? [
            "| `isError` `not_found: …` | The id does not exist **in the connected company**. |",
          ]
        : []),
      ...("cursor" in t.input.shape
        ? [
            "| `isError` `invalid_argument: Invalid cursor` | The cursor was not produced by this tool. |",
          ]
        : []),
      "",
    );
  }
  return `${out.join("\n").trimEnd()}\n`;
}

export function renderScopes(): string {
  const out = [
    "---\ntitle: Scopes reference\ndescription: OAuth scopes accepted by the authorization server and the tools each one unlocks.\n---\n",
    HEADER,
    "# Scopes reference\n",
    "Scopes are an **upper bound**. The effective permission of a token is always *token scopes ∩ the user's current role in the connected company*, evaluated on every call.\n",
    "| Scope | Access | Grants | Tools |",
    "| --- | --- | --- | --- |",
    ...OAUTH_SCOPES.map((s) => {
      const tools = TOOLS.filter((t) => t.scope === s.name).map(
        (t) => `[\`${t.name}\`](./tools.mdx#${t.name})`,
      );
      return `| \`${s.name}\` | ${s.access} | ${s.description} | ${
        tools.join(", ") || "_none yet_"
      } |`;
    }),
  ];
  return `${out.join("\n")}\n`;
}

export function renderResources(): string {
  const out = [
    "---\ntitle: Resources reference\ndescription: MCP resources (read-only, addressable views of the connected company), their URIs and required scopes.\n---\n",
    HEADER,
    "# Resources reference\n",
    "Resources are read-only JSON views a client can attach as context. Each one is served by a read tool, with the **same scope, role check and output schema**, so a resource never shows more than its tool. URIs contain the company id, but only the company the connection was granted resolves; any other id returns `-32002` (resource not found).\n",
    "| Resource | URI template | Scope | Content (same as) |",
    "| --- | --- | --- | --- |",
    ...RESOURCES.map(
      (r) =>
        `| ${r.title} | \`${r.uriTemplate}\` | \`${r.scope}\` | [\`${r.tool.name}\`](./tools.mdx#${r.tool.name}) output |`,
    ),
    "",
  ];
  for (const r of RESOURCES) {
    out.push(
      `## ${r.name}\n`,
      `**${r.title}.** ${r.description}\n`,
      `- **URI template:** \`${r.uriTemplate}\``,
      `- **Required scope:** \`${r.scope}\``,
      "- **MIME type:** `application/json`",
      `- **Content:** the \`structuredContent\` of [\`${
        r.tool.name
      }\`](./tools.mdx#${r.tool.name}) called with \`${JSON.stringify(
        r.args({ companyId: "{companyId}", date: "{date}" }),
      )}\`.\n`,
      "```json",
      JSON.stringify(
        {
          method: "resources/read",
          params: { uri: r.listUri("<companyId>", "2026-12-31") },
        },
        null,
        2,
      ),
      "```\n",
    );
  }
  return `${out.join("\n").trimEnd()}\n`;
}

export function renderPrompts(): string {
  const out = [
    "---\ntitle: Prompts reference\ndescription: MCP prompts (user-invoked workflows), their arguments and required scopes.\n---\n",
    HEADER,
    "# Prompts reference\n",
    "Prompts are workflows the user picks in the client (often as slash commands). A prompt only returns instructions naming the exact tools and resources to use; it reads no data itself. Each one is listed only when the connection has its scope; the tools it names still check scope and role on every call.\n",
    "| Prompt | Scope | Arguments |",
    "| --- | --- | --- |",
    ...PROMPTS.map(
      (p) =>
        `| [\`${p.name}\`](#${p.name}) | \`${p.scope}\` | ${
          Object.keys(p.args)
            .map((a) => `\`${a}\``)
            .join(", ") || "—"
        } |`,
    ),
    "",
  ];
  for (const p of PROMPTS) {
    out.push(
      `## ${p.name}\n`,
      `**${p.title}.** ${p.description}\n`,
      `- **Required scope:** \`${p.scope}\`\n`,
      "### Arguments\n",
      fieldTable(z.object(p.args)),
    );
  }
  return `${out.join("\n").trimEnd()}\n`;
}

const FILES: Record<string, () => string> = {
  "docs/mcp/reference/tools.mdx": renderTools,
  "docs/mcp/reference/scopes.mdx": renderScopes,
  "docs/mcp/reference/prompts.mdx": renderPrompts,
  "docs/mcp/reference/resources.mdx": renderResources,
};

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const check = process.argv.includes("--check");
  let stale = 0;
  for (const [rel, render] of Object.entries(FILES)) {
    const path = join(ROOT, rel);
    const next = render();
    let current = "";
    try {
      current = readFileSync(path, "utf8");
    } catch {
      // missing file
    }
    if (current === next) continue;
    if (check) {
      console.error(
        `✘ ${rel} is out of date. Run \`pnpm docs:generate\` and commit the result.`,
      );
      stale++;
    } else {
      writeFileSync(path, next);
      console.log(`wrote ${rel}`);
    }
  }
  if (stale) process.exit(1);
  if (check) console.log("✔ generated MCP reference is up to date");
}
