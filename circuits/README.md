# ZK Circuit for Anonymous Listings

This directory contains the Circom circuit for anonymous listing eligibility verification.

## Circuit Overview

The `listing_eligibility.circom` circuit proves:
1. Stake amount meets minimum requirement (>= 1 SOL)
2. Stake commitment is correctly computed
3. Alias commitment is correctly derived

## Building the Circuit

### Prerequisites

```bash
# Install Circom compiler
npm install -g circom

# Install snarkjs
npm install -g snarkjs

# Install circuit dependencies
cd circuits
npm install
```

### Build Steps

1. **Compile the circuit:**
   ```bash
   ./build.sh
   ```

   Or manually:
   ```bash
   circom listing_eligibility.circom --r1cs --wasm --sym -o artifacts/
   ```

2. **Generate proving key (requires trusted setup):**
   ```bash
   snarkjs groth16 setup artifacts/listing_eligibility.r1cs pot12_final.ptau artifacts/listing_eligibility_0000.zkey
   ```

3. **Generate verification key:**
   ```bash
   snarkjs zkey export verificationkey artifacts/listing_eligibility_0000.zkey artifacts/verification_key.json
   ```

### Trusted Setup

For production, you **must** use a trusted setup ceremony:
- Download `pot12_final.ptau` from a trusted source (e.g., Hermez, Perpetual Powers of Tau)
- Or participate in a multi-party computation (MPC) ceremony
- **NEVER** use a randomly generated trusted setup for production

The `build.sh` script generates a random setup for testing only.

## Circuit Inputs

### Public Inputs (visible on-chain)
- `itemHash`: SHA-256 hash of item metadata (as field element)
- `stakeCommitment`: Poseidon commitment to stake amount
- `nonce`: Random nonce for alias derivation
- `aliasCommitment`: Derived alias commitment

### Private Inputs (hidden in proof)
- `stakeAmount`: Actual stake amount (u64, must be >= 1 SOL)
- `walletSecret`: Seller's wallet secret
- `stakeSecret`: Secret used for stake commitment

## Output Files

After building, the `artifacts/` directory contains:

- `listing_eligibility.wasm` - Circuit WASM for proof generation
- `listing_eligibility.r1cs` - Constraint system (for verification)
- `listing_eligibility_0000.zkey` - Proving key (KEEP PRIVATE!)
- `verification_key.json` - Verification key (for smart contract)

## Usage in Frontend

Copy the following files to the frontend:
- `artifacts/listing_eligibility.wasm` → `frontend/public/circuits/`
- `artifacts/listing_eligibility_0000.zkey` → `frontend/public/circuits/`

## Usage in Smart Contract

The verification key (`verification_key.json`) should be embedded in the smart contract or loaded from a config account.

## Testing

```bash
npm test
```

This will run a test circuit with sample inputs.

## Security Notes

1. **Never commit the proving key** (`*.zkey`) to version control
2. **Use a trusted setup** for production deployments
3. **Verify the circuit** matches the specification before deployment
4. **Audit the circuit** for security vulnerabilities

