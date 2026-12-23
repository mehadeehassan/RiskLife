import { createDatabase } from "../db/database.ts";
import {
  readAuthEnv,
  readEnv,
  readFundingEnv,
  validatePaymentDiagnosticMode,
} from "./env.ts";

export function createServerRuntime(
  source: NodeJS.ProcessEnv = process.env,
  makeDatabase: typeof createDatabase = createDatabase,
) {
  const env = readEnv(source);
  const settings = readAuthEnv(source);
  const funding = readFundingEnv(source, {
    issuer: settings.issuer,
    clientOrigin: env.clientOrigin,
  });
  const paymentDiagnosticMode = validatePaymentDiagnosticMode(source, env, settings, funding);
  const database = makeDatabase(env);

  return {
    env, settings, paymentDiagnosticMode, database,
    funding: funding && { ...funding, paymentDiagnosticMode },
  };
}
