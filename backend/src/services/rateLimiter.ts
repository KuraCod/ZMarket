/**
 * Rate Limiter Service
 * 
 * Implements rate limiting for anonymous listings
 * Supports both in-memory and database-backed storage
 */

import { getFeatureFlags } from '../config/featureFlags'

interface RateLimitRecord {
  count: number
  windowStart: number
}

// In-memory store (for development)
// In production, use Redis or database
const rateLimitStore = new Map<string, RateLimitRecord>()

const RATE_LIMIT_WINDOW_MS = 60 * 60 * 1000 // 1 hour
const DEFAULT_RATE_LIMIT = parseInt(process.env.RATE_LIMIT_PER_HOUR || '10', 10)

/**
 * Check if request should be rate limited
 * 
 * @param identifier - Alias commitment or IP address
 * @param identifierType - 'alias' or 'ip'
 * @returns true if allowed, false if rate limited
 */
export function checkRateLimit(
  identifier: string,
  identifierType: 'alias' | 'ip' = 'alias'
): boolean {
  if (!getFeatureFlags().rateLimiting) {
    return true // Rate limiting disabled
  }

  const key = `${identifierType}:${identifier}`
  const now = Date.now()
  const record = rateLimitStore.get(key)

  if (!record) {
    // First request
    rateLimitStore.set(key, {
      count: 1,
      windowStart: now,
    })
    return true
  }

  // Check if window has expired
  if (now - record.windowStart >= RATE_LIMIT_WINDOW_MS) {
    // Reset window
    rateLimitStore.set(key, {
      count: 1,
      windowStart: now,
    })
    return true
  }

  // Check if limit exceeded
  if (record.count >= DEFAULT_RATE_LIMIT) {
    return false
  }

  // Increment count
  record.count++
  rateLimitStore.set(key, record)
  return true
}

/**
 * Get remaining requests in current window
 */
export function getRemainingRequests(
  identifier: string,
  identifierType: 'alias' | 'ip' = 'alias'
): number {
  const key = `${identifierType}:${identifier}`
  const record = rateLimitStore.get(key)

  if (!record) {
    return DEFAULT_RATE_LIMIT
  }

  const now = Date.now()
  if (now - record.windowStart >= RATE_LIMIT_WINDOW_MS) {
    return DEFAULT_RATE_LIMIT
  }

  return Math.max(0, DEFAULT_RATE_LIMIT - record.count)
}

/**
 * Clear rate limit for identifier (for testing/admin)
 */
export function clearRateLimit(identifier: string, identifierType: 'alias' | 'ip' = 'alias'): void {
  const key = `${identifierType}:${identifier}`
  rateLimitStore.delete(key)
}

/**
 * Clean up expired entries (should be called periodically)
 */
export function cleanupExpiredEntries(): void {
  const now = Date.now()
  for (const [key, record] of rateLimitStore.entries()) {
    if (now - record.windowStart >= RATE_LIMIT_WINDOW_MS) {
      rateLimitStore.delete(key)
    }
  }
}

// Run cleanup every 5 minutes
if (typeof setInterval !== 'undefined') {
  setInterval(cleanupExpiredEntries, 5 * 60 * 1000)
}

