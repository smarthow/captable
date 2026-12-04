/**
 * Generates the REST API reference pages of the docs site from the committed
 * OpenAPI document (docs/api/openapi.json, kept in sync with the routes by
 * src/server/api/openapi.test.ts): one page per operation, grouped by tag,
 * each rendering the operation with Fumadocs OpenAPI's <APIPage>.
 *
 *   pnpm docs:generate   write the pages
 *   pnpm docs:check      fail if the committed pages are out of date
 */
import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { isDeepStrictEqual } from "node:util";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "../..");
const SPEC = "docs/api/openapi.json";
const OUT = join(ROOT, "docs/api/reference");
const METHODS = ["get", "post", "put", "patch", "delete"] as const;

type Operation = { summary?: string; description?: string; tags?: string[] };
type Spec = { paths: Record<string, Partial<Record<string, Operation>>> };

const slugify = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
const yaml = (s: string) => JSON.stringify(s);

export function renderApiReference(): Map<string, string> {
  const spec = JSON.parse(readFileSync(join(ROOT, SPEC), "utf8")) as Spec;
  const files = new Map<string, string>();
  const byTag = new Map<string, string[]>();
  for (const [path, item] of Object.entries(spec.paths)) {
    for (const method of METHODS) {
      const op = item[method];
      if (!op) continue;
      const tag = op.tags?.[0] ?? "Other";
      const title = op.summary ?? `${method.toUpperCase()} ${path}`;
      const name = slugify(title);
      const dir = slugify(tag);
      byTag.set(dir, [...(byTag.get(dir) ?? []), name]);
      files.set(
        `${dir}/${name}.mdx`,
        [
          "---",
          `title: ${yaml(title)}`,
          `description: ${yaml(
            op.description?.split("\n")[0] ?? `${method.toUpperCase()} ${path}`,
          )}`,
          "full: true",
          "---",
          "",
          "{/* GENERATED FILE — do not edit. Run `pnpm docs:generate`. Source: docs/api/openapi.json */}",
          "",
          `<APIPage document=${yaml(SPEC)} operations={[{ path: ${yaml(
            path,
          )}, method: ${yaml(method)} }]} hasHead={false} />`,
          "",
        ].join("\n"),
      );
      if (!files.has(`${dir}/meta.json`)) {
        files.set(`${dir}/meta.json`, "");
      }
    }
  }
  for (const [dir, pages] of byTag) {
    const tag =
      Object.values(spec.paths)
        .flatMap((i) => Object.values(i ?? {}))
        .find((o) => slugify(o?.tags?.[0] ?? "Other") === dir)?.tags?.[0] ??
      dir;
    files.set(
      `${dir}/meta.json`,
      `${JSON.stringify(
        { title: tag, pages: [...new Set(pages)].sort() },
        null,
        2,
      )}\n`,
    );
  }
  files.set(
    "meta.json",
    `${JSON.stringify(
      { title: "Endpoints", pages: [...byTag.keys()].sort() },
      null,
      2,
    )}\n`,
  );
  return files;
}

function walk(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    return statSync(p).isDirectory() ? walk(p) : [p];
  });
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const check = process.argv.includes("--check");
  const next = renderApiReference();
  const current = new Map(
    walk(OUT).map((p) => [relative(OUT, p), readFileSync(p, "utf8")]),
  );
  // JSON is compared as values: the pre-commit formatter may reflow it.
  const same = (k: string) => {
    const a = next.get(k);
    const b = current.get(k);
    if (a === undefined || b === undefined) return a === b;
    if (!k.endsWith(".json")) return a === b;
    return isDeepStrictEqual(JSON.parse(a), JSON.parse(b));
  };
  const stale = [...new Set([...next.keys(), ...current.keys()])].filter(
    (k) => !same(k),
  );
  if (check) {
    if (stale.length) {
      console.error(
        `✘ docs/api/reference is out of date (${stale.join(
          ", ",
        )}). Run \`pnpm docs:generate\` and commit the result.`,
      );
      process.exit(1);
    }
    console.log("✔ generated REST API reference is up to date");
  } else {
    rmSync(OUT, { recursive: true, force: true });
    for (const [rel, content] of next) {
      const path = join(OUT, rel);
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, content);
    }
    console.log(`wrote docs/api/reference (${next.size} files)`);
  }
}
