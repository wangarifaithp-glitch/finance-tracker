import cors from 'cors'
import cookieParser from 'cookie-parser'
import express from 'express'
import helmet from 'helmet'
import rateLimit from 'express-rate-limit'
import { env } from './config/env.js'
import { errorHandler, notFoundHandler } from './middleware/errorHandler.js'
import authRoutes from './routes/authRoutes.js'
import financialRoutes from './routes/financialRoutes.js'
import healthRoutes from './routes/healthRoutes.js'
import transactionRoutes from './routes/transactionRoutes.js'
import userDataRoutes from './routes/userDataRoutes.js'

export function createApp() {
  const app = express()

  app.set('trust proxy', 1)
  app.disable('x-powered-by')
  app.use(helmet())
  app.use(
    cors({
      origin(origin, callback) {
        if (!origin || env.corsOrigins.includes(origin)) return callback(null, true)
        callback(new Error('Origin is not allowed by CORS.'))
      },
      credentials: true,
    }),
  )
  app.use(express.json({
    limit: '2mb',
    verify: (req, _res, buffer) => {
      req.rawBody = buffer
    },
  }))
  app.use(cookieParser())
  app.use(
    rateLimit({
      windowMs: env.rateLimitWindowMs,
      limit: env.rateLimitMax,
      standardHeaders: 'draft-7',
      legacyHeaders: false,
      message: {
        error: {
          code: 'RATE_LIMITED',
          message: 'Too many requests. Please try again later.',
        },
      },
    }),
  )

  app.use('/health', healthRoutes)
  app.use('/api/v1/auth', authRoutes)
  app.use('/api/v1/financial', financialRoutes)
  app.use('/api/v1/transactions', transactionRoutes)
  app.use('/api/v1', userDataRoutes)

  app.use(notFoundHandler)
  app.use(errorHandler)
  return app
}
