import { z } from 'zod';

try {
  process.loadEnvFile(); // local .env; on Render the variables are already set
} catch {
  // no .env file, which is normal in production and CI
}

const Env = z.object({
  DATABASE_URL: z.string().optional(),
  DIRECT_URL: z.string().optional(),
  PORT: z.coerce.number().int().default(4000),
  CORS_ORIGINS: z.string().default('http://localhost:3000'),
  ORDER_SIM_SPEED: z.coerce.number().positive().max(1000).default(10),
  CONFIRMATION_TTL_MINUTES: z.coerce.number().positive().default(10),
  LLM_PROVIDER: z.enum(['gemini', 'groq']).default('gemini'),
  GEMINI_API_KEY: z.string().trim().optional(),
  GEMINI_MODEL: z.string().trim().default('gemini-3.5-flash-lite'),
  GEMINI_RPM: z.coerce.number().positive().default(14),
  GROQ_API_KEY: z.string().trim().optional(),
  GROQ_MODEL: z.string().trim().default('openai/gpt-oss-120b'),
  GROQ_RPM: z.coerce.number().positive().default(25),
});

// A line like KEY= in .env means "not set", so that the default applies.
const env = Env.parse(Object.fromEntries(Object.entries(process.env).filter(([, value]) => value !== '')));

export const config = {
  databaseUrl: env.DATABASE_URL,
  /** Migrations want a direct (non-pooled) connection. */
  directUrl: env.DIRECT_URL || env.DATABASE_URL,
  port: env.PORT,
  corsOrigins: env.CORS_ORIGINS.split(',').map((o) => o.trim().replace(/\/$/, '')).filter(Boolean),
  simSpeed: env.ORDER_SIM_SPEED,
  confirmationTtlMinutes: env.CONFIRMATION_TTL_MINUTES,
  llm: {
    first: env.LLM_PROVIDER,
    gemini: { key: env.GEMINI_API_KEY, model: env.GEMINI_MODEL, rpm: env.GEMINI_RPM },
    groq: { key: env.GROQ_API_KEY, model: env.GROQ_MODEL, rpm: env.GROQ_RPM },
  },
};
