import { defineConfig } from "@neon/config/v1";

export default defineConfig({
  auth: true,
  aiGateway: true,
  buckets: {
    "book-images": {
      access: "public_read",
    },
  },
  functions: {
    healthping: {
      name: "Boi-Hat Edge Health",
      source: "neon-functions/healthping/index.ts",
    },
  },
  preview: {
    realtime: true,
  },
  // Branch policy: per-branch tuning
  branch: (branch) => {
    if (branch.isDefault) {
      // Default branch: no overrides, uses project defaults
      return {};
    }
    if (!branch.exists) {
      // New non-default branches: auto-expire
      return { ttl: "7d" };
    }
    // Existing branch: no changes
    return {};
  },
});
