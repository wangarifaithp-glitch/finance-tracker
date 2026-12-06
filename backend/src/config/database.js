import pg from 'pg'
import { env } from './env.js'
import { AppError } from '../utils/errors.js'

const { Pool } = pg

export const pool = env.databaseUrl
  ? new Pool({
      connectionString: env.databaseUrl,
      max: env.databasePoolMax,
      ...(env.databaseSsl ? { ssl: { rejectUnauthorized: false } } : {}),
    })
  : null

export async function query(text, values) {
  if (!pool) {
    throw new AppError('The PostgreSQL database is not configured.', 503, 'DATABASE_NOT_CONFIGURED')
  }
  return pool.query(text, values)
}

export async function withTransaction(run) {
  if (!pool) {
    throw new AppError('The PostgreSQL database is not configured.', 503, 'DATABASE_NOT_CONFIGURED')
  }

  const client = await pool.connect()
  try {
    await client.query('BEGIN')
    const result = await run(client)
    await client.query('COMMIT')
    return result
  } catch (error) {
    await client.query('ROLLBACK')
    throw error
  } finally {
    client.release()
  }
}
