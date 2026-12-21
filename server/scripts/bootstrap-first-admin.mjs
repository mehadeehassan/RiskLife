import { createInterface } from "node:readline/promises";
import process, { stdin, stdout } from "node:process";
import { ObjectId } from "mongodb";
import { createDatabase } from "../src/db/database.ts";
import { readEnv } from "../src/config/env.ts";
import { bootstrapFirstAdmin, ensureAdminControl } from "../src/modules/users/management.ts";

/* global console */

async function main() {
  const [userId, ...extra] = process.argv.slice(2);
  if (extra.length || !userId || !/^[a-f\d]{24}$/i.test(userId)) {
    console.error("Usage: node --env-file=server/.env server/scripts/bootstrap-first-admin.mjs <user-id>");
    process.exitCode = 2;
    return;
  }

  const database = createDatabase(readEnv());
  try {
    const db = await database.connect();
    await ensureAdminControl(db);
    const id = new ObjectId(userId);
    const candidate = await db.collection("user").findOne(
      { _id: id },
      { projection: { _id: 1, email: 1, role: 1, status: 1 } },
    );
    if (
      !candidate ||
      typeof candidate.email !== "string" ||
      candidate.role !== "donor" ||
      candidate.status !== "active"
    )
      throw new Error("The selected account is not an active donor.");

    console.log(`Candidate ID: ${id.toHexString()} (active donor).`);
    const prompt = createInterface({ input: stdin, output: stdout });
    try {
      const email = await prompt.question("Enter the exact normalized email from the verified account record: ");
      if (email !== candidate.email)
        throw new Error("The email does not match the selected account.");
      const confirmation = await prompt.question(`Type PROMOTE ${id.toHexString()} to continue: `);
      if (confirmation !== `PROMOTE ${id.toHexString()}`)
        throw new Error("Confirmation did not match.");
      await bootstrapFirstAdmin(db, id.toHexString(), email);
    } finally {
      prompt.close();
    }

    console.log("First administrator promoted. Existing sessions were revoked; sign in again.");
  } finally {
    await database.close();
  }
}

main().catch(() => {
  console.error("First-admin bootstrap failed. Verify the target and database state before retrying.");
  process.exitCode = 1;
});
