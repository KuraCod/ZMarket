import { classifyRpcError } from '../services/rpcError'

describe('wallet routes helpers', () => {
  describe('classifyRpcError', () => {
    it('detects rate limit errors by message', () => {
      const error = new Error('RPC responded with status 429 Too Many Requests')
      expect(classifyRpcError(error)).toBe('rate-limit')
    })

    it('detects rate limit errors by code', () => {
      const error = { message: 'Some other text', code: 429 }
      expect(classifyRpcError(error)).toBe('rate-limit')
    })

    it('detects unavailable errors by message', () => {
      const error = new Error('Fetch failed: request to https://example.com failed, reason: connect ECONNREFUSED')
      expect(classifyRpcError(error)).toBe('unavailable')
    })

    it('detects unavailable errors by cause code', () => {
      const error = {
        message: 'Request failed',
        cause: { code: 'ECONNREFUSED' },
      }
      expect(classifyRpcError(error)).toBe('unavailable')
    })

    it('returns unknown for other errors', () => {
      const error = new Error('Unexpected error')
      expect(classifyRpcError(error)).toBe('unknown')
    })
  })
})

