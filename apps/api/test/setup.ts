/**
 * Runs before every test file (vitest `setupFiles`), before src/env.ts loads: the tests' own key for
 * apartments' secrets. Real env vars win over .env, so a developer's key never leaks into a test,
 * and production code holds no key at all.
 */
process.env.STAYFIX_SECRET_KEY = "5f2c0e9d8b7a6f5e4d3c2b1a0f9e8d7c6b5a49382716f5e4d3c2b1a09f8e7d6c";
