import { source } from "@/lib/docs/source";
import { createFromSource } from "fumadocs-core/search/server";

/** Full-text search for the docs site (/docs), built from the same source. */
export const { GET } = createFromSource(source);
