/**
 * RPC Proxy Routes
 * 
 * Proxies Solana RPC calls to avoid CORS and 403 errors from browser
 * Used for transaction building (getRecentBlockhash, sendTransaction, etc.)
 */

import { Router, Request, Response } from 'express'
import { Connection, PublicKey, SYSVAR_CLOCK_PUBKEY } from '@solana/web3.js'
import rateLimit from 'express-rate-limit'
import { createLogger } from '../services/logger'
import { classifyRpcError } from '../services/rpcError'

const router = Router()
const log = createLogger({ scope: 'routes/rpc' })

// Rate limiting for RPC routes
const rpcRateLimiter = rateLimit({
  windowMs: 1 * 60 * 1000, // 1 minute
  max: 50, // 50 requests per minute per IP for RPC calls
  message: 'Too many RPC requests, please try again later.',
  standardHeaders: true,
  legacyHeaders: false,
})

router.use(rpcRateLimiter)

// Get RPC endpoint from environment (defaults to Helius mainnet endpoint)
const RPC_ENDPOINT = (() => {
  const endpoint = process.env.SOLANA_RPC_ENDPOINT?.trim()
  if (endpoint) {
    return endpoint
  }

  const heliusKey = process.env.HELIUS_API_KEY?.trim()
  if (heliusKey) {
    const heliusEndpoint = `https://mainnet.helius-rpc.com/?api-key=${heliusKey}`
    console.info('SOLANA_RPC_ENDPOINT not set, using HELIUS_API_KEY derived endpoint')
    return heliusEndpoint
  }

  if (process.env.NODE_ENV !== 'production') {
    const fallback = 'https://api.mainnet-beta.solana.com'
    console.warn('SOLANA_RPC_ENDPOINT/HELIUS_API_KEY not set, defaulting to public mainnet RPC for development', { fallback })
    return fallback
  }
  throw new Error('SOLANA_RPC_ENDPOINT or HELIUS_API_KEY must be configured in production')
})()
const connection = new Connection(RPC_ENDPOINT, {
  commitment: 'confirmed',
  confirmTransactionInitialTimeout: 60000,
})

/**
 * POST /api/rpc/getRecentBlockhash
 * Proxy for getRecentBlockhash RPC call
 */
router.post('/getRecentBlockhash', async (req: Request, res: Response) => {
  try {
    const { commitment } = req.body || {}
    
    const blockhash = await connection.getRecentBlockhash(commitment || 'confirmed')
    
    res.json({
      success: true,
      blockhash: blockhash.blockhash,
      feeCalculator: blockhash.feeCalculator,
    })
  } catch (error: any) {
    const classification = classifyRpcError(error)
    log.error('Error getting recent blockhash', { error: error?.message, classification })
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
        message: 'Unable to reach the configured Solana RPC endpoint. Ensure SOLANA_RPC_ENDPOINT is set and reachable.',
      })
    }
    res.status(500).json({
      error: 'Failed to get recent blockhash',
      message: error.message || 'Unknown error',
    })
  }
})

/**
 * POST /api/rpc/getLatestBlockhash
 * Proxy for getLatestBlockhash RPC call (newer method)
 */
router.post('/getLatestBlockhash', async (req: Request, res: Response) => {
  try {
    const { commitment } = req.body || {}
    
    const blockhash = await connection.getLatestBlockhash(commitment || 'confirmed')
    
    res.json({
      success: true,
      blockhash: blockhash.blockhash,
      lastValidBlockHeight: blockhash.lastValidBlockHeight,
    })
  } catch (error: any) {
    const classification = classifyRpcError(error)
    log.error('Error getting latest blockhash', { error: error?.message, classification })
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
        message: 'Unable to reach the configured Solana RPC endpoint. Ensure SOLANA_RPC_ENDPOINT is set and reachable.',
      })
    }
    res.status(500).json({
      error: 'Failed to get latest blockhash',
      message: error.message || 'Unknown error',
    })
  }
})

/**
 * POST /api/rpc/sendTransaction
 * Proxy for sendTransaction RPC call
 * Note: This is a proxy - the wallet still signs the transaction
 */
router.post('/sendTransaction', async (req: Request, res: Response) => {
  try {
    const { transaction, skipPreflight, maxRetries, preflightCommitment } = req.body
    
    if (!transaction) {
      return res.status(400).json({ error: 'Transaction is required' })
    }

    // Deserialize transaction from base64
    const txBuffer = Buffer.from(transaction, 'base64')
    const { Transaction } = await import('@solana/web3.js')
    const tx = Transaction.from(txBuffer)

    const signature = await connection.sendRawTransaction(
      tx.serialize(),
      {
        skipPreflight,
        maxRetries,
        preflightCommitment,
      }
    )

    res.json({
      success: true,
      signature,
    })
  } catch (error: any) {
    const classification = classifyRpcError(error)
    log.error('Error sending transaction', {
      error: error?.message,
      classification,
    })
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
        message: 'Unable to reach the configured Solana RPC endpoint. Ensure SOLANA_RPC_ENDPOINT is set and reachable.',
      })
    }
    res.status(500).json({
      error: 'Failed to send transaction',
      message: error.message || 'Unknown error',
    })
  }
})

/**
 * POST /api/rpc/confirmTransaction
 * Proxy for confirmTransaction RPC call
 */
router.post('/confirmTransaction', async (req: Request, res: Response) => {
  try {
    const { signature, commitment } = req.body
    
    if (!signature) {
      return res.status(400).json({ error: 'Signature is required' })
    }

    const status = await connection.confirmTransaction(
      signature,
      commitment || 'confirmed'
    )

    res.json({
      success: true,
      status,
    })
  } catch (error: any) {
    const classification = classifyRpcError(error)
    log.error('Error confirming transaction', { error: error?.message, classification })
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
        message: 'Unable to reach the configured Solana RPC endpoint. Ensure SOLANA_RPC_ENDPOINT is set and reachable.',
      })
    }
    res.status(500).json({
      error: 'Failed to confirm transaction',
      message: error.message || 'Unknown error',
    })
  }
})

/**
 * POST /api/rpc/request
 * Generic RPC proxy for any Solana RPC method
 */
router.post('/request', async (req: Request, res: Response) => {
  const { method, params } = req.body ?? {}

  if (!method || typeof method !== 'string') {
    return res.status(400).json({ error: 'RPC method is required' })
  }

  try {
    const response = await (connection as any)._rpcRequest(method, params || [])

    res.json({
      success: true,
      result: response,
    })
  } catch (error: any) {
    const classification = classifyRpcError(error)
    log.error('Error in RPC request', { error: error?.message, method, classification })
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
        message: 'Unable to reach the configured Solana RPC endpoint. Ensure SOLANA_RPC_ENDPOINT is set and reachable.',
      })
    }
    res.status(500).json({
      error: 'RPC request failed',
      message: error.message || 'Unknown error',
    })
  }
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
      if (error.message?.includes('429') || error.message?.includes('rate limit') || error.code === 429 || error.message?.includes('Too Many Requests')) {
        const delay = baseDelay * Math.pow(2, attempt)
        log.warn('RPC rate limited, scheduling retry', {
          attempt: attempt + 1,
          maxRetries,
          delayMs: delay,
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

/**
 * POST /api/rpc/getProgramAccounts
 * Proxy getProgramAccounts call to avoid CORS and 403 errors
 */
router.post('/getProgramAccounts', async (req: Request, res: Response) => {
  try {
    const { programId, filters, commitment } = req.body

    if (!programId) {
      return res.status(400).json({ error: 'Program ID is required' })
    }

    const programPublicKey = new PublicKey(programId)
    
    // Use retry logic to handle rate limiting
    const accounts = await retryRpcCall(() =>
      connection.getProgramAccounts(
      programPublicKey,
      {
        filters: filters || [],
        commitment: commitment || 'confirmed',
      }
      ),
      3, // max retries
      2000 // base delay of 2 seconds for getProgramAccounts (heavier operation)
    )

    // Serialize account data for transport
    const serializedAccounts = accounts.map(({ pubkey, account }) => ({
      pubkey: pubkey.toBase58(),
      account: {
        executable: account.executable,
        owner: account.owner.toBase58(),
        lamports: account.lamports.toString(),
        data: account.data.toString('base64'),
        rentEpoch: account.rentEpoch?.toString(),
      },
    }))

    res.json({
      success: true,
      accounts: serializedAccounts,
    })
  } catch (error: any) {
    const classification = classifyRpcError(error)
    log.error('Error in getProgramAccounts', { error: error?.message, classification })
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
        message: 'Unable to reach the configured Solana RPC endpoint. Ensure SOLANA_RPC_ENDPOINT is set and reachable.',
      })
    }
    res.status(500).json({ error: 'getProgramAccounts failed', message: error.message })
  }
})

/**
 * POST /api/rpc/getAccountInfo
 * Proxy getAccountInfo call to avoid CORS and 403 errors
 */
router.post('/getAccountInfo', async (req: Request, res: Response) => {
  try {
    const { accountId, commitment } = req.body

    if (!accountId) {
      return res.status(400).json({ error: 'Account ID is required' })
    }

    const accountPublicKey = new PublicKey(accountId)
    
    const accountInfo = await retryRpcCall(
      () => connection.getAccountInfo(accountPublicKey, commitment || 'confirmed'),
      3,
      1500,
    )

    if (!accountInfo) {
      return res.json({
        success: true,
        account: null,
      })
    }

    // Validate account data is present and not empty
    if (!accountInfo.data || accountInfo.data.length === 0) {
      return res.status(500).json({
        error: 'Account data is empty',
        message: `Account ${accountId} returned empty data`,
      })
    }

    // Special validation for Clock sysvar (should be 108 bytes)
    if (accountPublicKey.equals(SYSVAR_CLOCK_PUBKEY) && accountInfo.data.length < 108) {
      console.error('Clock sysvar data length mismatch:', {
        expected: 108,
        actual: accountInfo.data.length,
        firstBytes: Array.from(accountInfo.data.slice(0, 20)).map(b => b.toString(16).padStart(2, '0')).join(' ')
      })
      return res.status(500).json({
        error: 'Invalid Clock sysvar data',
        message: `Clock sysvar should be 108 bytes, got ${accountInfo.data.length}`,
        dataLength: accountInfo.data.length,
      })
    }

    // Serialize account data for transport
    const base64Data = accountInfo.data.toString('base64')
    
    // Verify base64 encoding preserved data length
    const decodedLength = Buffer.from(base64Data, 'base64').length
    if (decodedLength !== accountInfo.data.length) {
      console.error('Base64 encoding length mismatch:', {
        original: accountInfo.data.length,
        decoded: decodedLength,
        base64Length: base64Data.length
      })
      return res.status(500).json({
        error: 'Data serialization error',
        message: 'Base64 encoding did not preserve data length',
      })
    }

    res.json({
      success: true,
      account: {
        executable: accountInfo.executable,
        owner: accountInfo.owner.toBase58(),
        lamports: accountInfo.lamports.toString(),
        data: base64Data,
        rentEpoch: accountInfo.rentEpoch?.toString(),
      },
    })
  } catch (error: any) {
    const classification = classifyRpcError(error)
    log.error('Error in getAccountInfo', { error: error?.message, classification })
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
        message: 'Unable to reach the configured Solana RPC endpoint. Ensure SOLANA_RPC_ENDPOINT is set and reachable.',
      })
    }
    res.status(500).json({ error: 'getAccountInfo failed', message: error.message })
  }
})

export const rpcRouter = router

