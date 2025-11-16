/**
 * Feature Flags Configuration
 * 
 * Controls feature availability across the backend service
 */

export interface FeatureFlags {
  anonymousListing: boolean
  proofVerification: boolean
  rateLimiting: boolean
}

/**
 * Get feature flags from environment variables
 */
export function getFeatureFlags(): FeatureFlags {
  const isProduction = process.env.NODE_ENV === 'production'
  const parseFlag = (value: string | undefined, fallback: boolean): boolean => {
    if (value === 'true') return true
    if (value === 'false') return false
    return fallback
  }

  return {
    anonymousListing: parseFlag(process.env.FEATURE_ANONYMOUS_LISTING, !isProduction),
    proofVerification: parseFlag(process.env.VERIFY_PROOF_OFF_CHAIN, false),
    rateLimiting: parseFlag(process.env.ENABLE_RATE_LIMITING, true),
  }
}

/**
 * Check if anonymous listing feature is enabled
 */
export function isAnonymousListingEnabled(): boolean {
  return getFeatureFlags().anonymousListing
}

/**
 * Check if proof verification is enabled
 */
export function isProofVerificationEnabled(): boolean {
  return getFeatureFlags().proofVerification
}

