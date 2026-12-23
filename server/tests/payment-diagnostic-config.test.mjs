import test from "node:test";
import assert from "node:assert/strict";
import { createServerRuntime } from "../src/config/startup.ts";
import { ConfigurationError } from "../src/config/env.ts";

const validDiagnosticEnv = {
  PAYMENT_DIAGNOSTIC_MODE: "true",
  NODE_ENV: "development",
  PORT: "4100",
  CLIENT_ORIGIN: "http://localhost:3100",
  BETTER_AUTH_URL: "http://localhost:4100",
  BETTER_AUTH_SECRET: "isolated-local-auth-secret-with-sufficient-entropy-123",
  MONGODB_URI: "mongodb://127.0.0.1:27017/risklife_payment_test",
  SSLCOMMERZ_STORE_ID: "sandbox-store-fixture",
  SSLCOMMERZ_STORE_PASSWORD: "sandbox-password-fixture",
  SSLCOMMERZ_IS_LIVE: "false",
};
const productionSecret = "0123456789abcdef".repeat(4);

function runtime(source, calls) {
  return createServerRuntime(source, (config) => {
    calls.push(config.databaseName);
    return { close() {} };
  });
}

test("accepts isolated diagnostic mode and selects the configured test database", () => {
  const calls = [];
  const result = runtime(validDiagnosticEnv, calls);
  assert.equal(result.paymentDiagnosticMode, true);
  assert.equal(result.env.databaseName, "risklife_payment_test");
  assert.equal(result.env.port, 4100);
  assert.deepEqual(calls, ["risklife_payment_test"]);
});

test("rejects the shared risklife database before creating a MongoClient", () => {
  const calls = [];
  assert.throws(
    () => runtime({
      ...validDiagnosticEnv,
      MONGODB_URI: "mongodb://127.0.0.1:27017/risklife",
    }, calls),
    (error) => error instanceof ConfigurationError && /risklife_payment_test/.test(error.message),
  );
  assert.deepEqual(calls, []);
});

test("rejects the normal backend port in diagnostic mode before creating a MongoClient", () => {
  const calls = [];
  assert.throws(
    () => runtime({ ...validDiagnosticEnv, PORT: "4000" }, calls),
    (error) => error instanceof ConfigurationError && /port 4100/.test(error.message),
  );
  assert.deepEqual(calls, []);
});

test("rejects production before creating a MongoClient", () => {
  const calls = [];
  assert.throws(
    () => runtime({
      ...validDiagnosticEnv,
      NODE_ENV: "production",
      BETTER_AUTH_SECRET: productionSecret,
      CLIENT_ORIGIN: "https://risklife.example",
      BETTER_AUTH_URL: "https://api.risklife.example",
      SSLCOMMERZ_STORE_ID: "",
      SSLCOMMERZ_STORE_PASSWORD: "",
    }, calls),
    (error) => error instanceof ConfigurationError && /not permitted in production/.test(error.message),
  );
  assert.deepEqual(calls, []);
});

test("rejects Live SSLCommerz mode before creating a MongoClient", () => {
  const calls = [];
  assert.throws(
    () => runtime({ ...validDiagnosticEnv, SSLCOMMERZ_IS_LIVE: "true" }, calls),
    (error) => error instanceof ConfigurationError,
  );
  assert.deepEqual(calls, []);
});

test("rejects implicit Sandbox mode and unconfigured Sandbox credentials", () => {
  const calls = [];
  for (const source of [
    { ...validDiagnosticEnv, SSLCOMMERZ_IS_LIVE: undefined },
    {
      ...validDiagnosticEnv,
      SSLCOMMERZ_STORE_ID: "",
      SSLCOMMERZ_STORE_PASSWORD: "",
    },
  ]) {
    assert.throws(
      () => runtime(source, calls),
      (error) => error instanceof ConfigurationError,
    );
  }
  assert.deepEqual(calls, []);
});

test("leaves ordinary development and production startup configuration unchanged", () => {
  for (const source of [
    {
      ...validDiagnosticEnv,
      PAYMENT_DIAGNOSTIC_MODE: undefined,
      MONGODB_URI: "mongodb://127.0.0.1:27017/risklife",
    },
    {
      ...validDiagnosticEnv,
      PAYMENT_DIAGNOSTIC_MODE: "false",
      NODE_ENV: "production",
      PORT: "4000",
      BETTER_AUTH_SECRET: productionSecret,
      CLIENT_ORIGIN: "https://risklife.example",
      BETTER_AUTH_URL: "https://api.risklife.example",
      MONGODB_URI: "mongodb://127.0.0.1:27017/risklife",
      SSLCOMMERZ_STORE_ID: "",
      SSLCOMMERZ_STORE_PASSWORD: "",
      SSLCOMMERZ_IS_LIVE: "false",
    },
  ]) {
    const calls = [];
    const result = runtime(source, calls);
    assert.equal(result.paymentDiagnosticMode, false);
    assert.deepEqual(calls, ["risklife"]);
  }
});
