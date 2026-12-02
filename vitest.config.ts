import path from "node:path";
import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: {
    alias: {
      // Mirrors the `paths` in tsconfig.json (most specific first).
      // `server-only` ships inside Next.js; tests run server-side, so stub it.
      "server-only": path.resolve(__dirname, "src/test/server-only-stub.ts"),
      "@/prisma": path.resolve(__dirname, "prisma"),
      "@": path.resolve(__dirname, "src"),
    },
  },
  // tsconfig uses `jsx: preserve` for Next; component tests need a JSX transform.
  esbuild: {
    jsx: "automatic",
  },
  test: {
    include: ["src/**/*.test.{ts,tsx}", "e2e/**/*.test.ts"],
    env: { SKIP_ENV_VALIDATION: "1" },
  },
});
