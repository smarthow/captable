import { defineConfig, defineDocs } from "fumadocs-mdx/config";
import { remarkSiteLinks } from "./src/lib/docs/remark-site-links";

/** Content of the docs site (/docs): the MCP docs and the REST reference. */
export const docs = defineDocs({ dir: "docs" });

export default defineConfig({
  mdxOptions: {
    remarkPlugins: [remarkSiteLinks],
  },
});
