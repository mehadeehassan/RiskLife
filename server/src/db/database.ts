import { MongoClient, type Db } from "mongodb";
import { ConfigurationError, type readEnv } from "../config/env.ts";

export function createDatabase({ mongoUri, databaseName }: ReturnType<typeof readEnv>) {
  try {
    const client = new MongoClient(mongoUri, {
      serverSelectionTimeoutMS: 5000,
      connectTimeoutMS: 5000,
    });
    if (client.options.dbName !== databaseName) throw new Error();
    return new Database(client);
  } catch {
    // Driver parse errors may contain parts of the supplied URI.
    throw new ConfigurationError("Invalid MONGODB_URI. Check the driver URI and connection options.");
  }
}

export class Database {
  private readonly client: MongoClient;
  private opening?: Promise<Db>;
  private db?: Db;
  private closing?: Promise<void>;

  constructor(client: MongoClient) {
    this.client = client;
  }

  connect() {
    if (this.closing) throw new Error("Database is shutting down.");
    this.opening ??= this.open();
    return this.opening;
  }

  private async open() {
    await this.client.connect();
    const db = this.client.db();
    await db.command({ ping: 1 }, { timeoutMS: 3000 });
    this.db = db;
    return db;
  }

  getDb() {
    if (!this.db || this.closing) throw new Error("Database is unavailable.");
    return this.db;
  }

  async ping() {
    await this.getDb().command({ ping: 1 }, { timeoutMS: 3000 });
  }

  close() {
    // Let a pending startup finish before releasing its pool, even if it failed.
    this.closing ??= Promise.resolve(this.opening)
      .catch(() => undefined)
      .then(() => this.client.close());
    return this.closing;
  }
}
