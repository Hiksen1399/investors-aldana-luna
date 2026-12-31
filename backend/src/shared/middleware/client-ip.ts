import { createHash, timingSafeEqual } from 'node:crypto';
import { isIP } from 'node:net';
import type { RequestHandler } from 'express';
import { env } from '../config/env.js';

const digest = (value: string) => createHash('sha256').update(value).digest();

/**
 * SPEC-004 CA-06 · Railway reemplaza X-Forwarded-For por la IP de quien se conecta, que es la de Vercel.
 * Vercel envía la IP real en `x-vercel-forwarded-for`; solo se acepta junto al secreto que añade Vercel,
 * porque cualquiera puede llamar directamente a Railway con esa cabecera.
 */
export const clientIp: RequestHandler = (req, _res, next) => {
  const secret = req.get('x-proxy-secret');
  delete req.headers['x-proxy-secret'];
  if (env.PROXY_SECRET && secret && timingSafeEqual(digest(secret), digest(env.PROXY_SECRET))) {
    const ip = req.get('x-vercel-forwarded-for')?.split(',')[0]?.trim() ?? '';
    if (isIP(ip)) Object.defineProperty(req, 'ip', { value: ip, configurable: true });
  }
  next();
};
