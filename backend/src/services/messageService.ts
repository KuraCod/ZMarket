/**
 * Message Service
 * 
 * Handles business logic for conversations and messages.
 * This service can be adapted to use any database (PostgreSQL, MongoDB, etc.)
 * For now, it provides an interface that can be implemented with your chosen database.
 */

export interface Conversation {
  conversationId: string
  participant1Wallet: string
  participant2Wallet: string
  listingId?: string
  createdAt: Date
  updatedAt: Date
}

export interface Message {
  messageId: string
  conversationId: string
  senderWallet: string
  messageText: string
  readAt?: Date
  createdAt: Date
}

export interface MessageMetadata {
  messageId: string
  listingContext?: any
  transactionContext?: string
  createdAt: Date
}

export interface ConversationWithMessages extends Conversation {
  messages: Message[]
  unreadCount: number
}

/**
 * Format wallet address for privacy (first 4 + last 4 chars)
 */
export function formatPartialWalletAddress(address: string): string {
  if (address.length <= 8) return address
  return `${address.slice(0, 4)}...${address.slice(-4)}`
}

/**
 * Normalize wallet addresses for conversation lookup
 * Ensures consistent ordering (alphabetical) so conversations are bidirectional
 */
export function normalizeParticipants(wallet1: string, wallet2: string): [string, string] {
  return wallet1 < wallet2 ? [wallet1, wallet2] : [wallet2, wallet1]
}

/**
 * Message Service Interface
 * 
 * Implement this with your database of choice (PostgreSQL, MongoDB, etc.)
 */
export class MessageService {
  // In-memory storage for development/testing
  // Replace with actual database queries in production
  private conversations: Map<string, Conversation> = new Map()
  private messages: Map<string, Message[]> = new Map()
  private rateLimits: Map<string, { count: number; resetAt: number }> = new Map()

  /**
   * Get or create a conversation between two participants
   */
  async getOrCreateConversation(
    wallet1: string,
    wallet2: string,
    listingId?: string
  ): Promise<Conversation> {
    const [p1, p2] = normalizeParticipants(wallet1, wallet2)
    const key = `${p1}:${p2}`

    // Check if conversation exists
    const existing = this.conversations.get(key)
    if (existing) {
      // Update listing context if provided and different
      if (listingId && existing.listingId !== listingId) {
        existing.listingId = listingId
        existing.updatedAt = new Date()
        this.conversations.set(key, existing)
      }
      return existing
    }

    // Create new conversation
    const conversation: Conversation = {
      conversationId: this.generateId(),
      participant1Wallet: p1,
      participant2Wallet: p2,
      listingId,
      createdAt: new Date(),
      updatedAt: new Date(),
    }

    this.conversations.set(key, conversation)
    this.messages.set(conversation.conversationId, [])
    return conversation
  }

  /**
   * Get all conversations for a wallet
   */
  async getConversations(walletAddress: string): Promise<ConversationWithMessages[]> {
    const results: ConversationWithMessages[] = []

    for (const [key, conversation] of this.conversations.entries()) {
      if (
        conversation.participant1Wallet === walletAddress ||
        conversation.participant2Wallet === walletAddress
      ) {
        const conversationMessages = this.messages.get(conversation.conversationId) || []
        const unreadCount = conversationMessages.filter(
          (m) => !m.readAt && m.senderWallet !== walletAddress
        ).length

        results.push({
          ...conversation,
          messages: conversationMessages,
          unreadCount,
        })
      }
    }

    // Sort by updated_at (most recent first)
    return results.sort(
      (a, b) => b.updatedAt.getTime() - a.updatedAt.getTime()
    )
  }

  /**
   * Get a specific conversation with messages
   */
  async getConversation(conversationId: string): Promise<ConversationWithMessages | null> {
    let conversation: Conversation | null = null

    for (const conv of this.conversations.values()) {
      if (conv.conversationId === conversationId) {
        conversation = conv
        break
      }
    }

    if (!conversation) return null

    const conversationMessages = this.messages.get(conversationId) || []
    const unreadCount = conversationMessages.filter((m) => !m.readAt).length

    return {
      ...conversation,
      messages: conversationMessages,
      unreadCount,
    }
  }

  /**
   * Send a message in a conversation
   */
  async sendMessage(
    conversationId: string,
    senderWallet: string,
    messageText: string,
    listingContext?: any
  ): Promise<Message> {
    // Rate limiting: max 10 messages per minute per conversation
    const rateLimitKey = `${conversationId}:${senderWallet}`
    const now = Date.now()
    const limit = this.rateLimits.get(rateLimitKey)

    if (limit) {
      if (now < limit.resetAt) {
        if (limit.count >= 10) {
          throw new Error('Rate limit exceeded. Please wait before sending another message.')
        }
        limit.count++
      } else {
        this.rateLimits.set(rateLimitKey, { count: 1, resetAt: now + 60000 })
      }
    } else {
      this.rateLimits.set(rateLimitKey, { count: 1, resetAt: now + 60000 })
    }

    // Validate conversation exists
    const conversation = await this.getConversation(conversationId)
    if (!conversation) {
      throw new Error('Conversation not found')
    }

    // Validate sender is a participant
    if (
      conversation.participant1Wallet !== senderWallet &&
      conversation.participant2Wallet !== senderWallet
    ) {
      throw new Error('Sender is not a participant in this conversation')
    }

    // Validate message text
    if (!messageText || messageText.trim().length === 0) {
      throw new Error('Message text cannot be empty')
    }

    if (messageText.length > 5000) {
      throw new Error('Message text too long (max 5000 characters)')
    }

    // Create message
    const message: Message = {
      messageId: this.generateId(),
      conversationId,
      senderWallet,
      messageText: messageText.trim(),
      createdAt: new Date(),
    }

    // Store message
    const conversationMessages = this.messages.get(conversationId) || []
    conversationMessages.push(message)
    this.messages.set(conversationId, conversationMessages)

    // Update conversation updated_at
    const conversationKey = `${conversation.participant1Wallet}:${conversation.participant2Wallet}`
    const conv = this.conversations.get(conversationKey)
    if (conv) {
      conv.updatedAt = new Date()
      this.conversations.set(conversationKey, conv)
    }

    return message
  }

  /**
   * Mark a message as read
   */
  async markMessageAsRead(messageId: string, readerWallet: string): Promise<void> {
    for (const [conversationId, messages] of this.messages.entries()) {
      const message = messages.find((m) => m.messageId === messageId)
      if (message) {
        // Only mark as read if reader is the recipient (not the sender)
        if (message.senderWallet !== readerWallet && !message.readAt) {
          message.readAt = new Date()
          return
        }
      }
    }
    throw new Error('Message not found or already read')
  }

  /**
   * Mark all messages in a conversation as read
   */
  async markConversationAsRead(conversationId: string, readerWallet: string): Promise<void> {
    const messages = this.messages.get(conversationId) || []
    const now = new Date()

    for (const message of messages) {
      if (message.senderWallet !== readerWallet && !message.readAt) {
        message.readAt = now
      }
    }
  }

  /**
   * Get unread message count for a wallet
   */
  async getUnreadCount(walletAddress: string): Promise<number> {
    let count = 0

    for (const [conversationId, messages] of this.messages.entries()) {
      const conversation = await this.getConversation(conversationId)
      if (!conversation) continue

      // Only count messages in conversations where user is a participant
      if (
        conversation.participant1Wallet === walletAddress ||
        conversation.participant2Wallet === walletAddress
      ) {
        count += messages.filter(
          (m) => !m.readAt && m.senderWallet !== walletAddress
        ).length
      }
    }

    return count
  }

  /**
   * Generate a unique ID (UUID v4 format)
   */
  private generateId(): string {
    return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
      const r = (Math.random() * 16) | 0
      const v = c === 'x' ? r : (r & 0x3) | 0x8
      return v.toString(16)
    })
  }
}

// Export singleton instance
export const messageService = new MessageService()

