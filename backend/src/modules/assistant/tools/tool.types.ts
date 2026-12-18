import type { ProposalView } from '../proposal.types.js';

/** Contexto de ejecución de una tool. El userId SIEMPRE sale del JWT, nunca de los argumentos del LLM (RF-07). */
export interface ToolContext {
  userId: string;
  conversationId: string;
  timeZone: string;
  now: Date;
}

export interface ToolResult {
  /** Lo que se devuelve al modelo como `functionResponse`. */
  data: Record<string, unknown>;
  /** Propuesta creada por una tool de escritura, para mostrar su tarjeta en el chat. */
  proposal?: ProposalView;
}

/** Tool en formato MCP (name, description, inputSchema) + handler. D-03. */
export interface AssistantTool {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  /** Texto visible en la UI mientras corre (RF-14). */
  label: string;
  handler(args: Record<string, unknown>, context: ToolContext): Promise<ToolResult>;
}

/** Error esperado de una tool: su mensaje se devuelve al modelo para que corrija o pregunte. */
export class ToolInputError extends Error {
  constructor(message: string, public readonly details?: Record<string, unknown>) {
    super(message);
    this.name = 'ToolInputError';
  }
}
