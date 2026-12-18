import { describe, expect, it, vi } from 'vitest';
import { describeUserAgent } from '../../auth/user-agent.js';
import { DEDUPE_WINDOW_MS, NotificationService } from '../notification.service.js';

describe('Sesiones: user-agent legible (SPEC-003 RF-04)', () => {
  it.each([
    ['Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/158.0.0.0 Safari/537.36', 'Computador · Windows', 'Chrome'],
    ['Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/158.0.0.0 Safari/537.36 Edg/158.0.0.0', 'Computador · Windows', 'Edge'],
    ['Mozilla/5.0 (iPhone; CPU iPhone OS 19_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/19.0 Mobile/15E148 Safari/604.1', 'Móvil · iOS', 'Safari'],
    ['Mozilla/5.0 (Linux; Android 16; Pixel 10) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/158.0.0.0 Mobile Safari/537.36', 'Móvil · Android', 'Chrome'],
    ['node', 'Cliente de API', 'Cliente de API'],
  ])('%s', (ua, device, browser) => {
    expect(describeUserAgent(ua)).toMatchObject({ device, browser });
  });
  it('sin user-agent', () => expect(describeUserAgent(null).device).toBe('Dispositivo desconocido'));
});

describe('Notificaciones (SPEC-003 RF-07, RNF-04)', () => {
  const input = { type: 'WARNING' as const, title: 'SAP no tiene precio de mercado', message: 'm', link: '/app/dashboard' };

  it('no repite un aviso igual sin leer dentro de 24 h', async () => {
    const store = { findRecentUnread: vi.fn().mockResolvedValueOnce(null).mockResolvedValueOnce({ id: 'n1' }), create: vi.fn().mockResolvedValue({ id: 'n1' }), holdersOfAsset: vi.fn() };
    const service = new NotificationService(store);
    const now = new Date('2026-12-18T12:00:00Z');
    expect(await service.notify('u1', input, now)).toEqual({ id: 'n1' });
    expect(await service.notify('u1', input, now)).toBeNull();
    expect(store.create).toHaveBeenCalledTimes(1);
    expect(store.findRecentUnread).toHaveBeenCalledWith('u1', input.title, input.link, new Date(now.getTime() - DEDUPE_WINDOW_MS));
  });

  it('avisa a cada usuario que tiene el activo', async () => {
    const store = { findRecentUnread: vi.fn().mockResolvedValue(null), create: vi.fn().mockResolvedValue({ id: 'x' }), holdersOfAsset: vi.fn().mockResolvedValue(['u1', 'u2']) };
    expect(await new NotificationService(store).notifyAssetHolders('asset-1', input)).toBe(2);
    expect(store.create.mock.calls.map((call) => call[0])).toEqual(['u1', 'u2']);
  });
});
