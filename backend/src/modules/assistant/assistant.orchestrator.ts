import { z } from 'zod';
import { env } from '../../shared/config/env.js';
import { prisma } from '../../shared/database/prisma.js';
import { HttpError } from '../../shared/errors/http-error.js';
import { accountService } from '../broker-accounts/account.service.js';
import { buildSystemInstruction, type PromptContext } from './assistant.prompts.js';
import { conversationService, titleFrom, type ToolEvent } from './conversation.service.js';
import { GeminiLlmProvider } from './llm/gemini.provider.js';
import { LlmProviderError, type LlmContent, type LlmFunctionCall, type LlmPart, type LlmProvider } from './llm/llm.types.js';
import type { ProposalView } from './proposal.types.js';
import { selectSkill } from './skills/skill-router.js';
import { DISCLAIMER, SKILLS, skillById, type SkillId } from './skills/skills.js';
import { toolRegistry, type ToolRegistry } from './tools/tool-registry.js';
import { usageService } from './usage.service.js';

/** Orquestador del asistente (SPEC-002 §3, RF-02 a RF-06, RF-14, RF-15). */

export const ALLOWED_IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/webp'];
export const MAX_IMAGES = 4;
export const MAX_IMAGE_BYTES = 5 * 1024 * 1024;

export const chatInputSchema = z.object({
  conversationId: z.string().uuid().optional(),
  text: z.string().max(4_000).default(''),
  images: z.array(z.object({ mimeType: z.string(), data: z.string().min(1) })).max(MAX_IMAGES).default([]),
}).superRefine((value, context) => {
  if (!value.text.trim() && !value.images.length) context.addIssue({ code: 'custom', path: ['text'], message: 'Escribe un mensaje o adjunta una imagen.' });
  value.images.forEach((image, index) => {
    if (!ALLOWED_IMAGE_TYPES.includes(image.mimeType)) context.addIssue({ code: 'custom', path: ['images', index, 'mimeType'], message: 'Solo se admiten imágenes PNG, JPG o WebP.' });
    const bytes = Math.floor(image.data.length * 3 / 4);
    if (bytes > MAX_IMAGE_BYTES) context.addIssue({ code: 'custom', path: ['images', index, 'data'], message: 'Cada imagen debe pesar como máximo 5 MB.' });
  });
});
export type ChatInput = z.infer<typeof chatInputSchema>;

export type ChatEvent =
  | { event: 'conversation'; data: { id: string; title: string; isNew: boolean } }
  | { event: 'skill'; data: { skill: SkillId; code: string; label: string } }
  | { event: 'tool'; data: { name: string; label: string; status: 'start' | 'end'; ok?: boolean } }
  | { event: 'delta'; data: { text: string } }
  | { event: 'proposal'; data: ProposalView }
  | { event: 'error'; data: { message: string; code: string } }
  | { event: 'done'; data: { messageId: string; skill: SkillId; stopped: boolean } };

export interface PreparedChat {
  userId: string;
  input: ChatInput;
  conversation: { id: string; title: string; isNew: boolean };
  prompt: PromptContext;
}

export interface OrchestratorDeps {
  llm: LlmProvider;
  tools: Pick<ToolRegistry, 'declarationsFor' | 'execute' | 'label'>;
  conversations: Pick<typeof conversationService, 'require' | 'create' | 'lastSkill' | 'history' | 'addUserMessage' | 'addAssistantMessage'>;
  usage: Pick<typeof usageService, 'assertAvailable' | 'record'>;
  loadPrompt(userId: string): Promise<PromptContext>;
  audit(userId: string, action: string, entityId: string, metadata: Record<string, unknown>): Promise<void>;
  maxIterations: number;
}

async function defaultLoadPrompt(userId: string): Promise<PromptContext> {
  const [profile, accounts] = await Promise.all([
    prisma.userProfile.findUnique({ where: { userId }, select: { fullName: true, timezone: true, baseCurrencyCode: true } }),
    accountService.list(userId),
  ]);
  return {
    userName: profile?.fullName ?? 'el usuario',
    timeZone: profile?.timezone ?? 'America/Bogota',
    baseCurrency: profile?.baseCurrencyCode ?? 'USD',
    now: new Date(),
    accounts: accounts.map((account) => ({ id: account.id, name: account.name, broker: account.broker.name, currency: account.currencyCode, portfolio: account.portfolio.name })),
  };
}

const defaultDeps: OrchestratorDeps = {
  llm: new GeminiLlmProvider(),
  tools: toolRegistry,
  conversations: conversationService,
  usage: usageService,
  loadPrompt: defaultLoadPrompt,
  audit: async (userId, action, entityId, metadata) => { await prisma.auditLog.create({ data: { actorUserId: userId, action, entityType: 'assistant_conversation', entityId, metadata: metadata as never } }); },
  maxIterations: env.ASSISTANT_MAX_TOOL_ITERATIONS,
};

export class AssistantOrchestrator {
  constructor(private readonly deps: OrchestratorDeps = defaultDeps) {}

  get configured() { return this.deps.llm.isConfigured(); }
  get model() { return this.deps.llm.model; }

  /** Validaciones previas al streaming: errores HTTP normales (RF-16, RNF-05). */
  async prepare(userId: string, raw: unknown): Promise<PreparedChat> {
    if (!this.deps.llm.isConfigured()) throw new HttpError(503, 'Asistente no configurado: falta GEMINI_API_KEY en el backend.', 'ASSISTANT_NOT_CONFIGURED');
    const input = chatInputSchema.parse(raw);
    const prompt = await this.deps.loadPrompt(userId);
    await this.deps.usage.assertAvailable(userId, prompt.timeZone, input.images.length);
    if (input.conversationId) {
      const existing = await this.deps.conversations.require(userId, input.conversationId);
      return { userId, input, prompt, conversation: { id: existing.id, title: existing.title, isNew: false } };
    }
    const created = await this.deps.conversations.create(userId, titleFrom(input.text, input.images.length > 0));
    return { userId, input, prompt, conversation: { id: created.id, title: created.title, isNew: true } };
  }

  async run(prepared: PreparedChat, emit: (event: ChatEvent) => void, signal: AbortSignal) {
    const { userId, input, prompt, conversation } = prepared;
    emit({ event: 'conversation', data: conversation });

    const previousSkill = skillById(conversation.isNew ? null : await this.deps.conversations.lastSkill(conversation.id))?.id ?? null;
    let skill = SKILLS[selectSkill({ text: input.text, hasImages: input.images.length > 0, previousSkill })];
    emit({ event: 'skill', data: { skill: skill.id, code: skill.code, label: skill.label } });

    const history = conversation.isNew ? [] : await this.deps.conversations.history(conversation.id);
    await this.deps.conversations.addUserMessage(conversation.id, input.text.trim(), input.images.length);

    const userParts: LlmPart[] = [
      ...input.images.map((image) => ({ inlineData: { mimeType: image.mimeType, data: image.data } })),
      { text: input.text.trim() || 'Analiza la imagen adjunta.' },
    ];
    const conversationContents: LlmContent[] = [...history, { role: 'user', parts: userParts }];
    const turnContents: LlmContent[] = [];
    const toolEvents: ToolEvent[] = [];
    const visibleText: string[] = [];
    let currentText = '';
    let totalTokens = 0;
    let stopped = false;
    let failure: { message: string; code: string } | null = null;
    const toolContext = { userId, conversationId: conversation.id, timeZone: prompt.timeZone, now: prompt.now };
    let turnModel: string | undefined;

    try {
      for (let iteration = 0; iteration < this.deps.maxIterations; iteration++) {
        const calls: LlmFunctionCall[] = [];
        let modelContent: LlmContent | null = null;
        let callTokens = 0;
        currentText = '';
        // Si ya hubo texto en un paso anterior, se separa visualmente del nuevo.
        let needsSeparator = visibleText.length > 0;
        for await (const chunk of this.deps.llm.streamTurn({ systemInstruction: buildSystemInstruction(skill, prompt), history: conversationContents, tools: this.deps.tools.declarationsFor(skill), signal, model: turnModel })) {
          if (chunk.type === 'text') {
            currentText += chunk.text;
            emit({ event: 'delta', data: { text: needsSeparator ? `\n\n${chunk.text}` : chunk.text } });
            needsSeparator = false;
          } else if (chunk.type === 'functionCall') calls.push(chunk.call);
          // Gemini informa el total acumulado de la llamada; se toma el mayor visto.
          else if (chunk.type === 'usage') callTokens = Math.max(callTokens, chunk.totalTokens);
          else if (chunk.type === 'done') { modelContent = chunk.content; turnModel = chunk.model; }
        }
        totalTokens += callTokens;
        if (currentText.trim()) visibleText.push(currentText.trim());
        if (!modelContent) break;
        conversationContents.push(modelContent);
        turnContents.push(modelContent);
        if (!calls.length) break;

        const responses: LlmPart[] = [];
        for (const call of calls) {
          if (signal.aborted) throw new LlmProviderError('Generación detenida por el usuario.', 'ABORTED');
          const label = this.deps.tools.label(call.name);
          emit({ event: 'tool', data: { name: call.name, label, status: 'start' } });
          let result: { ok: boolean; data: Record<string, unknown>; proposal?: ProposalView };
          if (call.name === 'cambiar_skill' && skill.tools.includes('cambiar_skill')) {
            const next = skillById(String(call.args['skill'] ?? ''));
            if (next) {
              skill = next;
              emit({ event: 'skill', data: { skill: skill.id, code: skill.code, label: skill.label } });
              result = { ok: true, data: { ok: true, skillActiva: skill.id, nota: 'Continúa respondiendo con las reglas de la nueva skill.' } };
            } else {
              result = { ok: false, data: { error: 'Skill desconocida.' } };
            }
          } else {
            result = await this.deps.tools.execute(skill.id, call.name, call.args, toolContext);
          }
          if (result.proposal) emit({ event: 'proposal', data: result.proposal });
          toolEvents.push({ name: call.name, label, ok: result.ok, ...(result.proposal ? { proposalId: result.proposal.id } : {}) });
          emit({ event: 'tool', data: { name: call.name, label, status: 'end', ok: result.ok } });
          responses.push({ functionResponse: { id: call.id, name: call.name, response: result.data } });
        }
        const responseContent: LlmContent = { role: 'user', parts: responses };
        conversationContents.push(responseContent);
        turnContents.push(responseContent);

        if (iteration === this.deps.maxIterations - 1) {
          const note = 'Llegué al máximo de pasos para este mensaje. ¿Quieres que continúe?';
          visibleText.push(note);
          emit({ event: 'delta', data: { text: `\n\n${note}` } });
          turnContents.push({ role: 'model', parts: [{ text: note }] });
        }
      }
    } catch (error) {
      if (error instanceof LlmProviderError && error.code === 'ABORTED' || signal.aborted) {
        stopped = true;
        if (currentText.trim() && !visibleText.includes(currentText.trim())) visibleText.push(currentText.trim());
      } else {
        failure = error instanceof LlmProviderError
          ? { message: error.message, code: error.code }
          : { message: 'Ocurrió un error inesperado en el asistente.', code: 'ASSISTANT_ERROR' };
        if (!(error instanceof LlmProviderError)) console.error('[assistant] error en el orquestador', error instanceof Error ? error.message : error);
      }
    }

    // Un turno detenido o fallido no debe dejar llamadas a función sin respuesta en el historial.
    while (turnContents.length && turnContents.at(-1)!.role === 'model' && turnContents.at(-1)!.parts.some((part) => part.functionCall)) turnContents.pop();
    if (stopped && currentText.trim()) turnContents.push({ role: 'model', parts: [{ text: `${currentText.trim()} …(respuesta detenida)` }] });

    // RF-17: toda respuesta de S3 termina con el aviso, aunque el modelo lo omita.
    if (skill.id === 'recomendaciones' && !failure && visibleText.length && !visibleText.join(' ').includes(DISCLAIMER)) {
      const note = `*${DISCLAIMER}*`;
      visibleText.push(note);
      emit({ event: 'delta', data: { text: `\n\n${note}` } });
      const last = turnContents.at(-1);
      if (last?.role === 'model') last.parts.push({ text: `\n\n${note}` });
    }

    let content = visibleText.join('\n\n');
    if (stopped) content = `${content}${content ? '\n\n' : ''}_(Respuesta detenida)_`;
    if (failure) content = `${content}${content ? '\n\n' : ''}⚠️ ${failure.message}`;
    const message = await this.deps.conversations.addAssistantMessage(conversation.id, { content, skill: skill.id, toolEvents, llmContents: failure ? turnContents.filter((item) => item.role === 'model' && !item.parts.some((part) => part.functionCall)) : turnContents });

    await this.deps.usage.record(userId, prompt.timeZone, { messages: 1, images: input.images.length, tokens: totalTokens });
    await this.deps.audit(userId, 'assistant.message', conversation.id, { skill: skill.id, tools: toolEvents.map((item) => item.name), images: input.images.length, tokens: totalTokens, stopped, failed: Boolean(failure) });
    if (input.images.length) await this.deps.audit(userId, 'assistant.image.analyzed', conversation.id, { images: input.images.length, stored: false });

    if (failure) emit({ event: 'error', data: failure });
    emit({ event: 'done', data: { messageId: message.id, skill: skill.id, stopped } });
  }
}

export const assistantOrchestrator = new AssistantOrchestrator();
