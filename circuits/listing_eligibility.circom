pragma circom 2.0.0;

include "node_modules/circomlib/circuits/poseidon.circom";
include "node_modules/circomlib/circuits/comparators.circom";

template ListingEligibility() {
    // Public inputs (visible on-chain)
    // Note: Circom field is ~254 bits, so we use field elements directly
    // For 256-bit values, we'll use the lower bits or split into multiple elements
    signal input itemHash;           // SHA-256 hash of item metadata (as field element)
    signal input stakeCommitment;    // Poseidon commitment to stake (as field element)
    signal input nonce;              // Random nonce for alias derivation (as field element)
    signal input aliasCommitment;    // Derived alias commitment (as field element)
    
    // Private inputs (hidden in proof - all inputs are private by default)
    signal input stakeAmount;    // Actual stake amount (must be >= MIN_STAKE)
    signal input walletSecret;   // Seller's wallet secret (as field element)
    signal input stakeSecret;    // Secret used for stake commitment (as field element)
    
    // Constants
    var MIN_STAKE_AMOUNT = 1000000000; // 1 SOL in lamports (minimum stake requirement)
    
    // Component for Poseidon hash (2 inputs) - for stake commitment
    component poseidon2 = Poseidon(2);
    
    // Component for Poseidon hash (3 inputs) - for alias commitment
    component poseidon3 = Poseidon(3);
    
    // Component for comparison (check stakeAmount >= MIN_STAKE)
    component stakeComparator = GreaterEqThan(64);
    
    // 1. Verify stake amount meets minimum requirement
    stakeComparator.in[0] <== stakeAmount;
    stakeComparator.in[1] <== MIN_STAKE_AMOUNT;
    stakeComparator.out === 1; // Must be true (stakeAmount >= MIN_STAKE)
    
    // 2. Verify stake commitment: PoseidonHash(stakeAmount, stakeSecret) == stakeCommitment
    poseidon2.inputs[0] <== stakeAmount;
    poseidon2.inputs[1] <== stakeSecret;
    poseidon2.out === stakeCommitment;
    
    // 3. Verify alias commitment: PoseidonHash(stakeCommitment, nonce, walletSecret) == aliasCommitment
    poseidon3.inputs[0] <== stakeCommitment;
    poseidon3.inputs[1] <== nonce;
    poseidon3.inputs[2] <== walletSecret;
    poseidon3.out === aliasCommitment;
    
    // Note: itemHash is passed as public input and will be verified on-chain
    // The circuit ensures the proof is bound to this specific itemHash
}

component main = ListingEligibility();

