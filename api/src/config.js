import 'dotenv/config';
import { z } from 'zod';

const boolFromEnv = (defaultVal) =>
  z
    .union([z.boolean(), z.string()])
    .optional()
    .transform((v) => {
      if (v === undefined) return defaultVal;
      if (typeof v === 'boolean') return v;
      return v.toLowerCase() === 'true' || v === '1';
    });

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().positive().default(4000),
  MONGO_URI: z.string().min(1).default('mongodb://localhost:27017/vanguard'),
  REDIS_URL: z.string().default('redis://localhost:6379'),
  CORS_ORIGINS: z
    .string()
    .default('http://localhost:8080,http://localhost:5173')
    .transform((v) =>
      v
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean)
    ),
  GITHUB_TOKEN: z.string().default(''),
  ADMIN_TOKEN: z.string().default(''),
  DEMO_MODE: boolFromEnv(true),
  EMBEDDED_WORKER: boolFromEnv(false),
  SANDBOX_MODE: z.enum(['docker', 'inline']).default('docker'),
  SANDBOX_IMAGE: z.string().min(1).default('debarr/vanguard-sandbox:latest'),
  GEMINI_API_KEY: z.string().default(''),
  GEMINI_MODEL_FLASH: z.string().min(1).default('gemini-2.5-flash'),
  GEMINI_MODEL_PRO: z.string().min(1).default('gemini-2.5-pro'),
  LLM_TIMEOUT_MS: z.coerce.number().int().positive().default(8000),
  COMPLEXITY_PRO_THRESHOLD: z.coerce.number().int().min(1).max(100).default(60),
  CACHE_TTL_SECONDS: z.coerce.number().int().positive().default(86400),
  WEBHOOK_RATE_LIMIT: z.coerce.number().int().positive().default(60),
  DEMO_RATE_LIMIT: z.coerce.number().int().positive().default(10),
  MAX_REPO_MB: z.coerce.number().positive().default(25),
  MAX_FILES: z.coerce.number().int().positive().default(500),
  WORKER_CONCURRENCY: z.coerce.number().int().positive().default(2),
  SANDBOX_TIMEOUT_MS: z.coerce.number().int().positive().default(30000)
});

export function loadConfig(env = process.env) {
  const parsed = envSchema.parse(env);
  if (parsed.EMBEDDED_WORKER) {
    parsed.SANDBOX_MODE = 'inline';
  }
  return parsed;
}

export const config = loadConfig();
