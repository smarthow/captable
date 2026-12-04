import { createPreset } from "fumadocs-ui/tailwind-plugin";
import type { Config } from "tailwindcss";

/** Used only by src/app/docs/docs.css (the /docs site). */
export default {
  darkMode: "class",
  presets: [createPreset()],
  content: [
    "./src/app/docs/**/*.{ts,tsx}",
    "./docs/**/*.{md,mdx}",
    "./node_modules/fumadocs-ui/dist/**/*.js",
    "./node_modules/fumadocs-openapi/dist/**/*.js",
  ],
} satisfies Config;
