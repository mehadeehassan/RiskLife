import { createServerRuntime } from "./config/startup.ts";
import { createApp } from "./application.ts";
import { ensureAuthIndexes } from "./auth/auth.ts";
import { authRouter } from "./auth/routes.ts";
import { authenticate } from "./middleware/auth.ts";
import { ensureSharedStateIndexes } from "./db/shared-state.ts";
import { avatarRouter } from "./modules/uploads/avatar.ts";
import { usersRouter } from "./modules/uploads/users/profile.ts";
import { requestsRouter, ensureRequestIndexes } from "./modules/requests/requests.ts";
import { masterRouter } from "./modules/master-data/master-data.ts";
import { dashboardMetricsRouter } from "./modules/dashboard/metrics.ts";
import { donorsRouter, ensureDonorSearchIndex } from "./modules/uploads/users/donors.ts";
import { fundingRouter, ensureFundingIndexes } from "./modules/funding/funding.ts";
import { chatRouter } from "./modules/chat/chat.ts";
import { ensureAdminControl, ensureUserManagementIndexes } from "./modules/uploads/users/management.ts";
import { contactRouter, ensureContactIndexes } from "./modules/contact/contact.ts";
import { contentRouter } from "./modules/content/content.ts";

export async function createRuntimeApp(
  runtime = createServerRuntime(),
) {
  try {
    const db = await runtime.database.connect();
    await ensureAuthIndexes(db);
    await ensureSharedStateIndexes(db);
    await ensureDonorSearchIndex(db);
    await ensureAdminControl(db);
    await ensureUserManagementIndexes(db);
    await ensureRequestIndexes(db);
    await ensureContactIndexes(db);
    if (runtime.funding) await ensureFundingIndexes(db);

    const guard = authenticate(db, runtime.settings);
    const auth = await authRouter(db, runtime.settings, runtime.env.clientOrigin, guard);
    const app = createApp(
      runtime.env.clientOrigin,
      () => runtime.database.ping(),
      auth,
      avatarRouter(
        runtime.env.clientOrigin,
        runtime.settings.secret,
        runtime.env.imgbbKey,
        fetch,
        guard,
        db,
      ),
      usersRouter(db, guard, runtime.settings.secret),
      requestsRouter(db, guard),
      masterRouter(db),
      dashboardMetricsRouter(db, guard, runtime.funding?.environment),
      donorsRouter(db),
      fundingRouter(db, guard, runtime.funding, runtime.env.clientOrigin),
      chatRouter({
        apiKey: runtime.env.geminiApiKey,
        model: runtime.env.geminiModel,
        db,
      }),
      runtime.env.trustedProxyHops,
      contactRouter(db),
      contentRouter(db, guard),
    );
    return {
      app,
      database: runtime.database,
      env: runtime.env,
      paymentDiagnosticMode: runtime.paymentDiagnosticMode,
    };
  } catch (error) {
    await runtime.database.close();
    throw error;
  }
}
