import express from 'express';
import request from 'supertest';
import { afterEach, describe, expect, it } from 'vitest';
import { app } from '../../app.js';
import { env } from '../config/env.js';
import { clientIp } from './client-ip.js';

const echo = express();
echo.set('trust proxy', 1);
echo.use(clientIp);
echo.get('/', (req, res) => { res.json({ ip: req.ip, leaked: req.get('x-proxy-secret') ?? null }); });
const secret = 's'.repeat(40);
const ipFor = async (headers: Record<string, string>) => (await request(echo).get('/').set({ 'x-forwarded-for': '98.84.0.1', ...headers })).body;

describe('IP real del visitante detrás de Vercel (SPEC-004 CA-06)', () => {
  afterEach(() => { env.PROXY_SECRET = ''; env.SIGNUP_ALLOWED_EMAILS = []; });

  it('usa la IP que envía Vercel si el secreto coincide', async () => {
    env.PROXY_SECRET = secret;
    expect(await ipFor({ 'x-proxy-secret': secret, 'x-vercel-forwarded-for': '181.1.2.3' })).toEqual({ ip: '181.1.2.3', leaked: null });
    expect((await ipFor({ 'x-proxy-secret': secret, 'x-vercel-forwarded-for': '2800:e2::1' })).ip).toBe('2800:e2::1');
  });
  it.each([
    ['secreto falso', { 'x-proxy-secret': 'otro', 'x-vercel-forwarded-for': '9.9.9.9' }],
    ['sin secreto', { 'x-vercel-forwarded-for': '9.9.9.9' }],
    ['IP inválida', { 'x-proxy-secret': secret, 'x-vercel-forwarded-for': 'no-es-ip' }],
  ])('ignora la cabecera: %s', async (_name, headers) => {
    env.PROXY_SECRET = secret;
    expect((await ipFor(headers)).ip).toBe('98.84.0.1');
  });
  it('sin PROXY_SECRET configurado no confía en nadie', async () => {
    expect((await ipFor({ 'x-proxy-secret': '', 'x-vercel-forwarded-for': '9.9.9.9' })).ip).toBe('98.84.0.1');
  });
  it('informa si el registro está abierto', async () => {
    expect((await request(app).get('/api/auth/signup-status')).body).toEqual({ data: { open: true } });
    env.SIGNUP_ALLOWED_EMAILS = ['ana@example.com'];
    expect((await request(app).get('/api/auth/signup-status')).body).toEqual({ data: { open: false } });
  });
});
