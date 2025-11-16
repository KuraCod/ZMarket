/**
 * Metrics Collection for ZK Anonymous Listings
 * 
 * Exports Prometheus-compatible metrics using prom-client
 */

import { Registry, Counter, Gauge, Histogram } from 'prom-client'

// Create a metrics registry
const register = new Registry()

// Add default metrics (CPU, memory, etc.)
register.setDefaultLabels({
  app: 'zmarket-otc-backend',
})

// Metrics Definitions

// Counter: Total number of anonymous listings created
export const anonymousListingCount = new Counter({
  name: 'anonymous_listing_count_total',
  help: 'Total number of anonymous listings created',
  labelNames: ['mode'],
  registers: [register],
})

// Counter: Total number of proof verification attempts
export const proofVerificationAttempts = new Counter({
  name: 'proof_verification_attempts_total',
  help: 'Total number of proof verification attempts',
  labelNames: ['result'], // 'success' or 'failure'
  registers: [register],
})

// Counter: Total number of proof verification failures
export const proofVerificationFailures = new Counter({
  name: 'proof_verification_failures_total',
  help: 'Total number of proof verification failures',
  registers: [register],
})

// Counter: Total number of on-chain fee transfers
export const onChainFeeTransfers = new Counter({
  name: 'onchain_fee_transfers_total',
  help: 'Total number of on-chain fee transfers',
  registers: [register],
})

// Gauge: Current total amount of fees collected
export const feeCollectionAmount = new Gauge({
  name: 'fee_collection_amount_sol',
  help: 'Total amount of fees collected in SOL',
  registers: [register],
})

// Gauge: Current rate limiting triggers
export const rateLimitTriggers = new Gauge({
  name: 'rate_limit_triggers_total',
  help: 'Total number of rate limit triggers',
  labelNames: ['endpoint'],
  registers: [register],
})

// Histogram: Proof generation time (client-side)
export const clientProofGenTime = new Histogram({
  name: 'client_proof_gen_time_ms',
  help: 'Client-side proof generation time in milliseconds',
  buckets: [100, 500, 1000, 2000, 5000, 10000, 30000],
  registers: [register],
})

// Histogram: Proof verification time (backend)
export const proofVerificationTime = new Histogram({
  name: 'proof_verification_time_ms',
  help: 'Backend proof verification time in milliseconds',
  buckets: [10, 50, 100, 200, 500, 1000, 2000],
  registers: [register],
})

// Histogram: Transaction confirmation time
export const transactionConfirmationTime = new Histogram({
  name: 'tx_confirmation_time_ms',
  help: 'Transaction confirmation time in milliseconds',
  buckets: [500, 1000, 2000, 5000, 10000, 30000, 60000],
  registers: [register],
})

// Histogram: Backend request duration
export const requestDuration = new Histogram({
  name: 'http_request_duration_ms',
  help: 'HTTP request duration in milliseconds',
  labelNames: ['method', 'route', 'status'],
  buckets: [10, 50, 100, 200, 500, 1000, 2000, 5000],
  registers: [register],
})

// Counter: Backend request count
export const requestCount = new Counter({
  name: 'http_requests_total',
  help: 'Total number of HTTP requests',
  labelNames: ['method', 'route', 'status'],
  registers: [register],
})

// Gauge: Active listings count (if tracking)
export const activeListingsCount = new Gauge({
  name: 'active_listings_count',
  help: 'Current number of active listings',
  registers: [register],
})

// Gauge: Backend service uptime
export const serviceUptime = new Gauge({
  name: 'service_uptime_seconds',
  help: 'Service uptime in seconds',
  registers: [register],
})

// Track service start time
const startTime = Date.now()
setInterval(() => {
  serviceUptime.set((Date.now() - startTime) / 1000)
}, 10000) // Update every 10 seconds

// Convenience functions
export function incrementAnonymousListingCount(mode: 'standard' | 'anonymous' = 'anonymous') {
  anonymousListingCount.inc({ mode })
}

export function recordProofVerification(success: boolean, durationMs: number) {
  proofVerificationAttempts.inc({ result: success ? 'success' : 'failure' })
  proofVerificationTime.observe(durationMs)
  if (!success) {
    proofVerificationFailures.inc()
  }
}

export function recordOnChainFeeTransfer(amount: number) {
  onChainFeeTransfers.inc()
  feeCollectionAmount.inc(amount / 1e9) // Convert lamports to SOL
}

export function recordClientProofGenTime(ms: number) {
  clientProofGenTime.observe(ms)
}

export function recordTransactionConfirmationTime(ms: number) {
  transactionConfirmationTime.observe(ms)
}

export function recordRateLimitTrigger(endpoint: string) {
  rateLimitTriggers.inc({ endpoint })
}

export function recordHttpRequest(method: string, route: string, status: number, durationMs: number) {
  requestCount.inc({ method, route, status: status.toString() })
  requestDuration.observe({ method, route, status: status.toString() }, durationMs)
}

export function updateActiveListingsCount(count: number) {
  activeListingsCount.set(count)
}

// Export metrics in Prometheus format
export function getMetrics() {
  return register.metrics()
}

// Export registry for custom metrics
export { register }
