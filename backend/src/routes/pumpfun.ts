/**
 * Pump.fun API Proxy Routes
 * 
 * Proxies Pump.fun API calls to avoid CORS errors
 */

import { Router } from 'express'
import type { Request, Response as ExpressResponse } from 'express'
import rateLimit from 'express-rate-limit'

const router = Router()

const pumpfunRateLimiter = rateLimit({
  windowMs: 1 * 60 * 1000, // 1 minute
  max: 50, // 50 requests per minute per IP
  message: 'Too many Pump.fun requests, please try again later.',
  standardHeaders: true,
  legacyHeaders: false,
})

router.use(pumpfunRateLimiter)

/**
 * GET /api/pumpfun/coins/:mint
 * Get token info from Pump.fun
 */
router.get('/coins/:mint', async (req: Request, res: ExpressResponse) => {
  try {
    const { mint } = req.params
    
    if (!mint || typeof mint !== 'string') {
      return res.status(400).json({ error: 'Invalid mint address' })
    }

    // Try multiple Pump.fun API endpoints
    let response: globalThis.Response | null = null
    let lastError: Error | null = null
    
    // Try primary endpoint
    try {
      response = await fetch(
        `https://frontend-api.pump.fun/coins/${mint}`,
        {
          headers: {
            'Accept': 'application/json',
            'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
            'Referer': 'https://pump.fun/',
          },
        }
      )
    } catch (error) {
      lastError = error as Error
    }
    
    // If primary fails, try alternative endpoint
    if (!response || !response.ok) {
      try {
        response = await fetch(
          `https://pump.fun/api/coins/${mint}`,
          {
            headers: {
              'Accept': 'application/json',
              'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
            },
          }
        )
      } catch (error) {
        lastError = error as Error
      }
    }
    
    if (!response) {
      throw lastError || new Error('Failed to fetch from Pump.fun')
    }

    if (!response.ok) {
      if (response.status === 404) {
        return res.status(404).json({ error: 'Token not found on Pump.fun' })
      }
      return res.status(response.status).json({
        error: 'Failed to fetch from Pump.fun',
        status: response.status,
      })
    }

    const data = await response.json()
    
    res.json({
      success: true,
      data,
    })
  } catch (error: any) {
    console.error('Error fetching Pump.fun data:', error)
    res.status(500).json({
      error: 'Failed to fetch Pump.fun data',
      message: error.message || 'Unknown error',
    })
  }
})

export const pumpfunRouter = router

