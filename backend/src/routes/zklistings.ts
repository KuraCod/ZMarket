/**
 * ZK Listings API Routes
 * 
 * Handles fee verification and proof submission endpoints
 */

import { Router, Request, Response, NextFunction } from 'express'
import { signingService } from '../services/signingService'
import { zkVerifier } from '../services/zkVerifier'
import { proofSessionManager } from '../services/proofSessions'
import { isAnonymousListingEnabled } from '../config/featureFlags'
import { checkRateLimit, getRemainingRequests } from '../services/rateLimiter'
import {
  incrementAnonymousListingCount,
  recordProofVerification,
  recordRateLimitTrigger,
  recordHttpRequest,
} from '../monitoring/metrics'
import { createLogger } from '../services/logger'

export const zkListingsRouter = Router()
const log = createLogger({ scope: 'routes/zklistings' })

// Middleware to check feature flag
zkListingsRouter.use((req: Request, res: Response, next: NextFunction) => {
  if (!isAnonymousListingEnabled()) {
    return res.status(503).json({
      error: 'Anonymous listing feature is currently disabled',
    })
  }
  next()
})

// Rate limiting middleware
zkListingsRouter.use((req: Request, res: Response, next: NextFunction) => {
  // Get identifier (alias or IP)
  const identifier = (req.body?.sellerId || req.body?.aliasCommitment) || req.ip
  const identifierType = req.body?.sellerId ? 'alias' : 'ip'

  if (!checkRateLimit(identifier, identifierType)) {
    recordRateLimitTrigger(req.path)
    return res.status(429).json({
      error: 'Rate limit exceeded',
      message: 'Too many requests. Please try again later.',
      retryAfter: 3600, // 1 hour in seconds
      remaining: 0,
    })
  }

  // Add remaining requests to response headers
  res.setHeader('X-RateLimit-Remaining', getRemainingRequests(identifier, identifierType))
  res.setHeader('X-RateLimit-Limit', '10')
  res.setHeader('X-RateLimit-Reset', new Date(Date.now() + 3600000).toISOString())

  next()
})

/**
 * POST /api/zklistings/verify_fee
 * 
 * DEPRECATED: Fee verification endpoint removed - fees are now paid on-chain
 * This endpoint is kept for backward compatibility but returns an error
 */
zkListingsRouter.post('/verify_fee', async (req: Request, res: Response) => {
  return res.status(410).json({
    error: 'Fee verification endpoint deprecated',
    message: 'Fees are now paid on-chain in the same transaction. No backend verification needed.',
  })
})

/**
 * POST /api/zklistings/submit_proof
 * 
 * Submits ZK proof for off-chain verification (optional)
 * Stores proof metadata for audit purposes
 */
zkListingsRouter.post('/submit_proof', async (req: Request, res: Response) => {
  try {
    const { zkProof, publicInputs, listingId, aliasCommitment } = req.body

    // Validate input
    if (!zkProof || !publicInputs || !listingId || !aliasCommitment) {
      return res.status(400).json({
        error: 'Missing required fields',
        required: ['zkProof', 'publicInputs', 'listingId', 'aliasCommitment'],
      })
    }

    // Validate proof format
    const proofBytes = new Uint8Array(zkProof)
    if (proofBytes.length > 2048) {
      return res.status(400).json({
        error: 'Proof size exceeds maximum (2048 bytes)',
        size: proofBytes.length,
      })
    }

    // Optional: Verify proof off-chain before on-chain submission
    // This can help catch invalid proofs early
    const verifyOffChain = process.env.VERIFY_PROOF_OFF_CHAIN === 'true'
    const startTime = Date.now()
    
    if (verifyOffChain) {
      const isValid = await zkVerifier.verifyProof(proofBytes, publicInputs)
      const verificationTime = Date.now() - startTime
      recordProofVerification(isValid, verificationTime)
      
      if (!isValid) {
        return res.status(400).json({
          error: 'Proof verification failed',
        })
      }
    }

    // Store proof metadata in database for audit (if implemented)
    // Store: listingId, aliasCommitment, proof size, timestamp, verification result

    log.info('Proof submitted', {
      listingId,
      aliasCommitment: typeof aliasCommitment === 'string' ? `${aliasCommitment.slice(0, 8)}…` : undefined,
      proofSize: proofBytes.length,
      verified: verifyOffChain,
    })

    res.json({
      success: true,
      listingId,
      proofSize: proofBytes.length,
      verified: verifyOffChain,
    })
  } catch (error) {
    log.error('Proof submission error', {
      error: error instanceof Error ? error.message : 'unknown',
    })
    res.status(500).json({
      error: 'Failed to submit proof',
      message: error instanceof Error ? error.message : 'Unknown error',
    })
  }
})

/**
 * POST /api/zklistings/proof_sessions
 *
 * Starts a managed proof generation session on the backend. Returns the session id and initial snapshot.
 */
zkListingsRouter.post('/proof_sessions', async (req: Request, res: Response) => {
  try {
    const snapshot = await proofSessionManager.createSession(req.body)
    res.status(202).json({
      sessionId: snapshot.id,
      snapshot,
      statusUrl: `/api/zklistings/proof_sessions/${snapshot.id}`,
      eventsUrl: `/api/zklistings/proof_sessions/${snapshot.id}/events`,
    })
  } catch (error) {
    log.error('Failed to start proof session', {
      error: error instanceof Error ? error.message : 'unknown',
    })
    res.status(400).json({
      error: 'Failed to start proof session',
      message: error instanceof Error ? error.message : 'Unknown error',
    })
  }
})

/**
 * GET /api/zklistings/proof_sessions/:id
 *
 * Returns the latest snapshot of a proof session.
 */
zkListingsRouter.get('/proof_sessions/:id', (req: Request, res: Response) => {
  const snapshot = proofSessionManager.getSession(req.params.id)
  if (!snapshot) {
    return res.status(404).json({ error: 'Proof session not found' })
  }
  res.json(snapshot)
})

/**
 * GET /api/zklistings/proof_sessions/:id/events
 *
 * Server-sent events stream with progress updates for a proof session.
 */
zkListingsRouter.get('/proof_sessions/:id/events', (req: Request, res: Response) => {
  const snapshot = proofSessionManager.getSession(req.params.id)
  if (!snapshot) {
    return res.status(404).json({ error: 'Proof session not found' })
  }

  res.writeHead(200, {
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
  })

  const sendEvent = (event: string, data: unknown) => {
    res.write(`event: ${event}\n`)
    res.write(`data: ${JSON.stringify(data)}\n\n`)
  }

  sendEvent('snapshot', snapshot)

  const unsubscribe = proofSessionManager.subscribe(req.params.id, (update) => {
    sendEvent('snapshot', update)
    if (update.status === 'succeeded' || update.status === 'failed') {
      sendEvent('complete', update)
    }
  })

  const keepAlive = setInterval(() => {
    res.write('event: ping\n')
    res.write('data: {}\n\n')
  }, 15000)

  req.on('close', () => {
    if (unsubscribe) unsubscribe()
    clearInterval(keepAlive)
  })
})

