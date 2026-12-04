import { describe, expect, it } from "vitest";
import { toSiteHref } from "./remark-site-links";

describe("toSiteHref", () => {
  it.each([
    [
      "./reference/tools.mdx",
      "docs/mcp/index.mdx",
      "/docs/mcp/reference/tools",
    ],
    [
      "./tools.mdx#get_cap_table",
      "docs/mcp/reference/scopes.mdx",
      "/docs/mcp/reference/tools#get_cap_table",
    ],
    [
      "../explanation/security-model.mdx",
      "docs/mcp/how-to/claude.mdx",
      "/docs/mcp/explanation/security-model",
    ],
    ["./mcp/index.mdx", "docs/index.mdx", "/docs/mcp"],
    ["../index.mdx", "docs/api/index.mdx", "/docs"],
  ])("%s from %s → %s", (href, file, expected) => {
    expect(toSiteHref(href, file)).toBe(expected);
  });

  it.each([
    "https://example.com/a.mdx",
    "#anchor",
    "/docs/mcp",
    "mailto:a@b.c",
  ])("leaves %s unchanged", (href) => {
    expect(toSiteHref(href, "docs/mcp/index.mdx")).toBe(href);
  });
});
