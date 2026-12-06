import dotenv from 'dotenv'

dotenv.config()

const defaultCorsOrigin =
  process.env.NODE_ENV === 'production'
    ? 'https://finance-tracker-jqy6.onrender.com'
    : 'http://localhost:5173'
const corsOrigins = (process.env.CORS_ORIGIN || defaultCorsOrigin)
  .split(',')
  .map((origin) => origin.trim())
  .filter(Boolean)

export const env = {
  port: Number(process.env.PORT || 4000),
  databaseUrl: process.env.DATABASE_URL?.trim() || '',
  databaseSsl: process.env.DATABASE_SSL === 'true',
  databasePoolMax: Number(process.env.DATABASE_POOL_MAX || 10),
  jwtSecret: process.env.JWT_SECRET?.trim() || '',
  authSessionDays: Number(process.env.AUTH_SESSION_DAYS || 7),
  authCookieName: process.env.AUTH_COOKIE_NAME?.trim() || 'finance_tracker_session',
  appOrigin: process.env.APP_ORIGIN?.trim() || corsOrigins[0] || '',
  publicApiUrl: process.env.PUBLIC_API_URL?.trim() || '',
  isProduction: process.env.NODE_ENV === 'production',
  smtpHost: process.env.SMTP_HOST?.trim() || '',
  smtpPort: Number(process.env.SMTP_PORT || 587),
  smtpUser: process.env.SMTP_USER?.trim() || '',
  smtpPassword: process.env.SMTP_PASSWORD || '',
  smtpFrom: process.env.SMTP_FROM?.trim() || '',
  googleClientId: process.env.GOOGLE_CLIENT_ID?.trim() || '',
  googleClientSecret: process.env.GOOGLE_CLIENT_SECRET?.trim() || '',
  appleClientId: process.env.APPLE_CLIENT_ID?.trim() || '',
  appleTeamId: process.env.APPLE_TEAM_ID?.trim() || '',
  appleKeyId: process.env.APPLE_KEY_ID?.trim() || '',
  applePrivateKey: process.env.APPLE_PRIVATE_KEY?.replace(/\\n/g, '\n') || '',
  corsOrigins,
  rateLimitWindowMs: Number(process.env.RATE_LIMIT_WINDOW_MS || 60000),
  rateLimitMax: Number(process.env.RATE_LIMIT_MAX || 120),
}
