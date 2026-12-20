const port = Number(process.env.PORT ?? 5000);
if (!Number.isInteger(port) || port < 1 || port > 65535) {
  throw new Error("PORT must be an integer between 1 and 65535.");
}

const client = URL.parse(process.env.CLIENT_ORIGIN ?? "http://localhost:3000");
if (
  !client ||
  !["http:", "https:"].includes(client.protocol) ||
  client.username ||
  client.password ||
  client.pathname !== "/" ||
  client.search ||
  client.hash
) {
  throw new Error("CLIENT_ORIGIN must be an HTTP or HTTPS origin such as http://localhost:3000.");
}

export const env = { port, clientOrigin: client.origin };
