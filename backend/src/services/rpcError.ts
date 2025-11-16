type Classification = 'rate-limit' | 'unavailable' | 'unknown'

export function classifyRpcError(error: any): Classification {
  const message = (error?.message || '').toLowerCase()
  const code = (error?.code ?? '').toString().toLowerCase()

  if (
    message.includes('429') ||
    message.includes('rate limit') ||
    code === '429' ||
    message.includes('too many requests')
  ) {
    return 'rate-limit'
  }

  if (
    message.includes('fetch failed') ||
    message.includes('failed to fetch') ||
    message.includes('ecconnrefused') ||
    message.includes('etimedout') ||
    message.includes('socket hang up') ||
    message.includes('network is unreachable') ||
    message.includes('dns') ||
    message.includes('getaddrinfo') ||
    code === 'ecconnrefused' ||
    code === 'etimedout' ||
    error?.cause?.code === 'ECONNREFUSED'
  ) {
    return 'unavailable'
  }

  return 'unknown'
}

