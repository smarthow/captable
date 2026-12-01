/**
 * Checks relative links and in-page anchors in docs/**\/*.md(x).
 * External links are not fetched (CI must not depend on third-party uptime).
 */
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "../..");
const DOCS = join(ROOT, "docs");

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    return statSync(p).isDirectory() ? walk(p) : /\.mdx?$/.test(f) ? [p] : [];
  });
}

export function slug(heading: string): string {
  return heading
    .trim()
    .toLowerCase()
    .replace(/[`*_~]/g, (c) => (c === "_" ? "_" : ""))
    .replace(/[^\p{L}\p{N}\s_-]/gu, "")
    .replace(/\s+/g, "-");
}

function anchors(file: string): Set<string> {
  const text = readFileSync(file, "utf8").replace(/```[\s\S]*?```/g, "");
  return new Set(
    [...text.matchAll(/^#{1,6}\s+(.+)$/gm)].map((m) => slug(m[1] ?? "")),
  );
}

export function checkLinks(): string[] {
  const errors: string[] = [];
  for (const file of walk(DOCS)) {
    const text = readFileSync(file, "utf8").replace(/```[\s\S]*?```/g, "");
    for (const m of text.matchAll(/\]\(([^)\s]+)\)/g)) {
      const href = m[1] ?? "";
      if (/^(https?:|mailto:)/.test(href)) continue;
      const [path, hash] = href.split("#") as [string, string | undefined];
      const target = path ? resolve(dirname(file), path) : file;
      if (path && !path.startsWith("/") && !existsSync(target)) {
        errors.push(`${relative(ROOT, file)}: broken link ${href}`);
        continue;
      }
      if (
        hash &&
        existsSync(target) &&
        /\.mdx?$/.test(target) &&
        !anchors(target).has(hash)
      ) {
        errors.push(`${relative(ROOT, file)}: missing anchor ${href}`);
      }
    }
  }
  return errors;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const errors = checkLinks();
  for (const e of errors) console.error(`✘ ${e}`);
  if (errors.length) process.exit(1);
  console.log("✔ docs links OK");
}
