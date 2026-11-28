import { fileURLToPath, URL } from "node:url";
import { defineConfig } from "vitest/config";

// Unit tests of the console's logic (lib/*.test.ts): no router plugin, no styles.
export default defineConfig({
  resolve: { alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) }, conditions: ["@stayfix/source"] },
  test: { include: ["src/**/*.test.ts"], environment: "node" },
});
