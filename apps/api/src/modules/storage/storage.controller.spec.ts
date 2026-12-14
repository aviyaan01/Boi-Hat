import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { JwtModule, JwtService } from '@nestjs/jwt';
import { PassportModule } from '@nestjs/passport';
import * as request from 'supertest';
import { StorageController } from './storage.controller';
import { StorageService } from './storage.service';
import { JwtStrategy } from '../../common/jwt.strategy';
import { DatabaseService } from '../../common/database.service';
import { ConfigService } from '@nestjs/config';

const TEST_JWT_SECRET = 'test_jwt_secret_for_storage_e2e_spec_at_least_32_chars';

describe('StorageController (e2e)', () => {
  let app: INestApplication;
  let jwtService: JwtService;
  let mockStorageService: { uploadImage: jest.Mock };

  beforeAll(async () => {
    mockStorageService = {
      uploadImage: jest.fn().mockResolvedValue({
        url: 'https://res.cloudinary.com/demo/image/upload/v1/boihat/books/test.jpg',
        publicId: 'boihat/books/test',
      }),
    };

    const moduleRef = await Test.createTestingModule({
      imports: [
        PassportModule.register({ defaultStrategy: 'jwt' }),
        JwtModule.register({
          secret: TEST_JWT_SECRET,
          signOptions: { expiresIn: '1h' },
        }),
      ],
      controllers: [StorageController],
      providers: [
        JwtStrategy,
        {
          provide: ConfigService,
          useValue: {
            get: (key: string) => (key === 'JWT_ACCESS_SECRET' ? TEST_JWT_SECRET : undefined),
          },
        },
        {
          provide: DatabaseService,
          useValue: {
            getUserById: jest.fn().mockResolvedValue({
              id: 'user-1',
              role: 'seller',
              is_banned: false,
            }),
          },
        },
        {
          provide: StorageService,
          useValue: mockStorageService,
        },
      ],
    }).compile();

    app = moduleRef.createNestApplication();
    await app.init();
    jwtService = moduleRef.get(JwtService);
  });

  afterAll(async () => {
    if (app) {
      await app.close();
    }
  });

  beforeEach(() => {
    mockStorageService.uploadImage.mockClear();
  });

  it('returns 401 when no token is provided', async () => {
    const res = await request(app.getHttpServer())
      .post('/uploads/image')
      .attach('file', Buffer.from('fake-jpg'), { filename: 'test.jpg', contentType: 'image/jpeg' });

    expect(res.status).toBe(401);
    expect(mockStorageService.uploadImage).not.toHaveBeenCalled();
  });

  it('returns 400 for unsupported file type (text/plain)', async () => {
    const token = jwtService.sign({ sub: 'user-1', role: 'buyer' });

    const res = await request(app.getHttpServer())
      .post('/uploads/image')
      .set('Authorization', `Bearer ${token}`)
      .attach('file', Buffer.from('hello world'), { filename: 'note.txt', contentType: 'text/plain' });

    expect(res.status).toBe(400);
    expect(mockStorageService.uploadImage).not.toHaveBeenCalled();
  });

  it('returns 400 for invalid folder', async () => {
    const token = jwtService.sign({ sub: 'user-1', role: 'buyer' });

    const res = await request(app.getHttpServer())
      .post('/uploads/image?folder=invalid/dir')
      .set('Authorization', `Bearer ${token}`)
      .attach('file', Buffer.from('fake-jpg'), { filename: 'test.jpg', contentType: 'image/jpeg' });

    expect(res.status).toBe(400);
    expect(mockStorageService.uploadImage).not.toHaveBeenCalled();
  });

  it('returns 201 for valid JPG with JWT and maps folder alias "books" -> "boihat/books"', async () => {
    const token = jwtService.sign({ sub: 'user-1', role: 'seller' });

    const res = await request(app.getHttpServer())
      .post('/uploads/image?folder=books')
      .set('Authorization', `Bearer ${token}`)
      .attach('file', Buffer.from([0xff, 0xd8, 0xff, 0xe0]), {
        filename: 'cover.jpg',
        contentType: 'image/jpeg',
      });

    expect(res.status).toBe(201);
    expect(res.body.url).toContain('boihat/books/test.jpg');
    expect(mockStorageService.uploadImage).toHaveBeenCalledTimes(1);
    expect(mockStorageService.uploadImage.mock.calls[0][1]).toBe('boihat/books');
  });
});
