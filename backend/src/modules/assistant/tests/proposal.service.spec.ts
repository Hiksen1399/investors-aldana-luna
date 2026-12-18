import { describe, expect, it, vi } from 'vitest';
import { HttpError } from '../../../shared/errors/http-error.js';
import { ProposalService, type ProposalDeps } from '../proposal.service.js';
import type { ProposalPayload, ProposalView } from '../proposal.types.js';
import { ToolInputError } from '../tools/tool.types.js';

const ACCOUNT = { id: '11111111-1111-4111-8111-111111111111', name: 'XTB Principal', currencyCode: 'USD', broker: { name: 'XTB' } };
const TX_ID = '22222222-2222-4222-8222-222222222222';
const context = { userId: 'user-1', conversationId: 'conv-1', timeZone: 'America/Bogota', now: new Date('2026-12-14T15:00:00Z') };
const nvda = { ticker: 'NVDA', nombre: 'NVIDIA Corporation', bolsa: 'NASDAQ', moneda: 'USD', pais: 'United States', tipoActivo: 'STOCK' as const, simboloProveedor: 'NVDA:NASDAQ', puntaje: 100 };

function transaction(overrides: Record<string, unknown> = {}) {
  return {
    id: TX_ID, accountId: ACCOUNT.id, assetId: 'asset-1', type: 'TRADE', side: 'BUY', tradeAt: new Date('2026-12-13T17:00:00Z'), updatedAt: new Date('2026-12-13T18:00:00Z'),
    quantity: { toString: () => '10' }, unitPrice: { toString: () => '180' }, grossAmount: { toString: () => '1800' }, fees: { toString: () => '0' }, taxes: { toString: () => '0' },
    currencyCode: 'USD', notes: null, asset: { ticker: 'NVDA', name: 'NVIDIA Corporation' }, account: { name: 'XTB Principal', broker: { name: 'XTB' } }, ...overrides,
  };
}

function setup(options: { verify?: typeof nvda | null | 'error'; duplicate?: boolean; laterSales?: number } = {}) {
  let stored: ProposalView | null = null;
  const store = {
    create: vi.fn(async (input: { kind: ProposalPayload['kind']; payload: ProposalPayload }) => {
      stored = { id: 'prop-1', conversationId: 'conv-1', kind: input.kind, status: 'PENDING', payload: input.payload, result: null, createdAt: '2026-12-14T15:00:00Z', resolvedAt: null };
      return stored;
    }),
    get: vi.fn(async () => stored),
    resolve: vi.fn(async (_id: string, status: ProposalView['status'], result: ProposalView['result'], payload?: ProposalPayload) => ({ ...stored!, status, result, payload: payload ?? stored!.payload })),
    addEvent: vi.fn(async (_conversationId: string, content: string) => ({ id: 'evt-1', content, createdAt: '' })),
    findDuplicate: vi.fn(async () => options.duplicate ? { id: 'dup-1', tradeAt: new Date('2026-12-13T17:00:00Z') } : null),
    laterSales: vi.fn(async () => Array.from({ length: options.laterSales ?? 0 }, (_, index) => ({ id: `sale-${index}`, tradeAt: new Date('2026-12-14T17:00:00Z'), quantity: '4' }))),
    audit: vi.fn(),
  };
  const transactions = {
    get: vi.fn(async () => transaction()),
    create: vi.fn(async () => ({ id: 'new-tx' })),
    update: vi.fn(async () => ({})),
    remove: vi.fn(async () => undefined),
  };
  const deps: ProposalDeps = {
    store,
    transactions: transactions as never,
    accountAccess: vi.fn(async () => ACCOUNT),
    assets: { verify: vi.fn(async () => { if (options.verify === 'error') throw new Error('offline'); return options.verify === undefined ? nvda : options.verify; }) },
  };
  return { service: new ProposalService(deps), store, transactions, deps };
}

const buy = { tipo: 'COMPRA', cuentaId: ACCOUNT.id, fecha: '2026-12-13', cantidad: '10', precio: '180', activo: { ticker: 'NVDA', simboloProveedor: 'NVDA:NASDAQ' } };

describe('Propuestas de creación (RF-08, RF-10, RF-12)', () => {
  it('crea la propuesta homologada sin registrar nada (CA-02)', async () => {
    const { service, transactions } = setup();
    const proposal = await service.proposeCreate(context, { operaciones: [buy] });
    const [operation] = (proposal.payload as Extract<ProposalPayload, { kind: 'CREATE' }>).operaciones;
    expect(operation).toMatchObject({ tipo: 'COMPRA', montoBruto: '1800', fecha: '2026-12-13T17:00:00.000Z', incluir: true, activo: { simboloProveedor: 'NVDA:NASDAQ', homologado: true } });
    expect(transactions.create).not.toHaveBeenCalled();
  });

  it('pide los datos que faltan en vez de inventarlos (CA-09)', async () => {
    const { service } = setup();
    await expect(service.proposeCreate(context, { operaciones: [{ ...buy, cantidad: undefined }] })).rejects.toBeInstanceOf(ToolInputError);
    await expect(service.proposeCreate(context, { operaciones: [{ tipo: 'DIVIDENDO', cuentaId: ACCOUNT.id, fecha: '2026-11-15' }] })).rejects.toThrow(/monto bruto/);
  });

  it('rechaza un activo que Twelve Data no confirma, salvo con sinHomologar', async () => {
    const { service } = setup({ verify: null });
    await expect(service.proposeCreate(context, { operaciones: [buy] })).rejects.toThrow(/Twelve Data no confirma/);
    const proposal = await service.proposeCreate(context, { operaciones: [{ ...buy, activo: { ticker: 'XYZ', sinHomologar: true } }] });
    const [operation] = (proposal.payload as Extract<ProposalPayload, { kind: 'CREATE' }>).operaciones;
    expect(operation!.activo!.homologado).toBe(false);
    expect(operation!.avisos.join(' ')).toMatch(/UNSUPPORTED/);
  });

  it('marca posibles duplicados y los deja desmarcados (RF-10)', async () => {
    const { service } = setup({ duplicate: true });
    const proposal = await service.proposeCreate(context, { operaciones: [buy] });
    expect((proposal.payload as Extract<ProposalPayload, { kind: 'CREATE' }>).operaciones[0]).toMatchObject({ incluir: false, duplicado: { transaccionId: 'dup-1' } });
  });

  it('registra el dividendo con la retención en impuestos (CA-07)', async () => {
    const { service, transactions } = setup();
    await service.proposeCreate(context, { operaciones: [{ tipo: 'DIVIDENDO', cuentaId: ACCOUNT.id, fecha: '2026-11-15', montoBruto: '3,20', impuestos: '0.48', activo: { ticker: 'KO' } }] });
    await service.confirm('user-1', 'prop-1', {});
    expect(transactions.create).toHaveBeenCalledWith('user-1', expect.objectContaining({ type: 'DIVIDEND', grossAmount: '3.2', taxes: '0.48', source: 'AI_ASSISTANT' }));
  });
});

describe('Confirmación (RF-09 a RF-11, RNF-02)', () => {
  it('confirma con ediciones y source AI_ASSISTANT', async () => {
    const { service, transactions, store } = setup();
    await service.proposeCreate(context, { operaciones: [buy] });
    const { proposal, event } = await service.confirm('user-1', 'prop-1', { items: [{ index: 0, cambios: { precio: '175' } }] });
    expect(transactions.create).toHaveBeenCalledWith('user-1', expect.objectContaining({ side: 'BUY', unitPrice: '175', grossAmount: '1750', source: 'AI_ASSISTANT', externalId: 'ai:prop-1:0' }));
    expect(proposal.status).toBe('CONFIRMED');
    expect(event.content).toMatch(/1 operación registrada/);
    expect(store.audit).toHaveBeenCalledWith('user-1', 'assistant.proposal.confirm', 'prop-1', expect.anything());
  });

  it('no permite confirmar dos veces', async () => {
    const { service, store } = setup();
    await service.proposeCreate(context, { operaciones: [buy] });
    store.get.mockResolvedValueOnce({ ...(await store.get()), status: 'CONFIRMED' } as never);
    await expect(service.confirm('user-1', 'prop-1', {})).rejects.toMatchObject({ statusCode: 409 });
  });

  it('modificación: recalcula el monto y aplica con update (CA-08)', async () => {
    const { service, transactions } = setup();
    const proposal = await service.proposeUpdate(context, { operacionId: TX_ID, cambios: { precio: '175' } });
    expect(proposal.payload).toMatchObject({ kind: 'UPDATE', antes: { precio: '180' }, despues: { precio: '175', montoBruto: '1750' } });
    await service.confirm('user-1', 'prop-1', {});
    expect(transactions.update).toHaveBeenCalledWith('user-1', TX_ID, { unitPrice: '175', grossAmount: '1750' });
  });

  it('rechaza aplicar si la operación cambió desde la propuesta', async () => {
    const { service, transactions } = setup();
    await service.proposeUpdate(context, { operacionId: TX_ID, cambios: { precio: '175' } });
    transactions.get.mockResolvedValueOnce(transaction({ updatedAt: new Date('2026-12-14T20:00:00Z') }) as never);
    const { proposal } = await service.confirm('user-1', 'prop-1', {});
    expect(proposal.status).toBe('FAILED');
    expect(transactions.update).not.toHaveBeenCalled();
  });

  it('eliminación protegida por FIFO explica el motivo (CA-08c)', async () => {
    const { service, transactions } = setup({ laterSales: 1 });
    const proposal = await service.proposeDelete(context, { operacionId: TX_ID });
    expect((proposal.payload as Extract<ProposalPayload, { kind: 'DELETE' }>).avisos[0]).toMatch(/ventas posteriores/);
    transactions.remove.mockRejectedValueOnce(new HttpError(422, 'La venta supera la cantidad disponible para este activo.', 'INSUFFICIENT_POSITION'));
    const { proposal: result, event } = await service.confirm('user-1', 'prop-1', {});
    expect(result.status).toBe('FAILED');
    expect(event.content).toMatch(/recálculo FIFO lo impide/);
  });

  it('reemplazo: si falla la eliminación, revierte la creación (ambas o ninguna, CA-08b)', async () => {
    const { service, transactions } = setup();
    await service.proposeReplace(context, { operacionId: TX_ID, nueva: buy });
    transactions.remove.mockRejectedValueOnce(new HttpError(422, 'x', 'INSUFFICIENT_POSITION'));
    const { proposal } = await service.confirm('user-1', 'prop-1', {});
    expect(proposal.status).toBe('FAILED');
    expect(transactions.create).toHaveBeenCalledTimes(1);
    expect(transactions.remove).toHaveBeenLastCalledWith('user-1', 'new-tx');
  });

  it('descartar no escribe transacciones', async () => {
    const { service, transactions } = setup();
    await service.proposeCreate(context, { operaciones: [buy] });
    const { proposal } = await service.discard('user-1', 'prop-1');
    expect(proposal.status).toBe('DISCARDED');
    expect(transactions.create).not.toHaveBeenCalled();
  });
});
