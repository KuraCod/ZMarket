/**
 * Backend unit tests for ZK Listings API
 */

import { describe, it, expect, beforeAll, afterAll } from '@jest/globals'
import request from 'supertest'
import express from 'express'
import { zkListingsRouter } from '../routes/zklistings'
import { signingService } from '../services/signingService'
import { zkVerifier } from '../services/zkVerifier'

// Mock services
jest.mock('../services/signingService')
jest.mock('../services/zkVerifier')
jest.mock('../services/rateLimiter', () => ({
  checkRateLimit: jest.fn(() => true),
  getRemainingRequests: jest.fn(() => 5),
}))

describe('ZK Listings API', () => {
  let app: express.Application

  beforeAll(() => {
    app = express()
    app.use(express.json())
    app.use('/api/zklistings', zkListingsRouter)
  })

  describe('POST /api/zklistings/verify_fee', () => {
    it('should respond with 410 for deprecated endpoint', async () => {
      await request(app)
        .post('/api/zklistings/verify_fee')
        .send({
          sellerId: 'test_alias',
          listingId: 'test_listing',
          askingPrice: 100000000,
          proofIdentifier: 'test_proof',
          feePaid: 1000000,
        })
        .expect(410)
    })

    it('should reject request with missing fields', async () => {
      await request(app)
        .post('/api/zklistings/verify_fee')
        .send({
          sellerId: 'test_alias',
          // Missing listingId, askingPrice
        })
        .expect(410)
    })

    it('should reject insufficient fee payment', async () => {
      await request(app)
        .post('/api/zklistings/verify_fee')
        .send({
          sellerId: 'test_alias',
          listingId: 'test_listing',
          askingPrice: 100000000,
          proofIdentifier: 'test_proof',
          feePaid: 100, // Too low (should be 1% = 1000000)
        })
        .expect(410)
    })
  })

  describe('POST /api/zklistings/submit_proof', () => {
    it('should submit proof and return success', async () => {
      ;(zkVerifier.verifyProof as jest.Mock).mockResolvedValue(true)

      const response = await request(app)
        .post('/api/zklistings/submit_proof')
        .send({
          zkProof: Array.from(new Uint8Array(192).fill(1)),
          publicInputs: {
            itemHash: Array.from(new Uint8Array(32).fill(1)),
            stakeCommitment: Array.from(new Uint8Array(32).fill(2)),
            nonce: Array.from(new Uint8Array(32).fill(3)),
            aliasCommitment: Array.from(new Uint8Array(32).fill(4)),
          },
          listingId: 'test_listing',
          aliasCommitment: 'test_alias',
        })
        .expect(200)

      expect(response.body).toHaveProperty('success', true)
      expect(response.body).toHaveProperty('listingId')
      expect(response.body).toHaveProperty('proofSize')
    })

    it('should reject proof exceeding maximum size', async () => {
      await request(app)
        .post('/api/zklistings/submit_proof')
        .send({
          zkProof: Array.from(new Uint8Array(3000).fill(1)), // Exceeds max
          publicInputs: {
            itemHash: Array.from(new Uint8Array(32).fill(1)),
            stakeCommitment: Array.from(new Uint8Array(32).fill(2)),
            nonce: Array.from(new Uint8Array(32).fill(3)),
            aliasCommitment: Array.from(new Uint8Array(32).fill(4)),
          },
          listingId: 'test_listing',
          aliasCommitment: 'test_alias',
        })
        .expect(400)
    })

    it('should reject invalid proof when verification enabled', async () => {
      process.env.VERIFY_PROOF_OFF_CHAIN = 'true'
      ;(zkVerifier.verifyProof as jest.Mock).mockResolvedValue(false)

      await request(app)
        .post('/api/zklistings/submit_proof')
        .send({
          zkProof: Array.from(new Uint8Array(192).fill(1)),
          publicInputs: {
            itemHash: Array.from(new Uint8Array(32).fill(1)),
            stakeCommitment: Array.from(new Uint8Array(32).fill(2)),
            nonce: Array.from(new Uint8Array(32).fill(3)),
            aliasCommitment: Array.from(new Uint8Array(32).fill(4)),
          },
          listingId: 'test_listing',
          aliasCommitment: 'test_alias',
        })
        .expect(400)

      delete process.env.VERIFY_PROOF_OFF_CHAIN
    })

    it('should return 500 when off-chain verifier throws', async () => {
      process.env.VERIFY_PROOF_OFF_CHAIN = 'true'
      ;(zkVerifier.verifyProof as jest.Mock).mockRejectedValueOnce(
        new Error('Verification key not loaded while VERIFY_PROOF_OFF_CHAIN=true'),
      )

      await request(app)
        .post('/api/zklistings/submit_proof')
        .send({
          zkProof: Array.from(new Uint8Array(256).fill(1)),
          publicInputs: {
            itemHash: Array.from(new Uint8Array(32).fill(1)),
            stakeCommitment: Array.from(new Uint8Array(32).fill(2)),
            nonce: Array.from(new Uint8Array(32).fill(3)),
            aliasCommitment: Array.from(new Uint8Array(32).fill(4)),
          },
          listingId: 'test_listing',
          aliasCommitment: 'test_alias',
        })
        .expect(500)

      delete process.env.VERIFY_PROOF_OFF_CHAIN
    })
  })

  describe('Rate Limiting', () => {
    it('should enforce rate limits', async () => {
      // Mock rate limiter to return false
      const { checkRateLimit } = require('../services/rateLimiter')
      ;(checkRateLimit as jest.Mock).mockReturnValueOnce(false)

      await request(app)
        .post('/api/zklistings/verify_fee')
        .send({
          sellerId: 'test_alias',
          listingId: 'test_listing',
          askingPrice: 100000000,
          proofIdentifier: 'test_proof',
        })
        .expect(429)
    })
  })
})

