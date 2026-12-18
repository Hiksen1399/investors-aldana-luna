import { Prisma } from '@prisma/client';
import { Decimal } from 'decimal.js';
import { z } from 'zod';
import { requireAccountAccess } from '../../shared/authz/membership.js';
import { prisma } from '../../shared/database/prisma.js';
import { HttpError } from '../../shared/errors/http-error.js';
import { transactionService } from '../transactions/transaction.service.js';
import { localDate, toZonedIso } from './date.utils.js';
import { KIND_TO_TRANSACTION, OPERATION_KINDS, type OperationKind, type ProposalPayload, type ProposalResultItem, type ProposalView, type ProposedAsset, type ProposedOperation, type TransactionSnapshot } from './proposal.types.js';
import { assetLookupService, type AssetCandidate } from './tools/asset-lookup.service.js';
import { ToolInputError } from './tools/tool.types.js';

/**
 * Propuestas del asistente (SPEC-002 §3.2): el LLM solo crea propuestas;
 * se ejecutan con los services existentes únicamente cuando el usuario confirma en la UI (RNF-02).
 */

const amount = z.union([z.string(), z.number()]).transform((value) => String(value).replace(',', '.').trim()).refine((value) => value === '' || Number.isFinite(Number(value)), 'Número inválido');
const optionalAmount = amount.optional().nullable();

export const proposedOperationInput = z.object({
  tipo: z.enum(OPERATION_KINDS as [OperationKind, ...OperationKind[]]),
  cuentaId: z.string().uuid(),
  fecha: z.string().min(8),
  cantidad: optionalAmount,
  precio: optionalAmount,
  montoBruto: optionalAmount,
  comision: optionalAmount,
  impuestos: optionalAmount,
  moneda: z.string().trim().length(3).optional(),
  notas: z.string().trim().max(500).optional().nullable(),
  activo: z.object({
    ticker: z.string().trim().min(1).max(30),
    nombre: z.string().trim().max(180).optional(),
    bolsa: z.string().trim().max(80).optional().nullable(),
    moneda: z.string().trim().length(3).optional(),
    simboloProveedor: z.string().trim().max(100).optional().nullable(),
    sinHomologar: z.boolean().optional(),
  }).optional().nullable(),
});
type ProposedOperationInput = z.infer<typeof proposedOperationInput>;

const changesInput = z.object({
  fecha: z.string().optional(),
  cantidad: optionalAmount,
  precio: optionalAmount,
  montoBruto: optionalAmount,
  comision: optionalAmount,
  impuestos: optionalAmount,
  notas: z.string().trim().max(500).optional().nullable(),
});

export const confirmInput = z.object({
  items: z.array(z.object({
    index: z.number().int().min(0),
    incluir: z.boolean().optional(),
    cambios: z.object({
      fecha: z.string().optional(),
      cantidad: optionalAmount,
      precio: optionalAmount,
      montoBruto: optionalAmount,
      comision: optionalAmount,
      impuestos: optionalAmount,
      notas: z.string().trim().max(500).optional().nullable(),
    }).optional(),
  })).max(50).optional(),
}).default({});

type TransactionRecord = Awaited<ReturnType<typeof transactionService.get>>;

const positive = (value: string | null | undefined) => value != null && value !== '' && Number(value) > 0;
const nonNegative = (value: string | null | undefined) => value != null && value !== '' && Number(value) >= 0;
/** Fecha DD/MM/AAAA en la zona del usuario, para los mensajes del chat. */
const displayDate = (iso: string, timeZone: string) => localDate(new Date(iso), timeZone).split('-').reverse().join('/');
const clean = (value: string | null | undefined, fallback = '0') => value == null || value === '' ? fallback : new Decimal(value).toString();

export function snapshotOf(item: TransactionRecord): TransactionSnapshot {
  return {
    id: item.id,
    tipo: item.type === 'TRADE' ? (item.side === 'SELL' ? 'VENTA' : 'COMPRA') : item.type,
    fecha: item.tradeAt.toISOString(),
    ticker: item.asset?.ticker ?? null,
    activo: item.asset?.name ?? null,
    cantidad: item.quantity?.toString() ?? null,
    precio: item.unitPrice?.toString() ?? null,
    montoBruto: item.grossAmount.toString(),
    comision: item.fees.toString(),
    impuestos: item.taxes.toString(),
    moneda: item.currencyCode,
    notas: item.notes,
    cuenta: item.account.name,
    broker: item.account.broker.name,
    actualizadaEn: item.updatedAt.toISOString(),
  };
}

export interface ProposalStore {
  create(input: { conversationId: string; userId: string; kind: ProposalPayload['kind']; payload: ProposalPayload }): Promise<ProposalView>;
  get(userId: string, id: string): Promise<ProposalView | null>;
  resolve(id: string, status: 'CONFIRMED' | 'DISCARDED' | 'FAILED', result: ProposalView['result'], payload?: ProposalPayload): Promise<ProposalView>;
  addEvent(conversationId: string, content: string): Promise<{ id: string; content: string; createdAt: string }>;
  findDuplicate(input: { accountId: string; type: string; side?: string; ticker?: string; quantity?: string | null; unitPrice?: string | null; grossAmount: string; tradeAt: string }): Promise<{ id: string; tradeAt: Date } | null>;
  laterSales(accountId: string, assetId: string, after: Date): Promise<Array<{ id: string; tradeAt: Date; quantity: string | null }>>;
  audit(userId: string, action: string, entityId: string, metadata?: Record<string, unknown>): Promise<void>;
}

const toView = (row: { id: string; conversationId: string; kind: string; status: string; payload: Prisma.JsonValue; result: Prisma.JsonValue | null; createdAt: Date; resolvedAt: Date | null }): ProposalView => ({
  id: row.id, conversationId: row.conversationId, kind: row.kind as ProposalView['kind'], status: row.status as ProposalView['status'],
  payload: row.payload as unknown as ProposalPayload, result: (row.result ?? null) as ProposalView['result'],
  createdAt: row.createdAt.toISOString(), resolvedAt: row.resolvedAt?.toISOString() ?? null,
});

export const prismaProposalStore: ProposalStore = {
  async create(input) {
    return toView(await prisma.assistantProposal.create({ data: { conversationId: input.conversationId, userId: input.userId, kind: input.kind, payload: input.payload as unknown as Prisma.InputJsonValue } }));
  },
  async get(userId, id) {
    const row = await prisma.assistantProposal.findFirst({ where: { id, userId } });
    return row ? toView(row) : null;
  },
  async resolve(id, status, result, payload) {
    return toView(await prisma.assistantProposal.update({ where: { id }, data: { status, result: (result ?? Prisma.JsonNull) as Prisma.InputJsonValue, resolvedAt: new Date(), ...(payload ? { payload: payload as unknown as Prisma.InputJsonValue } : {}) } }));
  },
  async addEvent(conversationId, content) {
    const [message] = await prisma.$transaction([
      prisma.assistantMessage.create({ data: { conversationId, role: 'EVENT', content } }),
      prisma.assistantConversation.update({ where: { id: conversationId }, data: { lastActivityAt: new Date() } }),
    ]);
    return { id: message.id, content: message.content, createdAt: message.createdAt.toISOString() };
  },
  async findDuplicate(input) {
    const at = new Date(input.tradeAt);
    const from = new Date(at.getTime() - 18 * 3_600_000);
    const to = new Date(at.getTime() + 18 * 3_600_000);
    const row = await prisma.transaction.findFirst({
      where: {
        accountId: input.accountId, type: input.type as never, ...(input.side ? { side: input.side as never } : {}),
        tradeAt: { gte: from, lte: to },
        ...(input.ticker ? { asset: { ticker: input.ticker } } : {}),
        ...(input.quantity ? { quantity: new Prisma.Decimal(input.quantity) } : {}),
        ...(input.unitPrice ? { unitPrice: new Prisma.Decimal(input.unitPrice) } : { grossAmount: new Prisma.Decimal(input.grossAmount) }),
      },
      select: { id: true, tradeAt: true },
    });
    return row;
  },
  async laterSales(accountId, assetId, after) {
    const rows = await prisma.transaction.findMany({ where: { accountId, assetId, type: 'TRADE', side: 'SELL', status: 'CONFIRMED', tradeAt: { gte: after } }, orderBy: { tradeAt: 'asc' }, select: { id: true, tradeAt: true, quantity: true } });
    return rows.map((row) => ({ id: row.id, tradeAt: row.tradeAt, quantity: row.quantity?.toString() ?? null }));
  },
  async audit(userId, action, entityId, metadata) {
    await prisma.auditLog.create({ data: { actorUserId: userId, action, entityType: 'assistant_proposal', entityId, metadata: (metadata ?? undefined) as Prisma.InputJsonValue | undefined } });
  },
};

export interface ProposalDeps {
  store: ProposalStore;
  transactions: Pick<typeof transactionService, 'get' | 'create' | 'update' | 'remove'>;
  accountAccess: (userId: string, accountId: string, write: boolean) => Promise<{ id: string; name: string; currencyCode: string; broker: { name: string } }>;
  assets: { verify(ticker: string, providerSymbol?: string): Promise<AssetCandidate | null> };
}

const defaultDeps: ProposalDeps = {
  store: prismaProposalStore,
  transactions: transactionService,
  accountAccess: requireAccountAccess,
  assets: assetLookupService,
};

export class ProposalService {
  constructor(private readonly deps: ProposalDeps = defaultDeps) {}

  // ───────────── Creación de propuestas (las llaman las tools del LLM) ─────────────

  async proposeCreate(context: { userId: string; conversationId: string; timeZone: string; now: Date }, raw: unknown): Promise<ProposalView> {
    const input = z.object({ operaciones: z.array(proposedOperationInput).min(1).max(20) }).parse(raw);
    const operaciones: ProposedOperation[] = [];
    for (const [index, item] of input.operaciones.entries()) {
      operaciones.push(await this.buildOperation(context, item, `Operación ${index + 1}`));
    }
    const proposal = await this.deps.store.create({ conversationId: context.conversationId, userId: context.userId, kind: 'CREATE', payload: { kind: 'CREATE', operaciones } });
    await this.deps.store.audit(context.userId, 'assistant.proposal.create', proposal.id, { kind: 'CREATE', operations: operaciones.length });
    return proposal;
  }

  async proposeUpdate(context: { userId: string; conversationId: string; timeZone: string }, raw: unknown): Promise<ProposalView> {
    const input = z.object({ operacionId: z.string().uuid(), cambios: changesInput, motivo: z.string().max(300).optional() }).parse(raw);
    const current = await this.loadWritable(context.userId, input.operacionId);
    const before = snapshotOf(current);
    const changes = this.normalizeChanges(input.cambios, context.timeZone, current.type === 'TRADE');
    if (!Object.keys(changes).length) throw new ToolInputError('No indicaste ningún cambio válido (fecha, cantidad, precio, montoBruto, comision, impuestos o notas).');
    if (current.type === 'TRADE' && (changes['quantity'] || changes['unitPrice']) && !changes['grossAmount']) {
      changes['grossAmount'] = new Decimal(changes['quantity'] ?? before.cantidad ?? 0).mul(changes['unitPrice'] ?? before.precio ?? 0).toString();
    }
    const after: TransactionSnapshot = {
      ...before,
      fecha: changes['tradeAt'] ?? before.fecha,
      cantidad: changes['quantity'] ?? before.cantidad,
      precio: changes['unitPrice'] ?? before.precio,
      montoBruto: changes['grossAmount'] ?? before.montoBruto,
      comision: changes['fees'] ?? before.comision,
      impuestos: changes['taxes'] ?? before.impuestos,
      notas: 'notes' in changes ? changes['notes'] ?? null : before.notas,
    };
    const avisos = await this.fifoWarnings(current, 'UPDATE');
    const payload: ProposalPayload = { kind: 'UPDATE', operacionId: current.id, antes: before, despues: after, cambios: changes, motivo: input.motivo ?? null, avisos };
    const proposal = await this.deps.store.create({ conversationId: context.conversationId, userId: context.userId, kind: 'UPDATE', payload });
    await this.deps.store.audit(context.userId, 'assistant.proposal.create', proposal.id, { kind: 'UPDATE', transactionId: current.id });
    return proposal;
  }

  async proposeDelete(context: { userId: string; conversationId: string }, raw: unknown): Promise<ProposalView> {
    const input = z.object({ operacionId: z.string().uuid(), motivo: z.string().max(300).optional() }).parse(raw);
    const current = await this.loadWritable(context.userId, input.operacionId);
    const avisos = await this.fifoWarnings(current, 'DELETE');
    const payload: ProposalPayload = { kind: 'DELETE', operacionId: current.id, antes: snapshotOf(current), motivo: input.motivo ?? null, avisos };
    const proposal = await this.deps.store.create({ conversationId: context.conversationId, userId: context.userId, kind: 'DELETE', payload });
    await this.deps.store.audit(context.userId, 'assistant.proposal.create', proposal.id, { kind: 'DELETE', transactionId: current.id });
    return proposal;
  }

  async proposeReplace(context: { userId: string; conversationId: string; timeZone: string; now: Date }, raw: unknown): Promise<ProposalView> {
    const input = z.object({ operacionId: z.string().uuid(), nueva: proposedOperationInput, motivo: z.string().max(300).optional() }).parse(raw);
    const current = await this.loadWritable(context.userId, input.operacionId);
    const nueva = await this.buildOperation(context, input.nueva, 'Nueva operación', current.id);
    const avisos = await this.fifoWarnings(current, 'DELETE');
    const payload: ProposalPayload = { kind: 'REPLACE', operacionId: current.id, antes: snapshotOf(current), nueva, motivo: input.motivo ?? null, avisos };
    const proposal = await this.deps.store.create({ conversationId: context.conversationId, userId: context.userId, kind: 'REPLACE', payload });
    await this.deps.store.audit(context.userId, 'assistant.proposal.create', proposal.id, { kind: 'REPLACE', transactionId: current.id });
    return proposal;
  }

  // ───────────── Confirmación y descarte (solo desde la UI) ─────────────

  async confirm(userId: string, proposalId: string, raw: unknown, timeZone = 'America/Bogota') {
    const input = confirmInput.parse(raw ?? {});
    const proposal = await this.requirePending(userId, proposalId);
    let payload = proposal.payload;
    let status: 'CONFIRMED' | 'FAILED' = 'CONFIRMED';
    let result: NonNullable<ProposalView['result']>;
    let event: string;

    if (payload.kind === 'CREATE') {
      payload = { ...payload, operaciones: this.applyEdits(payload.operaciones, input.items ?? [], timeZone) };
      const items: ProposalResultItem[] = [];
      for (const [index, operation] of payload.operaciones.entries()) {
        if (!operation.incluir) continue;
        try {
          const created = await this.deps.transactions.create(userId, this.toTransactionInput(operation, `ai:${proposalId}:${index}`));
          items.push({ index, ok: true, transaccionId: created.id });
        } catch (error) {
          items.push({ index, ok: false, error: this.errorMessage(error) });
        }
      }
      const ok = items.filter((item) => item.ok).length;
      const failed = items.length - ok;
      if (!items.length) throw new HttpError(422, 'Selecciona al menos una operación para registrar.', 'NOTHING_SELECTED');
      status = ok ? 'CONFIRMED' : 'FAILED';
      event = ok
        ? `✅ Confirmaste la propuesta: ${ok} ${ok === 1 ? 'operación registrada' : 'operaciones registradas'}${failed ? ` y ${failed} con error` : ''}.`
        : `⚠️ No se pudo registrar ninguna operación: ${items.map((item) => item.error).join(' · ')}`;
      result = { items, message: event };
    } else if (payload.kind === 'UPDATE') {
      const update = payload;
      try {
        await this.ensureUnchanged(userId, update.operacionId, update.antes.actualizadaEn);
        await this.deps.transactions.update(userId, update.operacionId, this.toUpdateInput(update.cambios));
        event = `✅ Confirmaste la modificación de la operación de ${update.antes.ticker ?? update.antes.tipo} del ${displayDate(update.antes.fecha, timeZone)}.`;
        result = { items: [{ index: 0, ok: true, transaccionId: update.operacionId }], message: event };
      } catch (error) {
        status = 'FAILED';
        event = `⚠️ No se aplicó la modificación: ${await this.explain(userId, error, update.antes)}`;
        result = { items: [{ index: 0, ok: false, error: event }], message: event };
      }
    } else if (payload.kind === 'DELETE') {
      const removal = payload;
      try {
        await this.ensureUnchanged(userId, removal.operacionId, removal.antes.actualizadaEn);
        await this.deps.transactions.remove(userId, removal.operacionId);
        event = `✅ Confirmaste la eliminación de la operación de ${removal.antes.ticker ?? removal.antes.tipo} del ${displayDate(removal.antes.fecha, timeZone)}.`;
        result = { items: [{ index: 0, ok: true, transaccionId: removal.operacionId }], message: event };
      } catch (error) {
        status = 'FAILED';
        event = `⚠️ No se eliminó la operación: ${await this.explain(userId, error, removal.antes)}`;
        result = { items: [{ index: 0, ok: false, error: event }], message: event };
      }
    } else {
      const replace = { ...payload, nueva: this.applyEdits([payload.nueva], input.items ?? [], timeZone)[0]! };
      payload = replace;
      let createdId: string | undefined;
      try {
        await this.ensureUnchanged(userId, replace.operacionId, replace.antes.actualizadaEn);
        const created = await this.deps.transactions.create(userId, this.toTransactionInput(replace.nueva, `ai:${proposalId}:0`));
        createdId = created.id;
        await this.deps.transactions.remove(userId, replace.operacionId);
        event = `✅ Confirmaste el reemplazo: se eliminó la operación anterior y se registró la nueva en ${replace.nueva.cuenta.nombre}.`;
        result = { items: [{ index: 0, ok: true, transaccionId: created.id }], message: event };
      } catch (error) {
        // Ambas acciones o ninguna (RF-11): si la nueva ya se creó, se revierte.
        if (createdId) await this.deps.transactions.remove(userId, createdId).catch(() => undefined);
        status = 'FAILED';
        event = `⚠️ No se aplicó el reemplazo (no se cambió nada): ${await this.explain(userId, error, replace.antes)}`;
        result = { items: [{ index: 0, ok: false, error: event }], message: event };
      }
    }

    const resolved = await this.deps.store.resolve(proposal.id, status, result, payload);
    const eventMessage = await this.deps.store.addEvent(proposal.conversationId, event);
    await this.deps.store.audit(userId, 'assistant.proposal.confirm', proposal.id, { kind: proposal.kind, status });
    return { proposal: resolved, event: eventMessage };
  }

  async discard(userId: string, proposalId: string) {
    const proposal = await this.requirePending(userId, proposalId);
    const resolved = await this.deps.store.resolve(proposal.id, 'DISCARDED', { message: 'Propuesta descartada por el usuario.' });
    const eventMessage = await this.deps.store.addEvent(proposal.conversationId, '🗑️ Descartaste la propuesta; no se registró ningún cambio.');
    await this.deps.store.audit(userId, 'assistant.proposal.discard', proposal.id, { kind: proposal.kind });
    return { proposal: resolved, event: eventMessage };
  }

  // ───────────── Internos ─────────────

  private async requirePending(userId: string, proposalId: string) {
    const proposal = await this.deps.store.get(userId, proposalId);
    if (!proposal) throw new HttpError(404, 'No encontramos esa propuesta.', 'PROPOSAL_NOT_FOUND');
    if (proposal.status !== 'PENDING') throw new HttpError(409, 'Esta propuesta ya fue resuelta.', 'PROPOSAL_ALREADY_RESOLVED');
    return proposal;
  }

  private async loadWritable(userId: string, transactionId: string) {
    let current: TransactionRecord;
    try {
      current = await this.deps.transactions.get(userId, transactionId);
    } catch (error) {
      if (error instanceof HttpError && error.statusCode === 404) throw new ToolInputError('No encontrada o sin acceso.');
      throw error;
    }
    try {
      await this.deps.accountAccess(userId, current.accountId, true);
    } catch {
      throw new ToolInputError('No tienes permiso para modificar operaciones de esa cuenta.');
    }
    return current;
  }

  private async ensureUnchanged(userId: string, transactionId: string, snapshotAt: string) {
    const current = await this.deps.transactions.get(userId, transactionId);
    if (current.updatedAt.toISOString() !== snapshotAt) {
      throw new HttpError(409, 'La operación cambió desde que se hizo la propuesta. Pide al asistente una propuesta nueva.', 'PROPOSAL_STALE');
    }
  }

  private async fifoWarnings(current: TransactionRecord, action: 'UPDATE' | 'DELETE') {
    if (current.type !== 'TRADE' || current.side !== 'BUY' || !current.assetId) return [];
    const sales = await this.deps.store.laterSales(current.accountId, current.assetId, current.tradeAt);
    if (!sales.length) return [];
    const list = sales.slice(0, 3).map((sale) => `venta de ${sale.quantity ?? '?'} del ${sale.tradeAt.toISOString().slice(0, 10)}`).join(', ');
    return [action === 'DELETE'
      ? `Hay ventas posteriores de este activo en la cuenta (${list}). Si quedaran sin acciones, el recálculo FIFO rechazará el cambio y no se modificará nada.`
      : `Hay ventas posteriores (${list}); al cambiar la cantidad o la fecha se recalcula el FIFO y la ganancia realizada.`];
  }

  private async explain(_userId: string, error: unknown, before: TransactionSnapshot) {
    if (error instanceof HttpError && error.code === 'INSUFFICIENT_POSITION') {
      return `el recálculo FIFO lo impide: hay ventas posteriores de ${before.ticker ?? 'este activo'} en ${before.cuenta} que quedarían sin acciones disponibles. Elimina o ajusta primero esas ventas.`;
    }
    return this.errorMessage(error);
  }

  private errorMessage(error: unknown) {
    if (error instanceof HttpError) return error.message;
    if (error instanceof z.ZodError) return 'Los datos de la operación no son válidos.';
    return error instanceof Error ? error.message : 'Error inesperado.';
  }

  private normalizeChanges(changes: z.infer<typeof changesInput>, timeZone: string, isTrade: boolean) {
    const result: Record<string, string | null> = {};
    if (changes.fecha) {
      const iso = toZonedIso(changes.fecha, timeZone);
      if (!iso) throw new ToolInputError('La fecha no es válida. Usa YYYY-MM-DD.');
      result['tradeAt'] = iso;
    }
    if (changes.cantidad != null && changes.cantidad !== '') {
      if (!positive(changes.cantidad)) throw new ToolInputError('La cantidad debe ser mayor que cero.');
      if (!isTrade) throw new ToolInputError('Solo las compras y ventas tienen cantidad.');
      result['quantity'] = clean(changes.cantidad);
    }
    if (changes.precio != null && changes.precio !== '') {
      if (!nonNegative(changes.precio)) throw new ToolInputError('El precio no es válido.');
      if (!isTrade) throw new ToolInputError('Solo las compras y ventas tienen precio unitario.');
      result['unitPrice'] = clean(changes.precio);
    }
    if (changes.montoBruto != null && changes.montoBruto !== '') {
      if (!positive(changes.montoBruto)) throw new ToolInputError('El monto debe ser mayor que cero.');
      result['grossAmount'] = clean(changes.montoBruto);
    }
    if (changes.comision != null && changes.comision !== '') result['fees'] = clean(changes.comision);
    if (changes.impuestos != null && changes.impuestos !== '') result['taxes'] = clean(changes.impuestos);
    if (changes.notas !== undefined) result['notes'] = changes.notas;
    return result;
  }

  private toUpdateInput(changes: Record<string, string | null>) {
    return {
      ...(changes['tradeAt'] ? { tradeAt: changes['tradeAt'] } : {}),
      ...(changes['quantity'] ? { quantity: changes['quantity'] } : {}),
      ...(changes['unitPrice'] ? { unitPrice: changes['unitPrice'] } : {}),
      ...(changes['grossAmount'] ? { grossAmount: changes['grossAmount'] } : {}),
      ...(changes['fees'] ? { fees: changes['fees'] } : {}),
      ...(changes['taxes'] ? { taxes: changes['taxes'] } : {}),
      ...('notes' in changes ? { notes: changes['notes'] } : {}),
    };
  }

  private async buildOperation(context: { userId: string; timeZone: string; now: Date }, item: ProposedOperationInput, label: string, excludeTransactionId?: string): Promise<ProposedOperation> {
    const mapping = KIND_TO_TRANSACTION[item.tipo];
    const isTrade = mapping.type === 'TRADE';
    let account: Awaited<ReturnType<ProposalDeps['accountAccess']>>;
    try {
      account = await this.deps.accountAccess(context.userId, item.cuentaId, true);
    } catch {
      throw new ToolInputError(`${label}: la cuenta indicada no existe o no tienes permiso de escritura. Usa listar_cuentas y pregunta al usuario.`);
    }
    const fecha = toZonedIso(item.fecha, context.timeZone);
    if (!fecha) throw new ToolInputError(`${label}: la fecha "${item.fecha}" no es válida. Usa YYYY-MM-DD.`);
    const avisos: string[] = [];
    if (new Date(fecha).getTime() > context.now.getTime() + 36 * 3_600_000) avisos.push('La fecha está en el futuro.');
    else if (context.now.getTime() - new Date(fecha).getTime() > 30 * 86_400_000) avisos.push('La fecha es de hace más de 30 días: verifica el día y el mes.');

    if (isTrade) {
      if (!positive(item.cantidad)) throw new ToolInputError(`${label}: falta la cantidad (mayor que cero). Pregúntala al usuario.`);
      if (!nonNegative(item.precio)) throw new ToolInputError(`${label}: falta el precio unitario. Pregúntalo al usuario.`);
      if (!item.activo) throw new ToolInputError(`${label}: una compra o venta necesita el activo. Usa buscar_activo.`);
    } else if (!positive(item.montoBruto)) {
      throw new ToolInputError(`${label}: falta el monto bruto (mayor que cero). Pregúntalo al usuario.`);
    }

    let activo: ProposedAsset | null = null;
    if (item.activo) {
      if (item.activo.sinHomologar) {
        activo = { ticker: item.activo.ticker.toUpperCase(), nombre: item.activo.nombre || item.activo.ticker.toUpperCase(), tipoActivo: 'STOCK', bolsa: item.activo.bolsa ?? null, moneda: (item.activo.moneda ?? item.moneda ?? account.currencyCode).toUpperCase(), simboloProveedor: null, homologado: false };
        avisos.push('Activo sin homologar en Twelve Data: quedará sin precio de mercado (UNSUPPORTED) hasta que se corrija su símbolo.');
      } else {
        let verified: AssetCandidate | null;
        try {
          verified = await this.deps.assets.verify(item.activo.ticker, item.activo.simboloProveedor ?? (item.activo.bolsa ? `${item.activo.ticker}:${item.activo.bolsa}` : undefined));
        } catch {
          verified = null;
          avisos.push('No fue posible validar el activo en Twelve Data en este momento; revisa ticker y bolsa.');
          activo = { ticker: item.activo.ticker.toUpperCase(), nombre: item.activo.nombre || item.activo.ticker.toUpperCase(), tipoActivo: 'STOCK', bolsa: item.activo.bolsa ?? null, moneda: (item.activo.moneda ?? item.moneda ?? account.currencyCode).toUpperCase(), simboloProveedor: item.activo.simboloProveedor ?? null, homologado: false };
        }
        if (verified) {
          activo = { ticker: verified.ticker, nombre: verified.nombre, tipoActivo: verified.tipoActivo, bolsa: verified.bolsa, moneda: verified.moneda, simboloProveedor: verified.simboloProveedor, homologado: true };
        } else if (!activo) {
          throw new ToolInputError(`${label}: Twelve Data no confirma el activo "${item.activo.ticker}"${item.activo.simboloProveedor ? ` (${item.activo.simboloProveedor})` : ''}. Usa buscar_activo y elige un candidato; solo con confirmación explícita del usuario usa sinHomologar: true.`);
        }
      }
    }

    const moneda = (item.moneda ?? activo?.moneda ?? account.currencyCode).toUpperCase();
    const cantidad = isTrade ? clean(item.cantidad) : null;
    const precio = isTrade ? clean(item.precio) : null;
    const montoBruto = isTrade ? (positive(item.montoBruto) ? clean(item.montoBruto) : new Decimal(cantidad!).mul(precio!).toString()) : clean(item.montoBruto);
    const operation: ProposedOperation = {
      tipo: item.tipo, cuentaId: account.id, cuenta: { nombre: account.name, broker: account.broker.name, moneda: account.currencyCode },
      fecha, cantidad, precio, montoBruto, comision: clean(item.comision), impuestos: clean(item.impuestos), moneda, notas: item.notas ?? null,
      activo, avisos, duplicado: null, incluir: true,
    };
    if (activo && moneda !== activo.moneda) avisos.push(`La moneda de la operación (${moneda}) es distinta de la del activo (${activo.moneda}).`);
    const duplicate = await this.deps.store.findDuplicate({ accountId: account.id, type: mapping.type, side: mapping.side, ticker: activo?.ticker, quantity: cantidad, unitPrice: precio, grossAmount: montoBruto, tradeAt: fecha });
    if (duplicate && duplicate.id !== excludeTransactionId) {
      operation.duplicado = { transaccionId: duplicate.id, fecha: duplicate.tradeAt.toISOString() };
      operation.incluir = false;
      avisos.push('Posible duplicado: ya existe una operación igual en esa fecha y cuenta. Quedó desmarcada.');
    }
    return operation;
  }

  private applyEdits(operations: ProposedOperation[], edits: NonNullable<z.infer<typeof confirmInput>['items']>, timeZone: string): ProposedOperation[] {
    return operations.map((operation, index) => {
      const edit = edits.find((item) => item.index === index);
      if (!edit) return operation;
      const next: ProposedOperation = { ...operation, incluir: edit.incluir ?? operation.incluir };
      const changes = edit.cambios;
      if (changes) {
        const isTrade = KIND_TO_TRANSACTION[operation.tipo].type === 'TRADE';
        if (changes.fecha) {
          const iso = toZonedIso(changes.fecha, timeZone);
          if (!iso) throw new HttpError(422, `Operación ${index + 1}: la fecha no es válida.`, 'INVALID_EDIT');
          next.fecha = iso;
        }
        if (isTrade && changes.cantidad != null && changes.cantidad !== '') {
          if (!positive(changes.cantidad)) throw new HttpError(422, `Operación ${index + 1}: la cantidad debe ser mayor que cero.`, 'INVALID_EDIT');
          next.cantidad = clean(changes.cantidad);
        }
        if (isTrade && changes.precio != null && changes.precio !== '') {
          if (!nonNegative(changes.precio)) throw new HttpError(422, `Operación ${index + 1}: el precio no es válido.`, 'INVALID_EDIT');
          next.precio = clean(changes.precio);
        }
        if (changes.comision != null && changes.comision !== '') next.comision = clean(changes.comision);
        if (changes.impuestos != null && changes.impuestos !== '') next.impuestos = clean(changes.impuestos);
        if (changes.notas !== undefined) next.notas = changes.notas ?? null;
        if (isTrade) next.montoBruto = new Decimal(next.cantidad!).mul(next.precio!).toString();
        else if (changes.montoBruto != null && changes.montoBruto !== '') {
          if (!positive(changes.montoBruto)) throw new HttpError(422, `Operación ${index + 1}: el monto debe ser mayor que cero.`, 'INVALID_EDIT');
          next.montoBruto = clean(changes.montoBruto);
        }
      }
      return next;
    });
  }

  private toTransactionInput(operation: ProposedOperation, externalId: string) {
    const mapping = KIND_TO_TRANSACTION[operation.tipo];
    return {
      accountId: operation.cuentaId,
      ...(operation.activo ? { asset: { ticker: operation.activo.ticker, name: operation.activo.nombre, type: operation.activo.tipoActivo, exchange: operation.activo.bolsa ?? undefined, providerSymbol: operation.activo.simboloProveedor ?? undefined } } : {}),
      type: mapping.type,
      side: mapping.side,
      status: 'CONFIRMED' as const,
      tradeAt: operation.fecha,
      quantity: operation.cantidad ?? undefined,
      unitPrice: operation.precio ?? undefined,
      grossAmount: operation.montoBruto,
      fees: operation.comision,
      taxes: operation.impuestos,
      exchangeRate: '1',
      currencyCode: operation.moneda,
      externalId,
      notes: operation.notas ?? 'Registrado con el asistente de IA',
      source: 'AI_ASSISTANT' as const,
    };
  }
}

export const proposalService = new ProposalService();
