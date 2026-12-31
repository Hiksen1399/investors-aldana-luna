import 'dotenv/config';
import { z } from 'zod';

export const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().positive().default(3000),
  DATABASE_URL: z.string().min(1).default('postgresql://portfolio:portfolio_dev@localhost:5432/mi_portafolio?schema=public'),
  FRONTEND_URL: z.string().url().default('http://localhost:4200'),
  // SPEC-004 · Proxies de confianza delante del backend (local: 1; Vercel + Railway: 2). Define de dónde sale la IP del cliente.
  TRUST_PROXY_HOPS: z.coerce.number().int().min(0).max(5).default(1),
  // SPEC-004 · Secreto compartido con Vercel. Solo si coincide se acepta la IP del visitante que envía Vercel.
  PROXY_SECRET: z.string().default(''),
  // SPEC-004 · Correos que pueden crear cuenta, separados por coma. Vacía = registro abierto.
  SIGNUP_ALLOWED_EMAILS: z.string().default('').transform((value) => value.split(',').map((email) => email.trim().toLowerCase()).filter(Boolean)),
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
  // Si el modelo no empieza a responder en este tiempo, se usa el de respaldo y se evita el lento por unos minutos.
  GEMINI_FIRST_CHUNK_TIMEOUT_MS: z.coerce.number().int().min(1_000).max(60_000).default(12_000),
  ASSISTANT_MAX_TOOL_ITERATIONS: z.coerce.number().int().min(1).max(20).default(8),
  ASSISTANT_DAILY_MESSAGES: z.coerce.number().int().min(1).default(100),
  ASSISTANT_DAILY_IMAGES: z.coerce.number().int().min(0).default(20),
  ASSISTANT_DAILY_TOKENS: z.coerce.number().int().min(1_000).default(400_000),
  ASSISTANT_HISTORY_MESSAGES: z.coerce.number().int().min(4).max(200).default(40),
}).superRefine((value, ctx) => {
  // SPEC-004 RNF-01: el repositorio es público, así que un secreto de ejemplo en producción equivale a no tener secreto.
  if (value.NODE_ENV !== 'production') return;
  const reject = (path: string, message: string) => ctx.addIssue({ code: 'custom', path: [path], message });
  const isExample = (secret: string) => /replace-with|change-me|development/i.test(secret);
  if (isExample(value.JWT_ACCESS_SECRET)) reject('JWT_ACCESS_SECRET', 'Genera un secreto propio para producción.');
  if (isExample(value.INBOUND_EMAIL_SECRET)) reject('INBOUND_EMAIL_SECRET', 'Genera un secreto propio para producción.');
  if (value.TOKEN_ENCRYPTION_KEY.length < 32 || isExample(value.TOKEN_ENCRYPTION_KEY)) reject('TOKEN_ENCRYPTION_KEY', 'Debe ser una clave propia de al menos 32 caracteres.');
  if (value.PROXY_SECRET && value.PROXY_SECRET.length < 32) reject('PROXY_SECRET', 'Debe tener al menos 32 caracteres.');
  if (!value.FRONTEND_URL.startsWith('https://')) reject('FRONTEND_URL', 'Debe ser la URL https del frontend.');
  if (/@(localhost|127\.0\.0\.1)[:/]/.test(value.DATABASE_URL)) reject('DATABASE_URL', 'Apunta a localhost; usa la base de producción.');
});

export const env = envSchema.parse(process.env);
