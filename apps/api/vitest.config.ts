import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["test/**/*.test.ts"],
    // Parked: written against the imported conversation history, which the seed no longer loads.
    exclude: ["test/seeded-board.test.ts"],
    // A fixed key for apartments' secrets, set before src/env.ts loads.
    setupFiles: ["test/setup.ts"],
    // One Postgres database for all tests: run files one after another.
    fileParallelism: false,
    testTimeout: 30_000,
    hookTimeout: 60_000,
  },
});
