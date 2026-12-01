import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../common/prisma.service';

const TX_OPTIONS = { timeout: 15000, maxWait: 10000 };

const CONVERSATION_INCLUDE = {
  buyer: { select: { id: true, name: true, avatar_url: true } },
  seller: { select: { id: true, name: true, avatar_url: true } },
  book: {
    select: {
      id: true,
      title_en: true,
      title_bn: true,
      price: true,
      images: { where: { is_primary: true }, take: 1 },
    },
  },
  messages: {
    orderBy: { created_at: 'desc' as const },
    take: 1,
  },
} as const;

@Injectable()
export class MessagesRepository {
  constructor(private readonly prisma: PrismaService) {}

  private formatConversation(c: any) {
    const lastMsg = c.messages && c.messages.length > 0 ? c.messages[0] : null;
    return {
      id: c.id,
      buyer_id: c.buyer_id,
      seller_id: c.seller_id,
      book_id: c.book_id,
      created_at: c.created_at instanceof Date ? c.created_at.toISOString() : c.created_at,
      updated_at: c.updated_at instanceof Date ? c.updated_at.toISOString() : c.updated_at,
      buyer: c.buyer || null,
      seller: c.seller || null,
      book: c.book
        ? {
            id: c.book.id,
            title_en: c.book.title_en,
            title_bn: c.book.title_bn,
            price: c.book.price,
            image_url: c.book.images?.[0]?.url || null,
          }
        : null,
      last_message: lastMsg
        ? {
            ...lastMsg,
            read_at:
              lastMsg.read_at instanceof Date ? lastMsg.read_at.toISOString() : lastMsg.read_at,
            created_at:
              lastMsg.created_at instanceof Date
                ? lastMsg.created_at.toISOString()
                : lastMsg.created_at,
          }
        : null,
    };
  }

  private formatMessage(m: any) {
    return {
      id: m.id,
      conversation_id: m.conversation_id,
      sender_id: m.sender_id,
      text: m.text,
      read_at: m.read_at instanceof Date ? m.read_at.toISOString() : m.read_at,
      created_at: m.created_at instanceof Date ? m.created_at.toISOString() : m.created_at,
    };
  }

  async getConversations(userId: string) {
    const threads = await this.prisma.conversation.findMany({
      where: {
        OR: [{ buyer_id: userId }, { seller_id: userId }],
      },
      include: CONVERSATION_INCLUDE,
      orderBy: { updated_at: 'desc' },
    });
    return threads.map((t) => this.formatConversation(t));
  }

  async getConversationById(id: string) {
    const thread = await this.prisma.conversation.findUnique({
      where: { id },
      include: CONVERSATION_INCLUDE,
    });
    return thread ? this.formatConversation(thread) : null;
  }

  async getOrCreateConversation(buyerId: string, sellerId: string, bookId: string) {
    const thread = await this.prisma.conversation.upsert({
      where: {
        buyer_id_seller_id_book_id: {
          buyer_id: buyerId,
          seller_id: sellerId,
          book_id: bookId,
        },
      },
      create: {
        buyer_id: buyerId,
        seller_id: sellerId,
        book_id: bookId,
      },
      update: {},
      include: CONVERSATION_INCLUDE,
    });
    return this.formatConversation(thread);
  }

  async getMessages(conversationId: string) {
    const messages = await this.prisma.message.findMany({
      where: { conversation_id: conversationId },
      orderBy: { created_at: 'asc' },
    });
    return messages.map((m) => this.formatMessage(m));
  }

  async sendMessage(conversationId: string, senderId: string, text: string) {
    const msg = await this.prisma.$transaction(async (tx) => {
      const created = await tx.message.create({
        data: {
          conversation_id: conversationId,
          sender_id: senderId,
          text,
        },
      });
      await tx.conversation.update({
        where: { id: conversationId },
        data: { updated_at: new Date() },
      });
      return created;
    }, TX_OPTIONS);

    return this.formatMessage(msg);
  }
}
