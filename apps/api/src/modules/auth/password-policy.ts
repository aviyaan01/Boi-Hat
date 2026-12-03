import { BadRequestException } from '@nestjs/common';
import * as bcrypt from 'bcryptjs';
import * as crypto from 'crypto';

export const BCRYPT_COST = 12;
export const RECOVERY_CODE_COUNT = 8;

const COMMON_PASSWORDS = new Set([
  'password',
  'password1',
  'password12',
  'password123',
  'password1234',
  'passw0rd',
  '12345678',
  '123456789',
  '1234567890',
  '11111111',
  '00000000',
  '87654321',
  '987654321',
  'qwerty12',
  'qwerty123',
  'qwertyuiop',
  'abc12345',
  'abcd1234',
  'admin123',
  'admin1234',
  'administrator',
  'letmein1',
  'letmein123',
  'welcome1',
  'welcome123',
  'iloveyou',
  'iloveyou1',
  'bangladesh',
  'bangladesh1',
  'bangladesh123',
  'dhaka123',
  'dhaka1234',
  'boihat123',
  'boihat1234',
  'football',
  'cricket1',
  'cricket123',
  'dragon12',
  'monkey12',
  'master12',
  'sunshine',
  'princess',
  'shadow12',
  'superman',
  'trustno1',
  'test1234',
  'testing1',
  'changeme',
  'p@ssword',
  'p@ssw0rd',
]);

// Unambiguous uppercase alphanumeric characters (excludes 0, O, 1, I, L)
const RECOVERY_ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';

export function validatePasswordStrength(password: string, username?: string): void {
  if (typeof password !== 'string' || password.length < 8) {
    throw new BadRequestException(
      'পাসওয়ার্ড কমপক্ষে ৮ অক্ষরের হতে হবে (Password must be at least 8 characters)',
    );
  }
  if (password.length > 128) {
    throw new BadRequestException(
      'পাসওয়ার্ড সর্বোচ্চ ১২৮ অক্ষরের হতে পারবে (Password must not exceed 128 characters)',
    );
  }

  const lower = password.trim().toLowerCase();
  if (COMMON_PASSWORDS.has(lower)) {
    throw new BadRequestException(
      'এই পাসওয়ার্ডটি খুবই সাধারণ, অনুগ্রহ করে আরও শক্তিশালী পাসওয়ার্ড দিন (This password is too common; please choose a stronger password)',
    );
  }

  // Reject single-character repeats like "aaaaaaaa" or "11111111"
  if (/^(.)\1+$/.test(password)) {
    throw new BadRequestException(
      'একই অক্ষর বারবার ব্যবহার করে পাসওয়ার্ড দেওয়া যাবে না (Password cannot be a single repeated character)',
    );
  }

  if (username && lower === username.trim().toLowerCase()) {
    throw new BadRequestException(
      'পাসওয়ার্ড ইউজারনেমের মতো হওয়া যাবে না (Password cannot be the same as your username)',
    );
  }
}

export async function hashPassword(password: string): Promise<string> {
  return bcrypt.hash(password, BCRYPT_COST);
}

export async function verifyPassword(password: string, hash: string): Promise<boolean> {
  return bcrypt.compare(password, hash);
}

export function normalizeRecoveryCode(code: string): string {
  return (code || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
}

export function generateRecoveryCodes(count = RECOVERY_CODE_COUNT): string[] {
  const codes = new Set<string>();
  while (codes.size < count) {
    const bytes = crypto.randomBytes(8);
    let raw = '';
    for (let i = 0; i < 8; i++) {
      raw += RECOVERY_ALPHABET[bytes[i] % RECOVERY_ALPHABET.length];
    }
    codes.add(`${raw.slice(0, 4)}-${raw.slice(4, 8)}`);
  }
  return Array.from(codes);
}

export async function hashRecoveryCode(code: string): Promise<string> {
  return bcrypt.hash(normalizeRecoveryCode(code), 10);
}

export async function verifyRecoveryCode(code: string, hash: string): Promise<boolean> {
  return bcrypt.compare(normalizeRecoveryCode(code), hash);
}
