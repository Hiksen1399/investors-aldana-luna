/** Modelos del asistente de IA (SPEC-002). Reflejan las respuestas de /api/assistant. */

export type SkillId = 'consultas' | 'registro' | 'recomendaciones';
export type OperationKind = 'COMPRA' | 'VENTA' | 'DIVIDENDO' | 'INTERES' | 'COMISION' | 'IMPUESTO' | 'DEPOSITO' | 'RETIRO';

export interface AssistantStatus {
  configured: boolean;
  provider: string;
  model: string;
  limits: { messages: number; images: number; tokens: number };
  usage: { messages: number; images: number; tokens: number };
  images: { maxPerMessage: number; maxBytes: number; types: string[] };
  skills: Array<{ id: SkillId; code: string; label: string }>;
  disclaimer: string;
}

export interface ConversationSummary { id: string; title: string; lastActivityAt: string; createdAt: string }

export interface ToolEvent { name: string; label: string; ok: boolean; proposalId?: string }

export interface StoredMessage {
  id: string;
  role: 'USER' | 'ASSISTANT' | 'EVENT';
  content: string;
  skill: SkillId | null;
  toolEvents: ToolEvent[] | null;
  imageCount: number;
  createdAt: string;
}

export interface ProposedAsset { ticker: string; nombre: string; tipoActivo: string; bolsa: string | null; moneda: string; simboloProveedor: string | null; homologado: boolean }

export interface ProposedOperation {
  tipo: OperationKind;
  cuentaId: string;
  cuenta: { nombre: string; broker: string; moneda: string };
  fecha: string;
  cantidad: string | null;
  precio: string | null;
  montoBruto: string;
  comision: string;
  impuestos: string;
  moneda: string;
  notas: string | null;
  activo: ProposedAsset | null;
  avisos: string[];
  duplicado: { transaccionId: string; fecha: string } | null;
  incluir: boolean;
}

export interface TransactionSnapshot {
  id: string; tipo: string; fecha: string; ticker: string | null; activo: string | null; cantidad: string | null; precio: string | null;
  montoBruto: string; comision: string; impuestos: string; moneda: string; notas: string | null; cuenta: string; broker: string; actualizadaEn: string;
}

export type ProposalPayload =
  | { kind: 'CREATE'; operaciones: ProposedOperation[] }
  | { kind: 'UPDATE'; operacionId: string; antes: TransactionSnapshot; despues: TransactionSnapshot; cambios: Record<string, string | null>; motivo: string | null; avisos: string[] }
  | { kind: 'DELETE'; operacionId: string; antes: TransactionSnapshot; motivo: string | null; avisos: string[] }
  | { kind: 'REPLACE'; operacionId: string; antes: TransactionSnapshot; nueva: ProposedOperation; motivo: string | null; avisos: string[] };

export interface Proposal {
  id: string;
  conversationId: string;
  kind: 'CREATE' | 'UPDATE' | 'DELETE' | 'REPLACE';
  status: 'PENDING' | 'CONFIRMED' | 'DISCARDED' | 'FAILED';
  payload: ProposalPayload;
  result: { items?: Array<{ index: number; ok: boolean; transaccionId?: string; error?: string }>; message?: string } | null;
  createdAt: string;
  resolvedAt: string | null;
}

export interface ConversationDetail extends ConversationSummary { messages: StoredMessage[]; proposals: Proposal[] }

export interface ProposalEdit {
  index: number;
  incluir?: boolean;
  cambios?: Partial<Record<'fecha' | 'cantidad' | 'precio' | 'montoBruto' | 'comision' | 'impuestos', string>>;
}

export interface ProposalResolution { proposal: Proposal; event: { id: string; content: string; createdAt: string } }

export interface ChatImage { mimeType: string; data: string; previewUrl: string; name: string; size: number }

export type StreamEvent =
  | { event: 'conversation'; data: { id: string; title: string; isNew: boolean } }
  | { event: 'skill'; data: { skill: SkillId; code: string; label: string } }
  | { event: 'tool'; data: { name: string; label: string; status: 'start' | 'end'; ok?: boolean } }
  | { event: 'delta'; data: { text: string } }
  | { event: 'proposal'; data: Proposal }
  | { event: 'error'; data: { message: string; code: string } }
  | { event: 'done'; data: { messageId: string; skill: SkillId; stopped: boolean } };

/** Mensaje tal como lo pinta la UI (guardado o en streaming). */
export interface ChatMessage {
  id: string;
  role: 'USER' | 'ASSISTANT' | 'EVENT';
  content: string;
  skill: SkillId | null;
  skillLabel?: string;
  tools: Array<ToolEvent & { running?: boolean }>;
  proposalIds: string[];
  imageCount: number;
  previews?: string[];
  streaming?: boolean;
  error?: string;
  createdAt: string;
}

export const SKILL_LABELS: Record<SkillId, { code: string; label: string; icon: string }> = {
  consultas: { code: 'S1', label: 'Consultas de inversión', icon: 'bi bi-search' },
  registro: { code: 'S2', label: 'Registro de operaciones', icon: 'bi bi-journal-plus' },
  recomendaciones: { code: 'S3', label: 'Recomendaciones', icon: 'bi bi-lightbulb' },
};
