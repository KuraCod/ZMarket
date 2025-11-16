/**
 * Unit tests for Signing Service
 */

import { describe, it, expect, beforeEach } from '@jest/globals'
import { SigningService } from '../services/signingService'

describe('SigningService', () => {
  let signingService: SigningService

  beforeEach(() => {
    // Mock environment variable
    process.env.ZK_VERIFIER_KEY = 'AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8='
    
    // Create new instance for each test
    signingService = new SigningService()
  })

  describe('signFeePayment', () => {
    it('should generate signature for fee payment', async () => {
      const payload = {
        listingId: 'test_listing',
        feeAmount: 1000000,
        aliasCommitment: 'test_alias',
        timestamp: Date.now(),
      }

      const signature = await signingService.signFeePayment(payload)

      expect(signature).toBeInstanceOf(Uint8Array)
      expect(signature.length).toBe(64)
    })

    it('should generate different signatures for different payloads', async () => {
      const payload1 = {
        listingId: 'listing1',
        feeAmount: 1000000,
        aliasCommitment: 'alias1',
        timestamp: Date.now(),
      }

      const payload2 = {
        listingId: 'listing2',
        feeAmount: 2000000,
        aliasCommitment: 'alias2',
        timestamp: Date.now(),
      }

      const sig1 = await signingService.signFeePayment(payload1)
      const sig2 = await signingService.signFeePayment(payload2)

      expect(sig1).not.toEqual(sig2)
    })
  })

  describe('verifySignature', () => {
    it('should verify valid signature', async () => {
      const payload = {
        listingId: 'test_listing',
        feeAmount: 1000000,
        aliasCommitment: 'test_alias',
        timestamp: Date.now(),
      }

      const signature = await signingService.signFeePayment(payload)
      const publicKey = signingService.getPublicKey()

      const isValid = await signingService.verifySignature(signature, payload, publicKey)

      expect(isValid).toBe(true)
    })

    it('should reject invalid signature', async () => {
      const payload = {
        listingId: 'test_listing',
        feeAmount: 1000000,
        aliasCommitment: 'test_alias',
        timestamp: Date.now(),
      }

      const signature = await signingService.signFeePayment(payload)
      signature[0] ^= 0xff
      const publicKey = signingService.getPublicKey()

      const isValid = await signingService.verifySignature(signature, payload, publicKey)
      expect(isValid).toBe(false)
    })
  })

  describe('getPublicKey', () => {
    it('should return public key', () => {
      const publicKey = signingService.getPublicKey()

      expect(publicKey).toBeInstanceOf(Buffer)
      expect(publicKey.length).toBeGreaterThan(0)
    })
  })
})

