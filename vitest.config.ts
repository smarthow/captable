import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: {
    alias: {
      "@/prisma": fileURLToPath(new URL("./prisma", import.meta.url)),
      "@": fileURLToPath(new URL("./src", import.meta.url)),
    },
  },
  esbuild: {
    jsx: "automatic",
  },
  test: {
    environment: "node",
    env: { SKIP_ENV_VALIDATION: "1" },
    include: ["src/**/*.test.{ts,tsx}"],
  },
});
