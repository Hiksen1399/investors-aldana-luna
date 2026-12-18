import { prisma } from '../../shared/database/prisma.js';
import { HttpError } from '../../shared/errors/http-error.js';
import { notificationService, notifySafely } from '../notifications/notification.service.js';

/**
 * Retención de conversaciones elegida por el usuario (SPEC-002 D-05, RF-04b).
 * Borra solo conversaciones (y en cascada sus mensajes y propuestas). Nunca toca transacciones ni auditoría.
 */

export const RETENTION_OPTIONS = [30, 90, 365, null] as const;
export type RetentionDays = typeof RETENTION_OPTIONS[number];
export const DEFAULT_RETENTION_DAYS = 90;

export function isRetentionOption(value: unknown): value is RetentionDays {
  return RETENTION_OPTIONS.includes(value as RetentionDays);
}

export function cutoffFor(days: number, now = new Date()) {
  return new Date(now.getTime() - days * 86_400_000);
}

export const retentionService = {
  async get(userId: string) {
    const profile = await prisma.userProfile.findUnique({ where: { userId }, select: { assistantRetentionDays: true } });
    return { retentionDays: profile ? profile.assistantRetentionDays : DEFAULT_RETENTION_DAYS, options: RETENTION_OPTIONS };
  },

  async set(userId: string, retentionDays: unknown) {
    if (!isRetentionOption(retentionDays)) throw new HttpError(422, 'Elige 30, 90 o 365 días, o "nunca".', 'INVALID_RETENTION');
    await prisma.userProfile.update({ where: { userId }, data: { assistantRetentionDays: retentionDays } });
    await prisma.auditLog.create({ data: { actorUserId: userId, action: 'assistant.retention.update', entityType: 'user_profile', entityId: userId, metadata: { retentionDays } } });
    return this.get(userId);
  },

  /** Cuántas conversaciones se borrarían en la próxima ejecución con ese plazo (CA-20). */
  async preview(userId: string, retentionDays: unknown) {
    if (!isRetentionOption(retentionDays)) throw new HttpError(422, 'Plazo de retención inválido.', 'INVALID_RETENTION');
    if (retentionDays === null) return { toDelete: 0 };
    const toDelete = await prisma.assistantConversation.count({ where: { userId, lastActivityAt: { lt: cutoffFor(retentionDays) } } });
    return { toDelete };
  },

  /** Ejecución diaria: borra las conversaciones vencidas según el plazo de cada usuario (CA-19). */
  async purge(now = new Date()) {
    const rows = await prisma.$queryRaw<Array<{ user_id: string }>>`
      DELETE FROM assistant_conversations c
      USING user_profiles p
      WHERE p.user_id = c.user_id
        AND p.assistant_retention_days IS NOT NULL
        AND c.last_activity_at < ${now}::timestamptz - make_interval(days => p.assistant_retention_days)
      RETURNING c.user_id`;
    const deleted = rows.length;
    if (deleted) await prisma.auditLog.create({ data: { action: 'assistant.retention.purge', entityType: 'assistant_conversation', metadata: { deleted } } });
    // SPEC-003 RF-07 (c): aviso a cada usuario afectado.
    const perUser = new Map<string, number>();
    for (const row of rows) perUser.set(row.user_id, (perUser.get(row.user_id) ?? 0) + 1);
    for (const [userId, count] of perUser) {
      notifySafely(() => notificationService.notify(userId, { type: 'INFO', title: 'Conversaciones del asistente eliminadas', message: `Se borraron ${count} conversación(es) sin actividad según tu plazo de retención. Tus operaciones no se tocan.`, link: '/app/configuracion?seccion=asistente' }));
    }
    return deleted;
  },
};
