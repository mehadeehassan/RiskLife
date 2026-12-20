export class ConfigurationError extends Error {}

export function readEnv(source: NodeJS.ProcessEnv = process.env) {
  const portText = source.PORT ?? "4000";
  const port = Number(portText);
  if (!/^\d+$/.test(portText) || port < 1 || port > 65535) {
    throw new ConfigurationError("PORT must be an integer between 1 and 65535.");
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

  const mongoUri = source.MONGODB_URI?.trim();
  if (!mongoUri) throw new ConfigurationError("MONGODB_URI is required in the server environment.");

  // Require an explicit application database before the driver can default to test.
  const match = /^mongodb(?:\+srv)?:\/\/[^/?#\s]+\/([\w-]+)(?:\?[^#\s]*)?$/.exec(mongoUri);
  if (!match || match[1].length > 63 || /^(admin|local|config)$/i.test(match[1])) {
    throw new ConfigurationError(
      "MONGODB_URI must include a valid MongoDB host and application database path such as /risklife.",
    );
  }

  return { port, clientOrigin: client.origin, mongoUri, databaseName: match[1] } as const;
}
