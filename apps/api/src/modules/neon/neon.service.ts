import {
  Injectable,
  Logger,
  ServiceUnavailableException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../../common/prisma.service';
import { NeonStorageProvider } from '../storage/neon-storage.provider';
import { MessagesRepository } from '../messages/messages.repository';
import { Role } from '@boi-hat/shared-types';

type NeonRealtimeServerModule = {
  createRealtime: (opts: { secret: string; db: string }) => {
    seal: (opts: { query: unknown }) => Promise<string>;
  };
  rawSql: <T = Record<string, unknown>>(sql: string, params: unknown[]) => unknown;
};

// Native ESM dynamic import helper so TypeScript CommonJS emit does not rewrite to require()
const importEsm = new Function('specifier', 'return import(specifier)') as <T>(
  specifier: string,
) => Promise<T>;

@Injectable()
export class NeonService {
  private readonly logger = new Logger(NeonService.name);

  constructor(
    private readonly configService: ConfigService,
    private readonly prisma: PrismaService,
    private readonly neonStorage: NeonStorageProvider,
    private readonly messagesRepo: MessagesRepository,
  ) {}

  private getEnv(key: string): string | undefined {
    const val = this.configService.get<string>(key) ?? process.env[key];
    return typeof val === 'string' && val.trim().length > 0 ? val.trim() : undefined;
  }

  async checkPostgres() {
    try {
      const rows: any[] = await this.prisma.$queryRawUnsafe(
        'SELECT current_database() AS db, now() AS server_time',
      );
      return {
        configured: true,
        reachable: true,
        db: rows[0]?.db,
        server_time: rows[0]?.server_time,
      };
    } catch (err: any) {
      return { configured: Boolean(this.getEnv('DATABASE_URL')), reachable: false, error: err?.message };
    }
  }

  async checkNeonAuth() {
    const baseUrl = this.getEnv('NEON_AUTH_BASE_URL');
    const jwksUrl = this.getEnv('NEON_AUTH_JWKS_URL');
    if (!baseUrl || !jwksUrl) {
      return { configured: false, reachable: false };
    }
    try {
      const res = await fetch(jwksUrl);
      const data: any = res.ok ? await res.json() : null;
      return {
        configured: true,
        reachable: res.ok,
        status: res.status,
        keyCount: Array.isArray(data?.keys) ? data.keys.length : 0,
      };
    } catch (err: any) {
      return { configured: true, reachable: false, error: err?.message };
    }
  }

  async listAiModels() {
    const baseUrl = this.getEnv('NEON_AI_GATEWAY_BASE_URL')?.replace(/\/+$/, '');
    const token = this.getEnv('NEON_AI_GATEWAY_TOKEN');
    if (!baseUrl || !token) {
      return { configured: false, reachable: false, totalModels: 0, enabledModels: 0 };
    }
    try {
      const res = await fetch(`${baseUrl}/v1/models`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      const json: any = res.ok ? await res.json() : null;
      const models: any[] = Array.isArray(json?.data) ? json.data : [];
      const enabled = models.filter((m) => m.enabled !== false);
      return {
        configured: true,
        reachable: res.ok,
        status: res.status,
        totalModels: models.length,
        enabledModels: enabled.length,
        sampleModels: models.slice(0, 5).map((m) => ({
          id: m.id,
          enabled: m.enabled ?? true,
          unavailable_reason: m.unavailable_reason,
        })),
      };
    } catch (err: any) {
      return { configured: true, reachable: false, error: err?.message };
    }
  }

  async pingEdgeFunction() {
    const branchId = this.getEnv('NEON_BRANCH_ID');
    const hostSuffix = this.getEnv('NEON_FUNCTION_HOST_SUFFIX');
    if (!branchId || !hostSuffix) {
      return { configured: false, reachable: false };
    }
    const url = `https://${branchId}-healthping${hostSuffix}/health`;
    try {
      const res = await fetch(url);
      const body = res.ok ? await res.json() : await res.text();
      return {
        configured: true,
        reachable: res.ok,
        url,
        response: body,
      };
    } catch (err: any) {
      return { configured: true, reachable: false, url, error: err?.message };
    }
  }

  async checkRealtime() {
    const realtimeUrl = this.getEnv('NEON_REALTIME_URL');
    const secret = this.getEnv('NEON_REALTIME_SECRET');
    if (!realtimeUrl || !secret) {
      return { configured: false, sealed: false };
    }
    try {
      const { createRealtime, rawSql } =
        await importEsm<NeonRealtimeServerModule>('@neon/realtime/server');
      const rt = createRealtime({ secret, db: 'neondb' });
      const sealed = await rt.seal({
        query: rawSql<{ id: string }>('SELECT id FROM books LIMIT 1', []),
      });
      return {
        configured: true,
        sealed: Boolean(sealed),
        url: realtimeUrl,
      };
    } catch (err: any) {
      return { configured: true, sealed: false, error: err?.message };
    }
  }

  async sealConversationMessagesQuery(
    conversationId: string,
    userId: string,
    userRole?: string,
  ) {
    const thread = await this.messagesRepo.getConversationById(conversationId);
    if (!thread) {
      throw new NotFoundException('Conversation not found');
    }
    if (
      thread.buyer_id !== userId &&
      thread.seller_id !== userId &&
      userRole !== Role.ADMIN
    ) {
      throw new ForbiddenException('You are not a participant in this conversation');
    }

    const realtimeUrl = this.getEnv('NEON_REALTIME_URL');
    const secret = this.getEnv('NEON_REALTIME_SECRET');
    if (!realtimeUrl || !secret) {
      throw new ServiceUnavailableException('Neon Realtime is not configured');
    }

    const { createRealtime, rawSql } =
      await importEsm<NeonRealtimeServerModule>('@neon/realtime/server');
    const rt = createRealtime({ secret, db: 'neondb' });
    const sealedQuery = await rt.seal({
      query: rawSql(
        'SELECT id, conversation_id, sender_id, text, read_at, created_at FROM messages WHERE conversation_id = $1 ORDER BY created_at ASC',
        [conversationId],
      ),
    });

    return {
      url: realtimeUrl,
      sealedQuery,
    };
  }

  async testObjectStorageRoundTrip() {
    if (!this.neonStorage.isConfigured()) {
      return { configured: false, roundTripOk: false };
    }
    // Minimal valid 1x1 PNG
    const pngBuffer = Buffer.from([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
      0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
      0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01,
      0x08, 0x06, 0x00, 0x00, 0x00, 0x1f, 0x15, 0xc4,
      0x89, 0x00, 0x00, 0x00, 0x0a, 0x49, 0x44, 0x41,
      0x54, 0x78, 0x9c, 0x63, 0x00, 0x01, 0x00, 0x00,
      0x05, 0x00, 0x01, 0x0d, 0x0a, 0x2d, 0xb4, 0x00,
      0x00, 0x00, 0x00, 0x49, 0x45, 0x4e, 0x44, 0xae,
      0x42, 0x60, 0x82,
    ]);
    const uploaded = await this.neonStorage.uploadImage(
      { buffer: pngBuffer, mimetype: 'image/png', size: pngBuffer.length } as any,
      'boihat/books',
    );
    const exists = await this.neonStorage.exists(uploaded.publicId);
    const publicFetch = await fetch(uploaded.url);
    const deleted = await this.neonStorage.deleteImage(uploaded.publicId);
    return {
      configured: true,
      roundTripOk: exists && publicFetch.ok && deleted,
      publicReadStatus: publicFetch.status,
      provider: 'neon-object-storage',
    };
  }

  async getFullStatus() {
    const [postgres, auth, aiGateway, edgeFunction, realtime, objectStorage] = await Promise.all([
      this.checkPostgres(),
      this.checkNeonAuth(),
      this.listAiModels(),
      this.pingEdgeFunction(),
      this.checkRealtime(),
      this.testObjectStorageRoundTrip(),
    ]);

    return {
      branch: this.getEnv('NEON_BRANCH') || 'unknown',
      branchId: this.getEnv('NEON_BRANCH_ID') || 'unknown',
      services: {
        postgres,
        auth,
        objectStorage,
        aiGateway,
        functions: edgeFunction,
        realtime,
      },
    };
  }
}
