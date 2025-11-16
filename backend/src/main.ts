/**
 * Backend Service for ZK Anonymous Listings
 * 
 * Handles fee verification, proof submission, and signing services
 * for anonymous listing creation.
 */

import express, { Request, Response, NextFunction } from 'express'
import cors from 'cors'
import rateLimit from 'express-rate-limit'
import { zkListingsRouter } from './routes/zklistings'
import { messagesRouter } from './routes/messages'
import { walletRouter } from './routes/wallet'
import { rpcRouter } from './routes/rpc'
import { pumpfunRouter } from './routes/pumpfun'
import { signingService } from './services/signingService'
import { getMetrics, recordHttpRequest } from './monitoring/metrics'
import type { Server } from 'node:http'

const app = express()
const PORT = process.env.PORT || 5000

// Middleware
app.use(cors())
app.use(express.json())

// HTTP request tracking middleware
app.use((req: Request, res: Response, next: NextFunction) => {
  const startTime = Date.now()
  const route = req.route?.path || req.path
  
  res.on('finish', () => {
    const duration = Date.now() - startTime
    recordHttpRequest(req.method, route, res.statusCode, duration)
  })
  
  next()
})

// Health check endpoint (support legacy /api/health path used by frontend)
const healthHandler = (req: Request, res: Response) => {
  res.json({
    status: 'healthy',
    timestamp: new Date().toISOString(),
    service: 'zk-listings-backend',
  })
}

app.get('/health', healthHandler)
app.get('/api/health', healthHandler)

// Metrics endpoint (Prometheus format)
app.get('/metrics', async (req: Request, res: Response) => {
  try {
    const metrics = await getMetrics()
    res.setHeader('Content-Type', 'text/plain; version=0.0.4')
    res.send(metrics)
  } catch (error) {
    console.error('Error generating metrics:', error)
    res.status(500).send('Error generating metrics')
  }
})

// Global rate limiting (more lenient for API routes)
const globalLimiter = rateLimit({
  windowMs: 1 * 60 * 1000, // 1 minute
  max: 200, // 200 requests per minute per IP (more lenient)
  message: 'Too many requests, please try again later.',
  standardHeaders: true,
  legacyHeaders: false,
  skip: (req) => {
    // Skip rate limiting for health check and metrics
    return req.path === '/health' || req.path === '/metrics'
  },
})

// Apply global rate limiting (except for wallet routes which have their own)
app.use((req, res, next) => {
  // Skip rate limiting for wallet API routes (they handle their own)
  if (req.path.startsWith('/api/wallet') || req.path.startsWith('/api/rpc') || req.path.startsWith('/api/pumpfun')) {
    return next()
  }
  globalLimiter(req, res, next)
})

// Routes
// Note: zkListingsRouter has its own rate limiting middleware
app.use('/api/zklistings', zkListingsRouter)
app.use('/api/messages', messagesRouter)
app.use('/api/wallet', walletRouter)
app.use('/api/rpc', rpcRouter)
app.use('/api/pumpfun', pumpfunRouter)

// Error handling middleware
app.use((err: Error, req: Request, res: Response, next: NextFunction) => {
  console.error('Error:', err)
  res.status(500).json({
    error: 'Internal server error',
    message: process.env.NODE_ENV === 'development' ? err.message : undefined,
  })
})

declare global {
  // eslint-disable-next-line no-var
  var __zkListingsServer: Server | undefined
}

const startServer = () => {
  const server = app.listen(PORT, () => {
    console.log(`ZK Listings Backend running on port ${PORT}`)
    console.log(`Environment: ${process.env.NODE_ENV || 'development'}`)
    console.log(`Rate limit: ${process.env.RATE_LIMIT_PER_HOUR || '10'} per hour`)
  })

  globalThis.__zkListingsServer = server
}

const existingServer = globalThis.__zkListingsServer

if (existingServer) {
  console.log('Detected existing server instance, closing before restart...')
  existingServer.close(() => {
    console.log('Previous server instance closed. Restarting...')
    startServer()
  })
} else {
  startServer()
}

export default app

