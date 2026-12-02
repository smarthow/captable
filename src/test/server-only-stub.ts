// Vitest stand-in for the `server-only` marker package (provided by Next.js at
// build time). Server modules import it to fail client bundles; tests run on
// the server, so it's a no-op here.
export type {};
