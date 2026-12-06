import { createHash, randomBytes, randomUUID } from 'node:crypto'
import bcrypt from 'bcryptjs'
import jwt from 'jsonwebtoken'
import nodemailer from 'nodemailer'
import * as oidc from 'openid-client'
import { Router } from 'express'
import rateLimit from 'express-rate-limit'
import { z } from 'zod'
import { query, withTransaction } from '../config/database.js'
import { env } from '../config/env.js'
import { requireAuth } from '../middleware/auth.js'
import { AppError } from '../utils/errors.js'

const router = Router()
const oidcConfigs = new Map()
const emailSchema = z.string().trim().email().max(254)
const passwordSchema = z.string().min(8).max(128)
const signupSchema = z.object({
  email: emailSchema,
  password: passwordSchema,
  fullName: z.string().trim().min(1).max(120),
})
const loginSchema = z.object({ email: emailSchema, password: z.string().min(1).max(128) })
const resetRequestSchema = z.object({ email: emailSchema })
const resetSchema = z.object({ token: z.string().min(32).max(256), password: passwordSchema })
const updatePasswordSchema = z.object({ password: passwordSchema })
const sessionDurationMs = env.authSessionDays * 24 * 60 * 60 * 1000
const authRateLimit = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
})

function parseBody(schema, body) {
  const result = schema.safeParse(body)
  if (!result.success) {
    throw new AppError(
      result.error.issues.map((issue) => issue.message).join(' '),
      400,
      'VALIDATION_ERROR',
    )
  }
  return result.data
}

function userFromRow(row) {
  return {
    id: row.id,
    email: row.email,
    user_metadata: {
      full_name: row.full_name,
      avatar_url: row.avatar_url || null,
    },
  }
}

function requireAuthConfig() {
  if (env.jwtSecret.length < 32) {
    throw new AppError('Authentication is not configured on the backend.', 503, 'AUTH_NOT_CONFIGURED')
  }
}

function cookieOptions(path, maxAge) {
  return {
    httpOnly: true,
    secure: env.isProduction,
    sameSite: 'lax',
    path,
    ...(maxAge ? { maxAge } : {}),
  }
}

async function setSession(user, res) {
  requireAuthConfig()
  const sessionId = randomUUID()
  const expiresAt = new Date(Date.now() + sessionDurationMs)
  await query(
    'INSERT INTO auth_sessions (id, user_id, expires_at) VALUES ($1, $2, $3)',
    [sessionId, user.id, expiresAt],
  )
  const token = jwt.sign(
    { sub: user.id, sid: sessionId },
    env.jwtSecret,
    { algorithm: 'HS256', expiresIn: `${env.authSessionDays}d` },
  )
  res.cookie(env.authCookieName, token, cookieOptions('/api/v1', sessionDurationMs))
  return { user, session: { user } }
}

async function createDefaultProfileAndCategories(client, userId, fullName) {
  await client.query(
    'INSERT INTO profiles (id, full_name) VALUES ($1, $2)',
    [userId, fullName],
  )
  await client.query(
    `INSERT INTO categories (user_id, name, type, color, icon) VALUES
      ($1, 'Salary', 'income', '#35c79a', 'wallet'),
      ($1, 'Freelance', 'income', '#55a9ed', 'briefcase'),
      ($1, 'Food & Drinks', 'expense', '#f27c9d', 'utensils'),
      ($1, 'Transport', 'expense', '#8b5cf6', 'bus'),
      ($1, 'Shopping', 'expense', '#eea934', 'shopping-bag'),
      ($1, 'Bills', 'expense', '#35c79a', 'receipt'),
      ($1, 'Other', 'expense', '#55a9ed', 'wallet')`,
    [userId],
  )
}

async function createOAuthUser(provider, subject, email, fullName) {
  return withTransaction(async (client) => {
    const { rows: identityRows } = await client.query(
      `SELECT u.id, u.email, u.full_name, p.avatar_url
       FROM auth_identities AS i
       JOIN users AS u ON u.id = i.user_id
       LEFT JOIN profiles AS p ON p.id = u.id
       WHERE i.provider = $1 AND i.provider_subject = $2`,
      [provider, subject],
    )
    if (identityRows[0]) return identityRows[0]

    const { rows: existingUsers } = await client.query(
      `SELECT u.id, u.email, u.full_name, p.avatar_url
       FROM users AS u LEFT JOIN profiles AS p ON p.id = u.id
       WHERE lower(u.email) = lower($1)`,
      [email],
    )
    let user = existingUsers[0]
    if (!user) {
      const { rows } = await client.query(
        'INSERT INTO users (email, full_name, email_verified) VALUES ($1, $2, true) RETURNING id, email, full_name',
        [email, fullName],
      )
      user = rows[0]
      await createDefaultProfileAndCategories(client, user.id, fullName)
      user.avatar_url = null
    }
    await client.query(
      'INSERT INTO auth_identities (user_id, provider, provider_subject) VALUES ($1, $2, $3)',
      [user.id, provider, subject],
    )
    return user
  })
}

function appleClientSecret() {
  if (
    !env.appleTeamId ||
    !env.appleKeyId ||
    !env.applePrivateKey ||
    !env.appleClientId
  ) {
    throw new AppError('Apple sign-in is not configured.', 503, 'OAUTH_NOT_CONFIGURED')
  }
  return jwt.sign(
    {
      iss: env.appleTeamId,
      aud: 'https://appleid.apple.com',
      sub: env.appleClientId,
    },
    env.applePrivateKey,
    {
      algorithm: 'ES256',
      expiresIn: '5m',
      keyid: env.appleKeyId,
    },
  )
}

async function getOidcConfig(provider) {
  if (oidcConfigs.has(provider)) return oidcConfigs.get(provider)

  let issuer
  let clientId
  let clientSecret
  if (provider === 'google') {
    issuer = 'https://accounts.google.com'
    clientId = env.googleClientId
    clientSecret = env.googleClientSecret
    if (!clientId || !clientSecret) {
      throw new AppError('Google sign-in is not configured.', 503, 'OAUTH_NOT_CONFIGURED')
    }
  } else {
    issuer = 'https://appleid.apple.com'
    clientId = env.appleClientId
    clientSecret = appleClientSecret()
  }

  const config = await oidc.discovery(new URL(issuer), clientId, clientSecret)
  oidcConfigs.set(provider, config)
  return config
}

function oauthCallbackUrl(provider) {
  if (!env.publicApiUrl) {
    throw new AppError('The public backend URL is not configured.', 503, 'OAUTH_NOT_CONFIGURED')
  }
  return `${env.publicApiUrl.replace(/\/$/, '')}/api/v1/auth/oauth/${provider}/callback`
}

function oauthStateCookie(provider) {
  return `finance_tracker_oauth_${provider}`
}

function escapeHtml(value) {
  return value.replace(/[&<>"']/g, (character) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  })[character])
}

function mailTransport() {
  if (!env.smtpHost || !env.smtpFrom) {
    throw new AppError('Password reset email is not configured.', 503, 'EMAIL_NOT_CONFIGURED')
  }
  return nodemailer.createTransport({
    host: env.smtpHost,
    port: env.smtpPort,
    secure: env.smtpPort === 465,
    ...(env.smtpUser
      ? { auth: { user: env.smtpUser, pass: env.smtpPassword } }
      : {}),
  })
}

router.post('/signup', authRateLimit, async (req, res, next) => {
  try {
    const input = parseBody(signupSchema, req.body)
    const email = input.email.toLowerCase()
    const passwordHash = await bcrypt.hash(input.password, 12)
    const user = await withTransaction(async (client) => {
      const { rows } = await client.query(
        'INSERT INTO users (email, password_hash, full_name) VALUES ($1, $2, $3) RETURNING id, email, full_name',
        [email, passwordHash, input.fullName],
      )
      await createDefaultProfileAndCategories(client, rows[0].id, input.fullName)
      return rows[0]
    })
    const data = await setSession(userFromRow(user), res)
    res.status(201).json({ data })
  } catch (error) {
    if (error.code === '23505') {
      return next(new AppError('An account with this email already exists.', 409, 'EMAIL_IN_USE'))
    }
    return next(error)
  }
})

router.post('/login', authRateLimit, async (req, res, next) => {
  try {
    const input = parseBody(loginSchema, req.body)
    const { rows } = await query(
      `SELECT u.id, u.email, u.full_name, u.password_hash, p.avatar_url
       FROM users AS u LEFT JOIN profiles AS p ON p.id = u.id
       WHERE lower(u.email) = lower($1)`,
      [input.email],
    )
    const row = rows[0]
    if (!row?.password_hash || !(await bcrypt.compare(input.password, row.password_hash))) {
      throw new AppError('Email or password is incorrect.', 401, 'INVALID_CREDENTIALS')
    }
    const data = await setSession(userFromRow(row), res)
    res.json({ data })
  } catch (error) {
    return next(error)
  }
})

router.get('/session', requireAuth, (req, res) => {
  res.json({ data: { user: req.user } })
})

router.post('/logout', requireAuth, async (req, res, next) => {
  try {
    await query(
      'UPDATE auth_sessions SET revoked_at = now() WHERE id = $1 AND user_id = $2',
      [req.auth.sessionId, req.auth.userId],
    )
    res.clearCookie(env.authCookieName, cookieOptions('/api/v1'))
    res.json({ data: { signedOut: true } })
  } catch (error) {
    next(error)
  }
})

router.post('/password/forgot', authRateLimit, async (req, res, next) => {
  try {
    const { email } = parseBody(resetRequestSchema, req.body)
    const transport = mailTransport()
    const { rows } = await query(
      'SELECT id, email, full_name FROM users WHERE lower(email) = lower($1)',
      [email],
    )
    if (rows[0]) {
      const token = randomBytes(32).toString('base64url')
      const tokenHash = createHash('sha256').update(token).digest('hex')
      await query(
        `INSERT INTO password_reset_tokens (token_hash, user_id, expires_at)
         VALUES ($1, $2, now() + interval '1 hour')`,
        [tokenHash, rows[0].id],
      )
      const resetUrl = new URL('/reset-password', env.appOrigin)
      resetUrl.searchParams.set('token', token)
      await transport.sendMail({
        from: env.smtpFrom,
        to: rows[0].email,
        subject: 'Reset your Finance Tracker password',
        text: `Hello ${rows[0].full_name || 'there'},\n\nUse this link to reset your password: ${resetUrl.href}\n\nThe link expires in one hour.`,
        html: `<p>Hello ${escapeHtml(rows[0].full_name || 'there')},</p><p><a href="${escapeHtml(resetUrl.href)}">Reset your Finance Tracker password</a></p><p>This link expires in one hour.</p>`,
      })
    }
    res.json({
      data: { message: 'If an account exists for that email, a password reset link has been sent.' },
    })
  } catch (error) {
    next(error)
  }
})

router.post('/password/reset', authRateLimit, async (req, res, next) => {
  try {
    const { token, password } = parseBody(resetSchema, req.body)
    const tokenHash = createHash('sha256').update(token).digest('hex')
    const passwordHash = await bcrypt.hash(password, 12)
    await withTransaction(async (client) => {
      const { rows } = await client.query(
        `SELECT user_id FROM password_reset_tokens
         WHERE token_hash = $1 AND expires_at > now() FOR UPDATE`,
        [tokenHash],
      )
      if (!rows[0]) {
        throw new AppError('This password reset link is invalid or expired.', 400, 'RESET_TOKEN_INVALID')
      }
      await client.query(
        'UPDATE users SET password_hash = $1, updated_at = now() WHERE id = $2',
        [passwordHash, rows[0].user_id],
      )
      await client.query(
        'UPDATE auth_sessions SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL',
        [rows[0].user_id],
      )
      await client.query('DELETE FROM password_reset_tokens WHERE token_hash = $1', [tokenHash])
    })
    res.json({ data: { updated: true } })
  } catch (error) {
    next(error)
  }
})

router.post('/password/update', requireAuth, async (req, res, next) => {
  try {
    const { password } = parseBody(updatePasswordSchema, req.body)
    const passwordHash = await bcrypt.hash(password, 12)
    await query(
      'UPDATE users SET password_hash = $1, updated_at = now() WHERE id = $2',
      [passwordHash, req.auth.userId],
    )
    res.json({ data: { updated: true } })
  } catch (error) {
    next(error)
  }
})

router.get('/oauth/:provider', async (req, res, next) => {
  try {
    const { provider } = req.params
    if (!['google', 'apple'].includes(provider)) {
      throw new AppError('Authentication provider is not supported.', 404)
    }
    requireAuthConfig()
    const config = await getOidcConfig(provider)
    const state = oidc.randomState()
    const nonce = oidc.randomNonce()
    const codeVerifier = oidc.randomPKCECodeVerifier()
    const codeChallenge = await oidc.calculatePKCECodeChallenge(codeVerifier)
    const stateToken = jwt.sign(
      { provider, state, nonce, codeVerifier },
      env.jwtSecret,
      { algorithm: 'HS256', expiresIn: '10m' },
    )
    res.cookie(
      oauthStateCookie(provider),
      stateToken,
      cookieOptions('/api/v1/auth/oauth', 10 * 60 * 1000),
    )
    const authorizationUrl = oidc.buildAuthorizationUrl(config, {
      redirect_uri: oauthCallbackUrl(provider),
      response_type: 'code',
      scope: 'openid email profile',
      state,
      nonce,
      code_challenge: codeChallenge,
      code_challenge_method: 'S256',
    })
    res.redirect(authorizationUrl.href)
  } catch (error) {
    next(error)
  }
})

router.get('/oauth/:provider/callback', async (req, res, next) => {
  const { provider } = req.params
  const stateCookie = oauthStateCookie(provider)
  try {
    if (!['google', 'apple'].includes(provider)) {
      throw new AppError('Authentication provider is not supported.', 404)
    }
    const stateToken = req.cookies?.[stateCookie]
    if (!stateToken) throw new AppError('The authentication request expired. Please try again.', 400)
    const state = jwt.verify(stateToken, env.jwtSecret, { algorithms: ['HS256'] })
    if (state.provider !== provider) {
      throw new AppError('The authentication request is invalid.', 400)
    }
    const config = await getOidcConfig(provider)
    const callbackUrl = new URL(req.originalUrl, env.publicApiUrl)
    const tokens = await oidc.authorizationCodeGrant(config, callbackUrl, {
      expectedState: state.state,
      expectedNonce: state.nonce,
      pkceCodeVerifier: state.codeVerifier,
    })
    const claims = tokens.claims()
    const verifiedEmail = claims?.email_verified === true || claims?.email_verified === 'true'
    if (!claims?.sub || !claims.email || !verifiedEmail) {
      throw new AppError('The provider did not return a verified email address.', 401, 'OAUTH_EMAIL_UNVERIFIED')
    }
    const user = await createOAuthUser(
      provider,
      claims.sub,
      String(claims.email).toLowerCase(),
      String(claims.name || claims.email).slice(0, 120),
    )
    await setSession(userFromRow(user), res)
    res.clearCookie(stateCookie, cookieOptions('/api/v1/auth/oauth'))
    return res.redirect(env.appOrigin)
  } catch (error) {
    console.error(`Unable to complete ${provider} authentication.`, error)
    res.clearCookie(stateCookie, cookieOptions('/api/v1/auth/oauth'))
    if (env.appOrigin) return res.redirect(`${env.appOrigin}/login?authError=oauth_failed`)
    return next(error)
  }
})

export default router
