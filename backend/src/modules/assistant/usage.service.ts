import { env } from '../../shared/config/env.js';
import { prisma } from '../../shared/database/prisma.js';
import { HttpError } from '../../shared/errors/http-error.js';
import { localDate } from './date.utils.js';

/** Límites diarios por usuario (SPEC-002 RNF-05, D-06). El día se cuenta en la zona horaria del usuario. */

const dayOf = (timeZone: string, now = new Date()) => new Date(`${localDate(now, timeZone)}T00:00:00Z`);

export const usageService = {
  limits() {
    return { messages: env.ASSISTANT_DAILY_MESSAGES, images: env.ASSISTANT_DAILY_IMAGES, tokens: env.ASSISTANT_DAILY_TOKENS };
  },

  async today(userId: string, timeZone: string) {
    const row = await prisma.assistantUsage.findUnique({ where: { userId_day: { userId, day: dayOf(timeZone) } } });
    return { messages: row?.messages ?? 0, images: row?.images ?? 0, tokens: row?.tokens ?? 0 };
  },

  async assertAvailable(userId: string, timeZone: string, images: number) {
    const usage = await this.today(userId, timeZone);
    const limits = this.limits();
    if (usage.messages >= limits.messages || usage.tokens >= limits.tokens) {
      throw new HttpError(429, 'Alcanzaste el límite diario del asistente; se renueva mañana.', 'ASSISTANT_DAILY_LIMIT');
    }
    if (images && usage.images + images > limits.images) {
      throw new HttpError(429, `Alcanzaste el límite diario de imágenes (${limits.images}); se renueva mañana. Puedes seguir escribiendo.`, 'ASSISTANT_IMAGE_LIMIT');
    }
  },

  async record(userId: string, timeZone: string, delta: { messages: number; images: number; tokens: number }) {
    const day = dayOf(timeZone);
    await prisma.assistantUsage.upsert({
      where: { userId_day: { userId, day } },
      create: { userId, day, ...delta },
      update: { messages: { increment: delta.messages }, images: { increment: delta.images }, tokens: { increment: delta.tokens } },
    });
  },
};
