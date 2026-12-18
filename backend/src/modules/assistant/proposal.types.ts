/** Estructuras de las propuestas del asistente (SPEC-002 §3.2, RF-09 a RF-11). */

export type OperationKind = 'COMPRA' | 'VENTA' | 'DIVIDENDO' | 'INTERES' | 'COMISION' | 'IMPUESTO' | 'DEPOSITO' | 'RETIRO';

export const OPERATION_KINDS: OperationKind[] = ['COMPRA', 'VENTA', 'DIVIDENDO', 'INTERES', 'COMISION', 'IMPUESTO', 'DEPOSITO', 'RETIRO'];

export const KIND_TO_TRANSACTION: Record<OperationKind, { type: 'TRADE' | 'DIVIDEND' | 'INTEREST' | 'FEE' | 'TAX' | 'DEPOSIT' | 'WITHDRAWAL'; side?: 'BUY' | 'SELL' }> = {
  COMPRA: { type: 'TRADE', side: 'BUY' },
  VENTA: { type: 'TRADE', side: 'SELL' },
  DIVIDENDO: { type: 'DIVIDEND' },
  INTERES: { type: 'INTEREST' },
  COMISION: { type: 'FEE' },
  IMPUESTO: { type: 'TAX' },
  DEPOSITO: { type: 'DEPOSIT' },
  RETIRO: { type: 'WITHDRAWAL' },
};

export interface ProposedAsset {
  ticker: string;
  nombre: string;
  tipoActivo: 'STOCK' | 'ETF' | 'FUND' | 'BOND' | 'CRYPTO' | 'FOREX' | 'COMMODITY' | 'CASH' | 'OTHER';
  bolsa: string | null;
  moneda: string;
  simboloProveedor: string | null;
  homologado: boolean;
}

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

/** Fotografía legible de una transacción existente (antes y después en la tarjeta). */
export interface TransactionSnapshot {
  id: string;
  tipo: string;
  fecha: string;
  ticker: string | null;
  activo: string | null;
  cantidad: string | null;
  precio: string | null;
  montoBruto: string;
  comision: string;
  impuestos: string;
  moneda: string;
  notas: string | null;
  cuenta: string;
  broker: string;
  actualizadaEn: string;
}

export type ProposalPayload =
  | { kind: 'CREATE'; operaciones: ProposedOperation[] }
  | { kind: 'UPDATE'; operacionId: string; antes: TransactionSnapshot; despues: TransactionSnapshot; cambios: Record<string, string | null>; motivo: string | null; avisos: string[] }
  | { kind: 'DELETE'; operacionId: string; antes: TransactionSnapshot; motivo: string | null; avisos: string[] }
  | { kind: 'REPLACE'; operacionId: string; antes: TransactionSnapshot; nueva: ProposedOperation; motivo: string | null; avisos: string[] };

export interface ProposalResultItem {
  index: number;
  ok: boolean;
  transaccionId?: string;
  error?: string;
}

export interface ProposalView {
  id: string;
  conversationId: string;
  kind: 'CREATE' | 'UPDATE' | 'DELETE' | 'REPLACE';
  status: 'PENDING' | 'CONFIRMED' | 'DISCARDED' | 'FAILED';
  payload: ProposalPayload;
  result: { items?: ProposalResultItem[]; message?: string } | null;
  createdAt: string;
  resolvedAt: string | null;
}
