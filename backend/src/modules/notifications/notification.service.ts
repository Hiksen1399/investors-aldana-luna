import type { NotificationType } from '@prisma/client';
import { prisma } from '../../shared/database/prisma.js';
import { HttpError } from '../../shared/errors/http-error.js';

/** Notificaciones dentro de la app (SPEC-003 RF-05 a RF-07). Cada usuario solo ve y modifica las suyas (RNF-03). */

export interface NotificationInput { type: NotificationType; title: string; message: string; link?: string | null }

/** Un aviso igual (mismo título y enlace) sin leer en las últimas 24 h no se repite. */
export const DEDUPE_WINDOW_MS = 24 * 60 * 60_000;

export interface NotificationStore {
  findRecentUnread(userId: string, title: string, link: string | null, since: Date): Promise<{ id: string } | null>;
  create(userId: string, input: NotificationInput): Promise<{ id: string }>;
  holdersOfAsset(assetId: string): Promise<string[]>;
}

export const prismaNotificationStore: NotificationStore = {
  findRecentUnread: (userId, title, link, since) => prisma.notification.findFirst({ where: { userId, title, link, readAt: null, createdAt: { gte: since } }, select: { id: true } }),
  create: (userId, input) => prisma.notification.create({ data: { userId, type: input.type, title: input.title.slice(0, 180), message: input.message.slice(0, 1000), link: input.link ?? null }, select: { id: true } }),
  async holdersOfAsset(assetId) {
    const members = await prisma.workspaceMember.findMany({
      where: { acceptedAt: { not: null }, workspace: { portfolios: { some: { archivedAt: null, accounts: { some: { transactions: { some: { assetId } } } } } } } },
      select: { userId: true },
    });
    return [...new Set(members.map((member) => member.userId))];
  },
};

export class NotificationService {
  constructor(private readonly store: NotificationStore = prismaNotificationStore) {}

  async notify(userId: string, input: NotificationInput, now = new Date()) {
    const duplicate = await this.store.findRecentUnread(userId, input.title, input.link ?? null, new Date(now.getTime() - DEDUPE_WINDOW_MS));
    if (duplicate) return null;
    return this.store.create(userId, input);
  }

  async notifyAssetHolders(assetId: string, input: NotificationInput) {
    const users = await this.store.holdersOfAsset(assetId);
    await Promise.all(users.map((userId) => this.notify(userId, input)));
    return users.length;
  }

  list(userId: string, onlyUnread = false) {
    return prisma.notification.findMany({ where: { userId, ...(onlyUnread ? { readAt: null } : {}) }, orderBy: { createdAt: 'desc' }, take: 100 });
  }

  async unreadCount(userId: string) {
    return { unread: await prisma.notification.count({ where: { userId, readAt: null } }) };
  }

  async markRead(userId: string, id: string) {
    const result = await prisma.notification.updateMany({ where: { id, userId, readAt: null }, data: { readAt: new Date() } });
    if (!result.count && !await prisma.notification.count({ where: { id, userId } })) throw new HttpError(404, 'No encontramos esa notificación.', 'NOTIFICATION_NOT_FOUND');
    return this.unreadCount(userId);
  }

  async markAllRead(userId: string) {
    await prisma.notification.updateMany({ where: { userId, readAt: null }, data: { readAt: new Date() } });
    return this.unreadCount(userId);
  }

  async remove(userId: string, id: string) {
    const result = await prisma.notification.deleteMany({ where: { id, userId } });
    if (!result.count) throw new HttpError(404, 'No encontramos esa notificación.', 'NOTIFICATION_NOT_FOUND');
    return this.unreadCount(userId);
  }
}

export const notificationService = new NotificationService();

/** Envío en segundo plano: un fallo al notificar nunca rompe la operación principal. */
export function notifySafely(task: () => Promise<unknown>) {
  task().catch((error) => console.error('[notifications] No se pudo crear la notificación', error instanceof Error ? error.message : error));
}
