# Boi-Hat Production Deployment Guide (Render + Vercel)

This guide covers deploying the **Boi-Hat API** (`apps/api`) to **Render** and the **Next.js Web App** (`apps/web`) to **Vercel**, backed by **Neon PostgreSQL**, **Brevo Email**, **Cloudinary**, **SSLCommerz**, and courier webhooks.

---

## 1. API on Render (`render.yaml`)

Create a **Blueprint** from `render.yaml` (or a Node Web Service with `Health Check Path: /health`) and configure the following environment variables in the Render Dashboard:

| Variable | Required | Description | Example Value |
| :--- | :--- | :--- | :--- |
| `NODE_ENV` | **Yes** | Enforces production validation and strict CORS | `production` |
| `PORT` | **Yes** | HTTP port (Render sets this automatically; `render.yaml` sets `10000`) | `10000` |
| `DATABASE_URL` | **Yes** | Neon **pooled** PostgreSQL connection string (`?sslmode=require`) | `postgresql://user:pass@ep-pooler.ap-southeast-1.aws.neon.tech/neondb?sslmode=require` |
| `DIRECT_URL` | **Yes** | Neon **direct** (unpooled) URL for `prisma migrate deploy` | `postgresql://user:pass@ep-direct.ap-southeast-1.aws.neon.tech/neondb?sslmode=require` |
| `JWT_ACCESS_SECRET` | **Yes** | Access token signing secret (>= 32 chars) | `<64-char hex from openssl rand -hex 32>` |
| `JWT_REFRESH_SECRET` | **Yes** | Refresh token signing secret (>= 32 chars, **distinct** from access) | `<different 64-char hex>` |
| `CORS_ORIGINS` | **Yes** | Comma-separated allowed browser origins (no trailing slash) | `https://boi-hat.vercel.app,https://www.boihat.com` |
| `WEB_URL` | **Yes** | Public web app URL for payment & email redirect links | `https://boi-hat.vercel.app` |
| `API_PUBLIC_URL` | Recommended | Public HTTPS URL of this Render API (used in callbacks/docs) | `https://boi-hat-api.onrender.com` |
| `EMAIL_PROVIDER` | **Yes** | Transactional email provider (`brevo` recommended on Render; SMTP ports are blocked) | `brevo` |
| `BREVO_API_KEY` | **Yes** (if `brevo`) | Brevo HTTPS API key | `xkeysib-xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx` |
| `BREVO_SENDER_EMAIL` | **Yes** (if `brevo`) | Verified sender address in Brevo | `no-reply@boihat.com` |
| `STORAGE_PROVIDER` | **Yes** | Image storage provider (`cloudinary` required in production; local disk is ephemeral) | `cloudinary` |
| `CLOUDINARY_CLOUD_NAME` | **Yes** (if `cloudinary`) | Cloudinary cloud name | `boihat-prod` |
| `CLOUDINARY_API_KEY` | **Yes** (if `cloudinary`) | Cloudinary API key | `123456789012345` |
| `CLOUDINARY_API_SECRET` | **Yes** (if `cloudinary`) | Cloudinary API secret | `abcDEF1234567890xyz` |
| `SSLCOMMERZ_STORE_ID` | Optional | SSLCommerz store ID (leave `boihat_dev` for mock mode) | `boihat_live_store` |
| `SSLCOMMERZ_STORE_PASSWORD` | Optional | SSLCommerz store password | `your_sslcommerz_password` |
| `SSLCOMMERZ_IS_LIVE` | Optional | Set `true` for live SSLCommerz, `false` for sandbox/mock | `false` |
| `PATHAO_WEBHOOK_SECRET` | Optional | Secret to verify Pathao `X-PATHAO-Signature` webhook requests | `<64-char hex from openssl rand -hex 32>` |
| `STEADFAST_SECRET_KEY` | Optional | Steadfast courier API secret key | `your_steadfast_secret` |

---

## 2. Web on Vercel (`vercel.json`)

The root [vercel.json](../vercel.json) configures Vercel to build `@boi-hat/shared-types` and `@boi-hat/web` from the monorepo.

In **Vercel Project Settings -> Environment Variables**, set:

| Variable | Required | Description | Example Value |
| :--- | :--- | :--- | :--- |
| `NEXT_PUBLIC_API_URL` | **Yes** | Public **HTTPS** URL of the Render API (no trailing slash) | `https://boi-hat-api.onrender.com` |

> **Important:** In production (`NODE_ENV=production`), `apps/web/lib/api.ts` disables the `http://<hostname>:4000` local fallback and throws a clear `CONFIG_ERROR` if `NEXT_PUBLIC_API_URL` is missing.

---

## 3. Generate Secrets & Verify with `curl`

### Generate Cryptographic Secrets
Run this once per secret (never reuse `JWT_ACCESS_SECRET` as `JWT_REFRESH_SECRET`):
```bash
openssl rand -hex 32
```
*(On Windows without OpenSSL, use Node: `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`)*.

### Verify Deployment with `curl`
Replace `https://boi-hat-api.onrender.com` with your Render URL:

```bash
API="https://boi-hat-api.onrender.com"

# 1. Health & config diagnostics (db, cors, cloudinary, payments)
curl -i "$API/health"

# 2. Signup (password-based)
curl -i -X POST "$API/auth/signup/password" \
  -H "Content-Type: application/json" \
  -d '{"name":"Test Reader","username":"testreader1","email":"reader@example.com","password":"Password@123"}'

# 3. Login & capture JWT accessToken
TOKEN=$(curl -s -X POST "$API/auth/login/password" \
  -H "Content-Type: application/json" \
  -d '{"identifier":"reader@example.com","password":"Password@123"}' \
  | node -e "const d=JSON.parse(require('fs').readFileSync(0,'utf8'));console.log(d.data.accessToken)")

# 4. Authenticated image upload (JPG/PNG/WEBP, max 5MB, folder: books|avatars|shops)
curl -i -X POST "$API/uploads/image?folder=books" \
  -H "Authorization: Bearer $TOKEN" \
  -F "file=@./sample.jpg"
```

---

## 4. Troubleshooting

| Symptom / Error | Root Cause | Fix |
| :--- | :--- | :--- |
| **CORS error** in browser console | Frontend origin not in `CORS_ORIGINS` (or has trailing slash / wrong scheme) | Check Render logs for `CORS blocked origin: <origin>`, then add that exact origin to `CORS_ORIGINS` on Render |
| **`401 Unauthorized`** on `/uploads/*` or protected routes | Missing/expired `Authorization: Bearer <token>` header or mismatched `JWT_ACCESS_SECRET` | Ensure client sends `Authorization: Bearer <token>` and re-login if `JWT_ACCESS_SECRET` rotated |
| **`413 Payload Too Large`** on upload | Image exceeds the `5MB` per-file Multer limit | Compress client-side (`apps/web/lib/upload.ts` / `UploadHelper.uploadImages` in Flutter) before uploading |
| **`503 Service Unavailable`** on upload | `STORAGE_PROVIDER=cloudinary` is active, but `CLOUDINARY_*` credentials are missing or invalid | Set `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, `CLOUDINARY_API_SECRET` on Render and verify `/health` shows `"cloudinary": true` |
| **"Failed to boot"** (`CRITICAL CONFIGURATION ERROR` in Render logs) | `env.validation.ts` exited with code `1` due to missing required production env vars | Read the single combined error line in Render logs; set all listed variables (`DATABASE_URL`, `JWT_*`, `BREVO_API_KEY`, `CLOUDINARY_*`) |
| **Mixed Content** error in browser | HTTPS Vercel page calling an `http://` API URL (or missing `NEXT_PUBLIC_API_URL`) | Set `NEXT_PUBLIC_API_URL` in Vercel to `https://...` and redeploy Vercel |
