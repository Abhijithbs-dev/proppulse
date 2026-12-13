import { Pool } from 'pg';
import { MongoClient, type Db } from 'mongodb';
import { Redis } from 'ioredis';
import { config } from '../config.js';

export const pgPool = new Pool({
  connectionString: config.databaseUrl,
  max: 15,
  idleTimeoutMillis: 30_000,
  connectionTimeoutMillis: 5_000,
});

export const mongoClient = new MongoClient(config.mongoUri, {
  maxPoolSize: 10,
  serverSelectionTimeoutMS: 5_000,
});
let mongoDbInstance: Db | null = null;

export async function getMongoDb(): Promise<Db> {
  if (!mongoDbInstance) {
    await mongoClient.connect();
    mongoDbInstance = mongoClient.db('proppulse');
  }
  return mongoDbInstance;
}

export const redis = new Redis(config.redisUrl, {
  maxRetriesPerRequest: 2,
  enableReadyCheck: true,
});
