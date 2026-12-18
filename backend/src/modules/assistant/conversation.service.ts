import { Prisma } from '@prisma/client';
import { env } from '../../shared/config/env.js';
import { prisma } from '../../shared/database/prisma.js';
import { HttpError } from '../../shared/errors/http-error.js';
import { SKIP_SIGNATURE } from './llm/gemini.provider.js';
import type { LlmContent } from './llm/llm.types.js';
import type { ProposalView } from './proposal.types.js';

/** Conversaciones del asistente (SPEC-002 RF-04) y reconstrucción del historial para Gemini. */

export interface ToolEvent { name: string; label: string; ok: boolean; proposalId?: string }

export function titleFrom(text: string, hasImages: boolean) {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (!clean) return hasImages ? 'Imagen analizada' : 'Nueva conversación';
  return clean.length > 60 ? `${clean.slice(0, 57).trimEnd()}…` : clean;
}

/** Une contenidos consecutivos del mismo rol (Gemini espera turnos alternados). */
export function mergeConsecutive(contents: LlmContent[]): LlmContent[] {
  const merged: LlmContent[] = [];
  for (const content of contents) {
    if (!content.parts.length) continue;
    const previous = merged.at(-1);
    if (previous && previous.role === content.role) {
      // Si se unen turnos de modelos distintos, las firmas del segundo ya no corresponden al modelo del contenido unido.
      const foreign = content.role === 'model' && previous.model !== content.model;
      previous.parts.push(...content.parts.map((part) => foreign ? { ...part, thoughtSignature: part.functionCall ? SKIP_SIGNATURE : undefined } : { ...part }));
    } else {
      merged.push({ role: content.role, ...(content.model ? { model: content.model } : {}), parts: content.parts.map((part) => ({ ...part })) });
    }
  }
  // El historial debe empezar con un turno del usuario.
  while (merged.length && merged[0]!.role !== 'user') merged.shift();
  return merged;
}

type MessageRow = { role: 'USER' | 'ASSISTANT' | 'EVENT'; content: string; imageCount: number; llmContents: Prisma.JsonValue | null };

export function historyFromMessages(messages: MessageRow[]): LlmContent[] {
  const contents: LlmContent[] = [];
  for (const message of messages) {
    if (message.role === 'USER') {
      const note = message.imageCount ? `\n[El usuario adjuntó ${message.imageCount} imagen(es) en este mensaje; ya se analizaron y no se almacenan.]` : '';
      contents.push({ role: 'user', parts: [{ text: `${message.content}${note}`.trim() || '(imagen)' }] });
    } else if (message.role === 'EVENT') {
      contents.push({ role: 'user', parts: [{ text: `[Evento de la aplicación, no escrito por el usuario] ${message.content}` }] });
    } else {
      const stored = Array.isArray(message.llmContents) ? message.llmContents as unknown as LlmContent[] : null;
      if (stored?.length) contents.push(...stored);
      else if (message.content) contents.push({ role: 'model', parts: [{ text: message.content }] });
    }
  }
  return dropDanglingCalls(mergeConsecutive(contents));
}

/** Quita llamadas a función sin respuesta (por ejemplo, si una generación se detuvo a mitad). */
function dropDanglingCalls(contents: LlmContent[]) {
  return contents.flatMap((content, index) => {
    if (content.role !== 'model') return [content];
    const next = contents[index + 1];
    const answered = new Set((next?.parts ?? []).flatMap((part) => part.functionResponse ? [part.functionResponse.name] : []));
    const parts = content.parts.filter((part) => !part.functionCall || answered.has(part.functionCall.name));
    return parts.length ? [{ ...content, parts }] : [];
  });
}

export const conversationService = {
  async list(userId: string) {
    return prisma.assistantConversation.findMany({ where: { userId }, orderBy: { lastActivityAt: 'desc' }, take: 100, select: { id: true, title: true, lastActivityAt: true, createdAt: true } });
  },

  async require(userId: string, id: string) {
    const conversation = await prisma.assistantConversation.findFirst({ where: { id, userId } });
    if (!conversation) throw new HttpError(404, 'No encontramos esa conversación.', 'CONVERSATION_NOT_FOUND');
    return conversation;
  },

  async get(userId: string, id: string) {
    const conversation = await this.require(userId, id);
    const [messages, proposals] = await Promise.all([
      prisma.assistantMessage.findMany({ where: { conversationId: id }, orderBy: { createdAt: 'asc' }, select: { id: true, role: true, content: true, skill: true, toolEvents: true, imageCount: true, createdAt: true } }),
      prisma.assistantProposal.findMany({ where: { conversationId: id }, orderBy: { createdAt: 'asc' } }),
    ]);
    return {
      ...conversation,
      messages,
      proposals: proposals.map((row): ProposalView => ({ id: row.id, conversationId: row.conversationId, kind: row.kind, status: row.status, payload: row.payload as never, result: row.result as never, createdAt: row.createdAt.toISOString(), resolvedAt: row.resolvedAt?.toISOString() ?? null })),
    };
  },

  async create(userId: string, title: string) {
    return prisma.assistantConversation.create({ data: { userId, title } });
  },

  async rename(userId: string, id: string, title: string) {
    await this.require(userId, id);
    return prisma.assistantConversation.update({ where: { id }, data: { title: title.trim().slice(0, 120) } });
  },

  async remove(userId: string, id: string) {
    await this.require(userId, id);
    await prisma.assistantConversation.delete({ where: { id } });
    await prisma.auditLog.create({ data: { actorUserId: userId, action: 'assistant.conversation.delete', entityType: 'assistant_conversation', entityId: id } });
  },

  async lastSkill(conversationId: string) {
    const message = await prisma.assistantMessage.findFirst({ where: { conversationId, role: 'ASSISTANT', skill: { not: null } }, orderBy: { createdAt: 'desc' }, select: { skill: true } });
    return message?.skill ?? null;
  },

  async history(conversationId: string): Promise<LlmContent[]> {
    const rows = await prisma.assistantMessage.findMany({ where: { conversationId }, orderBy: { createdAt: 'desc' }, take: env.ASSISTANT_HISTORY_MESSAGES, select: { role: true, content: true, imageCount: true, llmContents: true } });
    return historyFromMessages(rows.reverse());
  },

  async addUserMessage(conversationId: string, content: string, imageCount: number) {
    const [message] = await prisma.$transaction([
      prisma.assistantMessage.create({ data: { conversationId, role: 'USER', content, imageCount } }),
      prisma.assistantConversation.update({ where: { id: conversationId }, data: { lastActivityAt: new Date() } }),
    ]);
    return message;
  },

  async addAssistantMessage(conversationId: string, input: { content: string; skill: string; toolEvents: ToolEvent[]; llmContents: LlmContent[] }) {
    const [message] = await prisma.$transaction([
      prisma.assistantMessage.create({ data: { conversationId, role: 'ASSISTANT', content: input.content, skill: input.skill, toolEvents: input.toolEvents as unknown as Prisma.InputJsonValue, llmContents: input.llmContents as unknown as Prisma.InputJsonValue } }),
      prisma.assistantConversation.update({ where: { id: conversationId }, data: { lastActivityAt: new Date() } }),
    ]);
    return message;
  },
};
