import 'dotenv/config';
import { z } from 'zod';

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().positive().default(3000),
  DATABASE_URL: z.string().min(1).default('postgresql://portfolio:portfolio_dev@localhost:5432/mi_portafolio?schema=public'),
  FRONTEND_URL: z.string().url().default('http://localhost:4200'),
  JWT_ACCESS_SECRET: z.string().min(32).default('development-only-secret-change-me-now'),
  ACCESS_TOKEN_TTL: z.string().default('15m'),
  REFRESH_TOKEN_DAYS: z.coerce.number().int().positive().default(30),
  TWELVE_DATA_API_KEY: z.string().default(''),
  TWELVE_DATA_BASE_URL: z.string().url().default('https://api.twelvedata.com'),
  MARKET_DATA_PROVIDER: z.string().default('twelve-data'),
  // SPEC-001 · Cadena de proveedores (orden de prioridad). Vacía = usa MARKET_DATA_PROVIDER (compatibilidad).
  MARKET_DATA_PROVIDERS: z.string().default(''),
  FINNHUB_API_KEY: z.string().default(''),
  FINNHUB_BASE_URL: z.string().url().default('https://finnhub.io/api/v1'),
  ALPHAVANTAGE_API_KEY: z.string().default(''),
  ALPHAVANTAGE_BASE_URL: z.string().url().default('https://www.alphavantage.co'),
  // Límites internos por proveedor (RNF-03). 0 = sin límite en esa ventana.
  TWELVE_DATA_LIMIT_PER_MINUTE: z.coerce.number().int().min(0).default(8),
  TWELVE_DATA_LIMIT_PER_DAY: z.coerce.number().int().min(0).default(800),
  FINNHUB_LIMIT_PER_MINUTE: z.coerce.number().int().min(0).default(55),
  FINNHUB_LIMIT_PER_DAY: z.coerce.number().int().min(0).default(0),
  ALPHAVANTAGE_LIMIT_PER_MINUTE: z.coerce.number().int().min(0).default(5),
  ALPHAVANTAGE_LIMIT_PER_DAY: z.coerce.number().int().min(0).default(25),
  // Alpha Vantage gratis = 25 llamadas/día: sus cotizaciones se reutilizan al menos este tiempo.
  ALPHAVANTAGE_MIN_REFRESH_MINUTES: z.coerce.number().int().min(1).default(120),
  MARKET_QUOTE_CACHE_SECONDS: z.coerce.number().int().positive().default(60),
  MARKET_CLOSED_CACHE_SECONDS: z.coerce.number().int().positive().default(900),
  INBOUND_EMAIL_SECRET: z.string().min(16).default('development-inbound-secret'),
  IMPORT_EMAIL_DOMAIN: z.string().min(3).default('imports.localhost'),
  MICROSOFT_CLIENT_ID: z.string().default(''),
  MICROSOFT_CLIENT_SECRET: z.string().default(''),
  MICROSOFT_REDIRECT_URI: z.string().url().default('http://localhost:3000/api/imports/outlook/callback'),
  TOKEN_ENCRYPTION_KEY: z.string().default(''),
  OUTLOOK_SYNC_INTERVAL_MINUTES: z.coerce.number().int().min(1).max(1_440).default(5),
  // SPEC-002 · Asistente de IA (Gemini). Sin GEMINI_API_KEY el backend arranca y el chat responde "Asistente no configurado".
  GEMINI_API_KEY: z.string().default(''),
  GEMINI_MODEL: z.string().min(1).default('gemini-3.8-flash'),
  // Modelos de respaldo (separados por coma) si el principal está saturado.
  GEMINI_FALLBACK_MODEL: z.string().default('gemini-3.5-flash-lite'),
  ASSISTANT_MAX_TOOL_ITERATIONS: z.coerce.number().int().min(1).max(20).default(8),
  ASSISTANT_DAILY_MESSAGES: z.coerce.number().int().min(1).default(100),
  ASSISTANT_DAILY_IMAGES: z.coerce.number().int().min(0).default(20),
  ASSISTANT_DAILY_TOKENS: z.coerce.number().int().min(1_000).default(400_000),
  ASSISTANT_HISTORY_MESSAGES: z.coerce.number().int().min(4).max(200).default(40),
});

export const env = envSchema.parse(process.env);
