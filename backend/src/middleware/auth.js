import jwt from 'jsonwebtoken'
import { env } from '../config/env.js'
import { query } from '../config/database.js'
import { AppError } from '../utils/errors.js'

export async function requireAuth(req, _res, next) {
  const token = req.cookies?.[env.authCookieName]
  if (!token) return next(new AppError('Authentication is required.', 401))
  if (env.jwtSecret.length < 32) {
    return next(new AppError('Authentication is not configured.', 503, 'AUTH_NOT_CONFIGURED'))
  }

  let claims
  try {
    claims = jwt.verify(token, env.jwtSecret, { algorithms: ['HS256'] })
  } catch {
    return next(new AppError('The authentication session is invalid or expired.', 401))
  }

  if (!claims.sub || !claims.sid) {
    return next(new AppError('The authentication session is invalid or expired.', 401))
  }

  try {
    const { rows } = await query(
      `SELECT u.id, u.email, u.full_name, p.avatar_url
       FROM auth_sessions AS s
       JOIN users AS u ON u.id = s.user_id
       LEFT JOIN profiles AS p ON p.id = u.id
       WHERE s.id = $1 AND s.user_id = $2
         AND s.revoked_at IS NULL AND s.expires_at > now()`,
      [claims.sid, claims.sub],
    )
    if (!rows[0]) {
      return next(new AppError('The authentication session is invalid or expired.', 401))
    }

    req.auth = { userId: rows[0].id, sessionId: claims.sid }
    req.user = {
      id: rows[0].id,
      email: rows[0].email,
      user_metadata: {
        full_name: rows[0].full_name,
        avatar_url: rows[0].avatar_url,
      },
    }
    return next()
  } catch (error) {
    return next(error)
  }
}
