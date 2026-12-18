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

/** Adaptador de Gemini Developer API (Google AI Studio). SPEC-002 §3.1, D-09. */
export class GeminiLlmProvider implements LlmProvider {
  readonly name = 'gemini';
  private client?: GoogleGenAI;

  constructor(
    private readonly apiKey = env.GEMINI_API_KEY,
    readonly model = env.GEMINI_MODEL,
    private readonly fallbackModels: string[] = env.GEMINI_FALLBACK_MODEL.split(',').map((item) => item.trim()).filter(Boolean),
    private readonly retryDelaysMs = [1_000, 2_500],
  ) {}

  isConfigured() { return Boolean(this.apiKey); }

  async *streamTurn(request: LlmTurnRequest): AsyncGenerator<LlmStreamEvent> {
    if (!this.isConfigured()) throw new LlmProviderError('El asistente no está configurado.', 'NOT_CONFIGURED');
    this.client ??= new GoogleGenAI({ apiKey: this.apiKey });
    const collected: LlmPart[] = [];
    let stream: AsyncGenerator<import('@google/genai').GenerateContentResponse> | undefined;
    // Se prefiere el modelo que ya respondió en este turno; los demás quedan como respaldo.
    const chain = [this.model, ...this.fallbackModels];
    const models = [...new Set(request.model ? [request.model, ...chain] : chain)];
    let modelIndex = 0;
    let usedModel = models[0]!;
    // Reintentos con espera progresiva ante saturación temporal (500, 503, 429); si persiste, pasa al modelo de respaldo.
    for (let attempt = 0; !stream; attempt++) {
      usedModel = models[modelIndex]!;
      const contents = toGeminiContents(request.history, usedModel, this.model);
      try {
        stream = await this.client.models.generateContentStream({
          model: usedModel,
          contents,
          config: {
            systemInstruction: request.systemInstruction,
            temperature: 0.3,
            abortSignal: request.signal,
            ...(request.tools.length ? {
              tools: [{ functionDeclarations: request.tools.map((tool) => ({ name: tool.name, description: tool.description, parametersJsonSchema: tool.inputSchema })) }],
            } : {}),
          },
        });
      } catch (error) {
        const status = (error as { status?: number })?.status ?? 0;
        const transient = [429, 500, 503].includes(status) && !request.signal?.aborted;
        if (transient && attempt < this.retryDelaysMs.length) {
          await new Promise((resolve) => setTimeout(resolve, this.retryDelaysMs[attempt]));
          continue;
        }
        if (transient && modelIndex < models.length - 1) {
          console.warn(`[assistant] ${usedModel} saturado (${status}); se usa el modelo de respaldo ${models[modelIndex + 1]}.`);
          modelIndex++;
          attempt = -1;
          continue;
        }
        throw this.translate(error, request.signal);
      }
    }
    try {
      for await (const chunk of stream) {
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
      throw this.translate(error, request.signal);
    }
    const content: LlmContent = { role: 'model', model: usedModel, parts: compactParts(collected) };
    yield { type: 'done', content, model: usedModel };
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
