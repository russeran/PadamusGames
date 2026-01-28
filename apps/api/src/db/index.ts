import { Pool, PoolClient, QueryResult } from "pg";

const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) {
  throw new Error("DATABASE_URL is not set");
}

const pool = new Pool({ connectionString: databaseUrl });

export const query = <T = unknown>(
  text: string,
  params?: unknown[],
): Promise<QueryResult<T>> => pool.query(text, params);

export const withClient = async <T>(
  fn: (client: PoolClient) => Promise<T>,
): Promise<T> => {
  const client = await pool.connect();
  try {
    return await fn(client);
  } finally {
    client.release();
  }
};
