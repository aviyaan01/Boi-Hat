-- Drop email_verifications table and indexes
DROP TABLE IF EXISTS "email_verifications";

-- Drop email column, email_verified_at column, and email unique index on users
DROP INDEX IF EXISTS "users_email_key";

ALTER TABLE "users"
  DROP COLUMN IF EXISTS "email",
  DROP COLUMN IF EXISTS "email_verified_at",
  ADD COLUMN IF NOT EXISTS "password_hash" TEXT,
  ADD COLUMN IF NOT EXISTS "failed_login_attempts" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "locked_until" TIMESTAMP(3);

-- Case-insensitive unique index on username
CREATE UNIQUE INDEX IF NOT EXISTS "users_username_lower_key" ON "users" (LOWER("username")) WHERE "username" IS NOT NULL;

-- CreateTable recovery_codes (stores only hashed one-time recovery codes)
CREATE TABLE IF NOT EXISTS "recovery_codes" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "code_hash" TEXT NOT NULL,
    "used_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "recovery_codes_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX IF NOT EXISTS "recovery_codes_user_id_idx" ON "recovery_codes"("user_id");

-- AddForeignKey
ALTER TABLE "recovery_codes"
  DROP CONSTRAINT IF EXISTS "recovery_codes_user_id_fkey",
  ADD CONSTRAINT "recovery_codes_user_id_fkey"
  FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
