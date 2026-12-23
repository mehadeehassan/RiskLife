export class ConfigurationError extends Error {}

export function readEnv(source: NodeJS.ProcessEnv = process.env) {
  const portText = source.PORT ?? "4000";
  const port = Number(portText);
  if (!/^\d+$/.test(portText) || port < 1 || port > 65535) {
    throw new ConfigurationError("PORT must be an integer between 1 and 65535.");
  }

  const trustedProxyHopsText = source.TRUST_PROXY_HOPS ?? "0";
  const trustedProxyHops = Number(trustedProxyHopsText);
  if (
    !/^(?:0|[1-9]\d*)$/.test(trustedProxyHopsText) ||
    !Number.isSafeInteger(trustedProxyHops)
  ) {
    throw new ConfigurationError("TRUST_PROXY_HOPS must be a non-negative safe integer.");
  }

  const client = URL.parse(source.CLIENT_ORIGIN ?? "http://localhost:3000");
  if (
    !client ||
    !["http:", "https:"].includes(client.protocol) ||
    client.username ||
    client.password ||
    client.pathname !== "/" ||
    client.search ||
    client.hash
  ) {
    throw new ConfigurationError("CLIENT_ORIGIN must be an HTTP or HTTPS origin without a path.");
  }
  if (source.NODE_ENV === "production" && client.protocol !== "https:")
    throw new ConfigurationError("CLIENT_ORIGIN must use HTTPS in production.");

  const mongoUri = source.MONGODB_URI?.trim();
  if (!mongoUri) throw new ConfigurationError("MONGODB_URI is required in the server environment.");

  // Require an explicit application database before the driver can default to test.
  const match = /^mongodb(?:\+srv)?:\/\/[^/?#\s]+\/([\w-]+)(?:\?[^#\s]*)?$/.exec(mongoUri);
  if (!match || match[1].length > 63 || /^(admin|local|config)$/i.test(match[1])) {
    throw new ConfigurationError(
      "MONGODB_URI must include a valid MongoDB host and application database path such as /risklife.",
    );
  }

  return {
    imgbbKey: source.IMGBB_API_KEY?.trim(),
    geminiApiKey: source.GEMINI_API_KEY?.trim() || undefined,
    geminiModel: source.GEMINI_MODEL?.trim() || "gemini-3.5-flash-lite",
    port,
    clientOrigin: client.origin,
    mongoUri,
    databaseName: match[1],
    trustedProxyHops,
  } as const;
}

export function readAuthEnv(source: NodeJS.ProcessEnv = process.env) {
  const issuer = URL.parse(source.BETTER_AUTH_URL ?? "");
  if (
    !issuer ||
    source.BETTER_AUTH_URL !== issuer.origin ||
    (issuer.protocol !== "https:" &&
      !(issuer.protocol === "http:" && ["localhost", "127.0.0.1"].includes(issuer.hostname)))
  ) {
    throw new ConfigurationError(
      "BETTER_AUTH_URL must be an HTTPS origin or local HTTP origin without a trailing slash.",
    );
  }
  const secret = source.BETTER_AUTH_SECRET;
  if (!secret || secret.trim().length < 32 || new Set(secret).size < 12) {
    throw new ConfigurationError(
      "BETTER_AUTH_SECRET requires a strong random value of at least 32 characters.",
    );
  }
  return { issuer: issuer.origin, audience: issuer.origin + "/api", secret };
}

export type AuthSettings = ReturnType<typeof readAuthEnv>;

// Live checkout requires an explicit production deployment with HTTPS origins.
export function readFundingEnv(source: NodeJS.ProcessEnv = process.env) {
  const storeId = source.SSLCOMMERZ_STORE_ID?.trim();
  const password = source.SSLCOMMERZ_STORE_PASSWORD?.trim();
  const mode = source.SSLCOMMERZ_IS_LIVE ?? "false";
  if (!["false", "true"].includes(mode) || (mode === "true" &&
      (source.NODE_ENV !== "production" || !storeId || !password)))
    throw new ConfigurationError("Live SSLCommerz requires production and paired credentials.");
  const environment = mode === "true" ? "live" as const : "sandbox" as const;
  if (!storeId && !password) return null;
  if (!storeId || !password || storeId.length > 30 || password.length > 30)
    throw new ConfigurationError("Configure both SSLCommerz store credentials (max 30 characters each).");
  const origin = URL.parse(source.BETTER_AUTH_URL ?? "");
  if (!origin || origin.origin !== source.BETTER_AUTH_URL ||
      (origin.protocol !== "https:" && !(source.NODE_ENV !== "production" &&
        origin.protocol === "http:" && ["localhost", "127.0.0.1"].includes(origin.hostname))) ||
      (source.NODE_ENV === "production" && !source.CLIENT_ORIGIN?.startsWith("https://")))
    throw new ConfigurationError("Funding requires HTTPS API and client origins outside local development.");
  const gateway = environment === "live" ? "https://securepay.sslcommerz.com" : "https://sandbox.sslcommerz.com";
  return { environment, gateway, storeId, password, callbackBase: origin.origin + "/api/funding/return" };
}

export type FundingSettings = NonNullable<ReturnType<typeof readFundingEnv>> & {
  paymentDiagnosticMode?: boolean;
};

export function validatePaymentDiagnosticMode(
  source: NodeJS.ProcessEnv,
  configuration: Pick<ReturnType<typeof readEnv>, "databaseName" | "port" | "clientOrigin">,
  auth: AuthSettings,
  funding: FundingSettings | null,
) {
  const mode = source.PAYMENT_DIAGNOSTIC_MODE ?? "false";
  if (mode !== "true" && mode !== "false") {
    throw new ConfigurationError("PAYMENT_DIAGNOSTIC_MODE must be true or false.");
  }
  if (mode === "false") return false;

  if (source.NODE_ENV === "production") {
    throw new ConfigurationError("Payment diagnostic mode is not permitted in production.");
  }
  if (configuration.databaseName !== "risklife_payment_test") {
    throw new ConfigurationError("Payment diagnostic mode requires the risklife_payment_test database.");
  }
  if (configuration.port !== 4100) {
    throw new ConfigurationError("Payment diagnostic mode requires backend port 4100.");
  }
  if (
    configuration.clientOrigin !== "http://localhost:3100" ||
    auth.issuer !== "http://localhost:4100"
  ) {
    throw new ConfigurationError("Payment diagnostic mode requires the isolated local frontend and API origins.");
  }
  if (source.SSLCOMMERZ_IS_LIVE !== "false" || funding?.environment !== "sandbox") {
    throw new ConfigurationError("Payment diagnostic mode requires explicit Sandbox mode and configured credentials.");
  }

  return true;
}
