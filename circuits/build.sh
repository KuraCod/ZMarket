#!/bin/bash

# Build script for ZK circuit
# This script compiles the circuit, generates proving/verification keys

set -euo pipefail

run_with_spinner() {
    local cmd="$1"
    local label="$2"
    local logfile="$3"

    echo "$label"
    rm -f "$logfile"
    touch "$logfile"

    eval "$cmd" >"$logfile" 2>&1 &
    local pid=$!
    local spinner=("⠋" "⠙" "⠹" "⠸" "⠼" "⠴" "⠦" "⠧" "⠇" "⠏")
    local i=0
    local start=$(date +%s)

    while kill -0 "$pid" >/dev/null 2>&1; do
        local frame=${spinner[$i]}
        local elapsed=$(( $(date +%s) - start ))
        printf "\r  %s processing… (%ds)" "$frame" "$elapsed"
        sleep 0.2
        i=$(( (i + 1) % ${#spinner[@]} ))
    done

    wait "$pid"
    local exit_code=$?
    local elapsed=$(( $(date +%s) - start ))
    printf "\r"

    if [ $exit_code -ne 0 ]; then
        echo "✗ Failed (${elapsed}s)"
        echo "--- command output ---"
        cat "$logfile"
        echo "----------------------"
        exit $exit_code
    fi

    echo "✓ Completed in ${elapsed}s"
}

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$SCRIPT_DIR"

echo "Building ZK circuit for anonymous listings..."

# Check if circom is installed
if ! command -v circom &> /dev/null; then
    echo "Error: circom not found. Install with: npm install -g circom"
    exit 1
fi

# Check if snarkjs is installed
if ! command -v snarkjs &> /dev/null; then
    echo "Error: snarkjs not found. Install with: npm install -g snarkjs"
    exit 1
fi

# Create artifacts directory
mkdir -p artifacts

# Compile circuit
echo "Step 1: Compiling circuit..."
circom listing_eligibility.circom --r1cs --wasm --sym -o artifacts/

if [ ! -f "artifacts/listing_eligibility.r1cs" ]; then
    echo "Error: Circuit compilation failed"
    exit 1
fi

echo "✓ Circuit compiled successfully"

# Check for trusted setup file (pot12_final.ptau)
# For production, download from Perpetual Powers of Tau ceremony
if [ ! -f "artifacts/pot12_final.ptau" ]; then
    echo "Step 1.5: Downloading Perpetual Powers of Tau trusted setup..."
    echo "This may take several minutes (file is ~500MB)..."
    
    # Download pot12_final.ptau from trusted source
    # Using the Perpetual Powers of Tau ceremony final file
    # Source: https://github.com/iden3/snarkjs#7-prepare-phase-2
    PTAU_URL="https://hermez.s3-eu-west-1.amazonaws.com/powersOfTau28_hez_final_12.ptau"
    
    if command -v curl &> /dev/null; then
        curl -L -o artifacts/pot12_final.ptau "$PTAU_URL" || {
            echo "Error: Failed to download trusted setup file"
            echo "Falling back to local generation (NOT for production use)"
            echo "For production, manually download from: $PTAU_URL"
            snarkjs powersoftau new bn128 12 artifacts/pot12_0000.ptau -v
            snarkjs powersoftau contribute artifacts/pot12_0000.ptau artifacts/pot12_0001.ptau --name="First contribution" -v -e="random text"
            snarkjs powersoftau prepare phase2 artifacts/pot12_0001.ptau artifacts/pot12_final.ptau -v
            exit 1
        }
    elif command -v wget &> /dev/null; then
        wget -O artifacts/pot12_final.ptau "$PTAU_URL" || {
            echo "Error: Failed to download trusted setup file"
            echo "Falling back to local generation (NOT for production use)"
            echo "For production, manually download from: $PTAU_URL"
            snarkjs powersoftau new bn128 12 artifacts/pot12_0000.ptau -v
            snarkjs powersoftau contribute artifacts/pot12_0000.ptau artifacts/pot12_0001.ptau --name="First contribution" -v -e="random text"
            snarkjs powersoftau prepare phase2 artifacts/pot12_0001.ptau artifacts/pot12_final.ptau -v
            exit 1
        }
    else
        echo "Error: Neither curl nor wget found. Cannot download trusted setup."
        echo "Please install curl or wget, or manually download pot12_final.ptau from:"
        echo "$PTAU_URL"
        echo "And place it in: artifacts/pot12_final.ptau"
        exit 1
    fi
    
    echo "✓ Trusted setup file downloaded successfully"
    
    # Verify file integrity (basic check - file should be large)
    if [ ! -s "artifacts/pot12_final.ptau" ]; then
        echo "Error: Downloaded file is empty or corrupted"
        exit 1
    fi
    
    FILE_SIZE=$(stat -f%z "artifacts/pot12_final.ptau" 2>/dev/null || stat -c%s "artifacts/pot12_final.ptau" 2>/dev/null || echo "0")
    if [ "$FILE_SIZE" -lt 1000000 ]; then
        echo "Warning: Downloaded file seems too small (${FILE_SIZE} bytes). May be corrupted."
        echo "Expected size: ~500MB"
    fi
fi

# Generate proving key
echo "Step 2: Generating proving key..."
run_with_spinner \
    "npx snarkjs groth16 setup artifacts/listing_eligibility.r1cs artifacts/pot12_final.ptau artifacts/listing_eligibility_0000.zkey" \
    "  Starting snarkjs groth16 setup" \
    "artifacts/.groth16_setup.log"

echo "✓ Proving key generated"

# Generate verification key
echo "Step 3: Generating verification key..."
snarkjs zkey export verificationkey artifacts/listing_eligibility_0000.zkey artifacts/verification_key.json

echo "✓ Verification key generated"

# Display circuit info
echo ""
echo "Circuit Information:"
snarkjs r1cs info artifacts/listing_eligibility.r1cs

echo ""
echo "Build complete! Artifacts are in the artifacts/ directory:"
echo "  - listing_eligibility.wasm (for proof generation)"
echo "  - listing_eligibility_0000.zkey (proving key - keep private!)"
echo "  - verification_key.json (for on-chain verification)"
echo ""
echo "WARNING: The proving key should be kept private and secure!"
echo "The verification key can be shared and used in the smart contract."

