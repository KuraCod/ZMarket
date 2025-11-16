# ZK Listings Backend Service

Backend service for handling ZK anonymous listings, including fee verification, proof submission, and signature generation.

## Features

- Fee payment verification and signature generation
- ZK proof submission and off-chain verification (optional)
- Rate limiting for abuse prevention
- Health check endpoint

## Setup

1. Install dependencies:
```bash
npm install
```

2. Copy `.env.example` to `.env` and configure:
```bash
cp .env.example .env
```

3. Generate Ed25519 key pair for signing:
```bash
# Generate key pair (example)
openssl genpkey -algorithm Ed25519 -out private_key.pem
openssl pkey -in private_key.pem -pubout -out public_key.pem
# Convert to base64 for ZK_VERIFIER_KEY
base64 private_key.pem
```

4. Run development server:
```bash
npm run dev
```

5. Run production server:
```bash
npm run build
npm start
```

## API Endpoints

### Health Check
- `GET /health` - Service health status

### Fee Verification
- `POST /api/zklistings/verify_fee`
  - Body: `{ sellerId, listingId, askingPrice, proofIdentifier, feePaid? }`
  - Returns: `{ signature, feePaid, timestamp, listingId }`

### Proof Submission
- `POST /api/zklistings/submit_proof`
  - Body: `{ zkProof, publicInputs, listingId, aliasCommitment }`
  - Returns: `{ success, listingId, proofSize, verified }`

## Environment Variables

- `PORT` - Server port (default: 5000)
- `NODE_ENV` - Environment (development/production)
- `ZK_VERIFIER_KEY` - Base64-encoded Ed25519 private key for signing
- `ZK_CIRCUIT_PATH` - Path to Circom circuit artifacts
- `VERIFY_PROOF_OFF_CHAIN` - Enable off-chain proof verification (true/false)
- `RATE_LIMIT_PER_HOUR` - Rate limit for anonymous listings (default: 10)
- `FEATURE_ANONYMOUS_LISTING` - Feature flag (true/false)

## TODO

- [ ] Implement proper Ed25519 signing using @noble/ed25519
- [ ] Integrate Circom/groth16 verifier for proof verification
- [ ] Add database for fee payment records and proof metadata
- [ ] Add monitoring and metrics export
- [ ] Add authentication/authorization
- [ ] Add comprehensive error handling and logging
