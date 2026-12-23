const defaultApiBase = "http://localhost:4000/api";

export function buildContentSecurityPolicy(
  nonce: string,
  apiBase = defaultApiBase,
  development = false,
) {
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(nonce))
    throw new Error("A valid per-request CSP nonce is required.");

  const apiUrl = URL.parse(apiBase);
  if (
    !apiUrl ||
    !["http:", "https:"].includes(apiUrl.protocol) ||
    apiUrl.username ||
    apiUrl.password
  ) {
    throw new Error("NEXT_PUBLIC_API_URL must be an absolute HTTP(S) URL.");
  }

  const connectSources = [...new Set(["'self'", apiUrl.origin])].join(" ");
  const developmentSources = development ? " 'unsafe-eval' ws: wss:" : "";
  const directives = [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${developmentSources}`,
    `style-src 'self' 'nonce-${nonce}'`,
    "style-src-attr 'unsafe-inline'",
    "img-src 'self' blob: data: https://i.ibb.co",
    "font-src 'self' data:",
    `connect-src ${connectSources}`,
    "manifest-src 'self'",
    "worker-src 'self' blob:",
    "object-src 'none'",
    "frame-src 'none'",
    "frame-ancestors 'none'",
    "base-uri 'self'",
    "form-action 'self'",
  ];
  if (!development) directives.push("upgrade-insecure-requests");
  return directives.join("; ");
}
