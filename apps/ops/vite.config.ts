import { fileURLToPath } from "node:url";
import tailwindcss from "@tailwindcss/vite";
import { tanstackRouter } from "@tanstack/router-plugin/vite";
import react from "@vitejs/plugin-react";
import { defaultClientConditions, defineConfig, loadEnv } from "vite";

/**
 * A production build never answers from fixtures: `VITE_FIXTURES=1` makes
 * every request return sample data, invisibly, so a misconfigured deploy would show a fake console.
 * Only an explicit `VITE_ALLOW_FIXTURES_IN_PROD=1` allows it (a preview build).
 */
function refuseFixturesInProduction(mode: string, command: string) {
  const env = { ...loadEnv(mode, fileURLToPath(new URL("../..", import.meta.url)), "VITE_"), ...process.env };
  if (command === "build" && mode === "production" && env.VITE_FIXTURES === "1" && env.VITE_ALLOW_FIXTURES_IN_PROD !== "1")
    throw new Error("VITE_FIXTURES=1 in a production build: the console would answer from sample data. Unset it, or set VITE_ALLOW_FIXTURES_IN_PROD=1 for a preview build.");
}

export default defineConfig(({ mode, command }) => (refuseFixturesInProduction(mode, command), {
  // A worklet is loaded by URL; inlined as data: it would fail `script-src 'self'`.
  build: { assetsInlineLimit: (file: string) => (file.endsWith(".worklet.js") ? false : undefined) },
  plugins: [
    // Must run before the React plugin. Generates src/routeTree.gen.ts from src/routes/.
    tanstackRouter({ target: "react", autoCodeSplitting: true }),
    react(),
    tailwindcss(),
  ],
  resolve: {
    alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) },
    // Read workspace packages from source (HMR across packages, no build step for the frontends).
    conditions: ["@stayfix/source", ...defaultClientConditions],
    dedupe: ["react", "react-dom"],
  },
  envDir: "../..",
  // MapLibre loads its worker as its own module (street-map.tsx): served as it is, not pre-bundled.
  optimizeDeps: { exclude: ["maplibre-gl"] },
  server: { port: 5174, strictPort: true },
}));
