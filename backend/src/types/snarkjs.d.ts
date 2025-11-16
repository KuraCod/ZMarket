declare module 'snarkjs' {
  export const groth16: {
    fullProve(
      inputs: Record<string, unknown>,
      wasm: Uint8Array | ArrayBuffer | string,
      zkey: Uint8Array | ArrayBuffer | string,
    ): Promise<{ proof: any; publicSignals: string[] }>
    verify(
      verificationKey: any,
      publicSignals: string[] | Uint8Array[],
      proof: any,
    ): Promise<boolean>
  }
}

