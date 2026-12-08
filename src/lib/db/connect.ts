import mongoose, { type Mongoose } from 'mongoose';

/**
 * Connection is cached on globalThis so Next's dev-mode module reloading does
 * not open a new pool on every hot update. Works identically against a local
 * mongod and an Atlas M0 cluster - only MONGODB_URI changes.
 */
declare global {
  var __intentosMongoose: { conn: Mongoose | null; promise: Promise<Mongoose> | null } | undefined;
}

const cached = globalThis.__intentosMongoose ?? { conn: null, promise: null };
globalThis.__intentosMongoose = cached;

export function getMongoUri(): string {
  const uri = process.env.MONGODB_URI;
  if (!uri) {
    throw new Error(
      'MONGODB_URI is not set. Copy .env.example to .env.local and set a connection string.',
    );
  }
  return uri;
}

export async function connectDB(): Promise<Mongoose> {
  if (cached.conn) return cached.conn;

  if (!cached.promise) {
    mongoose.set('strictQuery', true);
    cached.promise = mongoose.connect(getMongoUri(), {
      dbName: process.env.MONGODB_DB_NAME || 'intentos',
      maxPoolSize: 10,
      serverSelectionTimeoutMS: 8000,
      // Models are registered eagerly by `@/models`; autoIndex is fine in dev
      // and should be disabled by setting NODE_ENV=production in deployment.
      autoIndex: process.env.NODE_ENV !== 'production',
    });
  }

  try {
    cached.conn = await cached.promise;
  } catch (err) {
    cached.promise = null;
    throw err;
  }
  return cached.conn;
}

export async function disconnectDB(): Promise<void> {
  if (cached.conn) {
    await cached.conn.disconnect();
    cached.conn = null;
    cached.promise = null;
  }
}

/**
 * This deployment targets a standalone mongod (no replica set), so multi-document
 * transactions are unavailable. Sensitive writes therefore rely on single-document
 * atomic operators (findOneAndUpdate with conditional filters) plus explicit
 * compensation, which is the correct pattern for effects that reach outside the DB.
 */
export async function supportsTransactions(): Promise<boolean> {
  const conn = await connectDB();
  try {
    const admin = conn.connection.db?.admin();
    const info = await admin?.command({ hello: 1 });
    return Boolean(info?.setName || info?.msg === 'isdbgrid');
  } catch {
    return false;
  }
}
