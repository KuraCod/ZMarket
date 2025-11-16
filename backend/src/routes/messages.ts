/**
 * Messages API Routes
 * 
 * Handles messaging between buyers and sellers
 */

import { Router, Request, Response, NextFunction } from 'express'
import { messageService, formatPartialWalletAddress } from '../services/messageService'
import { recordHttpRequest } from '../monitoring/metrics'
import { createLogger } from '../services/logger'

export const messagesRouter = Router()
const log = createLogger({ scope: 'routes/messages' })

messagesRouter.use((req, _res, next) => {
  ;(req as any).logger = log.child({ route: req.path, method: req.method })
  next()
})

/**
 * Middleware to extract wallet address from request
 * In production, this should verify wallet signature
 */
function getWalletAddress(req: Request): string | null {
  // Try to get from Authorization header or body
  const walletAddress = req.headers['x-wallet-address'] as string || req.body?.walletAddress
  
  if (!walletAddress) {
    return null
  }

  // Basic validation: Solana addresses are base58 and typically 32-44 chars
  if (walletAddress.length < 32 || walletAddress.length > 44) {
    return null
  }

  return walletAddress
}

/**
 * Middleware to require wallet address
 */
function requireWallet(req: Request, res: Response, next: NextFunction) {
  const walletAddress = getWalletAddress(req)
  
  if (!walletAddress) {
    ;((req as any).logger as ReturnType<typeof createLogger> | undefined)?.warn('Missing wallet address')
    return res.status(401).json({
      error: 'Unauthorized',
      message: 'Wallet address required. Send X-Wallet-Address header or walletAddress in body.',
    })
  }

  // Attach wallet address to request for use in handlers
  ;(req as any).walletAddress = walletAddress
  next()
}

/**
 * GET /api/messages/conversations
 * List all conversations for authenticated wallet
 */
messagesRouter.get('/conversations', requireWallet, async (req: Request, res: Response) => {
  try {
    const walletAddress = (req as any).walletAddress
    const logger = ((req as any).logger as ReturnType<typeof createLogger>)?.child({
      wallet: formatPartialWalletAddress(walletAddress),
    })
    const conversations = await messageService.getConversations(walletAddress)

    // Format response with partial addresses for privacy
    const formatted = conversations.map((conv) => {
      const otherParticipant =
        conv.participant1Wallet === walletAddress
          ? conv.participant2Wallet
          : conv.participant1Wallet

      const lastMessage = conv.messages.length > 0 ? conv.messages[conv.messages.length - 1] : null

      return {
        conversationId: conv.conversationId,
        otherParticipant: formatPartialWalletAddress(otherParticipant),
        otherParticipantFull: otherParticipant, // Include full address for internal use
        listingId: conv.listingId,
        lastMessage: lastMessage
          ? {
              messageId: lastMessage.messageId,
              text: lastMessage.messageText,
              sender: formatPartialWalletAddress(lastMessage.senderWallet),
              createdAt: lastMessage.createdAt,
            }
          : null,
        unreadCount: conv.unreadCount,
        updatedAt: conv.updatedAt,
        createdAt: conv.createdAt,
      }
    })

    res.json({
      success: true,
      conversations: formatted,
    })
  } catch (error) {
    ;((req as any).logger as ReturnType<typeof createLogger> | undefined)?.error(
      'Error fetching conversations',
      { error: (error as Error).message },
    )
    res.status(500).json({
      error: 'Failed to fetch conversations',
      message: error instanceof Error ? error.message : 'Unknown error',
    })
  }
})

/**
 * GET /api/messages/conversations/:conversationId
 * Get conversation with messages
 */
messagesRouter.get('/conversations/:conversationId', requireWallet, async (req: Request, res: Response) => {
  try {
    const { conversationId } = req.params
    const walletAddress = (req as any).walletAddress
    const logger = ((req as any).logger as ReturnType<typeof createLogger>)?.child({
      wallet: formatPartialWalletAddress(walletAddress),
      conversationId,
    })

    const conversation = await messageService.getConversation(conversationId)

    if (!conversation) {
      return res.status(404).json({
        error: 'Conversation not found',
      })
    }

    // Verify user is a participant
    if (
      conversation.participant1Wallet !== walletAddress &&
      conversation.participant2Wallet !== walletAddress
    ) {
      return res.status(403).json({
        error: 'Forbidden',
        message: 'You are not a participant in this conversation',
      })
    }

    // Mark messages as read when viewing conversation
    await messageService.markConversationAsRead(conversationId, walletAddress)

    // Format messages with partial addresses
    const formattedMessages = conversation.messages.map((msg) => ({
      messageId: msg.messageId,
      senderWallet: formatPartialWalletAddress(msg.senderWallet),
      senderWalletFull: msg.senderWallet, // Include full address for internal use
      messageText: msg.messageText,
      readAt: msg.readAt,
      createdAt: msg.createdAt,
      isFromCurrentUser: msg.senderWallet === walletAddress,
    }))

    const otherParticipant =
      conversation.participant1Wallet === walletAddress
        ? conversation.participant2Wallet
        : conversation.participant1Wallet

    res.json({
      success: true,
      conversation: {
        conversationId: conversation.conversationId,
        otherParticipant: formatPartialWalletAddress(otherParticipant),
        otherParticipantFull: otherParticipant,
        listingId: conversation.listingId,
        messages: formattedMessages,
        createdAt: conversation.createdAt,
        updatedAt: conversation.updatedAt,
      },
    })
  } catch (error) {
    ;((req as any).logger as ReturnType<typeof createLogger> | undefined)?.error(
      'Error fetching conversation',
      { error: (error as Error).message },
    )
    res.status(500).json({
      error: 'Failed to fetch conversation',
      message: error instanceof Error ? error.message : 'Unknown error',
    })
  }
})

/**
 * POST /api/messages/conversations
 * Create new conversation (auto-creates if doesn't exist)
 */
messagesRouter.post('/conversations', requireWallet, async (req: Request, res: Response) => {
  try {
    const walletAddress = (req as any).walletAddress
    const { otherParticipantWallet, listingId } = req.body
    const logger = ((req as any).logger as ReturnType<typeof createLogger>)?.child({
      wallet: formatPartialWalletAddress(walletAddress),
      otherParticipant: formatPartialWalletAddress(otherParticipantWallet ?? ''),
    })

    if (!otherParticipantWallet) {
      return res.status(400).json({
        error: 'Missing required field',
        required: ['otherParticipantWallet'],
      })
    }

    // Validate other participant wallet address
    if (otherParticipantWallet.length < 32 || otherParticipantWallet.length > 44) {
      return res.status(400).json({
        error: 'Invalid wallet address',
      })
    }

    // Cannot create conversation with self
    if (otherParticipantWallet === walletAddress) {
      return res.status(400).json({
        error: 'Cannot create conversation with yourself',
      })
    }

    const conversation = await messageService.getOrCreateConversation(
      walletAddress,
      otherParticipantWallet,
      listingId
    )

    const otherParticipant =
      conversation.participant1Wallet === walletAddress
        ? conversation.participant2Wallet
        : conversation.participant1Wallet

    res.json({
      success: true,
      conversation: {
        conversationId: conversation.conversationId,
        otherParticipant: formatPartialWalletAddress(otherParticipant),
        otherParticipantFull: otherParticipant,
        listingId: conversation.listingId,
        createdAt: conversation.createdAt,
        updatedAt: conversation.updatedAt,
      },
    })
  } catch (error) {
    ;((req as any).logger as ReturnType<typeof createLogger> | undefined)?.error(
      'Error creating conversation',
      { error: (error as Error).message },
    )
    res.status(500).json({
      error: 'Failed to create conversation',
      message: error instanceof Error ? error.message : 'Unknown error',
    })
  }
})

/**
 * POST /api/messages/conversations/:conversationId/messages
 * Send message
 */
messagesRouter.post('/conversations/:conversationId/messages', requireWallet, async (req: Request, res: Response) => {
  try {
    const { conversationId } = req.params
    const walletAddress = (req as any).walletAddress
    const { messageText, listingContext } = req.body
    const logger = ((req as any).logger as ReturnType<typeof createLogger>)?.child({
      wallet: formatPartialWalletAddress(walletAddress),
      conversationId,
    })

    if (!messageText || typeof messageText !== 'string' || messageText.trim().length === 0) {
      return res.status(400).json({
        error: 'Missing or invalid message text',
      })
    }

    const message = await messageService.sendMessage(
      conversationId,
      walletAddress,
      messageText.trim(),
      listingContext
    )

    res.json({
      success: true,
      message: {
        messageId: message.messageId,
        senderWallet: formatPartialWalletAddress(message.senderWallet),
        messageText: message.messageText,
        createdAt: message.createdAt,
      },
    })
  } catch (error) {
    ;((req as any).logger as ReturnType<typeof createLogger> | undefined)?.error(
      'Error sending message',
      { error: (error as Error).message },
    )
    
    if (error instanceof Error && error.message.includes('Rate limit')) {
      return res.status(429).json({
        error: 'Rate limit exceeded',
        message: error.message,
      })
    }

    if (error instanceof Error && error.message.includes('not found')) {
      return res.status(404).json({
        error: 'Conversation not found',
        message: error.message,
      })
    }

    res.status(500).json({
      error: 'Failed to send message',
      message: error instanceof Error ? error.message : 'Unknown error',
    })
  }
})

/**
 * PUT /api/messages/conversations/:conversationId/messages/:messageId/read
 * Mark message as read
 */
messagesRouter.put('/conversations/:conversationId/messages/:messageId/read', requireWallet, async (req: Request, res: Response) => {
  try {
    const { messageId } = req.params
    const walletAddress = (req as any).walletAddress
    const logger = ((req as any).logger as ReturnType<typeof createLogger>)?.child({
      wallet: formatPartialWalletAddress(walletAddress),
      messageId,
    })

    await messageService.markMessageAsRead(messageId, walletAddress)

    res.json({
      success: true,
      messageId,
    })
  } catch (error) {
    ;((req as any).logger as ReturnType<typeof createLogger> | undefined)?.error(
      'Error marking message as read',
      { error: (error as Error).message },
    )
    
    if (error instanceof Error && error.message.includes('not found')) {
      return res.status(404).json({
        error: 'Message not found',
        message: error.message,
      })
    }

    res.status(500).json({
      error: 'Failed to mark message as read',
      message: error instanceof Error ? error.message : 'Unknown error',
    })
  }
})

/**
 * GET /api/messages/unread-count
 * Get unread message count
 */
messagesRouter.get('/unread-count', requireWallet, async (req: Request, res: Response) => {
  try {
    const walletAddress = (req as any).walletAddress
    ;((req as any).logger as ReturnType<typeof createLogger> | undefined)?.debug(
      'Fetching unread count',
      { wallet: formatPartialWalletAddress(walletAddress) },
    )
    const count = await messageService.getUnreadCount(walletAddress)

    res.json({
      success: true,
      unreadCount: count,
    })
  } catch (error) {
    ;((req as any).logger as ReturnType<typeof createLogger> | undefined)?.error(
      'Error fetching unread count',
      { error: (error as Error).message },
    )
    res.status(500).json({
      error: 'Failed to fetch unread count',
      message: error instanceof Error ? error.message : 'Unknown error',
    })
  }
})

