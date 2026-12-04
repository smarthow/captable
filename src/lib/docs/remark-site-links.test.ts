import { describe, expect, it } from "vitest";
import { remarkSiteLinks, toSiteHref } from "./remark-site-links";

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

describe("remarkSiteLinks", () => {
  const h1 = { type: "heading", depth: 1, children: [] };
  const para = { type: "paragraph", children: [] };
  const run = (children: unknown[]) => {
    const tree = { type: "root", children } as never;
    remarkSiteLinks()(tree, { path: "docs/mcp/index.mdx", cwd: "." });
    return (tree as { children: { type: string }[] }).children.map(
      (n) => n.type,
    );
  };

  it("drops the leading H1, also after a generated-file comment", () => {
    expect(run([h1, para])).toEqual(["paragraph"]);
    expect(run([{ type: "mdxFlowExpression" }, h1, para])).toEqual([
      "mdxFlowExpression",
      "paragraph",
    ]);
  });

  it("keeps an H1 that is not the first block", () => {
    expect(run([para, h1])).toEqual(["paragraph", "heading"]);
  });
});
