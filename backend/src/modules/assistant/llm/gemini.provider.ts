import { GoogleGenAI, type Content, type Part } from '@google/genai';
import { env } from '../../../shared/config/env.js';
import { LlmProviderError, type LlmContent, type LlmPart, type LlmProvider, type LlmStreamEvent, type LlmTurnRequest } from './llm.types.js';

function toGeminiPart(part: LlmPart): Part {
  const result: Part = {};
  if (part.text !== undefined) result.text = part.text;
  if (part.thought) result.thought = part.thought;
  if (part.thoughtSignature) result.thoughtSignature = part.thoughtSignature;
  if (part.inlineData) result.inlineData = { mimeType: part.inlineData.mimeType, data: part.inlineData.data };
  if (part.functionCall) result.functionCall = { id: part.functionCall.id, name: part.functionCall.name, args: part.functionCall.args };
  if (part.functionResponse) result.functionResponse = { id: part.functionResponse.id, name: part.functionResponse.name, response: part.functionResponse.response };
  return result;
}

function fromGeminiPart(part: Part): LlmPart | null {
  const result: LlmPart = {};
  if (typeof part.text === 'string') result.text = part.text;
  if (part.thought) result.thought = true;
  if (part.thoughtSignature) result.thoughtSignature = part.thoughtSignature;
  if (part.functionCall?.name) result.functionCall = { id: part.functionCall.id, name: part.functionCall.name, args: (part.functionCall.args ?? {}) as Record<string, unknown> };
  return Object.keys(result).length ? result : null;
}

/** Une los fragmentos de texto consecutivos del stream para guardar un historial compacto. */
function compactParts(parts: LlmPart[]): LlmPart[] {
  const compacted: LlmPart[] = [];
  for (const part of parts) {
    const previous = compacted.at(-1);
    const plainText = part.text !== undefined && !part.thought && !part.functionCall && !part.thoughtSignature;
    if (plainText && previous && previous.text !== undefined && !previous.thought && !previous.functionCall && !previous.thoughtSignature) {
      previous.text += part.text;
    } else {
      compacted.push({ ...part });
    }
  }
  return compacted;
}

/** Valor documentado por Google para llamadas a función cuya firma no proviene del modelo actual. */
export const SKIP_SIGNATURE = 'skip_thought_signature_validator';

/**
 * Prepara el historial para un modelo concreto. Las firmas de pensamiento son propias del modelo que las generó:
 * si el contenido proviene de otro modelo, las llamadas a función se marcan con SKIP_SIGNATURE y el resto se omite.
 */
export function toGeminiContents(history: LlmContent[], targetModel: string, defaultModel: string): Content[] {
  return history.map((content) => {
    const sameModel = content.role !== 'model' || (content.model ?? defaultModel) === targetModel;
    return {
      role: content.role,
      parts: content.parts.map((part) => toGeminiPart(sameModel ? part : { ...part, thoughtSignature: part.functionCall ? SKIP_SIGNATURE : undefined })),
    };
  });
}

type GeminiStream = AsyncGenerator<import('@google/genai').GenerateContentResponse>;
export type GeminiClient = { models: { generateContentStream(params: Parameters<GoogleGenAI['models']['generateContentStream']>[0]): Promise<GeminiStream> } };

class SlowModelError extends Error {}

/** Espera como máximo `ms`; si se agota, cancela la petición con `onTimeout`. */
async function withTimeout<T>(work: Promise<T>, ms: number, onTimeout: () => void): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([work, new Promise<never>((_, reject) => {
      timer = setTimeout(() => { reject(new SlowModelError()); onTimeout(); }, ms);
    })]);
  } finally {
    clearTimeout(timer);
  }
}

/** Tiempo durante el que se evita un modelo lento o saturado. */
const SLOW_MODEL_COOLDOWN_MS = 5 * 60_000;
/** El último modelo disponible tiene más margen; también es el máximo entre fragmentos. Vercel corta a los 120 s. */
const PATIENT_TIMEOUT_MS = 45_000;

/** Adaptador de Gemini Developer API (Google AI Studio). SPEC-002 §3.1, D-09. */
export class GeminiLlmProvider implements LlmProvider {
  readonly name = 'gemini';
  private readonly slowUntil = new Map<string, number>();

  constructor(
    private readonly apiKey = env.GEMINI_API_KEY,
    readonly model = env.GEMINI_MODEL,
    private readonly fallbackModels: string[] = env.GEMINI_FALLBACK_MODEL.split(',').map((item) => item.trim()).filter(Boolean),
    private readonly retryDelaysMs = [1_000, 2_500],
    private readonly firstChunkTimeoutMs = env.GEMINI_FIRST_CHUNK_TIMEOUT_MS,
    private client?: GeminiClient,
    private readonly patientTimeoutMs = PATIENT_TIMEOUT_MS,
  ) {}

  isConfigured() { return Boolean(this.apiKey); }

  async *streamTurn(request: LlmTurnRequest): AsyncGenerator<LlmStreamEvent> {
    if (!this.isConfigured()) throw new LlmProviderError('El asistente no está configurado.', 'NOT_CONFIGURED');
    this.client ??= new GoogleGenAI({ apiKey: this.apiKey });
    const collected: LlmPart[] = [];
    let stream: GeminiStream | undefined;
    let next: IteratorResult<import('@google/genai').GenerateContentResponse> | undefined;
    let attemptAbort = new AbortController();
    // Se prefiere el modelo que ya respondió en este turno; los demás quedan como respaldo.
    const chain = [this.model, ...this.fallbackModels];
    const preferred = [...new Set(request.model ? [request.model, ...chain] : chain)];
    const isSlow = (model: string) => (this.slowUntil.get(model) ?? 0) > Date.now();
    const models = [...preferred.filter((model) => !isSlow(model)), ...preferred.filter(isSlow)];
    let modelIndex = 0;
    let usedModel = models[0]!;
    // Reintentos con espera progresiva ante saturación temporal (500, 503, 429); si persiste, pasa al modelo de respaldo.
    for (let attempt = 0; !next; attempt++) {
      usedModel = models[modelIndex]!;
      const isLast = modelIndex === models.length - 1;
      const abort = attemptAbort = new AbortController();
      const contents = toGeminiContents(request.history, usedModel, this.model);
      try {
        // El límite cubre la conexión y el primer fragmento: un modelo saturado puede aceptar la petición y no responder.
        const client = this.client;
        const open = async () => {
          const opened = await client.models.generateContentStream({
          model: usedModel,
          contents,
          config: {
            systemInstruction: request.systemInstruction,
            temperature: 0.3,
            abortSignal: request.signal ? AbortSignal.any([request.signal, abort.signal]) : abort.signal,
            ...(request.tools.length ? {
              tools: [{ functionDeclarations: request.tools.map((tool) => ({ name: tool.name, description: tool.description, parametersJsonSchema: tool.inputSchema })) }],
            } : {}),
          },
          });
          return { opened, first: await opened.next() };
        };
        const result = await withTimeout(open(), isLast ? this.patientTimeoutMs : this.firstChunkTimeoutMs, () => abort.abort());
        stream = result.opened;
        next = result.first;
      } catch (error) {
        if (error instanceof SlowModelError && !request.signal?.aborted) {
          this.slowUntil.set(usedModel, Date.now() + SLOW_MODEL_COOLDOWN_MS);
          if (isLast) throw this.slowError();
          console.warn(`[assistant] ${usedModel} no respondió a tiempo; se usa el modelo de respaldo ${models[modelIndex + 1]}.`);
          modelIndex++;
          attempt = -1;
          continue;
        }
        const status = (error as { status?: number })?.status ?? 0;
        const transient = [429, 500, 503].includes(status) && !request.signal?.aborted;
        if (transient && attempt < this.retryDelaysMs.length) {
          await new Promise((resolve) => setTimeout(resolve, this.retryDelaysMs[attempt]));
          continue;
        }
        if (transient && modelIndex < models.length - 1) {
          this.slowUntil.set(usedModel, Date.now() + SLOW_MODEL_COOLDOWN_MS);
          console.warn(`[assistant] ${usedModel} saturado (${status}); se usa el modelo de respaldo ${models[modelIndex + 1]}.`);
          modelIndex++;
          attempt = -1;
          continue;
        }
        throw this.translate(error, request.signal);
      }
    }
    try {
      const active = stream!;
      for (; !next.done; next = await withTimeout(active.next(), this.patientTimeoutMs, () => attemptAbort.abort())) {
        const chunk = next.value;
        const candidate = chunk.candidates?.[0];
        if (candidate?.finishReason && ['SAFETY', 'PROHIBITED_CONTENT', 'BLOCKLIST', 'SPII'].includes(String(candidate.finishReason))) {
          throw new LlmProviderError('Gemini bloqueó la respuesta por sus políticas de contenido.', 'BLOCKED');
        }
        for (const rawPart of candidate?.content?.parts ?? []) {
          const part = fromGeminiPart(rawPart);
          if (!part) continue;
          collected.push(part);
          if (part.functionCall) yield { type: 'functionCall', call: part.functionCall };
          else if (part.text && !part.thought) yield { type: 'text', text: part.text };
        }
        const totalTokens = chunk.usageMetadata?.totalTokenCount;
        if (totalTokens) yield { type: 'usage', totalTokens };
      }
    } catch (error) {
      if (error instanceof LlmProviderError) throw error;
      if (error instanceof SlowModelError && !request.signal?.aborted) throw this.slowError();
      throw this.translate(error, request.signal);
    }
    const content: LlmContent = { role: 'model', model: usedModel, parts: compactParts(collected) };
    yield { type: 'done', content, model: usedModel };
  }

  private slowError() {
    return new LlmProviderError('Gemini está tardando demasiado en este momento. Intenta de nuevo en unos minutos.', 'PROVIDER_ERROR');
  }

  private translate(error: unknown, signal?: AbortSignal) {
    if (signal?.aborted) return new LlmProviderError('Generación detenida por el usuario.', 'ABORTED');
    const status = (error as { status?: number })?.status;
    console.error(`[assistant] Gemini respondió con error${status ? ` ${status}` : ''}:`, String((error as Error)?.message ?? error).slice(0, 300));
    const message = status === 429
      ? 'Gemini alcanzó su límite de uso en este momento. Intenta de nuevo en unos minutos.'
      : status === 503 || status === 500
        ? 'Gemini está con alta demanda en este momento. Intenta de nuevo en unos segundos.'
      : status === 404
        ? `El modelo configurado (${this.model}) no está disponible para esta API key. Revisa GEMINI_MODEL.`
        : status === 400 || status === 403
        ? 'Gemini rechazó la solicitud. Revisa que la API key y el modelo configurados sean válidos.'
        : 'No pudimos comunicarnos con Gemini en este momento.';
    return new LlmProviderError(message, 'PROVIDER_ERROR');
  }
}
