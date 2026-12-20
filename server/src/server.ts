import { createServer } from "node:http";
import { createApp } from "./app.ts";
import { ConfigurationError, readEnv } from "./config/env.ts";
import { createDatabase } from "./db/database.ts";

async function start() {
  const env = readEnv();
  const database = createDatabase(env);
  const server = createServer(createApp(env.clientOrigin, () => database.ping()));
  let stopping = false;

  async function shutdown() {
    if (stopping) return;
    stopping = true;
    if (server.listening) {
      const deadline = setTimeout(() => server.closeAllConnections(), 5000);
      await new Promise<void>((resolve) => server.close(() => resolve()));
      clearTimeout(deadline);
    }
    await database.close();
    console.log("RiskLife API stopped. MongoDB pool closed.");
  }

  function stop() {
    shutdown().catch(() => {
      console.error("RiskLife shutdown failed.");
      process.exitCode = 1;
    });
  }

  process.once("SIGINT", stop);
  process.once("SIGTERM", stop);
  server.on("error", () => {
    console.error("API listener failed. Check PORT and port availability.");
    process.exitCode = 1;
    stop();
  });

  try {
    await database.connect();
  } catch {
    if (!stopping) {
      console.error("MongoDB startup failed. Check credentials, network access and database availability.");
      process.exitCode = 1;
      await shutdown();
    }
    return;
  }

  if (!stopping) {
    server.listen(env.port, () => console.log(`RiskLife API listening on ${env.port}`));
  }
}

start().catch((error: unknown) => {
  console.error(error instanceof ConfigurationError ? error.message : "RiskLife startup failed.");
  process.exitCode = 1;
});
