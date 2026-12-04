import { dirname, join, normalize, relative } from "node:path";

/**
 * Remark plugin for the docs site. The MDX sources under docs/ are written
 * to read well on GitHub too, so they:
 *   - link to other pages by relative file path (`./reference/tools.mdx#x`),
 *     which this rewrites to the site URL (`/docs/mcp/reference/tools#x`);
 *   - start with an H1 equal to the frontmatter title, which the site layout
 *     already renders, so it is dropped here.
 */
type Node = {
  type: string;
  url?: string;
  depth?: number;
  children?: Node[];
};

const DOCS_ROOT = "docs";

export function toSiteHref(href: string, fileFromRoot: string): string {
  const match = /^(?!https?:|mailto:|#|\/)([^#?]+\.mdx?)(#.*)?$/.exec(href);
  if (!match) return href;
  const [, file = "", anchor = ""] = match;
  const target = normalize(join(dirname(fileFromRoot), file));
  const rel = relative(DOCS_ROOT, target)
    .replace(/\\/g, "/")
    .replace(/\.mdx?$/, "")
    .replace(/(^|\/)index$/, "");
  return `/docs${rel ? `/${rel}` : ""}${anchor}`;
}

export function remarkSiteLinks() {
  return (
    tree: Node,
    file: { path?: string; history?: string[]; cwd?: string },
  ) => {
    const abs = file.path ?? file.history?.[0] ?? "";
    const fromRoot = relative(file.cwd ?? process.cwd(), abs);
    // Skip imports/exports and {/* comments */} (generated-file headers).
    const first = tree.children?.findIndex(
      (n) => n.type !== "mdxjsEsm" && n.type !== "mdxFlowExpression",
    );
    if (
      first !== undefined &&
      first >= 0 &&
      tree.children?.[first]?.type === "heading" &&
      tree.children[first]?.depth === 1
    ) {
      tree.children.splice(first, 1);
    }
    const visit = (node: Node) => {
      if (node.type === "link" && node.url) {
        node.url = toSiteHref(node.url, fromRoot);
      }
      for (const child of node.children ?? []) visit(child);
    };
    visit(tree);
  };
}
