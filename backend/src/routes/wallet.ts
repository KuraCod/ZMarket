/**
 * Wallet API Routes
 * 
 * Proxies RPC calls to avoid CORS and 403 errors from browser
 */

import { Router, Request, Response } from 'express'
import { Connection, PublicKey, LAMPORTS_PER_SOL } from '@solana/web3.js'
import { TOKEN_PROGRAM_ID } from '@solana/spl-token'
import { createLogger } from '../services/logger'
import { classifyRpcError } from '../services/rpcError'

const router = Router()
const log = createLogger({ scope: 'routes/wallet' })

// Rate limiting for wallet routes (more lenient)
import rateLimit from 'express-rate-limit'

const walletRateLimiter = rateLimit({
  windowMs: 1 * 60 * 1000, // 1 minute
  max: 100, // 100 requests per minute per IP
  message: 'Too many wallet requests, please try again later.',
  standardHeaders: true,
  legacyHeaders: false,
})

// Get RPC endpoint from environment or default to the production Helius mainnet endpoint
const RPC_ENDPOINT = (() => {
  const endpoint = process.env.SOLANA_RPC_ENDPOINT?.trim()
  if (endpoint) {
    return endpoint
  }

  const heliusKey = process.env.HELIUS_API_KEY?.trim()
  if (heliusKey) {
    const heliusEndpoint = `https://mainnet.helius-rpc.com/?api-key=${heliusKey}`
    log.info('SOLANA_RPC_ENDPOINT not set, using HELIUS_API_KEY derived endpoint')
    return heliusEndpoint
  }

  if (process.env.NODE_ENV !== 'production') {
    const fallback = 'https://api.mainnet-beta.solana.com'
    log.warn('SOLANA_RPC_ENDPOINT/HELIUS_API_KEY not set, defaulting to public mainnet RPC for development', { fallback })
    return fallback
  }

  throw new Error('SOLANA_RPC_ENDPOINT or HELIUS_API_KEY must be configured in production')
})()
const connection = new Connection(RPC_ENDPOINT, {
  commitment: 'confirmed',
  confirmTransactionInitialTimeout: 60000,
  httpHeaders: process.env.SOLANA_RPC_HEADERS ? JSON.parse(process.env.SOLANA_RPC_HEADERS) : undefined,
  disableRetryOnRateLimit: false,
})

// Helper function to retry RPC calls with exponential backoff
async function retryRpcCall<T>(
  fn: () => Promise<T>,
  maxRetries = 3,
  baseDelay = 1000
): Promise<T> {
  let lastError: any
  for (let attempt = 0; attempt < maxRetries; attempt++) {
    try {
      return await fn()
    } catch (error: any) {
      lastError = error
      
      // Check if it's a rate limit error
      if (error.message?.includes('429') || error.message?.includes('rate limit') || error.code === 429) {
        const delay = baseDelay * Math.pow(2, attempt)
        log.warn('RPC rate limited, scheduling retry', {
          delayMs: delay,
          attempt: attempt + 1,
          maxRetries,
        })
        await new Promise(resolve => setTimeout(resolve, delay))
        continue
      }
      
      // For other errors, throw immediately
      throw error
    }
  }
  throw lastError
}

// Apply rate limiting to wallet routes
router.use(walletRateLimiter)

/**
 * GET /api/wallet/balance/:address
 * Get SOL balance for a wallet address
 */
router.get('/balance/:address', async (req: Request, res: Response) => {
  try {
    const { address } = req.params
    
    if (!address || typeof address !== 'string') {
      return res.status(400).json({ error: 'Invalid wallet address' })
    }

    // Validate address format
    try {
      new PublicKey(address)
    } catch {
      return res.status(400).json({ error: 'Invalid Solana address format' })
    }

    const publicKey = new PublicKey(address)
    const lamports = await retryRpcCall(() => connection.getBalance(publicKey, 'confirmed'))
    const solBalance = lamports / LAMPORTS_PER_SOL

    res.json({
      success: true,
      balance: solBalance,
      lamports: lamports.toString(),
      address,
    })
  } catch (error: any) {
    const classification = classifyRpcError(error)
    log.error('Error fetching wallet balance', { error: error?.message, classification })
    
    if (classification === 'rate-limit') {
      return res.status(429).json({
        error: 'Rate limit exceeded',
        message: 'Too many requests to Solana RPC. Please try again later.',
        retryAfter: 60,
      })
    }
    if (classification === 'unavailable') {
      return res.status(503).json({
        error: 'RPC unavailable',
        message:
          'Unable to reach the configured Solana RPC endpoint. Set SOLANA_RPC_ENDPOINT or ensure the endpoint is accessible.',
      })
    }
    
    res.status(500).json({
      error: 'Failed to fetch wallet balance',
      message: process.env.NODE_ENV === 'development' ? error.message : 'Internal server error',
    })
  }
})

/**
 * GET /api/wallet/tokens/:address
 * Get all token balances for a wallet address
 */
router.get('/tokens/:address', async (req: Request, res: Response) => {
  try {
    const { address } = req.params
    
    if (!address || typeof address !== 'string') {
      return res.status(400).json({ error: 'Invalid wallet address' })
    }

    // Validate address format
    let publicKey: PublicKey
    try {
      publicKey = new PublicKey(address)
    } catch {
      return res.status(400).json({ error: 'Invalid Solana address format' })
    }

    // Fetch token accounts with retry
    const tokenAccountsResponse = await retryRpcCall(() =>
      connection.getParsedTokenAccountsByOwner(
        publicKey,
        {
          programId: TOKEN_PROGRAM_ID,
        },
        'confirmed'
      )
    )
    const tokenAccounts = tokenAccountsResponse.value

    const tokens = tokenAccounts
      .map((account) => {
        const parsedInfo = account.account.data.parsed.info
        const balance = parsedInfo.tokenAmount.uiAmount ?? 0
        
        // Only return tokens with balance > 0
        if (balance === 0) return null

        return {
          mint: parsedInfo.mint,
          balance: balance,
          decimals: parsedInfo.tokenAmount.decimals,
          amount: parsedInfo.tokenAmount.amount,
          uiAmountString: parsedInfo.tokenAmount.uiAmountString,
        }
      })
      .filter((token) => token !== null)

    res.json({
      success: true,
      tokens,
      address,
      count: tokens.length,
    })
  } catch (error: any) {
    const classification = classifyRpcError(error)
    log.error('Error fetching wallet tokens', { error: error?.message, classification })
    
    if (classification === 'rate-limit') {
      return res.status(429).json({
        error: 'Rate limit exceeded',
        message: 'Too many requests to Solana RPC. Please try again later.',
        retryAfter: 60,
      })
    }
    if (classification === 'unavailable') {
      return res.status(503).json({
        error: 'RPC unavailable',
        message:
          'Unable to reach the configured Solana RPC endpoint. Set SOLANA_RPC_ENDPOINT or ensure the endpoint is accessible.',
      })
    }
    
    res.status(500).json({
      error: 'Failed to fetch wallet tokens',
      message: process.env.NODE_ENV === 'development' ? error.message : 'Internal server error',
    })
  }
})

/**
 * GET /api/wallet/account/:address
 * Get complete wallet account info (balance + tokens)
 */
router.get('/account/:address', async (req: Request, res: Response) => {
  try {
    const { address } = req.params
    
    if (!address || typeof address !== 'string') {
      return res.status(400).json({ error: 'Invalid wallet address' })
    }

    // Validate address format
    let publicKey: PublicKey
    try {
      publicKey = new PublicKey(address)
    } catch {
      return res.status(400).json({ error: 'Invalid Solana address format' })
    }

    // Fetch both balance and tokens in parallel with retry
    const [lamports, tokenAccountsResponse] = await Promise.all([
      retryRpcCall(() => connection.getBalance(publicKey, 'confirmed')),
      retryRpcCall(() =>
        connection.getParsedTokenAccountsByOwner(
          publicKey,
          {
            programId: TOKEN_PROGRAM_ID,
          },
          'confirmed'
        )
      ),
    ])
    const tokenAccounts = tokenAccountsResponse.value

    const solBalance = lamports / LAMPORTS_PER_SOL

    const tokens = tokenAccounts
      .map((account) => {
        const parsedInfo = account.account.data.parsed.info
        const balance = parsedInfo.tokenAmount.uiAmount ?? 0
        
        if (balance === 0) return null

        return {
          mint: parsedInfo.mint,
          balance: balance,
          decimals: parsedInfo.tokenAmount.decimals,
          amount: parsedInfo.tokenAmount.amount,
          uiAmountString: parsedInfo.tokenAmount.uiAmountString,
        }
      })
      .filter((token) => token !== null)

    res.json({
      success: true,
      address,
      solBalance,
      lamports: lamports.toString(),
      tokens,
      tokenCount: tokens.length,
    })
  } catch (error: any) {
    const classification = classifyRpcError(error)
    log.error('Error fetching wallet account', { error: error?.message, classification })
    
    if (classification === 'rate-limit') {
      return res.status(429).json({
        error: 'Rate limit exceeded',
        message: 'Too many requests to Solana RPC. Please try again later.',
        retryAfter: 60,
      })
    }
    if (classification === 'unavailable') {
      return res.status(503).json({
        error: 'RPC unavailable',
        message:
          'Unable to reach the configured Solana RPC endpoint. Set SOLANA_RPC_ENDPOINT or ensure the endpoint is accessible.',
      })
    }
    
    res.status(500).json({
      error: 'Failed to fetch wallet account',
      message: process.env.NODE_ENV === 'development' ? error.message : 'Internal server error',
    })
  }
})

export const walletRouter = router

