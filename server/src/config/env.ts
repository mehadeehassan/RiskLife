export class ConfigurationError extends Error {}
import dotenv from "dotenv";
import path from "path";
dotenv.config({ path: path.join(process.cwd(), ".env"), quiet: true });
function previewOrigin(source: NodeJS.ProcessEnv) {
  if (source.VERCEL_ENV !== "preview" || !source.VERCEL_URL) return;
  const origin = URL.parse(`https://${source.VERCEL_URL}`);
  if (
    !origin ||
    origin.protocol !== "https:" ||
    origin.origin !== `https://${source.VERCEL_URL}` ||
    origin.username ||
    origin.password ||
    origin.pathname !== "/" ||
    origin.search ||
    origin.hash
  )
    return;
  return origin.origin;
}

function productionDeployment(source: NodeJS.ProcessEnv) {
  return source.NODE_ENV === "production" &&
    source.VERCEL_ENV !== "preview" &&
    source.VERCEL_ENV !== "development";
}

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

  const preview = previewOrigin(source);
  if (
    source.VERCEL_ENV === "preview" &&
    source.CLIENT_ORIGIN !== undefined &&
    source.CLIENT_ORIGIN !== preview
  )
    throw new ConfigurationError("CLIENT_ORIGIN must match the current Vercel preview origin.");
  const client = URL.parse(source.CLIENT_ORIGIN ?? preview ?? "http://localhost:3000");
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
  if (productionDeployment(source) && client.protocol !== "https:")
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
  const preview = previewOrigin(source);
  if (
    source.VERCEL_ENV === "preview" &&
    source.BETTER_AUTH_URL !== undefined &&
    source.BETTER_AUTH_URL !== preview
  )
    throw new ConfigurationError("BETTER_AUTH_URL must match the current Vercel preview origin.");
  const issuer = URL.parse(source.BETTER_AUTH_URL ?? preview ?? "");
  if (
    !issuer ||
    (source.BETTER_AUTH_URL !== undefined &&
      source.BETTER_AUTH_URL !== issuer.origin) ||
    (issuer.protocol !== "https:" &&
      !(source.VERCEL_ENV === "preview" &&
        issuer.protocol === "http:" &&
        ["localhost", "127.0.0.1"].includes(issuer.hostname)) &&
      !(source.NODE_ENV !== "production" &&
        issuer.protocol === "http:" &&
        ["localhost", "127.0.0.1"].includes(issuer.hostname)))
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
  // Keep accepting the existing strong secret format so Better Auth can decrypt
  // JWKS private keys already encrypted with that exact secret.
  return { issuer: issuer.origin, audience: issuer.origin + "/api", secret };
}

export type AuthSettings = ReturnType<typeof readAuthEnv>;

// Live checkout requires an explicit production deployment with HTTPS origins.
export function readFundingEnv(
  source: NodeJS.ProcessEnv = process.env,
  derived?: { issuer?: string; clientOrigin?: string },
) {
  const storeId = source.SSLCOMMERZ_STORE_ID?.trim();
  const password = source.SSLCOMMERZ_STORE_PASSWORD?.trim();
  const mode = source.SSLCOMMERZ_IS_LIVE ?? "false";
  if (!["false", "true"].includes(mode) || (mode === "true" &&
      (!productionDeployment(source) || !storeId || !password)))
    throw new ConfigurationError("Live SSLCommerz requires production and paired credentials.");
  const environment = mode === "true" ? "live" as const : "sandbox" as const;
  if (!storeId && !password) return null;
  if (!storeId || !password || storeId.length > 30 || password.length > 30)
    throw new ConfigurationError("Configure both SSLCommerz store credentials (max 30 characters each).");
  const issuer = derived?.issuer ?? source.BETTER_AUTH_URL ?? previewOrigin(source);
  const clientOrigin = derived?.clientOrigin ?? source.CLIENT_ORIGIN ?? previewOrigin(source);
  const origin = URL.parse(issuer ?? "");
  if (!origin || origin.origin !== issuer ||
      (origin.protocol !== "https:" && !(source.NODE_ENV !== "production" &&
        origin.protocol === "http:" && ["localhost", "127.0.0.1"].includes(origin.hostname))) ||
      (productionDeployment(source) && !clientOrigin?.startsWith("https://")))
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
