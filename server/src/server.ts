import { createServer } from "node:http";
import { ConfigurationError } from "./config/env.ts";
import { createServerRuntime } from "./config/startup.ts";
import { createRuntimeApp } from "./runtime.ts";

async function start() {
  const runtime = createServerRuntime();
  let prepared: Awaited<ReturnType<typeof createRuntimeApp>>;
  let stopping = false;

  try {
    prepared = await createRuntimeApp(runtime);
  } catch {
    console.error("API startup failed. Check database access, auth indexes and configuration.");
    process.exitCode = 1;
    return;
  }

  const { app, env, database, paymentDiagnosticMode } = prepared;
  const server = createServer(app);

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

  if (!stopping) {
    server.listen(env.port, () => {
      console.log(
        paymentDiagnosticMode
          ? "RiskLife API listening on isolated payment diagnostic port 4100."
          : `RiskLife API listening on ${env.port}`,
      );
    });
  }
}

start().catch((error: unknown) => {
  console.error(error instanceof ConfigurationError ? error.message : "RiskLife startup failed.");
  process.exitCode = 1;
});
