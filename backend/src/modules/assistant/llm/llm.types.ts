/**
 * Tipos neutrales del proveedor de LLM (SPEC-002, RNF-08).
 * Reflejan la forma de contenido de Gemini, pero ningún otro archivo del módulo depende del SDK.
 */

export interface LlmFunctionCall {
  id?: string;
  name: string;
  args: Record<string, unknown>;
}

export interface LlmPart {
  text?: string;
  thought?: boolean;
  /** Firma opaca que Gemini 3 exige recibir de vuelta junto a su llamada a función. */
  thoughtSignature?: string;
  inlineData?: { mimeType: string; data: string };
  functionCall?: LlmFunctionCall;
  functionResponse?: { id?: string; name: string; response: Record<string, unknown> };
}

export interface LlmContent {
  role: 'user' | 'model';
  parts: LlmPart[];
  /** Modelo que generó este contenido (solo en turnos del modelo). */
  model?: string;
}

/** Declaración de tool en formato MCP: name, description, inputSchema (JSON Schema). */
export interface LlmToolDeclaration {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
}

export type LlmStreamEvent =
  | { type: 'text'; text: string }
  | { type: 'functionCall'; call: LlmFunctionCall }
  | { type: 'usage'; totalTokens: number }
  | { type: 'done'; content: LlmContent; model: string };

export interface LlmTurnRequest {
  systemInstruction: string;
  history: LlmContent[];
  tools: LlmToolDeclaration[];
  signal?: AbortSignal;
  /** Modelo fijado para el resto del turno (el que respondió en el primer paso). */
  model?: string;
}

export interface LlmProvider {
  readonly name: string;
  readonly model: string;
  isConfigured(): boolean;
  /** Ejecuta un turno del modelo en streaming. El último evento siempre es `done` con el contenido completo del modelo. */
  streamTurn(request: LlmTurnRequest): AsyncGenerator<LlmStreamEvent>;
}

export class LlmProviderError extends Error {
  constructor(message: string, public readonly code: 'NOT_CONFIGURED' | 'PROVIDER_ERROR' | 'ABORTED' | 'BLOCKED') {
    super(message);
    this.name = 'LlmProviderError';
  }
}
