import {
  IsNotEmpty,
  IsOptional,
  IsString,
  MinLength,
  MaxLength,
  Matches,
} from 'class-validator';

export class RequestUsernameAvailableDto {
  @IsNotEmpty()
  @IsString()
  @MinLength(1)
  @MaxLength(30)
  u: string;
}

export class SignupDto {
  @IsNotEmpty({ message: 'পূর্ণ নাম লিখুন (Please enter your full name)' })
  @IsString()
  @MinLength(2, { message: 'নাম কমপক্ষে ২ অক্ষরের হতে হবে (Name must be at least 2 characters)' })
  @MaxLength(60, { message: 'নাম সর্বোচ্চ ৬০ অক্ষরের হতে পারবে (Name must not exceed 60 characters)' })
  full_name: string;

  @IsNotEmpty({ message: 'ইউজারনেম লিখুন (Please enter a username)' })
  @IsString()
  @MinLength(3, {
    message: 'ইউজারনেম কমপক্ষে ৩ অক্ষরের হতে হবে (Username must be at least 3 characters)',
  })
  @MaxLength(20, {
    message: 'ইউজারনেম সর্বোচ্চ ২০ অক্ষরের হতে পারবে (Username must not exceed 20 characters)',
  })
  @Matches(/^[a-zA-Z0-9_]{3,20}$/, {
    message:
      'ইউজারনেমে শুধু ইংরেজি অক্ষর (a-z), সংখ্যা (0-9) এবং আন্ডারস্কোর (_) থাকতে পারবে (Only letters, digits, and underscore allowed)',
  })
  username: string;

  @IsNotEmpty({ message: 'পাসওয়ার্ড লিখুন (Please enter a password)' })
  @IsString()
  @MinLength(8, {
    message: 'পাসওয়ার্ড কমপক্ষে ৮ অক্ষরের হতে হবে (Password must be at least 8 characters)',
  })
  @MaxLength(128, {
    message: 'পাসওয়ার্ড সর্বোচ্চ ১২৮ অক্ষরের হতে পারবে (Password must not exceed 128 characters)',
  })
  password: string;
}

export class LoginDto {
  @IsNotEmpty({ message: 'ইউজারনেম লিখুন (Please enter your username)' })
  @IsString()
  @MinLength(3)
  @MaxLength(30)
  username: string;

  @IsNotEmpty({ message: 'পাসওয়ার্ড লিখুন (Please enter your password)' })
  @IsString()
  @MinLength(1)
  @MaxLength(128)
  password: string;
}

export class RecoverAccountDto {
  @IsNotEmpty({ message: 'ইউজারনেম লিখুন (Please enter your username)' })
  @IsString()
  @MinLength(3)
  @MaxLength(30)
  username: string;

  @IsNotEmpty({ message: 'রিকভারি কোড লিখুন (Please enter a recovery code)' })
  @IsString()
  @MinLength(6)
  @MaxLength(32)
  recovery_code: string;

  @IsNotEmpty({ message: 'নতুন পাসওয়ার্ড লিখুন (Please enter a new password)' })
  @IsString()
  @MinLength(8, {
    message: 'নতুন পাসওয়ার্ড কমপক্ষে ৮ অক্ষরের হতে হবে (New password must be at least 8 characters)',
  })
  @MaxLength(128)
  new_password: string;
}

export class RefreshTokenDto {
  @IsOptional()
  @IsString()
  refreshToken?: string;
}
