declare module 'tweetnacl' {
  interface KeyPair {
    publicKey: Uint8Array
    secretKey: Uint8Array
  }

  interface DetachedSign {
    (message: Uint8Array, secretKey: Uint8Array): Uint8Array
    verify(message: Uint8Array, signature: Uint8Array, publicKey: Uint8Array): boolean
  }

  const nacl: {
    sign: {
      keyPair: {
        fromSeed(seed: Uint8Array): KeyPair
      }
      detached: DetachedSign
      signatureLength: number
    }
  }

  export default nacl
}

