import { readEnv } from "./config/env.ts";
import { createDatabase } from "./db/database.ts";
import { seed } from "./modules/master-data/seed.ts";

async function run() {
  const pool = createDatabase(readEnv());
  try {
    const db = await pool.connect();
    console.log(await seed(db));
  } finally {
    await pool.close();
  }
}
run().catch(() => {
  console.error("Master data seed failed. Check the snapshot, database access and unique indexes.");
  process.exitCode = 1;
});
