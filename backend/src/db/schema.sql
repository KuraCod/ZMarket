-- Database schema for ZK Anonymous Listings backend
-- This is a reference schema - implement with your preferred database (PostgreSQL, MongoDB, etc.)

-- Fee payment records
CREATE TABLE IF NOT EXISTS fee_payments (
    id SERIAL PRIMARY KEY,
    listing_id VARCHAR(255) NOT NULL UNIQUE,
    seller_id VARCHAR(255) NOT NULL, -- alias commitment
    asking_price BIGINT NOT NULL,
    fee_paid BIGINT NOT NULL,
    signature BYTEA NOT NULL, -- Ed25519 signature
    timestamp BIGINT NOT NULL,
    ip_address INET,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    INDEX idx_seller_id (seller_id),
    INDEX idx_timestamp (timestamp),
    INDEX idx_listing_id (listing_id)
);

-- Proof submission metadata
CREATE TABLE IF NOT EXISTS proof_submissions (
    id SERIAL PRIMARY KEY,
    listing_id VARCHAR(255) NOT NULL UNIQUE,
    alias_commitment VARCHAR(255) NOT NULL,
    proof_size INTEGER NOT NULL,
    proof_hash VARCHAR(64) NOT NULL, -- SHA-256 hash of proof
    public_inputs_hash VARCHAR(64) NOT NULL,
    verified BOOLEAN DEFAULT FALSE,
    verification_time_ms INTEGER,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    INDEX idx_alias_commitment (alias_commitment),
    INDEX idx_listing_id (listing_id),
    INDEX idx_verified (verified)
);

-- Rate limiting tracking
CREATE TABLE IF NOT EXISTS rate_limits (
    id SERIAL PRIMARY KEY,
    identifier VARCHAR(255) NOT NULL, -- alias or IP address
    identifier_type VARCHAR(20) NOT NULL, -- 'alias' or 'ip'
    request_count INTEGER DEFAULT 1,
    window_start TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    UNIQUE(identifier, identifier_type, DATE_TRUNC('hour', window_start)),
    INDEX idx_identifier (identifier, identifier_type),
    INDEX idx_window_start (window_start)
);

-- Audit log (encrypted alias-to-wallet mappings for compliance)
CREATE TABLE IF NOT EXISTS alias_mappings (
    id SERIAL PRIMARY KEY,
    alias_commitment VARCHAR(255) NOT NULL UNIQUE,
    wallet_address_encrypted BYTEA NOT NULL, -- Encrypted with AES-256
    encryption_key_id VARCHAR(255) NOT NULL,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    last_updated TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    INDEX idx_alias_commitment (alias_commitment)
);

-- Abuse detection patterns
CREATE TABLE IF NOT EXISTS abuse_patterns (
    id SERIAL PRIMARY KEY,
    pattern_type VARCHAR(50) NOT NULL, -- 'suspicious_stake', 'rapid_listing', etc.
    identifier VARCHAR(255) NOT NULL,
    severity INTEGER DEFAULT 1, -- 1-10
    detected_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    resolved BOOLEAN DEFAULT FALSE,
    INDEX idx_identifier (identifier),
    INDEX idx_resolved (resolved)
);

-- Metrics for monitoring
CREATE TABLE IF NOT EXISTS listing_metrics (
    id SERIAL PRIMARY KEY,
    date DATE NOT NULL,
    total_listings INTEGER DEFAULT 0,
    anonymous_listings INTEGER DEFAULT 0,
    standard_listings INTEGER DEFAULT 0,
    total_fees_collected BIGINT DEFAULT 0,
    avg_proof_gen_time_ms INTEGER,
    proof_verification_failures INTEGER DEFAULT 0,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    UNIQUE(date),
    INDEX idx_date (date)
);

-- Messaging system tables
-- Conversations between two participants (typically buyer and seller)
CREATE TABLE IF NOT EXISTS conversations (
    conversation_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    participant1_wallet VARCHAR(44) NOT NULL, -- Base58 Solana address
    participant2_wallet VARCHAR(44) NOT NULL, -- Base58 Solana address
    listing_id VARCHAR(255), -- Optional: link to specific listing
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT unique_participants UNIQUE(participant1_wallet, participant2_wallet),
    INDEX idx_participant1 (participant1_wallet),
    INDEX idx_participant2 (participant2_wallet),
    INDEX idx_listing_id (listing_id),
    INDEX idx_updated_at (updated_at)
);

-- Messages within conversations
CREATE TABLE IF NOT EXISTS messages (
    message_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    conversation_id UUID NOT NULL REFERENCES conversations(conversation_id) ON DELETE CASCADE,
    sender_wallet VARCHAR(44) NOT NULL, -- Base58 Solana address
    message_text TEXT NOT NULL,
    read_at TIMESTAMP, -- NULL if unread
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    INDEX idx_conversation_id (conversation_id),
    INDEX idx_sender_wallet (sender_wallet),
    INDEX idx_created_at (created_at),
    INDEX idx_read_at (read_at)
);

-- Message metadata for additional context
CREATE TABLE IF NOT EXISTS message_metadata (
    message_id UUID PRIMARY KEY REFERENCES messages(message_id) ON DELETE CASCADE,
    listing_context JSONB, -- Store listing details if message is related to a listing
    transaction_context VARCHAR(255), -- Optional transaction signature
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    INDEX idx_listing_context (listing_context)
);

