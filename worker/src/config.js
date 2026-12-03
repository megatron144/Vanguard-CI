import 'dotenv/config';
import { z } from 'zod';

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  WORKER_METRICS_PORT: z.coerce.number().int().positive().default(4100),
  MONGO_URI: z.string().min(1).default('mongodb://localhost:27017/vanguard'),
  REDIS_URL: z.string().default('redis://localhost:6379'),
  SANDBOX_MODE: z.enum(['docker', 'inline']).default('docker'),
  SANDBOX_IMAGE: z.string().min(1).default('debarr/vanguard-sandbox:latest'),
  SANDBOX_TIMEOUT_MS: z.coerce.number().int().positive().default(30000),
  GEMINI_API_KEY: z.string().default(''),
  GEMINI_MODEL_FLASH: z.string().min(1).default('gemini-2.5-flash'),
  GEMINI_MODEL_PRO: z.string().min(1).default('gemini-2.5-pro'),
  LLM_TIMEOUT_MS: z.coerce.number().int().positive().default(8000),
  COMPLEXITY_PRO_THRESHOLD: z.coerce.number().int().min(1).max(100).default(60),
  CACHE_TTL_SECONDS: z.coerce.number().int().positive().default(86400),
  MAX_REPO_MB: z.coerce.number().positive().default(25),
  MAX_FILES: z.coerce.number().int().positive().default(500),
  WORKER_CONCURRENCY: z.coerce.number().int().positive().default(2),
  GITHUB_TOKEN: z.string().default('')
});

export function loadConfig(env = process.env) {
  return envSchema.parse(env);
}

export const config = loadConfig();
