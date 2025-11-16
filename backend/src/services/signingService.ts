import nacl from 'tweetnacl'

/**
 * Fee payment payload structure
 */
export interface FeePaymentPayload {
  listingId: string
  feeAmount: number
  aliasCommitment: string
  timestamp: number
}

/**
 * Signing service for fee payment verification
 */
export class SigningService {
  private privateKey: Uint8Array
  public publicKey: Uint8Array

  constructor() {
    const keyBase64 = process.env.ZK_VERIFIER_KEY
    
    if (!keyBase64) {
      if (process.env.NODE_ENV === 'production') {
        throw new Error(
          'ZK_VERIFIER_KEY environment variable is required in production. ' +
          'Set this to a base64-encoded Ed25519 private key. ' +
          'Never use default keys in production!'
        )
      }
      // Development mode: fail instead of using default key
      throw new Error(
        'ZK_VERIFIER_KEY must be set. ' +
        'Generate a key with: node -e "console.log(require(\'crypto\').randomBytes(32).toString(\'base64\'))"'
      )
    }

    const keyBytes = Buffer.from(keyBase64, 'base64')
    if (keyBytes.length !== 32 && keyBytes.length !== 64) {
      throw new Error('ZK_VERIFIER_KEY must decode to 32-byte seed or 64-byte secret key')
      }

    if (keyBytes.length === 32) {
      const keyPair = nacl.sign.keyPair.fromSeed(new Uint8Array(keyBytes))
      this.privateKey = keyPair.secretKey
      this.publicKey = keyPair.publicKey
    } else {
      this.privateKey = new Uint8Array(keyBytes)
      this.publicKey = this.privateKey.slice(32)
    }
  }

  /**
   * Sign fee payment payload
   */
  async signFeePayment(payload: FeePaymentPayload): Promise<Uint8Array> {
    const message = this.createMessage(payload)
    return nacl.sign.detached(message, this.privateKey)
  }

  /**
   * Verify signature
   */
  async verifySignature(
    signature: Uint8Array,
    payload: FeePaymentPayload,
    publicKey: Buffer
  ): Promise<boolean> {
    if (publicKey.length !== 32) {
      throw new Error('Ed25519 public key must be 32 bytes')
    }
    if (signature.length !== nacl.sign.signatureLength) {
      return false
    }
    const message = this.createMessage(payload)
    return Promise.resolve(
      nacl.sign.detached.verify(message, signature, new Uint8Array(publicKey)),
    )
  }

  /**
   * Create message from payload
   */
  private createMessage(payload: FeePaymentPayload): Buffer {
    const parts = [
      payload.listingId,
      payload.feeAmount.toString(),
      payload.aliasCommitment,
      payload.timestamp.toString(),
    ]
    return Buffer.from(parts.join('|'))
  }

  /**
   * Get public key for signature verification
   */
  getPublicKey(): Buffer {
    return Buffer.from(this.publicKey)
  }
}

// Export singleton instance
export const signingService = new SigningService()

