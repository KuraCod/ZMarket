import { randomUUID, randomFillSync, webcrypto } from 'node:crypto'
import { EventEmitter } from 'node:events'
import { promises as fsp } from 'node:fs'
import { existsSync } from 'node:fs'
import * as path from 'node:path'
import { spawn } from 'node:child_process'
import { performance } from 'node:perf_hooks'
import { groth16 } from 'snarkjs'
import { file as tmpFile } from 'tmp-promise'
import buildPoseidon from 'circomlibjs'
import { createLogger } from './logger'

export interface CreateProofSessionRequest {
  listing: {
    tokenMint: string
    priceUsd: string
    quantity: string
  }
  stakeAmountLamports: string
  walletSecret?: string
  stakeSecret?: string
  nonce?: string
  itemMetadata?: Record<string, unknown>
  useFastProver?: boolean
}

export interface ProofSessionSnapshot {
  id: string
  status: 'queued' | 'running' | 'succeeded' | 'failed'
  progress: number
  stage: ProofStage
  message?: string
  result?: ProofSessionResult
  error?: string
  createdAt: string
  updatedAt: string
}

export interface ProofSessionResult {
  proof: string // base64
  publicInputs: {
    itemHash: string
    stakeCommitment: string
    nonce: string
    aliasCommitment: string
  }
  generationTimeMs: number
  provingBackend: 'rapidsnark' | 'snarkjs'
}

type ProofStage =
  | 'initializing'
  | 'validating_inputs'
  | 'deriving_commitments'
  | 'generating_witness'
  | 'generating_proof'
  | 'serializing_output'
  | 'complete'

interface InternalProofSession extends ProofSessionSnapshot {
  emitter: EventEmitter
  logs: Array<{ timestamp: string; level: 'info' | 'warn' | 'error'; message: string }>
}

interface ProofConfig {
  artifactsRoot: string
  wasmPath: string
  zkeyPath: string
  poseidonInputs: number
  fastProverEnabled: boolean
  rapidsnarkPath: string | null
}

const FIELD_MODULUS = BigInt('21888242871839275222246405745257275088548364400416034343698204186575808495617')

const STAGE_PROGRESS: Record<ProofStage, number> = {
  initializing: 0.01,
  validating_inputs: 0.05,
  deriving_commitments: 0.2,
  generating_witness: 0.55,
  generating_proof: 0.8,
  serializing_output: 0.95,
  complete: 1,
}

function bytesToBase64(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString('base64')
}

function base64ToBytes(base64: string, label: string): Uint8Array {
  try {
    return new Uint8Array(Buffer.from(base64, 'base64'))
  } catch (error) {
    throw new Error(`Invalid base64 encoding for ${label}`)
  }
}

function bigIntToBytes(value: bigint, length = 32): Uint8Array {
  let v = value
  if (v < 0) {
    v = (FIELD_MODULUS + (v % FIELD_MODULUS)) % FIELD_MODULUS
  }
  const result = new Uint8Array(length)
  for (let i = length - 1; i >= 0; i--) {
    result[i] = Number(v & 0xffn)
    v >>= 8n
  }
  return result
}

function bytesToFieldElement(bytes: Uint8Array): bigint {
  let result = 0n
  for (let i = 0; i < bytes.length; i++) {
    result = (result << 8n) + BigInt(bytes[i])
  }
  return result % FIELD_MODULUS
}

function stageSnapshot(session: InternalProofSession, stage: ProofStage, message?: string): ProofSessionSnapshot {
  return {
    id: session.id,
    status: session.status,
    progress: STAGE_PROGRESS[stage],
    stage,
    message,
    result: session.result,
    error: session.error,
    createdAt: session.createdAt,
    updatedAt: session.updatedAt,
  }
}

export class ProofSessionManager {
  private sessions = new Map<string, InternalProofSession>()
  private poseidonPromise: Promise<(inputs: readonly bigint[]) => bigint> | null = null
  private witnessBuilder: ((code: Uint8Array, options?: Record<string, unknown>) => Promise<any>) | null = null
  private config: ProofConfig
  private log = createLogger({ scope: 'services/proofSessions' })

  constructor() {
    const artifactsRoot = process.env.ZK_CIRCUIT_PATH
      ? path.resolve(process.env.ZK_CIRCUIT_PATH)
      : path.resolve(process.cwd(), '../circuits')

    const wasmPath = process.env.ZK_CIRCUIT_WASM_PATH
      ? path.resolve(process.env.ZK_CIRCUIT_WASM_PATH)
      : path.join(artifactsRoot, 'artifacts', 'listing_eligibility_js', 'listing_eligibility.wasm')

    const zkeyPath = process.env.ZK_CIRCUIT_PROVING_KEY_PATH
      ? path.resolve(process.env.ZK_CIRCUIT_PROVING_KEY_PATH)
      : path.join(artifactsRoot, 'artifacts', 'listing_eligibility_0000.zkey')

    const rapidsnarkPath = process.env.ZK_RAPIDSNARK_PATH
      ? path.resolve(process.env.ZK_RAPIDSNARK_PATH)
      : null

    this.config = {
      artifactsRoot,
      wasmPath,
      zkeyPath,
      poseidonInputs: 3,
      fastProverEnabled: !!rapidsnarkPath && process.env.ZK_USE_RAPIDSNARK !== 'false',
      rapidsnarkPath,
    }
  }

  listSessions(): ProofSessionSnapshot[] {
    return Array.from(this.sessions.values()).map((session) => this.createSnapshot(session))
  }

  getSession(id: string): ProofSessionSnapshot | undefined {
    const session = this.sessions.get(id)
    if (!session) return undefined
    return this.createSnapshot(session)
  }

  subscribe(id: string, listener: (snapshot: ProofSessionSnapshot) => void): (() => void) | undefined {
    const session = this.sessions.get(id)
    if (!session) return undefined

    const handler = (snapshot: ProofSessionSnapshot) => listener(snapshot)
    session.emitter.on('update', handler)
    return () => {
      session.emitter.off('update', handler)
    }
  }

  async createSession(request: CreateProofSessionRequest): Promise<ProofSessionSnapshot> {
    this.ensureArtifactsExist()

    const id = randomUUID()
    const now = new Date().toISOString()
    const session: InternalProofSession = {
      id,
      status: 'queued',
      progress: STAGE_PROGRESS.initializing,
      stage: 'initializing',
      createdAt: now,
      updatedAt: now,
      emitter: new EventEmitter(),
      logs: [],
    }

    this.sessions.set(id, session)
    this.emitUpdate(session, 'initializing', 'Preparing proof session')

    // Start async processing
    void this.processSession(session, request).catch((error) => {
      this.log.error('Proof session failed', { id, error: (error as Error).message })
    })

    return this.createSnapshot(session)
  }

  private async processSession(session: InternalProofSession, request: CreateProofSessionRequest) {
    const startTime = performance.now()

    let witnessResult: Awaited<ReturnType<ProofSessionManager['generateWitness']>> | null = null
    let derivation: Awaited<ReturnType<ProofSessionManager['deriveCommitments']>> | null = null

    try {
      session.status = 'running'
      this.emitUpdate(session, 'validating_inputs', 'Validating request payload')

      const validated = this.validateRequest(request)

      this.emitUpdate(session, 'deriving_commitments', 'Deriving commitments')
      const poseidon = await this.getPoseidon()
      derivation = await this.deriveCommitments(validated, poseidon)

      this.emitUpdate(session, 'generating_witness', 'Generating witness')
      witnessResult = await this.generateWitness(validated, derivation)

      let proverUsed: ProofSessionResult['provingBackend'] = 'snarkjs'
      let proofObj: any | null = null
      let publicSignals: string[] | null = null

      const useRapidsnark = this.config.fastProverEnabled && validated.useFastProver

      if (useRapidsnark) {
        try {
          this.emitUpdate(session, 'generating_proof', 'Running rapidsnark (native) prover')
          const rapidsnarkResult = await this.runRapidsnark(witnessResult.witnessPath)
          proofObj = rapidsnarkResult.proof
          publicSignals = rapidsnarkResult.publicSignals
          proverUsed = 'rapidsnark'
        } catch (error) {
          this.log.warn('Rapidsnark prover failed, falling back to snarkjs', {
            id: session.id,
            error: (error as Error).message,
          })
          this.appendLog(session, 'warn', `Rapidsnark failed: ${(error as Error).message}`)
        }
      }

      if (!proofObj || !publicSignals) {
        this.emitUpdate(session, 'generating_proof', 'Running snarkjs Groth16 prover')
        const snarkResult = await groth16.fullProve(
          derivation?.circuitInputs ?? {},
          this.config.wasmPath,
          this.config.zkeyPath
        )
        proofObj = snarkResult.proof
        publicSignals = snarkResult.publicSignals as string[]
        proverUsed = 'snarkjs'
      }

      if (!proofObj || !publicSignals) {
        throw new Error('Prover did not return proof and public signals')
      }

      this.emitUpdate(session, 'serializing_output', 'Serialising proof outputs')
      const serializedProof = this.serializeGroth16Proof(proofObj)

      const result: ProofSessionResult = {
        proof: bytesToBase64(serializedProof),
        publicInputs: {
          itemHash: bytesToBase64(derivation.itemHash),
          stakeCommitment: bytesToBase64(derivation.stakeCommitment),
          nonce: bytesToBase64(derivation.nonce),
          aliasCommitment: bytesToBase64(derivation.aliasCommitment),
        },
        generationTimeMs: Math.round(performance.now() - startTime),
        provingBackend: proverUsed,
      }

      session.status = 'succeeded'
      session.result = result
      this.emitUpdate(session, 'complete', 'Proof generated successfully')
    } catch (error) {
      session.status = 'failed'
      session.error = (error as Error).message
      this.appendLog(session, 'error', session.error)
      this.emitUpdate(session, 'complete', `Proof generation failed: ${session.error}`)
    } finally {
      if (witnessResult?.cleanup) {
        try {
          await witnessResult.cleanup()
        } catch (cleanupError) {
          this.log.warn('Failed to cleanup witness file', {
            id: session.id,
            error: (cleanupError as Error).message,
          })
        }
      }
    }
  }

  private createSnapshot(session: InternalProofSession): ProofSessionSnapshot {
    return {
      id: session.id,
      status: session.status,
      progress: session.progress,
      stage: session.stage,
      message: session.message,
      result: session.result,
      error: session.error,
      createdAt: session.createdAt,
      updatedAt: session.updatedAt,
    }
  }

  private appendLog(session: InternalProofSession, level: 'info' | 'warn' | 'error', message: string) {
    session.logs.push({ timestamp: new Date().toISOString(), level, message })
    if (session.logs.length > 100) {
      session.logs.shift()
    }
  }

  private emitUpdate(session: InternalProofSession, stage: ProofStage, message?: string) {
    session.stage = stage
    session.message = message
    session.progress = STAGE_PROGRESS[stage]
    session.updatedAt = new Date().toISOString()
    const snapshot = stageSnapshot(session, stage, message)
    session.emitter.emit('update', snapshot)
  }

  private updateProgress(session: InternalProofSession, progress: number, stage: ProofStage, message?: string) {
    session.progress = Math.max(Math.min(progress, 0.99), 0)
    session.stage = stage
    session.message = message
    session.updatedAt = new Date().toISOString()
    const snapshot: ProofSessionSnapshot = {
      id: session.id,
      status: session.status,
      progress: session.progress,
      stage: session.stage,
      message: session.message,
      result: session.result,
      error: session.error,
      createdAt: session.createdAt,
      updatedAt: session.updatedAt,
    }
    session.emitter.emit('update', snapshot)
  }

  private ensureArtifactsExist() {
    if (!existsSync(this.config.wasmPath)) {
      throw new Error(`Circuit WASM not found at ${this.config.wasmPath}. Build circuits first (cd circuits && ./build.sh).`)
    }
    if (!existsSync(this.config.zkeyPath)) {
      throw new Error(
        `Proving key not found at ${this.config.zkeyPath}. Run groth16 setup and place the proving key via ZK_CIRCUIT_PROVING_KEY_PATH.`
      )
    }
  }

  private validateRequest(request: CreateProofSessionRequest) {
    if (!request.listing) {
      throw new Error('Missing listing payload')
    }

    const { tokenMint, priceUsd, quantity } = request.listing
    if (!tokenMint || tokenMint.length < 32) {
      throw new Error('Invalid token mint')
    }
    if (!priceUsd || Number(priceUsd) <= 0) {
      throw new Error('Price must be greater than zero')
    }
    if (!quantity || Number(quantity) <= 0) {
      throw new Error('Quantity must be greater than zero')
    }

    const stakeAmount = BigInt(request.stakeAmountLamports || '0')
    if (stakeAmount <= 0n) {
      throw new Error('Stake amount must be greater than zero')
    }

    const walletSecret = request.walletSecret
      ? base64ToBytes(request.walletSecret, 'walletSecret')
      : cryptoRandomBytes(32)
    const stakeSecret = request.stakeSecret
      ? base64ToBytes(request.stakeSecret, 'stakeSecret')
      : cryptoRandomBytes(32)
    const nonce = request.nonce ? base64ToBytes(request.nonce, 'nonce') : cryptoRandomBytes(32)

    if (walletSecret.length !== 32 || stakeSecret.length !== 32 || nonce.length !== 32) {
      throw new Error('walletSecret, stakeSecret, and nonce must be 32 bytes')
    }

    const metadata = request.itemMetadata || {
      tokenMint,
      priceUsd,
      quantity,
      timestamp: Date.now(),
    }

    return {
      listing: request.listing,
      stakeAmount,
      walletSecret,
      stakeSecret,
      nonce,
      metadata,
      useFastProver: request.useFastProver !== false,
    }
  }

  private async deriveCommitments(
    validated: ReturnType<ProofSessionManager['validateRequest']>,
    poseidon: (inputs: readonly bigint[]) => bigint
  ) {
    const encoder = new TextEncoder()
    const decoder = new TextDecoder()
    const metadataJson = JSON.stringify(validated.metadata)
    const itemHash = new Uint8Array(await webcrypto.subtle.digest('SHA-256', encoder.encode(metadataJson)))

    const stakeCommitInput = new Uint8Array(64)
    const stakeAmountView = new BigUint64Array([validated.stakeAmount])
    stakeCommitInput.set(new Uint8Array(stakeAmountView.buffer), 0)
    stakeCommitInput.set(validated.stakeSecret, 8)

    const stakeCommitment = new Uint8Array(
      await webcrypto.subtle.digest('SHA-256', encoder.encode(decoder.decode(stakeCommitInput)))
    )

    const aliasInputs: bigint[] = [bytesToFieldElement(stakeCommitment), bytesToFieldElement(validated.nonce)]
    if (validated.walletSecret.length) {
      aliasInputs.push(bytesToFieldElement(validated.walletSecret))
    }
    const aliasCommitment = bigIntToBytes(poseidon(aliasInputs))

    const circuitInputs = {
      itemHash: bytesToFieldElement(itemHash).toString(),
      stakeCommitment: bytesToFieldElement(stakeCommitment).toString(),
      nonce: bytesToFieldElement(validated.nonce).toString(),
      aliasCommitment: bytesToFieldElement(aliasCommitment).toString(),
      stakeAmount: validated.stakeAmount.toString(),
      walletSecret: bytesToFieldElement(validated.walletSecret).toString(),
      stakeSecret: bytesToFieldElement(validated.stakeSecret).toString(),
    }

    return {
      itemHash,
      stakeCommitment,
      aliasCommitment,
      nonce: validated.nonce,
      stakeAmount: validated.stakeAmount,
      circuitInputs,
    }
  }

  private async generateWitness(
    validated: ReturnType<ProofSessionManager['validateRequest']>,
    derivation: Awaited<ReturnType<ProofSessionManager['deriveCommitments']>>
  ) {
    const wasmBuffer = await fsp.readFile(this.config.wasmPath)
    const witnessCalculatorBuilder = await this.getWitnessCalculatorBuilder()
    const witnessCalculator = await witnessCalculatorBuilder(wasmBuffer)

    const input = derivation.circuitInputs

    const witnessBuffer: Uint8Array = await witnessCalculator.calculateWTNSBin(input, 0)

    const tmp = await tmpFile({ postfix: '.wtns' })
    await fsp.writeFile(tmp.path, witnessBuffer)

    return {
      witnessPath: tmp.path,
      cleanup: tmp.cleanup,
    }
  }

  private async runRapidsnark(witnessPath: string) {
    if (!this.config.rapidsnarkPath) {
      throw new Error('Rapidsnark binary not configured (set ZK_RAPIDSNARK_PATH).')
    }

    const proofTmp = await tmpFile({ postfix: '.json' })
    const publicTmp = await tmpFile({ postfix: '.json' })
    try {
      await new Promise<void>((resolve, reject) => {
        const child = spawn(this.config.rapidsnarkPath as string, [this.config.zkeyPath, witnessPath, proofTmp.path, publicTmp.path], {
          stdio: ['ignore', 'pipe', 'pipe'],
        })

        child.stdout.on('data', (chunk) => {
          const message = chunk.toString().trim()
          if (message) {
            this.log.info('rapidsnark', { message })
          }
        })

        child.stderr.on('data', (chunk) => {
          const message = chunk.toString().trim()
          if (message) {
            this.log.warn('rapidsnark', { message })
          }
        })

        child.on('error', reject)
        child.on('exit', (code) => {
          if (code === 0) {
            resolve()
          } else {
            reject(new Error(`rapidsnark exited with code ${code}`))
          }
        })
      })

      const proofJson = JSON.parse(await fsp.readFile(proofTmp.path, 'utf8'))
      const publicSignals = JSON.parse(await fsp.readFile(publicTmp.path, 'utf8')) as string[]

      return { proof: proofJson, publicSignals }
    } finally {
      await proofTmp.cleanup()
      await publicTmp.cleanup()
    }
  }

  private serializeGroth16Proof(proof: any): Uint8Array {
    if (!proof?.pi_a || !proof?.pi_b || !proof?.pi_c) {
      throw new Error('Invalid proof object returned by prover')
    }
    const buffer = new Uint8Array(256)
    let offset = 0

    const write = (value: string | bigint) => {
      const bytes = bigIntToBytes(typeof value === 'bigint' ? value : BigInt(value))
      buffer.set(bytes, offset)
      offset += 32
    }

    write(proof.pi_a[0])
    write(proof.pi_a[1])
    write(proof.pi_b[0][0])
    write(proof.pi_b[0][1])
    write(proof.pi_b[1][0])
    write(proof.pi_b[1][1])
    write(proof.pi_c[0])
    write(proof.pi_c[1])

    return buffer
  }

  private async getPoseidon(): Promise<(inputs: readonly bigint[]) => bigint> {
    if (!this.poseidonPromise) {
      this.poseidonPromise = buildPoseidon().then((poseidon: any) => {
        const fn = (inputs: readonly bigint[]) => poseidon(inputs)
        return fn
      })
    }
    return this.poseidonPromise!
  }

  private async getWitnessCalculatorBuilder(): Promise<
    (code: Uint8Array, options?: Record<string, unknown>) => Promise<any>
  > {
    if (!this.witnessBuilder) {
      const builderPath = path.join(path.dirname(this.config.wasmPath), 'witness_calculator.js')
      // eslint-disable-next-line @typescript-eslint/no-var-requires
      this.witnessBuilder = require(builderPath)
    }
    return this.witnessBuilder!
  }
}

function cryptoRandomBytes(length: number): Uint8Array {
  const buffer = Buffer.alloc(length)
  randomFillSync(buffer)
  return new Uint8Array(buffer)
}

export const proofSessionManager = new ProofSessionManager()
