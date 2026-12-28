import assert from "node:assert/strict";
import test from "node:test";
import { validateEnv } from "./env.schema";

const VALID_ENV = {
  NODE_ENV: "development",
  PORT: "4000",
  DATABASE_URL: "postgresql://duoverse:localdev@localhost:5432/duoverse",
  REDIS_URL: "redis://localhost:6379",
  SESSION_SECRET: "dev-only-placeholder-secret-change-in-production-32chars",
  ALLOWED_ORIGINS: "http://localhost:3000, https://staging.duoverse.example",
};

test("validateEnv parses valid configuration and trims ALLOWED_ORIGINS", () => {
  const env = validateEnv(VALID_ENV);
  assert.equal(env.PORT, 4000);
  assert.deepEqual(env.ALLOWED_ORIGINS, [
    "http://localhost:3000",
    "https://staging.duoverse.example",
  ]);
  assert.equal(env.EMAIL_PROVIDER, "console");
});

test("validateEnv rejects console email provider in production", () => {
  assert.throws(
    () =>
      validateEnv({
        ...VALID_ENV,
        NODE_ENV: "production",
        EMAIL_PROVIDER: "console",
      }),
    (err: unknown) => {
      assert.ok(err instanceof Error);
      assert.match(err.message, /EMAIL_PROVIDER/);
      return true;
    },
  );

  const prod = validateEnv({
    ...VALID_ENV,
    NODE_ENV: "production",
    EMAIL_PROVIDER: "resend",
  });
  assert.equal(prod.EMAIL_PROVIDER, "resend");
});
