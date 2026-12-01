import {
  Controller,
  Get,
  Post,
  Body,
  Param,
  UseGuards,
  Req,
  NotFoundException,
  ForbiddenException,
  BadRequestException,
} from '@nestjs/common';
import { MessagesRepository } from './messages.repository';
import { BooksRepository } from '../books/books.repository';
import { JwtAuthGuard } from '../../common/jwt-auth.guard';
import { Role } from '@boi-hat/shared-types';

@Controller('conversations')
@UseGuards(JwtAuthGuard)
export class MessagesController {
  constructor(
    private readonly messagesRepo: MessagesRepository,
    private readonly booksRepo: BooksRepository,
  ) {}

  @Get()
  async getMyConversations(@Req() req: any) {
    return this.messagesRepo.getConversations(req.user.id);
  }

  @Post()
  async startConversation(
    @Req() req: any,
    @Body() body: { book_id: string; initial_message?: string },
  ) {
    if (!body.book_id) {
      throw new BadRequestException('book_id is required');
    }

    const book = await this.booksRepo.getBookById(body.book_id);
    if (!book) {
      throw new NotFoundException('Book not found');
    }

    if (book.seller_id === req.user.id) {
      throw new BadRequestException('You cannot start a conversation with yourself on your own book listing.');
    }

    const thread = await this.messagesRepo.getOrCreateConversation(
      req.user.id,
      book.seller_id,
      book.id,
    );

    if (body.initial_message) {
      await this.messagesRepo.sendMessage(thread.id, req.user.id, body.initial_message);
    }

    return thread;
  }

  @Get(':id/messages')
  async getMessages(@Param('id') id: string, @Req() req: any) {
    const thread = await this.messagesRepo.getConversationById(id);
    if (!thread) {
      throw new NotFoundException('Conversation not found');
    }
    if (
      thread.buyer_id !== req.user.id &&
      thread.seller_id !== req.user.id &&
      req.user.role !== Role.ADMIN
    ) {
      throw new ForbiddenException('You are not a participant in this conversation');
    }
    return this.messagesRepo.getMessages(id);
  }

  @Post(':id/messages')
  async sendMessage(
    @Param('id') id: string,
    @Req() req: any,
    @Body() body: { text: string },
  ) {
    const thread = await this.messagesRepo.getConversationById(id);
    if (!thread) {
      throw new NotFoundException('Conversation not found');
    }
    if (
      thread.buyer_id !== req.user.id &&
      thread.seller_id !== req.user.id &&
      req.user.role !== Role.ADMIN
    ) {
      throw new ForbiddenException('You are not a participant in this conversation');
    }
    if (!body.text || !body.text.trim()) {
      throw new BadRequestException('Message text cannot be empty');
    }

    const message = await this.messagesRepo.sendMessage(id, req.user.id, body.text.trim());
    return message;
  }
}
