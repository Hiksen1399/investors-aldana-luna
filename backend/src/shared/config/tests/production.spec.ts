import request from 'supertest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { app } from '../../../app.js';
import { outlookGraphService } from '../../../modules/imports/outlook-graph.service.js';
import { startOutlookSyncScheduler, stopOutlookSyncScheduler } from '../../../modules/imports/outlook-sync.scheduler.js';
import { authService } from '../../../modules/auth/auth.service.js';
import { env, envSchema } from '../env.js';

const production = {
  NODE_ENV: 'production',
  DATABASE_URL: 'postgresql://postgres.ref:clave@aws-1-us-east-1.pooler.supabase.com:5432/postgres',
  FRONTEND_URL: 'https://portafolio.example.com',
  JWT_ACCESS_SECRET: 'a'.repeat(48),
  INBOUND_EMAIL_SECRET: 'b'.repeat(32),
  TOKEN_ENCRYPTION_KEY: 'c'.repeat(64),
};
const rejected = (input: Record<string, string>) => envSchema.safeParse(input).error?.issues.map((issue) => issue.path[0]) ?? [];

describe('Configuración de producción (SPEC-004 RNF-01)', () => {
  it('acepta una configuración completa', () => expect(rejected(production)).toEqual([]));
  it('no exige nada extra en desarrollo', () => expect(rejected({ NODE_ENV: 'development' })).toEqual([]));
  it('rechaza los valores por defecto', () => {
    expect(rejected({ NODE_ENV: 'production' }).sort()).toEqual(['DATABASE_URL', 'FRONTEND_URL', 'INBOUND_EMAIL_SECRET', 'JWT_ACCESS_SECRET', 'TOKEN_ENCRYPTION_KEY']);
  });
  it.each([
    ['JWT_ACCESS_SECRET', 'replace-with-at-least-32-random-characters'],
    ['INBOUND_EMAIL_SECRET', 'replace-with-a-random-webhook-secret'],
    ['TOKEN_ENCRYPTION_KEY', 'replace-with-64-random-hex-characters'],
    ['TOKEN_ENCRYPTION_KEY', 'corta'],
    ['FRONTEND_URL', 'http://portafolio.example.com'],
  ])('rechaza %s=%s', (name, value) => expect(rejected({ ...production, [name]: value })).toEqual([name]));
});

describe('Producción detrás de Vercel y Railway (SPEC-004)', () => {
  afterEach(() => { env.SIGNUP_ALLOWED_EMAILS = []; stopOutlookSyncScheduler(); vi.useRealTimers(); vi.restoreAllMocks(); });

  it('ninguna respuesta de la API se puede guardar en caché', async () => {
    const response = await request(app).get('/api/health');
    expect(response.status).toBe(200);
    expect(response.headers['cache-control']).toBe('no-store');
  });

  it('interpreta la lista de correos permitidos', () => {
    expect(envSchema.parse({ SIGNUP_ALLOWED_EMAILS: ' Ana@Example.com, luis@example.com ,' }).SIGNUP_ALLOWED_EMAILS).toEqual(['ana@example.com', 'luis@example.com']);
  });

  it('rechaza el registro de un correo fuera de la lista', async () => {
    env.SIGNUP_ALLOWED_EMAILS = ['ana@example.com'];
    await expect(authService.register({ email: 'otro@example.com', password: 'x'.repeat(12), fullName: 'Otro', timezone: 'America/Bogota' }, {}))
      .rejects.toMatchObject({ statusCode: 403, code: 'SIGNUP_NOT_ALLOWED' });
  });

  it('una caída de la base de datos no tumba el servidor durante la sincronización de Outlook', async () => {
    vi.useFakeTimers();
    vi.spyOn(outlookGraphService, 'isConfigured').mockReturnValue(true);
    const sync = vi.spyOn(outlookGraphService, 'syncAll').mockRejectedValue(new Error("Can't reach database server"));
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    startOutlookSyncScheduler();
    await vi.advanceTimersByTimeAsync(env.OUTLOOK_SYNC_INTERVAL_MINUTES * 60_000);
    expect(sync).toHaveBeenCalledOnce();
    expect(log).toHaveBeenCalledOnce();
  });
});
