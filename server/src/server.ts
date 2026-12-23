import { fundingRouter, ensureFundingIndexes } from "./modules/funding/funding.ts";
import { masterRouter } from "./modules/master-data/master-data.ts";
import { requestsRouter } from "./modules/requests/requests.ts";
import { authenticate } from "./middleware/auth.ts";
import { usersRouter } from "./modules/users/profile.ts";
import { avatarRouter } from "./modules/uploads/avatar.ts";
import { createServer } from "node:http";
import { createApp } from "./app.ts";
import { ConfigurationError } from "./config/env.ts";
import { createServerRuntime } from "./config/startup.ts";
import { ensureAuthIndexes } from "./auth/auth.ts";
import { authRouter } from "./auth/routes.ts";
import { dashboardMetricsRouter } from "./modules/dashboard/metrics.ts";
import { donorsRouter, ensureDonorSearchIndex } from "./modules/users/donors.ts";
import { ensureAdminControl, ensureUserManagementIndexes } from "./modules/users/management.ts";
import { chatRouter } from "./modules/chat/chat.ts";

async function start() {
  const { env, settings, funding, paymentDiagnosticMode, database } = createServerRuntime();
  const server = createServer();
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
    const db = await database.connect();
    if (stopping) return;
    await ensureAuthIndexes(db);
    await ensureDonorSearchIndex(db);
    await ensureAdminControl(db);
    await ensureUserManagementIndexes(db);
    const { ensureRequestIndexes } = await import("./modules/requests/requests.ts");
    await ensureRequestIndexes(db);
    if (funding) await ensureFundingIndexes(db);
    const guard = authenticate(db, settings);
    const auth = await authRouter(db, settings, env.clientOrigin, guard);
    server.on(
      "request",
      createApp(
        env.clientOrigin,
        () => database.ping(),
        auth,
        avatarRouter(env.clientOrigin, settings.secret, env.imgbbKey, fetch, guard),
        usersRouter(db, guard, settings.secret),
        requestsRouter(db, guard),
        masterRouter(db),
        dashboardMetricsRouter(db, guard, funding?.environment),
        donorsRouter(db),
        fundingRouter(db, guard, funding, env.clientOrigin),
        chatRouter({ apiKey: env.geminiApiKey, model: env.geminiModel }),
        env.trustedProxyHops,
      ),
    );
  } catch {
    if (!stopping) {
      console.error("API startup failed. Check database access, auth indexes and configuration.");
      process.exitCode = 1;
      await shutdown();
    }
    return;
  }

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
